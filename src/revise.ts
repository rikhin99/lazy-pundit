import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import {
  type CheckedDraft,
  checkDraft,
  type Problem,
  recentLore,
} from "./check.ts";
import {
  CONFIG_FORMAT,
  configSchema,
  credentialsPath,
  loadCredentials,
  readConfig,
} from "./config.ts";
import { splitCorrectionLines } from "./corrections.ts";
import type { Deps } from "./deps.ts";
import { lastBlurbs } from "./draft.ts";
import { type DraftContext, draftContext } from "./draft-context.ts";
import { list } from "./evidence-pack.ts";
import type { TeamId } from "./league.ts";
import { LlmStopped, llmAsk } from "./llm-call.ts";
import {
  type FailedSection,
  GATE_RETRIES,
  gate,
  gateNames,
  type SectionKey,
} from "./llm-gate.ts";
import { parseLlmProseFile, renderLlmProseFile } from "./llm-prose-file.ts";
import {
  refuseLocal,
  sentLore,
  type ValidatorNames,
  validatorNames,
} from "./lore.ts";
import { type Persona, personaFromRecord } from "./persona.ts";
import type { DraftProse, TeamEntry } from "./ranking-file.ts";
import { lastCompleteSnapshot } from "./refresh.ts";
import {
  REVISION_SYSTEM,
  type RevisionRequest,
  readRevision,
  revisionComplaints,
  revisionPrompt,
  revisionRetryPrompt,
} from "./revision-prompt.ts";
import { sentStakes } from "./stakes.ts";
import { readWorkspace } from "./workspace.ts";
import { writeWorkspaceFile } from "./workspace-files.ts";

/** A revision the draft, the target or the operator's files can't take, refused before any LLM call. */
export class RevisionRefusal extends Error {
  override name = "RevisionRefusal";
}

/** The section a revision is of, as it stands and as the LLM revised it. */
export interface RevisionChange {
  section: SectionKey;
  /** The section for the pundit: "Bench Mob's blurb", with the team's current name, or "the week intro". */
  what: string;
  /**
   * The section as the draft has it, tags included: for the intro, without
   * the correction lines it opens with, which the LLM never sees.
   */
  before: string;
  after: string;
}

export interface ReviseOptions {
  /** A team's current name, a nickname, a place number in the draft's order, or `intro`. */
  target: string;
  /** What the pundit wants changed, sent to the LLM as written. */
  instruction: string;
  /** Write a revision that passes without asking. */
  yes?: boolean;
  /**
   * Asked with a revision that passes; true writes it. With neither this nor
   * `yes`, as when piped, nothing is written.
   */
  confirm?: (change: RevisionChange) => Promise<boolean>;
  /** Called with the warnings reading the draft has, before any LLM call. */
  onWarnings?: (warnings: string[]) => void;
}

/**
 * How a revision ended. Only `accepted` writes anything: the draft's one
 * section, and the LLM prose file beside it.
 */
export type RevisionResult =
  | (RevisionChange & {
      outcome: "accepted";
      path: string;
      /** The problems list of the draft as revised. */
      problems: Problem[];
    })
  | (RevisionChange & { outcome: "rejected" })
  | {
      outcome: "discarded";
      section: SectionKey;
      /** The last attempt's faults, as the LLM was told them on a retry. */
      complaints: string[];
    }
  | { outcome: "declined"; section: SectionKey; reason: string }
  | {
      outcome: "stopped";
      section: SectionKey;
      /** Why the LLM stopped, or never ran. */
      message: string;
      /** The faults of the attempt before the stop, if any. */
      complaints: string[];
    };

/** Room for one section's reply, with the model's thinking. */
const REVISION_MAX_TOKENS = 4000;

/**
 * Has the LLM revise one team's blurb, or the week intro, in the latest
 * draft, following the pundit's instruction, from the draft's own context
 * and recorded persona and through the LLM gate, with the draft's order as
 * evidence. The draft changes only when the pundit accepts.
 */
export async function revise(
  workspaceDir: string,
  deps: Deps,
  opts: ReviseOptions,
): Promise<RevisionResult> {
  const warn = warner(opts.onWarnings);
  const { checked, names, persona, target } = await revisionTarget(
    workspaceDir,
    opts.target,
    warn,
  );
  const { section } = target;
  const credentials = await loadCredentials(deps);
  warn(credentials.warnings);
  const key = credentials.anthropicApiKey?.value;
  if (!key) {
    throw new RevisionRefusal(
      `No Anthropic key, so revise can't run: set ANTHROPIC_API_KEY, or add anthropic_api_key to ${credentialsPath(deps)}. Or have an assistant revise the ${section === "intro" ? "intro: run this again with --prompt, then lazy-pundit revise intro" : "blurb: run this again with --prompt, then lazy-pundit revise <team>"} --from <its reply file>.`,
    );
  }

  const { week } = checked;
  const sent = await checkedContext(checked, names, persona);
  warn(sent.warnings);
  const { ctx } = sent;
  const llmProse = await llmProseFile(checked);
  const config =
    (await readConfig(deps)) ?? configSchema.parse({ format: CONFIG_FORMAT });
  const ask = llmAsk({
    deps,
    config,
    key,
    transcript: {
      ws: await readWorkspace(workspaceDir),
      week,
      at: deps.clock.now(),
      revision: section,
    },
    maxTokens: REVISION_MAX_TOKENS,
  });
  const req = revisionRequest(checked, target, opts.instruction);
  const gated = await gatedRevision(ctx, sent.names, req, ask);
  if ("declined" in gated) {
    return { outcome: "declined", section, reason: gated.declined };
  }
  if ("stopped" in gated) {
    return {
      outcome: "stopped",
      section,
      message: gated.stopped,
      complaints: gated.failed ? revisionComplaints(gated.failed) : [],
    };
  }
  if ("failed" in gated) {
    return {
      outcome: "discarded",
      section,
      complaints: revisionComplaints(gated.failed),
    };
  }

  return await confirmAndWrite(workspaceDir, opts, {
    checked,
    target,
    text: gated.text,
    prose: llmProse,
    by: "provider",
  });
}

/** Calls `onWarnings` with each batch of warnings that has any. */
export function warner(
  onWarnings: ((warnings: string[]) => void) | undefined,
): (warnings: string[]) => void {
  return (more) => {
    if (more.length > 0) onWarnings?.(more);
  };
}

/**
 * Refuses, with `Refusal`, a latest draft of `week` when the last complete
 * snapshot on disk has a newer scored week, so nothing written for an
 * assistant or a revision goes into an older week's draft. Nothing is fetched.
 */
export async function refuseOlderDraft(
  workspaceDir: string,
  week: number,
  Refusal: new (message: string) => Error,
): Promise<void> {
  const last = await lastCompleteSnapshot(await readWorkspace(workspaceDir));
  const scored = last?.league.lastScoredWeek;
  if (scored !== undefined && scored > week) {
    throw new Refusal(
      `The latest draft is week ${week}, but week ${scored} is scored. Run \`lazy-pundit draft\` for week ${scored} first.`,
    );
  }
}

/** The latest draft, checked, and the section a revision's target names in it. */
export interface RevisionTarget {
  checked: CheckedDraft;
  names: ValidatorNames;
  /** The draft's own persona, so its family-league cap and intro setting hold. */
  persona: Persona;
  target: Target;
}

/**
 * The latest draft, checked without auto-tags, and the section `target`
 * names in it, after every refusal a revision makes before its key: a
 * `{local}`, week 0, a draft older than the last scored week on disk, a
 * target naming no team or two, and an intro the
 * recorded persona turns off or the draft lacks.
 */
export async function revisionTarget(
  workspaceDir: string,
  target: string,
  warn: (warnings: string[]) => void,
): Promise<RevisionTarget> {
  const checked = await checkDraft(workspaceDir, { autoTag: false });
  refuseLocal(checked.lore);
  warn(checked.warnings);
  if (checked.week === 0) {
    throw new RevisionRefusal(
      "A preseason draft takes no LLM text, so revise can't be used until week 1 is scored.",
    );
  }
  await refuseOlderDraft(workspaceDir, checked.week, RevisionRefusal);
  // The clashes are in checked.warnings already.
  const names = validatorNames(
    checked.lore,
    checked.league,
    checked.handles,
    checked.stakes,
    () => {},
  );
  const persona = personaFromRecord(checked.ranking.meta.persona);
  return {
    checked,
    names,
    persona,
    target: targetOf(checked, names, persona, target),
  };
}

/** What a revision of `target` is sent: its text, the instruction and the draft's order. */
export function revisionRequest(
  checked: CheckedDraft,
  target: Target,
  instruction: string,
): RevisionRequest {
  return {
    section: target.section,
    text: target.text,
    instruction,
    order: checked.order,
    baseline: checked.baseline !== undefined,
  };
}

/** A revision that passed the LLM gate, waiting on the pundit. */
export interface PassedRevision {
  checked: CheckedDraft;
  target: Target;
  text: string;
  prose: Awaited<ReturnType<typeof llmProseFile>>;
  by: WrittenBy;
}

/**
 * Shows the pundit a passing revision and, when they accept (`yes`, or
 * `confirm` answering true), writes it into the draft and the LLM prose file
 * as `by`'s. A draft saved while the pundit decided is left as it is.
 */
export async function confirmAndWrite(
  workspaceDir: string,
  opts: Pick<ReviseOptions, "yes" | "confirm">,
  passed: PassedRevision,
): Promise<Extract<RevisionResult, { outcome: "accepted" | "rejected" }>> {
  const { checked, target, text } = passed;
  const change: RevisionChange = {
    section: target.section,
    what: target.what,
    before: target.text,
    after: text,
  };
  const yes = opts.yes === true || ((await opts.confirm?.(change)) ?? false);
  if (!yes) return { outcome: "rejected", ...change };

  // Read again: the pundit may have saved the draft while deciding.
  const now = await readFile(checked.path, "utf8");
  if (now !== checked.text) {
    throw new RevisionRefusal(
      `${checked.stem}.md changed while the revision waited, so it was left as it is. ${passed.by === "provider" ? "Run revise again to revise the draft as it is now." : "Run revise --from again to write it into the draft as it is now."}`,
    );
  }
  await writeWorkspaceFile(checked.path, withSection(now, target, text));
  await passed.prose.write([[target.section, text]], passed.by);
  const { problems } = await checkDraft(workspaceDir);
  return { outcome: "accepted", ...change, path: checked.path, problems };
}

/**
 * A revision reply through the LLM gate once, against the draft's order: its
 * text when it passes, its decline, or the section that failed (empty when
 * the reply has no section for it).
 */
export function gradedRevision(
  ctx: DraftContext,
  names: ValidatorNames,
  req: Pick<RevisionRequest, "section" | "order">,
  reply: string,
): { text: string } | { declined: string } | { failed: FailedSection } {
  const read = readRevision(reply, req.section);
  if ("declined" in read) return read;
  const failed = read.text
    ? gate(ctx, names, req.section, read.text, req.order)
    : {
        key: req.section,
        text: "",
        claims: [],
        swears: [],
        stakesMentions: [],
      };
  return failed ? { failed } : { text: read.text };
}

/** A checked draft's context as the LLM is sent it, and the gate's names for it. */
export interface CheckedContext {
  ctx: DraftContext;
  /** The names the gate checks prose for this context with (`gateNames`). */
  names: ValidatorNames;
  /** What sending lore as it is now warns of. */
  warnings: string[];
}

/**
 * The draft context of a checked draft: its own evidence and in-progress
 * week, with `persona`, and lore and stakes as they are now. `names` are the
 * validator's names for the draft.
 */
export async function checkedContext(
  checked: CheckedDraft,
  names: ValidatorNames,
  persona: Persona,
): Promise<CheckedContext> {
  const { league, week } = checked;
  const sent = sentLore(checked.lore, league, checked.handles);
  const stakes = sentStakes(checked.stakes, league, week);
  const ctx = draftContext(
    league,
    {
      week,
      ...(checked.ranking.meta.in_progress_week !== undefined && {
        inProgressWeek: checked.ranking.meta.in_progress_week,
      }),
      evidence: checked.evidence,
    },
    persona,
    sent.lore,
    stakes,
    await lastBlurbs(checked.dir, week),
    await recentLore(checked.dir, week, names.sections.lore),
  );
  return {
    ctx,
    names: gateNames(names, sent.lore, stakes),
    warnings: sent.warnings,
  };
}

/** The section a revision is of, where the draft has it. */
export interface Target {
  section: SectionKey;
  what: string;
  /** Where the section's text starts in the file, and its length there. */
  start: number;
  length: number;
  /** Lines held out of the LLM and put back first: the intro's correction lines. */
  held: string[];
  /** The text the LLM revises. */
  text: string;
}

/**
 * The section the target names: `intro` in any case, or a team's (see
 * `targetEntry`). The intro is refused when the draft's persona turns it
 * off, or the draft has no intro section.
 */
function targetOf(
  checked: CheckedDraft,
  names: ValidatorNames,
  persona: Persona,
  target: string,
): Target {
  const file = `${checked.stem}.md`;
  if (target.trim().toLowerCase() !== "intro") {
    return teamTarget(checked, targetEntry(checked, names, target));
  }
  if (!persona.intro) {
    throw new RevisionRefusal(
      `${file} was drafted with a persona that turns the week intro off, so it has no intro to revise.`,
    );
  }
  const intro = introTarget(checked);
  if (!intro) {
    throw new RevisionRefusal(
      `${file} has no intro section, so there's nothing to revise: add a "## Intro {intro}" heading with a line under it, above the first team or group, then run revise intro again.`,
    );
  }
  return intro;
}

/** A team's section in the draft, as a target. */
export function teamTarget(checked: CheckedDraft, entry: TeamEntry): Target {
  const team = entry.team as TeamId;
  const name = checked.league.teams.find((t) => t.id === team)?.name ?? team;
  return {
    section: team,
    what: `${name}'s blurb`,
    start: entry.blurbStart,
    length: entry.blurb.length,
    held: [],
    text: entry.blurb,
  };
}

/**
 * The draft's intro section less its correction lines, which are held, or
 * undefined when the draft has none.
 */
export function introTarget(checked: CheckedDraft): Target | undefined {
  const { intro, introStart } = checked.ranking;
  if (intro === undefined || introStart === undefined) return undefined;
  const { lines, rest } = splitCorrectionLines(intro);
  return {
    section: "intro",
    what: "the week intro",
    start: introStart,
    length: intro.length,
    held: lines,
    text: rest,
  };
}

/**
 * The team section the target names: a place in the draft's order, or a
 * team's current name or nickname (its manager's display name included),
 * in any case. None, or two teams, is refused.
 */
function targetEntry(
  checked: CheckedDraft,
  names: ValidatorNames,
  target: string,
): TeamEntry {
  const teams = checked.ranking.entries.filter(
    (e): e is TeamEntry => e.kind === "team",
  );
  const wanted = target.trim();
  const file = `${checked.stem}.md`;
  const none = new RevisionRefusal(
    `No team in ${file} matches "${target}": use a team's name, a nickname or its place, 1 to ${teams.length}.`,
  );
  if (/^\d+$/.test(wanted)) {
    const entry = teams[Number(wanted) - 1];
    if (!entry) throw none;
    return entry;
  }
  const lower = wanted.toLowerCase();
  const hits = teams.filter((e) =>
    (names.nicknames[e.team as TeamId] ?? []).some(
      (n) => n.toLowerCase() === lower,
    ),
  );
  const [only, ...more] = hits;
  if (!only) throw none;
  if (more.length > 0) {
    const teamName = (id: string) =>
      checked.league.teams.find((t) => t.id === id)?.name ?? id;
    throw new RevisionRefusal(
      `"${target}" matches ${hits.length} teams in ${file}: ${list(hits.map((e) => teamName(e.team)))}. Name one by its team name or place.`,
    );
  }
  return only;
}

/** How the gate and its retries ended for a revision. */
type GatedRevision =
  | { text: string }
  | { declined: string }
  | { failed: FailedSection }
  | { stopped: string; failed?: FailedSection };

/**
 * The revision through the LLM gate, with up to `GATE_RETRIES` retries of
 * the one section, each repeating the revision prompt with the last
 * attempt's complaints. A decline ends it at once.
 */
async function gatedRevision(
  ctx: DraftContext,
  names: ValidatorNames,
  req: RevisionRequest,
  ask: (system: string, prompt: string) => Promise<string>,
): Promise<GatedRevision> {
  let failed: FailedSection | undefined;
  for (let call = 0; call <= GATE_RETRIES; call++) {
    let reply: string;
    try {
      reply = await ask(
        REVISION_SYSTEM,
        failed
          ? revisionRetryPrompt(ctx, req, failed)
          : revisionPrompt(ctx, req),
      );
    } catch (err) {
      if (!(err instanceof LlmStopped)) throw err;
      return { stopped: err.message, ...(failed && { failed }) };
    }
    const graded = gradedRevision(ctx, names, req, reply);
    if (!("failed" in graded)) return graded;
    failed = graded.failed;
  }
  return { failed: failed as FailedSection };
}

/**
 * The draft's text with one section replaced by its held lines, then the
 * revision, nothing else changed.
 */
export function withSection(
  text: string,
  target: Target,
  revised: string,
): string {
  const body = [...target.held, revised].join("\n");
  // An empty section's heading is followed straight by the next section.
  const written = target.length > 0 ? body : `${body}\n`;
  return (
    text.slice(0, target.start) +
    written +
    text.slice(target.start + target.length)
  );
}

/** Who wrote a section of LLM prose. */
export type WrittenBy = "provider" | "assistant";

/**
 * The draft's LLM prose file, read before any LLM call so a damaged one
 * stops the revision or hand-in before anything is written, and how to write
 * it with new sections: under the draft's `created_at`, replacing each
 * section's earlier LLM text. A file of another draft, or none, is replaced
 * by one holding the new sections alone. `restore` puts back the file as it
 * was read, or removes it when there was none.
 */
export async function llmProseFile(checked: CheckedDraft) {
  const file = `${checked.stem}.llm.md`;
  const path = join(checked.dir, file);
  const createdAt = checked.ranking.meta.created_at;
  const text = await readFile(path, "utf8").catch((err) => {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw err;
  });
  const earlier =
    text === undefined ? undefined : parseLlmProseFile(file, text);
  const same = earlier?.createdAt === createdAt;
  const prose: DraftProse = same ? earlier.prose : { intro: "", blurbs: {} };
  const byAssistant = same ? earlier.assistant : [];
  return {
    path,
    /** The sections the LLM wrote for this draft: none from another draft's file. */
    prose,
    /** Which of `prose`'s sections an assistant wrote; the LLM provider wrote the rest. */
    byAssistant,
    restore: () =>
      text === undefined
        ? rm(path, { force: true })
        : writeWorkspaceFile(path, text),
    /** Writes `sections` as written by the LLM provider or an assistant. */
    write: (sections: [SectionKey, string][], by: WrittenBy) => {
      const written: DraftProse = { ...prose, blurbs: { ...prose.blurbs } };
      const assistant = new Set(byAssistant);
      for (const [section, text] of sections) {
        if (section === "intro") written.intro = text;
        else written.blurbs[section] = text;
        if (by === "assistant") assistant.add(section);
        else assistant.delete(section);
      }
      return writeWorkspaceFile(
        path,
        renderLlmProseFile(
          {
            season: checked.ranking.meta.season,
            week: checked.week,
            created_at: createdAt,
            assistant: [...assistant],
          },
          checked.league,
          written,
        ),
      );
    },
  };
}
