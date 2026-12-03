import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { readFrontMatter, WorkspaceFileError } from "./front-matter.ts";
import {
  itemOf,
  type Lore,
  loreBody,
  personalDataWarning,
  WEEK_SECTION,
} from "./lore.ts";
import { weekStem } from "./workspace.ts";

/** A week note's front matter. Its shape is versioned by `FORMAT`. */
export const weekNoteSchema = z.strictObject({ format: z.number() });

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
export async function loadWeekNote(
  dir: string,
  week: number,
): Promise<WeekNote | undefined> {
  const file = `${weekStem(week)}.notes.md`;
  let text: string;
  try {
    text = await readFile(join(dir, file), "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    return undefined;
  }
  const { data, body, bodyLine } = readFrontMatter(file, text, "format");
  const parsed = weekNoteSchema.safeParse(data);
  if (!parsed.success) {
    throw new WorkspaceFileError(`${file}: ${z.prettifyError(parsed.error)}`);
  }
  const { lines, localLines } = loreBody(file, body, bodyLine);
  const personal = personalDataWarning(file, lines);
  return {
    file,
    line: bodyLine,
    entries: lines.map(({ text }) => itemOf(text)).filter(Boolean),
    localLines,
    warnings: personal ? [personal] : [],
  };
}

/**
 * The lore with its week's note: the note's text as the `week` section, when
 * it has any, and its warnings and `{local}` lines with lore's.
 */
export function withWeekNote(lore: Lore, note: WeekNote | undefined): Lore {
  if (!note) return lore;
  return {
    ...lore,
    sections:
      note.entries.length === 0
        ? lore.sections
        : [
            ...lore.sections,
            {
              name: WEEK_SECTION,
              line: note.line,
              nicknames: [],
              entries: note.entries,
            },
          ],
    warnings: [...lore.warnings, ...note.warnings],
    weekNote: { file: note.file, localLines: note.localLines },
  };
}
