import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { checkDraft } from "../src/check.ts";
import {
  assistantRevision,
  check,
  draft,
  publish,
  type TeamId,
} from "../src/index.ts";
import { moveOf } from "../src/movement.ts";
import { renderPlainText } from "../src/plain-text.ts";
import {
  renderBroadcast,
  renderTabloid,
  stylePageInput,
} from "../src/style-pages.ts";
import { replyFile } from "./support/revision.ts";
import {
  atWeek,
  frontMatter,
  onStandings,
  published,
  rankingsDir,
  withoutReminder,
} from "./support/workspace.ts";

/** Each team's line in the plain text: "N. Name · record (movement)". */
function teamLines(text: string): string[] {
  return text.split("\n").filter((l) => /^\d+\. /.test(l));
}

/** Moves the section headed `heading` to just before `before`'s heading. */
function moveSection(text: string, heading: string, before: string): string {
  const start = text.indexOf(`## ${heading} {`);
  const end = text.indexOf("\n## ", start + 1) + 1 || text.length;
  const section = text.slice(start, end);
  const rest = text.slice(0, start) + text.slice(end);
  const at = rest.indexOf(`## ${before} {`);
  return rest.slice(0, at) + section + rest.slice(at);
}

/** A workspace with week 7 published as drafted, then week 8 drafted. */
async function week8AfterWeek7() {
  const ws = await onStandings(7);
  await draft(ws.dir, ws.deps);
  await published(ws.dir, ws.deps);
  const deps = atWeek(ws.deps, 8);
  const { path } = await draft(ws.dir, deps);
  return { dir: ws.dir, deps, ...editing(path) };
}

/** A workspace with week 8 drafted and no ranking published before it. */
async function week8Unranked() {
  const { dir, deps } = await onStandings(8);
  const { path } = await draft(dir, deps);
  return { dir, deps, ...editing(path) };
}

/** Rewriting and reading the draft at `path`. */
function editing(path: string) {
  const edit = async (change: (text: string) => string) =>
    writeFile(path, change(await readFile(path, "utf8")));
  const read = () => readFile(path, "utf8");
  return { path, edit, read };
}

const SNAP = "sleeper:12" as TeamId;
const GUS = "sleeper:1" as TeamId;
const KIM = "sleeper:7" as TeamId;
const BENCH = "sleeper:3" as TeamId;
const NAMES: Record<TeamId, string> = {
  [SNAP]: "Snap Judgement",
  [GUS]: "Gus Bus",
  [KIM]: "Kim Possible Kicks",
  [BENCH]: "Bench Mob",
};

/** A team's section heading in the draft. */
function heading(team: TeamId): string {
  return `## ${NAMES[team]} {team=${team}}\n`;
}

/** Words a cited move may use to say a team didn't move. */
const NO_MOVEMENT = [
  "holds steady",
  "holds firm",
  "holds its spot",
  "hold their place",
  "stays put",
  "unchanged",
  "no change",
  "same spot",
  "doesn't move",
  "didn't move",
];

/**
 * Writes each line at the top of its team's section in week 8 (after week 7,
 * unless `workspace` says otherwise) and runs `check`: each problem as
 * [team name, text, reason], by team name.
 */
async function citing(
  lines: Partial<Record<TeamId, string>>,
  workspace: typeof week8AfterWeek7 = week8AfterWeek7,
) {
  const { dir, edit } = await workspace();
  await edit((text) =>
    Object.entries(lines).reduce(
      (t, [team, line]) =>
        t.replace(
          heading(team as TeamId),
          `${heading(team as TeamId)}${line}\n`,
        ),
      text,
    ),
  );
  const { problems } = await check(dir);
  return withoutReminder(problems)
    .map((p) => [p.team && NAMES[p.team], p.text, p.reason])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
}

describe("movement", () => {
  test("publishing week 8 after week 7 shows each team's movement since week 7", async () => {
    const { dir, deps } = await week8AfterWeek7();

    const { text } = await published(dir, deps);

    // Week 7's order: Bench Mob, Bye Bye Bea, Red Zone Rascals, Snap
    // Judgement, Frank's FAAB Fund, Wendy's Wire, Baron Von Trade, Gus Bus,
    // Pylon Patrol, Tank Brigade, Kim Possible Kicks, Hail Mary Hustle.
    expect(teamLines(text)).toEqual([
      "1. Bench Mob · 7-1 (—)",
      "2. Bye Bye Bea · 6-2 (—)",
      "3. Red Zone Rascals · 5-3 (—)",
      "4. Frank's FAAB Fund · 5-3 (▲1)",
      "5. Snap Judgement · 4-4 (▼1)",
      "6. Gus Bus · 4-4 (▲2)",
      "7. Tank Brigade · 4-4 (▲3)",
      "8. Wendy's Wire · 3-5 (▼2)",
      "9. Baron Von Trade · 3-5 (▼2)",
      "10. Kim Possible Kicks · 3-5 (▲1)",
      "11. Pylon Patrol · 3-5 (▼2)",
      "12. Hail Mary Hustle · 1-7 (—)",
    ]);
    // The baseline is the previous week, so the header doesn't name it.
    expect(text).not.toContain("Movement since");
  });

  test("publishing week 9 with week 8 skipped shows movement since week 7", async () => {
    const ws = await onStandings(7);
    await draft(ws.dir, ws.deps);
    await published(ws.dir, ws.deps);
    const deps = atWeek(ws.deps, 9);
    await draft(ws.dir, deps);

    const { text } = await published(ws.dir, deps);

    expect(text).toMatch(
      /^🏈 FEAR THE TURTLE POWER RANKINGS\nafter Week 9 · by rikhin\nMovement since week 7\n\n/,
    );
    expect(teamLines(text).slice(3, 8)).toEqual([
      "4. Frank's FAAB Fund · 6-3 (▲1)",
      "5. Tank Brigade · 5-4 (▲5)",
      "6. Snap Judgement · 4-5 (▼2)",
      "7. Gus Bus · 4-5 (▲1)",
      "8. Kim Possible Kicks · 4-5 (▲3)",
    ]);
  });

  test("with no earlier published ranking every team is new, and a numeric movement claim is wrong", async () => {
    const { dir, deps, edit } = await week8Unranked();
    await edit((t) =>
      t.replace(
        heading(GUS),
        `${heading(GUS)}They climb 2 spots. Gus Bus is new here.\n`,
      ),
    );

    const result = await publish(dir, deps, { yes: true });

    expect(withoutReminder(result.problems)).toEqual([
      expect.objectContaining({
        severity: "hard",
        team: "sleeper:1",
        kind: "wrong",
        text: "climb 2 spots",
        reason: "move is new: the team has no earlier place",
      }),
    ]);
    if (!result.published) throw new Error("held back to editing");
    expect(teamLines(result.text)).toContain("6. Gus Bus · 4-4 (new)");
    expect(teamLines(result.text).every((l) => l.endsWith(" (new)"))).toBe(
      true,
    );
    expect(result.text).not.toContain("Movement since");
  });

  test("a movement claim is checked against the baseline, and goes stale when a reorder makes it false", async () => {
    const { dir, edit, read } = await week8AfterWeek7();
    await edit((t) =>
      t.replace(heading(GUS), `${heading(GUS)}Gus Bus climbs 2 spots.\n`),
    );

    const checked = await check(dir);
    expect(withoutReminder(checked.problems)).toEqual([]);
    expect(checked.autoTagged).toBe(1);
    expect(await read()).toContain("Gus Bus [climbs 2 spots]{ev=move}.");

    // Gus Bus drops below Tank Brigade, to 7th: up 1 since week 7, not 2.
    await edit((t) => moveSection(t, "Tank Brigade", "Gus Bus"));
    const { problems } = await check(dir);

    expect(problems).toContainEqual(
      expect.objectContaining({
        severity: "hard",
        team: "sleeper:1",
        kind: "stale",
        cause: "reorder",
        id: "move",
      }),
    );
  });

  test("each team the pundit moved is a soft problem showing its starting place", async () => {
    const { dir, edit, read } = await week8AfterWeek7();
    await edit((t) => moveSection(t, "Tank Brigade", "Gus Bus"));
    const text = await read();

    const { problems } = await check(dir);

    expect(withoutReminder(problems)).toEqual([
      expect.objectContaining({
        severity: "soft",
        team: "sleeper:10",
        section: "Tank Brigade",
        line: text.split("\n").indexOf("## Tank Brigade {team=sleeper:10}") + 1,
        kind: "moved",
        text: "Tank Brigade",
        reason: "starting place 7, now 6",
      }),
      expect.objectContaining({
        severity: "soft",
        team: "sleeper:1",
        section: "Gus Bus",
        kind: "moved",
        reason: "starting place 6, now 7",
      }),
    ]);
  });

  test("republishing bumps the edition and doesn't move the baseline", async () => {
    const { dir, deps, edit } = await week8AfterWeek7();
    const frozen = join(rankingsDir(dir), "week-08.published.md");
    const first = await published(dir, deps);
    expect(frontMatter(await readFile(frozen, "utf8"))).toMatchObject({
      edition: 1,
    });

    await edit((t) => moveSection(t, "Tank Brigade", "Gus Bus"));
    const again = await published(dir, deps);

    expect(frontMatter(await readFile(frozen, "utf8"))).toMatchObject({
      week: 8,
      edition: 2,
    });
    // Still measured against week 7, not against week 8's first edition.
    expect(teamLines(again.text).slice(5, 7)).toEqual([
      "6. Tank Brigade · 4-4 (▲4)",
      "7. Gus Bus · 4-4 (▲1)",
    ]);
    expect(again.text).not.toContain("Movement since");
    expect(teamLines(first.text)[5]).toBe("6. Gus Bus · 4-4 (▲2)");
  });

  test("the next week measures movement from the republished order", async () => {
    const { dir, deps, edit } = await week8AfterWeek7();
    await published(dir, deps);
    await edit((t) => moveSection(t, "Hail Mary Hustle", "Bench Mob"));
    await published(dir, deps);
    const week9 = atWeek(deps, 9);
    await draft(dir, week9);

    const { text } = await published(dir, week9);

    // Hail Mary Hustle was 1st in week 8's second edition and starts 12th.
    expect(teamLines(text)[11]).toBe("12. Hail Mary Hustle · 1-8 (▼11)");
    expect(text).not.toContain("Movement since");
  });

  // No fixture has a preseason ranking, so these render week 8's checked
  // draft against a made-up baseline.
  test("a preseason baseline is named Preseason in the header", async () => {
    const { dir } = await week8AfterWeek7();
    const { ranking, league, order, baseline } = await checkDraft(dir);
    if (!baseline) throw new Error("no baseline");

    const text = renderPlainText(ranking, league, order, {
      ...baseline,
      week: 0,
    });

    expect(text).toContain("Movement since Preseason");
    expect(teamLines(text)[0]).toBe("1. Bench Mob · 7-1 (—)");
  });

  test("a preseason ranking shows no movement", async () => {
    const { dir } = await week8AfterWeek7();
    const checked = await checkDraft(dir);
    const { ranking, league, order, baseline } = checked;

    const preseason = { ...ranking, meta: { ...ranking.meta, week: 0 } };
    const text = renderPlainText(preseason, league, order, baseline);

    expect(text).toContain("Preseason · by");
    expect(text).not.toContain("Movement since");
    expect(teamLines(text)[0]).toBe("1. Bench Mob · 7-1");
    const input = stylePageInput({ ...checked, ranking: preseason });
    expect(renderTabloid(input)).not.toContain('class="move ');
    expect(renderBroadcast(input)).not.toContain('class="move ');
  });

  test("a cited move is read by its direction and count", async () => {
    // Week 8 against week 7: Snap Judgement -1, Gus Bus 2, Kim Possible
    // Kicks 1, Bench Mob 0.
    const problems = await citing({
      [SNAP]:
        "[down 1 spot]{ev=move}, [drops 1 spot]{ev=move}, [drops 1]{ev=move}, [falls one place]{ev=move}.",
      [GUS]: "[down 2 spots]{ev=move}, [up 2 spots]{ev=move}.",
      [KIM]:
        "[down 1 spot]{ev=move}, [drops 1 spot]{ev=move}, [climbs 1 spot]{ev=move}.",
      [BENCH]: "[up 1 spot]{ev=move}.",
    });

    expect(problems).toEqual([
      ["Bench Mob", "up 1 spot", "move is 0"],
      ["Gus Bus", "down 2 spots", "move is 2"],
      ["Kim Possible Kicks", "down 1 spot", "move is 1"],
      ["Kim Possible Kicks", "drops 1 spot", "move is 1"],
    ]);
  });

  test("a cited move that states no movement agrees with a move of 0", async () => {
    const phrases = NO_MOVEMENT.map((p) => `[${p}]{ev=move}`).join(", ");

    const problems = await citing({ [BENCH]: phrases, [GUS]: phrases });

    expect(problems).toEqual(
      NO_MOVEMENT.map((p) => ["Gus Bus", p, "move is 2"]),
    );
  });

  test("a cited move with no movement reading is wrong", async () => {
    const problems = await citing({ [BENCH]: "[on fire]{ev=move}." });

    expect(problems).toEqual([["Bench Mob", "on fire", "move is 0"]]);
  });

  test("a cited debut agrees with a new move", async () => {
    const problems = await citing(
      {
        [GUS]:
          "[new]{ev=move}, [debuts]{ev=move}, [up 2 spots]{ev=move}, [a new high]{ev=move}.",
      },
      week8Unranked,
    );

    expect(problems.map((p) => p[1])).toEqual(["up 2 spots", "a new high"]);
  });

  test("a cited move whose words disagree with each other, or count something else, is wrong", async () => {
    const problems = await citing({
      [SNAP]: "[drops 1 game]{ev=move}, [down 1 point]{ev=move}.",
      [GUS]: "[up 2 then down 1]{ev=move}, [holds steady, up 2]{ev=move}.",
    });

    expect(problems).toEqual([
      ["Gus Bus", "up 2 then down 1", "move is 2"],
      ["Gus Bus", "holds steady, up 2", "move is 2"],
      ["Snap Judgement", "drops 1 game", "move is -1"],
      ["Snap Judgement", "down 1 point", "move is -1"],
    ]);
  });

  test("a revision citing a drop passes the revision gate", async () => {
    const { dir, read } = await week8AfterWeek7();
    const revised = "Snap Judgement [down 1 spot]{ev=move} and shrugs.";
    const file = await replyFile(dir, `## {team=${SNAP}}\n${revised}`);

    const result = await assistantRevision(dir, file, {
      target: "Snap Judgement",
      yes: true,
    });

    expect(result.outcome).toBe("accepted");
    expect(await read()).toContain(`${heading(SNAP)}${revised}\n`);
  });

  test("a team missing from the baseline is new", () => {
    const baseline = {
      week: 7,
      places: new Map([["sleeper:1" as TeamId, 3]]),
    };

    expect(moveOf(baseline, "sleeper:1" as TeamId, 1)).toBe(2);
    expect(moveOf(baseline, "sleeper:99" as TeamId, 1)).toBe("new");
  });
});
