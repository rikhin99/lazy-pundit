import type { DraftData } from "./draft-data.ts";
import type { League, TeamId } from "./league.ts";
import type { SentLore } from "./lore.ts";
import type { Persona } from "./persona.ts";
import type { SentStakes } from "./stakes.ts";
import type { EvidencePack } from "./validator/types.ts";

/**
 * Everything the LLM may be told about a league-week, gathered once when a
 * draft begins. An LLM draft, a revision and the eval harness all write from
 * it, and the prompt is built from nothing else.
 *
 * Never in it: credentials, raw payloads, platform account IDs or the
 * platform's emails. Lore is the pundits' own words, so it can hold what they
 * wrote; the personal-data warning says so first.
 */
export interface DraftContext {
  league: string;
  season: string;
  /** The ranking week. */
  week: number;
  /**
   * The in-progress week whose own stats the evidence holds
   * (`--include-in-progress`): scores so far, which can still change.
   */
  inProgressWeek?: number;
  /** Each team by name, with its managers' display names. */
  teams: { id: TeamId; name: string; managers: string[] }[];
  evidence: EvidencePack;
  persona: Persona;
  /** The lore, without what a departed manager's sections or comments hold. */
  lore: SentLore;
  /** The season's stakes, with only the Log entries a draft may send. */
  stakes: SentStakes;
  /**
   * Each team's last published blurb, if a ranking was published before. It's
   * the pundit's published words, so it may repeat lore about a manager who
   * has since left.
   */
  lastBlurbs?: LastBlurbs;
  /**
   * The recent lore: each lore citation in the season's last three published
   * weeks, oldest first, each week's intro before its teams in ranking order.
   * A cited section may since have left `lore.md`.
   */
  recentLore: LoreCitation[];
}

/** One lore citation in a recent published week. */
export interface LoreCitation {
  week: number;
  /** The tag's section, as `{lore=<section>}` names it. */
  section: string;
  /** The bracketed words that cited it. */
  words: string;
}

/**
 * Each team's blurb in the last published ranking of an earlier week this
 * season, tags stripped: its evidence IDs aren't in this week's pack.
 */
export interface LastBlurbs {
  /** The published ranking's week, which may be before last week. */
  week: number;
  blurbs: Partial<Record<TeamId, string>>;
}

/**
 * The draft context for the ranking week in `data`: a new draft's, or the
 * one a draft was written from, for a revision.
 */
export function draftContext(
  league: League,
  data: Pick<DraftData, "week" | "inProgressWeek" | "evidence">,
  persona: Persona,
  lore: SentLore,
  stakes: SentStakes,
  lastBlurbs: LastBlurbs | undefined,
  recentLore: LoreCitation[],
): DraftContext {
  return {
    league: league.name,
    season: league.season,
    week: data.week,
    ...(data.inProgressWeek !== undefined && {
      inProgressWeek: data.inProgressWeek,
    }),
    teams: league.teams.map((t) => ({
      id: t.id,
      name: t.name,
      managers: t.managers.map((m) => m.displayName),
    })),
    evidence: data.evidence,
    persona,
    lore,
    stakes,
    ...(lastBlurbs ? { lastBlurbs } : {}),
    recentLore,
  };
}
