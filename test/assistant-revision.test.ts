import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import {
  assistantRevision,
  assistantRevisionPrompt,
  draft,
  type LlmRequest,
  RevisionRefusal,
  revise,
} from "../src/index.ts";
import { parseLlmProseFile } from "../src/llm-prose-file.ts";
import { scriptedLlm } from "./support/llm.ts";
import { draftedWeek8, KEY, replyFile } from "./support/revision.ts";
import {
  draftAndProse,
  fearTheTurtle,
  onStandings,
  preseason,
  teamSection,
  writeLore,
  writePersona,
} from "./support/workspace.ts";

const BENCH_MOB = "sleeper:3";
const HUSTLE = "sleeper:9";

describe("revise --prompt", () => {
  test.each([
    ["Bench Mob", "make it meaner"],
    ["intro", "mention the rain"],
  ])(
    "for %s prints the revision instructions and prompt the provider path sends",
    async (target, instruction) => {
      const ws = await draftedWeek8();
      const llm = scriptedLlm("## {declined}\nNo.");
      ws.deps.llm = llm;
      ws.deps.env.anthropicApiKey = KEY;
      await revise(ws.dir, ws.deps, { target, instruction });

      const printed = await assistantRevisionPrompt(ws.dir, {
        target,
        instruction,
      });

      const sent = llm.requests[0] as LlmRequest;
      expect(printed).toEqual({ system: sent.system, prompt: sent.prompt });
    },
  );

  test("gives each team's place, move and group", async () => {
    const ws = await draftedWeek8();

    const { prompt } = await assistantRevisionPrompt(ws.dir, {
      target: "1",
      instruction: "shorter",
    });

    expect(prompt).toContain(
      "## Teams\nEach team's place and group are from the pundit's order as it stands. No ranking was published before this one, so every team's move is new.",
    );
    expect(prompt).toContain(
      "## Section to revise\n### Bench Mob (team id sleeper:3), section {team=sleeper:3}\n",
    );
  });

  test("shows how to cite a rise and a drop", async () => {
    const ws = await draftedWeek8();

    const { system } = await assistantRevisionPrompt(ws.dir, {
      target: "1",
      instruction: "shorter",
    });

    expect(system).toContain(
      "Cite them like any stat: [takes over #1]{ev=place}, [up 3 spots]{ev=move}, [down 1 spot]{ev=move}, [holds steady]{ev=move}.",
    );
  });
});

describe("revise --from", () => {
  test("an accepted revision replaces that blurb and is the assistant's in the LLM prose file, beside the provider's, with no spend and no transcript", async () => {
    const ws = await draftedWeek8();
    const byProvider = "The Hustle sit at [1-7]{ev=record}.";
    ws.deps.llm = scriptedLlm(`## {team=${HUSTLE}}\n${byProvider}`);
    ws.deps.env.anthropicApiKey = KEY;
    await revise(ws.dir, ws.deps, {
      target: "Hail Mary Hustle",
      instruction: "shorter",
      yes: true,
    });
    const spend = join(ws.deps.configDir, "spend.yaml");
    const spent = await readFile(spend, "utf8");
    const transcripts = await readdir(join(ws.dir, "transcripts"), {
      recursive: true,
    });
    const before = await draftAndProse(ws.path);
    const revised = "Bench Mob keep rolling at [7-1]{ev=record}.";
    const file = await replyFile(ws.dir, `## {team=${BENCH_MOB}}\n${revised}`);

    const result = await assistantRevision(ws.dir, file, {
      target: "Bench Mob",
      yes: true,
    });

    expect(result.outcome).toBe("accepted");
    const after = await draftAndProse(ws.path);
    expect(after.draft).toBe(
      before.draft.replace(teamSection(before.draft, BENCH_MOB), revised),
    );
    expect(parseLlmProseFile("week-08.llm.md", after.prose ?? "")).toEqual({
      createdAt: "2025-10-28T15:00:00.000Z",
      prose: {
        intro: "",
        blurbs: { [HUSTLE]: byProvider, [BENCH_MOB]: revised },
      },
      assistant: [BENCH_MOB],
    });
    expect(await readFile(spend, "utf8")).toBe(spent);
    expect(
      await readdir(join(ws.dir, "transcripts"), { recursive: true }),
    ).toEqual(transcripts);
  });

  test.each([
    ["answering no", { confirm: async () => false }],
    ["no --yes and no one to ask", {}],
  ])(
    "%s leaves the draft and the LLM prose file byte for byte",
    async (_, opts) => {
      const ws = await draftedWeek8();
      const before = await draftAndProse(ws.path);
      const file = await replyFile(
        ws.dir,
        `## {team=${BENCH_MOB}}\nBench Mob keep rolling at [7-1]{ev=record}.`,
      );

      const result = await assistantRevision(ws.dir, file, {
        target: "1",
        ...opts,
      });

      expect(result).toMatchObject({
        outcome: "rejected",
        what: "Bench Mob's blurb",
        before: teamSection(before.draft, BENCH_MOB),
        after: "Bench Mob keep rolling at [7-1]{ev=record}.",
      });
      expect(await draftAndProse(ws.path)).toEqual(before);
    },
  );

  test("a {declined} reply writes nothing and gives the reason", async () => {
    const ws = await draftedWeek8();
    const before = await draftAndProse(ws.path);
    const file = await replyFile(
      ws.dir,
      "## {declined}\nThe evidence has no yards per catch.",
    );

    const result = await assistantRevision(ws.dir, file, {
      target: "Bench Mob",
      yes: true,
    });

    expect(result).toEqual({
      outcome: "declined",
      section: BENCH_MOB,
      reason: "The evidence has no yards per catch.",
    });
    expect(await draftAndProse(ws.path)).toEqual(before);
  });

  test("a reply failing the gate is discarded with its complaints, at once", async () => {
    const ws = await draftedWeek8();
    const before = await draftAndProse(ws.path);
    const file = await replyFile(
      ws.dir,
      `## {team=${HUSTLE}}\nThe Hustle sit at [2-6]{ev=record}.`,
    );

    const result = await assistantRevision(ws.dir, file, {
      target: "Hail Mary Hustle",
      yes: true,
    });

    expect(result).toEqual({
      outcome: "discarded",
      section: HUSTLE,
      complaints: ['"2-6" (cites record): wrong, record is 1-7'],
    });
    expect(await draftAndProse(ws.path)).toEqual(before);
  });

  test("a place claim is checked against the order the draft stands in", async () => {
    const ws = await draftedWeek8();
    const claim = "[Takes over #1]{ev=place} and means it.";
    const first = await replyFile(ws.dir, `## {team=${BENCH_MOB}}\n${claim}`);
    const firstResult = await assistantRevision(ws.dir, first, {
      target: "Bench Mob",
    });
    const second = await replyFile(ws.dir, `## {team=sleeper:11}\n${claim}`);
    const secondResult = await assistantRevision(ws.dir, second, {
      target: "Bye Bye Bea",
    });

    expect(firstResult.outcome).toBe("rejected");
    expect(secondResult).toEqual({
      outcome: "discarded",
      section: "sleeper:11",
      complaints: ['"Takes over #1" (cites place): wrong, place is 2'],
    });
  });

  test("a draft saved while the pundit was deciding is left as it is", async () => {
    const ws = await draftedWeek8();
    const edited = `${await readFile(ws.path, "utf8")}\n`;
    const file = await replyFile(
      ws.dir,
      `## {team=${BENCH_MOB}}\nBench Mob keep rolling at [7-1]{ev=record}.`,
    );

    const call = assistantRevision(ws.dir, file, {
      target: "Bench Mob",
      confirm: async () => {
        await writeFile(ws.path, edited);
        return true;
      },
    });

    await expect(call).rejects.toThrow(
      "week-08.md changed while the revision waited, so it was left as it is. Run revise --from again to write it into the draft as it is now.",
    );
    expect(await draftAndProse(ws.path)).toEqual({
      draft: edited,
      prose: null,
    });
  });

  test("a reply file that isn't there is refused before anything is written", async () => {
    const ws = await draftedWeek8();
    const before = await draftAndProse(ws.path);
    const file = join(ws.dir, "missing.md");

    await expect(
      assistantRevision(ws.dir, file, { target: "Bench Mob", yes: true }),
    ).rejects.toThrow(
      `Can't read ${file}, so nothing was revised: it isn't there`,
    );
    expect(await draftAndProse(ws.path)).toEqual(before);
  });
});

describe("revise --prompt and --from refuse as revise does", () => {
  const ways = [
    [
      "--prompt",
      (dir: string, target: string) =>
        assistantRevisionPrompt(dir, { target, instruction: "x" }),
    ],
    [
      "--from",
      async (dir: string, target: string) =>
        assistantRevision(dir, await replyFile(dir, "## {declined}\nNo."), {
          target,
          yes: true,
        }),
    ],
  ] as const;

  test.each(ways)("%s, with a {local} lore entry", async (_, run) => {
    const ws = await draftedWeek8();
    await writeLore(ws.dir, "## League\n- A secret {local}\n");
    const before = await draftAndProse(ws.path);

    await expect(run(ws.dir, "Bench Mob")).rejects.toThrow(
      "lore.md line 5: local-only isn't supported yet; remove the entry or the marker",
    );
    expect(await draftAndProse(ws.path)).toEqual(before);
  });

  test.each(ways)("%s, on a week-0 draft", async (_, run) => {
    const ws = await fearTheTurtle(1);
    const { path } = await draft(ws.dir, preseason(ws.deps));

    await expect(run(ws.dir, "Bench Mob")).rejects.toThrow(
      new RevisionRefusal(
        "A preseason draft takes no LLM text, so revise can't be used until week 1 is scored.",
      ),
    );
    expect((await draftAndProse(path)).prose).toBeNull();
  });

  test.each(ways)("%s, with a target matching two teams", async (_, run) => {
    const ws = await draftedWeek8();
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

    await expect(run(ws.dir, "the duo")).rejects.toThrow(
      new RevisionRefusal(
        '"the duo" matches 2 teams in week-08.md: Gus Bus and Wendy\'s Wire. Name one by its team name or place.',
      ),
    );
  });

  test.each(ways)(
    "%s, for the intro when the draft's recorded persona turns it off",
    async (_, run) => {
      const ws = await onStandings(8);
      await writePersona(
        ws.dir,
        "---\nformat: 1\npreset: broadcast\nintro: off\n---\n",
      );
      await draft(ws.dir, ws.deps);
      await writePersona(
        ws.dir,
        "---\nformat: 1\npreset: broadcast\nintro: on\n---\n",
      );

      await expect(run(ws.dir, "intro")).rejects.toThrow(
        new RevisionRefusal(
          "week-08.md was drafted with a persona that turns the week intro off, so it has no intro to revise.",
        ),
      );
    },
  );

  test.each(ways)("%s, with a target no team matches", async (_, run) => {
    const ws = await draftedWeek8();

    await expect(run(ws.dir, "13")).rejects.toThrow(
      new RevisionRefusal(
        'No team in week-08.md matches "13": use a team\'s name, a nickname or its place, 1 to 12.',
      ),
    );
  });

  test.each(ways)(
    "%s, for the intro when the draft has none",
    async (_, run) => {
      const ws = await draftedWeek8();
      const text = await readFile(ws.path, "utf8");
      await writeFile(ws.path, text.replace(/## Intro \{intro\}\n[^#]*/, ""));

      await expect(run(ws.dir, "intro")).rejects.toThrow(
        new RevisionRefusal(
          'week-08.md has no intro section, so there\'s nothing to revise: add a "## Intro {intro}" heading with a line under it, above the first team or group, then run revise intro again.',
        ),
      );
    },
  );
});
