import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { corrections, uncarriedCorrections } from "./corrections.ts";
import type { LoreCitation } from "./draft-context.ts";
import { draftData } from "./draft-data.ts";
import {
  refuseUneditableFrontMatter,
  WorkspaceFileError,
} from "./front-matter.ts";
import type { League, TeamId } from "./league.ts";
import { loadLeagueFile } from "./league-file.ts";
import type { FailedSection, SectionKey } from "./llm-gate.ts";
import {
  clashText,
  type Lore,
  loadLore,
  type NicknameClash,
  type ValidatorNames,
  validatorNames,
  WEEK_SECTION,
} from "./lore.ts";
import {
  type MovementBaseline,
  movementBaseline,
  moveOf,
  orderEvidence,
} from "./movement.ts";
import { normalizeSnapshot } from "./normalize.ts";
import type { PersonaRecord } from "./persona.ts";
import { isSmallSample } from "./power-score.ts";
import {
  checkOrder,
  lastPublishedMeta,
  parseRanking,
  type RankingFile,
  recentPublished,
} from "./ranking-file.ts";
import {
  readSnapshot,
  type Snapshot,
  SnapshotDamagedError,
  unreadableSnapshotWhy,
} from "./snapshot.ts";
import {
  leagueFileChangeWarnings,
  type Stakes,
  stakesWarnings,
} from "./stakes.ts";
import {
  applyAutoTags,
  type CheckedClaim,
  type ClaimStatus,
  type EvidencePack,
  isHard,
  loreCitations,
  type OrderEvidence,
  stripTags,
  type ValidatorInput,
  validate,
} from "./validator.ts";
import { loadWeekNote, withWeekNote } from "./week-note.ts";
import {
  rankingsDir,
  readWorkspace,
  snapshotsDir,
  type Workspace,
  weekStem,
} from "./workspace.ts";
import { writeWorkspaceFile } from "./workspace-files.ts";

/**
 * One item in the problems list: something in the draft the pundit should
 * see before publishing. The same list backs `check`, `draft`, `publish` and
 * the editing view; the CLI only formats it.
 */
export interface Problem {
  severity: "hard" | "soft";
  /** The section's team, or null for the intro or a league item. */
  team: TeamId | null;
  /** The team's name in the league, "Intro", or "League" for a league item. */
  section: string;
  /** The file line the words are on, or null for a league item, which has none. */
  line: number | null;
  /**
   * The words at fault, as the league would read them. Empty for a league
   * item; an empty tag's is the tag as written.
   */
  text: string;
  /**
   * `moved`: a moved team, away from its starting place. `small-sample`: the
   * small-sample flag, a league item. `no-starting-order`: the
   * no-starting-order flag, a league item. `no-stakes`: the no-stakes flag.
   * `failed-fetch`: the failed-fetch item, a league item only the command
   * that fetched lists. `provisional`: a provisional claim.
   * `correction-timing`: the correction-timing reminder, a league item.
   * `cant-compare`: the can't-compare item, a league item.
   * `correction-missing`: a drastic correction the draft cites nowhere, a
   * league item naming the intro line to add. `relaxed-persona`: the
   * relaxed-persona item, a league item on a draft whose recorded persona
   * relaxes the family league. `lore-repeat`: a lore repeat, at a lore
   * citation whose words recent lore cited. `lore-heavy`: the lore-heavy
   * item, a league item.
   */
  kind:
    | Exclude<ClaimStatus, "verified">
    | "swear"
    | "no-stakes"
    | "unreadable-tag"
    | "moved"
    | "small-sample"
    | "no-starting-order"
    | "failed-fetch"
    | "provisional"
    | "correction-timing"
    | "cant-compare"
    | "correction-missing"
    | "relaxed-persona"
    | "lore-repeat"
    | "lore-heavy";
  /** Why, in words the pundit reads. */
  reason: string;
  /** For a stale claim: what changed since it held. */
  cause?: "refresh" | "reorder";
  /** The evidence ID cited or matched. */
  id?: string;
  /**
   * A gate failure: LLM prose that never passed the LLM gate was written as
   * its best attempt with this fault in it. Only the new draft's list has it.
   */
  gate?: true;
}

export interface CheckResult {
  week: number;
  /** The draft checked. */
  path: string;
  /** Hard first, then in file order. */
  problems: Problem[];
  /** How many claims were auto-tagged in the file. */
  autoTagged: number;
  /** What reading the lore has to say, personal data included. */
  warnings: string[];
}

/**
 * Re-checks the latest draft: every blurb and the intro against the evidence
 * pack and the order as it stands, writing auto-tags back without changing
 * a word. Problems are reported, never fixed.
 */
export async function check(workspaceDir: string): Promise<CheckResult> {
  const { week, path, problems, autoTagged, warnings } =
    await checkDraft(workspaceDir);
  return { week, path, problems, autoTagged, warnings };
}

/** A draft as `check` left it, for publish to freeze. */
export interface CheckedDraft extends CheckResult {
  stem: string;
  dir: string;
  /** The draft's text, auto-tags included. */
  text: string;
  ranking: RankingFile;
  league: League;
  /** The workspace's lore and handles, to name teams in a later league. */
  lore: Lore;
  /** The season's stakes, for evidence on a later league. */
  stakes: Stakes;
  handles: Workspace["handles"];
  /** Each team's order evidence in the checked order. */
  order: Record<TeamId, OrderEvidence>;
  /** The evidence pack the draft was checked against. */
  evidence: EvidencePack;
  /** What movement was measured against, or none before the first publish. */
  baseline?: MovementBaseline;
  /**
   * A warning, also in `warnings`, for each lore nickname that reads as
   * another team's name in the draft's snapshot and so was left out.
   */
  clashWarnings: string[];
  /** Each claim with a problem, provisional ones included, where its words are. */
  problemClaims: ProblemClaim[];
}

/**
 * A claim with a problem, at its words in its section (the intro or a team's
 * blurb) as the league reads it, tags removed. Auto-tags never move these
 * offsets, since they add no word.
 */
export interface ProblemClaim {
  /** The section's team, or null for the intro. */
  team: TeamId | null;
  start: number;
  end: number;
  severity: Problem["severity"];
}

/**
 * Reads, checks and auto-tags the latest draft in the workspace's season.
 * With `autoTag: false` the file is left alone, and an untagged claim that
 * could be auto-tagged is simply verified.
 */
export async function checkDraft(
  workspaceDir: string,
  opts: { autoTag?: boolean } = {},
): Promise<CheckedDraft> {
  const ws = await readWorkspace(workspaceDir);
  const dir = rankingsDir(ws);
  const week = await latestDraftWeek(dir);
  const stem = weekStem(week);
  const name = `${stem}.md`;
  const path = join(dir, name);

  const written = await readDraft(path, name);
  const ranking = parseRanking(name, written);
  // publish and refresh edit the front matter, so refuse what they can't edit.
  refuseUneditableFrontMatter(name, written);
  const league = normalizeSnapshot(
    await readDraftSnapshot(snapshotsDir(ws), ranking.meta.snapshot, name),
  );
  checkOrder(name, ranking, league);

  const { stakes, warnings: leagueFileWarnings } = await loadLeagueFile(ws);
  const found = await corrections(ws, week, league, stakes);
  const { evidence } = draftData(
    league,
    ranking.meta.week,
    stakes,
    ranking.meta.in_progress_week,
    found.items,
  );
  const baseline = await movementBaseline(dir, week);
  const order = orderEvidence(ranking, baseline);
  const startingOrder = Object.fromEntries(
    ranking.meta.starting_order.map((team, i) => [
      team,
      { place: i + 1, move: moveOf(baseline, team as TeamId, i + 1) },
    ]),
  ) as Record<TeamId, OrderEvidence>;
  // Lore as it is now, with this week's note and no other week's.
  const lore = withWeekNote(await loadLore(ws), await loadWeekNote(dir, week));
  // The snapshot's names can't be edited, so a nickname that clashes with one
  // is left out and warned of rather than stopping the check.
  const clashes: NicknameClash[] = [];
  const names = validatorNames(lore, league, ws.handles, stakes, (c) =>
    clashes.push(c),
  );
  const clashWarnings = clashes.map(
    (c) =>
      `${clashText(c)} in ${name}'s snapshot, so this check counts it for ${c.team} only. Remove it from ${c.section} to clear this; \`draft\`, and \`refresh\` onto changed data, stop on it while the platform has that name`,
  );
  const earlier = await earlierEvidence(ws, ranking, stakes);
  const preseason = week === 0;
  const { problems, autoTags, problemClaims } = reviewProse({
    text: written,
    ranking,
    league,
    evidence,
    order,
    validatorNames: names,
    // Week 0's platform order isn't a starting order, so nothing is
    // measured against it: no stale-on-reorder and no moved teams.
    before: preseason
      ? { evidence: earlier.packs }
      : { order: startingOrder, evidence: earlier.packs },
  });
  problems.push(
    ...(preseason
      ? [noStartingOrderFlag()]
      : movedTeams(ranking, order, startingOrder, teamNames(league))),
    ...(isSmallSample(week) ? [smallSampleFlag(week)] : []),
    ...(week > 0 ? [correctionTiming(league)] : []),
    ...relaxedPersona(ranking.meta.persona),
    ...(found.cantCompare
      ? [leagueItem("cant-compare", found.cantCompare)]
      : []),
    ...earlier.cantCompare,
    ...uncarriedCorrections(found.items, written).map((reason) =>
      leagueItem("correction-missing", reason),
    ),
    ...loreRepeats(
      written,
      ranking,
      teamNames(league),
      await recentLore(dir, week, names.sections.lore),
    ),
    ...loreHeavy(ranking),
  );
  problems.sort(byHardThenLine);

  const tagging = opts.autoTag !== false && autoTags.length > 0;
  let text = written;
  if (tagging) {
    text = applyAutoTags(written, autoTags);
    await writeWorkspaceFile(path, text);
  }
  return {
    week,
    path,
    problems,
    autoTagged: tagging ? autoTags.length : 0,
    warnings: [
      ...lore.warnings,
      ...clashWarnings,
      ...leagueFileWarnings,
      ...stakesWarnings(stakes, league),
      ...leagueFileChangeWarnings(stakes, await lastPublishedMeta(dir, week)),
    ],
    stem,
    dir,
    text,
    ranking: tagging ? parseRanking(name, text) : ranking,
    league,
    lore,
    stakes,
    handles: ws.handles,
    order,
    evidence,
    ...(baseline ? { baseline } : {}),
    clashWarnings,
    problemClaims,
  };
}

/**
 * The claims in a checked draft that hold on the data of `from` and fail on the
 * data of `to`: the ones a move between the two makes stale. A nickname that
 * clashes with a name in `to` is left out, as `checkDraft` leaves one out.
 */
export function claimsGoingStale(
  checked: CheckedDraft,
  from: League,
  to: League,
): Problem[] {
  const { week, in_progress_week } = checked.ranking.meta;
  const evidenceOf = (league: League) =>
    draftData(league, week, checked.stakes, in_progress_week).evidence;
  const { problems } = reviewProse({
    text: checked.text,
    ranking: checked.ranking,
    league: to,
    evidence: evidenceOf(to),
    order: checked.order,
    validatorNames: validatorNames(
      checked.lore,
      to,
      checked.handles,
      checked.stakes,
      () => undefined,
    ),
    before: { evidence: [evidenceOf(from)] },
  });
  return problems.filter((p) => p.kind === "stale" && p.cause === "refresh");
}

/**
 * The evidence from a refreshed draft's earlier snapshots, newest first, so a
 * claim true when written reads as stale rather than wrong. A snapshot that's
 * gone, damaged or no longer normalizes never blocks a check: it's left out,
 * a claim that only it could vouch for reads as wrong, and its can't-compare
 * item says why, in `earlier_snapshots` order.
 */
async function earlierEvidence(
  ws: Workspace,
  ranking: RankingFile,
  stakes: Stakes,
): Promise<{ packs: EvidencePack[]; cantCompare: Problem[] }> {
  const packs: EvidencePack[] = [];
  const cantCompare: Problem[] = [];
  for (const id of ranking.meta.earlier_snapshots ?? []) {
    let league: League;
    try {
      league = normalizeSnapshot(await readSnapshot(snapshotsDir(ws), id));
    } catch (err) {
      cantCompare.push(
        leagueItem(
          "cant-compare",
          `can't compare with \`${id}\`, an earlier snapshot of this draft: ${unreadableSnapshotWhy(err)}, so a claim true when written may read as wrong`,
        ),
      );
      continue;
    }
    const { week, in_progress_week } = ranking.meta;
    packs.unshift(draftData(league, week, stakes, in_progress_week).evidence);
  }
  return { packs, cantCompare };
}

function teamNames(league: League): Map<string, string> {
  return new Map(league.teams.map((t) => [t.id, t.name]));
}

/** Validates the intro and every blurb in a draft's `text` against `evidence`. */
function reviewProse(input: {
  text: string;
  ranking: RankingFile;
  league: League;
  evidence: EvidencePack;
  order: Record<TeamId, OrderEvidence>;
  validatorNames: ValidatorNames;
  before: NonNullable<ValidatorInput["before"]>;
}): {
  problems: Problem[];
  autoTags: { start: number; end: number; id: string }[];
  problemClaims: ProblemClaim[];
} {
  const { text: written, ranking, league, evidence, order, before } = input;
  const names = teamNames(league);
  const sections = proseSections(ranking);

  const problems: Problem[] = [];
  const autoTags: { start: number; end: number; id: string }[] = [];
  const problemClaims: ProblemClaim[] = [];
  // Provisional while the week the draft let in is still unscored in its data.
  const recorded = ranking.meta.in_progress_week;
  const inProgress = league.weeks.some((w) => w.week === recorded && !w.scored)
    ? recorded
    : undefined;
  const lineAt = (offset: number) => lineOf(written, offset);
  for (const s of sections) {
    const result = validate({
      text: s.text,
      team: s.team,
      evidence,
      order,
      ...input.validatorNames,
      // The persona the draft was written in, not today's persona.md.
      swearing: ranking.meta.persona.swearing,
      before,
    });
    const at = sectionAt(s, names);
    const plain = stripTags(s.text);
    const claimAt = (c: CheckedClaim, severity: Problem["severity"]) => {
      // A claim starts outside any tag, so the text before it strips whole.
      const from = stripTags(s.text.slice(0, c.start)).length;
      const to = from + stripTags(s.text.slice(c.start, c.end)).length;
      // Its words drop the trailing punctuation the span may still hold.
      const words = plain.slice(from, to).indexOf(c.text);
      const start = words < 0 ? from : from + words;
      const end = words < 0 ? to : start + c.text.length;
      problemClaims.push({ team: s.team, start, end, severity });
    };
    for (const c of result.claims) {
      if (c.status === "verified") {
        // An untagged score cites its two halves through its auto-tags.
        const cited = c.id
          ? [c.id]
          : result.autoTags
              .filter((t) => c.start <= t.start && t.end <= c.end)
              .map((t) => t.id);
        const id = cited.find((i) => i.startsWith(`w${inProgress}.`));
        if (inProgress && id) {
          problems.push({
            ...at,
            severity: "soft",
            line: lineAt(s.start + c.start),
            text: c.text,
            kind: "provisional",
            reason: `week ${inProgress} is still in progress, so this can change once it's scored`,
            id,
          });
          claimAt(c, "soft");
        }
        continue;
      }
      // An empty tag has no words to underline.
      if (c.status !== "empty-tag") {
        claimAt(c, isHard(c.status) ? "hard" : "soft");
      }
      problems.push({
        ...at,
        severity: isHard(c.status) ? "hard" : "soft",
        line: lineAt(s.start + c.start),
        text: c.text,
        kind: c.status,
        reason: c.reason,
        ...(c.cause ? { cause: c.cause } : {}),
        ...(c.id ? { id: c.id } : {}),
      });
    }
    for (const w of result.swears) {
      problems.push({
        ...at,
        severity: "soft",
        line: lineAt(s.start + w.start),
        text: w.word,
        kind: "swear",
        reason: SWEAR_REASON,
      });
    }
    for (const w of result.stakesMentions) {
      problems.push({
        ...at,
        severity: "hard",
        line: lineAt(s.start + w.start),
        text: w.word,
        kind: "no-stakes",
        reason: NO_STAKES_REASON,
      });
    }
    problems.push(...unreadableTags(s, at, lineAt));
    for (const t of result.autoTags) {
      autoTags.push({ ...t, start: s.start + t.start, end: s.start + t.end });
    }
  }
  return { problems, autoTags, problemClaims };
}

/** One section of a draft's prose: the intro or a team's blurb, at its offset in the file. */
interface ProseSection {
  team: TeamId | null;
  text: string;
  start: number;
}

/** The intro, then each team's blurb that has words, in ranking order. */
function proseSections(ranking: RankingFile): ProseSection[] {
  const sections: ProseSection[] = [];
  if (ranking.intro !== undefined) {
    sections.push({
      team: null,
      text: ranking.intro,
      start: ranking.introStart ?? 0,
    });
  }
  for (const e of ranking.entries) {
    if (e.kind === "team" && e.blurb) {
      sections.push({
        team: e.team as TeamId,
        text: e.blurb,
        start: e.blurbStart,
      });
    }
  }
  return sections;
}

/** Where a problem in a section sits: its team, and its name as the league reads it. */
function sectionAt(
  s: ProseSection,
  names: Map<string, string>,
): Pick<Problem, "team" | "section"> {
  return {
    team: s.team,
    section: s.team ? (names.get(s.team) ?? s.team) : "Intro",
  };
}

/** The 1-based line of the file `text` that `offset` falls on. */
function lineOf(text: string, offset: number): number {
  return text.slice(0, offset).split("\n").length;
}

/**
 * The recent lore for a draft of `week`: the lore citations in the season's
 * last three published weeks before it, each week's intro first, then its
 * teams in ranking order. A recent week whose frozen copy can't be opened
 * or parsed is left out, and so is a citation of a section not in
 * `sections` (the lore sections a draft may cite now), since a joke the
 * pundit removed shouldn't be offered again.
 */
export async function recentLore(
  dir: string,
  week: number,
  sections: readonly string[],
): Promise<LoreCitation[]> {
  const weeks = await recentPublished(dir, week, 3);
  return weeks.flatMap(({ week, ranking }) =>
    [
      ranking.intro ?? "",
      ...ranking.entries.flatMap((e) => (e.kind === "team" ? [e.blurb] : [])),
    ].flatMap((text) =>
      loreCitations(text).flatMap(({ section, words }) =>
        // A week note was for its own week only.
        section === WEEK_SECTION || !sections.includes(section)
          ? []
          : [{ week, section, words }],
      ),
    ),
  );
}

/** Cited words as a lore repeat compares them: case, spacing and punctuation at either end ignored. */
function loreWords(words: string): string {
  return words
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
}

/**
 * A lore repeat for each lore citation in the draft whose words a recent
 * lore citation used, naming the latest week that did. `recent` runs
 * oldest week first.
 */
function loreRepeats(
  written: string,
  ranking: RankingFile,
  names: Map<string, string>,
  recent: LoreCitation[],
): Problem[] {
  const latest = new Map<string, LoreCitation>();
  for (const c of recent) {
    const words = loreWords(c.words);
    if (words) latest.set(words, c);
  }
  return proseSections(ranking).flatMap((s) =>
    loreCitations(s.text).flatMap((c) => {
      const earlier = latest.get(loreWords(c.words));
      if (!earlier) return [];
      return [
        {
          ...sectionAt(s, names),
          severity: "soft",
          line: lineOf(written, s.start + c.start),
          text: c.words,
          kind: "lore-repeat",
          reason: `repeats the lore joke from week ${earlier.week} ({lore=${earlier.section}})`,
        } satisfies Problem,
      ];
    }),
  );
}

/**
 * The lore-heavy item, when more than a third of the draft's sections cite
 * lore other than the week note: the intro counts as a section, each team's place as one, and a
 * section counts once however many citations it holds. A week note's
 * citation doesn't count, since it's news the pundit asked for.
 */
function loreHeavy(ranking: RankingFile): Problem[] {
  const teams = ranking.entries.filter((e) => e.kind === "team").length;
  const sections = teams + (ranking.intro !== undefined ? 1 : 0);
  const citing = proseSections(ranking).filter((s) =>
    loreCitations(s.text).some((c) => c.section !== WEEK_SECTION),
  ).length;
  if (citing * 3 <= sections) return [];
  return [
    leagueItem(
      "lore-heavy",
      `lore in ${citing} of ${sections} sections; most blurbs use none, and a ranking uses a few`,
    ),
  ];
}

/** Why a word-list hit is a problem. */
export const SWEAR_REASON = "on the word list, and swearing is off";

/** Why a mention of money, a prize or a punishment is a problem under `stakes: none`. */
export const NO_STAKES_REASON =
  "mentions money, a prize or a punishment, and league.md says stakes: none (bragging rights only)";

/** The no-starting-order flag, on a week-0 draft for its whole life. Never written to the file, as the small-sample flag isn't. */
function noStartingOrderFlag(): Problem {
  return leagueItem(
    "no-starting-order",
    "week 0 has no starting order: the teams are in the platform's order, so order them by gut",
  );
}

/** The small-sample flag. Worked out here, never written to the file, so nothing published can carry it. */
function smallSampleFlag(week: number): Problem {
  return leagueItem(
    "small-sample",
    `week ${week} is early in the season, so the starting order means little yet`,
  );
}

/**
 * The last day each platform makes stat corrections to a scored week, as
 * spec #37's user story 59 gives them.
 */
const CORRECTIONS_THROUGH: Record<League["platform"], string> = {
  sleeper: "Thursday",
  espn: "Saturday",
};

/**
 * The correction-timing reminder. Nothing signals when corrections stop, so
 * every draft of a scored week carries it.
 */
function correctionTiming(league: League): Problem {
  return leagueItem(
    "correction-timing",
    `Scored. Corrections may land through ${CORRECTIONS_THROUGH[league.platform]}`,
  );
}

/**
 * The relaxed-persona item, on every check of a draft whose recorded persona
 * relaxes the family league; none otherwise. It reads the persona the draft
 * was written in, not today's persona.md.
 */
function relaxedPersona(persona: PersonaRecord): Problem[] {
  if (!persona.family_league_relaxed) return [];
  return [
    leagueItem(
      "relaxed-persona",
      `the family league is on, but this draft's persona relaxes it (swearing ${persona.swearing}, teasing ${persona.teasing}); publishing with it asks you to confirm the first time and whenever the persona changes`,
    ),
  ];
}

/** The problems list's order: hard first, then by line, with league items ahead of any line. */
function byHardThenLine(a: Problem, b: Problem): number {
  return (
    Number(b.severity === "hard") - Number(a.severity === "hard") ||
    (a.line ?? 0) - (b.line ?? 0)
  );
}

/**
 * A problems list with a league item only the command knows, such as the
 * failed-fetch item, in its place in the list's order.
 */
export function withLeagueItem(
  problems: Problem[],
  item: Problem | undefined,
): Problem[] {
  return item ? [item, ...problems].sort(byHardThenLine) : problems;
}

/**
 * Whether a problem is a blurb problem: one the validator finds in a blurb or
 * the intro. Named by kind, so a new league item isn't counted by accident.
 */
export function isBlurbProblem(p: Problem): boolean {
  return BLURB_PROBLEM_KINDS.has(p.kind);
}

const BLURB_PROBLEM_KINDS = new Set<Problem["kind"]>([
  "wrong",
  "stale",
  "unknown-id",
  "empty-tag",
  "loose",
  "unchecked",
  "provisional",
  "swear",
  "no-stakes",
  "unreadable-tag",
]);

/** A soft league item: about the whole league, at no team or line. */
export function leagueItem(kind: Problem["kind"], reason: string): Problem {
  return {
    severity: "soft",
    team: null,
    section: "League",
    line: null,
    text: "",
    kind,
    reason,
  };
}

/**
 * A new draft's problems list with each fault of prose that never passed the
 * LLM gate marked as a gate failure where the check lists it: a claim by its
 * text, a word-list hit by its word. A claim the check auto-tagged now cites
 * its evidence and is verified, so it isn't one.
 */
export function withGateFailures(
  checked: CheckedDraft,
  failed: FailedSection[],
): Problem[] {
  if (failed.length === 0) return checked.problems;
  const team = (key: SectionKey) => (key === "intro" ? null : key);
  return checked.problems.map((p) =>
    failed.some(
      (f) =>
        team(f.key) === p.team &&
        (p.kind === "swear"
          ? f.swears.some((w) => w.word === p.text)
          : p.kind === "no-stakes"
            ? f.stakesMentions.some((w) => w.word === p.text)
            : f.claims.some((c) => c.text === p.text)),
    )
      ? { ...p, gate: true as const }
      : p,
  );
}

/**
 * A moved team item for each team the pundit placed away from its starting
 * place, on its heading's line.
 */
function movedTeams(
  ranking: RankingFile,
  order: Record<TeamId, OrderEvidence>,
  startingOrder: Record<TeamId, OrderEvidence>,
  names: Map<string, string>,
): Problem[] {
  const moved: Problem[] = [];
  for (const e of ranking.entries) {
    if (e.kind !== "team") continue;
    const team = e.team as TeamId;
    const now = order[team]?.place;
    const start = startingOrder[team]?.place;
    if (now === undefined || start === undefined || now === start) continue;
    moved.push({
      severity: "soft",
      team,
      section: names.get(team) ?? team,
      line: e.line,
      text: e.label,
      kind: "moved",
      reason: `starting place ${start}, now ${now}`,
    });
  }
  return moved;
}

/**
 * A `[words]{…}` the validator can't read as a tag, such as `{ev = record}`,
 * would reach the league as written.
 */
function unreadableTags(
  s: { team: TeamId | null; text: string; start: number },
  at: { team: TeamId | null; section: string },
  lineAt: (offset: number) => number,
): Problem[] {
  // Anything tag-shaped that stripping leaves untouched isn't a tag it reads.
  return [...s.text.matchAll(/\[[^\][]*\]\{[^{}]*\}/g)]
    .filter((m) => stripTags(m[0]) === m[0])
    .map((m) => ({
      ...at,
      severity: "hard",
      line: lineAt(s.start + m.index),
      text: m[0],
      kind: "unreadable-tag",
      reason:
        "a tag the tool can't read would be published as written; write it as [words]{ev=<id>}",
    }));
}

/** The highest ranking week with a draft in the folder. */
async function latestDraftWeek(dir: string): Promise<number> {
  const week = await latestDraftWeekIn(dir);
  if (week === undefined) {
    throw new WorkspaceFileError(
      `No draft in ${dir}; run \`lazy-pundit draft\` first`,
    );
  }
  return week;
}

/** The highest ranking week with a draft in the folder, or none. */
export async function latestDraftWeekIn(
  dir: string,
): Promise<number | undefined> {
  const names = await readdir(dir).catch(() => []);
  const weeks = names
    .map((n) => /^week-(\d+)\.md$/.exec(n)?.[1])
    .filter((w) => w !== undefined)
    .map(Number);
  return weeks.length === 0 ? undefined : Math.max(...weeks);
}

async function readDraft(path: string, name: string): Promise<string> {
  try {
    return await readFile(path, "utf8");
  } catch (cause) {
    throw new WorkspaceFileError(`No draft ${name}`, { cause });
  }
}

/**
 * The snapshot a draft stands on. Its manifest or a blob it lists being gone
 * (only a hand deletion does that; retention keeps it) or damaged (its file
 * there but unreadable) is a `WorkspaceFileError` with the fix; anything else
 * is thrown as it is.
 */
async function readDraftSnapshot(
  dir: string,
  id: string,
  name: string,
): Promise<Snapshot> {
  try {
    return await readSnapshot(dir, id);
  } catch (cause) {
    const where =
      (cause as NodeJS.ErrnoException).code === "ENOENT"
        ? "missing from"
        : cause instanceof SnapshotDamagedError
          ? "damaged in"
          : undefined;
    if (!where) throw cause;
    throw new WorkspaceFileError(
      `${name} stands on snapshot ${id}, which is ${where} the workspace's snapshots folder, so the draft can't be checked. Move ${name} out of its season folder and run \`lazy-pundit draft\` to start the week again`,
      { cause },
    );
  }
}
