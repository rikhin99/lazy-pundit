import { basename, resolve } from "node:path";
import { checkDraft, latestDraftWeekIn, } from "./check.js";
import { readConfig } from "./config.js";
import { diff } from "./data-diff.js";
import { proseSourceOf } from "./llm-prose-file.js";
import { publishStateOf } from "./publish.js";
import { lastCompleteSnapshot } from "./refresh.js";
import { llmProseFile } from "./revise.js";
import { rankingsDir, readWorkspace } from "./workspace.js";
/**
 * The status line of the league workspace at `workspaceDir`. It reads the
 * workspace and `config.yaml` alone: nothing is fetched or written. A draft
 * that can't be checked stops it, as it stops `check`.
 */
export async function status(workspaceDir, deps) {
    const ws = await readWorkspace(workspaceDir);
    const slug = await slugOf(workspaceDir, deps);
    const last = await lastCompleteSnapshot(ws);
    const lastScoredWeek = last?.league.lastScoredWeek;
    const platform = ws.season.platform;
    const columns = [
        slug,
        platform,
        lastScoredWeek === undefined
            ? "no snapshot"
            : `scored week ${lastScoredWeek}`,
    ];
    const shown = {
        slug,
        platform,
        ...(lastScoredWeek !== undefined && { lastScoredWeek }),
    };
    if ((await latestDraftWeekIn(rankingsDir(ws))) === undefined) {
        columns.push("no draft");
        return { ...shown, line: columns.join(" · ") };
    }
    const checked = await checkDraft(workspaceDir, { autoTag: false });
    const count = (severity) => checked.problems.filter((p) => p.severity === severity).length;
    const draft = {
        week: checked.week,
        proseSource: await draftProseSource(checked),
        problems: { hard: count("hard"), soft: count("soft") },
        publishState: await publishStateOf(checked),
        dataChanged: last !== undefined && dataChanged(checked, last.league),
    };
    columns.push(`draft week ${draft.week}`, draft.proseSource, `${draft.problems.hard} hard, ${draft.problems.soft} soft`, draft.publishState, draft.dataChanged ? "data changed" : "data unchanged");
    return { ...shown, draft, line: columns.join(" · ") };
}
/**
 * The draft's prose source from its LLM prose file: stat lines with none, or
 * with one left by a draft made before it (another `created_at`).
 */
async function draftProseSource(checked) {
    const { prose, byAssistant } = await llmProseFile(checked);
    return proseSourceOf(prose, byAssistant);
}
/** Whether `newest` has data changes against the draft's own snapshot. */
function dataChanged(checked, newest) {
    const { week, in_progress_week } = checked.ranking.meta;
    return diff(checked.league, newest, week, in_progress_week).length > 0;
}
/**
 * The league slug `config.yaml` lists the workspace under, or else its
 * folder's name, which `init` names after the slug.
 */
async function slugOf(workspaceDir, deps) {
    const dir = resolve(workspaceDir);
    const listed = Object.entries((await readConfig(deps))?.workspaces ?? {});
    return listed.find(([, path]) => resolve(path) === dir)?.[0] ?? basename(dir);
}
//# sourceMappingURL=status.js.map