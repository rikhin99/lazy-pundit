import type { Deps } from "./deps.ts";
import { type ProseSource } from "./llm-prose-file.ts";
import type { PresetName } from "./persona.ts";
import { type PublishState } from "./publish.ts";
import type { Platform } from "./snapshot.ts";
export type { ProseSource, PublishState };
/** Where a league stands, as its status line says it. */
export interface LeagueStatus {
    slug: string;
    platform: Platform;
    /**
     * The newer of the last complete snapshot's last scored week and the newest
     * scored week `refresh` recorded, or none without either. The line marks it
     * `(not drafted)` when it's later than the draft's week.
     */
    lastScoredWeek?: number;
    /** The latest draft, or none when the season has no draft. */
    draft?: {
        week: number;
        proseSource: ProseSource;
        /** The preset of the persona the draft was written in, from its front matter. */
        persona: PresetName;
        /** How many hard and soft problems `check` lists for it. */
        problems: {
            hard: number;
            soft: number;
        };
        publishState: PublishState;
        /** Whether the last complete snapshot on disk has data changes against the draft's. */
        dataChanged: boolean;
    };
    /** The status line. */
    line: string;
}
/**
 * The status line of the league workspace at `workspaceDir`. It reads the
 * workspace and `config.yaml` alone: nothing is fetched or written. A draft
 * that can't be checked stops it, as it stops `check`.
 */
export declare function status(workspaceDir: string, deps: Pick<Deps, "configDir">): Promise<LeagueStatus>;
