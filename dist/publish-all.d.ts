import { type LeagueOutcome, type ListedLeague } from "./all-leagues.ts";
import type { Deps } from "./deps.ts";
import { type PublishResult } from "./publish.ts";
import { type PublishState } from "./status.ts";
/** Why `publish --all` skips a league. */
type SkipReason = "no draft" | "already published and unchanged";
/**
 * How one league stands before `publish --all` asks: skipped (no draft, or
 * already published and unchanged), held, selected to publish, or failed
 * with the reason its draft couldn't be checked.
 */
export type PlannedLeague = ListedLeague & ({
    outcome: "skipped";
    reason: SkipReason;
    /** `<slug>: skipped, <reason>`. */
    line: string;
} | {
    outcome: "held" | "selected";
    week: number;
    publishState: PublishState;
    /** League, week, hard and soft problems and publish state. */
    line: string;
    /** Said under the line: the warnings, the preseason note and why it's held. */
    notes: string[];
} | {
    outcome: "failed";
    reason: string;
});
/** What publishing wrote for one league under `publish --all`. */
export type PublishedLeague = Pick<Extract<PublishResult, {
    published: true;
}>, "week" | "publishedPath" | "textPath" | "stylePaths" | "written" | "keptEdition" | "problems" | "images" | "imageNotes">;
export interface PublishAllOptions {
    /** Publish the selected leagues without asking. Held ones stay held. */
    yes?: boolean;
    /**
     * Asked once, with the selected leagues' slugs, unless `yes`: true
     * publishes them. With no one to ask, nothing is published.
     */
    confirm?: (slugs: string[]) => Promise<boolean>;
    /** Told each league as it's planned, before anything is asked. */
    onPlanned?: (league: PlannedLeague) => void;
    /** Told the selected leagues' slugs once every league is planned. */
    onSelected?: (slugs: string[]) => void;
    /** Told each selected league's outcome as its publish ends. */
    onPublished?: (outcome: LeagueOutcome<PublishedLeague>) => void;
    /** How a `PublishWriteError` shows a file's path. */
    showPath?: (path: string) => string;
}
export interface PublishAllResult {
    leagues: PlannedLeague[];
    /** How the one question went, or why it wasn't asked. */
    answer: "yes" | "no" | "no one to ask" | "nothing to publish";
    /** Each selected league's publish, done or failed; none unless answered yes. */
    published: LeagueOutcome<PublishedLeague>[];
    /** The no-Chrome note, once for the run, when a publish found no Chrome. */
    chromeNote?: string;
}
/**
 * `publish --all`: checks the latest draft of every league workspace
 * `config.yaml` lists, selects each one that's not published, changed since
 * publishing or published with outputs missing (whose publish writes only
 * those), holds back any whose publish would ask first, asks once
 * about the selected ones, then publishes them, each in isolation and
 * without the clipboard.
 */
export declare function publishAll(deps: Deps, opts?: PublishAllOptions): Promise<PublishAllResult>;
export {};
