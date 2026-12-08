import { type CheckedDraft, type Problem } from "./check.ts";
import type { Deps } from "./deps.ts";
import { type DraftContext } from "./draft-context.ts";
import { type FailedSection, type SectionKey } from "./llm-gate.ts";
import { type ValidatorNames } from "./lore.ts";
import { type Persona } from "./persona.ts";
import type { DraftProse, TeamEntry } from "./ranking-file.ts";
import { type DraftRevisionRequest, type RevisionRequest } from "./revision-prompt.ts";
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
    /**
     * A team's current name, a nickname, a place number in the draft's order,
     * `intro`, or `draft` for the intro and every blurb (`isWholeDraft`).
     */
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
/** A revision of the whole draft's options: `revise`'s, asked with the whole of it. */
export interface DraftReviseOptions extends Omit<ReviseOptions, "target" | "confirm"> {
    /** As `ReviseOptions`' `confirm`, asked once with every passing change. */
    confirm?: (revision: DraftRevision) => Promise<boolean>;
    /** Revise the sections the pundit edited since the tool wrote them too. */
    force?: boolean;
}
/** A section a revision of the whole draft leaves as it was, failing the LLM gate. */
export interface FailedRevision {
    section: SectionKey;
    /** As `RevisionChange`'s `what`. */
    what: string;
    /** The last attempt's faults, as the LLM was told them on a retry. */
    complaints: string[];
}
/** A revision of the whole draft, as the pundit is asked it. */
export interface DraftRevision {
    /** Each section that passed the LLM gate and changed, in draft order. */
    changes: RevisionChange[];
    /** Each section that failed it, in draft order, keeping its text. */
    failed: FailedRevision[];
    /** What each section the pundit edited since the tool wrote it is: left out. */
    edited: string[];
    /** Why the retries of the failing sections ended early: the LLM stopped, or declined. */
    ended?: {
        stopped: string;
    } | {
        declined: string;
    };
}
/**
 * How a revision of the whole draft ended. Only `accepted` writes anything:
 * each changed section, and the LLM prose file beside the draft. `unchanged`
 * has no section that passed with a change.
 */
export type DraftRevisionResult = {
    scope: "draft";
} & ((DraftRevision & {
    outcome: "accepted";
    path: string;
    problems: Problem[];
}) | (DraftRevision & {
    outcome: "rejected";
}) | (DraftRevision & {
    outcome: "unchanged";
}) | {
    outcome: "declined";
    reason: string;
} | {
    outcome: "stopped";
    message: string;
});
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
/** `revise`'s options, whatever the target: asked with one section's change, or the whole draft's. */
export interface AnyReviseOptions extends Omit<ReviseOptions, "confirm"> {
    confirm?: (asked: RevisionChange | DraftRevision) => Promise<boolean>;
    /** For the whole draft, as `DraftReviseOptions`' `force`. */
    force?: boolean;
}
/**
 * Has the LLM revise what the target names in the latest draft, following
 * the pundit's instruction: the whole draft (`reviseDraft`), or else one
 * section (`reviseSection`).
 */
export declare function revise(workspaceDir: string, deps: Deps, opts: AnyReviseOptions): Promise<RevisionResult | DraftRevisionResult>;
/**
 * Has the LLM revise one team's blurb, or the week intro, in the latest
 * draft, following the pundit's instruction, from the draft's own context
 * and recorded persona and through the LLM gate, with the draft's order as
 * evidence. The draft changes only when the pundit accepts.
 */
export declare function reviseSection(workspaceDir: string, deps: Deps, opts: ReviseOptions): Promise<RevisionResult>;
/**
 * Whether a revision's target is the whole draft: `draft` in any case. It
 * wins over a team of that name or nickname, as `intro` does.
 */
export declare function isWholeDraft(target: string): boolean;
/**
 * Has the LLM revise the week intro and every blurb in the latest draft to
 * one instruction, in one request, from the draft's own context and recorded
 * persona. Each section goes through the LLM gate on its own, with the
 * draft's order as evidence; the failing ones are retried alone, up to
 * `GATE_RETRIES` times, then left as they were. The sections the pundit
 * edited are left out unless `force`. The pundit accepts or turns down every
 * passing change at once.
 */
export declare function reviseDraft(workspaceDir: string, deps: Deps, opts: DraftReviseOptions): Promise<DraftRevisionResult>;
/**
 * The sections a revision of the whole draft asks for, in draft order: the
 * intro, when the draft's persona has one and the draft holds it, and every
 * team's blurb, less those the pundit edited (`leaveOutEdited`).
 */
export declare function draftSections(checked: CheckedDraft, persona: Persona, prose: DraftProse, force: boolean): {
    asked: Target[];
    edited: string[];
};
/**
 * `targets` less those the pundit edited since the tool wrote them
 * (`editedSections`), unless `force`, and what each left out is. When every
 * one is edited, the revision is refused, naming `which` sections they are:
 * "of week-08.md", or "reply.md names".
 */
export declare function leaveOutEdited(checked: CheckedDraft, prose: DraftProse, targets: Target[], force: boolean, which: string): {
    asked: Target[];
    edited: string[];
};
/**
 * Each of `targets` the pundit has changed since the tool last wrote it, tags
 * aside: the LLM prose file's text for this draft, or else the stat line
 * `draft` writes. The draft doesn't record the stakes it was made with, so a
 * stat line made with today's stakes or with none counts, as stakes added
 * after the draft are no edit.
 */
export declare function editedSections(checked: CheckedDraft, prose: DraftProse, targets: Target[]): Target[];
/** What a revision of the whole draft is sent: each asked section's text, the instruction and the draft's order. */
export declare function draftRevisionRequest(checked: CheckedDraft, asked: Target[], instruction: string | undefined): DraftRevisionRequest;
/**
 * Each section's revised text through the LLM gate once, against the
 * draft's order (`gradedSection`): the ones that passed, and those that
 * failed, in the order given.
 */
export declare function gradedSections(ctx: DraftContext, names: ValidatorNames, order: RevisionRequest["order"], sections: [SectionKey, string][]): {
    passed: Map<SectionKey, string>;
    failed: FailedSection[];
};
/** A revision of the whole draft through the LLM gate, waiting on the pundit. */
export interface PassedDraftRevision {
    checked: CheckedDraft;
    prose: LlmProseFile;
    by: WrittenBy;
    /** The sections the revision was of, in draft order. */
    asked: Target[];
    /** The text to write for each section that passed. */
    passed: Map<SectionKey, string>;
    /** The sections that failed, left as they were. */
    failed: FailedSection[];
    edited: string[];
    ended?: DraftRevision["ended"];
    /** Sections written as their best attempt, whose faults the problems list adds as gate failures. */
    kept?: FailedSection[];
}
/**
 * Shows the pundit every section of a revision of the whole draft that passed
 * with a change, and the sections left as they were, and, when they accept
 * (`yes`, or `confirm` answering true), writes all of the changes, into the
 * draft and the LLM prose file as `by`'s. With no change, nothing is asked.
 */
export declare function confirmAndWriteDraft(workspaceDir: string, opts: Pick<DraftReviseOptions, "yes" | "confirm">, p: PassedDraftRevision): Promise<Extract<DraftRevisionResult, {
    outcome: "accepted" | "rejected" | "unchanged";
}>>;
/**
 * Writes each section's text into the draft, from the end of the file back
 * so each target's place still holds, and into the LLM prose file as `by`'s:
 * the prose file first, put back if the draft can't be written, so neither
 * holds text the other doesn't. A write that fails is refused with
 * `Refusal`, saying `unmade`: "nothing was handed in".
 */
export declare function writeSections(checked: CheckedDraft, prose: LlmProseFile, sections: {
    target: Target;
    text: string;
}[], by: WrittenBy, Refusal: new (message: string) => Error, unmade: string): Promise<void>;
/** Calls `onWarnings` with each batch of warnings that has any. */
export declare function warner(onWarnings: ((warnings: string[]) => void) | undefined): (warnings: string[]) => void;
/**
 * Refuses, with `Refusal`, a latest draft of `week` when the last complete
 * snapshot on disk has a newer scored week, so nothing written for an
 * assistant or a revision goes into an older week's draft. Nothing is fetched.
 */
export declare function refuseOlderDraft(workspaceDir: string, week: number, Refusal: new (message: string) => Error): Promise<void>;
/** The latest draft, checked, and the section a revision's target names in it. */
export interface RevisionTarget {
    checked: CheckedDraft;
    names: ValidatorNames;
    /** The draft's own persona, so its family-league cap and intro setting hold. */
    persona: Persona;
    target: Target;
}
/**
 * The latest draft, checked without auto-tags, and the section `target`
 * names in it, after every refusal a revision makes before its key: a
 * `{local}`, week 0, a draft older than the last scored week on disk, a
 * target naming no team or two, and an intro the
 * recorded persona turns off or the draft lacks.
 */
export declare function revisionTarget(workspaceDir: string, target: string, warn: (warnings: string[]) => void): Promise<RevisionTarget>;
/**
 * The latest draft, checked without auto-tags, after every refusal a
 * revision of it makes whatever its target: a `{local}`, week 0, and a draft
 * older than the last scored week on disk.
 */
export declare function revisionDraft(workspaceDir: string, warn: (warnings: string[]) => void): Promise<Omit<RevisionTarget, "target">>;
/** What a revision of `target` is sent: its text, the instruction and the draft's order. */
export declare function revisionRequest(checked: CheckedDraft, target: Target, instruction: string): RevisionRequest;
/** A revision that passed the LLM gate, waiting on the pundit. */
export interface PassedRevision {
    checked: CheckedDraft;
    target: Target;
    text: string;
    prose: LlmProseFile;
    by: WrittenBy;
}
/**
 * Shows the pundit a passing revision and, when they accept (`yes`, or
 * `confirm` answering true), writes it into the draft and the LLM prose file
 * as `by`'s. A draft saved while the pundit decided is left as it is.
 */
export declare function confirmAndWrite(workspaceDir: string, opts: Pick<ReviseOptions, "yes" | "confirm">, passed: PassedRevision): Promise<Extract<RevisionResult, {
    outcome: "accepted" | "rejected";
}>>;
/**
 * A revision reply through the LLM gate once, against the draft's order: its
 * text when it passes, its decline, or the section that failed (empty when
 * the reply has no section for it).
 */
export declare function gradedRevision(ctx: DraftContext, names: ValidatorNames, req: Pick<RevisionRequest, "section" | "order">, reply: string): {
    text: string;
} | {
    declined: string;
} | {
    failed: FailedSection;
};
/**
 * A section's revised text through the LLM gate once, against the draft's
 * order: the text when it passes, or the section that failed (empty when the
 * reply has no text for it).
 */
export declare function gradedSection(ctx: DraftContext, names: ValidatorNames, req: Pick<RevisionRequest, "section" | "order">, text: string): {
    text: string;
} | {
    failed: FailedSection;
};
/** A checked draft's context as the LLM is sent it, and the gate's names for it. */
export interface CheckedContext {
    ctx: DraftContext;
    /** The names the gate checks prose for this context with (`gateNames`). */
    names: ValidatorNames;
    /** What sending lore as it is now warns of. */
    warnings: string[];
}
/**
 * The draft context of a checked draft: its own evidence and in-progress
 * week, with `persona`, and lore and stakes as they are now. `names` are the
 * validator's names for the draft.
 */
export declare function checkedContext(checked: CheckedDraft, names: ValidatorNames, persona: Persona): Promise<CheckedContext>;
/** The section a revision is of, where the draft has it. */
export interface Target {
    section: SectionKey;
    what: string;
    /** Where the section's text starts in the file, and its length there. */
    start: number;
    length: number;
    /** Lines held out of the LLM and put back first: the intro's correction lines. */
    held: string[];
    /** The text the LLM revises. */
    text: string;
}
/** A team's section in the draft, as a target. */
export declare function teamTarget(checked: CheckedDraft, entry: TeamEntry): Target;
/**
 * The draft's intro section less its correction lines, which are held, or
 * undefined when the draft has none.
 */
export declare function introTarget(checked: CheckedDraft): Target | undefined;
/**
 * The team section the target names: a place in the draft's order, or a
 * team's current name or nickname (its manager's display name included),
 * in any case. None, or two teams, is refused with `Refusal`.
 */
export declare function targetEntry(checked: CheckedDraft, names: ValidatorNames, target: string, Refusal: new (message: string) => Error): TeamEntry;
/**
 * The draft's text with one section replaced by its held lines, then the
 * revision, nothing else changed.
 */
export declare function withSection(text: string, target: Target, revised: string): string;
/** Who wrote a section of LLM prose. */
export type WrittenBy = "provider" | "assistant";
/** A draft's LLM prose file as read, and how to write or restore it. */
export interface LlmProseFile {
    path: string;
    /** The sections the LLM wrote for this draft: none from another draft's file. */
    prose: DraftProse;
    /** Which of `prose`'s sections an assistant wrote; the LLM provider wrote the rest. */
    byAssistant: SectionKey[];
    /** Puts the file back as it was read, or removes it when there was none. */
    restore: () => Promise<void>;
    /** Writes `sections` as written by the LLM provider or an assistant. */
    write: (sections: [SectionKey, string][], by: WrittenBy) => Promise<void>;
}
/**
 * The draft's LLM prose file, read before any LLM call so a damaged one
 * stops the revision or hand-in before anything is written, and how to write
 * it with new sections: under the draft's `created_at`, replacing each
 * section's earlier LLM text. A file of another draft, or none, is replaced
 * by one holding the new sections alone. `restore` puts back the file as it
 * was read, or removes it when there was none.
 */
export declare function llmProseFile(checked: CheckedDraft): Promise<LlmProseFile>;
