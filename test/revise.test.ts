import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import {
  type Deps,
  draft,
  LlmError,
  RevisionRefusal,
  revise,
  stats,
} from "../src/index.ts";
import { parseLlmProseFile } from "../src/llm-prose-file.ts";
import { type Scripted, scriptedLlm } from "./support/llm.ts";
import {
  atWeek,
  fearTheTurtle,
  introOf,
  onStandings,
  preseason,
  published,
  WEEK_7_FLIPPED,
  week7Corrected,
  week7Published,
  writeLeagueFile,
  writeLore,
  writePersona,
} from "./support/workspace.ts";

const KEY = "sk-ant-api03-test-key";
const BENCH_MOB = "sleeper:3";
const HUSTLE = "sleeper:9";

/**
 * Fear The Turtle week 8 drafted with no key (stat lines), on the standings
 * method so Bench Mob is 1st and Bye Bye Bea 2nd, then given a key and a
 * scripted LLM for the revision.
 */
async function drafted(...replies: Scripted[]) {
  const ws = await onStandings(8);
  const { path } = await draft(ws.dir, ws.deps);
  return { ...(await withKey(ws.deps, ...replies)), ...ws, path };
}

async function withKey(deps: Deps, ...replies: Scripted[]) {
  const llm = scriptedLlm(...replies);
  deps.llm = llm;
  deps.env.anthropicApiKey = KEY;
  return { llm };
}

/** The draft and its LLM prose file, as text (the prose file absent as null). */
async function files(path: string) {
  const prose = path.replace(/\.md$/, ".llm.md");
  return {
    draft: await readFile(path, "utf8"),
    prose: await readFile(prose, "utf8").catch(() => null),
  };
}

/** A team's section text in a draft, between its heading and the next. */
function section(text: string, team: string): string {
  const at = text.indexOf(`{team=${team}}\n`);
  const from = text.indexOf("\n", at) + 1;
  const next = text.indexOf("\n## ", from);
  return text.slice(from, next === -1 ? undefined : next).trim();
}

const yes = { yes: true };

describe("revise <team>", () => {
  test("an accepted revision replaces only that team's blurb and records it in the LLM prose file", async () => {
    const revised = "Bench Mob keep rolling at [7-1]{ev=record}.";
    const { dir, deps, path, llm } = await drafted(
      `## {team=${BENCH_MOB}}\n${revised}`,
    );
    const before = await files(path);
    const old = section(before.draft, BENCH_MOB);

    const result = await revise(dir, deps, {
      target: "Bench Mob",
      instruction: "make it shorter",
      ...yes,
    });

    expect(result.outcome).toBe("accepted");
    expect(llm.requests).toHaveLength(1);
    const after = await files(path);
    expect(after.draft).toBe(before.draft.replace(old, revised));
    expect(before.prose).toBeNull();
    const prose = parseLlmProseFile("week-08.llm.md", after.prose ?? "");
    expect(prose).toEqual({
      createdAt: "2025-10-28T15:00:00.000Z",
      prose: { intro: "", blurbs: { [BENCH_MOB]: revised } },
      assistant: [],
    });
  });

  test("a second accepted revision keeps the first team's LLM text beside it", async () => {
    const mob = "Bench Mob keep rolling at [7-1]{ev=record}.";
    const hustle = "The Hustle sit at [1-7]{ev=record}.";
    const { dir, deps, path } = await drafted(
      `## {team=${BENCH_MOB}}\n${mob}`,
      `## {team=${HUSTLE}}\n${hustle}`,
    );
    const opts = { instruction: "shorter", ...yes };
    await revise(dir, deps, { target: "Bench Mob", ...opts });
    await revise(dir, deps, { target: "Hail Mary Hustle", ...opts });

    const prose = parseLlmProseFile("x", (await files(path)).prose ?? "");
    expect(prose.prose.blurbs).toEqual({ [BENCH_MOB]: mob, [HUSTLE]: hustle });
  });

  test.each([
    ["answering no", { confirm: async () => false }],
    ["no --yes and no one to ask", {}],
  ])(
    "%s leaves the draft and the LLM prose file byte for byte",
    async (_, opts) => {
      const { dir, deps, path } = await drafted(
        `## {team=${BENCH_MOB}}\nBench Mob keep rolling at [7-1]{ev=record}.`,
      );
      const before = await files(path);

      const result = await revise(dir, deps, {
        target: "Bench Mob",
        instruction: "shorter",
        ...opts,
      });

      expect(result).toMatchObject({
        outcome: "rejected",
        before: section(before.draft, BENCH_MOB),
        after: "Bench Mob keep rolling at [7-1]{ev=record}.",
      });
      expect(await files(path)).toEqual(before);
    },
  );

  test("a revision failing the gate every time makes 3 calls, then is discarded with its complaints", async () => {
    const { dir, deps, path, llm } = await drafted(
      `## {team=${HUSTLE}}\nThe Hustle sit at [2-6]{ev=record}.`,
    );
    const before = await files(path);

    const result = await revise(dir, deps, {
      target: "Hail Mary Hustle",
      instruction: "say they're 2-6",
      ...yes,
    });

    expect(llm.requests).toHaveLength(3);
    expect(result).toEqual({
      outcome: "discarded",
      section: HUSTLE,
      complaints: ['"2-6" (cites record): wrong, record is 1-7'],
    });
    expect(await files(path)).toEqual(before);
    // Each retry repeats the revision prompt with the complaint.
    expect(llm.requests[1]?.prompt).toContain(
      'The check found:\n- "2-6" (cites record): wrong, record is 1-7',
    );
    expect(llm.requests[1]?.prompt).toContain(
      "## The pundit's instruction\nsay they're 2-6",
    );
  });

  test("a revision that passes on a retry is accepted", async () => {
    const { dir, deps, llm } = await drafted(
      `## {team=${HUSTLE}}\nThe Hustle sit at [2-6]{ev=record}.`,
      `## {team=${HUSTLE}}\nThe Hustle sit at [1-7]{ev=record}.`,
    );

    const result = await revise(dir, deps, {
      target: "Hail Mary Hustle",
      instruction: "shorter",
      ...yes,
    });

    expect(llm.requests).toHaveLength(2);
    expect(result).toMatchObject({
      outcome: "accepted",
      after: "The Hustle sit at [1-7]{ev=record}.",
    });
  });

  test("a scripted decline for a stat request shows its reason and changes nothing", async () => {
    const reason =
      "The evidence has no rushing yards for the Hustle, so I can't say they ran for 200.";
    const { dir, deps, path, llm } = await drafted(`## {declined}\n${reason}`);
    const before = await files(path);

    const result = await revise(dir, deps, {
      target: "Hail Mary Hustle",
      instruction: "say they ran for 200 yards",
      ...yes,
    });

    expect(result).toEqual({ outcome: "declined", section: HUSTLE, reason });
    expect(llm.requests).toHaveLength(1);
    expect(await files(path)).toEqual(before);
  });

  test("an LLM stopped on a retry changes nothing and keeps the complaints", async () => {
    const { dir, deps, path } = await drafted(
      `## {team=${HUSTLE}}\nThe Hustle sit at [2-6]{ev=record}.`,
      new LlmError("provider", "Anthropic answered 529: Overloaded"),
    );
    const before = await files(path);

    const result = await revise(dir, deps, {
      target: "Hail Mary Hustle",
      instruction: "shorter",
      ...yes,
    });

    expect(result).toEqual({
      outcome: "stopped",
      section: HUSTLE,
      message: "Anthropic answered 529: Overloaded",
      complaints: ['"2-6" (cites record): wrong, record is 1-7'],
    });
    expect(await files(path)).toEqual(before);
  });

  test("the prompt holds the revision's best-line sentence, the section and the instruction", async () => {
    const { dir, deps, llm } = await drafted("## {declined}\nNo.");

    await revise(dir, deps, {
      target: "Bench Mob",
      instruction: "end on the joke",
    });

    const prompt = llm.requests[0]?.prompt ?? "";
    expect(prompt).toContain(
      "Open the section with its best line, since the shared graphics show only the first sentence, unless the pundit's instruction says otherwise. The best line is often a stat or a result, not a lore line.",
    );
    expect(prompt).not.toContain("Open each blurb");
    expect(prompt).toContain(
      "## Section to revise\n### Bench Mob (team id sleeper:3), section {team=sleeper:3}\nIt reads:\n",
    );
    expect(prompt).toContain("## The pundit's instruction\nend on the joke");
    expect(llm.requests[0]?.system).toContain("## {declined}");
  });

  test("bullets get the first bullet in the best-line sentence", async () => {
    const ws = await onStandings(8);
    await writePersona(
      ws.dir,
      "---\nformat: 1\npreset: broadcast\nshape: bullets\n---\n",
    );
    await draft(ws.dir, ws.deps);
    const { llm } = await withKey(ws.deps, "## {declined}\nNo.");

    await revise(ws.dir, ws.deps, { target: "Bench Mob", instruction: "x" });

    expect(llm.requests[0]?.prompt).toContain(
      "since the shared graphics show only the first bullet, unless the pundit's instruction says otherwise.",
    );
  });

  test("under a family league, the recorded capped persona's tone controls are in the prompt, whatever persona.md now says", async () => {
    const ws = await onStandings(8);
    await writeLeagueFile(ws.dir, "family-league: on\n");
    await writePersona(ws.dir, "---\nformat: 1\npreset: roast\n---\n");
    await draft(ws.dir, ws.deps);
    await writePersona(ws.dir, "---\nformat: 1\npreset: family\n---\n");
    const { llm } = await withKey(ws.deps, "## {declined}\nNo.");

    await revise(ws.dir, ws.deps, {
      target: "Bench Mob",
      instruction: "make it meaner",
    });

    expect(llm.requests[0]?.prompt).toContain(
      "## Persona\nA roast comic with the mic: merciless, loud and over the top, sparing nobody who had a bad week. No swearing at all. Light, friendly teasing only. Go as wild as you like. Write each blurb and the intro as prose, 2 to 3 sentences. Open the section with its best line, since the shared graphics show only the first sentence, unless the pundit's instruction says otherwise. The best line is often a stat or a result, not a lore line.\n",
    );
  });

  test("a place claim is checked against the order the draft stands in", async () => {
    const claim = "[Takes over #1]{ev=place} and means it.";
    const first = await drafted(`## {team=${BENCH_MOB}}\n${claim}`);
    expect(
      await revise(first.dir, first.deps, {
        target: "Bench Mob",
        instruction: "x",
        ...yes,
      }),
    ).toMatchObject({ outcome: "accepted" });

    const second = await drafted(`## {team=sleeper:11}\n${claim}`);
    const result = await revise(second.dir, second.deps, {
      target: "Bye Bye Bea",
      instruction: "x",
      ...yes,
    });
    expect(result).toEqual({
      outcome: "discarded",
      section: "sleeper:11",
      complaints: ['"Takes over #1" (cites place): wrong, place is 2'],
    });
    expect(second.llm.requests).toHaveLength(3);
    expect(second.llm.requests[0]?.prompt).toMatch(
      /### Bye Bye Bea \(team id sleeper:11\)[^#]*\nplace: 2\nmove: new\n/,
    );
    expect(second.llm.requests[0]?.prompt).toContain(
      "No ranking was published before this one, so every team's move is new.",
    );
  });

  test("a place number targets the team at that place in the file", async () => {
    const { dir, deps, path } = await drafted(
      "## {team=sleeper:11}\nBye Bye Bea sit at [6-2]{ev=record}.",
    );

    const result = await revise(dir, deps, {
      target: "2",
      instruction: "x",
      ...yes,
    });

    expect(result).toMatchObject({
      outcome: "accepted",
      section: "sleeper:11",
    });
    expect(section((await files(path)).draft, "sleeper:11")).toBe(
      "Bye Bye Bea sit at [6-2]{ev=record}.",
    );
  });

  test("a blurb the pundit emptied gets the revision under its heading", async () => {
    const revised = "Bench Mob keep rolling at [7-1]{ev=record}.";
    const { dir, deps, path } = await drafted(
      `## {team=${BENCH_MOB}}\n${revised}`,
    );
    const text = await readFile(path, "utf8");
    const emptied = text
      .replace(section(text, BENCH_MOB), "")
      .replace(`{team=${BENCH_MOB}}\n\n`, `{team=${BENCH_MOB}}\n`);
    await writeFile(path, emptied);

    await revise(dir, deps, { target: "Bench Mob", instruction: "x", ...yes });

    expect(await readFile(path, "utf8")).toBe(
      emptied.replace(
        `## Bench Mob {team=${BENCH_MOB}}\n`,
        `## Bench Mob {team=${BENCH_MOB}}\n${revised}\n`,
      ),
    );
  });

  test("a reply with no section for the team is retried with that complaint", async () => {
    const { dir, deps, llm } = await drafted(
      "## {team=sleeper:1}\nGus Bus sit at [4-4]{ev=record}.",
    );

    const result = await revise(dir, deps, {
      target: "Bench Mob",
      instruction: "x",
      ...yes,
    });

    expect(llm.requests).toHaveLength(3);
    expect(result).toEqual({
      outcome: "discarded",
      section: BENCH_MOB,
      complaints: [
        "the reply held no {team=…} section and no {declined} section",
      ],
    });
  });

  test("a draft saved while the pundit was deciding is left as it is", async () => {
    const { dir, deps, path } = await drafted(
      `## {team=${BENCH_MOB}}\nBench Mob keep rolling at [7-1]{ev=record}.`,
    );
    const edited = `${await readFile(path, "utf8")}\n`;

    const call = revise(dir, deps, {
      target: "Bench Mob",
      instruction: "x",
      confirm: async () => {
        await writeFile(path, edited);
        return true;
      },
    });

    await expect(call).rejects.toThrow(
      "week-08.md changed while the revision waited, so it was left as it is. Run revise again to revise the draft as it is now.",
    );
    expect(await files(path)).toEqual({ draft: edited, prose: null });
  });

  test("an LLM prose file from another draft is replaced, not added to", async () => {
    const revised = "Bench Mob keep rolling at [7-1]{ev=record}.";
    const { dir, deps, path } = await drafted(
      `## {team=${BENCH_MOB}}\n${revised}`,
    );
    await writeFile(
      path.replace(/\.md$/, ".llm.md"),
      "---\nformat: 1\nseason: 2025\nweek: 8\ncreated_at: 2025-10-27T09:00:00.000Z\n---\n\n## Gus Bus {team=sleeper:1}\nOld words.\n",
    );

    await revise(dir, deps, { target: "Bench Mob", instruction: "x", ...yes });

    const prose = parseLlmProseFile("x", (await files(path)).prose ?? "");
    expect(prose).toEqual({
      createdAt: "2025-10-28T15:00:00.000Z",
      prose: { intro: "", blurbs: { [BENCH_MOB]: revised } },
      assistant: [],
    });
  });

  test("a damaged LLM prose file stops an accepted revision before the draft is written", async () => {
    const { dir, deps, path, llm } = await drafted(
      `## {team=${BENCH_MOB}}\nBench Mob keep rolling at [7-1]{ev=record}.`,
    );
    await writeFile(path.replace(/\.md$/, ".llm.md"), "---\nformat: 99\n---\n");
    const before = await files(path);

    await expect(
      revise(dir, deps, { target: "Bench Mob", instruction: "x", ...yes }),
    ).rejects.toThrow("week-08.llm.md");
    expect(llm.requests).toEqual([]);
    expect(await files(path)).toEqual(before);
  });

  test("a manager's display name targets their team, ignoring case", async () => {
    const { dir, deps } = await drafted(
      `## {team=${BENCH_MOB}}\nBench Mob keep rolling at [7-1]{ev=record}.`,
    );

    const result = await revise(dir, deps, {
      target: "BENCHWARMER_BO",
      instruction: "x",
      ...yes,
    });

    expect(result).toMatchObject({ outcome: "accepted", section: BENCH_MOB });
  });
});

describe("revise refuses before any call", () => {
  /** Expects a refusal with `message`, no LLM call and the files unchanged. */
  async function refused(
    ws: { dir: string; deps: Deps; path: string },
    target: string,
    message: string,
  ) {
    const before = await files(ws.path);
    const call = revise(ws.dir, ws.deps, { target, instruction: "x", ...yes });
    await expect(call).rejects.toThrow(RevisionRefusal);
    await expect(call).rejects.toThrow(message);
    expect(await files(ws.path)).toEqual(before);
  }

  test("with no Anthropic key, pointing to an outside LLM and check", async () => {
    const ws = await onStandings(8);
    const { path } = await draft(ws.dir, ws.deps);

    // operator()'s noLlm fails the test on any call.
    await refused(
      { ...ws, path },
      "Bench Mob",
      "No Anthropic key, so revise can't run: set ANTHROPIC_API_KEY, or add anthropic_api_key to ",
    );
    await expect(
      revise(ws.dir, ws.deps, { target: "Bench Mob", instruction: "x" }),
    ).rejects.toThrow(
      /credentials\.yaml\. Or revise the blurb with an outside LLM, then run lazy-pundit check\.$/,
    );
  });

  test("with the spend cap reached, making no call", async () => {
    const ws = await drafted("## {declined}\nNo.");
    await mkdir(ws.deps.configDir, { recursive: true });
    await writeFile(
      join(ws.deps.configDir, "spend.yaml"),
      "format: 1\nmonths:\n  2025-10: 5\n",
    );
    const before = await files(ws.path);

    const result = await revise(ws.dir, ws.deps, {
      target: "Bench Mob",
      instruction: "x",
      ...yes,
    });

    expect(result).toMatchObject({ outcome: "stopped", complaints: [] });
    expect(result.outcome === "stopped" && result.message).toMatch(
      /spend cap is spent, so it wasn't made/,
    );
    expect(ws.llm.requests).toEqual([]);
    expect(await files(ws.path)).toEqual(before);
  });

  test("with a {local} lore entry", async () => {
    const ws = await drafted("## {declined}\nNo.");
    await writeLore(ws.dir, "## League\n- A secret {local}\n");
    const before = await files(ws.path);

    await expect(
      revise(ws.dir, ws.deps, { target: "Bench Mob", instruction: "x" }),
    ).rejects.toThrow(
      "lore.md line 5: local-only isn't supported yet; remove the entry or the marker",
    );
    expect(ws.llm.requests).toEqual([]);
    expect(await files(ws.path)).toEqual(before);
  });

  test("on a week-0 draft, which takes no LLM text", async () => {
    const ws = await fearTheTurtle(1);
    ws.deps = preseason(ws.deps);
    const { path } = await draft(ws.dir, ws.deps);
    ws.deps.env.anthropicApiKey = KEY;

    await refused(
      { ...ws, path },
      "Bench Mob",
      "A preseason draft takes no LLM text, so revise can't be used until week 1 is scored.",
    );
  });

  test("with a target no team matches", async () => {
    const ws = await drafted();
    await refused(
      ws,
      "Gus Bussy",
      'No team in week-08.md matches "Gus Bussy": use a team\'s name, a nickname or its place, 1 to 12.',
    );
    await refused(
      ws,
      "13",
      'No team in week-08.md matches "13": use a team\'s name, a nickname or its place, 1 to 12.',
    );
  });

  test("with a target matching two teams, naming both", async () => {
    const ws = await drafted();
    const workspace = join(ws.dir, "workspace.md");
    const text = await readFile(workspace, "utf8");
    await writeFile(
      workspace,
      text.replace(
        "\n---\n",
        '\nhandles:\n  duo: ["sleeper:800000000000000001", "sleeper:800000000000000002"]\n---\n',
      ),
    );
    await writeLore(ws.dir, "## {manager=duo}\nnicknames: The Duo\n");

    await refused(
      ws,
      "the duo",
      '"the duo" matches 2 teams in week-08.md: Gus Bus and Wendy\'s Wire. Name one by its team name or place.',
    );
  });

  test("revise intro, when the draft's recorded persona turns the intro off, whatever persona.md says now", async () => {
    const ws = await onStandings(8);
    await writePersona(
      ws.dir,
      "---\nformat: 1\npreset: broadcast\nintro: off\n---\n",
    );
    const { path } = await draft(ws.dir, ws.deps);
    await withKey(ws.deps);
    await writePersona(
      ws.dir,
      "---\nformat: 1\npreset: broadcast\nintro: on\n---\n",
    );

    await refused(
      { ...ws, path },
      "Intro",
      "week-08.md was drafted with a persona that turns the week intro off, so it has no intro to revise.",
    );
  });

  test("revise intro, when the draft has no intro section", async () => {
    const ws = await drafted();
    const text = await readFile(ws.path, "utf8");
    await writeFile(
      ws.path,
      text.replace(/## Intro \{intro\}\n[\s\S]*?(?=^#)/m, ""),
    );

    await refused(
      ws,
      "intro",
      'week-08.md has no intro section, so there\'s nothing to revise: add a "## Intro {intro}" heading with a line under it, above the first team or group, then run revise intro again.',
    );
  });
});

describe("revise intro", () => {
  /**
   * Week 7 published, then a stat correction flipping its Rascals–Hustle
   * result, so week 8's draft (no key) opens its intro with the correction
   * line, then the league stat line.
   */
  async function correctedWeek8(...replies: Scripted[]) {
    const ws = await week7Published();
    const deps = week7Corrected(atWeek(ws.deps, 8));
    const { path } = await draft(ws.dir, deps);
    return { ...(await withKey(deps, ...replies)), dir: ws.dir, deps, path };
  }

  test("the correction line is held out of the LLM and put back first, and the LLM's intro goes in the LLM prose file", async () => {
    const { dir, deps, path, llm } = await correctedWeek8(
      "## {intro}\nWhat a week.",
    );
    const before = await files(path);
    const [correction, ...rest] = introOf(before.draft).split("\n");
    expect(correction).toBe(WEEK_7_FLIPPED);

    const result = await revise(dir, deps, {
      target: "intro",
      instruction: "more drama",
      ...yes,
    });

    expect(result).toMatchObject({ outcome: "accepted", section: "intro" });
    const after = await files(path);
    expect(after.draft).toBe(
      before.draft.replace(
        introOf(before.draft),
        `${WEEK_7_FLIPPED}\nWhat a week.`,
      ),
    );
    const prompt = llm.requests[0]?.prompt ?? "";
    expect(prompt).not.toContain("[Correction from week");
    expect(prompt).toContain(
      `## Section to revise\n### Week intro, section {intro}\nIt reads:\n${rest.join("\n")}\n`,
    );
    expect(parseLlmProseFile("x", after.prose ?? "").prose).toEqual({
      intro: "What a week.",
      blurbs: {},
    });
    expect(await readdir(join(dir, "transcripts", "2025"))).toEqual([
      "week-08-20251028T150000Z-revise-intro-1.md",
    ]);
  });

  test("a blank line the pundit put after the correction line stays", async () => {
    const { dir, deps, path } = await correctedWeek8(
      "## {intro}\nWhat a week.",
    );
    const text = await readFile(path, "utf8");
    await writeFile(
      path,
      text.replace(`${WEEK_7_FLIPPED}\n`, `${WEEK_7_FLIPPED}\n\n`),
    );

    await revise(dir, deps, { target: "intro", instruction: "x", ...yes });

    expect(introOf(await readFile(path, "utf8"))).toBe(
      `${WEEK_7_FLIPPED}\n\nWhat a week.`,
    );
  });

  test("with no key, the refusal points to revising the intro with an outside LLM", async () => {
    const { dir, deps, path, llm } = await correctedWeek8();
    delete deps.env.anthropicApiKey;
    const before = await files(path);

    await expect(
      revise(dir, deps, { target: "intro", instruction: "x", ...yes }),
    ).rejects.toThrow(
      "Or revise the intro with an outside LLM, then run lazy-pundit check.",
    );
    expect(llm.requests).toEqual([]);
    expect(await files(path)).toEqual(before);
  });

  test("an intro failing the gate every time is discarded with its complaints", async () => {
    const { dir, deps, path, llm } = await correctedWeek8(
      `## {intro}\nBench Mob sit at [2-6]{ev=${BENCH_MOB}/record}.`,
    );
    const before = await files(path);

    const result = await revise(dir, deps, {
      target: "intro",
      instruction: "x",
      ...yes,
    });

    expect(llm.requests).toHaveLength(3);
    expect(result).toMatchObject({ outcome: "discarded", section: "intro" });
    expect(await files(path)).toEqual(before);
  });

  test("a reply with a team's section and no intro is retried with that complaint", async () => {
    const { dir, deps, llm } = await correctedWeek8(
      `## {team=${BENCH_MOB}}\nBench Mob keep rolling.`,
    );

    const result = await revise(dir, deps, {
      target: "intro",
      instruction: "x",
      ...yes,
    });

    expect(result).toEqual({
      outcome: "discarded",
      section: "intro",
      complaints: [
        "the reply held no {intro} section and no {declined} section",
      ],
    });
    expect(llm.requests[1]?.prompt).toContain(
      "You wrote:\n(no {intro} section)\nThe check found:\n- the reply held no {intro} section and no {declined} section\n",
    );
  });
});

describe("a revision's LLM calls", () => {
  const revised = `## {team=${BENCH_MOB}}\nBench Mob keep rolling at [7-1]{ev=record}.`;

  test("are named for the revision in their LLM transcripts, and each asks for 4000 tokens", async () => {
    const { dir, deps, llm } = await drafted(revised);

    await revise(dir, deps, { target: "1", instruction: "x", ...yes });

    expect(await readdir(join(dir, "transcripts", "2025"))).toEqual([
      "week-08-20251028T150000Z-revise-sleeper-3-1.md",
    ]);
    expect(llm.requests.map((r) => r.maxTokens)).toEqual([4000]);
  });

  test("are checked against the cap at that limit: with $4.85 of $5.00 spent, where a draft's call stops, a revision's is made", async () => {
    const { dir, deps, llm } = await drafted(revised);
    await mkdir(deps.configDir, { recursive: true });
    await writeFile(
      join(deps.configDir, "spend.yaml"),
      "format: 1\nmonths:\n  2025-10: 4.85\n",
    );

    const result = await revise(dir, deps, {
      target: "Bench Mob",
      instruction: "x",
      ...yes,
    });

    expect(result.outcome).toBe("accepted");
    expect(llm.requests).toHaveLength(1);
  });

  test("make stats report the LLM as used for a week it never drafted, its revised words kept", async () => {
    const { dir, deps } = await drafted(revised);
    await revise(dir, deps, { target: "Bench Mob", instruction: "x", ...yes });
    await published(dir, deps);

    expect((await stats(dir)).weeks).toEqual([
      expect.objectContaining({ week: 8, llmUsed: true, llmTextKept: 1 }),
    ]);
  });
});
