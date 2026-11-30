import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { checkDraft, recentLore, } from "./check.js";
import { CONFIG_FORMAT, configSchema, credentialsPath, loadCredentials, readConfig, } from "./config.js";
import { splitCorrectionLines } from "./corrections.js";
import { lastBlurbs } from "./draft.js";
import { draftContext } from "./draft-context.js";
import { list } from "./evidence-pack.js";
import { LlmStopped, llmAsk } from "./llm-call.js";
import { GATE_RETRIES, gate, gateNames, } from "./llm-gate.js";
import { parseLlmProseFile, renderLlmProseFile } from "./llm-prose-file.js";
import { refuseLocal, sentLore, validatorNames, } from "./lore.js";
import { personaFromRecord } from "./persona.js";
import { REVISION_SYSTEM, readRevision, revisionComplaints, revisionPrompt, revisionRetryPrompt, } from "./revision-prompt.js";
import { sentStakes } from "./stakes.js";
import { readWorkspace } from "./workspace.js";
import { writeWorkspaceFile } from "./workspace-files.js";
/** A revision the draft, the target or the operator's files can't take, refused before any LLM call. */
export class RevisionRefusal extends Error {
    name = "RevisionRefusal";
}
/** Room for one section's reply, with the model's thinking. */
const REVISION_MAX_TOKENS = 4000;
/**
 * Has the LLM revise one team's blurb, or the week intro, in the latest
 * draft, following the pundit's instruction, from the draft's own context
 * and recorded persona and through the LLM gate, with the draft's order as
 * evidence. The draft changes only when the pundit accepts.
 */
export async function revise(workspaceDir, deps, opts) {
    const warn = (more) => {
        if (more.length > 0)
            opts.onWarnings?.(more);
    };
    const checked = await checkDraft(workspaceDir, { autoTag: false });
    refuseLocal(checked.lore);
    warn(checked.warnings);
    if (checked.week === 0) {
        throw new RevisionRefusal("A preseason draft takes no LLM text, so revise can't be used until week 1 is scored.");
    }
    // The clashes are in checked.warnings already.
    const names = validatorNames(checked.lore, checked.league, checked.handles, checked.stakes, () => { });
    // The draft's own persona, so its family-league cap and intro setting hold.
    const persona = personaFromRecord(checked.ranking.meta.persona);
    const target = targetOf(checked, names, persona, opts.target);
    const { section } = target;
    const credentials = await loadCredentials(deps);
    warn(credentials.warnings);
    const key = credentials.anthropicApiKey?.value;
    if (!key) {
        throw new RevisionRefusal(`No Anthropic key, so revise can't run: set ANTHROPIC_API_KEY, or add anthropic_api_key to ${credentialsPath(deps)}. Or revise the ${section === "intro" ? "intro" : "blurb"} with an outside LLM, then run lazy-pundit check.`);
    }
    const { league, week } = checked;
    const sent = sentLore(checked.lore, league, checked.handles);
    const stakes = sentStakes(checked.stakes, league, week);
    warn(sent.warnings);
    const ctx = draftContext(league, {
        week,
        ...(checked.ranking.meta.in_progress_week !== undefined && {
            inProgressWeek: checked.ranking.meta.in_progress_week,
        }),
        evidence: checked.evidence,
    }, persona, sent.lore, stakes, await lastBlurbs(checked.dir, week), await recentLore(checked.dir, week));
    const llmProse = await llmProseFile(checked);
    const config = (await readConfig(deps)) ?? configSchema.parse({ format: CONFIG_FORMAT });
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
    const req = {
        section,
        text: target.text,
        instruction: opts.instruction,
        order: checked.order,
        baseline: checked.baseline !== undefined,
    };
    const gated = await gatedRevision(ctx, gateNames(names, sent.lore, stakes), req, ask);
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
    const change = {
        section,
        what: target.what,
        before: target.text,
        after: gated.text,
    };
    const accepted = opts.yes === true || ((await opts.confirm?.(change)) ?? false);
    if (!accepted)
        return { outcome: "rejected", ...change };
    // Read again: the pundit may have saved the draft while deciding.
    const now = await readFile(checked.path, "utf8");
    if (now !== checked.text) {
        throw new RevisionRefusal(`${checked.stem}.md changed while the revision waited, so it was left as it is. Run revise again to revise the draft as it is now.`);
    }
    await writeWorkspaceFile(checked.path, withSection(now, target, gated.text));
    await llmProse.write(section, gated.text);
    const { problems } = await checkDraft(workspaceDir);
    return { outcome: "accepted", ...change, path: checked.path, problems };
}
/**
 * The section the target names: `intro` in any case, or a team's (see
 * `targetEntry`). The intro is refused when the draft's persona turns it
 * off, or the draft has no intro section.
 */
function targetOf(checked, names, persona, target) {
    const file = `${checked.stem}.md`;
    if (target.trim().toLowerCase() !== "intro") {
        const entry = targetEntry(checked, names, target);
        const team = entry.team;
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
    if (!persona.intro) {
        throw new RevisionRefusal(`${file} was drafted with a persona that turns the week intro off, so it has no intro to revise.`);
    }
    const { intro, introStart } = checked.ranking;
    if (intro === undefined || introStart === undefined) {
        throw new RevisionRefusal(`${file} has no intro section, so there's nothing to revise: add a "## Intro {intro}" heading with a line under it, above the first team or group, then run revise intro again.`);
    }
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
function targetEntry(checked, names, target) {
    const teams = checked.ranking.entries.filter((e) => e.kind === "team");
    const wanted = target.trim();
    const file = `${checked.stem}.md`;
    const none = new RevisionRefusal(`No team in ${file} matches "${target}": use a team's name, a nickname or its place, 1 to ${teams.length}.`);
    if (/^\d+$/.test(wanted)) {
        const entry = teams[Number(wanted) - 1];
        if (!entry)
            throw none;
        return entry;
    }
    const lower = wanted.toLowerCase();
    const hits = teams.filter((e) => (names.nicknames[e.team] ?? []).some((n) => n.toLowerCase() === lower));
    const [only, ...more] = hits;
    if (!only)
        throw none;
    if (more.length > 0) {
        const teamName = (id) => checked.league.teams.find((t) => t.id === id)?.name ?? id;
        throw new RevisionRefusal(`"${target}" matches ${hits.length} teams in ${file}: ${list(hits.map((e) => teamName(e.team)))}. Name one by its team name or place.`);
    }
    return only;
}
/**
 * The revision through the LLM gate, with up to `GATE_RETRIES` retries of
 * the one section, each repeating the revision prompt with the last
 * attempt's complaints. A decline ends it at once.
 */
async function gatedRevision(ctx, names, req, ask) {
    let failed;
    for (let call = 0; call <= GATE_RETRIES; call++) {
        let reply;
        try {
            reply = await ask(REVISION_SYSTEM, failed
                ? revisionRetryPrompt(ctx, req, failed)
                : revisionPrompt(ctx, req));
        }
        catch (err) {
            if (!(err instanceof LlmStopped))
                throw err;
            return { stopped: err.message, ...(failed && { failed }) };
        }
        const read = readRevision(reply, req.section);
        if ("declined" in read)
            return { declined: read.declined };
        failed = read.text
            ? gate(ctx, names, req.section, read.text, req.order)
            : {
                key: req.section,
                text: "",
                claims: [],
                swears: [],
                stakesMentions: [],
            };
        if (!failed)
            return { text: read.text };
    }
    return { failed: failed };
}
/**
 * The draft's text with one section replaced by its held lines, then the
 * revision, nothing else changed.
 */
function withSection(text, target, revised) {
    const body = [...target.held, revised].join("\n");
    // An empty section's heading is followed straight by the next section.
    const written = target.length > 0 ? body : `${body}\n`;
    return (text.slice(0, target.start) +
        written +
        text.slice(target.start + target.length));
}
/**
 * The draft's LLM prose file, read before any LLM call so a damaged one
 * stops the revision before anything is written, and how to write it with a
 * revised section: under the draft's `created_at`, replacing that section's
 * earlier LLM text. A file of another draft, or none, is replaced by one
 * holding the revised section alone.
 */
async function llmProseFile(checked) {
    const file = `${checked.stem}.llm.md`;
    const path = join(checked.dir, file);
    const createdAt = checked.ranking.meta.created_at;
    const text = await readFile(path, "utf8").catch((err) => {
        if (err.code === "ENOENT")
            return undefined;
        throw err;
    });
    const earlier = text === undefined ? undefined : parseLlmProseFile(file, text);
    const prose = earlier?.createdAt === createdAt
        ? earlier.prose
        : { intro: "", blurbs: {} };
    return {
        write: (section, text) => writeWorkspaceFile(path, renderLlmProseFile({
            season: checked.ranking.meta.season,
            week: checked.week,
            created_at: createdAt,
        }, checked.league, section === "intro"
            ? { ...prose, intro: text }
            : { ...prose, blurbs: { ...prose.blurbs, [section]: text } })),
    };
}
//# sourceMappingURL=revise.js.map