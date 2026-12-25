import { readFile } from "node:fs/promises";
import { checkDraft, withGateFailures, } from "./check.js";
import { list } from "./evidence-pack.js";
import { gate } from "./llm-gate.js";
import { refuseLocal, validatorNames } from "./lore.js";
import { personaFromRecord } from "./persona.js";
import { FIRST_DRAFT_SYSTEM, firstDraftPrompt, SECTION, sectionsToRewrite, } from "./prompt.js";
import { checkedContext, confirmAndWrite, confirmAndWriteDraft, draftRevisionRequest, draftSections, editedSections, gradedRevision, gradedSections, introTarget, leaveOutEdited, llmProseFile, refuseOlderDraft, revisionDraft, revisionRequest, revisionTarget, teamTarget, warner, writeSections, } from "./revise.js";
import { DRAFT_REVISION_SYSTEM, draftRevisionPrompt, REVISION_SYSTEM, readDraftRevision, revisionComplaints, revisionPrompt, sectionsToReviseAgain, } from "./revision-prompt.js";
/** What an assistant can't be given or hand in, refused before anything is printed or written. */
export class AssistantRefusal extends Error {
    name = "AssistantRefusal";
}
/**
 * The first-draft instructions and prompt for the latest draft, the same the
 * LLM provider would be sent for it, with lore as it is now, for an assistant
 * to write a hand-in from.
 */
export async function assistantPrompt(workspaceDir, opts = {}) {
    const { ctx } = await assistantContext(workspaceDir, opts);
    return { system: FIRST_DRAFT_SYSTEM, prompt: firstDraftPrompt(ctx) };
}
/** A hand-in retry's first line, in place of the first-draft prompt. */
const HAND_IN_POINTER = "The rules, evidence and reply format are as in the prompt you were given, which `lazy-pundit prompt` prints again.";
/** A whole-draft revision hand-in retry's first line, in place of its prompt. */
const DRAFT_REVISION_POINTER = 'The instruction, rules, evidence and reply format are as in the revision prompt you were given; `lazy-pundit revise draft "<instruction>" --prompt` prints them again.';
/**
 * Writes an assistant's reply, in the first-draft reply format, into the
 * latest draft: each section through the LLM gate against lore as it is
 * now, then into the draft with its tags, and into the LLM prose file as the
 * assistant's. A section that fails the gate isn't written: the result has
 * the retry prompt for it, unless `keep` writes it with a gate failure on
 * each fault. A section the reply doesn't name stays as it was. A section the
 * pundit has edited since the tool wrote it refuses the whole hand-in, unless
 * `force`. No LLM provider is called, so nothing is spent and no LLM
 * transcript is written.
 */
export async function handIn(workspaceDir, file, opts = {}) {
    const { checked, ctx, names } = await assistantContext(workspaceDir, opts);
    const read = readHandIn(await readReply(file, "nothing was handed in"), checked, ctx);
    if ("faults" in read) {
        throw new AssistantRefusal(`${file} can't be handed in, so nothing was written:\n${read.faults.join("\n")}`);
    }
    const prose = await llmProseFile(checked);
    const sections = [...read.sections].sort((a, b) => a.target.start - b.target.start);
    if (!opts.force)
        refuseEdited(checked, prose.prose, sections);
    const gated = sections.map((s) => ({
        ...s,
        faults: gate(ctx, names, s.key, s.text),
    }));
    const failed = gated.flatMap((s) => (s.faults ? [s.faults] : []));
    const toWrite = opts.keep ? gated : gated.filter((s) => !s.faults);
    const retry = failed.length > 0 && !opts.keep
        ? {
            prompt: [HAND_IN_POINTER, "", sectionsToRewrite(ctx, failed)].join("\n"),
            what: gated.filter((s) => s.faults).map((s) => s.target.what),
        }
        : undefined;
    if (toWrite.length === 0) {
        const { problems } = await checkDraft(workspaceDir);
        return { path: checked.path, sections: [], problems, retry };
    }
    await writeSections(checked, prose, toWrite, "assistant", AssistantRefusal, "nothing was handed in");
    const written = await checkDraft(workspaceDir);
    return {
        path: checked.path,
        sections: toWrite.map((s) => s.key),
        problems: opts.keep ? withGateFailures(written, failed) : written.problems,
        retry,
    };
}
/**
 * Refuses the hand-in when a section it names, in draft order, has changed
 * since the tool last wrote it (`editedSections`).
 */
function refuseEdited(checked, prose, sections) {
    const edited = editedSections(checked, prose, sections.map((s) => s.target)).map((t) => t.what);
    if (edited.length === 0)
        return;
    const one = edited.length === 1;
    throw new AssistantRefusal(`The pundit has edited ${list(edited)} since the tool wrote ${one ? "it" : "them"}, so nothing was handed in. Hand ${one ? "it" : "them"} in again with --force to write over ${one ? "it" : "them"}.`);
}
/**
 * Reads a hand-in strictly, since the assistant can be asked again: every
 * line belongs to a `## {intro}` or `## {team=<team id>}` section, each
 * naming a section the draft has, once, with text under it. Each fault is a
 * line naming the reply's line.
 */
function readHandIn(text, checked, ctx) {
    const file = `${checked.stem}.md`;
    const teams = new Map(checked.ranking.entries
        .filter((e) => e.kind === "team")
        .map((e) => [e.team, e]));
    const faults = [];
    const fault = (line, text) => faults.push({ line, text });
    const read = [];
    const firstAt = new Map();
    let strayText = false;
    text.split("\n").forEach((raw, i) => {
        const line = i + 1;
        const heading = SECTION.exec(raw.trim());
        if (!heading) {
            if (raw.trim().startsWith("##")) {
                // Its text is the bad heading's, so it isn't text before a heading too.
                strayText = true;
                fault(line, `"${raw.trim()}" isn't a section heading; write ## {intro} or ## {team=<team id>}`);
            }
            else if (read.length === 0 && raw.trim()) {
                if (!strayText)
                    fault(line, "text before the first section heading");
                strayText = true;
            }
            else
                read.at(-1)?.lines.push(raw);
            return;
        }
        const key = (heading[2] ?? "intro");
        const first = firstAt.get(key);
        if (first !== undefined) {
            fault(line, `{${tagOf(key)}} comes twice, first at line ${first}`);
        }
        else
            firstAt.set(key, line);
        if (key === "intro" && !ctx.persona.intro) {
            fault(line, `${file} was drafted with a persona that turns the week intro off, so it takes no {intro}`);
        }
        else if (key === "intro" && !introTarget(checked)) {
            fault(line, `${file} has no intro section; add a "## Intro {intro}" heading with a line under it, above the first team or group, then hand in again with --force`);
        }
        else if (key !== "intro" && !teams.has(key)) {
            fault(line, `no team ${key} in ${file}`);
        }
        read.push({ key, line, lines: [] });
    });
    const sections = [];
    for (const s of read) {
        const body = s.lines.join("\n").trim();
        if (!body) {
            fault(s.line, `{${tagOf(s.key)}} has no text`);
            continue;
        }
        if (firstAt.get(s.key) !== s.line)
            continue;
        const entry = s.key === "intro" ? undefined : teams.get(s.key);
        const target = entry ? teamTarget(checked, entry) : introTarget(checked);
        if (target)
            sections.push({ key: s.key, text: body, target });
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
function tagOf(key) {
    return key === "intro" ? "intro" : `team=${key}`;
}
/**
 * The latest draft, checked without auto-tags, and its context with lore as
 * it is now and the draft's recorded persona. A `{local}` lore entry and a
 * preseason draft are refused before anything else, then a draft older than
 * the last scored week on disk.
 */
async function assistantContext(workspaceDir, opts) {
    const warn = warner(opts.onWarnings);
    const checked = await checkDraft(workspaceDir, { autoTag: false });
    refuseLocal(checked.lore);
    warn(checked.warnings);
    if (checked.week === 0) {
        throw new AssistantRefusal("A preseason draft takes no LLM text, so an assistant can't write it until week 1 is scored.");
    }
    await refuseOlderDraft(workspaceDir, checked.week, AssistantRefusal);
    // The clashes are in checked.warnings already.
    const names = validatorNames(checked.lore, checked.league, checked.handles, checked.stakes, () => { });
    const persona = personaFromRecord(checked.ranking.meta.persona);
    const context = await checkedContext(checked, names, persona);
    warn(context.warnings);
    return { ...context, checked };
}
/**
 * An assistant's reply file as text, refused when it can't be read, saying
 * what didn't happen: "nothing was handed in", or "nothing was revised".
 */
async function readReply(file, unmade) {
    return await readFile(file, "utf8").catch((err) => {
        throw new AssistantRefusal(`Can't read ${file}, so ${unmade}: ${err.code === "ENOENT" ? "it isn't there" : err.message}`);
    });
}
/**
 * The revision instructions and prompt the LLM provider would be sent for
 * `target` in the latest draft, with lore as it is now, for an assistant to
 * write a revision from. The target is refused as `revise` refuses it, but no
 * key is needed.
 */
export async function assistantRevisionPrompt(workspaceDir, opts) {
    const warn = warner(opts.onWarnings);
    const { checked, names, persona, target } = await revisionTarget(workspaceDir, opts.target, warn);
    const sent = await checkedContext(checked, names, persona);
    warn(sent.warnings);
    return {
        system: REVISION_SYSTEM,
        prompt: revisionPrompt(sent.ctx, revisionRequest(checked, target, opts.instruction)),
    };
}
/**
 * An assistant's revision reply, in the revision reply format, for `target`
 * in the latest draft: through the LLM gate once, against lore as it is now
 * and the draft's order, then shown and written only when the pundit
 * accepts, into the draft and into the LLM prose file as the assistant's. A
 * decline or a failing reply writes nothing. No LLM provider is called, so
 * nothing is spent and no LLM transcript is written.
 */
export async function assistantRevision(workspaceDir, file, opts) {
    const warn = warner(opts.onWarnings);
    const { checked, names, persona, target } = await revisionTarget(workspaceDir, opts.target, warn);
    const reply = await readReply(file, "nothing was revised");
    const sent = await checkedContext(checked, names, persona);
    warn(sent.warnings);
    const prose = await llmProseFile(checked);
    const graded = gradedRevision(sent.ctx, sent.names, { section: target.section, order: checked.order }, reply);
    const { section } = target;
    if ("declined" in graded) {
        return { outcome: "declined", section, reason: graded.declined };
    }
    if ("failed" in graded) {
        return {
            outcome: "discarded",
            section,
            complaints: revisionComplaints(graded.failed),
        };
    }
    return await confirmAndWrite(workspaceDir, opts, {
        checked,
        target,
        text: graded.text,
        prose,
        by: "assistant",
    });
}
/**
 * The instructions and prompt the LLM provider would be sent for a revision
 * of the whole latest draft, with lore as it is now, for an assistant to
 * write one from. The sections the pundit edited are left out, unless
 * `force`, with a warning naming them. No key is needed.
 */
export async function assistantDraftRevisionPrompt(workspaceDir, opts) {
    const warn = warner(opts.onWarnings);
    const { checked, names, persona } = await revisionDraft(workspaceDir, warn);
    const prose = await llmProseFile(checked);
    const { asked, edited } = draftSections(checked, persona, prose.prose, opts.force === true);
    if (edited.length > 0) {
        const them = edited.length === 1 ? "it" : "them";
        warn([
            `Left out of the prompt, as the pundit edited ${them} since the tool wrote ${them}: ${list(edited)}. Run it again with --force to include ${them}.`,
        ]);
    }
    const sent = await checkedContext(checked, names, persona);
    warn(sent.warnings);
    return {
        system: DRAFT_REVISION_SYSTEM,
        prompt: draftRevisionPrompt(sent.ctx, draftRevisionRequest(checked, asked, opts.instruction)),
    };
}
/**
 * An assistant's reply to `revise draft --prompt`, in the hand-in's reply
 * format, for the latest draft: read as strictly as a hand-in, each section
 * through the LLM gate against lore as it is now and the draft's order, then
 * every passing change shown and written, all or none, into the draft and
 * into the LLM prose file as the assistant's. A section the reply doesn't
 * name stays as it was, and one the pundit edited is left out, unless
 * `force`. A failing section isn't written: the result has the retry prompt
 * for it, unless `keep` writes its best attempt with a gate failure on each
 * fault. A `{declined}` section writes nothing. No LLM provider is called, so
 * nothing is spent and no LLM transcript is written.
 */
export async function assistantDraftRevision(workspaceDir, file, opts) {
    const warn = warner(opts.onWarnings);
    const { checked, names, persona } = await revisionDraft(workspaceDir, warn);
    const reply = await readReply(file, "nothing was revised");
    const sent = await checkedContext(checked, names, persona);
    warn(sent.warnings);
    const declined = readDraftRevision(reply, []);
    if ("declined" in declined) {
        return { scope: "draft", outcome: "declined", reason: declined.declined };
    }
    const read = readHandIn(reply, checked, sent.ctx);
    if ("faults" in read) {
        throw new AssistantRefusal(`${file} can't be read as a revision, so nothing was revised:\n${read.faults.join("\n")}`);
    }
    const prose = await llmProseFile(checked);
    const named = [...read.sections].sort((a, b) => a.target.start - b.target.start);
    const { asked: targets, edited } = leaveOutEdited(checked, prose.prose, named.map((s) => s.target), opts.force === true, `${file} names`);
    const { passed, failed } = gradedSections(sent.ctx, sent.names, checked.order, named
        .filter((s) => targets.includes(s.target))
        .map((s) => [s.key, s.text]));
    if (opts.keep)
        for (const f of failed)
            passed.set(f.key, f.text);
    const retry = failed.length > 0 && !opts.keep
        ? {
            prompt: [
                DRAFT_REVISION_POINTER,
                "",
                sectionsToReviseAgain(sent.ctx, failed),
            ].join("\n"),
            what: targets
                .filter((t) => failed.some((f) => f.key === t.section))
                .map((t) => t.what),
        }
        : undefined;
    const result = await confirmAndWriteDraft(workspaceDir, opts, {
        checked,
        prose,
        by: "assistant",
        asked: targets,
        passed,
        failed: opts.keep ? [] : failed,
        edited,
        ...(opts.keep && { kept: failed }),
    });
    return { ...result, ...(retry && { retry }) };
}
//# sourceMappingURL=assistant.js.map