import type { DraftContext } from "./draft-context.ts";
import type { TeamId } from "./league.ts";
import type { FailedSection, SectionKey } from "./llm-gate.ts";
import type { OrderEvidence } from "./validator/types.ts";
/**
 * The standing instructions for a revision: one section revised to the
 * pundit's instruction, under the first draft's claim rules, with the order
 * citable and room to decline.
 */
export declare const REVISION_SYSTEM: string;
/** What a revision is of: the section, its text as the file has it, and the ask. */
export interface RevisionRequest {
    section: SectionKey;
    /**
     * The section as it stands in the draft, tags included: for the intro,
     * without its correction lines, which the LLM never sees.
     */
    text: string;
    instruction: string;
    /** Each team's order evidence in the draft as it stands. */
    order: Record<TeamId, OrderEvidence>;
    /** Whether a ranking was published before, to measure movement from. */
    baseline: boolean;
}
/** The material for one revision: the first draft's, the order, the section and the instruction. */
export declare function revisionPrompt(ctx: DraftContext, req: RevisionRequest): string;
/**
 * A retry after the LLM gate: the revision's material again, then the
 * revision as written with the validator's complaints.
 */
export declare function revisionRetryPrompt(ctx: DraftContext, req: RevisionRequest, failed: FailedSection): string;
/** A failed revision's complaints, as the LLM is told them on a retry. */
export declare function revisionComplaints(failed: FailedSection): string[];
/** A revision reply: the revised section (empty when none), or the decline's reason. */
export type RevisionReply = {
    text: string;
} | {
    declined: string;
};
/**
 * Reads a revision reply. The first `{declined}` section, or the first for
 * the section revised, counts; a heading for another section ends the one
 * before it and is dropped.
 */
export declare function readRevision(text: string, section: SectionKey): RevisionReply;
