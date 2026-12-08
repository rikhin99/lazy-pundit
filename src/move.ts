import { checkDraft } from "./check.ts";
import { validatorNames } from "./lore.ts";
import type { Entry, RankingFile, TeamEntry } from "./ranking-file.ts";
import { targetEntry } from "./revise.ts";
import { writeWorkspaceFile } from "./workspace-files.ts";

/** A move the draft can't take, refused before anything is written. */
export class MoveRefusal extends Error {
  override name = "MoveRefusal";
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
export async function move(
  workspaceDir: string,
  target: string,
  place: string,
): Promise<MoveResult> {
  const checked = await checkDraft(workspaceDir, { autoTag: false });
  // The clashes are in checked.warnings already.
  const names = validatorNames(
    checked.lore,
    checked.league,
    checked.handles,
    checked.stakes,
    () => {},
  );
  const entry = targetEntry(checked, names, target, MoveRefusal);
  const teams = checked.ranking.entries.filter(
    (e): e is TeamEntry => e.kind === "team",
  );
  const to = /^\d+$/.test(place.trim()) ? Number(place.trim()) : 0;
  if (to < 1 || to > teams.length) {
    throw new MoveRefusal(
      `"${place}" isn't a place in ${checked.stem}.md: use 1 to ${teams.length}.`,
    );
  }
  const from = teams.indexOf(entry) + 1;
  const order = reordered(
    teams.map((e) => e.team),
    from,
    to,
  );
  const written = from !== to;
  if (written) {
    await writeWorkspaceFile(
      checked.path,
      movedText(checked.text, checked.ranking, from, to),
    );
  }
  const starting = checked.ranking.meta.starting_order;
  const nameOf = (id: string) =>
    checked.league.teams.find((t) => t.id === id)?.name ?? id;
  return {
    path: checked.path,
    file: `${checked.stem}.md`,
    team: entry.team,
    name: nameOf(entry.team),
    place: to,
    written,
    order: order.map((team) => ({
      team,
      name: nameOf(team),
      startingPlace:
        checked.week === 0
          ? undefined
          : starting.indexOf(team) + 1 || undefined,
    })),
    warnings: checked.warnings,
  };
}

/**
 * The draft's text with the team section at place `from` moved to place
 * `to`. Each entry (a group heading or a team section) runs from its heading
 * to the next entry's, and its blank lines at the end stay where they are,
 * so the gaps between sections and the file's ending don't move. Group
 * headings keep their slots, so each stays before the same place.
 */
function movedText(
  text: string,
  ranking: RankingFile,
  from: number,
  to: number,
): string {
  const lines = text.split("\n");
  const { entries } = ranking;
  const first = (entries[0]?.line ?? 1) - 1;
  const chunks = entries.map((e: Entry, i) => {
    const end = (entries[i + 1]?.line ?? lines.length + 1) - 1;
    const chunk = lines.slice(e.line - 1, end);
    let body = chunk.length;
    while (body > 1 && !chunk[body - 1]?.trim()) body--;
    return {
      kind: e.kind,
      body: chunk.slice(0, body),
      tail: chunk.slice(body),
    };
  });
  const bodies = reordered(
    chunks.filter((c) => c.kind === "team").map((c) => c.body),
    from,
    to,
  );
  let next = 0;
  const rebuilt = chunks.flatMap((c) => [
    ...(c.kind === "team" ? (bodies[next++] ?? []) : c.body),
    ...c.tail,
  ]);
  return [...lines.slice(0, first), ...rebuilt].join("\n");
}

/** `items` with the one at place `from` moved to place `to`, places counted from 1. */
function reordered<T>(items: T[], from: number, to: number): T[] {
  const rest = items.filter((_, i) => i !== from - 1);
  const moving = items[from - 1];
  return moving === undefined
    ? items
    : [...rest.slice(0, to - 1), moving, ...rest.slice(to - 1)];
}
