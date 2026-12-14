# Review fixes and unwritable files

Read before writing a review fix that changes code (more than a comment or a doc's wording), or a test for a write that has to fail or a file that can't be read (`ticket-workflow.md`, step 2).

- A review fix that adds behaviour gets its own scratch run through the ticket's commands before committing, since no review sees it.
- A review fix that moves a function or type to another module gets a `mutate` in its new place, named in the commit message.
- The same goes for a fix that folds copies of code into one function: a `mutate` at each place it now serves, and each test file it serves pins that function's output as a literal, never by calling the function.
- A write that has to fail gets a test that chmods its file or folder, skipped on Windows and as root (`test.skipIf(process.platform === "win32" || process.getuid?.() === 0)`, as in `test/style-pages.test.ts`), since CI's ubuntu runner isn't root.
- A file the code must skip or refuse when it can't be read gets two tests, the same way: one holding text that won't parse, and one it can't open (chmod 000).
- A fix that no test can show failing gets a scratch run that shows it instead, named in the commit message.
