# A change to the validator

Read when a ticket changes `src/validator.ts` or `src/validator/` (`ticket-workflow.md`, step 2).

Before launching the reviews, run `npm run -s claims:diff` (about a second; `-- <ref>` compares against another ref, such as `HEAD~1` after a commit). It runs `test/support/plain-prose.ts`'s sentences and its own cue-pair sentences through HEAD's validator and the working tree's on the week-8 fixture, and prints each sentence whose claims read differently, with both readings. Check each change is one the ticket means, and paste the output into the spec review's brief. In #124 a nearest-cue change turned "Ranked 2nd in points." wrong with every test green, and the spec review found it by rebuilding this comparison by hand (about 58k).

Also before the reviews, run the full suite (`npx vitest run`): `check`, `draft`, `refresh` and the in-progress tests all reach the validator. In #126 a stricter cue rule passed the validator tests and both reviews, then broke `test/in-progress.test.ts` at the commit.

A wrong untagged claim carries no `id`, so a test that a claim isn't read against a stat asserts its `reason` too. In #126 a check over `id`s alone stayed green with the bug in place.

A claim phrase that reads data `blurb()` doesn't pass (house rules) runs `PLAIN_PROSE` again with that data, plus sentences where a number before the phrase isn't the claim (a week, a points value, a past ordinal). In #126 the corpus ran without rules, and the reviews found four misreads.

A rule that widens which team or stat a claim reads adds to `TRUE_UNTAGGED` a sentence matching the new trigger where the old reading is still right. In #128 a bare "and" after "them" began reading the team that lost, and "leaving them 4-4 and sit first" turned wrong; only the spec review's probes found it.

A new claim phrase ending in a word that starts compounds adds to `PLAIN_PROSE` a sentence with that word before a hyphen, since `\b` matches at a hyphen. In #214, "two-game run-and-shoot" read as a streak until the spec review's probe.

A brief line that a word stays unread ("a hundred and above") gets a test with that word before one that is read ("one hundred twenty-four points"), not only alone: in #217 "one hundred points" passed while "one hundred twenty-four" verified as 24, until the spec review.

A change that widens what a capture group holds (a suffix such as "-ish") greps each use of that group's text after the match: in #217 the year skip (`/^(19|20)\d\d$/`) stopped matching "2020-ish", and only the spec review found it.

A fix that widens a claim phrase an earlier spec review probed (a new joiner, a new word form) reruns that review's scratch probes on the widened form before the next review; the probes' paths are in its report. In #215, letting a space join "ten point win" reopened "twenty four point", which the first review's probe had closed for the hyphen, and only the second spec review found it.

A claim phrase holding an _Avoid_ word ("N-game run") stays inside string literals: comments and test titles name it in other words ("a counted run"), since `glossary-terms` reads them. In #214 a comment and a `describe` title cost a red run, as a test title did in #178.

A change that fixes a reading `CUE_PAIRS_MISREAD` in `scripts/claims-diff-report.ts` lists turns `test/claims-diff-report.test.ts` red: take the sentence off that list.

## A new claim status

A new `ClaimStatus` reaches places its type checks only in part. The labels in `src/problems-list.ts` are a `Record`, so the typecheck asks for its label, and `FAILING` in `test/llm-draft.test.ts` asks for a sentence the gate fails on. The rest needs a decision each:

- `isHard` in `src/validator.ts`: hard or soft.
- `BLURB_PROBLEM_KINDS` in `src/check.ts`: a blurb problem, or not.
- `withGateFailures` in `src/check.ts` pairs a problem with its gate claim by text, so the problem's text is the claim's `text`, unchanged.
- `complaints()` in `src/prompt.ts` quotes the claim's `text` to the LLM, so the text is one it can find in its draft.
- Where its check goes in `judgeClaim`: a status about a tag's form goes after the section check and the unknown-ID check, so it doesn't hide them.

In #134, `empty-tag` first gave its problem the tag as written while its claim kept "", and the gate stopped marking it; checked first in `judgeClaim`, it turned an empty lore tag into a problem and hid an unknown ID. The spec review of the fix found both.
