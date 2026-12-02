# A flaky or timing-dependent test

Read when a ticket is a test that fails only sometimes, or a fix to code a watcher, timer or parallel run drives (`ticket-workflow.md`, step 2).

Counts are the evidence. A flaky test's green run proves nothing, so each stage is judged by a failure count from the same command:

1. **Reproduce at HEAD, before any code.** Run the ticket's batch with `npm run -s flake -- --rounds 3 --parallel 4 <test files> ['--testNamePattern=<name>']` and record the line it prints for the test (`1× test/preview.test.ts > saving the draft … (runs 1-2)` and its failure line). When 12 runs show nothing, raise the counts or add the files that loaded the machine when it failed; a cause found without a red count is a guess.
2. **Find the cause in a failing run of that test.** Instrument the code under test to write to stderr (`process.stderr.write`), run `flake` again, and read the `<round>-<slot>.log` of a run the tally names as red: the event sequence with timestamps, in order, beside the failing assertion. Another test's logs, or a tally of event kinds across runs, show what can happen, not what failed. Take the instrumentation out before the first test.
3. **Write a test that goes red every time**, forcing the timing the logs showed (a truncate, a pause past the settle time, then a write), as a test of any other bug.
4. **The fix's shape is done when the step 1 command gives 0 for the test, at the same counts**, before the reviews. A fix that passes its new test but leaves the count above 0 has found one cause of several: back to step 2 with the fix in place.

Write each stage's count in the commit message (at HEAD, after the fix), and name any other test the runs showed flaking, for the sweep to ask about.
