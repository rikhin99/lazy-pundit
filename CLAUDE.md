## Agent skills

### Issue tracker

Issues live in GitHub Issues (`rikhin99/lazy-pundit`) via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default five-label vocabulary (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`), and the checks before writing a brief's acceptance criteria. See `docs/agents/triage-labels.md`.

### Tester feedback

`private/feedback.md` (gitignored) logs what testers and leaguemates said, by release. Read it when triaging or planning a release; add to it when the maintainer relays feedback. It holds real league names, so anything taken from it into an issue or commit uses placeholders.

### Domain docs

Single-context: one `GLOSSARY.md` + `docs/adr/` at the repo root. See `docs/agents/domain.md`.

### Code layout

Before reading source files, read `docs/agents/module-map.md` (or grep it, for a ticket that names its code: ticket-workflow.md step 1): which module owns what, the test seams and their helpers. In `src/` and `test/`, read with `npm run outline -- <file>` and then ranges of 150 lines or fewer per command, and edit with the Edit tool. The repo's hooks refuse whole-file reads and shell edits there.

### Implementing a ticket

Follow `docs/agents/ticket-workflow.md`, a step at a time (`grep -n '^## '` lists them): read the ticket with `npm run -s ticket -- <n>`, then post step 1's message (a tooling ticket too), then read step 2 before the first test; after the commit, sweep (step 3) before measuring (step 4).

### Releasing

The README's "Releasing" section has the steps. A ticket that lands something in `CHANGELOG.md`'s "Not in it yet" list moves it to the next release's entry, which the first ticket after a release opens as `## <version>`. Its bullets run a paragraph each, so find the section with `grep -n '^##' CHANGELOG.md` and Read only the few lines around the insertion (in #93, 34 lines cost 4k). Agents can't push, so the maintainer pushes `main` and the tag and makes the GitHub release.
