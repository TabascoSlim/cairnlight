// Runs once before any test file. On a fresh clone (or in CI) the embedding
// model isn't downloaded yet; without this, every database test file would
// start the ~90 MB download at the same moment and time out in its setup.
import { embedQuery } from "@/lib/search/embed";

export default async function warmEmbeddingModel() {
  const started = Date.now();
  try {
    await embedQuery("warm up");
    const secs = (Date.now() - started) / 1000;
    if (secs > 2) console.log(`Embedding model ready in ${secs.toFixed(1)}s (downloaded or loaded once for all tests).`);
  } catch (err) {
    // Offline with no cached model: let the tests that need it report the failure themselves.
    console.warn(`Couldn't load the embedding model before the tests: ${(err as Error).message}`);
  }
}
