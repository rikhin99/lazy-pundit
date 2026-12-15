import type { LlmReply } from "./anthropic.ts";
import type { SectionKey } from "./llm-gate.ts";
import { type Workspace } from "./workspace.ts";
/** One LLM call, as its LLM transcript records it. Never the key. */
export interface Transcript {
    model: string;
    /** The tokens the API reported, if it answered with any. */
    usage?: LlmReply["usage"];
    /** What the reported tokens cost, in US dollars. */
    cost: number;
    system: string;
    prompt: string;
    /** The reply's text, or the error the call failed with. */
    outcome: {
        reply: string;
    } | {
        error: string;
    };
}
/** Where a draft's or a revision's LLM transcripts go: the week, its start time and the call. */
export interface TranscriptPlace {
    ws: Workspace;
    week: number;
    /** When the draft or revision began, shared by all its calls. */
    at: Date;
    /** The section a revision is of, or `draft` for the whole draft; none for a draft. */
    revision?: SectionKey | "draft";
}
/** The workspace's LLM transcripts folder, holding a folder per season. */
export declare function transcriptsDir(workspaceDir: string): string;
/**
 * Writes call number `call` of a draft as
 * `transcripts/<season>/week-NN-<time>-<call>.md`, the time in UTC, and of a
 * revision as `week-NN-<time>-revise-<intro, draft or team ID>-<call>.md`, the ID
 * safe for a file name (`sleeper-6`), so it never takes a draft's name.
 */
export declare function writeTranscript(place: TranscriptPlace, call: number, t: Transcript): Promise<void>;
/** Removes the workspace's LLM transcripts folder, with how many files it held. */
export declare function deleteTranscripts(workspaceDir: string): Promise<{
    path: string;
    files: number;
}>;
