// Where answers come from. Three interchangeable providers:
//
// - ollama:    a local model through Ollama (default). Free, and nothing leaves the Mac.
// - anthropic: Claude, used automatically once ANTHROPIC_API_KEY is set.
// - stub:      a fixed reply, for tests. Never calls a model.
//
// Choose explicitly with LLM_PROVIDER=ollama|anthropic. Models: OLLAMA_MODEL
// (default llama3.1:8b), CLAUDE_MODEL (default claude-opus-5-5).

import Anthropic from "@anthropic-ai/sdk";

export interface AnswerRequest {
  system: string;
  user: string;
  signal?: AbortSignal;
  /** Ask for a JSON reply. Ollama enforces it; Claude follows the prompt's instructions. */
  json?: boolean;
}

export interface Provider {
  name: "ollama" | "anthropic" | "stub";
  model: string;
  /** Streams the answer as text pieces. Throws ProviderError with a fix the user can act on. */
  stream(req: AnswerRequest): AsyncIterable<string>;
}

/** An error whose message is safe and useful to show in the UI. */
export class ProviderError extends Error {}

export const DEFAULT_OLLAMA_MODEL = "llama3.1:8b";
export const DEFAULT_CLAUDE_MODEL = "claude-opus-5-5";
// Answers are a few cited paragraphs; the cap keeps every request's cost bounded.
const MAX_ANSWER_TOKENS = 4096;

export function selectProvider(env: Record<string, string | undefined> = process.env): Provider {
  const choice = env.LLM_PROVIDER?.trim().toLowerCase() || (env.ANTHROPIC_API_KEY ? "anthropic" : "ollama");
  if (choice === "ollama") {
    return createOllamaProvider({
      model: env.OLLAMA_MODEL || DEFAULT_OLLAMA_MODEL,
      baseUrl: env.OLLAMA_URL || "http://localhost:11434",
    });
  }
  if (choice === "anthropic") {
    return createAnthropicProvider({ model: env.CLAUDE_MODEL || DEFAULT_CLAUDE_MODEL });
  }
  throw new Error(`Unknown LLM_PROVIDER "${env.LLM_PROVIDER}". Use "ollama" or "anthropic".`);
}

// ── Ollama ──────────────────────────────────────────────────────────────────

export function createOllamaProvider(opts: { model: string; baseUrl: string; fetch?: typeof fetch }): Provider {
  const doFetch = opts.fetch ?? fetch;
  return {
    name: "ollama",
    model: opts.model,
    async *stream(req) {
      let res: Response;
      try {
        res = await doFetch(`${opts.baseUrl}/api/chat`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          signal: req.signal,
          body: JSON.stringify({
            model: opts.model,
            stream: true,
            messages: [
              { role: "system", content: req.system },
              { role: "user", content: req.user },
            ],
            // Low temperature: stick to the passages. 8K context fits 8 passages comfortably.
            options: { temperature: 0.1, num_ctx: 8192 },
            ...(req.json && { format: "json" }),
          }),
        });
      } catch (err) {
        if ((err as Error).name === "AbortError") throw err;
        throw new ProviderError(
          `Ollama isn't running at ${opts.baseUrl}. Start it with \`brew services start ollama\` (or open the Ollama app).`,
        );
      }
      if (res.status === 404) {
        throw new ProviderError(`The model "${opts.model}" isn't downloaded. Run \`ollama pull ${opts.model}\`.`);
      }
      if (!res.ok || !res.body) {
        throw new ProviderError(`Ollama returned HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
      }

      // Newline-delimited JSON; a line can be split across network chunks.
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (value) buffer += value;
        let newline: number;
        while ((newline = buffer.indexOf("\n")) !== -1) {
          const line = buffer.slice(0, newline).trim();
          buffer = buffer.slice(newline + 1);
          if (line) yield* readOllamaLine(line);
        }
        if (done) break;
      }
      if (buffer.trim()) yield* readOllamaLine(buffer.trim());
    },
  };
}

function* readOllamaLine(line: string): Generator<string> {
  const event = JSON.parse(line) as { message?: { content?: string }; error?: string };
  if (event.error) throw new ProviderError(`Ollama: ${event.error}`);
  if (event.message?.content) yield event.message.content;
}

// ── Claude ──────────────────────────────────────────────────────────────────

export function createAnthropicProvider(opts: { model: string; client?: Anthropic }): Provider {
  return {
    name: "anthropic",
    model: opts.model,
    async *stream(req) {
      const client = opts.client ?? new Anthropic();
      try {
        const stream = client.beta.messages.stream(
          {
            model: opts.model,
            max_tokens: MAX_ANSWER_TOKENS,
            system: req.system,
            messages: [{ role: "user", content: req.user }],
            // Short, grounded answers from given passages: medium effort is plenty.
            output_config: { effort: "medium" },
            // If a safety classifier declines, the API retries on a fallback model in the same call.
            betas: ["server-side-fallback-2026-07-01"],
            fallbacks: "default",
          },
          { signal: req.signal },
        );
        for await (const event of stream) {
          if (event.type === "content_block_delta" && event.delta.type === "text_delta") yield event.delta.text;
        }
        const final = await stream.finalMessage();
        if (final.stop_reason === "refusal") {
          throw new ProviderError("Claude declined to answer this question.");
        }
      } catch (err) {
        if (err instanceof ProviderError) throw err;
        if (err instanceof Anthropic.AuthenticationError) {
          throw new ProviderError("The Anthropic API key was rejected. Check ANTHROPIC_API_KEY in .env.");
        }
        if (err instanceof Anthropic.RateLimitError) {
          throw new ProviderError("Claude is rate-limiting requests right now. Try again in a moment.");
        }
        if (err instanceof Anthropic.APIError) {
          throw new ProviderError(`Claude API error ${err.status ?? ""}: ${err.message}`.trim());
        }
        throw err;
      }
    },
  };
}

// ── Stub (tests) ────────────────────────────────────────────────────────────

export function createStubProvider(reply: string | ((req: AnswerRequest) => string)): Provider {
  return {
    name: "stub",
    model: "stub",
    async *stream(req) {
      const text = typeof reply === "string" ? reply : reply(req);
      // Yield in a few pieces, like a real stream.
      for (let i = 0; i < text.length; i += 8) yield text.slice(i, i + 8);
    },
  };
}
