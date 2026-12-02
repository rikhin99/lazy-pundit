---
name: revise
description: Revise one team's blurb, or the week intro, in a fantasy league's lazy-pundit draft, following the operator's instruction. Use when the operator asks to change, punch up or fix one blurb or the intro.
argument-hint: "<team|intro> \"<instruction>\" [league]"
---

# Revise a blurb

You write the revision; `lazy-pundit` checks it and writes it only after the operator's go-ahead. Name the team as the operator did: its name, a nickname from lore, or its place in the order (`3`). `intro` is the week intro. Add `--league <slug>` to each command when you aren't in the league's workspace.

1. Run `lazy-pundit revise <team|intro> "<instruction>" --prompt`. Its stdout is the revision instructions and then the prompt, with the instruction last. Follow them exactly as the LLM would, including the reply's format.
2. Write your reply to a file outside the workspace, such as `<temp folder>/lazy-pundit-revise-<team>.md`.
3. Run `lazy-pundit revise <team|intro> --from <file>`, with no instruction this time. With no terminal it checks the reply, shows the change, writes nothing, and ends `Not revised: with no terminal to ask in, nothing was written. Add --yes to write it.`
4. Show the operator the change. Only on their yes, run `lazy-pundit revise <team|intro> --from <file> --yes`.

Stop and show the output, writing nothing more, when:

- **The revision fails the check** (`The revision failed the check, so it was discarded and the draft is unchanged:`): show the complaints. Don't write another revision unless the operator asks for one.
- **You declined** the instruction, as the prompt says to when it asks for a stat the evidence doesn't hold: `The assistant declined: <reason>` and `Nothing was written.`
- **The draft is behind** (`The latest draft is week M, but week N is scored`): show it and stop. Don't run `draft`.
- Any other refusal.

After a written revision, run `lazy-pundit check` so the operator sees the draft's problems as they stand.
