import { ConfigFileError, configPath, readConfig } from "./config.js";
import { DraftExistsError } from "./draft.js";
/**
 * Runs `run` on every league workspace `config.yaml` lists, in listed order,
 * each in isolation: any error one league throws is that league's outcome,
 * and the rest still run. `onOutcome` hears each league's outcome as it ends.
 * Nothing listed is refused before any league runs.
 */
export async function eachLeague(deps, run, onOutcome = () => { }) {
    const listed = Object.entries((await readConfig(deps))?.workspaces ?? {});
    if (listed.length === 0) {
        throw new ConfigFileError(`${configPath(deps)} lists no league workspaces yet. Set one up with lazy-pundit init.`);
    }
    const outcomes = [];
    for (const [slug, dir] of listed) {
        const outcome = await isolated({ slug, dir }, run);
        outcomes.push(outcome);
        onOutcome(outcome);
    }
    return outcomes;
}
/**
 * Runs `run` on one league: any error it throws is that league's outcome, a
 * `DraftExistsError` skipped and any other failed, with its message.
 */
export async function isolated(league, run) {
    try {
        return { ...league, outcome: "done", result: await run(league) };
    }
    catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        return err instanceof DraftExistsError
            ? { ...league, outcome: "skipped", reason }
            : { ...league, outcome: "failed", reason };
    }
}
//# sourceMappingURL=all-leagues.js.map