import { type Problem } from "./check.ts";
import { type SectionKey } from "./llm-gate.ts";
import { type DraftReviseOptions, type DraftRevisionResult, type ReviseOptions, type RevisionResult } from "./revise.ts";
/** What an assistant can't be given or hand in, refused before anything is printed or written. */
export declare class AssistantRefusal extends Error {
    name: string;
}
export interface AssistantOptions {
    /** Told each warning as it arises. */
    onWarnings?: (warnings: string[]) => void;
}
/** The first-draft instructions and prompt, as the LLM provider would be sent them. */
export interface AssistantPrompt {
    system: string;
    prompt: string;
}
/**
 * The first-draft instructions and prompt for the latest draft, the same the
 * LLM provider would be sent for it, with lore as it is now, for an assistant
 * to write a hand-in from.
 */
export declare function assistantPrompt(workspaceDir: string, opts?: AssistantOptions): Promise<AssistantPrompt>;
export interface HandInOptions extends AssistantOptions {
    /** Write each section that fails the LLM gate anyway, as its best attempt. */
    keep?: boolean;
    /** Write over sections the pundit has edited since the tool wrote them. */
    force?: boolean;
}
export interface HandInResult {
    /** The draft written. */
    path: string;
    /** The sections written into the draft. */
    sections: SectionKey[];
    /** The draft's problems list after the hand-in, hard first. */
    problems: Problem[];
    /** The sections left unwritten for failing the LLM gate: none with `keep`. */
    retry: RetryPrompt | undefined;
}
/**
 * The retry prompt for the sections of a hand-in that failed the LLM gate,
 * asking for them alone, and what each of them is, in draft order. The
 * assistant has the prompt it replied to, so the retry is a line pointing
 * back to it, then the rewrite part the keyed gate's retry ends with.
 */
export interface RetryPrompt {
    prompt: string;
    what: string[];
}
/**
 * Writes an assistant's reply, in the first-draft reply format, into the
 * latest draft: each section through the LLM gate against lore as it is
 * now, then into the draft with its tags, and into the LLM prose file as the
 * assistant's. A section that fails the gate isn't written: the result has
 * the retry prompt for it, unless `keep` writes it with a gate failure on
 * each fault. A section the reply doesn't name stays as it was. A section the
 * pundit has edited since the tool wrote it refuses the whole hand-in, unless
 * `force`. No LLM provider is called, so nothing is spent and no LLM
 * transcript is written.
 */
export declare function handIn(workspaceDir: string, file: string, opts?: HandInOptions): Promise<HandInResult>;
export interface AssistantRevisionPromptOptions extends AssistantOptions {
    /** A team's current name, a nickname, a place number in the draft's order, or `intro`. */
    target: string;
    /** What the pundit wants changed. */
    instruction: string;
}
/**
 * The revision instructions and prompt the LLM provider would be sent for
 * `target` in the latest draft, with lore as it is now, for an assistant to
 * write a revision from. The target is refused as `revise` refuses it, but no
 * key is needed.
 */
export declare function assistantRevisionPrompt(workspaceDir: string, opts: AssistantRevisionPromptOptions): Promise<AssistantPrompt>;
export interface AssistantRevisionOptions extends AssistantOptions, Pick<ReviseOptions, "yes" | "confirm"> {
    /** A team's current name, a nickname, a place number in the draft's order, or `intro`. */
    target: string;
}
/**
 * An assistant's revision reply, in the revision reply format, for `target`
 * in the latest draft: through the LLM gate once, against lore as it is now
 * and the draft's order, then shown and written only when the pundit
 * accepts, into the draft and into the LLM prose file as the assistant's. A
 * decline or a failing reply writes nothing. No LLM provider is called, so
 * nothing is spent and no LLM transcript is written.
 */
export declare function assistantRevision(workspaceDir: string, file: string, opts: AssistantRevisionOptions): Promise<Exclude<RevisionResult, {
    outcome: "stopped";
}>>;
export interface AssistantDraftRevisionPromptOptions extends AssistantOptions {
    /** What the pundit wants changed. */
    instruction: string;
    /** Ask for the sections the pundit edited too. */
    force?: boolean;
}
/**
 * The instructions and prompt the LLM provider would be sent for a revision
 * of the whole latest draft, with lore as it is now, for an assistant to
 * write one from. The sections the pundit edited are left out, unless
 * `force`, with a warning naming them. No key is needed.
 */
export declare function assistantDraftRevisionPrompt(workspaceDir: string, opts: AssistantDraftRevisionPromptOptions): Promise<AssistantPrompt>;
export interface AssistantDraftRevisionOptions extends AssistantOptions, Pick<DraftReviseOptions, "yes" | "confirm"> {
    /** Write each section that fails the LLM gate anyway, as its best attempt. */
    keep?: boolean;
    /** Revise sections the pundit has edited since the tool wrote them too. */
    force?: boolean;
}
/**
 * How an assistant's revision of the whole draft ended, with the retry
 * prompt for the sections that failed the LLM gate and weren't written: none
 * with `keep`.
 */
export type AssistantDraftRevisionResult = Exclude<DraftRevisionResult, {
    outcome: "stopped";
}> & {
    retry?: RetryPrompt;
};
/**
 * An assistant's reply to `revise draft --prompt`, in the hand-in's reply
 * format, for the latest draft: read as strictly as a hand-in, each section
 * through the LLM gate against lore as it is now and the draft's order, then
 * every passing change shown and written, all or none, into the draft and
 * into the LLM prose file as the assistant's. A section the reply doesn't
 * name stays as it was, and one the pundit edited is left out, unless
 * `force`. A failing section isn't written: the result has the retry prompt
 * for it, unless `keep` writes its best attempt with a gate failure on each
 * fault. A `{declined}` section writes nothing. No LLM provider is called, so
 * nothing is spent and no LLM transcript is written.
 */
export declare function assistantDraftRevision(workspaceDir: string, file: string, opts: AssistantDraftRevisionOptions): Promise<AssistantDraftRevisionResult>;
