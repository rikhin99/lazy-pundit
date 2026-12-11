# Case files

Step 2 of `ticket-workflow.md`: before the first test, read the case file in this folder for each case the ticket touches.

- A change to `src/validator.ts` or `src/validator/`: `validator.md` (`claims:diff` before the reviews).
- A new evidence ID, or a new shape of one's value: `evidence.md`.
- A new error or warning (from the CLI, a script or a hook), or a new state reaching an existing one (a new reason, transport or environment variable, or a state where a glossary noun no longer holds, as week 0 has no starting order): `messages.md`.
- A new `drive-wizard.exp` scenario, or a change to a wizard prompt (`cli.ts`) or a setup step (`init.ts`): `wizard.md`.
- A new or changed expect driver (`drive-wizard.exp`, `drive-table.exp`) or a scenario in one: `pty.md`.
- A change to a style page (`style-pages.ts`): `style-pages.md`.
- A change to how `setup lore` or `setup stakes` keeps the pundit's lines: `merge.md`.
- A ticket that says to diagnose before choosing a fix: `diagnose.md`.
- A test that fails only sometimes, or a fix to code a watcher, timer or parallel run drives: `flake.md`.
- A change to `scripts/scrub-*.ts` or a committed fixture set: `fixtures.md`.
- A change to a hook in `.claude/hooks/` or a check in `.husky/`: `hooks.md`.
- A change to a helper in `test/support/`, or one that adds something to every draft's output: `test-helpers.md`.
- A change to `package.json`'s `bin`, `files`, `dependencies` or `scripts`, to `src/cli.ts`'s entry, to `scripts/release.ts` or `scripts/install-smoke.sh`: run `npm run -s install:smoke` (about 20s) right after the commit, before the sweep. It installs HEAD, so a run before the commit tests the code without your change. On a failure, fix it and amend: nothing is pushed yet. CI runs it only after the push, and the pre-commit hook doesn't.
- A change to a command's arguments or options: grep `test/` for its usage line and its old placeholder, with the command's name in place (`git grep -n -e 'lazy-pundit revise \[options\]' -e '<team|intro>' test/`), and update each pinned line before the reviews. In #184, `<command>` run as written matched nothing, and `fixture-workspace.test.ts`'s usage line failed only in the full suite.
