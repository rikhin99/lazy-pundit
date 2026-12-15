/** A move the draft can't take, refused before anything is written. */
export declare class MoveRefusal extends Error {
    name: string;
}
/** A team in the draft's order after a move. */
export interface MovedOrderTeam {
    team: string;
    name: string;
    /** Its place in the starting order, or undefined at week 0, which has none. */
    startingPlace: number | undefined;
}
/** What `move` did to the latest draft. */
export interface MoveResult {
    path: string;
    /** The draft's file name, such as `week-08.md`. */
    file: string;
    team: string;
    name: string;
    /** The place asked for, which the team now has. */
    place: number;
    /** False when the team was already at the place, so nothing was written. */
    written: boolean;
    /** The draft's teams in their order after the move. */
    order: MovedOrderTeam[];
    warnings: string[];
}
/**
 * Moves a team's whole section (heading, blurb and everything up to the next
 * section) to `place` in the latest draft. The team is named as `revise`
 * names one: its name, a nickname or its place. Every other byte stays: the
 * front matter, the intro, each section's text, the blank lines between
 * sections, and each group heading before the same place as it was.
 */
export declare function move(workspaceDir: string, target: string, place: string): Promise<MoveResult>;
