import table from "./quickAddPhrases.json";

/**
 * How people write a date, a time or a repeat, rewritten into the forms the parser reads. The Rust
 * parser loads the same JSON, so a phrase is added once and both apps read it.
 *
 * An entry with `to` replaces what it finds, and `keep` marks words that look like a date but aren't
 * one, or could be two, so nothing reads them. `when` limits an entry to lines that also hold a
 * word, like "dinner". Entries run in order, each over the last one's result. Patterns must mean
 * the same to JavaScript and to Rust's fancy-regex, so a lookbehind has a fixed length.
 */
interface Phrase {
  find: string;
  keep?: boolean;
  to?: string;
  when?: string;
}

/** `words` is also applied to a rename, so it can't add a date or a time. `clock` runs after the
 * parser has resolved days, once a number is known to be an hour. */
type Stage = "clock" | "phrases" | "words";

interface CompiledPhrase {
  find: RegExp;
  to: string | undefined;
  when: RegExp | undefined;
}

/** What a phrase was, and what it became. */
export interface Rewrite {
  from: string;
  to: string;
}

const PARTS: Record<string, string> = table.parts;

function compile(source: string, flags: string): RegExp {
  let expanded = source;
  while (/\{[A-Z_]+\}/.test(expanded)) {
    expanded = expanded.replace(/\{([A-Z_]+)\}/g, (_, name: string) => {
      const part = PARTS[name];
      if (part === undefined) throw new Error(`quickAddPhrases.json has no part named ${name}`);
      return part;
    });
  }

  return new RegExp(expanded, flags);
}

function compileStage(phrases: Phrase[]): CompiledPhrase[] {
  return phrases.map(({ find, to, when }) => ({
    find: compile(find, "gi"),
    to,
    when: when === undefined ? undefined : compile(when, "i"),
  }));
}

const STAGES: Record<Stage, CompiledPhrase[]> = {
  clock: compileStage(table.clock),
  phrases: compileStage(table.phrases),
  words: compileStage(table.words),
};

/** Control characters only, so no later rule can match inside it. */
function keptPlaceholder(index: number): string {
  return `\u0002${"\u0003".repeat(index + 1)}\u0002`;
}

/** Applies one stage, adding what it changed to `rewrites` for `restorePhrases`. `line` is what was
 * typed, which `when` is tested on because an earlier stage may have hidden the word. */
export function rewritePhrases(
  text: string,
  stage: Stage,
  line: string,
  rewrites: Rewrite[]
): string {
  let out = text;
  for (const { find, to, when } of STAGES[stage]) {
    if (when && !when.test(line)) continue;

    out = out.replace(find, (from: string, ...rest: unknown[]) => {
      const replacement =
        to === undefined
          ? keptPlaceholder(rewrites.length)
          : to.replace(/\$(\d)/g, (_, group: string) => {
              const captured = rest[Number(group) - 1];
              return typeof captured === "string" ? captured : "";
            });
      rewrites.push({ from: from.trim(), to: replacement.trim() });
      return replacement;
    });
  }

  return out;
}

/** Puts back the tag and folder names `rewritePhrases` kept, so a word inside one ("#weekend-trip")
 * is never read as a date. A kept number or link after a "#" isn't a name and stays hidden. */
export function restoreNames(text: string, rewrites: Rewrite[]): string {
  let out = text;
  for (const { from, to } of rewrites) {
    const isName = /^[\w-]+$/.test(from);
    if (isName) out = out.replace(`#${to}`, `#${from}`).replace(`~${to}`, `~${from}`);
  }

  return out;
}

/** Puts back, as typed, every rewritten phrase the parser didn't take, so a title never shows words
 * the person didn't write. */
export function restorePhrases(text: string, rewrites: Rewrite[]): string {
  let out = text;
  for (const { from, to } of [...rewrites].reverse()) {
    const at = wholeWordIndex(out, to);
    if (at !== -1) out = out.slice(0, at) + from + out.slice(at + to.length);
  }

  return out;
}

function wholeWordIndex(text: string, phrase: string): number {
  const isWord = (char: string | undefined) => char !== undefined && /\w/.test(char);
  let at = text.indexOf(phrase);
  while (at !== -1) {
    const isWhole = !isWord(text[at - 1]) && !isWord(text[at + phrase.length]);
    if (isWhole) return at;

    at = text.indexOf(phrase, at + 1);
  }

  return -1;
}
