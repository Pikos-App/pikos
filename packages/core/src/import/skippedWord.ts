const SKIPPED_WORDS = new Set([
  "skipped",
  "cancelled",
  "canceled",
  "abandoned",
  "wont do",
  "wontdo",
]);

/** Whether a status another app wrote means its task was let go rather than finished. */
export function isSkippedWord(status: string): boolean {
  const words = status
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[\s_-]+/g, " ")
    .trim();

  return SKIPPED_WORDS.has(words);
}
