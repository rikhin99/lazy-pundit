import { z } from "zod";
import { type Lore } from "./lore.ts";
/** A week note's front matter. Its shape is versioned by `FORMAT`. */
export declare const weekNoteSchema: z.ZodObject<{
    format: z.ZodNumber;
}, z.core.$strict>;
/** A week note as read: lore for one ranking week, cited `{lore=week}`. */
export interface WeekNote {
    /** Its file name, `week-NN.notes.md`, as its messages name it. */
    file: string;
    /** The line its text starts on. */
    line: number;
    /** Each line of text, without its bullet. */
    entries: string[];
    /** The lines with a `{local}` on them. */
    localLines: number[];
    /** Personal data it seems to hold. */
    warnings: string[];
}
/**
 * Reads the week note for `week` in the pundit's season folder `dir`, refusing
 * a tag other than `{local}`, as `loadLore` does. With no file, there's no
 * note. Markdown comments aren't lore.
 */
export declare function loadWeekNote(dir: string, week: number): Promise<WeekNote | undefined>;
/**
 * The lore with its week's note: the note's text as the `week` section, when
 * it has any, and its warnings and `{local}` lines with lore's.
 */
export declare function withWeekNote(lore: Lore, note: WeekNote | undefined): Lore;
