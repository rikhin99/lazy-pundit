import type { DraftContext } from "./draft-context.ts";
import type { TeamId } from "./league.ts";
import type { FailedSection, SectionKey } from "./llm-gate.ts";
import type { OrderEvidence } from "./validator/types.ts";
/** The standing instructions for a revision of one section. */
export declare const REVISION_SYSTEM: string;
/**
 * The standing instructions for a revision of the whole draft: every section
 * the prompt lists revised to one instruction, or the whole of it declined.
 */
export declare const DRAFT_REVISION_SYSTEM: string;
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
/** A section a revision of the whole draft asks for, as the draft has it. */
export interface RequestedSection {
    section: SectionKey;
    /** As `RevisionRequest`'s `text`. */
    text: string;
}
/**
 * What a revision of the whole draft is of: the sections it asks for, in
 * draft order, and the ask.
 */
export interface DraftRevisionRequest extends Pick<RevisionRequest, "order" | "baseline" | "instruction"> {
    sections: RequestedSection[];
}
/** The material for a revision of the whole draft: every section it asks for, and the one instruction. */
export declare function draftRevisionPrompt(ctx: DraftContext, req: DraftRevisionRequest): string;
/**
 * A retry of a revision of the whole draft: its material again with only the
 * failing sections to revise, then the sections to revise again.
 */
export declare function draftRevisionRetryPrompt(ctx: DraftContext, req: DraftRevisionRequest, failing: FailedSection[]): string;
/**
 * A revision retry's rewrite part: each failing section as it was revised
 * with the validator's complaints, asking for those sections alone.
 */
export declare function sectionsToReviseAgain(ctx: DraftContext, failing: FailedSection[]): string;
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
/** A reply to a revision of the whole draft: each section it revised, or the decline's reason. */
export type DraftRevisionReply = {
    texts: Map<SectionKey, string>;
} | {
    declined: string;
};
/**
 * Reads a reply to a revision of the whole draft. A `{declined}` section
 * declines all of it; otherwise the first section for each of `sections`
 * counts, and a heading for any other section ends the one before it and is
 * dropped.
 */
export declare function readDraftRevision(text: string, sections: SectionKey[]): DraftRevisionReply;
