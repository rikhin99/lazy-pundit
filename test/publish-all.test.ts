import { rmSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { draft, type PlannedLeague, publishAll } from "../src/index.ts";
import {
  week8Frozen as frozen,
  listedLeagues,
  published,
  RELAXED_ROAST,
  rankingsDir,
  withOutputMissing,
  writeLeagueFile,
  writePersona,
} from "./support/workspace.ts";

const GUS = "## Gus Bus {team=sleeper:1}\n";

/** Drafts week 8 in `dir` with a wrong claim in Gus Bus's blurb. */
async function draftedWrong(dir: string, deps: Parameters<typeof draft>[1]) {
  const { path } = await draft(dir, deps);
  await writeFile(
    path,
    (await readFile(path, "utf8")).replace(
      GUS,
      `${GUS}They won by 50 this week.\n`,
    ),
  );
}

/** A confirm that records the leagues it's asked about and gives one answer. */
function answering(answer: boolean) {
  const asked: string[][] = [];
  return {
    asked,
    confirm: async (slugs: string[]) => {
      asked.push(slugs);
      return answer;
    },
  };
}

/** A planned league's summary line, or a failed one's reason. */
const lineOf = (l: PlannedLeague) => ("line" in l ? l.line : l.reason);

/** Three leagues: a clean unpublished draft, one published, one wrong. */
async function threeLeagues() {
  const ws = await listedLeagues("clean", "done", "wrong");
  await draft(ws.at("clean"), ws.deps);
  await draft(ws.at("done"), ws.deps);
  await published(ws.at("done"), ws.deps);
  await draftedWrong(ws.at("wrong"), ws.deps);
  return ws;
}

describe("publish --all", () => {
  test("selects the clean league, skips the published one, holds the wrong one, and y publishes only the first", async () => {
    const { deps, at } = await threeLeagues();
    const yes = answering(true);

    const result = await publishAll(deps, { confirm: yes.confirm });

    expect(result.leagues.map((l) => [l.outcome, lineOf(l)])).toEqual([
      ["selected", "clean · week 8 · 0 hard, 1 soft · not published"],
      ["skipped", "done: skipped, already published and unchanged"],
      ["held", "wrong · week 8 · 1 hard, 1 soft · not published"],
    ]);
    expect(result.leagues[2]).toMatchObject({
      notes: ["held: fix it or publish it alone"],
    });
    expect(yes.asked).toEqual([["clean"]]);
    expect(result.answer).toBe("yes");
    expect(result.published.map((o) => [o.slug, o.outcome])).toEqual([
      ["clean", "done"],
    ]);
    expect(frozen(at("clean"))).toBe(true);
    expect(frozen(at("wrong"))).toBe(false);
  });

  test("answering N publishes nothing", async () => {
    const { deps, at } = await threeLeagues();
    const no = answering(false);

    const result = await publishAll(deps, { confirm: no.confirm });

    expect(no.asked).toEqual([["clean"]]);
    expect(result.answer).toBe("no");
    expect(result.published).toEqual([]);
    expect(frozen(at("clean"))).toBe(false);
  });

  test("a league edited since its last publish is selected", async () => {
    const { deps, at } = await listedLeagues("edited");
    const { path } = await draft(at("edited"), deps);
    await published(at("edited"), deps);
    await writeFile(
      path,
      (await readFile(path, "utf8")).replace(GUS, `${GUS}Edited after.\n`),
    );

    const result = await publishAll(deps, { yes: true });

    expect(result.leagues.map(lineOf)).toEqual([
      "edited · week 8 · 0 hard, 1 soft · changed since publishing",
    ]);
    expect(result.published.map((o) => o.outcome)).toEqual(["done"]);
  });

  test("a league with no draft is skipped", async () => {
    const { deps } = await listedLeagues("empty");

    const result = await publishAll(deps, { confirm: answering(true).confirm });

    expect(result.leagues.map(lineOf)).toEqual(["empty: skipped, no draft"]);
    expect(result.answer).toBe("nothing to publish");
    expect(result.published).toEqual([]);
  });

  test("with no one to ask and no --yes, nothing is published; with --yes the clean league is, and the held one is still held", async () => {
    const { deps, at } = await threeLeagues();

    const unasked = await publishAll(deps);

    expect(unasked.answer).toBe("no one to ask");
    expect(unasked.published).toEqual([]);
    expect(frozen(at("clean"))).toBe(false);

    const yes = await publishAll(deps, { yes: true });

    expect(yes.leagues.map((l) => [l.slug, l.outcome])).toEqual([
      ["clean", "selected"],
      ["done", "skipped"],
      ["wrong", "held"],
    ]);
    expect(yes.published.map((o) => o.slug)).toEqual(["clean"]);
    expect(frozen(at("clean"))).toBe(true);
    expect(frozen(at("wrong"))).toBe(false);
  });

  test("leaves the clipboard alone and gives each published league's plain-text file and style pages", async () => {
    const { deps, clipboard, at } = await listedLeagues("first", "second");
    await draft(at("first"), deps);
    await draft(at("second"), deps);

    const result = await publishAll(deps, { yes: true });

    expect(clipboard.copied).toEqual([]);
    const files = result.published.map((o) =>
      o.outcome === "done" ? [o.result.textPath, ...o.result.stylePaths] : o,
    );
    expect(files).toEqual(
      ["first", "second"].map((slug) =>
        ["txt", "tabloid.html", "broadcast.html"].map((ext) =>
          join(rankingsDir(at(slug)), `week-08.${ext}`),
        ),
      ),
    );
  });

  test("a league whose publish fails doesn't stop the others", async () => {
    const { deps, at } = await listedLeagues("first", "broken", "last");
    for (const slug of ["first", "broken", "last"]) await draft(at(slug), deps);
    // A folder where the plain text goes fails its write after the freeze.
    await mkdir(join(rankingsDir(at("broken")), "week-08.txt"));

    const result = await publishAll(deps, { yes: true });

    expect(result.published.map((o) => [o.slug, o.outcome])).toEqual([
      ["first", "done"],
      ["broken", "failed"],
      ["last", "done"],
    ]);
    expect(result.published[1]).toMatchObject({
      reason: expect.stringContaining("couldn't write its text"),
    });
  });

  test("a league whose text couldn't be written is selected again, and only its missing outputs are written, keeping its edition", async () => {
    const { deps, at } = await listedLeagues("first", "broken");
    for (const slug of ["first", "broken"]) await draft(at(slug), deps);
    await published(at("first"), deps);
    await withOutputMissing(at("broken"), deps, "week-08.txt");
    const txt = join(rankingsDir(at("broken")), "week-08.txt");
    const frozenPath = join(rankingsDir(at("broken")), "week-08.published.md");
    const before = await readFile(frozenPath, "utf8");

    const result = await publishAll(deps, { yes: true });

    expect(result.leagues.map((l) => [l.outcome, lineOf(l)])).toEqual([
      ["skipped", "first: skipped, already published and unchanged"],
      [
        "selected",
        "broken · week 8 · 0 hard, 1 soft · published, outputs missing",
      ],
    ]);
    expect(result.published.map((o) => [o.slug, o.outcome])).toEqual([
      ["broken", "done"],
    ]);
    expect(await readFile(txt, "utf8")).not.toBe("");
    expect(await readFile(frozenPath, "utf8")).toBe(before);
    expect(before).toMatch(/^edition: 1$/m);
  });

  test("a league that can't be checked fails, and the others are still planned", async () => {
    const { deps, at } = await listedLeagues("gone", "clean");
    await draft(at("clean"), deps);
    await rm(at("gone"), { recursive: true });

    const result = await publishAll(deps, { yes: true });

    expect(result.leagues).toMatchObject([
      {
        slug: "gone",
        outcome: "failed",
        reason: `No workspace.md in ${at("gone")}`,
      },
      { slug: "clean", outcome: "selected" },
    ]);
    expect(result.published.map((o) => o.slug)).toEqual(["clean"]);
  });

  test("tells each league as it's planned, before the next one is", async () => {
    const { deps, at } = await listedLeagues("first", "second");
    await draft(at("first"), deps);
    await draft(at("second"), deps);

    // Heard before the second is planned, this makes the second fail.
    const result = await publishAll(deps, {
      onPlanned: (l) => {
        if (l.slug === "first") rmSync(at("second"), { recursive: true });
      },
    });

    expect(result.leagues.map((l) => [l.slug, l.outcome])).toEqual([
      ["first", "selected"],
      ["second", "failed"],
    ]);
  });

  test("a league whose persona newly relaxes the family league is held, even with --yes", async () => {
    const { deps, at } = await listedLeagues("relaxed");
    await writePersona(at("relaxed"), RELAXED_ROAST);
    await writeLeagueFile(at("relaxed"), "family-league: on\n");
    await draft(at("relaxed"), deps);

    const result = await publishAll(deps, { yes: true });

    expect(result.leagues).toMatchObject([
      {
        outcome: "held",
        // The second soft problem is the relaxed-persona item.
        line: "relaxed · week 8 · 0 hard, 2 soft · not published",
        notes: ["held: fix it or publish it alone"],
      },
    ]);
    expect(result.answer).toBe("nothing to publish");
    expect(frozen(at("relaxed"))).toBe(false);
  });
});
