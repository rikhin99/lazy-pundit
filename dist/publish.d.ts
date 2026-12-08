import { type CheckedDraft, type Problem } from "./check.ts";
import type { Deps } from "./deps.ts";
import type { PersonaRecord } from "./persona.ts";
import { type RankingMeta } from "./ranking-file.ts";
export interface PublishOptions {
    /** Publish even with hard problems, without asking (`--yes`). */
    yes?: boolean;
    /**
     * Asked once when the draft has hard problems: true is Publish anyway,
     * false is Back to editing. With no one to ask, it's Back to editing.
     */
    confirm?: (hard: Problem[]) => Promise<boolean>;
    /**
     * Asked when the draft's persona relaxes the family league and differs from
     * the persona of the last ranking published (or none was): true publishes.
     * With no one to ask, it's No. `yes` skips it too.
     */
    confirmRelaxed?: (persona: PersonaRecord) => Promise<boolean>;
    /**
     * Told the data-changed warning or the failed fetch's note before anything
     * is asked or written. The result carries them too.
     */
    onWarnings?: (warnings: string[]) => void;
    /**
     * Told the preseason note, on a week-0 draft, after the warnings and before
     * anything is asked or written. The result carries it too.
     */
    onPreseasonNote?: (note: string) => void;
    /**
     * How a `PublishWriteError` shows a file's path: the CLI's own way, so the
     * message matches the paths it lists. Relative to the league workspace when
     * not given.
     */
    showPath?: (path: string) => string;
}
export type PublishResult = {
    published: true;
    week: number;
    /** The frozen copy. */
    publishedPath: string;
    /** The plain text file. */
    textPath: string;
    /** Each publish style's page: `week-NN.tabloid.html`, then `week-NN.broadcast.html`. */
    stylePaths: string[];
    /**
     * Each published output this publish wrote, in that order: all of them,
     * or, keeping the edition, only those that were missing.
     */
    written: string[];
    /**
     * The frozen copy's edition, when the week was published, outputs
     * missing: the frozen copy was left as it was, and only the missing
     * published outputs were written.
     */
    keptEdition?: number;
    /**
     * Each style image written, `week-NN.<style>.png` beside its page: not
     * published outputs, so one missing never changes the publish state.
     */
    images: string[];
    /** For each style page whose image Chrome failed on, why and what to do. */
    imageNotes: string[];
    /** When style pages were written but no Chrome was found: no images. */
    chromeNote?: string;
    /** The plain text, as written and copied. */
    text: string;
    /** Whether the text reached a clipboard. */
    copied: boolean;
    /** The problems published with, hard first. */
    problems: Problem[];
    /** The data-changed warning, or a note that the fetch failed. */
    warnings: string[];
    /** The preseason note, on a week-0 draft. */
    preseasonNote?: string;
} | {
    /** Nothing was written. */
    published: false;
    /** Hard problems, or a relaxed persona the pundit didn't confirm. */
    stoppedBy: "hard" | "relaxed";
    week: number;
    problems: Problem[];
    warnings: string[];
};
/**
 * Checks the latest draft and diffs fresh data against its snapshot, warning
 * without re-snapshotting. Then it freezes the draft as `week-NN.published.md`,
 * renders the plain text from the frozen copy into `week-NN.txt`, writes each
 * publish style's page beside it, and copies the text to the clipboard. Hard problems are put to `confirm` first; soft ones are only
 * returned.
 */
export declare function publish(workspaceDir: string, deps: Deps, opts?: PublishOptions): Promise<PublishResult>;
/**
 * The latest draft checked for publishing, with what publishing it says
 * before anything is asked. Nothing is written yet but the draft's auto-tags.
 */
export interface PreparedPublish {
    checked: CheckedDraft;
    week: number;
    /** The problems it would be published with, hard first. */
    problems: Problem[];
    /** Its hard problems, which the publish confirm asks about. */
    hard: Problem[];
    /** The data-changed warning, or a note that the fetch failed. */
    warnings: string[];
    /** The preseason note, on a week-0 draft. */
    preseasonNote?: string;
    /** The week's own frozen copy, before this publish. */
    ownCopy: LastEdition | undefined;
    /**
     * The published outputs that aren't there, by file name, when the week is
     * published, outputs missing: publishing it writes only these and keeps
     * the frozen copy.
     */
    missing?: Set<string>;
}
/**
 * Checks the latest draft, as `publish` does first, and diffs fresh data
 * against its snapshot, warning without re-snapshotting.
 */
export declare function preparePublish(workspaceDir: string, deps: Deps): Promise<PreparedPublish>;
/** Where a ranking week's draft stands against its frozen copy. */
export type PublishState = "published" | "published, outputs missing" | "changed since publishing" | "not published";
/**
 * The draft against its week's frozen copy: published when freezing the draft
 * as it stands, with that copy's publish record, gives that copy back, and
 * published, outputs missing when a published output isn't there as a file
 * too. A refresh that found no change moves only `checked_at`, so that line
 * isn't compared.
 */
export declare function publishStateOf(checked: CheckedDraft): Promise<PublishState>;
/**
 * The draft's persona when it relaxes the family league and differs from the
 * persona of the last ranking published (or none was), which publishing asks
 * about first.
 */
export declare function relaxedPersona({ checked, ownCopy, }: PreparedPublish): Promise<PersonaRecord | undefined>;
/**
 * Freezes a prepared draft, writes its plain text and style pages, and copies
 * the text to the clipboard unless `copy` is false. Nothing is asked.
 */
export declare function writePublished({ checked, ownCopy, week, problems, warnings, preseasonNote, missing, }: PreparedPublish, deps: Deps, { showPath: shown, copy, }: {
    showPath: (path: string) => string;
    copy?: boolean;
}): Promise<Extract<PublishResult, {
    published: true;
}>>;
/**
 * `publish` couldn't write one of its files. The frozen copy first: nothing
 * was published. Then `week-NN.txt` or a style page: the week is published,
 * and the message says what else was done. Either way it says why and how to
 * publish again.
 */
export declare class PublishWriteError extends Error {
    name: string;
}
interface LastEdition {
    edition: number;
    /** The frozen copy's front matter, unless it can't be read. */
    meta?: RankingMeta;
    /** That publishing replaces a frozen copy that can't be read. */
    warnings: string[];
}
export {};
