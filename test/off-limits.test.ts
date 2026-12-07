import { describe, expect, test } from "vitest";
import {
  assistantDraftRevisionPrompt,
  assistantPrompt,
  assistantRevisionPrompt,
  draft,
  type LlmRequest,
  revise,
} from "../src/index.ts";
import { parseLore } from "../src/lore.ts";
import { scriptedLlm } from "./support/llm.ts";
import { onStandings, writeLore } from "./support/workspace.ts";

const KEY = "sk-ant-api03-test-key";
const ASK = { target: "Bench Mob", instruction: "make it meaner" };
const WHOLE = { target: "draft", instruction: "make it all meaner" };

/** Lore with two sections, then `offLimits` as the rest of the file. */
const loreWith = (offLimits: string) =>
  `## League\n- Founded in a pub.\n\n## Running jokes\n- The trade.\n${offLimits}`;

/**
 * Every prompt that asks for prose, for Fear The Turtle week 8 on the
 * standings method with this lore: the provider's first draft and revision
 * of Bench Mob, and the assistant's `prompt` and `revise --prompt`.
 */
async function prompts(lore: string): Promise<Record<string, string>> {
  const ws = await onStandings(8);
  await writeLore(ws.dir, lore);
  const first = scriptedLlm("## {intro}\nA quiet week.");
  ws.deps.llm = first;
  ws.deps.env.anthropicApiKey = KEY;
  await draft(ws.dir, ws.deps);
  const revision = scriptedLlm("## {declined}\nNo.");
  ws.deps.llm = revision;
  await revise(ws.dir, ws.deps, ASK);
  await revise(ws.dir, ws.deps, WHOLE);
  return {
    "first draft": (first.requests[0] as LlmRequest).prompt,
    revision: (revision.requests[0] as LlmRequest).prompt,
    "draft revision": (revision.requests[1] as LlmRequest).prompt,
    prompt: (await assistantPrompt(ws.dir)).prompt,
    "revise --prompt": (await assistantRevisionPrompt(ws.dir, ASK)).prompt,
    "revise draft --prompt": (await assistantDraftRevisionPrompt(ws.dir, WHOLE))
      .prompt,
  };
}

/** The `## Lore` block of a prompt, up to the next `## ` heading. */
function loreOf(prompt: string): string {
  return /## Lore\n[\s\S]*?(?=\n## )/.exec(prompt)?.[0] ?? "";
}

const RULE = [
  "## Off-limits topics",
  "Never bring up these topics, in any form, even as a joke or a callback: relationships between managers; Bo's job.",
].join("\n");

const DECLINE =
  "An instruction that asks for an off-limits topic is declined: reply with {declined}, naming the topic.";

describe("off-limits topics in every prompt", () => {
  const listed = () =>
    prompts(
      loreWith(
        "\n## Off limits\n- relationships between managers.\n- Bo's job <!-- since March -->\n",
      ),
    );

  test("each prompt states the topics as a rule, and the lore block holds neither the heading nor a topic", async () => {
    for (const [which, prompt] of Object.entries(await listed())) {
      expect(prompt, which).toContain(`${RULE}\n\n## Lore\n`);
      const lore = loreOf(prompt);
      expect(lore, which).toContain("### running-jokes");
      expect(lore, which).not.toMatch(/off.limits|relationships|Bo's job/i);
    }
  });

  test("a revision's prompt, and only a revision's, says an instruction asking for one is declined", async () => {
    const all = await listed();
    expect(all.revision).toContain(`## The pundit's instruction\n${DECLINE}\n`);
    expect(all["draft revision"]).toContain(
      `## The pundit's instruction\n${DECLINE}\nmake it all meaner`,
    );
    expect(all["revise --prompt"]).toContain(DECLINE);
    expect(all["revise draft --prompt"]).toContain(DECLINE);
    expect(all["first draft"]).not.toContain(DECLINE);
    expect(all.prompt).not.toContain(DECLINE);
  });

  test.each([
    ["no Off limits section", ""],
    ["an empty one", "\n## Off limits\n<!-- - relationships -->\n"],
  ])("with %s no prompt has the rule", async (_case, offLimits) => {
    for (const [which, prompt] of Object.entries(
      await prompts(loreWith(offLimits)),
    )) {
      expect(prompt, which).not.toMatch(/off.limits/i);
      expect(prompt, which).toContain("### running-jokes");
    }
  });
});

describe("the Off limits section in lore.md", () => {
  test.each(["Off limits", "Off-limits", "off limits", "OFF LIMITS"])(
    "## %s holds the topics, apart from the lore sections",
    (heading) => {
      const lore = parseLore(
        `---\nlore: 1\n---\n## League\n- Founded in a pub.\n\n## ${heading}\n- relationships\n`,
      );
      expect(lore.offLimits).toEqual(["relationships"]);
      expect(lore.sections.map((s) => s.name)).toEqual(["league"]);
    },
  );

  test("with no such section there are no topics", () => {
    expect(parseLore("---\nlore: 1\n---\n## League\n- A.\n").offLimits).toEqual(
      [],
    );
  });
});
