import {
  eachLeague,
  isolated,
  type LeagueOutcome,
  type ListedLeague,
} from "./all-leagues.ts";
import type { Deps } from "./deps.ts";
import {
  type PreparedPublish,
  type PublishResult,
  preparePublish,
  relaxedPersona,
  writePublished,
} from "./publish.ts";
import { type PublishState, status } from "./status.ts";

/** What a held league is told on the summary. */
const HELD = "held: fix it or publish it alone";

/** Why `publish --all` skips a league. */
type SkipReason = "no draft" | "already published and unchanged";

/**
 * How one league stands before `publish --all` asks: skipped (no draft, or
 * already published and unchanged), held, selected to publish, or failed
 * with the reason its draft couldn't be checked.
 */
export type PlannedLeague = ListedLeague &
  (
    | {
        outcome: "skipped";
        reason: SkipReason;
        /** `<slug>: skipped, <reason>`. */
        line: string;
      }
    | {
        outcome: "held" | "selected";
        week: number;
        publishState: PublishState;
        /** League, week, hard and soft problems and publish state. */
        line: string;
        /** Said under the line: the warnings, the preseason note and why it's held. */
        notes: string[];
      }
    | { outcome: "failed"; reason: string }
  );

/** What publishing wrote for one league under `publish --all`. */
export type PublishedLeague = Pick<
  Extract<PublishResult, { published: true }>,
  | "week"
  | "publishedPath"
  | "textPath"
  | "stylePaths"
  | "written"
  | "keptEdition"
  | "problems"
  | "images"
  | "imageNotes"
>;

export interface PublishAllOptions {
  /** Publish the selected leagues without asking. Held ones stay held. */
  yes?: boolean;
  /**
   * Asked once, with the selected leagues' slugs, unless `yes`: true
   * publishes them. With no one to ask, nothing is published.
   */
  confirm?: (slugs: string[]) => Promise<boolean>;
  /** Told each league as it's planned, before anything is asked. */
  onPlanned?: (league: PlannedLeague) => void;
  /** Told the selected leagues' slugs once every league is planned. */
  onSelected?: (slugs: string[]) => void;
  /** Told each selected league's outcome as its publish ends. */
  onPublished?: (outcome: LeagueOutcome<PublishedLeague>) => void;
  /** How a `PublishWriteError` shows a file's path. */
  showPath?: (path: string) => string;
}

export interface PublishAllResult {
  leagues: PlannedLeague[];
  /** How the one question went, or why it wasn't asked. */
  answer: "yes" | "no" | "no one to ask" | "nothing to publish";
  /** Each selected league's publish, done or failed; none unless answered yes. */
  published: LeagueOutcome<PublishedLeague>[];
  /** The no-Chrome note, once for the run, when a publish found no Chrome. */
  chromeNote?: string;
}

/**
 * `publish --all`: checks the latest draft of every league workspace
 * `config.yaml` lists, selects each one that's not published, changed since
 * publishing or published with outputs missing (whose publish writes only
 * those), holds back any whose publish would ask first, asks once
 * about the selected ones, then publishes them, each in isolation and
 * without the clipboard.
 */
export async function publishAll(
  deps: Deps,
  opts: PublishAllOptions = {},
): Promise<PublishAllResult> {
  // Each selected league with its prepared publish, in listed order.
  const selected: { league: ListedLeague; prepared: PreparedPublish }[] = [];
  const leagues: PlannedLeague[] = [];
  await eachLeague(
    deps,
    async (league) => {
      const planned = await plan(league, deps);
      if (planned.league.outcome === "selected" && planned.prepared) {
        selected.push({ league, prepared: planned.prepared });
      }
      return planned.league;
    },
    (o) => {
      const league: PlannedLeague =
        o.outcome === "done"
          ? o.result
          : { slug: o.slug, dir: o.dir, outcome: "failed", reason: o.reason };
      leagues.push(league);
      opts.onPlanned?.(league);
    },
  );

  const slugs = selected.map((s) => s.league.slug);
  opts.onSelected?.(slugs);
  const answer = await answerFor(slugs, opts);
  if (answer !== "yes") return { leagues, answer, published: [] };

  const published: LeagueOutcome<PublishedLeague>[] = [];
  let chromeNote: string | undefined;
  for (const { league, prepared } of selected) {
    const outcome = await isolated(league, async () => {
      const result = await writePublished(prepared, deps, {
        showPath: opts.showPath ?? ((path) => path),
        copy: false,
      });
      chromeNote ??= result.chromeNote;
      const { week, publishedPath, textPath, stylePaths, written, problems } =
        result;
      return {
        week,
        publishedPath,
        textPath,
        stylePaths,
        written,
        ...(result.keptEdition !== undefined && {
          keptEdition: result.keptEdition,
        }),
        problems,
        images: result.images,
        imageNotes: result.imageNotes,
      };
    });
    published.push(outcome);
    opts.onPublished?.(outcome);
  }
  return { leagues, answer, published, ...(chromeNote && { chromeNote }) };
}

/** How the one question about the selected leagues goes, or why it isn't asked. */
async function answerFor(
  slugs: string[],
  { yes, confirm }: PublishAllOptions,
): Promise<PublishAllResult["answer"]> {
  if (slugs.length === 0) return "nothing to publish";
  if (yes) return "yes";
  if (!confirm) return "no one to ask";
  return (await confirm(slugs)) ? "yes" : "no";
}

/**
 * One league's place before the question, and its prepared publish when it's
 * held or selected. A published, unchanged draft is skipped before any fetch.
 */
async function plan(
  { slug, dir }: ListedLeague,
  deps: Deps,
): Promise<{ league: PlannedLeague; prepared?: PreparedPublish }> {
  const { draft } = await status(dir, deps);
  const skipped = (reason: SkipReason) => ({
    league: {
      slug,
      dir,
      outcome: "skipped" as const,
      reason,
      line: `${slug}: skipped, ${reason}`,
    },
  });
  if (!draft) return skipped("no draft");
  if (draft.publishState === "published") {
    return skipped("already published and unchanged");
  }
  const prepared = await preparePublish(dir, deps);
  const { week, problems, hard, warnings, preseasonNote } = prepared;
  const held =
    hard.length > 0 || (await relaxedPersona(prepared)) !== undefined;
  const soft = problems.length - hard.length;
  const line = [
    slug,
    `week ${week}`,
    `${hard.length} hard, ${soft} soft`,
    draft.publishState,
  ].join(" · ");
  const notes = [
    ...warnings,
    ...(preseasonNote ? [preseasonNote] : []),
    ...(held ? [HELD] : []),
  ];
  return {
    league: {
      slug,
      dir,
      outcome: held ? "held" : "selected",
      week,
      publishState: draft.publishState,
      line,
      notes,
    },
    prepared,
  };
}
