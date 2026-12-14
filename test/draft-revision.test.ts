import { readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import {
  assistantDraftRevision,
  assistantDraftRevisionPrompt,
  type DraftRevision,
  LlmError,
  type LlmRequest,
  RevisionRefusal,
  revise,
} from "../src/index.ts";
import { parseLlmProseFile } from "../src/llm-prose-file.ts";
import { draftedWeek8, draftedWithKey, replyFile } from "./support/revision.ts";
import {
  committed,
  draftAndProse,
  introOf,
  plainReply,
  teamSection,
  writeLore,
} from "./support/workspace.ts";

const BENCH_MOB = "sleeper:3";
const HUSTLE = "sleeper:9";
const INSTRUCTION = "make every blurb livelier";
const PLAIN_BLURB = "Steady as ever this week.";
const PLAIN_INTRO = "What a week for everyone here.";
/** Hail Mary Hustle are 1-7, so this fails the LLM gate. */
const WRONG_HUSTLE = `## {team=${HUSTLE}}\nThe Hustle sit at [2-6]{ev=record}.`;
const RIGHT_HUSTLE = "The Hustle sit at [1-7]{ev=record}.";
const WRONG_RECORD = '"2-6" (cites record): wrong, record is 1-7';
const ASK = { target: "draft", instruction: INSTRUCTION };

/** `plainReply`, with Hail Mary Hustle's section failing the gate. */
async function failingHustle(): Promise<string> {
  return `${await plainReply({ leaveOut: HUSTLE })}\n\n${WRONG_HUSTLE}`;
}

/** Rewrites Bench Mob's blurb in the draft at `path` as the pundit's own. */
async function editBenchMob(path: string): Promise<string> {
  const { draft } = await draftAndProse(path);
  await writeFile(
    path,
    draft.replace(teamSection(draft, BENCH_MOB), "My own words."),
  );
  return (await draftAndProse(path)).draft;
}

/** The sections a revision prompt lists under `## Sections to revise`, by key. */
function askedIn(prompt: string): string[] {
  const from = prompt.indexOf("## Sections to revise\n");
  const block = prompt.slice(from, prompt.indexOf("\n## ", from + 1));
  return [...block.matchAll(/section \{(?:team=)?([^}]+)\}/g)].map(
    (m) => m[1] ?? "",
  );
}

/** Each team's ID in week 8. */
async function teamIds(): Promise<string[]> {
  return (await committed(8)).teams.map((t) => t.id);
}

/** Whether every section of the draft text is the plain reply's, but `except`. */
async function allPlain(text: string, except: string[] = []) {
  expect(introOf(text)).toBe(PLAIN_INTRO);
  for (const id of await teamIds()) {
    if (!except.includes(id))
      expect(teamSection(text, id), id).toBe(PLAIN_BLURB);
  }
}

describe("revise draft by the LLM provider", () => {
  test("one request revises the intro and every blurb, and --yes writes them all as the provider's", async () => {
    // Before revise draft, `draft` was read as a team's name and refused:
    // `No team in week-08.md matches "draft": use a team's name, a nickname
    // or its place, 1 to 12.`
    const { dir, deps, path, llm } = await draftedWithKey(await plainReply());

    const result = await revise(dir, deps, { ...ASK, yes: true });

    expect(result).toMatchObject({
      scope: "draft",
      outcome: "accepted",
      failed: [],
      edited: [],
    });
    expect(llm.requests).toHaveLength(1);
    const { prompt } = llm.requests[0] as LlmRequest;
    expect(prompt).toContain(`## The pundit's instruction\n${INSTRUCTION}`);
    expect(prompt).toContain("### Week intro, section {intro}");
    for (const id of await teamIds()) {
      expect(prompt).toContain(`section {team=${id}}\nIt reads:`);
    }
    const after = await draftAndProse(path);
    await allPlain(after.draft);
    const prose = parseLlmProseFile("week-08.llm.md", after.prose ?? "");
    expect(prose.prose.intro).toBe(PLAIN_INTRO);
    expect(Object.keys(prose.prose.blurbs)).toHaveLength(12);
    expect(prose.assistant).toEqual([]);
    expect(
      await readdir(join(dir, "transcripts"), { recursive: true }),
    ).toContainEqual(expect.stringMatching(/week-08-.*-revise-draft-1\.md$/));
  });

  test("`draft` in any case means the whole draft, even with a team nicknamed Draft", async () => {
    const { dir, deps, llm } = await draftedWithKey(await plainReply());
    await writeLore(dir, `## {team=${HUSTLE}}\nnicknames: Draft\n`);

    const result = await revise(dir, deps, {
      ...ASK,
      target: " DRAFT ",
      yes: true,
    });

    expect(result).toMatchObject({ scope: "draft", outcome: "accepted" });
    expect(askedIn((llm.requests[0] as LlmRequest).prompt)).toHaveLength(13);
  });

  test("a section failing the gate is retried alone, and its retry is written with the rest", async () => {
    const { dir, deps, path, llm } = await draftedWithKey(
      await failingHustle(),
      `## {team=${HUSTLE}}\n${RIGHT_HUSTLE}`,
    );

    const result = await revise(dir, deps, { ...ASK, yes: true });

    expect(result).toMatchObject({ outcome: "accepted", failed: [] });
    expect(llm.requests).toHaveLength(2);
    const retry = (llm.requests[1] as LlmRequest).prompt;
    expect(askedIn(retry)).toEqual([HUSTLE]);
    const again = retry.slice(retry.indexOf("## Sections to revise again"));
    expect(again).toContain(
      `### Hail Mary Hustle (team id ${HUSTLE}), section {team=${HUSTLE}}\nYou wrote:\nThe Hustle sit at [2-6]{ev=record}.\nThe check found:\n- ${WRONG_RECORD}`,
    );
    expect(again).not.toContain(`{team=${BENCH_MOB}}`);
    const { draft } = await draftAndProse(path);
    await allPlain(draft, [HUSTLE]);
    expect(teamSection(draft, HUSTLE)).toBe(RIGHT_HUSTLE);
  });

  test("a section still failing after the retries keeps its text and is listed with its failures; the rest are written", async () => {
    const { dir, deps, path, llm } = await draftedWithKey(
      await failingHustle(),
      WRONG_HUSTLE,
    );
    const hustleBefore = teamSection((await draftAndProse(path)).draft, HUSTLE);

    const result = await revise(dir, deps, { ...ASK, yes: true });

    expect(llm.requests).toHaveLength(3);
    expect(result).toMatchObject({
      outcome: "accepted",
      failed: [
        {
          section: HUSTLE,
          what: "Hail Mary Hustle's blurb",
          complaints: [WRONG_RECORD],
        },
      ],
    });
    const { draft } = await draftAndProse(path);
    await allPlain(draft, [HUSTLE]);
    expect(teamSection(draft, HUSTLE)).toBe(hustleBefore);
  });

  test.each([
    [
      "a stop",
      new LlmError("provider", "Anthropic answered 529: Overloaded"),
      { stopped: expect.stringContaining("529") },
    ],
    ["a decline", "## {declined}\nNo.", { declined: "No." }],
  ])(
    "%s on a retry ends the retries, and the sections that passed are still written",
    async (_, retry, ended) => {
      const { dir, deps, path } = await draftedWithKey(
        await failingHustle(),
        retry,
      );

      const result = await revise(dir, deps, { ...ASK, yes: true });

      expect(result).toMatchObject({
        outcome: "accepted",
        failed: [{ section: HUSTLE, complaints: [WRONG_RECORD] }],
        ended,
      });
      await allPlain((await draftAndProse(path)).draft, [HUSTLE]);
    },
  );

  test("a declined reply writes nothing and gives the reason", async () => {
    const { dir, deps, path } = await draftedWithKey(
      "## {declined}\nThe evidence has no yards per catch.",
    );
    const before = await draftAndProse(path);

    const result = await revise(dir, deps, { ...ASK, yes: true });

    expect(result).toEqual({
      scope: "draft",
      outcome: "declined",
      reason: "The evidence has no yards per catch.",
    });
    expect(await draftAndProse(path)).toEqual(before);
  });

  test("a stop on the first call writes nothing", async () => {
    const { dir, deps, path } = await draftedWithKey(
      new LlmError("provider", "Anthropic answered 529: Overloaded"),
    );
    const before = await draftAndProse(path);

    const result = await revise(dir, deps, { ...ASK, yes: true });

    expect(result).toMatchObject({ scope: "draft", outcome: "stopped" });
    expect(await draftAndProse(path)).toEqual(before);
  });

  test("a section the pundit edited is left out of the request and named; with --force it's revised too", async () => {
    const { dir, deps, path, llm } = await draftedWithKey(await plainReply());
    await editBenchMob(path);

    const left = await revise(dir, deps, { ...ASK, yes: true });
    const leftPrompt = (llm.requests[0] as LlmRequest).prompt;
    const leftDraft = (await draftAndProse(path)).draft;
    await editBenchMob(path);
    const forced = await revise(dir, deps, { ...ASK, yes: true, force: true });

    expect(left).toMatchObject({
      outcome: "accepted",
      edited: ["Bench Mob's blurb"],
    });
    expect(leftPrompt).not.toContain(`section {team=${BENCH_MOB}}`);
    expect(teamSection(leftDraft, BENCH_MOB)).toBe("My own words.");
    expect(forced).toMatchObject({ outcome: "accepted", edited: [] });
    expect((llm.requests[1] as LlmRequest).prompt).toContain(
      `section {team=${BENCH_MOB}}`,
    );
    expect(teamSection((await draftAndProse(path)).draft, BENCH_MOB)).toBe(
      PLAIN_BLURB,
    );
  });

  test("a draft whose every section the pundit edited is refused before any call", async () => {
    const { dir, deps, path, llm } = await draftedWithKey(await plainReply());
    let text = (await draftAndProse(path)).draft;
    text = text.replace(introOf(text), "Mine.");
    for (const id of await teamIds()) {
      text = text.replace(teamSection(text, id), "Mine too.");
    }
    await writeFile(path, text);

    await expect(revise(dir, deps, { ...ASK, yes: true })).rejects.toThrow(
      new RevisionRefusal(
        "The pundit has edited every section of week-08.md since the tool wrote it, so there's nothing to revise. Run revise draft again with --force to revise them anyway.",
      ),
    );
    expect(llm.requests).toHaveLength(0);
  });

  test("answering no writes nothing; answering yes writes every passing change", async () => {
    const { dir, deps, path } = await draftedWithKey(await plainReply());
    const before = await draftAndProse(path);
    const asked: DraftRevision[] = [];

    const no = await revise(dir, deps, {
      ...ASK,
      confirm: async (q) => {
        asked.push(q as DraftRevision);
        return false;
      },
    });
    const afterNo = await draftAndProse(path);
    const yes = await revise(dir, deps, { ...ASK, confirm: async () => true });

    expect(no).toMatchObject({ outcome: "rejected" });
    expect(asked[0]?.changes).toHaveLength(13);
    expect(asked[0]?.changes[1]).toEqual({
      section: BENCH_MOB,
      what: "Bench Mob's blurb",
      before: teamSection(before.draft, BENCH_MOB),
      after: PLAIN_BLURB,
    });
    expect(afterNo).toEqual(before);
    expect(yes).toMatchObject({ outcome: "accepted" });
    await allPlain((await draftAndProse(path)).draft);
  });

  test("a draft saved while the pundit was deciding is left as it is", async () => {
    const { dir, deps, path } = await draftedWithKey(await plainReply());
    let saved = "";

    const revising = revise(dir, deps, {
      ...ASK,
      confirm: async () => {
        saved = await editBenchMob(path);
        return true;
      },
    });

    await expect(revising).rejects.toThrow(
      "week-08.md changed while the revision waited, so it was left as it is. Run revise again to revise the draft as it is now.",
    );
    expect((await draftAndProse(path)).draft).toBe(saved);
  });

  test("with no key, revise draft is refused, naming the assistant's way", async () => {
    const { dir, deps } = await draftedWeek8();

    await expect(revise(dir, deps, ASK)).rejects.toThrow(
      /Or have an assistant revise the draft: run this again with --prompt, then lazy-pundit revise draft --from <its reply file>\.$/,
    );
  });
});

describe("revise draft by an assistant", () => {
  test("--prompt prints the instructions and prompt the provider is sent, holding the instruction and every section", async () => {
    const { dir, deps, llm } = await draftedWithKey("## {declined}\nNo.");
    await revise(dir, deps, ASK);

    const printed = await assistantDraftRevisionPrompt(dir, {
      instruction: INSTRUCTION,
    });

    expect(printed).toEqual({
      system: (llm.requests[0] as LlmRequest).system,
      prompt: (llm.requests[0] as LlmRequest).prompt,
    });
  });

  test("--prompt leaves out a section the pundit edited, with a warning naming it", async () => {
    const { dir, path } = await draftedWeek8();
    await editBenchMob(path);
    const warnings: string[] = [];

    const printed = await assistantDraftRevisionPrompt(dir, {
      instruction: INSTRUCTION,
      onWarnings: (w) => warnings.push(...w),
    });

    expect(printed.prompt).not.toContain(`section {team=${BENCH_MOB}}`);
    expect(warnings).toContain(
      "Left out of the prompt, as the pundit edited it since the tool wrote it: Bench Mob's blurb. Run it again with --force to include it.",
    );
  });

  test("--from with a passing reply writes it as the assistant's, making no provider call", async () => {
    const { dir, path } = await draftedWeek8();

    const result = await assistantDraftRevision(
      dir,
      await replyFile(dir, await plainReply()),
      { yes: true },
    );

    expect(result).toMatchObject({ outcome: "accepted", failed: [] });
    expect(result.retry).toBeUndefined();
    const after = await draftAndProse(path);
    await allPlain(after.draft);
    const prose = parseLlmProseFile("x", after.prose ?? "");
    expect([...prose.assistant].sort()).toEqual(
      ["intro", ...(await teamIds())].sort(),
    );
  });

  test("--from with a failing section writes the rest and gives the retry prompt for it alone", async () => {
    const { dir, path } = await draftedWeek8();
    const hustleBefore = teamSection((await draftAndProse(path)).draft, HUSTLE);

    const result = await assistantDraftRevision(
      dir,
      await replyFile(dir, await failingHustle()),
      { yes: true },
    );

    expect(result).toMatchObject({
      outcome: "accepted",
      failed: [{ section: HUSTLE, complaints: [WRONG_RECORD] }],
    });
    expect(result.retry?.what).toEqual(["Hail Mary Hustle's blurb"]);
    // The assistant has the revision prompt already, so the retry points
    // back to it and holds only the failing sections.
    const retry = result.retry?.prompt ?? "";
    expect(
      retry.startsWith(
        'The instruction, rules, evidence and reply format are as in the revision prompt you were given; `lazy-pundit revise draft "<instruction>" --prompt` prints them again.\n\n## Sections to revise again\n',
      ),
    ).toBe(true);
    expect(retry).not.toContain("## Teams");
    expect(retry).not.toContain("## The pundit's instruction");
    const again = retry.slice(retry.indexOf("## Sections to revise again"));
    expect(again).toContain(`section {team=${HUSTLE}}\nYou wrote:`);
    expect(again).not.toContain(`{team=${BENCH_MOB}}`);
    const { draft } = await draftAndProse(path);
    await allPlain(draft, [HUSTLE]);
    expect(teamSection(draft, HUSTLE)).toBe(hustleBefore);
  });

  test("--from gives the same sections to revise again as the keyed gate's retry, which still opens with the revision's material for the failing sections", async () => {
    const keyed = await draftedWithKey(
      await failingHustle(),
      `## {team=${HUSTLE}}\n${RIGHT_HUSTLE}`,
    );
    const hustleBefore = teamSection(
      (await draftAndProse(keyed.path)).draft,
      HUSTLE,
    );
    await revise(keyed.dir, keyed.deps, { ...ASK, yes: true });
    const { dir } = await draftedWeek8();

    const result = await assistantDraftRevision(
      dir,
      await replyFile(dir, await failingHustle()),
      { yes: true },
    );

    const first = (keyed.llm.requests[0] as LlmRequest).prompt;
    const sent = (keyed.llm.requests[1] as LlmRequest).prompt;
    const handedIn = result.retry?.prompt ?? "";
    const heading = "## Sections to revise again";
    // The keyed retry's material: the first request's teams, then only the
    // failing section as it reads and the instruction.
    const teams = (p: string) =>
      p.slice(p.indexOf("## Teams\n"), p.indexOf("## Sections to revise\n"));
    expect(teams(sent)).toBe(teams(first));
    expect(sent).toContain("Open the section with its best line");
    expect(
      sent.slice(
        sent.indexOf("## Sections to revise\n"),
        sent.indexOf(heading),
      ),
    ).toBe(
      `## Sections to revise\n### Hail Mary Hustle (team id ${HUSTLE}), section {team=${HUSTLE}}\nIt reads:\n${hustleBefore}\n\n## The pundit's instruction\n${INSTRUCTION}\n\n`,
    );
    expect(handedIn.slice(handedIn.indexOf(heading))).toBe(
      sent.slice(sent.indexOf(heading)),
    );
  });

  test("--from with --keep writes a failing section's best attempt with a gate failure", async () => {
    const { dir, path } = await draftedWeek8();

    const result = await assistantDraftRevision(
      dir,
      await replyFile(dir, await failingHustle()),
      { yes: true, keep: true },
    );

    expect(result).toMatchObject({ outcome: "accepted", failed: [] });
    expect(result.retry).toBeUndefined();
    expect(teamSection((await draftAndProse(path)).draft, HUSTLE)).toBe(
      "The Hustle sit at [2-6]{ev=record}.",
    );
    expect(
      result.outcome === "accepted" &&
        result.problems.some((p) => p.gate === true && p.team === HUSTLE),
    ).toBe(true);
  });

  test("--from with a declined reply writes nothing", async () => {
    const { dir, path } = await draftedWeek8();
    const before = await draftAndProse(path);

    const result = await assistantDraftRevision(
      dir,
      await replyFile(dir, "## {declined}\nNo stat for that."),
      { yes: true },
    );

    expect(result).toEqual({
      scope: "draft",
      outcome: "declined",
      reason: "No stat for that.",
    });
    expect(await draftAndProse(path)).toEqual(before);
  });

  test("--from naming only sections the pundit edited is refused, writing nothing", async () => {
    const { dir, path } = await draftedWeek8();
    const before = await editBenchMob(path);
    const file = await replyFile(
      dir,
      `## {team=${BENCH_MOB}}\n${PLAIN_BLURB}\n`,
    );

    await expect(
      assistantDraftRevision(dir, file, { yes: true }),
    ).rejects.toThrow(
      new RevisionRefusal(
        `The pundit has edited every section ${file} names since the tool wrote it, so there's nothing to revise. Run revise draft again with --force to revise them anyway.`,
      ),
    );
    expect((await draftAndProse(path)).draft).toBe(before);
  });

  test("--from leaves out a section the pundit edited, unless --force", async () => {
    const { dir, path } = await draftedWeek8();
    await editBenchMob(path);
    const file = await replyFile(dir, await plainReply());

    const left = await assistantDraftRevision(dir, file, { yes: true });
    const leftDraft = (await draftAndProse(path)).draft;
    await editBenchMob(path);
    const forced = await assistantDraftRevision(dir, file, {
      yes: true,
      force: true,
    });

    expect(left).toMatchObject({ edited: ["Bench Mob's blurb"] });
    expect(teamSection(leftDraft, BENCH_MOB)).toBe("My own words.");
    expect(forced).toMatchObject({ edited: [] });
    expect(teamSection((await draftAndProse(path)).draft, BENCH_MOB)).toBe(
      PLAIN_BLURB,
    );
  });
});
