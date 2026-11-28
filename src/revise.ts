import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { type CheckedDraft, checkDraft, type Problem } from "./check.ts";
import {
  CONFIG_FORMAT,
  configSchema,
  credentialsPath,
  loadCredentials,
  readConfig,
} from "./config.ts";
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
} from "./llm-gate.ts";
import { parseLlmProseFile, renderLlmProseFile } from "./llm-prose-file.ts";
import {
  refuseLocal,
  sentLore,
  type ValidatorNames,
  validatorNames,
} from "./lore.ts";
import { personaFromRecord } from "./persona.ts";
import type { DraftProse, TeamEntry } from "./ranking-file.ts";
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
  team: TeamId;
  /** The team's current name. */
  name: string;
  /** The blurb as the draft has it, tags included. */
  before: string;
  after: string;
}

export interface ReviseOptions {
  /** A team's current name, a nickname, or a place number in the draft's order. */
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
      team: TeamId;
      /** The last attempt's faults, as the LLM was told them on a retry. */
      complaints: string[];
    }
  | { outcome: "declined"; team: TeamId; reason: string }
  | {
      outcome: "stopped";
      team: TeamId;
      /** Why the LLM stopped, or never ran. */
      message: string;
      /** The faults of the attempt before the stop, if any. */
      complaints: string[];
    };

/**
 * Has the LLM revise one team's blurb in the latest draft, following the
 * pundit's instruction, from the draft's own context and recorded persona
 * and through the LLM gate, with the draft's order as evidence. The draft
 * changes only when the pundit accepts.
 */
export async function revise(
  workspaceDir: string,
  deps: Deps,
  opts: ReviseOptions,
): Promise<RevisionResult> {
  const warn = (more: string[]) => {
    if (more.length > 0) opts.onWarnings?.(more);
  };
  const checked = await checkDraft(workspaceDir, { autoTag: false });
  refuseLocal(checked.lore);
  warn(checked.warnings);
  if (checked.week === 0) {
    throw new RevisionRefusal(
      "A preseason draft takes no LLM text, so revise can't be used until week 1 is scored.",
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
  const entry = targetEntry(checked, names, opts.target);
  const team = entry.team as TeamId;
  const credentials = await loadCredentials(deps);
  warn(credentials.warnings);
  const key = credentials.anthropicApiKey?.value;
  if (!key) {
    throw new RevisionRefusal(
      `No Anthropic key, so revise can't run: set ANTHROPIC_API_KEY, or add anthropic_api_key to ${credentialsPath(deps)}. Or revise the blurb with an outside LLM, then run lazy-pundit check.`,
    );
  }

  const { league, week } = checked;
  const sent = sentLore(checked.lore, league, checked.handles);
  const stakes = sentStakes(checked.stakes, league, week);
  warn(sent.warnings);
  const ctx = draftContext(
    league,
    {
      week,
      ...(checked.ranking.meta.in_progress_week !== undefined && {
        inProgressWeek: checked.ranking.meta.in_progress_week,
      }),
      evidence: checked.evidence,
    },
    // The draft's own persona, so its family-league cap holds.
    personaFromRecord(checked.ranking.meta.persona),
    sent.lore,
    stakes,
    await lastBlurbs(checked.dir, week),
  );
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
    },
  });
  const req: RevisionRequest = {
    team,
    text: entry.blurb,
    instruction: opts.instruction,
    order: checked.order,
    baseline: checked.baseline !== undefined,
  };
  const gated = await gatedRevision(
    ctx,
    gateNames(names, sent.lore, stakes),
    req,
    ask,
  );
  if ("declined" in gated) {
    return { outcome: "declined", team, reason: gated.declined };
  }
  if ("stopped" in gated) {
    return {
      outcome: "stopped",
      team,
      message: gated.stopped,
      complaints: gated.failed ? revisionComplaints(gated.failed) : [],
    };
  }
  if ("failed" in gated) {
    return {
      outcome: "discarded",
      team,
      complaints: revisionComplaints(gated.failed),
    };
  }

  const name = league.teams.find((t) => t.id === team)?.name ?? team;
  const change: RevisionChange = {
    team,
    name,
    before: entry.blurb,
    after: gated.text,
  };
  const accepted =
    opts.yes === true || ((await opts.confirm?.(change)) ?? false);
  if (!accepted) return { outcome: "rejected", ...change };

  // Read again: the pundit may have saved the draft while deciding.
  const now = await readFile(checked.path, "utf8");
  if (now !== checked.text) {
    throw new RevisionRefusal(
      `${checked.stem}.md changed while the revision waited, so it was left as it is. Run revise again to revise the draft as it is now.`,
    );
  }
  await writeWorkspaceFile(checked.path, withBlurb(now, entry, gated.text));
  await llmProse.write(team, gated.text);
  const { problems } = await checkDraft(workspaceDir);
  return { outcome: "accepted", ...change, path: checked.path, problems };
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
    const read = readRevision(reply, req.team);
    if ("declined" in read) return { declined: read.declined };
    failed = read.text
      ? gate(ctx, names, req.team, read.text, req.order)
      : { key: req.team, text: "", claims: [], swears: [], stakesMentions: [] };
    if (!failed) return { text: read.text };
  }
  return { failed: failed as FailedSection };
}

/** The draft's text with one team's blurb replaced, nothing else changed. */
function withBlurb(text: string, entry: TeamEntry, blurb: string): string {
  const end = entry.blurbStart + entry.blurb.length;
  // An empty section's heading is followed straight by the next section.
  const written = entry.blurb ? blurb : `${blurb}\n`;
  return text.slice(0, entry.blurbStart) + written + text.slice(end);
}

/**
 * The draft's LLM prose file, read before any LLM call so a damaged one
 * stops the revision before anything is written, and how to write it with a
 * revised blurb: under the draft's `created_at`, replacing that team's
 * earlier LLM text. A file of another draft, or none, is replaced by one
 * holding the revised blurb alone.
 */
async function llmProseFile(checked: CheckedDraft) {
  const file = `${checked.stem}.llm.md`;
  const path = join(checked.dir, file);
  const createdAt = checked.ranking.meta.created_at;
  const text = await readFile(path, "utf8").catch((err) => {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw err;
  });
  const earlier =
    text === undefined ? undefined : parseLlmProseFile(file, text);
  const prose: DraftProse =
    earlier?.createdAt === createdAt
      ? earlier.prose
      : { intro: "", blurbs: {} };
  return {
    write: (team: TeamId, blurb: string) =>
      writeWorkspaceFile(
        path,
        renderLlmProseFile(
          {
            season: checked.ranking.meta.season,
            week: checked.week,
            created_at: createdAt,
          },
          checked.league,
          { ...prose, blurbs: { ...prose.blurbs, [team]: blurb } },
        ),
      ),
  };
}
