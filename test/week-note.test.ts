import { chmod, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import {
  assistantPrompt,
  check,
  type Deps,
  draft,
  handIn,
  type LlmRequest,
  revise,
} from "../src/index.ts";
import { scriptedLlm } from "./support/llm.ts";
import {
  atWeek,
  fearTheTurtle,
  plainReply,
  published,
  writeLore,
  writeWeekNote,
} from "./support/workspace.ts";

const KEY = "sk-ant-api03-test-key";
const HUSTLE = "sleeper:9";
const NOTE = "- Gus bet his kayak on the Hustle this week\n";
const PHONE_NOTE = "- Call Gus on 555-123-4567\n";
/** The note as the prompt's lore block holds it. */
const NOTE_BLOCK =
  "### week (a note for this week only)\n- Gus bet his kayak on the Hustle this week";
const CITED = "[the kayak bet]{lore=week}";
const MISSING = 'cites the lore section "week", which doesn\'t exist';
const PERSONAL =
  "week-08.notes.md may hold personal data: line 4 (phone number). Lore is sent to the LLM provider and copied into each LLM transcript, so remove what shouldn't go there; `lazy-pundit transcripts delete` removes the copies.";

/**
 * Fear The Turtle drafted at week 8 without a key, then given `note` as week
 * 8's note when there is one; `note` is the note's path.
 */
async function drafted(note?: string) {
  const ws = await fearTheTurtle(8);
  const { path } = await draft(ws.dir, ws.deps);
  return {
    ...ws,
    path,
    note: note === undefined ? "" : await writeWeekNote(ws.dir, 8, note),
  };
}

/** Fear The Turtle at week 8, not yet drafted, with `note` as week 8's note. */
async function noted(note = NOTE) {
  const ws = await fearTheTurtle(8);
  return { ...ws, note: await writeWeekNote(ws.dir, 8, note) };
}

/** `deps` with a key and an LLM scripted with `replies`. */
function keyed(deps: Deps, ...replies: string[]) {
  const llm = scriptedLlm(...replies);
  return {
    deps: { ...deps, llm, env: { ...deps.env, anthropicApiKey: KEY } },
    llm,
  };
}

/** A passing week-8 reply whose Hustle blurb cites the week note. */
async function citingReply(): Promise<string> {
  const hustle = `## {team=${HUSTLE}}\n`;
  const reply = await plainReply();
  expect(reply).toContain(`${hustle}Steady as ever this week.`);
  return reply.replace(
    `${hustle}Steady as ever this week.`,
    `${hustle}Steady as ever, ${CITED}.`,
  );
}

/** A reply file handing in the Hustle's blurb citing the week note. */
async function citingHandIn(dir: string): Promise<string> {
  const file = join(dir, "reply.md");
  await writeFile(file, `## {team=${HUSTLE}}\nSteady as ever, ${CITED}.\n`);
  return file;
}

describe("a week note in the draft context", () => {
  test("is in prompt's output for its week, when written after the draft", async () => {
    const { dir } = await drafted(NOTE);

    const { prompt } = await assistantPrompt(dir);

    expect(prompt).toContain(NOTE_BLOCK);
  });

  test("is in the provider's draft prompt for its week", async () => {
    const ws = await noted();
    const { deps, llm } = keyed(ws.deps, await plainReply());

    await draft(ws.dir, deps);

    expect((llm.requests[0] as LlmRequest).prompt).toContain(NOTE_BLOCK);
  });

  test("is in a revision's prompt when written after the draft", async () => {
    const ws = await drafted(NOTE);
    const { deps, llm } = keyed(ws.deps, "nothing");

    await revise(ws.dir, deps, {
      target: "Hail Mary Hustle",
      instruction: "make it shorter",
      yes: true,
    });

    expect((llm.requests[0] as LlmRequest).prompt).toContain(NOTE_BLOCK);
  });

  test("is not in the next week's draft prompt", async () => {
    const ws = await drafted(NOTE);
    await published(ws.dir, ws.deps);
    const { deps, llm } = keyed(atWeek(ws.deps, 9), "nothing");

    await draft(ws.dir, deps);

    const { prompt } = llm.requests[0] as LlmRequest;
    expect(prompt).toMatch(
      /^League: Fear The Turtle, 2025 season, after week 9\./,
    );
    expect(prompt).not.toContain("kayak");
    expect(prompt).not.toContain("### week");
  });

  test("with nothing but a comment and blank lines, adds no week section", async () => {
    const { dir } = await drafted("<!-- nothing yet -->\n\n");

    const { prompt } = await assistantPrompt(dir);

    expect(prompt).not.toContain("### week");
  });
});

describe("a {lore=week} citation", () => {
  test("handed in passes the gate when the week has a note", async () => {
    const { dir, path } = await drafted(NOTE);

    const result = await handIn(dir, await citingHandIn(dir));

    expect(result.sections).toEqual([HUSTLE]);
    expect(result.retry).toBeUndefined();
    expect(await readFile(path, "utf8")).toContain(`Steady as ever, ${CITED}.`);
  });

  test("handed in is flagged when the week has no note", async () => {
    const { dir, path } = await drafted();

    const result = await handIn(dir, await citingHandIn(dir));

    expect(result.sections).toEqual([]);
    expect(result.retry?.prompt).toContain(MISSING);
    expect(await readFile(path, "utf8")).not.toContain(CITED);
  });

  test("in the draft is flagged by check when the note has nothing but a comment", async () => {
    const { dir, path } = await drafted("<!-- nothing yet -->\n");
    const heading = `## Hail Mary Hustle {team=${HUSTLE}}\n`;
    const text = await readFile(path, "utf8");
    expect(text).toContain(heading);
    await writeFile(path, text.replace(heading, `${heading}${CITED} `));

    const { problems } = await check(dir);

    expect(problems.map((p) => p.reason)).toContain(MISSING);
  });

  test("handed in fails the gate once the note is removed, though the draft was made with one", async () => {
    const ws = await noted();
    await draft(ws.dir, ws.deps);
    await writeFile(ws.note, "---\nformat: 1\n---\n");

    const result = await handIn(ws.dir, await citingHandIn(ws.dir));

    expect(result.retry?.prompt).toContain(MISSING);
  });

  test("from the provider passes the gate when the week has a note", async () => {
    const ws = await noted();
    const { deps, llm } = keyed(ws.deps, await citingReply());

    const { path, problems } = await draft(ws.dir, deps);

    expect(llm.requests).toHaveLength(1);
    expect(await readFile(path, "utf8")).toContain(`Steady as ever, ${CITED}.`);
    expect(problems.filter((p) => p.severity === "hard")).toEqual([]);
  });

  test("from the provider is flagged when the week has no note", async () => {
    const ws = await fearTheTurtle(8);
    const reply = await citingReply();
    const { deps, llm } = keyed(ws.deps, reply, reply, reply);

    await draft(ws.dir, deps);

    expect((llm.requests[1] as LlmRequest).prompt).toContain(MISSING);
  });
});

describe("loading a week note", () => {
  test("a lore.md section named week is an error naming the reserved name", async () => {
    const { dir, deps } = await fearTheTurtle(8);
    await writeLore(dir, "## Week\n- The bye-week curse\n");

    await expect(draft(dir, deps)).rejects.toThrow(
      "lore.md line 4: a section can't be named week, since a week note's {lore=week} cites that name; rename this heading",
    );
  });

  test("shows lore's personal-data warning, naming the note's line, in check and prompt", async () => {
    const { dir } = await drafted(PHONE_NOTE);
    const warned: string[] = [];

    const { warnings } = await check(dir);
    await assistantPrompt(dir, { onWarnings: (w) => warned.push(...w) });

    expect(warnings).toContain(PERSONAL);
    expect(warned).toContain(PERSONAL);
  });

  test("shows lore's personal-data warning in draft", async () => {
    const { dir, deps } = await noted(PHONE_NOTE);
    const warned: string[] = [];

    await draft(dir, deps, { onWarnings: (w) => warned.push(...w) });

    expect(warned).toContain(PERSONAL);
  });

  test("a tag this version doesn't know is an error naming its line", async () => {
    const { dir } = await drafted("- Gus bet {ev=w8.result}\n");

    await expect(check(dir)).rejects.toThrow(
      "week-08.notes.md has tags this version doesn't know, so remove each one: line 4: {ev=w8.result}",
    );
  });

  test("a section's tag heading, which lore.md takes, is an unknown tag", async () => {
    const { dir } = await drafted("## {manager=gus}\n- Bet his kayak\n");

    await expect(check(dir)).rejects.toThrow(
      "week-08.notes.md has tags this version doesn't know, so remove each one: line 4: {manager=gus}",
    );
  });

  test("a {local} stops prompt, naming the note's line, and not check", async () => {
    const { dir } = await drafted("- A secret {local}\n");

    await expect(check(dir)).resolves.toBeDefined();
    await expect(assistantPrompt(dir)).rejects.toThrow(
      "week-08.notes.md line 4: local-only isn't supported yet; remove the entry or the marker",
    );
  });

  test("a {local} stops draft, naming the note's line", async () => {
    const { dir, deps } = await noted("- A secret {local}\n");

    await expect(draft(dir, deps)).rejects.toThrow(
      "week-08.notes.md line 4: local-only isn't supported yet; remove the entry or the marker",
    );
  });

  test("a note without front matter is refused, naming it", async () => {
    const { dir, note } = await drafted(NOTE);
    await writeFile(note, NOTE);

    await expect(assistantPrompt(dir)).rejects.toThrow(
      "week-08.notes.md has no front matter",
    );
  });

  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "a note that can't be opened is refused",
    async () => {
      const { dir, note } = await drafted(NOTE);
      await chmod(note, 0o000);

      await expect(assistantPrompt(dir)).rejects.toThrow(/EACCES/);
    },
  );
});
