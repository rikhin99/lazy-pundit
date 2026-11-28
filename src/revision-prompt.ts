import type { DraftContext } from "./draft-context.ts";
import type { TeamId } from "./league.ts";
import type { FailedSection } from "./llm-gate.ts";
import {
  claimRules,
  complaints,
  promptHead,
  READING_THE_EVIDENCE,
  teamBlocks,
} from "./prompt.ts";
import type { OrderEvidence } from "./validator/types.ts";

/**
 * The standing instructions for a revision: one section revised to the
 * pundit's instruction, under the first draft's claim rules, with the order
 * citable and room to decline.
 */
export const REVISION_SYSTEM = `You revise one team's blurb in a fantasy football league's weekly power ranking, following the instruction of the pundit who edits it and publishes it to the league's group chat.

${claimRules("place, move and group are the team's order evidence: its place in this power ranking as the pundit has it now, the places it moved since the last published ranking (new when there's no place to compare), and the tier heading it sits under. Cite them like any stat: [takes over #1]{ev=place}, [up 3 spots]{ev=move}.")}

The pundit's instruction
- Follow it, within these rules and the persona: whatever it asks, keep to the persona's swearing, teasing and formality.
- A fact from the instruction that isn't a stat (a nickname, something said in the group chat, an off-field event) may be stated as given, untagged.
- A stat-shaped fact the instruction asks for that the evidence lacks is declined, never written: a number, result or record the evidence doesn't hold, a playoff claim for a team with no playoffs ID, or a prize or fine when the Stakes part says bragging rights only.
- Drop a loose playoff phrase such as "playoff lock" or "on the bubble", even when the instruction asks for it.
- Drop a {lore=…} tag for a section the prompt doesn't hold, with the fact it carries.

${READING_THE_EVIDENCE}

Reply format
Reply with nothing but one of these, a heading line then its text:
## {team=<team id>}
<the revised blurb>
## {declined}
<one sentence for the pundit on why, naming what the evidence lacks>`;

/** What a revision is of: the team, its blurb as the file has it, and the ask. */
export interface RevisionRequest {
  team: TeamId;
  /** The blurb as it stands in the draft, tags included. */
  text: string;
  instruction: string;
  /** Each team's order evidence in the draft as it stands. */
  order: Record<TeamId, OrderEvidence>;
  /** Whether a ranking was published before, to measure movement from. */
  baseline: boolean;
}

/** The material for one revision: the first draft's, the order, the section and the instruction. */
export function revisionPrompt(
  ctx: DraftContext,
  req: RevisionRequest,
): string {
  const name = ctx.teams.find((t) => t.id === req.team)?.name ?? req.team;
  return [
    ...promptHead(
      ctx,
      // One section, and the pundit may want it to open some other way.
      (_, unit) =>
        `Open the section with its best line, since the shared graphics show only the first ${unit}, unless the pundit's instruction says otherwise. The best line is often a stat or a result, not a lore line.`,
    ),
    "## Teams",
    req.baseline
      ? "Each team's place, move and group are from the pundit's order as it stands."
      : "Each team's place and group are from the pundit's order as it stands. No ranking was published before this one, so every team's move is new.",
    "",
    teamBlocks(ctx, orderItems(req.order)),
    "",
    "## Section to revise",
    `### ${name} (team id ${req.team}), section {team=${req.team}}`,
    "It reads:",
    req.text || "(nothing yet)",
    "",
    "## The pundit's instruction",
    req.instruction,
  ].join("\n");
}

/**
 * A retry after the LLM gate: the revision's material again, then the
 * revision as written with the validator's complaints.
 */
export function revisionRetryPrompt(
  ctx: DraftContext,
  req: RevisionRequest,
  failed: FailedSection,
): string {
  return [
    revisionPrompt(ctx, req),
    "",
    "## Your revision",
    "You wrote:",
    failed.text || "(no {team=…} section)",
    "The check found:",
    ...revisionComplaints(failed).map((c) => `- ${c}`),
    "Revise it again so every claim is cited and matches its evidence, keeping to the instruction and the persona, or decline.",
  ].join("\n");
}

/** A failed revision's complaints, as the LLM is told them on a retry. */
export function revisionComplaints(failed: FailedSection): string[] {
  return failed.text ? complaints(failed) : [NO_SECTION];
}

/** The complaint for a reply holding neither a revised blurb nor a decline. */
const NO_SECTION =
  "the reply held no {team=…} section and no {declined} section";

/** A revision reply: the revised blurb (empty when none), or the decline's reason. */
export type RevisionReply = { text: string } | { declined: string };

const HEADING = /^##\s*\{(declined|team=([^}\s]+))\}\s*$/;

/**
 * Reads a revision reply. The first `{declined}` or `{team=<the team>}`
 * section counts; a heading for another team ends the one before it and is
 * dropped.
 */
export function readRevision(text: string, team: TeamId): RevisionReply {
  const sections: { key: string; lines: string[] }[] = [];
  for (const line of text.split("\n")) {
    const heading = HEADING.exec(line.trim());
    if (heading) sections.push({ key: heading[2] ?? "declined", lines: [] });
    else sections.at(-1)?.lines.push(line);
  }
  for (const { key, lines } of sections) {
    const body = lines.join("\n").trim();
    if (!body) continue;
    if (key === "declined") return { declined: body };
    if (key === team) return { text: body };
  }
  return { text: "" };
}

/** Each team's order evidence as the evidence lines a prompt lists. */
function orderItems(
  order: Record<TeamId, OrderEvidence>,
): Partial<Record<TeamId, Record<string, string | number>>> {
  return Object.fromEntries(
    Object.entries(order).map(([team, o]) => [
      team,
      {
        place: o.place,
        move: o.move ?? "new",
        ...(o.group ? { group: o.group } : {}),
      },
    ]),
  );
}
