// Which importer reads which file type. To add a file type, write an importer
// in importers/ and list it here.

import path from "node:path";
import { markdownImporter } from "./importers/markdown";
import { textImporter } from "./importers/text";
import type { Importer } from "./passage";

export const IMPORTERS: readonly Importer[] = [markdownImporter, textImporter];

/** The importer for a file, by its extension, or undefined if none of `importers` reads it. */
export function importerFor(filePath: string, importers: readonly Importer[] = IMPORTERS): Importer | undefined {
  const ext = path.extname(filePath).toLowerCase();
  return importers.find((i) => i.extensions.includes(ext));
}
