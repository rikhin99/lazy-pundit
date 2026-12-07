# A change to a hook

Read when a ticket changes a hook in `.claude/hooks/` or a check in `.husky/` (`ticket-workflow.md`, step 2).

A hook that refuses a shape gets a row, before the reviews, for each other shell form with the same effect. In #153 the first cut met every row in the brief, and the spec review still found seven forms that went through: a `<<<` here-string, a `<<` in a comment, a heredoc given to another command, a pipe into `gh` beside a heredoc, `/dev/stdin` and `/dev/fd/0`, `pushd`, and a `gh ` inside a word (`thigh`) hiding the `cd` before it. Each cost a red row and a second rewrite of the hook. Go through that list for the shape at hand, and add any form the shape suggests: another command's redirect, a word the shell reads as the same one, a second command in the call. Then add the two lists in `biome-format.sh`'s head comment. Each thing that runs a command is a refused row: a package runner, `VAR=x`, `env`, `xargs`, `find -exec`, and also `timeout`, `nice`, `$(…)`, `\cmd` and `/bin/cmd`. Each text the shell doesn't run is an allowed row: a commit message, an `echo`, or a quoted heredoc naming the command. In #179 the spec review found a dozen of these missing, a fix round of about 35k.

Add a new hook to `.claude/settings.json` after its rows run green: the harness loads it at once, and in #179 a parse error in the new hook blocked the build's own Bash calls. `runHook` runs a hook by its path, so the rows don't need the wiring, except for the test that each wired hook has a refused input.

A hook that reads another tool's own syntax (a sed address, an awk program) also gets a row for each spelling that tool accepts with the same effect: spacing inside the address, each end form (`$`, `+N`), each flag that changes what prints (`-n` and its absence, `--quiet`), and a script given by `-e` or `;`. In #191 a space by the comma went through to the spec review, and a sed without `-n` to the sweep, a second commit of about 5k.

A hook that stops refusing a shape lists, before the reviews, each command HEAD refused only because it read the whole text, and gives each a row expecting HEAD's refusal. In #155 the hook stopped reading a body-file flag in quoted text, and the spec review found four commands HEAD had refused that the first cut let through: an interpreter's code (`python3 -c`, `perl -e`, `awk`, `node -e`), a `<<` shift in `((…))` read as a heredoc, quotes inside `${…}`, and a `case` inside `$(…)`. Each cost a red row in a second fix round.

A change to how a hook splits or reads a command (a new separator, quote or backslash handling) is a new shape: both lists above apply, and the runner list gets a row each. Add a row for each form that hands the command its files from another part of the call: a loop's `"$f"`, a backtick, `$(…)`, `xargs`, `parallel`, and a `cd` before it. In #189 the first cut skipped both lists, and the reviews found `\sed` hidden by the new backslash handling, plus a backtick and `parallel` going through: a fix round of about 25k.

To grep `test/` for the shape a hook refuses, break the word in the pattern (`s[e]d +-[i]`): the hook reads the pattern as the shape itself, and in #189 refused the build's own grep.

A hook that refuses a new shape: `git grep` the docs for that shape, and rewrite each hit in the same commit. In #153 `sweep.md` appended a ticket section by piping into `gh issue edit --body-file -`, which the build now refused; a grep before the sweep found it.

A hook's tests run it as the harness does, through `runHook` in `test/hooks.test.ts`. Text the build sends through Bash (a script, a heredoc) is checked by the hooks too, so a script holding the refused shape goes in a scratch file run by path.
