// Local embeddings with Transformers.js: no API key, and notes never leave the machine.
//
// Model: all-MiniLM-L6-v2, full precision (~90 MB), 384 dimensions, mean pooling.
// Chosen over bge-small-en-v1.5 after a probe on the sample vault: same top-1
// accuracy, but clearly wider margins between the right and wrong passage, and no
// query prefix to remember. Full precision, not 8-bit: the quantised model gives a
// slightly different vector for the same text depending on what else is in the
// batch (cosine 0.992), so a note's vector would depend on its neighbours.
// fp32 is batch-independent and still under 2 ms a passage. Changing the model? Bump EMBEDDING_MODEL; ingest
// re-embeds every chunk whose stored model name differs.

import path from "node:path";
import { env, pipeline, type FeatureExtractionPipeline } from "@huggingface/transformers";

export const EMBEDDING_MODEL = "Xenova/all-MiniLM-L6-v2";
export const EMBEDDING_DIMENSIONS = 384;
const DTYPE = "fp32";
const BATCH = 32;

// Keep downloaded model files in the project, not inside node_modules.
env.cacheDir = path.join(process.cwd(), ".cache", "transformers");

let extractor: Promise<FeatureExtractionPipeline> | null = null;

function getExtractor(): Promise<FeatureExtractionPipeline> {
  extractor ??= pipeline("feature-extraction", EMBEDDING_MODEL, { dtype: DTYPE }).catch((err) => {
    extractor = null; // let the next call retry, e.g. after a network blip during download
    throw err;
  }) as Promise<FeatureExtractionPipeline>;
  return extractor;
}

async function embed(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];
  const ex = await getExtractor();
  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += BATCH) {
    const tensor = await ex(texts.slice(i, i + BATCH), { pooling: "mean", normalize: true });
    out.push(...(tensor.tolist() as number[][]));
  }
  return out;
}

/** Embeds passages for storage. Pass the output of passageText(). */
export function embedPassages(texts: string[]): Promise<number[][]> {
  return embed(texts);
}

export async function embedQuery(query: string): Promise<number[]> {
  const [v] = await embed([query]);
  return v;
}

/**
 * The text that gets embedded for a chunk: where it sits, then what it says.
 * "Irene Adler > In the story" gives a short passage the context it needs.
 */
export function passageText(title: string, headingPath: string[], text: string): string {
  const trail = headingPath[0] === title ? headingPath : [title, ...headingPath];
  return `${trail.join(" > ")}\n\n${text}`;
}

/** pgvector's text format: "[0.1,0.2,...]". */
export function toVectorLiteral(v: number[]): string {
  return `[${v.join(",")}]`;
}
