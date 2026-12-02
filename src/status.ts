import { basename, resolve } from "node:path";
import {
  type CheckedDraft,
  checkDraft,
  latestDraftWeekIn,
  type Problem,
} from "./check.ts";
import { readConfig } from "./config.ts";
import { diff } from "./data-diff.ts";
import type { Deps } from "./deps.ts";
import type { League } from "./league.ts";
import { type PublishState, publishStateOf } from "./publish.ts";
import { lastCompleteSnapshot } from "./refresh.ts";
import { llmProseFile } from "./revise.ts";
import type { Platform } from "./snapshot.ts";
import { rankingsDir, readWorkspace } from "./workspace.ts";

/** Where a draft's prose came from, as its LLM prose file records it. */
export type ProseSource = "stat lines" | "LLM" | "assistant" | "mixed";

export type { PublishState };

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

/** Whether `newest` has data changes against the draft's own snapshot. */
function dataChanged(checked: CheckedDraft, newest: League): boolean {
  const { week, in_progress_week } = checked.ranking.meta;
  return diff(checked.league, newest, week, in_progress_week).length > 0;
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
