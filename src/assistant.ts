import { readFile } from "node:fs/promises";
import { type CheckedDraft, checkDraft, type Problem } from "./check.ts";
import type { DraftContext } from "./draft-context.ts";
import { gate, type SectionKey } from "./llm-gate.ts";
import { refuseLocal, validatorNames } from "./lore.ts";
import { personaFromRecord } from "./persona.ts";
import {
  complaints,
  FIRST_DRAFT_SYSTEM,
  firstDraftPrompt,
  SECTION,
} from "./prompt.ts";
import type { TeamEntry } from "./ranking-file.ts";
import {
  type CheckedContext,
  checkedContext,
  introTarget,
  llmProseFile,
  type Target,
  teamTarget,
  withSection,
} from "./revise.ts";
import { writeWorkspaceFile } from "./workspace-files.ts";

/** What an assistant can't be given or hand in, refused before anything is printed or written. */
export class AssistantRefusal extends Error {
  override name = "AssistantRefusal";
}

export interface AssistantOptions {
  /** Told each warning as it arises. */
  onWarnings?: (warnings: string[]) => void;
}

/** The first-draft instructions and prompt, as the LLM provider would be sent them. */
export interface AssistantPrompt {
  system: string;
  prompt: string;
}

/**
 * The first-draft instructions and prompt for the latest draft, the same the
 * LLM provider would be sent for it, with lore as it is now, for an assistant
 * to write a hand-in from.
 */
export async function assistantPrompt(
  workspaceDir: string,
  opts: AssistantOptions = {},
): Promise<AssistantPrompt> {
  const { ctx } = await assistantContext(workspaceDir, opts);
  return { system: FIRST_DRAFT_SYSTEM, prompt: firstDraftPrompt(ctx) };
}

export interface HandInResult {
  /** The draft written. */
  path: string;
  /** The sections handed in, each written into the draft. */
  sections: SectionKey[];
  /** The draft's problems list after the hand-in, hard first. */
  problems: Problem[];
}

/**
 * Writes an assistant's reply, in the first-draft reply format, into the
 * latest draft: each section through the LLM gate against lore as it is
 * now, then into the draft with its tags, and into the LLM prose file as the
 * assistant's. A section the reply doesn't name stays as it was. No LLM
 * provider is called, so nothing is spent and no LLM transcript is written.
 */
export async function handIn(
  workspaceDir: string,
  file: string,
  opts: AssistantOptions = {},
): Promise<HandInResult> {
  const { checked, ctx, names } = await assistantContext(workspaceDir, opts);
  const text = await readFile(file, "utf8").catch(
    (err: NodeJS.ErrnoException) => {
      throw new AssistantRefusal(
        `Can't read ${file}, so nothing was handed in: ${err.code === "ENOENT" ? "it isn't there" : err.message}`,
      );
    },
  );
  const read = readHandIn(text, checked, ctx);
  if ("faults" in read) {
    throw new AssistantRefusal(
      `${file} can't be handed in, so nothing was written:\n${read.faults.join("\n")}`,
    );
  }
  const failed = read.sections.flatMap((s) => {
    const faults = gate(ctx, names, s.key, s.text);
    return faults ? [`${s.target.what}: ${complaints(faults).join(" ")}`] : [];
  });
  // Until a hand-in can write the sections that pass beside the rest.
  if (failed.length > 0) {
    throw new AssistantRefusal(
      `${failed.length} section${failed.length === 1 ? "" : "s"} failed the LLM gate, so nothing was written:\n${failed.join("\n")}`,
    );
  }
  const prose = await llmProseFile(checked);
  // From the end of the file back, so each target's place still holds.
  const targets = [...read.sections].sort(
    (a, b) => b.target.start - a.target.start,
  );
  let drafted = checked.text;
  for (const s of targets) drafted = withSection(drafted, s.target, s.text);
  const unwritten = (path: string) => (err: Error) => {
    throw new AssistantRefusal(
      `Couldn't write ${path}, so nothing was handed in: ${err.message}`,
    );
  };
  // The LLM prose file first, put back if the draft can't be written, so
  // neither holds a hand-in the other doesn't.
  await prose
    .write(
      read.sections.map((s) => [s.key, s.text]),
      "assistant",
    )
    .catch(unwritten(prose.path));
  await writeWorkspaceFile(checked.path, drafted).catch(async (err) => {
    await prose.restore();
    unwritten(checked.path)(err);
  });
  const { problems } = await checkDraft(workspaceDir);
  return {
    path: checked.path,
    sections: read.sections.map((s) => s.key),
    problems,
  };
}

/** A section of a hand-in, with where the draft has it. */
interface HandedSection {
  key: SectionKey;
  text: string;
  target: Target;
}

/**
 * Reads a hand-in strictly, since the assistant can be asked again: every
 * line belongs to a `## {intro}` or `## {team=<team id>}` section, each
 * naming a section the draft has, once, with text under it. Each fault is a
 * line naming the reply's line.
 */
function readHandIn(
  text: string,
  checked: CheckedDraft,
  ctx: DraftContext,
): { sections: HandedSection[] } | { faults: string[] } {
  const file = `${checked.stem}.md`;
  const teams = new Map(
    checked.ranking.entries
      .filter((e): e is TeamEntry => e.kind === "team")
      .map((e) => [e.team, e]),
  );
  const faults: { line: number; text: string }[] = [];
  const fault = (line: number, text: string) => faults.push({ line, text });
  const read: { key: SectionKey; line: number; lines: string[] }[] = [];
  const firstAt = new Map<SectionKey, number>();
  let strayText = false;
  text.split("\n").forEach((raw, i) => {
    const line = i + 1;
    const heading = SECTION.exec(raw.trim());
    if (!heading) {
      if (raw.trim().startsWith("##")) {
        // Its text is the bad heading's, so it isn't text before a heading too.
        strayText = true;
        fault(
          line,
          `"${raw.trim()}" isn't a section heading; write ## {intro} or ## {team=<team id>}`,
        );
      } else if (read.length === 0 && raw.trim()) {
        if (!strayText) fault(line, "text before the first section heading");
        strayText = true;
      } else read.at(-1)?.lines.push(raw);
      return;
    }
    const key = (heading[2] ?? "intro") as SectionKey;
    const first = firstAt.get(key);
    if (first !== undefined) {
      fault(line, `{${tagOf(key)}} comes twice, first at line ${first}`);
    } else firstAt.set(key, line);
    if (key === "intro" && !ctx.persona.intro) {
      fault(
        line,
        `${file} was drafted with a persona that turns the week intro off, so it takes no {intro}`,
      );
    } else if (key === "intro" && !introTarget(checked)) {
      fault(
        line,
        `${file} has no intro section; add a "## Intro {intro}" heading with a line under it, above the first team or group, then hand in again`,
      );
    } else if (key !== "intro" && !teams.has(key)) {
      fault(line, `no team ${key} in ${file}`);
    }
    read.push({ key, line, lines: [] });
  });
  const sections: HandedSection[] = [];
  for (const s of read) {
    const body = s.lines.join("\n").trim();
    if (!body) {
      fault(s.line, `{${tagOf(s.key)}} has no text`);
      continue;
    }
    if (firstAt.get(s.key) !== s.line) continue;
    const entry = s.key === "intro" ? undefined : teams.get(s.key);
    const target = entry ? teamTarget(checked, entry) : introTarget(checked);
    if (target) sections.push({ key: s.key, text: body, target });
  }
  if (read.length === 0 && faults.length === 0) {
    return {
      faults: [
        "it holds no section; write each as ## {intro} or ## {team=<team id>} with its text under it",
      ],
    };
  }
  return faults.length > 0
    ? {
        faults: faults
          .sort((a, b) => a.line - b.line)
          .map((f) => `line ${f.line}: ${f.text}`),
      }
    : { sections };
}

function tagOf(key: SectionKey): string {
  return key === "intro" ? "intro" : `team=${key}`;
}

/**
 * The latest draft, checked without auto-tags, and its context with lore as
 * it is now and the draft's recorded persona. A `{local}` lore entry and a
 * preseason draft are refused before anything else.
 */
async function assistantContext(
  workspaceDir: string,
  opts: AssistantOptions,
): Promise<CheckedContext & { checked: CheckedDraft }> {
  const warn = (more: string[]) => {
    if (more.length > 0) opts.onWarnings?.(more);
  };
  const checked = await checkDraft(workspaceDir, { autoTag: false });
  refuseLocal(checked.lore);
  warn(checked.warnings);
  if (checked.week === 0) {
    throw new AssistantRefusal(
      "A preseason draft takes no LLM text, so an assistant can't write it until week 1 is scored.",
    );
  }
  // The clashes are in checked.warnings already.
  const names = validatorNames(
    checked.lore,
    checked.league,
    checked.handles,
    checked.stakes,
    () => {},
  );
  const persona = personaFromRecord(checked.ranking.meta.persona);
  const context = await checkedContext(checked, names, persona);
  warn(context.warnings);
  return { ...context, checked };
}
