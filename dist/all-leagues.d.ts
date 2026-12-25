import type { Deps } from "./deps.ts";
/** A league workspace `config.yaml` lists: its league slug and folder. */
export interface ListedLeague {
    slug: string;
    dir: string;
}
/**
 * How one league's run under `--all` ended: done with its result, skipped
 * because its draft already exists, or failed with the reason.
 */
export type LeagueOutcome<T> = ListedLeague & ({
    outcome: "done";
    result: T;
} | {
    outcome: "skipped";
    reason: string;
} | {
    outcome: "failed";
    reason: string;
});
/**
 * Runs `run` on every league workspace `config.yaml` lists, in listed order,
 * each in isolation: any error one league throws is that league's outcome,
 * and the rest still run. `onOutcome` hears each league's outcome as it ends.
 * Nothing listed is refused before any league runs.
 */
export declare function eachLeague<T>(deps: Pick<Deps, "configDir">, run: (league: ListedLeague) => Promise<T>, onOutcome?: (outcome: LeagueOutcome<T>) => void): Promise<LeagueOutcome<T>[]>;
/**
 * Runs `run` on one league: any error it throws is that league's outcome, a
 * `DraftExistsError` skipped and any other failed, with its message.
 */
export declare function isolated<T>(league: ListedLeague, run: (league: ListedLeague) => Promise<T>): Promise<LeagueOutcome<T>>;
