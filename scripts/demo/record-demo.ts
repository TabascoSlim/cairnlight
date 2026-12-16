// Records the README demo: drives the running app in a real browser and saves a video.
//   1. npm run build && npm start      (or npm run dev; a production build answers faster)
//   2. node --import tsx scripts/demo/record-demo.ts
//   3. bash scripts/demo/convert.sh    (webm → docs/demo.gif and docs/demo.mp4)
//
// Shows, in order: a streamed, cited answer; a citation opening its passage;
// a follow-up being rewritten; an unanswerable question; switching vaults.
// Answers come from whatever model the app is set to (Ollama by default), at
// real speed. Captions and the cursor dot are drawn into the page for the
// recording only; nothing in the app changes.
import { mkdir, readdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import { chromium, type Page } from "playwright";

const BASE = process.env.DEMO_URL ?? "http://localhost:3000";
const OUT_DIR = path.join(process.cwd(), "docs", "demo-raw");
const SIZE = { width: 1280, height: 800 };

/** A caption bar at the top of the page, so the video explains itself without sound. */
async function caption(page: Page, text: string) {
  await page.evaluate((t) => {
    let el = document.getElementById("demo-caption");
    if (!el) {
      el = document.createElement("div");
      el.id = "demo-caption";
      el.style.cssText =
        "position:fixed;left:50%;bottom:88px;transform:translateX(-50%);z-index:9999;" +
        "background:#18181b;color:#fff;font:600 17px/1.4 system-ui,sans-serif;" +
        "padding:10px 18px;border-radius:8px;box-shadow:0 4px 16px rgba(0,0,0,.25);pointer-events:none";
      document.body.appendChild(el);
    }
    el.textContent = t;
  }, text);
}

/** Videos don't show the mouse, so draw a dot that follows it. */
const CURSOR_SCRIPT = `
  window.addEventListener("DOMContentLoaded", () => {
    const dot = document.createElement("div");
    dot.style.cssText = "position:fixed;width:18px;height:18px;margin:-9px 0 0 -9px;border-radius:50%;" +
      "background:rgba(245,158,11,.55);border:2px solid #b45309;z-index:10000;pointer-events:none;left:-40px;top:-40px;transition:transform .1s";
    document.body.appendChild(dot);
    document.addEventListener("mousemove", (e) => { dot.style.left = e.clientX + "px"; dot.style.top = e.clientY + "px"; }, true);
    document.addEventListener("mousedown", () => { dot.style.transform = "scale(.7)"; }, true);
    document.addEventListener("mouseup", () => { dot.style.transform = ""; }, true);
  });
`;

/** Moves the visible cursor to an element, then clicks it. */
async function clickOn(page: Page, locator: ReturnType<Page["locator"]>) {
  const box = await locator.boundingBox();
  if (!box) throw new Error("demo: element to click isn't visible");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 20 });
  await page.waitForTimeout(250);
  await locator.click();
}

/**
 * Picks a vault and waits until the switch has finished: the menu is enabled
 * again and the page shows that vault's example question. Reloading before
 * that would show the old vault while answers came from the new one.
 */
async function switchVault(page: Page, id: string, exampleQuestion: string) {
  const vault = page.getByRole("combobox", { name: "Vault" });
  await vault.selectOption(id);
  await page.getByRole("button", { name: exampleQuestion }).waitFor({ timeout: 30_000 });
  await page.waitForFunction(() => !document.querySelector<HTMLSelectElement>('select[aria-label="Vault"]')?.disabled);
}

/** Types a question the way a person would, sends it, and waits for the full answer. */
async function ask(page: Page, question: string) {
  const input = page.getByRole("textbox", { name: "Question" });
  await clickOn(page, input);
  await input.pressSequentially(question, { delay: 45 });
  await page.waitForTimeout(400);
  await clickOn(page, page.getByRole("button", { name: "Ask" }));
  await page.getByRole("button", { name: "Answering…" }).waitFor({ state: "visible" });
  await page.getByRole("button", { name: "Answering…" }).waitFor({ state: "detached", timeout: 120_000 });
}

async function main() {
  await rm(OUT_DIR, { recursive: true, force: true });
  await mkdir(OUT_DIR, { recursive: true });
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: SIZE, recordVideo: { dir: OUT_DIR, size: SIZE } });
  await context.addInitScript(CURSOR_SCRIPT);
  const page = await context.newPage();

  try {
    // Start on the lab docs vault, with a fresh conversation.
    await page.goto(`${BASE}/ask`);
    await switchVault(page, "lab-docs", "What is the default salt fog test duration?");
    await page.goto(`${BASE}/ask`);
    await page.getByRole("button", { name: "What is the default salt fog test duration?" }).waitFor();
    await page.waitForTimeout(800);

    // a) A streamed answer that cites its sources.
    await caption(page, "Ask a question: the answer streams in, citing passages as [1], [2]");
    await ask(page, "What is the default salt fog test duration?");
    await page.waitForTimeout(2500);

    // b) Click a citation: the note opens beside the answer with the passage highlighted.
    await caption(page, "Click a citation: the note opens with the cited lines highlighted");
    await clickOn(page, page.getByRole("button", { name: /^Source 1:/ }).first());
    await page.waitForTimeout(3500);
    await clickOn(page, page.getByRole("button", { name: "Close source" }));

    // c) A follow-up is rewritten into a full question, and the page shows what was searched.
    await caption(page, "A follow-up is rewritten into a full question, shown under it");
    await ask(page, "is it not 96 hours?");
    await page.waitForTimeout(3000);

    // d) A question the notes can't answer.
    await caption(page, "When the notes don't hold the answer, it says so instead of guessing");
    await clickOn(page, page.getByRole("button", { name: "New" }));
    await ask(page, "How much does a salt fog test cost?");
    await page.waitForTimeout(4500);

    // e) Switch vaults: search, answers and notes all follow.
    await caption(page, "Switch vaults: each one has its own database");
    await clickOn(page, page.getByRole("combobox", { name: "Vault" }));
    await switchVault(page, "sherlock", "How did Grimesby Roylott die?");
    await page.waitForTimeout(1500);
    await caption(page, "Same app, now answering from the Sherlock Holmes notes");
    await ask(page, "How did Grimesby Roylott die?");
    await page.waitForTimeout(4500);
  } finally {
    await context.close(); // writes the video
    await browser.close();
  }

  const [file] = (await readdir(OUT_DIR)).filter((f) => f.endsWith(".webm"));
  await rename(path.join(OUT_DIR, file), path.join(OUT_DIR, "demo.webm"));
  console.log(`saved ${path.join("docs", "demo-raw", "demo.webm")}; next: bash scripts/demo/convert.sh`);
}

main().catch((err) => {
  console.error(`demo recording failed: ${err instanceof Error ? err.message : err}`);
  process.exitCode = 1;
});
