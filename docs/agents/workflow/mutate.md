# Running `mutate`

Read before the first `npm run -s mutate` call of a ticket (`ticket-workflow.md`, step 2).

- A criterion that names a seam has its guard's `mutate` run against that seam's test file too, not only the library's.
- For a guard, where one test has to go red, add its name as a fifth argument (vitest's `-t`), or the output lists every red test.
- Copy `<old>` from the file as it stands after `npm run -s format`, which may have rewrapped it.
- A mutation changes the code as built: pick a mutation of code that exists, spanning several lines if it must, and keep what shipped code accepts as it is (#129 widened a regex just to give a mutation a target).
- A guard whose bug shows only by timing (an unhandled rejection, a race with a process closing): before the test's first `mutate`, run the mutated code in a scratch loop, 10 runs for each arrangement the test could use (page order, input count), and build the test on one that fails all 10; the scratch copy imports the module itself, or `src/` copied beside a `node_modules` symlink. In #193 the brief's page order and a 5-run reading each survived `mutate`, about 8k.
- A mutation that survives on a guard only a hand-made file reaches (an LLM prose file the tool never writes): either delete the guard or pin it to match a sibling command's reading, and name the choice and the sibling in the commit message, since in #167 the spec review read such a pinning test as a counting change nobody asked for.
- Run each `mutate` call alone in its Bash call, with a `timeout` of 300000, quoting each `<old>` and `<new>` on its own: `.claude/hooks/mutate-one.sh` refuses a command that chains, pipes or adds a line beside it, and a run sent to the background still holds its file, so the next one on that file is refused until it reports.
- It edits the file in the working tree, so run it before launching the reviews or after both have reported.
