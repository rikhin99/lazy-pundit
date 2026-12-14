# Ticket workflow: the incidents behind the rules

Each rule in `docs/agents/ticket-workflow.md` came from a ticket where its absence cost tokens or a second round. Read this file when weighing whether to change or drop a rule, not while building. A retro that adds a rule adds its incident here, under the step.

## Before step 1

- #110 ran a live run and its fixes in one session and ended at 173k; a live run now ends at its results comment.
- #55 and #60 were split, and each part still ended well over the 150k zone while paying for its own review and sweep.
- In #162, reading the whole of `ticket-workflow.md` cost 7.6k; reading each step as you reach it costs a fraction of that.
- In #168 it was read whole again (5.2k) with the intro's rule in place; a hook to refuse it is #175.

## Step 1: glossary first

- Grepping the whole glossary for the ticket's words cost #69 8k; `grep -n '^\*\*' GLOSSARY.md` lists the headings in about 1k.
- In #162, the first 80 lines of `src/cli.ts`'s outline cost 5.8k, when only the `draft` and `revise` commands were needed.
- In #168 the outline of `src/cli.ts` didn't list the commands at all (each is a `program.command(...)` chain), and finding the four actions took a second grep; the map's `cli.ts` row now names the grep. A Read of module-map lines 18–26 swept in the `init.ts` and `rerun.ts` rows (part of a 6.5k jump); #175 covers it too.
- In #136, two line-range reads of the glossary (73 and 17 lines) cost about 10k, and the build used three entries.
- In #69, "player fact" was in the ticket's title and body, and step 1 reported no new noun until the standards review caught it.
- In #61 part (a), `most-bench-points` carried the _Avoid_ term "bench points" into `league.md`; `test/glossary-terms.test.ts` checks dashed values too.
- In #82 the step was skipped, and the error's "snapshots folder" and "season folder" went in undecided, since the glossary test checks only _Avoid_ terms.
- In #51 the glossary came last, which forced a code rename (`usage.yaml` → `spend.yaml`) and a second pass over 10 tickets and comments.
- In #118 the brief's "its path as the CLI shows paths" went in workspace-relative as a "known choice"; after the sweep the maintainer asked for the CLI's paths: a second commit, about 15k.
- #50's twenty ticket sections ran to 14.8k characters, and its build used the brief alone.
- In #132 the decision came after the brief, and reading only the latest comment missed the criteria.
- In #90 the whole thread came in with the workflow doc, 6.4k.
- In #90, bare `snapshot` and `refresh` greps of the module map pulled in three pipeline paragraphs where two rows were used.
- In #94, a new command named only by behaviour and nouns, the whole module map cost 11.7k and five rows plus the CLI seam were used. In #82, #84 and #72 the whole map was the largest read (about 10k); #82 used two rows, one pipeline line and one seam bullet.
- In #50 part (b), messages.md's grep printed `cli.ts`'s `table` help ("each with its starting place and stats"), but step 1's message didn't list it, and only the standards review caught it.
- #166 proposed Writer as a new term, the Pundit's _Avoid_ word; `glossary-terms` caught it after the build, costing a question and a rename. Step 1 now greps a new term's words in the _Avoid_ lines.
- #163 named `HandInResult`'s field `rewrite`, Revision's _Avoid_ word, because `glossary-terms` lists it as REVIEWED and passes it; `CODING_STANDARDS.md` bans it as an identifier, and the standards review caught it, a rename across three files. Step 1's _Avoid_ grep now covers new identifiers.
- #163's pundit-edit check rebuilt stat lines from `league.md`'s stakes as they are now, which the draft doesn't record, so a house rule added after the draft read as the pundit's edit; only the spec review's scratch run found it, a question and a fix round of about 20k. Step 1 now lists each input a rebuild reads as it is now.
- #166 parsed a draft's LLM prose file itself, repeating `llmProseFile`'s same-draft rule; only the standards review found the reader. The map's `llm-prose-file.ts` row now names it.

## Step 2: build and review

- In #168 the maintainer picked a preview where a failed or skipped league prints one line and no heading; the build printed each league's heading before it ran, both reviews flagged the bare and doubled headings, and the first fix sent a heading to stderr: about 10k of red-green.

- In #162 the LLM prose file's schema changed twice to get past `glossary-terms` (`z.templateLiteral` holds "template"). `format-versions` wasn't among the tests run while building, so the pre-commit hook caught the changed hash after both reviews.
- In #50 part (a), twelve guessed team names took a red run to correct. In #50 part (b), a guessed problems heading ("1 soft problem:" for "Problems: 0 hard, 1 soft") and guessed week-1 lines took two more.
- In #130 a guard's mutation listed 42 red tests, 5.4k, without the `-t` name.
- In #125 the formatter had rewrapped `LOSS_VERB`, and an `<old>` copied from the edit matched nothing.
- In #129, widening the count regex to decimals so "a decimal counted as a count" had a mutation target made "2.0 high scores" a rule's count, out of scope; only the spec review caught it.
- In #59 part (b), a mutation loop that split pairs on `|` broke on the code's `||`.
- In #89, two mutations ran during the spec review, and its scratch tests saw 5 failures it couldn't explain.
- In #77, nine mutations by hand (Edit, test run, `git checkout`, re-Read) cost about 25k.
- In #60 part (b), the checklist tests were written with their code and first seen red only by a mutation after the build.
- In #56 part (b), searching for the implement skill with `find` cost 7.4k.
- In #58 a rerun of the spec review's script after a fix printed both style pages whole, 7k for two lines of counts, and the brief's extra `draft` step failed on the fixture's own draft.
- In #101 the spec review rebuilt `dist` and re-blobbed the replay by hand for a patch (67k against the standards review's 45k), where a scratch test file did it in about 2k.
- In #73 the spec review's `refresh` runs replayed week 9 over a week-8 draft and got "No changes", so the path that edits the front matter went unrun.
- In #107 the spec brief didn't name HEAD's saved output, and the review copied HEAD's script into `scripts/` to rebuild it.
- In #60 part (a), a one-liner's failed `cd` left its `mkdir` and `touch` running in the repo.
- In #56 part (a), a vitest run outside the repo root hung past its timeout.
- In #131, `teamInjuries` moved to `evidence-pack.ts` after both reviews, and its body-part mutation turned the week-10 row test red.
- In #95, the view's test built its expected rows by calling `statsTableLines`, and the function's mutation stayed green there until the rows were written out.
- In #134, folding three trims into `claimWords` left two auto-tag span mutations surviving, until a spaced-score test was added.
- In #55 part (a), one of six fixes' tests stayed green: it missed the snapshot a late failure leaves behind. In #55 part (b), a warning added after review misfired on auto-tagged stats, and only the sweep's scratch script caught it.
- In #47 part (a), `glossary-terms` and `module-map` tests failed only after the build was done; in #79, lint failed only at the commit.
- #128 left out its CHANGELOG line, and 0.1.2's entry missed its fix until the retro after #129.
- #101 wrote its commit message twice.
- In #98, "Fetching the league… prints before the refusal" went to review as cosmetic, and both reviews' fixes moved the refusal out of `checkLeague`.
- In #93 the hint search was pruned for speed, timed only on a fault no fix mends, and handed to the spec review as a question; it found three combinations the pruning hid, a second red-green round of about 20k.
- In #139 `setup lore` first kept only the lines that read as entries once comments were stripped, tested on plain bullets alone; the spec review found a comment spanning lines that lost its closing line and swallowed every later section, and blank lines, comments and CRLF that made an unchanged re-run show a diff: a second red-green round and eight more mutations, about 35k (`merge.md`). Its test helper also cut `lore.md` at the top comment's example `## League`, a red run.
- In #146 a recent frozen copy that couldn't be read was to be skipped, and only one that wouldn't parse was tested and skipped; the spec review found one that couldn't be opened (EACCES, EISDIR) still stopping `draft` and `revise`, a red-green round of about 5k.
- In #152 a `mutate` hit the Bash call's default 120s timeout and went to the background, and a second one on the same file then saved the first's mutation as its original and put it back: a leftover mutation in `src/problems-list.ts` and a false "survived", caught only by a file-changed notice. `scripts/mutate.ts` now takes a lock per file.
- In #152 a full-suite run after a `test/support/` change ran beside the spec review's scratch runs on a loaded machine: two full runs and two commit attempts failed on 30-second timeouts in untouched files, and the spec review took about 3 hours.
- In #152 the spec review's `eval "$(npm run -s fixture:workspace -- 0)"` failed with nothing on stdout, so the empty `eval` passed `set -e` and the script ran on in the repo root, writing a stray `lore.md`. The script now prints a failing line on error.
- In #142 (a reload-notice test that failed 1 run in 12 under parallel load) the first fix was built on a cause seen in another test's logs, since the instrumented runs of the test itself never failed. It passed its new test and then failed 10 runs in 12; a second cause (a save's events arriving after its notice) cost a red-green round of about 10k. The run-and-count loop was written by hand three times. `npm run flake` and `flake.md` followed.
- In #142's retro, a `mutate` that removed `scripts/flake.ts`'s no-arguments guard turned that guard's spawn test into whole-suite runs, and stopping it skipped `mutate`'s restore (the file came back from its printed copy). The guard moved into `flakeArgs` in `scripts/flake-tally.ts`, tested as a function.
- #142's retro built `npm run flake` in the same session after the sweep, taking it from 118k to 167k (past the 150k zone), with no review; the next retro filed its script change (#154) for a fresh session instead.
- Step 2 listed `mutate`'s exit codes, a copy of its header that #154's time limit made stale; only the standards review noticed. Step 2 now points to the header.
- In #153 the hook's first cut met the brief's rows, and the spec review found seven shell forms that still sent a body unread, each a red row and a second rewrite; and `sweep.md` piped a body in the shape the build refused, found by a grep before the sweep. Step 2 now points a hook change to `hooks.md`.
- In #169 the clipboard criterion named a `cli` case, but the case ran with the clipboard off and its guard was mutated against the library test alone, so the CLI case couldn't go red; only the spec review caught it, a fix round with a fake `pbcopy`. Step 2 now runs a guard's `mutate` against each seam its criterion names. The same build lost a red run to the CLI printing paths from macOS's real `/private/var` folder; the module map's CLI row now says so.
- In #164 `revise`'s `<instruction>` became `[instruction]`, and `test/fixture-workspace.test.ts`, which pins the usage line, failed only in the pre-commit full suite after both reviews. Step 2 now greps `test/` for a command's usage line when its arguments change. The same build reused `draft --from`'s "nothing was handed in" for `revise --from`, where Hand-in doesn't hold; `messages.md` now names a reused message as a state to check.
- In #204 the tests renamed a team through a `/users` transport patch that `draft-publish.test.ts`'s `tankBrigadeNamed` already made; the grep for "the call that makes its state" didn't suggest grepping a patched payload, and the standards review's fix (`teamNamed` in `test/support/workspace.ts`, two `mutate` runs, a module-map line) cost about 5k. Step 2 now names the payload too.
- In #206, a one-line predicate change with no `mutate` and no code-changing review fix, the step-2 read was still the largest jump (3.1k, after 3.6k in #204 and #201). Step 2's `mutate` details moved to `mutate.md` and its review-fix and unwritable-file rules to `review-fixes.md`, each read when its case comes up.

## Step 3: sweep

- #118's e7e5d7f added a state and an option after the sweep, unreviewed.
- In #130, dropping an argument at 67 call sites by Edit cost about 11k.
- In #130 the sweep's section on #132 said tagged claims weren't trimmed, and a fix after the sweep trimmed them.
- #128 was filed with its options and criteria, and its triage minutes later replaced them.
- In #119, a file-or-leave question was rejected for "can we do the quick ones here".
- In #56, the changed-outcome warning in `check` and `publish` was left undone by both parts, and #56 was closed with no ticket owning it.
- Part (a) of #50's sweep listed the "Preseason" title and movement after a preseason as owed by part (b), though HEAD already did both; part (b) found out by a scratch run before its first test.
- In #164 the maintainer chose to fix the no-key hint after the sweep, and the main session's ticket reads were refused by the hooks; the corrections went to the sweep subagent by SendMessage, which still had its posted texts in the scratchpad. Step 3 now says so.
