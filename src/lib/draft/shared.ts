// Draft settings the browser needs too. Kept free of server imports (database, embeddings).

/** Drafting needs speeches with a speaker in their front matter, so it only runs on this vault. */
export const DRAFT_VAULT = "speech-library";
export const MIN_TOPIC_CHARS = 3;
export const MAX_TOPIC_CHARS = 200;
/** A run of this many words shared with a past speech is flagged as copying. */
export const COPY_RUN_WORDS = 8;
export const DRAFT_LABEL = "DRAFT: written by AI for a human writer to edit. Check every line against the cited passages before use.";
