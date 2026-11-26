import { describe, expect, it } from "vitest";
import {
  ProviderError,
  createAnthropicProvider,
  createOllamaProvider,
  createStubProvider,
  selectProvider,
} from "./providers";

const collect = async (it: AsyncIterable<string>) => {
  let s = "";
  for await (const piece of it) s += piece;
  return s;
};
const req = { system: "sys", user: "question" };

describe("selectProvider", () => {
  it("defaults to Ollama when there's no Anthropic key", () => {
    expect(selectProvider({})).toMatchObject({ name: "ollama", model: "llama3.1:8b" });
  });

  it("uses Claude when an API key is set", () => {
    expect(selectProvider({ ANTHROPIC_API_KEY: "sk-test" })).toMatchObject({
      name: "anthropic",
      model: "claude-opus-5-5",
    });
  });

  it("an explicit LLM_PROVIDER wins, and models can be overridden", () => {
    expect(selectProvider({ ANTHROPIC_API_KEY: "sk-test", LLM_PROVIDER: "ollama", OLLAMA_MODEL: "qwen2.5:7b" }))
      .toMatchObject({ name: "ollama", model: "qwen2.5:7b" });
    expect(selectProvider({ LLM_PROVIDER: "anthropic", CLAUDE_MODEL: "claude-sonnet-5-5" })).toMatchObject({
      name: "anthropic",
      model: "claude-sonnet-5-5",
    });
  });

  it("rejects an unknown provider name", () => {
    expect(() => selectProvider({ LLM_PROVIDER: "gpt" })).toThrow(/LLM_PROVIDER/);
  });
});

describe("Ollama provider", () => {
  const ndjson = (...objs: object[]) => objs.map((o) => JSON.stringify(o) + "\n").join("");
  const fakeFetch = (body: string | null, init: { status?: number; chunks?: number } = {}) =>
    (async (_url: string | URL | Request, opts?: RequestInit) => {
      fakeFetch.lastBody = JSON.parse(String(opts?.body));
      const n = init.chunks ?? 3;
      const size = Math.ceil((body ?? "").length / n);
      const stream = new ReadableStream({
        start(c) {
          for (let i = 0; i < (body ?? "").length; i += size) c.enqueue(new TextEncoder().encode(body!.slice(i, i + size)));
          c.close();
        },
      });
      return new Response(body === null ? "model not found" : stream, { status: init.status ?? 200 });
    }) as typeof fetch;
  fakeFetch.lastBody = {} as Record<string, unknown>;

  it("streams message content, even when JSON lines are split across chunks", async () => {
    const body = ndjson(
      { message: { content: "Roylott " }, done: false },
      { message: { content: "died [1]." }, done: false },
      { message: { content: "" }, done: true },
    );
    const p = createOllamaProvider({ model: "m", baseUrl: "http://x", fetch: fakeFetch(body, { chunks: 7 }) });
    expect(await collect(p.stream(req))).toBe("Roylott died [1].");
    expect(fakeFetch.lastBody).toMatchObject({
      model: "m",
      stream: true,
      messages: [
        { role: "system", content: "sys" },
        { role: "user", content: "question" },
      ],
    });
  });

  it("explains how to fix a missing model", async () => {
    const p = createOllamaProvider({ model: "llama3.1:8b", baseUrl: "http://x", fetch: fakeFetch(null, { status: 404 }) });
    await expect(collect(p.stream(req))).rejects.toThrow(/ollama pull llama3\.1:8b/);
  });

  it("explains how to start Ollama when it isn't running", async () => {
    const refused = (async () => {
      throw new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } });
    }) as typeof fetch;
    const p = createOllamaProvider({ model: "m", baseUrl: "http://x", fetch: refused });
    const err = await collect(p.stream(req)).catch((e) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect(err.message).toMatch(/isn't running/);
  });

  it("surfaces an error reported inside the stream", async () => {
    const p = createOllamaProvider({ model: "m", baseUrl: "http://x", fetch: fakeFetch(ndjson({ error: "out of memory" })) });
    await expect(collect(p.stream(req))).rejects.toThrow(/out of memory/);
  });
});

describe("Anthropic provider", () => {
  type Params = Record<string, unknown>;
  const fakeClient = (deltas: string[], stopReason = "end_turn") => {
    const calls: Params[] = [];
    return {
      calls,
      beta: {
        messages: {
          stream(params: Params) {
            calls.push(params);
            return {
              async *[Symbol.asyncIterator]() {
                for (const text of deltas) yield { type: "content_block_delta", delta: { type: "text_delta", text } };
              },
              finalMessage: async () => ({ stop_reason: stopReason }),
            };
          },
        },
      },
    };
  };

  it("streams text deltas and sends the system prompt, question and model", async () => {
    const client = fakeClient(["Irene ", "left [2]."]);
    const p = createAnthropicProvider({ model: "claude-opus-5-5", client: client as never });
    expect(await collect(p.stream(req))).toBe("Irene left [2].");
    expect(client.calls[0]).toMatchObject({
      model: "claude-opus-5-5",
      system: "sys",
      messages: [{ role: "user", content: "question" }],
    });
  });

  it("turns a safety refusal into a readable error", async () => {
    const p = createAnthropicProvider({ model: "claude-opus-5-5", client: fakeClient([], "refusal") as never });
    await expect(collect(p.stream(req))).rejects.toThrow(ProviderError);
  });
});

describe("stub provider", () => {
  it("replays a fixed answer, or one computed from the request", async () => {
    expect(await collect(createStubProvider("Fixed [1].").stream(req))).toBe("Fixed [1].");
    expect(await collect(createStubProvider((r) => `Echo: ${r.user}`).stream(req))).toBe("Echo: question");
  });
});

describe("JSON mode", () => {
  it("asks Ollama for a JSON reply when the request wants one", async () => {
    let body: { format?: string } = {};
    const capture = (async (_url: string, init?: RequestInit) => {
      body = JSON.parse(String(init?.body));
      return new Response('{"message":{"content":"{}"}}\n');
    }) as typeof fetch;
    const p = createOllamaProvider({ model: "m", baseUrl: "http://x", fetch: capture });
    expect(await collect(p.stream({ ...req, json: true }))).toBe("{}");
    expect(body.format).toBe("json");
    await collect(p.stream(req));
    expect(body.format).toBeUndefined();
  });
});
