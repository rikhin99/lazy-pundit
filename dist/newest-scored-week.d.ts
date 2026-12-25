import { z } from "zod";
import { type Workspace } from "./workspace.ts";
/**
 * `.snapshots/scored-week.md`'s front matter: the league season it was seen
 * in, and the week. Its shape is versioned by `FORMAT`.
 */
export declare const newestScoredWeekSchema: z.ZodObject<{
    format: z.ZodNumber;
    platform: z.ZodEnum<{
        espn: "espn";
        sleeper: "sleeper";
    }>;
    league_id: z.ZodString;
    season: z.ZodString;
    scored_week: z.ZodNumber;
}, z.core.$strict>;
/**
 * Records `week` as the newest scored week a fetch has seen in the
 * workspace's season, for `status`, which fetches nothing, to show before a
 * snapshot of that week is saved.
 */
export declare function recordNewestScoredWeek(ws: Workspace, week: number): Promise<void>;
/**
 * The newest scored week recorded for the workspace's season, or none. A
 * record that is missing, can't be read or doesn't parse, or names another
 * league season, is left out: it only ever adds to what the snapshots say.
 */
export declare function newestScoredWeek(ws: Workspace): Promise<number | undefined>;
