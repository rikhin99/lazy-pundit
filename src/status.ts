import { readFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  type CheckedDraft,
  checkDraft,
  latestDraftWeekIn,
  type Problem,
} from "./check.ts";
import { readConfig } from "./config.ts";
import { diff } from "./data-diff.ts";
import type { Deps } from "./deps.ts";
import { setFrontMatterValue } from "./front-matter.ts";
import type { League } from "./league.ts";
import { frozenCopy, parseRanking } from "./ranking-file.ts";
import { lastCompleteSnapshot } from "./refresh.ts";
import { llmProseFile } from "./revise.ts";
import type { Platform } from "./snapshot.ts";
import { rankingsDir, readWorkspace } from "./workspace.ts";

/** Where a draft's prose came from, as its LLM prose file records it. */
export type ProseSource = "stat lines" | "LLM" | "assistant" | "mixed";

/** Where a ranking week's draft stands against its frozen copy. */
export type PublishState =
  | "published"
  | "changed since publishing"
  | "not published";

/** Where a league stands, as its status line says it. */
export interface LeagueStatus {
  slug: string;
  platform: Platform;
  /** The last scored week in the last complete snapshot on disk, or none without one. */
  lastScoredWeek?: number;
  /** The latest draft, or none when the season has no draft. */
  draft?: {
    week: number;
    proseSource: ProseSource;
    /** How many hard and soft problems `check` lists for it. */
    problems: { hard: number; soft: number };
    publishState: PublishState;
    /** Whether the last complete snapshot on disk has data changes against the draft's. */
    dataChanged: boolean;
  };
  /** The status line. */
  line: string;
}

/**
 * The status line of the league workspace at `workspaceDir`. It reads the
 * workspace and `config.yaml` alone: nothing is fetched or written. A draft
 * that can't be checked stops it, as it stops `check`.
 */
export async function status(
  workspaceDir: string,
  deps: Pick<Deps, "configDir">,
): Promise<LeagueStatus> {
  const ws = await readWorkspace(workspaceDir);
  const slug = await slugOf(workspaceDir, deps);
  const last = await lastCompleteSnapshot(ws);
  const lastScoredWeek = last?.league.lastScoredWeek;
  const platform = ws.season.platform;
  const columns = [
    slug,
    platform,
    lastScoredWeek === undefined
      ? "no snapshot"
      : `scored week ${lastScoredWeek}`,
  ];
  const shown = {
    slug,
    platform,
    ...(lastScoredWeek !== undefined && { lastScoredWeek }),
  };
  if ((await latestDraftWeekIn(rankingsDir(ws))) === undefined) {
    columns.push("no draft");
    return { ...shown, line: columns.join(" · ") };
  }

  const checked = await checkDraft(workspaceDir, { autoTag: false });
  const count = (severity: Problem["severity"]) =>
    checked.problems.filter((p) => p.severity === severity).length;
  const draft = {
    week: checked.week,
    proseSource: await proseSourceOf(checked),
    problems: { hard: count("hard"), soft: count("soft") },
    publishState: await publishStateOf(checked),
    dataChanged: last !== undefined && dataChanged(checked, last.league),
  };
  columns.push(
    `draft week ${draft.week}`,
    draft.proseSource,
    `${draft.problems.hard} hard, ${draft.problems.soft} soft`,
    draft.publishState,
    draft.dataChanged ? "data changed" : "data unchanged",
  );
  return { ...shown, draft, line: columns.join(" · ") };
}

/**
 * The draft's prose source from its LLM prose file: stat lines with none, or
 * with one left by a draft made before it (another `created_at`). Sections the
 * file doesn't hold are stat lines, and don't make a draft mixed.
 */
async function proseSourceOf(checked: CheckedDraft): Promise<ProseSource> {
  const { prose, byAssistant } = await llmProseFile(checked);
  const sections = [
    ...(prose.intro ? ["intro"] : []),
    ...Object.keys(prose.blurbs),
  ];
  if (sections.length === 0) return "stat lines";
  const assistant = new Set<string>(byAssistant);
  const assisted = sections.filter((s) => assistant.has(s)).length;
  if (assisted === 0) return "LLM";
  return assisted === sections.length ? "assistant" : "mixed";
}

/**
 * The draft against its week's frozen copy: published when freezing the draft
 * as it stands, with that copy's publish record, gives that copy back. A
 * refresh that found no change moves only `checked_at`, so that line isn't
 * compared.
 */
async function publishStateOf(checked: CheckedDraft): Promise<PublishState> {
  const name = `${checked.stem}.published.md`;
  const frozen = await readIfThere(join(checked.dir, name));
  if (frozen === undefined) return "not published";
  const { meta } = parseRanking(name, frozen);
  const draft = setFrontMatterValue(
    name,
    checked.text,
    "checked_at",
    meta.checked_at,
  );
  const refrozen = frozenCopy(name, draft, {
    edition: meta.edition ?? 1,
    firstPublishedAt: meta.first_published_at ?? "",
    blurbProblems: meta.blurb_problems ?? { hard: 0, soft: 0 },
    logEntries: meta.log_entries ?? [],
    ...(!isDeepStrictEqual(
      meta.house_rule_outcomes,
      checked.ranking.meta.house_rule_outcomes,
    ) &&
      meta.house_rule_outcomes && {
        houseRuleOutcomes: meta.house_rule_outcomes,
      }),
  });
  return refrozen === frozen ? "published" : "changed since publishing";
}

/** Whether `newest` has data changes against the draft's own snapshot. */
function dataChanged(checked: CheckedDraft, newest: League): boolean {
  const { week, in_progress_week } = checked.ranking.meta;
  return diff(checked.league, newest, week, in_progress_week).length > 0;
}

async function readIfThere(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw err;
  }
}

/**
 * The league slug `config.yaml` lists the workspace under, or else its
 * folder's name, which `init` names after the slug.
 */
async function slugOf(
  workspaceDir: string,
  deps: Pick<Deps, "configDir">,
): Promise<string> {
  const dir = resolve(workspaceDir);
  const listed = Object.entries((await readConfig(deps))?.workspaces ?? {});
  return listed.find(([, path]) => resolve(path) === dir)?.[0] ?? basename(dir);
}
