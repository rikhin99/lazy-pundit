import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { dropWorkspaces, listWorkspace } from "../src/config.ts";
import {
  check,
  draft,
  eachLeague,
  type LeagueOutcome,
  refresh,
  status,
} from "../src/index.ts";
import { fearTheTurtle, operator } from "./support/workspace.ts";

/**
 * One operator with Fear The Turtle at week 8 listed under each slug in
 * `slugs`, in that order, each in its own folder replaying the same league.
 */
async function listedLeagues(...slugs: string[]) {
  const { dir, deps } = await fearTheTurtle(8);
  const dirs: Record<string, string> = {};
  for (const slug of slugs) {
    const own = await mkdtemp(join(tmpdir(), `lazy-pundit-${slug}-`));
    await cp(join(dir, "workspace.md"), join(own, "workspace.md"));
    dirs[slug] = own;
    await listWorkspace(deps, { name: "rikhin", slug, dir: own });
  }
  return { deps, dirs };
}

describe("eachLeague", () => {
  test("runs every listed league in listed order", async () => {
    const { deps } = await listedLeagues("zebras", "aardvarks", "middle");

    const outcomes = await eachLeague(deps, ({ dir }) => status(dir, deps));

    expect(
      outcomes.map((o) => (o.outcome === "done" ? o.result.line : o)),
    ).toEqual([
      "zebras · sleeper · no snapshot · no draft",
      "aardvarks · sleeper · no snapshot · no draft",
      "middle · sleeper · no snapshot · no draft",
    ]);
  });

  test("draft, refresh and check act on every listed league", async () => {
    const { deps, dirs } = await listedLeagues("first", "second");
    const inOwnFolder = (o: LeagueOutcome<{ path: string }>) =>
      o.outcome === "done" && o.result.path.startsWith(`${o.dir}/`) && o.slug;

    const drafted = await eachLeague(deps, ({ dir }) => draft(dir, deps));
    const refreshed = await eachLeague(deps, ({ dir }) => refresh(dir, deps));
    const checked = await eachLeague(deps, ({ dir }) => check(dir));

    for (const outcomes of [drafted, refreshed, checked]) {
      expect(outcomes.map(inOwnFolder)).toEqual(["first", "second"]);
    }
    expect(drafted.map((o) => o.dir)).toEqual([dirs.first, dirs.second]);
  });

  test("a listed folder that's gone fails with the reason, and the leagues after it still run", async () => {
    const { deps, dirs } = await listedLeagues("first", "gone", "last");
    await rm(dirs.gone as string, { recursive: true });
    const heard: string[] = [];

    const outcomes = await eachLeague(
      deps,
      ({ dir }) => draft(dir, deps),
      (o) => heard.push(`${o.slug} ${o.outcome}`),
    );

    expect(heard).toEqual(["first done", "gone failed", "last done"]);
    expect(outcomes[1]).toMatchObject({
      reason: `No workspace.md in ${dirs.gone}`,
    });
  });

  test("a league whose draft already exists is skipped, not failed", async () => {
    const { deps, dirs } = await listedLeagues("drafted", "fresh");
    await draft(dirs.drafted as string, deps);

    const outcomes = await eachLeague(deps, ({ dir }) => draft(dir, deps));

    expect(outcomes.map((o) => o.outcome)).toEqual(["skipped", "done"]);
    expect(outcomes[0]).toMatchObject({
      reason: "week-08.md already exists, so it was left as it is",
    });
  });

  test("with no league workspace listed, it's refused and points at init", async () => {
    const deps = await operator();
    const { dir } = await fearTheTurtle(8);
    let runs = 0;
    const run = async () => {
      runs++;
    };

    await expect(eachLeague(deps, run)).rejects.toThrow(
      `${join(deps.configDir, "config.yaml")} lists no league workspaces yet. Set one up with lazy-pundit init.`,
    );
    await listWorkspace(deps, { name: "rikhin", slug: "only", dir });
    await dropWorkspaces(deps, ["only"]);
    await expect(eachLeague(deps, run)).rejects.toThrow(
      "lists no league workspaces yet",
    );
    expect(runs).toBe(0);
  });
});
