/** A ticket as `gh issue view <n> --json title,body,comments` replies. */
export interface TicketView {
  title: string;
  body: string;
  comments: { body: string }[];
}

/**
 * A ticket as `ticket-workflow.md`'s step 1 reads it, one line or block after
 * another. With an Agent Brief comment (the last, if there are two): the
 * title, the body up to its first `## Input from` section, which the brief
 * supersedes, then the brief and every comment after it. Without one: the
 * title, the whole body and every comment, for triage.
 */
export function ticketText({ title, body, comments }: TicketView): string {
  const bodies = comments.map((c) => c.body);
  const brief = bodies.findLastIndex((b) => b.includes("## Agent Brief"));
  const parts =
    brief === -1
      ? [title, body, ...bodies]
      : [title, body.split("## Input from")[0], ...bodies.slice(brief)];
  return parts.map((p) => `${p}\n`).join("");
}
