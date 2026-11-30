# A new error or warning

Read when a ticket adds an error or warning, or a new state reaches an existing one: a new reason, transport or environment variable, or a state where a glossary noun no longer holds (`ticket-workflow.md`, step 2).

For a state where a glossary noun no longer holds, `git grep -n '<noun>' src/cli.ts src/problems-list.ts` before the first test and list each line the state reaches: in #50, week 0 has no starting order, and `draft`'s and `refresh`'s lines about it were found only by the spec review, a second red-green round of about 8k.

Name a test for each state that reaches it (an entry changed or removed, a first draft or a republish) and check the fix the message names in each, at every caller. Set each state up in a scratch run before writing its test, since an earlier read can stop it short: in #118, a folder at `week-NN.published.md` meant to fail the frozen copy's write stopped at `checkDraft`'s read of it, seen only when the test wouldn't go green. A scratch run reads the whole message, fix included, not just the lines a grep matches. In #76 the Log-edit warning said "put the entry back as it was", which fits no removed entry; the standards review caught it, as it did in #74 and #91. In #83 the replay's new reason reached `doctor`'s "Check your connection" and init's "lazy-pundit doctor checks it again", which fit no replay; a grep of the run hid the fix line, and neither review counted an existing message.

A numeric environment variable or option gets a test at each bound: zero, text, empty, and a value past what the API it feeds accepts. In #154 `LAZY_PUNDIT_MUTATE_LIMIT` reached review taking `Infinity` and 3000000, which `setTimeout` (at most 2^31 − 1 ms) fires at once; the spec review caught it, a round of about 10k.

A message about a file the pundit edits names lines in that file as written. When the message comes from a parse of a text derived from it, map its line numbers back, as `inCurrentFile` in `rerun.ts` does for `setup lore`: in #139 the refusal first named lines in a merged `lore.md` that was never written, and only the standards review caught it.
