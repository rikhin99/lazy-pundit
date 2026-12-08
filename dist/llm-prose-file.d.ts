import { z } from "zod";
import type { League } from "./league.ts";
import type { SectionKey } from "./llm-gate.ts";
import type { DraftProse } from "./ranking-file.ts";
/** Where a draft's prose came from, as its LLM prose file records it. */
export type ProseSource = "stat lines" | "LLM" | "assistant" | "mixed";
/**
 * The prose source of a draft whose LLM prose file holds `prose`, with
 * `assistant` the sections an assistant wrote: stat lines when it holds none.
 * Sections it doesn't hold are stat lines, and don't make a draft mixed.
 */
export declare function proseSourceOf(prose: DraftProse, assistant: SectionKey[]): ProseSource;
/**
 * The LLM prose file (`week-NN.llm.md`) beside a draft: each section the LLM
 * wrote, word for word, under the draft's `created_at`, so a later read can
 * tell it belongs to that draft and not to one deleted before it.
 */
export interface LlmProseFile {
    createdAt: string;
    prose: DraftProse;
    /**
     * The sections an assistant wrote; the LLM provider wrote the rest. A file
     * written before assistants has none.
     */
    assistant: SectionKey[];
}
/** The LLM prose file's front matter. Its shape is versioned by `FORMAT`. */
export declare const llmProseFileSchema: z.ZodObject<{
    season: z.ZodNumber;
    week: z.ZodNumber;
    created_at: z.ZodString;
    assistant: z.ZodOptional<z.ZodArray<z.ZodUnion<readonly [z.ZodLiteral<"intro">, z.ZodString]>>>;
}, z.core.$strip>;
/** The LLM prose file's text: its front matter, then a section per section the LLM wrote. */
export declare function renderLlmProseFile(meta: z.infer<typeof llmProseFileSchema>, league: League, prose: DraftProse): string;
/** Reads an LLM prose file, refusing an unknown format version. */
export declare function parseLlmProseFile(file: string, text: string): LlmProseFile;
