import type { DraftContext } from "./draft-context.ts";
import type { TeamId } from "./league.ts";
import type { FailedSection, GateFaults } from "./llm-gate.ts";
import { type Persona } from "./persona.ts";
import type { EvidenceValue } from "./validator/types.ts";
/**
 * The claim rules every prompt states, with `order` (what may be said of a
 * team's place in the power ranking) as the rule after the citation ones.
 */
export declare function claimRules(order: string): string;
/** How every prompt says to read the evidence pack's IDs. */
export declare const READING_THE_EVIDENCE = "Reading the evidence\n- record is wins-losses(-ties); allplay is the record had the team played every other team every week; streak is W, L or T and the run length.\n- Every rank counts from the highest value: rank 1 has the most (for pa_rank, the most points scored against it). standing is the place in the league standings.\n- w<N>. IDs are that week's stats; w<N>.top, .zeros and .benchmiss name players, with their points under _points.\n- luck is actual wins minus the wins expected from all-play; form3 averages the last three weeks played.\n- A value that names a team is shown as the team's name. wk.clinched and wk.eliminated can name several: the teams whose playoff status changed this week. wk.knocked_out names the teams knocked out of the playoffs this week.\n- stakes.pot is the pot and stakes.payout_<n> what final place n wins, in dollars. wk.rule.<id> names this week's trigger winners for house rule <id>, several when tied; rule.<id>.count is how many times the team has triggered it this season, and rule.<id>.winnings what those come to so far: a stat, not money paid or owed.\n- rival is the team's rival in this week's rivalry week, next_rival its rival next week; wk.rivalry.<n> names the two teams of this week's rivalry n, and wk.rivalry.<n>.winner the one that won it.\n- platform.playoff_spots, platform.playoff_start and platform.faab_budget are the platform's own settings: how many teams make the playoffs, the week they start and the FAAB budget. platform.trade_deadline is the trade deadline, there only while it's coming up: the last week trades are allowed, or the day they stop.\n- playoffs is clinched_bye, clinched or eliminated, and is there only when settled. A team with no playoffs ID has no status to state: playoff words about it are wrong claims. Say only clinched a spot, clinched a bye or eliminated; looser phrases such as \"playoff lock\" or \"on the bubble\" can never pass.\n- knocked_out is the winners-bracket round the team lost in, and is there only once it's out. Such a team was eliminated, or knocked out of the playoffs, even though its playoffs still says it clinched; cite knocked_out for that.";
/**
 * The standing instructions for a first draft: the claim rules, what not to
 * say and the reply format. It holds nothing about the league, so it stays
 * the same from call to call.
 */
export declare const FIRST_DRAFT_SYSTEM: string;
/**
 * What the prompt says about the in-progress week whose stats the evidence
 * holds, or nothing when it holds none: those scores can still change, so
 * the week gets no result, only "so far".
 */
export declare function inProgressBlock(ctx: DraftContext): string;
/**
 * What the prompt says about the drastic corrections among the league items,
 * or nothing when there are none: the intro already opens with a line for
 * each, and a carried blurb may state the result as it was.
 */
export declare function correctionsBlock(ctx: DraftContext): string;
/**
 * Each evidence item as an `id: value` line, a value naming teams shown by
 * their names.
 */
export declare function evidenceLines(ctx: DraftContext, ev: Record<string, EvidenceValue>): string[];
/**
 * Each team's part of a prompt: its name, managers and evidence, with `extra`
 * evidence after the pack's (a revision's order evidence), then its last
 * published blurb.
 */
export declare function teamBlocks(ctx: DraftContext, extra?: Partial<Record<TeamId, Record<string, EvidenceValue>>>): string;
/**
 * What every prompt opens with, through the league-wide items: the league
 * and week, the in-progress and corrections parts when they apply, the
 * persona with `bestLine`'s sentence (as `personaInstructions` takes it),
 * the off-limits topics, the lore, the recent lore with `reuse` (when a joke
 * may come back) and the stakes. Each line is followed by a blank one.
 */
export declare function promptHead(ctx: DraftContext, bestLine: (what: string, unit: string) => string, reuse: string): string[];
/** The material for one first draft: the persona, the teams and their evidence. */
export declare function firstDraftPrompt(ctx: DraftContext): string;
/**
 * The recent lore as the prompt holds it, one line per citation, or nothing
 * when there's none. `reuse` says when a joke may come back.
 */
export declare function recentLoreBlock(ctx: DraftContext, reuse: string): string;
/**
 * The stakes as the prompt holds them: nothing when unrecorded, a line for
 * bragging rights only, or the recorded rules, rivalry weeks, stakes
 * sections and the Log entries sent.
 */
export declare function stakesBlock(ctx: DraftContext): string;
/**
 * The off-limits topics as a rule, apart from the lore so the LLM reads them
 * as no context to cite, or nothing when there are none.
 */
export declare function offLimitsBlock(ctx: DraftContext): string;
/**
 * The lore as the prompt holds it, or nothing when there's none. A manager's
 * section says which team they manage, since lore names them by handle.
 */
export declare function loreBlock(ctx: DraftContext): string;
/**
 * A retry after the LLM gate: the first draft's material, then the sections
 * to rewrite.
 */
export declare function rewritePrompt(ctx: DraftContext, failing: FailedSection[]): string;
/**
 * A retry's rewrite part: each failing section as it was written with the
 * validator's complaints, asking for those sections alone.
 */
export declare function sectionsToRewrite(ctx: DraftContext, failing: FailedSection[]): string;
/** Each fault in a section, as the LLM is told it on a retry. */
export declare function complaints(f: GateFaults): string[];
/**
 * The persona as instructions. `bestLine` gives the sentence on opening with
 * the best line, from what the shape line covers (`each blurb`) and its unit
 * (`sentence` or `bullet`), since a first draft and a revision word it apart.
 */
export declare function personaInstructions(p: Persona, bestLine: (what: string, unit: string) => string): string;
/** The blurbs and intro a reply holds, by section. */
export interface WrittenProse {
    intro?: string;
    teams: Partial<Record<TeamId, string>>;
}
/** A reply's section heading: `## {intro}` or `## {team=<team id>}`, the ID in group 2. */
export declare const SECTION: RegExp;
/**
 * Reads a reply in the format the prompt asks for. Text before the first
 * heading, a team that isn't in the league, an intro the persona turns off
 * and an empty section are dropped; when a section comes twice, the first
 * stands.
 */
export declare function readReply(text: string, ctx: DraftContext): WrittenProse;
