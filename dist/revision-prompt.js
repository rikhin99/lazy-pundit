import { claimRules, complaints, promptHead, READING_THE_EVIDENCE, teamBlocks, } from "./prompt.js";
/**
 * The standing instructions for a revision, opening with what it revises and
 * ending with its reply format: the first draft's claim rules with the order
 * citable, the pundit's instruction's rules and room to decline.
 */
function revisionSystem(opening, replyFormat) {
    return `${opening}

${claimRules("place, move and group are a team's order evidence: its place in this power ranking as the pundit has it now, the places it moved since the last published ranking (new when there's no place to compare), and the tier heading it sits under. Cite them like any stat: [takes over #1]{ev=place}, [up 3 spots]{ev=move}, [down 1 spot]{ev=move}, [holds steady]{ev=move}.")}

The pundit's instruction
- Follow it, within these rules and the persona: whatever it asks, keep to the persona's swearing, teasing and formality.
- A fact from the instruction that isn't a stat (a nickname, something said in the group chat, an off-field event) may be stated as given, untagged.
- A stat-shaped fact the instruction asks for that the evidence lacks is declined, never written: a number, result or record the evidence doesn't hold, a playoff claim for a team with no playoffs ID, or a prize or fine when the Stakes part says bragging rights only.
- Drop a loose playoff phrase such as "playoff lock" or "on the bubble", even when the instruction asks for it.
- Drop a {lore=…} tag for a section the prompt doesn't hold, with the fact it carries.

${READING_THE_EVIDENCE}

Reply format
${replyFormat}`;
}
/** The standing instructions for a revision of one section. */
export const REVISION_SYSTEM = revisionSystem("You revise one section of a fantasy football league's weekly power ranking, a team's blurb or the week intro about the whole league, following the instruction of the pundit who edits it and publishes it to the league's group chat.", `Reply with nothing but one of these, a heading line then its text:
## {team=<team id>}
<the revised blurb, for a team's blurb>
## {intro}
<the revised week intro, for the intro>
## {declined}
<one sentence for the pundit on why, naming what the evidence lacks>`);
/**
 * The standing instructions for a revision of the whole draft: every section
 * the prompt lists revised to one instruction, or the whole of it declined.
 */
export const DRAFT_REVISION_SYSTEM = revisionSystem("You revise a fantasy football league's weekly power ranking as a whole, the week intro about the whole league and each team's blurb that the prompt lists, to one instruction of the pundit who edits it and publishes it to the league's group chat.", `Reply with nothing but each section the prompt asks you to revise, in its order, a heading line then its text:
## {intro}
<the revised week intro>
## {team=<team id>}
<the revised blurb, one section for each team>
Or, to decline the whole revision, reply with nothing but:
## {declined}
<one sentence for the pundit on why, naming what the evidence lacks>`);
/** The material for one revision: the first draft's, the order, the section and the instruction. */
export function revisionPrompt(ctx, req) {
    return revisionMaterial(ctx, req, "## Section to revise", [req]);
}
/** The material for a revision of the whole draft: every section it asks for, and the one instruction. */
export function draftRevisionPrompt(ctx, req) {
    return revisionMaterial(ctx, req, "## Sections to revise", req.sections);
}
/**
 * A retry of a revision of the whole draft: its material again with only the
 * failing sections to revise, then the sections to revise again.
 */
export function draftRevisionRetryPrompt(ctx, req, failing) {
    // Only the failing sections are asked for again, so a reply of every
    // section the prompt lists is the retry alone.
    const again = {
        ...req,
        sections: req.sections.filter((s) => failing.some((f) => f.key === s.section)),
    };
    return [
        draftRevisionPrompt(ctx, again),
        "",
        sectionsToReviseAgain(ctx, failing),
    ].join("\n");
}
/**
 * A revision retry's rewrite part: each failing section as it was revised
 * with the validator's complaints, asking for those sections alone.
 */
export function sectionsToReviseAgain(ctx, failing) {
    const sections = failing.map((f) => [
        sectionHeading(ctx, f.key),
        "You wrote:",
        f.text || `(no ${tagOf(f.key)} section)`,
        "The check found:",
        ...revisionComplaints(f).map((c) => `- ${c}`),
    ].join("\n"));
    return [
        "## Sections to revise again",
        "Your revision's other sections passed the check. These didn't. Revise each one again so every claim is cited and matches its evidence, keeping to the instruction and the persona, and reply with only these sections in the reply format.",
        "",
        sections.join("\n\n"),
    ].join("\n");
}
/**
 * A revision's material: the first draft's, the order, each section under
 * `heading` as it reads now, and the instruction.
 */
function revisionMaterial(ctx, req, heading, sections) {
    const one = sections.length === 1;
    return [
        ...promptHead(ctx, 
        // The pundit may want a section to open some other way.
        (_, unit) => `Open ${one ? "the section" : "each section"} with its best line, since the shared graphics show only the first ${unit}, unless the pundit's instruction says otherwise. The best line is often a stat or a result, not a lore line.`, "this week calls back to one on purpose, or the pundit's instruction asks for it"),
        "## Teams",
        req.baseline
            ? "Each team's place, move and group are from the pundit's order as it stands."
            : "Each team's place and group are from the pundit's order as it stands. No ranking was published before this one, so every team's move is new.",
        "",
        teamBlocks(ctx, orderItems(req.order)),
        "",
        heading,
        sections
            .map((s) => [
            sectionHeading(ctx, s.section),
            "It reads:",
            s.text || "(nothing yet)",
        ].join("\n"))
            .join("\n\n"),
        "",
        "## The pundit's instruction",
        ...(ctx.lore.offLimits.length > 0
            ? [
                "An instruction that asks for an off-limits topic is declined: reply with {declined}, naming the topic.",
            ]
            : []),
        req.instruction,
    ].join("\n");
}
/** The section's heading in a revision prompt, with the tag its reply goes under. */
function sectionHeading(ctx, section) {
    if (section === "intro")
        return "### Week intro, section {intro}";
    const name = ctx.teams.find((t) => t.id === section)?.name ?? section;
    return `### ${name} (team id ${section}), section {team=${section}}`;
}
/** The tag a reply's section for `section` has, as a complaint names it. */
function tagOf(section) {
    return section === "intro" ? "{intro}" : "{team=…}";
}
/**
 * A retry after the LLM gate: the revision's material again, then the
 * revision as written with the validator's complaints.
 */
export function revisionRetryPrompt(ctx, req, failed) {
    return [
        revisionPrompt(ctx, req),
        "",
        "## Your revision",
        "You wrote:",
        failed.text || `(no ${tagOf(req.section)} section)`,
        "The check found:",
        ...revisionComplaints(failed).map((c) => `- ${c}`),
        "Revise it again so every claim is cited and matches its evidence, keeping to the instruction and the persona, or decline.",
    ].join("\n");
}
/** A failed revision's complaints, as the LLM is told them on a retry. */
export function revisionComplaints(failed) {
    return failed.text
        ? complaints(failed)
        : [
            `the reply held no ${tagOf(failed.key)} section and no {declined} section`,
        ];
}
const HEADING = /^##\s*\{(declined|intro|team=([^}\s]+))\}\s*$/;
/**
 * Reads a revision reply. The first `{declined}` section, or the first for
 * the section revised, counts; a heading for another section ends the one
 * before it and is dropped.
 */
export function readRevision(text, section) {
    for (const { key, body } of replySections(text)) {
        if (key === "declined")
            return { declined: body };
        if (key === section)
            return { text: body };
    }
    return { text: "" };
}
/**
 * Reads a reply to a revision of the whole draft. A `{declined}` section
 * declines all of it; otherwise the first section for each of `sections`
 * counts, and a heading for any other section ends the one before it and is
 * dropped.
 */
export function readDraftRevision(text, sections) {
    const texts = new Map();
    for (const { key, body } of replySections(text)) {
        if (key === "declined")
            return { declined: body };
        const wanted = sections.find((s) => s === key);
        if (wanted !== undefined && !texts.has(wanted))
            texts.set(wanted, body);
    }
    return { texts };
}
/** A revision reply's sections with text, in order: each heading's key (`declined`, `intro` or a team ID) and its text. */
function replySections(text) {
    const sections = [];
    for (const line of text.split("\n")) {
        const heading = HEADING.exec(line.trim());
        if (heading) {
            sections.push({ key: heading[2] ?? heading[1] ?? "", lines: [] });
        }
        else
            sections.at(-1)?.lines.push(line);
    }
    return sections
        .map(({ key, lines }) => ({ key, body: lines.join("\n").trim() }))
        .filter((s) => s.body);
}
/** Each team's order evidence as the evidence lines a prompt lists. */
function orderItems(order) {
    return Object.fromEntries(Object.entries(order).map(([team, o]) => [
        team,
        {
            place: o.place,
            move: o.move ?? "new",
            ...(o.group ? { group: o.group } : {}),
        },
    ]));
}
//# sourceMappingURL=revision-prompt.js.map