import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { readFrontMatter, writeFrontMatter } from "./front-matter.js";
import { snapshotsDir } from "./workspace.js";
import { writeWorkspaceFile } from "./workspace-files.js";
/**
 * `.snapshots/scored-week.md`'s front matter: the league season it was seen
 * in, and the week. Its shape is versioned by `FORMAT`.
 */
export const newestScoredWeekSchema = z.strictObject({
    format: z.number(),
    platform: z.enum(["sleeper", "espn"]),
    league_id: z.string(),
    season: z.string(),
    scored_week: z.number().int().positive(),
});
function recordPath(ws) {
    return join(snapshotsDir(ws), "scored-week.md");
}
/**
 * Records `week` as the newest scored week a fetch has seen in the
 * workspace's season, for `status`, which fetches nothing, to show before a
 * snapshot of that week is saved.
 */
export async function recordNewestScoredWeek(ws, week) {
    const text = writeFrontMatter({
        platform: ws.season.platform,
        league_id: ws.season.leagueId,
        season: ws.season.year,
        scored_week: week,
    });
    await writeWorkspaceFile(recordPath(ws), text);
}
/**
 * The newest scored week recorded for the workspace's season, or none. A
 * record that is missing, can't be read or doesn't parse, or names another
 * league season, is left out: it only ever adds to what the snapshots say.
 */
export async function newestScoredWeek(ws) {
    try {
        const text = await readFile(recordPath(ws), "utf8");
        const { data } = readFrontMatter("scored-week.md", text, "format");
        const parsed = newestScoredWeekSchema.safeParse(data);
        if (!parsed.success)
            return undefined;
        const record = parsed.data;
        const sameSeason = record.platform === ws.season.platform &&
            record.league_id === ws.season.leagueId &&
            record.season === ws.season.year;
        return sameSeason ? record.scored_week : undefined;
    }
    catch {
        return undefined;
    }
}
//# sourceMappingURL=newest-scored-week.js.map