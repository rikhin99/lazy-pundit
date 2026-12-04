import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { readFrontMatter, WorkspaceFileError } from "./front-matter.ts";
import {
  type League,
  type Team,
  type TeamId,
  teamsOfAccounts,
} from "./league.ts";
import { type Stakes, stakesSectionNames, UNRECORDED } from "./stakes.ts";
import { normalize, type ValidatorInput, wholeWords } from "./validator.ts";
import type { Workspace } from "./workspace.ts";

/** `lore.md`'s front matter. Its shape is versioned by `FORMAT`. */
export const loreSchema = z.strictObject({ lore: z.number() });

const LEAGUE_TYPES = ["work", "family", "friends", "other"] as const;
export type LeagueType = (typeof LEAGUE_TYPES)[number];

export interface LoreSection {
  /**
   * What a `{lore=…}` tag cites: `manager:bo`, `team:sleeper:3`, or the
   * heading in lower case with dashes, such as `running-jokes`.
   */
  name: string;
  line: number;
  nicknames: string[];
  /** Each lore entry: every other line of text, without its bullet. */
  entries: string[];
}

export interface Lore {
  type?: LeagueType;
  sections: LoreSection[];
  /**
   * Each off-limits topic: a line under `## Off limits`, which is no lore
   * section, without its bullet.
   */
  offLimits: string[];
  /** The lines with a `{local}` on them. */
  localLines: number[];
  /** Personal data it seems to hold, and text no section holds. */
  warnings: string[];
  /** Set when there's no `lore.md`, as against one with nothing in it. */
  missing?: true;
  /** The week note read with it, by its file name, and its lines with a `{local}`. */
  weekNote?: { file: string; localLines: number[] };
}

/** The section a week note's lore is cited by, `{lore=week}`, which `lore.md` can't use. */
export const WEEK_SECTION = "week";

/**
 * The name of the heading whose lines are off-limits topics, however it's
 * written (`Off limits`, `OFF-LIMITS`). It's read in place of a section. A
 * `lore.md` that had one as a lore section now has it read as topics, a
 * change of meaning with no `FORMAT` bump: the file's shape is unchanged, a
 * bump would refuse every older `lore.md`, and such a heading meant this
 * anyway (as `week` became reserved without one); the CHANGELOG says so.
 */
const OFF_LIMITS = "off-limits";

/**
 * What naming a league's teams needs of it: its platform and each team's name
 * and managers, which setup has before any snapshot is written.
 */
export type LeagueNames = Pick<League, "platform"> & {
  teams: Pick<Team, "id" | "name" | "managers">[];
};

/** The names `validate` takes: what a team goes by, and what may be cited. */
export type ValidatorNames = Pick<
  ValidatorInput,
  "nicknames" | "sections" | "noStakes" | "houseRules"
>;

/**
 * Reads the workspace's `lore.md`, refusing an unknown tag or a malformed
 * reserved line. With no file, the lore is empty. Markdown comments aren't
 * lore: their tags mean nothing and their text is no entry.
 */
export async function loadLore(ws: Workspace): Promise<Lore> {
  let text: string;
  try {
    text = await readFile(join(ws.dir, "lore.md"), "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    return {
      sections: [],
      offLimits: [],
      localLines: [],
      warnings: [],
      missing: true,
    };
  }
  return parseLore(text);
}

/**
 * Whether a `lore.md` is there but has no lore entry in any section, as the
 * lore step leaves it: only the type and nicknames, or its placeholder.
 */
export function noEntriesYet(lore: Lore): boolean {
  return !lore.missing && lore.sections.every((s) => s.entries.length === 0);
}

/** `lore.md`'s text read as `loadLore` reads the file, refusing as it does. */
export function parseLore(text: string): Lore {
  const { data, body, bodyLine } = readFrontMatter("lore.md", text, "lore");
  const parsed = loreSchema.safeParse(data);
  if (!parsed.success) {
    throw new WorkspaceFileError(`lore.md: ${z.prettifyError(parsed.error)}`);
  }
  const { lines, localLines } = loreBody("lore.md", body, bodyLine);
  const lore: Lore = { sections: [], offLimits: [], localLines, warnings: [] };
  const personal = personalDataWarning("lore.md", lines);
  if (personal) lore.warnings.push(personal);
  let section: LoreSection | undefined;
  let offLimits: LoreSection | undefined;
  for (const { text: line, at } of lines) {
    const heading = HEADING.exec(line)?.[1];
    if (heading !== undefined) {
      section = newSection(heading, at, [
        ...lore.sections,
        ...(offLimits ? [offLimits] : []),
      ]);
      if (section.name === OFF_LIMITS) offLimits = section;
      else lore.sections.push(section);
      continue;
    }
    if (/^(?:[-*_]{3,}|#\s.*)$/.test(line)) continue; // A rule or a title.
    const item = itemOf(line);
    const nicknames = NICKNAMES_LINE.exec(item)?.[1];
    if (nicknames !== undefined) {
      addNicknames(section, nicknames, at);
    } else if (section?.name === "league" && TYPE_LINE.test(item)) {
      lore.type = leagueType(item.slice("type:".length).trim(), lore, at);
    } else if (section && item) {
      section.entries.push(item);
    } else if (item) {
      lore.warnings.push(
        `lore.md line ${at} is above the first ## heading, so it isn't sent. Move it under a heading.`,
      );
    }
  }
  lore.offLimits = offLimits?.entries ?? [];
  return lore;
}

const MONTH =
  "\\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\b\\.?";
const ORDINAL = "(?:st|nd|rd|th)?";
const BIRTH_WORD =
  "(?:\\b(?:born|dob|d\\.o\\.b|birthday|birth date|date of birth)\\b|\\bb\\.\\s*\\d)";
const BIRTH_DATE = `(?:\\d{4}-\\d{1,2}-\\d{1,2}|\\d{1,2}/\\d{1,2}(?:/\\d{2,4})?|\\d{1,2}[.-]\\d{1,2}[.-]\\d{2,4}|${MONTH}\\s+\\d{1,2}${ORDINAL}\\b|${MONTH}\\s+\\d{4}\\b|\\b\\d{1,2}${ORDINAL}\\s+(?:of\\s+)?${MONTH})`;
const STREET_WORDS =
  "Street|Avenue|Ave|Road|Rd|Boulevard|Blvd|Lane|Ln|Drive|Dr|Court|Ct|Way|Place|Pl|Terrace|Crescent";

/**
 * What the personal-data warning looks for, each shape on its own. They warn
 * rather than stop, so a date beside "born" counts wherever it sits on the
 * line, while the shapes of scores and records stay out.
 */
const PERSONAL_DATA: { kind: string; shape: RegExp }[] = [
  {
    kind: "phone number",
    shape:
      /(?<![\d.-])(?:\+\d{1,3}[\s.-]?(?:\d{1,4}[\s.-]?){2,4}\d{2,4}|\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}|0\d{3,4}[\s-]\d{5,6}|\d{3}[-.]\d{4})(?![\d-]|\.\d)/,
  },
  { kind: "email", shape: /[\w.+-]+@[\w-]+\.[\w.-]+/ },
  {
    kind: "street address",
    // "St." before a capital is a player's name, as in Amon-Ra St. Brown.
    shape: new RegExp(
      `\\b\\d{1,6}[A-Za-z]?\\s+(?:\\p{Lu}[\\p{L}.'-]*\\s+){1,3}(?:(?:${STREET_WORDS})\\b|St\\b(?!\\.\\s+\\p{Lu}))|\\b\\d{1,6}\\s+(?:\\p{Ll}+\\s+){1,3}(?:street|avenue|boulevard)\\b`,
      "u",
    ),
  },
  {
    kind: "long digit run",
    shape: /\d{8,}|\b\d{3}-\d{2}-\d{4}\b|\b\d{4}(?:[-\s]\d{4}){3}\b/,
  },
  {
    kind: "date of birth",
    shape: new RegExp(`^(?=.*${BIRTH_WORD})(?=.*${BIRTH_DATE})`, "i"),
  },
];

/**
 * Whether the personal-data warning would flag this text, so setup can leave it
 * out of a prefill rather than write a warning into lore.
 */
export function looksLikePersonalData(text: string): boolean {
  return personalDataKinds(text).length > 0;
}

/** Each kind of personal data this text looks like it holds. */
function personalDataKinds(text: string): string[] {
  return PERSONAL_DATA.filter(({ shape }) => shape.test(text)).map(
    ({ kind }) => kind,
  );
}

/**
 * The personal-data warning for these lines of `file`, lore's or a week
 * note's, if any looks like it holds some. A heading that is a section's own
 * tag holds an ID, not personal data.
 */
export function personalDataWarning(
  file: string,
  lines: { text: string; at: number }[],
): string | undefined {
  const found = lines.flatMap(({ text, at }) => {
    if (SECTION_TAG.test(HEADING.exec(text)?.[1] ?? "")) return [];
    return personalDataKinds(text).map((kind) => `line ${at} (${kind})`);
  });
  if (found.length === 0) return undefined;
  return `${file} may hold personal data: ${found.join(", ")}. Lore is sent to the LLM provider and copied into each LLM transcript, so remove what shouldn't go there; \`lazy-pundit transcripts delete\` removes the copies.`;
}

/**
 * The body of `file`, `lore.md` or a week note, as lore is read: each line
 * trimmed with comments removed, at its line in the file, and the lines with
 * a `{local}`. Refuses any other tag, but in `lore.md` a section's own tag
 * heading.
 */
export function loreBody(
  file: string,
  body: string,
  bodyLine: number,
): { lines: { text: string; at: number }[]; localLines: number[] } {
  const lines = withoutComments(body)
    .split(/\r?\n/)
    .map((raw, i) => ({ text: raw.trim(), at: bodyLine + i }));
  const headings = file === "lore.md";
  const unknown: string[] = [];
  for (const { text, at } of lines) {
    const isSection =
      headings && SECTION_TAG.test(HEADING.exec(text)?.[1] ?? "");
    for (const [tag] of text.matchAll(/\{[^{}]*\}/g)) {
      if (tag !== "{local}" && !isSection) {
        unknown.push(`line ${at}: ${tag}`);
      }
    }
  }
  if (unknown.length > 0) {
    const hint = headings
      ? " (a {manager=<handle>} or {team=<platform>:<id>} is a whole heading)"
      : "";
    throw new WorkspaceFileError(
      `${file} has tags this version doesn't know, so remove each one${hint}: ${unknown.join(", ")}`,
    );
  }
  return {
    lines,
    // Commented or not: a marker beside an entry must never fail open.
    localLines: body.split(/\r?\n/).flatMap((line, i) => {
      return line.includes("{local}") ? [bodyLine + i] : [];
    }),
  };
}

/** A `## ` heading line, capturing its text; a `###` is no heading. */
export const HEADING = /^##(?!#)\s*(.*)$/;
/** A manager or team's `nicknames:` line, capturing the names. */
const NICKNAMES_LINE = /^nicknames:(.*)$/i;
/** The league section's `type:` line. */
const TYPE_LINE = /^type:/i;

/** A line of lore without its bullet. */
export function itemOf(line: string): string {
  return line.replace(/^[-*]\s+/, "");
}

/** A line of `lore.md` as written, its line number, and as `loadLore` reads it: no comments, trimmed. */
export interface LoreLine {
  text: string;
  at: number;
  read: string;
}

/** A `lore.md` as its lines: those above the first section, then each section's, heading first. */
export interface LoreLines {
  top: LoreLine[];
  sections: { name: string; lines: LoreLine[] }[];
}

/** Splits `lore.md`'s text at its `## ` headings, as `loadLore` finds them outside comments. */
export function loreLines(text: string): LoreLines {
  const read = withoutComments(text).split("\n");
  const out: LoreLines = { top: [], sections: [] };
  for (const [i, written] of text.split("\n").entries()) {
    const line = { text: written, at: i + 1, read: read[i]?.trim() ?? "" };
    const heading = HEADING.exec(line.read)?.[1];
    const last = out.sections.at(-1);
    if (heading !== undefined) {
      out.sections.push({ name: sectionName(heading), lines: [line] });
    } else if (last) last.lines.push(line);
    else out.top.push(line);
  }
  return out;
}

/**
 * Whether a line, as `loadLore` reads it, is one the lore step writes in this
 * section: a `nicknames:` line, or the league's `type:` line.
 */
export function isStepLine(section: string, read: string): boolean {
  const item = itemOf(read);
  return (
    NICKNAMES_LINE.test(item) || (section === "league" && TYPE_LINE.test(item))
  );
}
const SECTION_TAG = /^\{(?:manager=([^{}\s=]+)|team=([a-z]+:[^{}\s:=]+))\}$/;

/** A comment's text removed, its line breaks kept so line numbers hold. */
export function withoutComments(body: string): string {
  return body.replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, ""));
}

function newSection(
  heading: string,
  line: number,
  sections: LoreSection[],
): LoreSection {
  const name = sectionName(heading);
  if (!name) {
    throw new WorkspaceFileError(
      `lore.md line ${line}: this heading has no words a {lore=…} tag could cite`,
    );
  }
  if (name === WEEK_SECTION) {
    throw new WorkspaceFileError(
      `lore.md line ${line}: a section can't be named ${WEEK_SECTION}, since a week note's {lore=${WEEK_SECTION}} cites that name; rename this heading`,
    );
  }
  const earlier = sections.find((s) => s.name === name);
  if (earlier) {
    throw new WorkspaceFileError(
      `lore.md has two sections named ${name}, on lines ${earlier.line} and ${line}`,
    );
  }
  return { name, line, nicknames: [], entries: [] };
}

/**
 * The name a heading gives its section: `manager:bo` or `team:sleeper:3` for a
 * section's tag, else `headingName`'s. Empty when no tag could cite it.
 */
export function sectionName(heading: string): string {
  const tag = SECTION_TAG.exec(heading);
  if (!tag) return headingName(heading);
  return tag[1] ? `manager:${tag[1]}` : `team:${tag[2]}`;
}

/** A heading as a tag can cite it, since a tag holds no spaces. */
export function headingName(heading: string): string {
  return heading
    .replace(/\{[^{}]*\}/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-|-$/g, "");
}

function addNicknames(
  section: LoreSection | undefined,
  line: string,
  at: number,
): void {
  if (!section || !/^(manager|team):/.test(section.name)) {
    throw new WorkspaceFileError(
      `lore.md line ${at}: nicknames belong in a manager or team section`,
    );
  }
  if (section.nicknames.length > 0) {
    throw new WorkspaceFileError(
      `lore.md line ${at}: ${section.name} already has its one nicknames: line`,
    );
  }
  section.nicknames = line
    .split(",")
    .map((n) => n.trim())
    .filter(Boolean);
}

function leagueType(value: string, lore: Lore, at: number): LeagueType {
  if (lore.type) {
    throw new WorkspaceFileError(
      `lore.md line ${at}: the league already has its one type: line`,
    );
  }
  const type = LEAGUE_TYPES.find((t) => t === value);
  if (!type) {
    throw new WorkspaceFileError(
      `lore.md line ${at}: the league's type is work, family, friends or other, not "${value}"`,
    );
  }
  return type;
}

/** A manager section's handle; any other section has none. */
function handleOf(s: LoreSection): string | undefined {
  return /^manager:(.*)$/.exec(s.name)?.[1];
}

/** Every name lore gives a manager: each handle and its nicknames. */
export function managerNames(lore: Lore): string[] {
  return lore.sections.flatMap((s) => {
    const handle = handleOf(s);
    return handle === undefined ? [] : [handle, ...s.nicknames];
  });
}

/** A lore section as the draft context holds it. */
export interface SentLoreSection {
  name: string;
  /** The teams in this league it's about, for a manager or team section. */
  teams: TeamId[];
  nicknames: string[];
  entries: string[];
}

/** The lore a draft may send. */
export interface SentLore {
  type?: LeagueType;
  sections: SentLoreSection[];
  /** Each off-limits topic, which every prose prompt states as a rule. */
  offLimits: string[];
}

/**
 * What a draft may send of the lore, and why anything written was held back.
 * A manager with no team in this league isn't sent: a departed manager's lore
 * is simply kept, and a handle with no link can't be told from one, nor placed
 * on a team, so it's held back with a warning. A section with nothing in it
 * says nothing.
 */
export function sentLore(
  lore: Lore,
  league: League,
  handles: Workspace["handles"],
): { lore: SentLore; warnings: string[] } {
  const sections: SentLoreSection[] = [];
  const warnings: string[] = [];
  for (const s of lore.sections) {
    if (s.nicknames.length === 0 && s.entries.length === 0) continue;
    const teams = teamsOf(s, league, handles);
    const handle = handleOf(s);
    if (handle !== undefined && teams.length === 0) {
      if ((handles[handle] ?? []).length === 0) {
        warnings.push(
          `lore.md line ${s.line}: ${s.name} isn't sent, because workspace.md's handles link ${handle} to no account. Link it, or the LLM won't see this section.`,
        );
      }
      continue;
    }
    const { name, nicknames, entries } = s;
    sections.push({ name, teams, nicknames, entries });
  }
  return {
    lore: {
      ...(lore.type && { type: lore.type }),
      sections,
      offLimits: lore.offLimits,
    },
    warnings,
  };
}

/**
 * Stops a draft on any `{local}` in lore or its week note: no entry marked so
 * may reach the LLM.
 */
export function refuseLocal(lore: Lore): void {
  refuseLocalLines("lore.md", lore.localLines);
  if (lore.weekNote) {
    refuseLocalLines(lore.weekNote.file, lore.weekNote.localLines);
  }
}

/** Stops on any `{local}` at these lines of `file`, which isn't supported yet. */
export function refuseLocalLines(file: string, lines: number[]): void {
  if (lines.length > 0) {
    throw new WorkspaceFileError(
      `${file} line${lines.length > 1 ? "s" : ""} ${lines.join(", ")}: local-only isn't supported yet; remove the entry or the marker`,
    );
  }
}

/**
 * The teams in this league a section's nicknames count for: a team section's
 * own team, or the teams a manager section's handle runs through its linked
 * accounts. A departed manager, or a handle with no link, has none.
 */
function teamsOf(
  s: LoreSection,
  league: LeagueNames,
  handles: Workspace["handles"],
): TeamId[] {
  const manager = handleOf(s);
  if (manager !== undefined) {
    return teamsOfAccounts(league, handles[manager] ?? []);
  }
  const team = /^team:(.*)$/.exec(s.name)?.[1];
  return league.teams.filter((t) => t.id === team).map((t) => t.id);
}

/**
 * Every team's names for the validator: its name, its managers' display names
 * and lore's nicknames, plus the lore sections a tag may cite. A nickname that
 * would read as two holders' is a load error naming both, unless they come to
 * one team, as a manager and their own team do. Given `onLeagueClash`, one
 * that reads as another team's name is told to it and left out instead, since
 * that league can't be edited and the name counts only for its own team.
 */
export function validatorNames(
  lore: Lore,
  league: LeagueNames,
  handles: Workspace["handles"],
  stakes: Stakes = UNRECORDED,
  onLeagueClash?: (clash: NicknameClash) => void,
): ValidatorNames {
  const nicknames = Object.fromEntries(
    league.teams.map((t) => [
      t.id,
      [t.name, ...t.managers.map((m) => m.displayName)],
    ]),
  ) as Record<TeamId, string[]>;
  const taken = league.teams.flatMap((t) =>
    (nicknames[t.id] ?? []).map((name) => ({ name, team: t })),
  );

  const written: { name: string; holder: string; teams: TeamId[] }[] = [];
  for (const s of lore.sections) {
    const teams = teamsOf(s, league, handles);
    for (const n of s.nicknames) {
      const held = written.find(
        (w) =>
          w.holder !== s.name &&
          !comeToOneTeam(w.teams, teams) &&
          readAsOne(w.name, n),
      );
      if (held) throwClash({ nickname: n, section: held.holder, team: s.name });
      const other = taken.find(
        ({ name, team }) => !teams.includes(team.id) && readAsOne(name, n),
      );
      if (other) {
        const clash = {
          nickname: n,
          section: s.name,
          team: `${other.team.name} (${other.team.id})`,
        };
        if (!onLeagueClash) throwClash(clash);
        onLeagueClash(clash);
        continue;
      }
      written.push({ name: n, holder: s.name, teams });
      for (const team of teams) nicknames[team]?.push(n);
    }
  }
  return {
    nicknames,
    sections: {
      lore: lore.sections.map((s) => s.name),
      ...stakesSectionNames(stakes),
    },
    ...(stakes.kind === "none" ? { noStakes: true } : {}),
    ...(stakes.kind === "recorded"
      ? {
          houseRules: stakes.houseRules.map((r) => ({
            id: r.id,
            name: r.name,
            ...(r.trigger ? { trigger: r.trigger.kind } : {}),
          })),
        }
      : {}),
  };
}

/** Whether two holders mean the same team; holders with no team don't. */
function comeToOneTeam(a: TeamId[], b: TeamId[]): boolean {
  return a.length > 0 && a.length === b.length && a.every((t) => b.includes(t));
}

/**
 * Whether a sentence using one name also reads as the other: they're the same,
 * or one holds the other as whole words, as "Bench Mob" holds "Mob".
 */
function readAsOne(a: string, b: string): boolean {
  const [x, y] = [normalize(a), normalize(b)];
  return wholeWords(x).test(y) || wholeWords(y).test(x);
}

/** A lore nickname that reads as another team's name in one version of the league. */
export interface NicknameClash {
  nickname: string;
  /** The lore section giving the nickname. */
  section: string;
  /** The team whose name it reads as, with its ID. */
  team: string;
}

/** The start of every clash's message: the nickname and both holders. */
export function clashText(c: NicknameClash): string {
  return `lore.md: the nickname "${c.nickname}" points at both ${c.section} and ${c.team}`;
}

/** What a command with fresh data says of a clash that `draft` would stop on. */
export function freshClashWarning(c: NicknameClash): string {
  return `${clashText(c)} in the fresh data. Keep it on one: \`draft\`, and \`refresh\` onto changed data, stop on it`;
}

function throwClash(c: NicknameClash): never {
  throw new WorkspaceFileError(`${clashText(c)}; keep it on one`);
}
