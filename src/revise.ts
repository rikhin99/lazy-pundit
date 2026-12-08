import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import {
  type CheckedDraft,
  checkDraft,
  type Problem,
  recentLore,
  withGateFailures,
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
import { draftData } from "./draft-data.ts";
import { list } from "./evidence-pack.ts";
import type { TeamId } from "./league.ts";
import { LlmStopped, llmAsk, MAX_TOKENS } from "./llm-call.ts";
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
  DRAFT_REVISION_SYSTEM,
  type DraftRevisionRequest,
  draftRevisionPrompt,
  draftRevisionRetryPrompt,
  REVISION_SYSTEM,
  type RevisionRequest,
  readDraftRevision,
  readRevision,
  revisionComplaints,
  revisionPrompt,
  revisionRetryPrompt,
} from "./revision-prompt.ts";
import { sentStakes } from "./stakes.ts";
import { stripTags } from "./validator.ts";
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
  /**
   * A team's current name, a nickname, a place number in the draft's order,
   * `intro`, or `draft` for the intro and every blurb (`isWholeDraft`).
   */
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

/** A revision of the whole draft's options: `revise`'s, asked with the whole of it. */
export interface DraftReviseOptions
  extends Omit<ReviseOptions, "target" | "confirm"> {
  /** As `ReviseOptions`' `confirm`, asked once with every passing change. */
  confirm?: (revision: DraftRevision) => Promise<boolean>;
  /** Revise the sections the pundit edited since the tool wrote them too. */
  force?: boolean;
}

/** A section a revision of the whole draft leaves as it was, failing the LLM gate. */
export interface FailedRevision {
  section: SectionKey;
  /** As `RevisionChange`'s `what`. */
  what: string;
  /** The last attempt's faults, as the LLM was told them on a retry. */
  complaints: string[];
}

/** A revision of the whole draft, as the pundit is asked it. */
export interface DraftRevision {
  /** Each section that passed the LLM gate and changed, in draft order. */
  changes: RevisionChange[];
  /** Each section that failed it, in draft order, keeping its text. */
  failed: FailedRevision[];
  /** What each section the pundit edited since the tool wrote it is: left out. */
  edited: string[];
  /** Why the retries of the failing sections ended early: the LLM stopped, or declined. */
  ended?: { stopped: string } | { declined: string };
}

/**
 * How a revision of the whole draft ended. Only `accepted` writes anything:
 * each changed section, and the LLM prose file beside the draft. `unchanged`
 * has no section that passed with a change.
 */
export type DraftRevisionResult = { scope: "draft" } & (
  | (DraftRevision & { outcome: "accepted"; path: string; problems: Problem[] })
  | (DraftRevision & { outcome: "rejected" })
  | (DraftRevision & { outcome: "unchanged" })
  | { outcome: "declined"; reason: string }
  | { outcome: "stopped"; message: string }
);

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

/** `revise`'s options, whatever the target: asked with one section's change, or the whole draft's. */
export interface AnyReviseOptions extends Omit<ReviseOptions, "confirm"> {
  confirm?: (asked: RevisionChange | DraftRevision) => Promise<boolean>;
  /** For the whole draft, as `DraftReviseOptions`' `force`. */
  force?: boolean;
}

/**
 * Has the LLM revise what the target names in the latest draft, following
 * the pundit's instruction: the whole draft (`reviseDraft`), or else one
 * section (`reviseSection`).
 */
export async function revise(
  workspaceDir: string,
  deps: Deps,
  opts: AnyReviseOptions,
): Promise<RevisionResult | DraftRevisionResult> {
  return isWholeDraft(opts.target)
    ? await reviseDraft(workspaceDir, deps, opts)
    : await reviseSection(workspaceDir, deps, opts);
}

/**
 * Has the LLM revise one team's blurb, or the week intro, in the latest
 * draft, following the pundit's instruction, from the draft's own context
 * and recorded persona and through the LLM gate, with the draft's order as
 * evidence. The draft changes only when the pundit accepts.
 */
export async function reviseSection(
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
  const key = await revisionKey(
    deps,
    warn,
    section === "intro"
      ? "intro: run this again with --prompt, then lazy-pundit revise intro"
      : "blurb: run this again with --prompt, then lazy-pundit revise <team>",
  );
  const sent = await checkedContext(checked, names, persona);
  warn(sent.warnings);
  const { ctx } = sent;
  const llmProse = await llmProseFile(checked);
  const ask = await revisionAsk(workspaceDir, deps, key, {
    week: checked.week,
    revision: section,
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

/**
 * Whether a revision's target is the whole draft: `draft` in any case. It
 * wins over a team of that name or nickname, as `intro` does.
 */
export function isWholeDraft(target: string): boolean {
  return target.trim().toLowerCase() === "draft";
}

/**
 * Has the LLM revise the week intro and every blurb in the latest draft to
 * one instruction, in one request, from the draft's own context and recorded
 * persona. Each section goes through the LLM gate on its own, with the
 * draft's order as evidence; the failing ones are retried alone, up to
 * `GATE_RETRIES` times, then left as they were. The sections the pundit
 * edited are left out unless `force`. The pundit accepts or turns down every
 * passing change at once.
 */
export async function reviseDraft(
  workspaceDir: string,
  deps: Deps,
  opts: DraftReviseOptions,
): Promise<DraftRevisionResult> {
  const warn = warner(opts.onWarnings);
  const { checked, names, persona } = await revisionDraft(workspaceDir, warn);
  const prose = await llmProseFile(checked);
  const { asked, edited } = draftSections(
    checked,
    persona,
    prose.prose,
    opts.force === true,
  );
  const key = await revisionKey(
    deps,
    warn,
    "draft: run this again with --prompt, then lazy-pundit revise draft",
  );
  const sent = await checkedContext(checked, names, persona);
  warn(sent.warnings);
  const ask = await revisionAsk(workspaceDir, deps, key, {
    week: checked.week,
    revision: "draft",
    maxTokens: MAX_TOKENS,
  });
  const req = draftRevisionRequest(checked, asked, opts.instruction);
  const gated = await gatedDraftRevision(sent.ctx, sent.names, req, ask);
  if ("declined" in gated) {
    return { scope: "draft", outcome: "declined", reason: gated.declined };
  }
  if ("stopped" in gated) {
    return { scope: "draft", outcome: "stopped", message: gated.stopped };
  }
  return await confirmAndWriteDraft(workspaceDir, opts, {
    checked,
    prose,
    by: "provider",
    asked,
    ...gated,
    edited,
  });
}

/**
 * The Anthropic key a revision by the LLM provider needs, refused when there
 * is none, saying how an assistant could revise the `instead` it names.
 */
async function revisionKey(
  deps: Deps,
  warn: (warnings: string[]) => void,
  instead: string,
): Promise<string> {
  const credentials = await loadCredentials(deps);
  warn(credentials.warnings);
  const key = credentials.anthropicApiKey?.value;
  if (!key) {
    throw new RevisionRefusal(
      `No Anthropic key, so revise can't run: set ANTHROPIC_API_KEY, or add anthropic_api_key to ${credentialsPath(deps)}. Or have an assistant revise the ${instead} --from <its reply file>.`,
    );
  }
  return key;
}

/** A revision's LLM call, with its transcript under the revision's start time. */
async function revisionAsk(
  workspaceDir: string,
  deps: Deps,
  key: string,
  call: { week: number; revision: SectionKey | "draft"; maxTokens: number },
) {
  const config =
    (await readConfig(deps)) ?? configSchema.parse({ format: CONFIG_FORMAT });
  return llmAsk({
    deps,
    config,
    key,
    transcript: {
      ws: await readWorkspace(workspaceDir),
      week: call.week,
      at: deps.clock.now(),
      revision: call.revision,
    },
    maxTokens: call.maxTokens,
  });
}

/**
 * The sections a revision of the whole draft asks for, in draft order: the
 * intro, when the draft's persona has one and the draft holds it, and every
 * team's blurb, less those the pundit edited (`leaveOutEdited`).
 */
export function draftSections(
  checked: CheckedDraft,
  persona: Persona,
  prose: DraftProse,
  force: boolean,
): { asked: Target[]; edited: string[] } {
  const intro = persona.intro ? introTarget(checked) : undefined;
  const all = [
    ...(intro ? [intro] : []),
    ...checked.ranking.entries
      .filter((e): e is TeamEntry => e.kind === "team")
      .map((e) => teamTarget(checked, e)),
  ];
  return leaveOutEdited(checked, prose, all, force, `of ${checked.stem}.md`);
}

/**
 * `targets` less those the pundit edited since the tool wrote them
 * (`editedSections`), unless `force`, and what each left out is. When every
 * one is edited, the revision is refused, naming `which` sections they are:
 * "of week-08.md", or "reply.md names".
 */
export function leaveOutEdited(
  checked: CheckedDraft,
  prose: DraftProse,
  targets: Target[],
  force: boolean,
  which: string,
): { asked: Target[]; edited: string[] } {
  const edited = force ? [] : editedSections(checked, prose, targets);
  if (targets.length > 0 && edited.length === targets.length) {
    throw new RevisionRefusal(
      `The pundit has edited every section ${which} since the tool wrote it, so there's nothing to revise. Run revise draft again with --force to revise them anyway.`,
    );
  }
  return {
    asked: targets.filter((t) => !edited.includes(t)),
    edited: edited.map((t) => t.what),
  };
}

/**
 * Each of `targets` the pundit has changed since the tool last wrote it, tags
 * aside: the LLM prose file's text for this draft, or else the stat line
 * `draft` writes. The draft doesn't record the stakes it was made with, so a
 * stat line made with today's stakes or with none counts, as stakes added
 * after the draft are no edit.
 */
export function editedSections(
  checked: CheckedDraft,
  prose: DraftProse,
  targets: Target[],
): Target[] {
  const { league, week, stakes, ranking } = checked;
  const inProgress = ranking.meta.in_progress_week;
  const builds = [
    draftData(league, week, stakes, inProgress),
    draftData(league, week, undefined, inProgress),
  ];
  const plain = (text: string) => stripTags(text).trim();
  return targets.filter((t) => {
    const wrote =
      t.section === "intro"
        ? prose.intro || undefined
        : prose.blurbs[t.section];
    const tool =
      wrote !== undefined
        ? [wrote]
        : builds.map((data) =>
            t.section === "intro"
              ? data.intro
              : (data.teams[t.section]?.statLine ?? ""),
          );
    return !tool.some((text) => plain(text) === plain(t.text));
  });
}

/** What a revision of the whole draft is sent: each asked section's text, the instruction and the draft's order. */
export function draftRevisionRequest(
  checked: CheckedDraft,
  asked: Target[],
  instruction: string | undefined,
): DraftRevisionRequest {
  return {
    sections: asked.map((t) => ({ section: t.section, text: t.text })),
    ...(instruction !== undefined && { instruction }),
    order: checked.order,
    baseline: checked.baseline !== undefined,
  };
}

/** How the gate and its retries ended for a revision of the whole draft. */
type GatedDraftRevision =
  | { declined: string }
  | { stopped: string }
  | Pick<PassedDraftRevision, "passed" | "failed" | "ended">;

/**
 * A revision of the whole draft through the LLM gate, section by section,
 * with up to `GATE_RETRIES` retries of the failing sections alone. A decline
 * or a stop on the first call ends it; on a retry, it ends the retries,
 * keeping the sections that passed.
 */
async function gatedDraftRevision(
  ctx: DraftContext,
  names: ValidatorNames,
  req: DraftRevisionRequest,
  ask: (system: string, prompt: string) => Promise<string>,
): Promise<GatedDraftRevision> {
  const passed = new Map<SectionKey, string>();
  let failed: FailedSection[] = [];
  for (let call = 0; call <= GATE_RETRIES; call++) {
    const first = call === 0;
    let reply: string;
    try {
      reply = await ask(
        DRAFT_REVISION_SYSTEM,
        first
          ? draftRevisionPrompt(ctx, req)
          : draftRevisionRetryPrompt(ctx, req, failed),
      );
    } catch (err) {
      if (!(err instanceof LlmStopped)) throw err;
      if (first) return { stopped: err.message };
      return { passed, failed, ended: { stopped: err.message } };
    }
    const pending = first
      ? req.sections.map((s) => s.section)
      : failed.map((f) => f.key);
    const read = readDraftRevision(reply, pending);
    if ("declined" in read) {
      if (first) return read;
      return { passed, failed, ended: read };
    }
    const graded = gradedSections(
      ctx,
      names,
      req.order,
      pending.map((section) => [section, read.texts.get(section) ?? ""]),
    );
    for (const [section, text] of graded.passed) passed.set(section, text);
    failed = graded.failed;
    if (failed.length === 0) break;
  }
  return { passed, failed };
}

/**
 * Each section's revised text through the LLM gate once, against the
 * draft's order (`gradedSection`): the ones that passed, and those that
 * failed, in the order given.
 */
export function gradedSections(
  ctx: DraftContext,
  names: ValidatorNames,
  order: RevisionRequest["order"],
  sections: [SectionKey, string][],
): { passed: Map<SectionKey, string>; failed: FailedSection[] } {
  const passed = new Map<SectionKey, string>();
  const failed: FailedSection[] = [];
  for (const [section, text] of sections) {
    const graded = gradedSection(ctx, names, { section, order }, text);
    if ("failed" in graded) failed.push(graded.failed);
    else passed.set(section, graded.text);
  }
  return { passed, failed };
}

/** A revision of the whole draft through the LLM gate, waiting on the pundit. */
export interface PassedDraftRevision {
  checked: CheckedDraft;
  prose: LlmProseFile;
  by: WrittenBy;
  /** The sections the revision was of, in draft order. */
  asked: Target[];
  /** The text to write for each section that passed. */
  passed: Map<SectionKey, string>;
  /** The sections that failed, left as they were. */
  failed: FailedSection[];
  edited: string[];
  ended?: DraftRevision["ended"];
  /** Sections written as their best attempt, whose faults the problems list adds as gate failures. */
  kept?: FailedSection[];
}

/**
 * Shows the pundit every section of a revision of the whole draft that passed
 * with a change, and the sections left as they were, and, when they accept
 * (`yes`, or `confirm` answering true), writes all of the changes, into the
 * draft and the LLM prose file as `by`'s. With no change, nothing is asked.
 */
export async function confirmAndWriteDraft(
  workspaceDir: string,
  opts: Pick<DraftReviseOptions, "yes" | "confirm">,
  p: PassedDraftRevision,
): Promise<
  Extract<
    DraftRevisionResult,
    { outcome: "accepted" | "rejected" | "unchanged" }
  >
> {
  const writes = p.asked.flatMap((target) => {
    const text = p.passed.get(target.section);
    return text !== undefined && text !== target.text ? [{ target, text }] : [];
  });
  const revision: DraftRevision = {
    changes: writes.map(({ target, text }) => ({
      section: target.section,
      what: target.what,
      before: target.text,
      after: text,
    })),
    failed: p.asked.flatMap((target) => {
      const f = p.failed.find((x) => x.key === target.section);
      return f
        ? [
            {
              section: target.section,
              what: target.what,
              complaints: revisionComplaints(f),
            },
          ]
        : [];
    }),
    edited: p.edited,
    ...(p.ended && { ended: p.ended }),
  };
  if (writes.length === 0) {
    return { scope: "draft", outcome: "unchanged", ...revision };
  }
  const yes = opts.yes === true || ((await opts.confirm?.(revision)) ?? false);
  if (!yes) return { scope: "draft", outcome: "rejected", ...revision };

  await refuseChangedMeanwhile(p.checked, p.by);
  await writeSections(
    p.checked,
    p.prose,
    writes,
    p.by,
    RevisionRefusal,
    "nothing was revised",
  );
  const written = await checkDraft(workspaceDir);
  const kept = (p.kept ?? []).filter((f) =>
    writes.some((w) => w.target.section === f.key),
  );
  return {
    scope: "draft",
    outcome: "accepted",
    ...revision,
    path: p.checked.path,
    problems: withGateFailures(written, kept),
  };
}

/**
 * Refuses a revision waiting on the pundit when the draft was saved
 * meanwhile, so it's left as the pundit saved it.
 */
async function refuseChangedMeanwhile(
  checked: CheckedDraft,
  by: WrittenBy,
): Promise<void> {
  const now = await readFile(checked.path, "utf8");
  if (now !== checked.text) {
    throw new RevisionRefusal(
      `${checked.stem}.md changed while the revision waited, so it was left as it is. ${by === "provider" ? "Run revise again to revise the draft as it is now." : "Run revise --from again to write it into the draft as it is now."}`,
    );
  }
}

/**
 * Writes each section's text into the draft, from the end of the file back
 * so each target's place still holds, and into the LLM prose file as `by`'s:
 * the prose file first, put back if the draft can't be written, so neither
 * holds text the other doesn't. A write that fails is refused with
 * `Refusal`, saying `unmade`: "nothing was handed in".
 */
export async function writeSections(
  checked: CheckedDraft,
  prose: LlmProseFile,
  sections: { target: Target; text: string }[],
  by: WrittenBy,
  Refusal: new (message: string) => Error,
  unmade: string,
): Promise<void> {
  let drafted = checked.text;
  for (const s of [...sections].sort(
    (a, b) => b.target.start - a.target.start,
  )) {
    drafted = withSection(drafted, s.target, s.text);
  }
  const unwritten = (path: string) => (err: Error) => {
    throw new Refusal(`Couldn't write ${path}, so ${unmade}: ${err.message}`);
  };
  await prose
    .write(
      sections.map((s) => [s.target.section, s.text]),
      by,
    )
    .catch(unwritten(prose.path));
  await writeWorkspaceFile(checked.path, drafted).catch(async (err) => {
    await prose.restore();
    unwritten(checked.path)(err);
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
  const draft = await revisionDraft(workspaceDir, warn);
  const { checked, names, persona } = draft;
  return { ...draft, target: targetOf(checked, names, persona, target) };
}

/**
 * The latest draft, checked without auto-tags, after every refusal a
 * revision of it makes whatever its target: a `{local}`, week 0, and a draft
 * older than the last scored week on disk.
 */
export async function revisionDraft(
  workspaceDir: string,
  warn: (warnings: string[]) => void,
): Promise<Omit<RevisionTarget, "target">> {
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
  return { checked, names, persona };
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
  prose: LlmProseFile;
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

  await refuseChangedMeanwhile(checked, passed.by);
  await writeWorkspaceFile(
    checked.path,
    withSection(checked.text, target, text),
  );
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
  return gradedSection(ctx, names, req, read.text);
}

/**
 * A section's revised text through the LLM gate once, against the draft's
 * order: the text when it passes, or the section that failed (empty when the
 * reply has no text for it).
 */
export function gradedSection(
  ctx: DraftContext,
  names: ValidatorNames,
  req: Pick<RevisionRequest, "section" | "order">,
  text: string,
): { text: string } | { failed: FailedSection } {
  const failed = text
    ? gate(ctx, names, req.section, text, req.order)
    : {
        key: req.section,
        text: "",
        claims: [],
        swears: [],
        stakesMentions: [],
      };
  return failed ? { failed } : { text };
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
    return teamTarget(
      checked,
      targetEntry(checked, names, target, RevisionRefusal),
    );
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
 * in any case. None, or two teams, is refused with `Refusal`.
 */
export function targetEntry(
  checked: CheckedDraft,
  names: ValidatorNames,
  target: string,
  Refusal: new (message: string) => Error,
): TeamEntry {
  const teams = checked.ranking.entries.filter(
    (e): e is TeamEntry => e.kind === "team",
  );
  const wanted = target.trim();
  const file = `${checked.stem}.md`;
  const none = new Refusal(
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
    throw new Refusal(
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

/** A draft's LLM prose file as read, and how to write or restore it. */
export interface LlmProseFile {
  path: string;
  /** The sections the LLM wrote for this draft: none from another draft's file. */
  prose: DraftProse;
  /** Which of `prose`'s sections an assistant wrote; the LLM provider wrote the rest. */
  byAssistant: SectionKey[];
  /** Puts the file back as it was read, or removes it when there was none. */
  restore: () => Promise<void>;
  /** Writes `sections` as written by the LLM provider or an assistant. */
  write: (sections: [SectionKey, string][], by: WrittenBy) => Promise<void>;
}

/**
 * The draft's LLM prose file, read before any LLM call so a damaged one
 * stops the revision or hand-in before anything is written, and how to write
 * it with new sections: under the draft's `created_at`, replacing each
 * section's earlier LLM text. A file of another draft, or none, is replaced
 * by one holding the new sections alone. `restore` puts back the file as it
 * was read, or removes it when there was none.
 */
export async function llmProseFile(
  checked: CheckedDraft,
): Promise<LlmProseFile> {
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
