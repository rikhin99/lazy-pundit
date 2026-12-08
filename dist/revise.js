import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { checkDraft, recentLore, withGateFailures, } from "./check.js";
import { CONFIG_FORMAT, configSchema, credentialsPath, loadCredentials, readConfig, } from "./config.js";
import { splitCorrectionLines } from "./corrections.js";
import { lastBlurbs } from "./draft.js";
import { draftContext } from "./draft-context.js";
import { draftData } from "./draft-data.js";
import { list } from "./evidence-pack.js";
import { LlmStopped, llmAsk, MAX_TOKENS } from "./llm-call.js";
import { GATE_RETRIES, gate, gateNames, } from "./llm-gate.js";
import { parseLlmProseFile, renderLlmProseFile } from "./llm-prose-file.js";
import { refuseLocal, sentLore, validatorNames, } from "./lore.js";
import { personaFromRecord } from "./persona.js";
import { lastCompleteSnapshot } from "./refresh.js";
import { DRAFT_REVISION_SYSTEM, draftRevisionPrompt, draftRevisionRetryPrompt, REVISION_SYSTEM, readDraftRevision, readRevision, revisionComplaints, revisionPrompt, revisionRetryPrompt, } from "./revision-prompt.js";
import { sentStakes } from "./stakes.js";
import { stripTags } from "./validator.js";
import { readWorkspace } from "./workspace.js";
import { writeWorkspaceFile } from "./workspace-files.js";
/** A revision the draft, the target or the operator's files can't take, refused before any LLM call. */
export class RevisionRefusal extends Error {
    name = "RevisionRefusal";
}
/** Room for one section's reply, with the model's thinking. */
const REVISION_MAX_TOKENS = 4000;
/**
 * Has the LLM revise what the target names in the latest draft, following
 * the pundit's instruction: the whole draft (`reviseDraft`), or else one
 * section (`reviseSection`).
 */
export async function revise(workspaceDir, deps, opts) {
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
export async function reviseSection(workspaceDir, deps, opts) {
    const warn = warner(opts.onWarnings);
    const { checked, names, persona, target } = await revisionTarget(workspaceDir, opts.target, warn);
    const { section } = target;
    const key = await revisionKey(deps, warn, section === "intro"
        ? "intro: run this again with --prompt, then lazy-pundit revise intro"
        : "blurb: run this again with --prompt, then lazy-pundit revise <team>");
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
export function isWholeDraft(target) {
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
export async function reviseDraft(workspaceDir, deps, opts) {
    const warn = warner(opts.onWarnings);
    const { checked, names, persona } = await revisionDraft(workspaceDir, warn);
    const prose = await llmProseFile(checked);
    const { asked, edited } = draftSections(checked, persona, prose.prose, opts.force === true);
    const key = await revisionKey(deps, warn, "draft: run this again with --prompt, then lazy-pundit revise draft");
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
async function revisionKey(deps, warn, instead) {
    const credentials = await loadCredentials(deps);
    warn(credentials.warnings);
    const key = credentials.anthropicApiKey?.value;
    if (!key) {
        throw new RevisionRefusal(`No Anthropic key, so revise can't run: set ANTHROPIC_API_KEY, or add anthropic_api_key to ${credentialsPath(deps)}. Or have an assistant revise the ${instead} --from <its reply file>.`);
    }
    return key;
}
/** A revision's LLM call, with its transcript under the revision's start time. */
async function revisionAsk(workspaceDir, deps, key, call) {
    const config = (await readConfig(deps)) ?? configSchema.parse({ format: CONFIG_FORMAT });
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
export function draftSections(checked, persona, prose, force) {
    const intro = persona.intro ? introTarget(checked) : undefined;
    const all = [
        ...(intro ? [intro] : []),
        ...checked.ranking.entries
            .filter((e) => e.kind === "team")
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
export function leaveOutEdited(checked, prose, targets, force, which) {
    const edited = force ? [] : editedSections(checked, prose, targets);
    if (targets.length > 0 && edited.length === targets.length) {
        throw new RevisionRefusal(`The pundit has edited every section ${which} since the tool wrote it, so there's nothing to revise. Run revise draft again with --force to revise them anyway.`);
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
export function editedSections(checked, prose, targets) {
    const { league, week, stakes, ranking } = checked;
    const inProgress = ranking.meta.in_progress_week;
    const builds = [
        draftData(league, week, stakes, inProgress),
        draftData(league, week, undefined, inProgress),
    ];
    const plain = (text) => stripTags(text).trim();
    return targets.filter((t) => {
        const wrote = t.section === "intro"
            ? prose.intro || undefined
            : prose.blurbs[t.section];
        const tool = wrote !== undefined
            ? [wrote]
            : builds.map((data) => t.section === "intro"
                ? data.intro
                : (data.teams[t.section]?.statLine ?? ""));
        return !tool.some((text) => plain(text) === plain(t.text));
    });
}
/** What a revision of the whole draft is sent: each asked section's text, the instruction and the draft's order. */
export function draftRevisionRequest(checked, asked, instruction) {
    return {
        sections: asked.map((t) => ({ section: t.section, text: t.text })),
        ...(instruction !== undefined && { instruction }),
        order: checked.order,
        baseline: checked.baseline !== undefined,
    };
}
/**
 * A revision of the whole draft through the LLM gate, section by section,
 * with up to `GATE_RETRIES` retries of the failing sections alone. A decline
 * or a stop on the first call ends it; on a retry, it ends the retries,
 * keeping the sections that passed.
 */
async function gatedDraftRevision(ctx, names, req, ask) {
    const passed = new Map();
    let failed = [];
    for (let call = 0; call <= GATE_RETRIES; call++) {
        const first = call === 0;
        let reply;
        try {
            reply = await ask(DRAFT_REVISION_SYSTEM, first
                ? draftRevisionPrompt(ctx, req)
                : draftRevisionRetryPrompt(ctx, req, failed));
        }
        catch (err) {
            if (!(err instanceof LlmStopped))
                throw err;
            if (first)
                return { stopped: err.message };
            return { passed, failed, ended: { stopped: err.message } };
        }
        const pending = first
            ? req.sections.map((s) => s.section)
            : failed.map((f) => f.key);
        const read = readDraftRevision(reply, pending);
        if ("declined" in read) {
            if (first)
                return read;
            return { passed, failed, ended: read };
        }
        const graded = gradedSections(ctx, names, req.order, pending.map((section) => [section, read.texts.get(section) ?? ""]));
        for (const [section, text] of graded.passed)
            passed.set(section, text);
        failed = graded.failed;
        if (failed.length === 0)
            break;
    }
    return { passed, failed };
}
/**
 * Each section's revised text through the LLM gate once, against the
 * draft's order (`gradedSection`): the ones that passed, and those that
 * failed, in the order given.
 */
export function gradedSections(ctx, names, order, sections) {
    const passed = new Map();
    const failed = [];
    for (const [section, text] of sections) {
        const graded = gradedSection(ctx, names, { section, order }, text);
        if ("failed" in graded)
            failed.push(graded.failed);
        else
            passed.set(section, graded.text);
    }
    return { passed, failed };
}
/**
 * Shows the pundit every section of a revision of the whole draft that passed
 * with a change, and the sections left as they were, and, when they accept
 * (`yes`, or `confirm` answering true), writes all of the changes, into the
 * draft and the LLM prose file as `by`'s. With no change, nothing is asked.
 */
export async function confirmAndWriteDraft(workspaceDir, opts, p) {
    const writes = p.asked.flatMap((target) => {
        const text = p.passed.get(target.section);
        return text !== undefined && text !== target.text ? [{ target, text }] : [];
    });
    const revision = {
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
    if (!yes)
        return { scope: "draft", outcome: "rejected", ...revision };
    await refuseChangedMeanwhile(p.checked, p.by);
    await writeSections(p.checked, p.prose, writes, p.by, RevisionRefusal, "nothing was revised");
    const written = await checkDraft(workspaceDir);
    const kept = (p.kept ?? []).filter((f) => writes.some((w) => w.target.section === f.key));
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
async function refuseChangedMeanwhile(checked, by) {
    const now = await readFile(checked.path, "utf8");
    if (now !== checked.text) {
        throw new RevisionRefusal(`${checked.stem}.md changed while the revision waited, so it was left as it is. ${by === "provider" ? "Run revise again to revise the draft as it is now." : "Run revise --from again to write it into the draft as it is now."}`);
    }
}
/**
 * Writes each section's text into the draft, from the end of the file back
 * so each target's place still holds, and into the LLM prose file as `by`'s:
 * the prose file first, put back if the draft can't be written, so neither
 * holds text the other doesn't. A write that fails is refused with
 * `Refusal`, saying `unmade`: "nothing was handed in".
 */
export async function writeSections(checked, prose, sections, by, Refusal, unmade) {
    let drafted = checked.text;
    for (const s of [...sections].sort((a, b) => b.target.start - a.target.start)) {
        drafted = withSection(drafted, s.target, s.text);
    }
    const unwritten = (path) => (err) => {
        throw new Refusal(`Couldn't write ${path}, so ${unmade}: ${err.message}`);
    };
    await prose
        .write(sections.map((s) => [s.target.section, s.text]), by)
        .catch(unwritten(prose.path));
    await writeWorkspaceFile(checked.path, drafted).catch(async (err) => {
        await prose.restore();
        unwritten(checked.path)(err);
    });
}
/** Calls `onWarnings` with each batch of warnings that has any. */
export function warner(onWarnings) {
    return (more) => {
        if (more.length > 0)
            onWarnings?.(more);
    };
}
/**
 * Refuses, with `Refusal`, a latest draft of `week` when the last complete
 * snapshot on disk has a newer scored week, so nothing written for an
 * assistant or a revision goes into an older week's draft. Nothing is fetched.
 */
export async function refuseOlderDraft(workspaceDir, week, Refusal) {
    const last = await lastCompleteSnapshot(await readWorkspace(workspaceDir));
    const scored = last?.league.lastScoredWeek;
    if (scored !== undefined && scored > week) {
        throw new Refusal(`The latest draft is week ${week}, but week ${scored} is scored. Run \`lazy-pundit draft\` for week ${scored} first.`);
    }
}
/**
 * The latest draft, checked without auto-tags, and the section `target`
 * names in it, after every refusal a revision makes before its key: a
 * `{local}`, week 0, a draft older than the last scored week on disk, a
 * target naming no team or two, and an intro the
 * recorded persona turns off or the draft lacks.
 */
export async function revisionTarget(workspaceDir, target, warn) {
    const draft = await revisionDraft(workspaceDir, warn);
    const { checked, names, persona } = draft;
    return { ...draft, target: targetOf(checked, names, persona, target) };
}
/**
 * The latest draft, checked without auto-tags, after every refusal a
 * revision of it makes whatever its target: a `{local}`, week 0, and a draft
 * older than the last scored week on disk.
 */
export async function revisionDraft(workspaceDir, warn) {
    const checked = await checkDraft(workspaceDir, { autoTag: false });
    refuseLocal(checked.lore);
    warn(checked.warnings);
    if (checked.week === 0) {
        throw new RevisionRefusal("A preseason draft takes no LLM text, so revise can't be used until week 1 is scored.");
    }
    await refuseOlderDraft(workspaceDir, checked.week, RevisionRefusal);
    // The clashes are in checked.warnings already.
    const names = validatorNames(checked.lore, checked.league, checked.handles, checked.stakes, () => { });
    const persona = personaFromRecord(checked.ranking.meta.persona);
    return { checked, names, persona };
}
/** What a revision of `target` is sent: its text, the instruction and the draft's order. */
export function revisionRequest(checked, target, instruction) {
    return {
        section: target.section,
        text: target.text,
        instruction,
        order: checked.order,
        baseline: checked.baseline !== undefined,
    };
}
/**
 * Shows the pundit a passing revision and, when they accept (`yes`, or
 * `confirm` answering true), writes it into the draft and the LLM prose file
 * as `by`'s. A draft saved while the pundit decided is left as it is.
 */
export async function confirmAndWrite(workspaceDir, opts, passed) {
    const { checked, target, text } = passed;
    const change = {
        section: target.section,
        what: target.what,
        before: target.text,
        after: text,
    };
    const yes = opts.yes === true || ((await opts.confirm?.(change)) ?? false);
    if (!yes)
        return { outcome: "rejected", ...change };
    await refuseChangedMeanwhile(checked, passed.by);
    await writeWorkspaceFile(checked.path, withSection(checked.text, target, text));
    await passed.prose.write([[target.section, text]], passed.by);
    const { problems } = await checkDraft(workspaceDir);
    return { outcome: "accepted", ...change, path: checked.path, problems };
}
/**
 * A revision reply through the LLM gate once, against the draft's order: its
 * text when it passes, its decline, or the section that failed (empty when
 * the reply has no section for it).
 */
export function gradedRevision(ctx, names, req, reply) {
    const read = readRevision(reply, req.section);
    if ("declined" in read)
        return read;
    return gradedSection(ctx, names, req, read.text);
}
/**
 * A section's revised text through the LLM gate once, against the draft's
 * order: the text when it passes, or the section that failed (empty when the
 * reply has no text for it).
 */
export function gradedSection(ctx, names, req, text) {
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
/**
 * The draft context of a checked draft: its own evidence and in-progress
 * week, with `persona`, and lore and stakes as they are now. `names` are the
 * validator's names for the draft.
 */
export async function checkedContext(checked, names, persona) {
    const { league, week } = checked;
    const sent = sentLore(checked.lore, league, checked.handles);
    const stakes = sentStakes(checked.stakes, league, week);
    const ctx = draftContext(league, {
        week,
        ...(checked.ranking.meta.in_progress_week !== undefined && {
            inProgressWeek: checked.ranking.meta.in_progress_week,
        }),
        evidence: checked.evidence,
    }, persona, sent.lore, stakes, await lastBlurbs(checked.dir, week), await recentLore(checked.dir, week, names.sections.lore));
    return {
        ctx,
        names: gateNames(names, sent.lore, stakes),
        warnings: sent.warnings,
    };
}
/**
 * The section the target names: `intro` in any case, or a team's (see
 * `targetEntry`). The intro is refused when the draft's persona turns it
 * off, or the draft has no intro section.
 */
function targetOf(checked, names, persona, target) {
    const file = `${checked.stem}.md`;
    if (target.trim().toLowerCase() !== "intro") {
        return teamTarget(checked, targetEntry(checked, names, target, RevisionRefusal));
    }
    if (!persona.intro) {
        throw new RevisionRefusal(`${file} was drafted with a persona that turns the week intro off, so it has no intro to revise.`);
    }
    const intro = introTarget(checked);
    if (!intro) {
        throw new RevisionRefusal(`${file} has no intro section, so there's nothing to revise: add a "## Intro {intro}" heading with a line under it, above the first team or group, then run revise intro again.`);
    }
    return intro;
}
/** A team's section in the draft, as a target. */
export function teamTarget(checked, entry) {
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
/**
 * The draft's intro section less its correction lines, which are held, or
 * undefined when the draft has none.
 */
export function introTarget(checked) {
    const { intro, introStart } = checked.ranking;
    if (intro === undefined || introStart === undefined)
        return undefined;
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
export function targetEntry(checked, names, target, Refusal) {
    const teams = checked.ranking.entries.filter((e) => e.kind === "team");
    const wanted = target.trim();
    const file = `${checked.stem}.md`;
    const none = new Refusal(`No team in ${file} matches "${target}": use a team's name, a nickname or its place, 1 to ${teams.length}.`);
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
        throw new Refusal(`"${target}" matches ${hits.length} teams in ${file}: ${list(hits.map((e) => teamName(e.team)))}. Name one by its team name or place.`);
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
        const graded = gradedRevision(ctx, names, req, reply);
        if (!("failed" in graded))
            return graded;
        failed = graded.failed;
    }
    return { failed: failed };
}
/**
 * The draft's text with one section replaced by its held lines, then the
 * revision, nothing else changed.
 */
export function withSection(text, target, revised) {
    const body = [...target.held, revised].join("\n");
    // An empty section's heading is followed straight by the next section.
    const written = target.length > 0 ? body : `${body}\n`;
    return (text.slice(0, target.start) +
        written +
        text.slice(target.start + target.length));
}
/**
 * The draft's LLM prose file, read before any LLM call so a damaged one
 * stops the revision or hand-in before anything is written, and how to write
 * it with new sections: under the draft's `created_at`, replacing each
 * section's earlier LLM text. A file of another draft, or none, is replaced
 * by one holding the new sections alone. `restore` puts back the file as it
 * was read, or removes it when there was none.
 */
export async function llmProseFile(checked) {
    const file = `${checked.stem}.llm.md`;
    const path = join(checked.dir, file);
    const createdAt = checked.ranking.meta.created_at;
    const text = await readFile(path, "utf8").catch((err) => {
        if (err.code === "ENOENT")
            return undefined;
        throw err;
    });
    const earlier = text === undefined ? undefined : parseLlmProseFile(file, text);
    const same = earlier?.createdAt === createdAt;
    const prose = same ? earlier.prose : { intro: "", blurbs: {} };
    const byAssistant = same ? earlier.assistant : [];
    return {
        path,
        /** The sections the LLM wrote for this draft: none from another draft's file. */
        prose,
        /** Which of `prose`'s sections an assistant wrote; the LLM provider wrote the rest. */
        byAssistant,
        restore: () => text === undefined
            ? rm(path, { force: true })
            : writeWorkspaceFile(path, text),
        /** Writes `sections` as written by the LLM provider or an assistant. */
        write: (sections, by) => {
            const written = { ...prose, blurbs: { ...prose.blurbs } };
            const assistant = new Set(byAssistant);
            for (const [section, text] of sections) {
                if (section === "intro")
                    written.intro = text;
                else
                    written.blurbs[section] = text;
                if (by === "assistant")
                    assistant.add(section);
                else
                    assistant.delete(section);
            }
            return writeWorkspaceFile(path, renderLlmProseFile({
                season: checked.ranking.meta.season,
                week: checked.week,
                created_at: createdAt,
                assistant: [...assistant],
            }, checked.league, written));
        },
    };
}
//# sourceMappingURL=revise.js.map