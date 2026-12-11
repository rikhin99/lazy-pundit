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
import { type ProseSource, proseSourceOf } from "./llm-prose-file.ts";
import { newestScoredWeek } from "./newest-scored-week.ts";
import type { PresetName } from "./persona.ts";
import { type PublishState, publishStateOf } from "./publish.ts";
import { lastCompleteSnapshot } from "./refresh.ts";
import { llmProseFile } from "./revise.ts";
import type { Platform } from "./snapshot.ts";
import { rankingsDir, readWorkspace } from "./workspace.ts";

export type { ProseSource, PublishState };

/** Where a league stands, as its status line says it. */
export interface LeagueStatus {
  slug: string;
  platform: Platform;
  /**
   * The newer of the last complete snapshot's last scored week and the newest
   * scored week `refresh` recorded, or none without either. The line marks it
   * `(not drafted)` when it's later than the draft's week.
   */
  lastScoredWeek?: number;
  /** The latest draft, or none when the season has no draft. */
  draft?: {
    week: number;
    proseSource: ProseSource;
    /** The preset of the persona the draft was written in, from its front matter. */
    persona: PresetName;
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
  const lastScoredWeek = laterWeek(
    last?.league.lastScoredWeek,
    await newestScoredWeek(ws),
  );
  const platform = ws.season.platform;
  const scored =
    lastScoredWeek === undefined
      ? "no snapshot"
      : `scored week ${lastScoredWeek}`;
  const shown = {
    slug,
    platform,
    ...(lastScoredWeek !== undefined && { lastScoredWeek }),
  };
  const head = [slug, platform];
  if ((await latestDraftWeekIn(rankingsDir(ws))) === undefined) {
    return { ...shown, line: [...head, scored, "no draft"].join(" · ") };
  }

  const checked = await checkDraft(workspaceDir, { autoTag: false });
  const count = (severity: Problem["severity"]) =>
    checked.problems.filter((p) => p.severity === severity).length;
  const draft = {
    week: checked.week,
    proseSource: await draftProseSource(checked),
    persona: checked.ranking.meta.persona.preset,
    problems: { hard: count("hard"), soft: count("soft") },
    publishState: await publishStateOf(checked),
    dataChanged: last !== undefined && dataChanged(checked, last.league),
  };
  const notDrafted =
    lastScoredWeek !== undefined && lastScoredWeek > draft.week;
  const columns = [
    ...head,
    notDrafted ? `${scored} (not drafted)` : scored,
    `draft week ${draft.week}`,
    draft.proseSource,
    draft.persona,
    `${draft.problems.hard} hard, ${draft.problems.soft} soft`,
    draft.publishState,
    draft.dataChanged ? "data changed" : "data unchanged",
  ];
  return { ...shown, draft, line: columns.join(" · ") };
}

/** The later of two weeks, either of which may be missing. */
function laterWeek(
  a: number | undefined,
  b: number | undefined,
): number | undefined {
  if (a === undefined) return b;
  return b === undefined ? a : Math.max(a, b);
}

/**
 * The draft's prose source from its LLM prose file: stat lines with none, or
 * with one left by a draft made before it (another `created_at`).
 */
async function draftProseSource(checked: CheckedDraft): Promise<ProseSource> {
  const { prose, byAssistant } = await llmProseFile(checked);
  return proseSourceOf(prose, byAssistant);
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
