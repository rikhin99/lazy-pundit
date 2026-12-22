// ---------- numbers ----------

export const WORDS: Record<string, number> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};
export const ORDS: Record<string, number> = {
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  fifth: 5,
  sixth: 6,
  seventh: 7,
  eighth: 8,
  ninth: 9,
  tenth: 10,
  eleventh: 11,
  twelfth: 12,
  thirteenth: 13,
  fourteenth: 14,
  fifteenth: 15,
  sixteenth: 16,
  seventeenth: 17,
  eighteenth: 18,
  nineteenth: 19,
  twentieth: 20,
  thirtieth: 30,
  fortieth: 40,
  fiftieth: 50,
  sixtieth: 60,
  seventieth: 70,
  eightieth: 80,
  ninetieth: 90,
};

/** The words in a table whose values pass a test, as a regex alternation. */
const wordsWhere = (
  table: Record<string, number>,
  test: (n: number) => boolean,
) =>
  Object.keys(table)
    .filter((w) => test(table[w] as number))
    .join("|");
const isTens = (n: number) => n >= 20 && n % 10 === 0;
const isUnit = (n: number) => n >= 1 && n <= 9;
const TENS = wordsWhere(WORDS, isTens);

/**
 * A table's words as a regex group: a tens word joined to a unit word by a
 * hyphen or a space ("twenty-four", "twenty first") first, then each word
 * before its own start ("fourteen" before "four"), so the longest is read. A
 * word that carries on a bigger number ("one hundred twenty", "a hundred and
 * four", the "five" of "fifty-five") isn't one: a hundred and above stay unread.
 */
function wordGroup(table: Record<string, number>): string {
  const words = Object.keys(table).sort((a, b) => b.length - a.length);
  const compound = `(?:${TENS})[- ](?:${wordsWhere(table, isUnit)})`;
  return `(?<!\\b(?:hundred(?: and)?|${TENS})[- ])(?:${compound}|${words.join("|")})`;
}
export const NUMW = wordGroup(WORDS);
export const ORDW = wordGroup(ORDS);
/** What a number can carry after it: "two and a half", "twenty-ish". */
export const NUM_SUFFIX = "(?: and a half|-ish)?";

export interface Num {
  n: number;
  /** Decimal places written, for rounding. */
  dp: number;
  /** Said as roughly this ("twenty-ish"), so checked as "about twenty" is. */
  approx?: true;
}

export function parseNum(token: string): Num | null {
  const tok = token.toLowerCase().replace(/,/g, "");
  if (tok.endsWith("-ish")) {
    const num = parseNum(tok.slice(0, -"-ish".length));
    return num && { ...num, approx: true };
  }
  if (tok.endsWith(" and a half")) {
    const num = parseNum(tok.slice(0, -" and a half".length));
    return num && { n: num.n + 0.5, dp: Math.max(num.dp, 1) };
  }
  if (tok in WORDS) return { n: WORDS[tok] as number, dp: 0 };
  if (tok in ORDS) return { n: ORDS[tok] as number, dp: 0 };
  const [tens, unit, ...rest] = tok.split(/[- ]/);
  const t = WORDS[tens as string];
  const u = WORDS[unit as string] ?? ORDS[unit as string];
  if (!rest.length && t && isTens(t) && u && isUnit(u)) {
    return { n: t + u, dp: 0 };
  }
  const m = tok.match(/^(\d+)(?:\.(\d+))?(?:st|nd|rd|th)?$/);
  if (!m) return null;
  return {
    n: Number.parseFloat(tok.replace(/(st|nd|rd|th)$/, "")),
    dp: m[2]?.length ?? 0,
  };
}

export const NUM_TOKEN = new RegExp(
  `(?<![\\w.])((?:\\d[\\d,]*(?:\\.\\d+)?(?:st|nd|rd|th)?|${ORDW}|${NUMW})${NUM_SUFFIX})\\b`,
  "i",
);

export function firstNum(text: string): { num: Num; index: number } | null {
  const m = text.match(NUM_TOKEN);
  if (!m) return null;
  const num = parseNum(m[1] as string);
  return num ? { num, index: m.index as number } : null;
}

export type Hedge = "over" | "under" | "approx" | null;

export const HEDGE =
  /(?:more than|over|north of|under|less than|fewer than|nearly|almost|about|around|roughly|close to|~)\s*$/;

/** A hedge right before a number: "over 950", "nearly two". */
export function hedgeBefore(text: string): Hedge {
  const m = text.toLowerCase().match(HEDGE);
  if (!m) return null;
  if (/more than|over|north of/.test(m[0])) return "over";
  if (/under|less than|fewer than/.test(m[0])) return "under";
  return "approx";
}

/** Does a written number agree with a fact, allowing for rounding and hedges? */
export function numMatch(claim: Num, hedgeWords: Hedge, fact: number): boolean {
  const hedge = hedgeWords ?? (claim.approx ? "approx" : null);
  if (hedge === "over") return fact > claim.n;
  if (hedge === "under") return fact < claim.n;
  if (hedge === "approx") {
    return Math.abs(fact - claim.n) <= Math.max(0.05 * Math.abs(claim.n), 0.5);
  }
  const f = 10 ** claim.dp;
  return Math.round(fact * f) / f === claim.n;
}
