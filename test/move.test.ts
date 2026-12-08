import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { check, handIn, move } from "../src/index.ts";
import { draftedWeek8 } from "./support/revision.ts";
import { preseasonDraft, writeLore } from "./support/workspace.ts";

/** Week 8 drafted on standings, and its text before any move. */
async function drafted() {
  const ws = await draftedWeek8();
  return { ...ws, before: await readFile(ws.path, "utf8") };
}

/**
 * The drafted week 8 with two group headings: "Contenders" over places 1 to
 * 5, "Also-rans" over places 6 to 12 (Gus Bus first).
 */
async function grouped() {
  const ws = await drafted();
  const text = ws.before
    .replace("## Bench Mob", "# Contenders\n\n## Bench Mob")
    .replace("## Gus Bus", "# Also-rans\n\n## Gus Bus");
  await writeFile(ws.path, text);
  return { ...ws, before: text };
}

/** A team's section in `text`: its heading line and its one blurb line. */
function section(text: string, name: string): string {
  const found = new RegExp(`## ${name} \\{[^\\n]*\\n[^\\n]*\\n`).exec(text);
  if (!found) throw new Error(`no section for ${name}`);
  return found[0];
}

/** `text` with `name`'s section and the blank line after it cut out. */
function without(text: string, name: string): string {
  return text.replace(`${section(text, name)}\n`, "");
}

describe("move", () => {
  test("moves the team in place 7 to place 1, every other byte unchanged", async () => {
    const { dir, path, before } = await drafted();
    const tank = section(before, "Tank Brigade");

    await move(dir, "7", "1");

    expect(await readFile(path, "utf8")).toBe(
      without(before, "Tank Brigade").replace(
        "## Bench Mob",
        `${tank}\n## Bench Mob`,
      ),
    );
  });

  test("moves a team down, place 2 to 5", async () => {
    const { dir, path, before } = await drafted();
    const bea = section(before, "Bye Bye Bea");

    await move(dir, "2", "5");

    expect(await readFile(path, "utf8")).toBe(
      without(before, "Bye Bye Bea").replace(
        "## Gus Bus",
        `${bea}\n## Gus Bus`,
      ),
    );
  });

  test("moves a team to the last place, the file's ending kept", async () => {
    const { dir, path, before } = await drafted();
    const mob = section(before, "Bench Mob");

    await move(dir, "1", "12");

    expect(await readFile(path, "utf8")).toBe(
      `${without(before, "Bench Mob")}\n${mob}`,
    );
  });

  test("moves the last team up, the file's ending kept", async () => {
    const { dir, path, before } = await drafted();
    const hustle = section(before, "Hail Mary Hustle");

    await move(dir, "12", "1");

    const cut = before.replace(`\n${hustle}`, "");
    expect(await readFile(path, "utf8")).toBe(
      cut.replace("## Bench Mob", `${hustle}\n## Bench Mob`),
    );
  });

  test("a draft saved without its last newline keeps the gaps between sections and its ending", async () => {
    const { dir, path, before } = await drafted();
    const unended = before.trimEnd();
    await writeFile(path, unended);
    const hustle = section(before, "Hail Mary Hustle");

    await move(dir, "12", "1");

    expect(await readFile(path, "utf8")).toBe(
      before
        .replace(`\n${hustle}`, "")
        .replace("## Bench Mob", `${hustle}\n## Bench Mob`)
        .trimEnd(),
    );
  });

  test("a team moved to a group's first place lands under its heading", async () => {
    const { dir, path, before } = await grouped();
    const tank = section(before, "Tank Brigade");

    await move(dir, "Tank Brigade", "6");

    expect(await readFile(path, "utf8")).toBe(
      without(before, "Tank Brigade").replace(
        "## Gus Bus",
        `${tank}\n## Gus Bus`,
      ),
    );
  });

  test("a move across a group heading leaves the heading before the same place", async () => {
    const { dir, path, before } = await grouped();
    const mob = section(before, "Bench Mob");
    const gus = section(before, "Gus Bus");

    await move(dir, "Bench Mob", "6");

    expect(await readFile(path, "utf8")).toBe(
      without(before, "Bench Mob").replace(
        `# Also-rans\n\n${gus}\n`,
        `${gus}\n# Also-rans\n\n${mob}\n`,
      ),
    );
  });

  test("names a team by its name in any case, a lore nickname, or its place", async () => {
    const { dir, path } = await drafted();
    await writeLore(dir, "## {team=sleeper:10}\nnicknames: The Tanks\n");
    const first = async () =>
      /\n## (.*) \{team=/.exec(await readFile(path, "utf8"))?.[1];

    await move(dir, "tank brigade", "1");
    expect(await first()).toBe("Tank Brigade");
    await move(dir, "Gus Bus", "1");
    expect(await first()).toBe("Gus Bus");
    await move(dir, "The Tanks", "1");
    expect(await first()).toBe("Tank Brigade");
  });

  test("gives the new order, each team with its starting place, and the moved team", async () => {
    const { dir, path } = await drafted();

    const result = await move(dir, "7", "1");

    expect(result).toMatchObject({
      path,
      team: "sleeper:10",
      name: "Tank Brigade",
      place: 1,
      written: true,
    });
    expect(result.order.slice(0, 3)).toEqual([
      { team: "sleeper:10", name: "Tank Brigade", startingPlace: 7 },
      { team: "sleeper:3", name: "Bench Mob", startingPlace: 1 },
      { team: "sleeper:11", name: "Bye Bye Bea", startingPlace: 2 },
    ]);
    expect(result.order).toHaveLength(12);
  });

  test("a team already at the place is said so, and nothing is written", async () => {
    const { dir, path, before } = await drafted();

    const result = await move(dir, "Tank Brigade", "7");

    expect(result).toMatchObject({ written: false, place: 7 });
    expect(await readFile(path, "utf8")).toBe(before);
  });

  test("a team no name, nickname or place matches is refused, writing nothing", async () => {
    const { dir, path, before } = await drafted();

    await expect(move(dir, "Gus Bussy", "1")).rejects.toThrow(
      'No team in week-08.md matches "Gus Bussy": use a team\'s name, a nickname or its place, 1 to 12.',
    );
    expect(await readFile(path, "utf8")).toBe(before);
  });

  test("a place out of range, or not a number, is refused with the range, writing nothing", async () => {
    const { dir, path, before } = await drafted();

    for (const place of ["0", "13", "top"]) {
      await expect(move(dir, "Gus Bus", place)).rejects.toThrow(
        `"${place}" isn't a place in week-08.md: use 1 to 12.`,
      );
    }
    expect(await readFile(path, "utf8")).toBe(before);
  });

  test("check lists the moved team with both places", async () => {
    const { dir } = await drafted();

    await move(dir, "7", "1");

    const { problems } = await check(dir);
    expect(problems).toContainEqual(
      expect.objectContaining({
        kind: "moved",
        team: "sleeper:10",
        reason: "starting place 7, now 1",
      }),
    );
  });

  test("a week-0 draft takes a move, with no starting place and no moved team in check", async () => {
    const { dir, result: drafted, text } = await preseasonDraft();
    const [first, second] = [...text.matchAll(/\n## (.*) \{team=/g)].map(
      (m) => m[1],
    );

    const result = await move(dir, "2", "1");

    expect(result.order[0]).toEqual({
      team: expect.any(String),
      name: second,
      startingPlace: undefined,
    });
    expect(result.order[1]?.name).toBe(first);
    const after = await readFile(drafted.path, "utf8");
    expect(after.indexOf(`## ${second} `)).toBeLessThan(
      after.indexOf(`## ${first} `),
    );
    const { problems } = await check(dir);
    expect(problems.filter((p) => p.kind === "moved")).toEqual([]);
  });

  test("a moved section isn't one the pundit edited, so draft --from writes over it", async () => {
    const { dir, path } = await drafted();
    await move(dir, "Hail Mary Hustle", "1");
    const reply = join(dir, "reply.md");
    await writeFile(
      reply,
      "## {team=sleeper:9}\nThe Hustle [lost to]{ev=w8.result} [Tank Brigade]{ev=w8.opponent} again.\n",
    );

    await handIn(dir, reply);

    expect(await readFile(path, "utf8")).toContain(
      "## Hail Mary Hustle {team=sleeper:9}\nThe Hustle [lost to]{ev=w8.result} [Tank Brigade]{ev=w8.opponent} again.\n",
    );
  });
});
