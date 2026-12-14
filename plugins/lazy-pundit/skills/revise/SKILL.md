---
name: revise
description: Revise one team's blurb, the week intro, or the whole draft (the intro and every blurb, to one instruction) in a fantasy league's lazy-pundit draft, following the operator's instruction. Use when the operator asks to change, punch up or fix one blurb, the intro, or every blurb at once.
argument-hint: "<team|intro|draft> \"<instruction>\" [league]"
---

# Revise a blurb, the intro or the whole draft

You write the revision; `lazy-pundit` checks it and writes it only after the operator's go-ahead. Name the team as the operator did: its name, a nickname from lore, or its place in the order (`3`). `intro` is the week intro, and `draft` is the intro and every blurb at once, for an instruction meant for all of them ("make every blurb livelier"). Add `--league <slug>` to each command when you aren't in the league's workspace. `draft` covers one league; for several, go through them one at a time.

1. Run `lazy-pundit revise <team|intro|draft> "<instruction>" --prompt`. Its stdout is the revision instructions and then the prompt, with the instruction last. Follow them exactly as the LLM would, including the reply's format. For `draft`, a warning on stderr names any section the operator edited, which the prompt leaves out; add `--force` only if the operator wants those revised too.
2. Write your reply to a file outside the workspace, such as `<temp folder>/lazy-pundit-revise-<team>.md`.
3. Run `lazy-pundit revise <team|intro|draft> --from <file>`, with no instruction this time (and `--force` if step 1 had it). With no terminal it checks the reply, shows the change, writes nothing, and ends `Not revised: with no terminal to ask in, nothing was written. Add --yes to write it.`
4. Show the operator the change. Only on their yes, run `lazy-pundit revise <team|intro|draft> --from <file> --yes`.

For `draft`, step 3 shows every change, then the sections left as they were: those failing the check (`Left as it was, failing the check:`, or `Left as they were` for several, with each one's faults) and those left out as edited. One yes writes every change shown. When a section failed, the output also holds a retry, a line pointing back to the revision prompt you were given and then only the sections to revise again, and ends on stderr with `✗ N sections failed the LLM gate, so they weren't written: …`. There's no retry prompt while the change waits on the operator (step 3), or after they turn it down. Write those sections again from the retry and the revision prompt, and hand them in the same way (`revise draft --from <file>`), at most twice. If they still fail, show the faults and ask the operator before handing them in with `--keep`, which writes each one's best attempt with a gate failure.

Stop and show the output, writing nothing more, when:

- **A one-section revision fails the check** (`The revision failed the check, so it was discarded and the draft is unchanged:`): show the complaints. Don't write another revision unless the operator asks for one.
- **You declined** the instruction, as the prompt says to when it asks for a stat the evidence doesn't hold: `The assistant declined: <reason>` and `Nothing was written.`
- **The draft is behind** (`The latest draft is week M, but week N is scored`): show it and stop. Don't run `draft`.
- Any other refusal.

After a written revision, run `lazy-pundit check` so the operator sees the draft's problems as they stand.
