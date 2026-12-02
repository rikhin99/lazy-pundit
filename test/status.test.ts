import { readFile, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { describe, expect, test } from "vitest";
import { listWorkspace } from "../src/config.ts";
import {
  check,
  draft,
  fetchSleeperSnapshot,
  handIn,
  publish,
  refresh,
  status,
} from "../src/index.ts";
import { scriptedLlm } from "./support/llm.ts";
import {
  FEAR_THE_TURTLE_ID,
  fearTheTurtle,
  fixedClock,
  highScore,
  llmProsePath,
  newerSnapshot,
  plainReply,
  published,
  week7Corrected,
  withOutputMissing,
  writeLeagueFile,
} from "./support/workspace.ts";

const HUSTLE = "sleeper:9";

/** Fear The Turtle at `week`, listed in `config.yaml` as `fear-the-turtle`. */
async function listed(week: number) {
  const ws = await fearTheTurtle(week);
  await listWorkspace(ws.deps, {
    name: "rikhin",
    slug: "fear-the-turtle",
    dir: ws.dir,
  });
  return ws;
}

describe("status", () => {
  test("a workspace with no draft shows the last scored week on disk and no draft", async () => {
    const { dir, deps } = await listed(8);
    const { path } = await draft(dir, deps);
    await rm(path);

    const result = await status(dir, deps);

    expect(result.line).toBe(
      "fear-the-turtle · sleeper · scored week 8 · no draft",
    );
  });

  test("a no-key draft is written in stat lines, unpublished, on the newest data", async () => {
    const { dir, deps } = await listed(8);
    await draft(dir, deps);

    const result = await status(dir, deps);

    expect(result.line).toBe(
      "fear-the-turtle · sleeper · scored week 8 · draft week 8 · stat lines · 0 hard, 1 soft · not published · data unchanged",
    );
  });

  test("counts the problems check lists for the same draft", async () => {
    const { dir, deps } = await listed(8);
    const { path } = await draft(dir, deps);
    const text = await readFile(path, "utf8");
    await writeFile(
      path,
      text.replace(
        `{team=${HUSTLE}}\n`,
        `{team=${HUSTLE}}\nThe Hustle [won]{ev=w8.result} and scored [999]{ev=w8.points}, the best ever. `,
      ),
    );

    const { draft: shown } = await status(dir, deps);
    const { problems } = await check(dir);

    const count = (severity: string) =>
      problems.filter((p) => p.severity === severity).length;
    expect(count("hard")).toBeGreaterThan(0);
    expect(shown?.problems).toEqual({
      hard: count("hard"),
      soft: count("soft"),
    });
  });

  test("a draft the LLM provider wrote shows LLM", async () => {
    const { dir, deps } = await listed(8);
    deps.llm = scriptedLlm(await plainReply());
    deps.env.anthropicApiKey = KEY;
    await draft(dir, deps);

    const { draft: shown } = await status(dir, deps);

    expect(shown?.proseSource).toBe("LLM");
  });

  test("a no-key draft with an assistant's hand-in shows assistant", async () => {
    const { dir, deps } = await listed(8);
    await draft(dir, deps);
    const file = join(dir, "reply.md");
    await writeFile(file, await plainReply());
    await handIn(dir, file);

    const { draft: shown } = await status(dir, deps);

    expect(shown?.proseSource).toBe("assistant");
  });

  test("a no-key draft with one section handed in shows assistant, its stat lines not making it mixed", async () => {
    const { dir, deps } = await listed(8);
    await draft(dir, deps);
    const file = join(dir, "reply.md");
    await writeFile(file, `## {team=${HUSTLE}}\nMine, all mine.\n`);
    await handIn(dir, file);

    const { draft: shown } = await status(dir, deps);

    expect(shown?.proseSource).toBe("assistant");
  });

  test("a provider draft with one section handed in shows mixed", async () => {
    const { dir, deps } = await listed(8);
    deps.llm = scriptedLlm(await plainReply());
    deps.env.anthropicApiKey = KEY;
    await draft(dir, deps);
    const file = join(dir, "reply.md");
    await writeFile(file, `## {team=${HUSTLE}}\nMine, all mine.\n`);
    await handIn(dir, file);

    const { draft: shown } = await status(dir, deps);

    expect(shown?.proseSource).toBe("mixed");
  });

  test("an LLM prose file left by an earlier draft of the week doesn't count", async () => {
    const { dir, deps } = await listed(8);
    const { path } = await draft(dir, {
      ...deps,
      llm: scriptedLlm(await plainReply()),
      env: { ...deps.env, anthropicApiKey: KEY },
    });
    const prose = await readFile(llmProsePath(path), "utf8");
    await rm(path);
    // A no-key draft made later, which writes no LLM prose file of its own.
    await draft(dir, {
      ...deps,
      clock: fixedClock("2025-10-29T12:00:00.000Z"),
    });
    await writeFile(llmProsePath(path), prose);

    const { draft: shown } = await status(dir, deps);

    expect(shown?.proseSource).toBe("stat lines");
  });

  test("a published draft, then edited after publishing", async () => {
    const { dir, deps } = await listed(8);
    const { path } = await draft(dir, deps);
    await published(dir, deps);

    expect((await status(dir, deps)).line).toBe(
      "fear-the-turtle · sleeper · scored week 8 · draft week 8 · stat lines · 0 hard, 1 soft · published · data unchanged",
    );

    const text = await readFile(path, "utf8");
    await writeFile(
      path,
      text.replace(`{team=${HUSTLE}}\n`, `{team=${HUSTLE}}\nStill here. `),
    );

    expect((await status(dir, deps)).draft?.publishState).toBe(
      "changed since publishing",
    );
  });

  test("a published week whose text couldn't be written reads published, outputs missing", async () => {
    const { dir, deps } = await listed(8);
    await draft(dir, deps);
    await withOutputMissing(dir, deps, "week-08.txt");

    expect((await status(dir, deps)).line).toBe(
      "fear-the-turtle · sleeper · scored week 8 · draft week 8 · stat lines · 0 hard, 1 soft · published, outputs missing · data unchanged",
    );
  });

  test("a republished draft, and a refresh that found no change, stay published", async () => {
    const { dir, deps } = await listed(8);
    const { path } = await draft(dir, deps);
    await published(dir, deps);
    const text = await readFile(path, "utf8");
    await writeFile(
      path,
      text.replace(`{team=${HUSTLE}}\n`, `{team=${HUSTLE}}\nStill here. `),
    );
    await published(dir, deps);
    await refresh(dir, {
      ...deps,
      clock: fixedClock("2025-10-30T12:00:00.000Z"),
    });
    expect(await readFile(path, "utf8")).not.toBe(text);

    expect((await status(dir, deps)).draft?.publishState).toBe("published");
  });

  test("a draft published after a house rule's outcome changed shows published", async () => {
    const { dir, deps } = await listed(8);
    await writeLeagueFile(dir, `house-rules:\n${highScore("$10")}`);
    await draft(dir, deps);
    await writeLeagueFile(dir, `house-rules:\n${highScore("$20")}`);
    await publish(dir, deps, { yes: true });

    expect((await status(dir, deps)).draft?.publishState).toBe("published");
  });

  test("a draft published with Log entries shows published", async () => {
    const { dir, deps } = await listed(8);
    await writeLeagueFile(
      dir,
      `house-rules:\n${highScore("$10")}`,
      "## Log\n- {week=7} Bo was fined for a late lineup.\n",
    );
    await draft(dir, deps);
    await publish(dir, deps, { yes: true });

    expect((await status(dir, deps)).draft?.publishState).toBe("published");
  });

  test("a newer snapshot on disk with a data change says so, with no request made", async () => {
    const { dir, deps } = await listed(8);
    await draft(dir, deps);
    await fetchSleeperSnapshot({
      transport: week7Corrected(deps).transport,
      clock: fixedClock("2025-10-30T12:00:00.000Z"),
      snapshotsDir: join(dir, ".snapshots"),
      cacheDir: deps.cacheDir,
      leagueId: FEAR_THE_TURTLE_ID,
    });
    const asked: string[] = [];
    const offline = {
      ...deps,
      transport: {
        async request(req: { url: string }): Promise<never> {
          asked.push(req.url);
          throw new Error(`status made a request: ${req.url}`);
        },
      },
    };

    const result = await status(dir, offline);

    expect(result.draft?.dataChanged).toBe(true);
    expect(result.line).toMatch(/ · data changed$/);
    expect(asked).toEqual([]);
  });

  test("a newer snapshot with no data change through the draft's week leaves it unchanged", async () => {
    const { dir, deps } = await listed(8);
    await draft(dir, deps);
    await newerSnapshot(dir, deps);

    const result = await status(dir, deps);

    expect(result.lastScoredWeek).toBe(10);
    expect(result.draft?.dataChanged).toBe(false);
  });

  test("an unlisted workspace goes by its folder's name", async () => {
    const { dir, deps } = await fearTheTurtle(8);

    const result = await status(dir, deps);

    expect(result.slug).toBe(basename(dir));
    expect(result.line).toBe(
      `${basename(dir)} · sleeper · no snapshot · no draft`,
    );
  });
});

const KEY = "sk-ant-api03-test-key";
