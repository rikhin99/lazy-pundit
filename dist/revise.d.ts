import { type Problem } from "./check.ts";
import type { Deps } from "./deps.ts";
import { type SectionKey } from "./llm-gate.ts";
/** A revision the draft, the target or the operator's files can't take, refused before any LLM call. */
export declare class RevisionRefusal extends Error {
    name: string;
}
/** The section a revision is of, as it stands and as the LLM revised it. */
export interface RevisionChange {
    section: SectionKey;
    /** The section for the pundit: "Bench Mob's blurb", with the team's current name, or "the week intro". */
    what: string;
    /**
     * The section as the draft has it, tags included: for the intro, without
     * the correction lines it opens with, which the LLM never sees.
     */
    before: string;
    after: string;
}
export interface ReviseOptions {
    /** A team's current name, a nickname, a place number in the draft's order, or `intro`. */
    target: string;
    /** What the pundit wants changed, sent to the LLM as written. */
    instruction: string;
    /** Write a revision that passes without asking. */
    yes?: boolean;
    /**
     * Asked with a revision that passes; true writes it. With neither this nor
     * `yes`, as when piped, nothing is written.
     */
    confirm?: (change: RevisionChange) => Promise<boolean>;
    /** Called with the warnings reading the draft has, before any LLM call. */
    onWarnings?: (warnings: string[]) => void;
}
/**
 * How a revision ended. Only `accepted` writes anything: the draft's one
 * section, and the LLM prose file beside it.
 */
export type RevisionResult = (RevisionChange & {
    outcome: "accepted";
    path: string;
    /** The problems list of the draft as revised. */
    problems: Problem[];
}) | (RevisionChange & {
    outcome: "rejected";
}) | {
    outcome: "discarded";
    section: SectionKey;
    /** The last attempt's faults, as the LLM was told them on a retry. */
    complaints: string[];
} | {
    outcome: "declined";
    section: SectionKey;
    reason: string;
} | {
    outcome: "stopped";
    section: SectionKey;
    /** Why the LLM stopped, or never ran. */
    message: string;
    /** The faults of the attempt before the stop, if any. */
    complaints: string[];
};
/**
 * Has the LLM revise one team's blurb, or the week intro, in the latest
 * draft, following the pundit's instruction, from the draft's own context
 * and recorded persona and through the LLM gate, with the draft's order as
 * evidence. The draft changes only when the pundit accepts.
 */
export declare function revise(workspaceDir: string, deps: Deps, opts: ReviseOptions): Promise<RevisionResult>;
