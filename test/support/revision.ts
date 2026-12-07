import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type Deps, draft } from "../../src/index.ts";
import { type Scripted, scriptedLlm } from "./llm.ts";
import { onStandings } from "./workspace.ts";

/** The Anthropic key a revision by the LLM provider is given. */
export const KEY = "sk-ant-api03-test-key";

/**
 * Fear The Turtle week 8 drafted with no key (stat lines), on the standings
 * method so Bench Mob is 1st and Bye Bye Bea 2nd.
 */
export async function draftedWeek8() {
  const ws = await onStandings(8);
  const { path } = await draft(ws.dir, ws.deps);
  return { ...ws, path };
}

/** Gives `deps` a key and an LLM answering from `replies`, for a revision. */
export async function withKey(deps: Deps, ...replies: Scripted[]) {
  const llm = scriptedLlm(...replies);
  deps.llm = llm;
  deps.env.anthropicApiKey = KEY;
  return { llm };
}

/** Writes an assistant's reply beside the workspace and gives its path. */
export async function replyFile(dir: string, text: string): Promise<string> {
  const file = join(dir, "reply.md");
  await writeFile(file, text);
  return file;
}
