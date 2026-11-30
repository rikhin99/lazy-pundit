import type { AutoTag } from "./types.ts";

// ---------- tags ----------

export const TAG = /\[([^\][]*)\]\{(ev|lore|stakes|log)=([^{}\s]+)\}/g;

export interface Tag {
  /** Offsets of the whole `[…]{…}` in the input text. */
  start: number;
  end: number;
  inner: string;
  kind: "ev" | "lore" | "stakes" | "log";
  value: string;
  /** Offsets of the inner words in the plain text. */
  plainStart: number;
  plainEnd: number;
}

/**
 * The text with every tag unwrapped, the tags, and a map from each plain
 * offset back to the input text.
 */
export function unwrap(text: string) {
  const tags: Tag[] = [];
  const toInput: number[] = [];
  let plain = "";
  let last = 0;
  const copy = (from: number, to: number) => {
    for (let i = from; i < to; i++) toInput.push(i);
    plain += text.slice(from, to);
  };
  for (const m of text.matchAll(TAG)) {
    copy(last, m.index);
    const inner = m[1] as string;
    const plainStart = plain.length;
    copy(m.index + 1, m.index + 1 + inner.length);
    tags.push({
      start: m.index,
      end: m.index + m[0].length,
      inner,
      kind: m[2] as Tag["kind"],
      value: m[3] as string,
      plainStart,
      plainEnd: plain.length,
    });
    last = m.index + m[0].length;
  }
  copy(last, text.length);
  toInput.push(text.length);
  return { plain, tags, toInput };
}

/** `[7-1]{ev=record}` → `7-1`: tags are for the tool, not the league. */
export function stripTags(text: string): string {
  return unwrap(text).plain;
}

/** Each `[words]{lore=<section>}` in the text, in order, with its tag's offset in the text. */
export function loreCitations(
  text: string,
): { section: string; words: string; start: number }[] {
  return unwrap(text)
    .tags.filter((t) => t.kind === "lore")
    .map((t) => ({ section: t.value, words: t.inner, start: t.start }));
}

/** The text with each auto-tag added around its words; no word changes. */
export function applyAutoTags(text: string, tags: AutoTag[]): string {
  let out = text;
  for (const t of [...tags].sort((a, b) => b.start - a.start)) {
    out = `${out.slice(0, t.start)}[${out.slice(t.start, t.end)}]{ev=${t.id}}${out.slice(t.end)}`;
  }
  return out;
}
