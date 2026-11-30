import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";

const repo = `${import.meta.dirname}/..`;

/** Runs `scripts/mutate.ts` on `file`; the test file is never reached in these cases. */
function mutate(file: string, oldText: string) {
  return spawnSync(
    "node",
    ["scripts/mutate.ts", file, oldText, "changed", "test/none.test.ts"],
    { cwd: repo, encoding: "utf8" },
  );
}

/** A source file in a fresh temp folder, and the lock path a run on it takes. */
async function source() {
  const dir = await mkdtemp(join(tmpdir(), "lazy-pundit-mutate-test-"));
  const file = join(dir, "a.ts");
  await writeFile(file, "const x = 1;\n");
  const lock = join(
    tmpdir(),
    `lazy-pundit-mutate-${file.replaceAll(/[/\\:]/g, "_")}.lock`,
  );
  return { dir, file, lock };
}

test("a run on a file another run holds is refused, and the file is left alone", async () => {
  const { dir, file, lock } = await source();
  await writeFile(lock, "12345");
  try {
    const run = mutate(file, "1");

    expect(run.status).toBe(2);
    expect(run.stderr).toBe(
      `another mutate is running on ${file}: wait for it to finish (a run in the background reports when it does), or delete ${lock} if none is running\n`,
    );
    expect(await readFile(file, "utf8")).toBe("const x = 1;\n");
  } finally {
    await rm(lock, { force: true });
    await rm(dir, { recursive: true, force: true });
  }
});

test("a run that stops early lets the next run take the file", async () => {
  const { dir, file } = await source();
  try {
    const first = mutate(file, "absent");
    const second = mutate(file, "absent");

    expect(first.stderr).toBe(`<old> occurs 0 times in ${file}, not once\n`);
    expect(second.stderr).toBe(`<old> occurs 0 times in ${file}, not once\n`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
