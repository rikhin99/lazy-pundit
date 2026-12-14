---
name: week
description: Run a fantasy league's power ranking week with the lazy-pundit CLI, for one league, several or all of them; fetch, write the blurbs, check, and publish only after the operator's go-ahead. Use when the operator asks to do the week, the ranking or the power rankings.
argument-hint: "[league…|all]"
---

# Run the week

You run `lazy-pundit` for the operator and write the blurbs it asks for. The tool never calls you, and you never edit a draft's text yourself except through the commands below. Two rules hold throughout:

- **Ask before `--yes` or `--force`.** Show the output that asks, and pass either flag only after the operator says yes in chat, to that question. A yes to one league or one step isn't a yes to the next.
- **Stop at the end of each step that fails.** Show the command's output, say what it means, and don't work around it.

Every command runs from any folder with `--league <slug>`. The leagues are the slugs the operator named. `all` means every league in `config.yaml` (in `$XDG_CONFIG_HOME/lazy-pundit/`, else `~/.config/lazy-pundit/`), and the commands that take `--all` (`status`, `draft`, `refresh`, `check`, `publish`) get it. With no names, ask which leagues, unless the working folder is a league's workspace: then that one.

## 1. Where each league stands

Run `lazy-pundit status` (`--league <slug>` for each league, or `--all`). Each line reads:

`<slug> · <platform> · scored week N · draft week M · <prose source> · <preset> · H hard, S soft · <publish state> · data changed|data unchanged`

or `… · scored week N · no draft`, or `no snapshot` in place of the scored week. `status` fetches nothing, so its scored week is the last one on disk or the newest one an earlier `refresh` saw. `scored week N (not drafted) · draft week M` means week N is scored but has no draft yet. `<preset>` is the persona preset the draft was written in (`broadcast`, `family`, `banter` or `roast`), from the draft itself, so a change to `persona.md` shows only after the next draft.

## 2. Fetch

- A league with `no draft` or `no snapshot`: `lazy-pundit draft --league <slug>`.
- A league with a draft: `lazy-pundit refresh --league <slug>`. If it prints `week N is scored; start a week N draft`, run `lazy-pundit draft --league <slug>` for the new week. Go by that line: after it, `status` shows the same week as `scored week N (not drafted)`.
- For every league, `refresh --all`, then `draft --all` if any league has no draft or a block that says `week N is scored; start a week N draft`. `draft --all` prints `<slug>: skipped, <reason>` for a league whose draft already exists; that's fine.

Read each league's block, not only the exit code. A failed league prints `✗ <slug>: <reason>` on stderr. A league whose fetch failed but that carried on from its last snapshot gets no `✗` and exits 0: its block names the failed fetch, often an expired ESPN cookie (the fix is `lazy-pundit setup espn`, which the operator runs in a terminal). Tell the operator about each one.

Read the publish state: `published` with `data unchanged` means the week is done, so say so and leave that league out of steps 3 and 4. `published, outputs missing` is ready to publish again, which writes only its missing files. `changed since publishing` and `not published` go on.

## 3. Write the blurbs

For each league in turn, with `--league <slug>` (`prompt` and `draft --from` take no `--all`). Write for a league whose prose source is `stat lines`, and finish one you're partway through: a hand-in that left sections to rewrite makes `status` read `assistant` or mixed while those sections are still stat lines. Leave a league whose blurbs someone already wrote (the LLM, an assistant or mixed, outside this run) unless the operator asks for a new draft. Skip a week-0 draft (the preseason ranking): there's nothing to write from, and the operator orders the teams by gut.

1. Run `lazy-pundit prompt --league <slug>`. Its stdout is the instructions and the prompt: follow them exactly as the LLM would, including the reply's format.
2. Write your reply to a file outside the workspace, such as `<temp folder>/lazy-pundit-<slug>-week-N-1.md`, and run `lazy-pundit draft --league <slug> --from <file>`.
3. Exit 0: done. Exit 1 with `✗ N section(s) failed the LLM gate`: the passing sections were written, and stdout holds the retry: a line pointing back to the prompt you were given, whose rules, evidence and reply format still hold, then only the sections to rewrite, each with what the check found. Write just those sections again, following both, to a new file, and hand that in. Do this twice at most.
4. If sections still fail after the two retries, hand in the best attempt you wrote of each, judged by which faults the gate named, with `--from <file> --keep`. The tool keeps none of your earlier attempts, so the file must hold the one you choose.

When `prompt` or `draft --from` refuses instead (exit 1, nothing written):

- **Sections the pundit edited** (`draft --from` only): it names them and points to `--force`. Show the refusal and ask whether to write over them. Only on a yes, hand in again with `--force`; otherwise hand in a reply without those sections.
- **`The latest draft is week M, but week N is scored`**: run `lazy-pundit draft --league <slug>`, then start this league's step 3 again.
- **A lore entry marked `{local}`**, or anything else: show it and stop for that league.

## 4. Check and stop

Run `lazy-pundit check` (`--league <slug>` each, or `--all`). Then stop and show the operator, per league: the draft's path (`pundits/<pundit>/<season>/week-NN.md` in the workspace), the order, the intro, and the problems, hard (`✗`) first. A hard problem would put something false in front of the league. Point out a soft one worth a look, such as a moved team or a lore repeat.

The operator may now edit the draft, add lore (the `lore` skill) or have a blurb revised (the `revise` skill). Run `check` again after any of those. Then offer a review (step 5) of each league's order and blurbs.

## 5. Review the order and blurbs

When the operator takes the offer, or asks you to review the drafts ("check each of them and make any updates to the order or blurbs"), go through the leagues one at a time:

1. Run `lazy-pundit table --league <slug>` (piped, it prints) and read the draft.
2. Propose, as one list:
   - **Moves**: each with the team, its place now, the new place, and a reason from the data: `table`'s power score, standings rank or all-play record, this week's result, a streak. Never from taste alone.
   - **Blurb fixes**: each with the team (or the intro), what's wrong, and the instruction you'd give `revise`.
   - **A punch-up**, only when the operator asked for one or every blurb has the same fault: one instruction for the whole draft ("make every blurb livelier"), through `revise draft`.

   When nothing is worth changing, say "no changes" for that league rather than inventing some.
3. Get one go-ahead for the league's list. The operator may drop items; apply only what's left.
4. Apply, in this order:
   - Each move: `lazy-pundit move <team> <place> --league <slug>`. Name the team by its name or place as `table` shows it now, since each move shifts the places after it. A move goes first, so every place a revision cites matches the final order.
   - Each blurb fix: the `revise` skill's assistant path for that team or `intro` (`--prompt`, then `--from`, then `--from --yes` after the operator's yes to the change it shows). Unlike the first draft's prompt, which forbids talk of the order, a revision's prompt carries each team's `place`, `move` and `group`, so a fix can cite a move it just made ("loses the top spot", cited `{ev=place}`) with no lore or week note behind it.
   - A punch-up: the `revise` skill with `draft` as its target, the same way. It leaves out sections the operator edited and names them; pass `--force` only after the operator's go-ahead for those.

   Never edit `week-NN.md` yourself: moving or rewriting a section goes through `move` and `revise`.
5. Run `lazy-pundit check --league <slug>` again and show what changed: the new order, each moved team (`check` lists it as a soft problem with its starting place and its place now), and any problem a revision added or cleared.

## 6. Publish, after the go-ahead

Publish nothing until the operator says to.

**One league**, or only some of them: `lazy-pundit publish --league <slug>` for each. With no hard problems it publishes. With hard problems or a relaxed family-league persona it asks, gets no answer without a terminal, and exits 1 (`Back to editing; nothing was published.`, or `Not published, so nothing was written.` for the persona). Show its output and ask again, naming them; pass `--yes` only on that second yes.

**Every league**: run `lazy-pundit publish --all` first, without `--yes`. With no terminal it publishes nothing and exits 1, printing each league's line and notes and `Will publish: <slugs>`. Show the operator that list. Name a league that's `published, outputs missing` as "writing its missing files", not as a new edition. On a yes, run `lazy-pundit publish --all --yes`, then compare its `Will publish:` line with the one approved, and tell the operator if they differ (a draft changed in between).

A held league (`held: fix it or publish it alone`) is never published by `--all`, even with `--yes`. Show its note and problems; publish it alone with `lazy-pundit publish --league <slug> --yes` only after a separate go-ahead for that league, or leave it for editing.

If `publish --all` names a league whose published files are missing and says to run `lazy-pundit publish` in its workspace, run `lazy-pundit publish --league <slug>`.

Then, for each league published, list its three options to post, each with its full path (the folder `publish` printed it in, joined to the path it listed):

- Plain text: `week-NN.txt`, to paste into the league chat (one league alone is also copied to the clipboard).
- Tabloid: `week-NN.tabloid.png`, a newspaper front page.
- Broadcast: `week-NN.broadcast.png`, a sports-show graphic.

Take each image's path from the lines `publish` printed. A style image it didn't list wasn't made: `publish` said why (no Chrome found, once for the run, or Chrome failing on that page). Offer that style's page, `week-NN.tabloid.html` or `week-NN.broadcast.html`, in its place, to open in a browser and screenshot. Ask which one the operator will post, and name that file's full path. Record nothing about the pick.
