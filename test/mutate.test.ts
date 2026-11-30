import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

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

/**
 * A workspace of its own (`node_modules` linked to the repo's, no vitest
 * config) holding `a.ts` and a test file whose one test sleeps for two
 * minutes, so a run on it lasts until something stops it.
 */
async function sleepingWorkspace() {
  const workspace = await source();
  await symlink(
    join(repo, "node_modules"),
    join(workspace.dir, "node_modules"),
  );
  await writeFile(
    join(workspace.dir, "sleep.test.ts"),
    'import { test } from "vitest";\ntest("sleeps", () => new Promise((done) => setTimeout(done, 120_000)), 200_000);\n',
  );
  return workspace;
}

/**
 * Starts `mutate` on the sleeping workspace's `a.ts` in a process group of
 * its own, resolving with its exit code and stderr.
 */
function startMutate(dir: string, env: NodeJS.ProcessEnv = {}) {
  const child = spawn(
    "node",
    [join(repo, "scripts/mutate.ts"), "a.ts", "1", "2", "sleep.test.ts"],
    {
      cwd: dir,
      detached: true,
      env: { ...process.env, ...env },
      stdio: ["ignore", "ignore", "pipe"],
    },
  );
  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
  });
  const exited = new Promise<{ code: number | null; stderr: string }>((done) =>
    child.on("close", (code) => done({ code, stderr })),
  );
  return { child, exited };
}

async function untilMutated(file: string) {
  while ((await readFile(file, "utf8")) === "const x = 1;\n") {
    await new Promise((done) => setTimeout(done, 50));
  }
}

/**
 * The run let go of `file`: it's back as it was, the lock is gone, and the
 * next run on it gets past the lock to `<old>`'s count.
 */
async function expectReleased(file: string, lock: string) {
  expect(await readFile(file, "utf8")).toBe("const x = 1;\n");
  expect(existsSync(lock)).toBe(false);
  const next = mutate(file, "absent");
  expect(next.stderr).toBe(`<old> occurs 0 times in ${file}, not once\n`);
}

describe.skipIf(process.platform === "win32")("a stopped run", () => {
  test.each([
    ["SIGTERM sent to mutate", "SIGTERM", false, "stopped by SIGTERM"],
    ["SIGHUP sent to mutate", "SIGHUP", false, "stopped by SIGHUP"],
    [
      "SIGTERM sent to its process group",
      "SIGTERM",
      true,
      "stopped by SIGTERM",
    ],
    ["SIGHUP sent to its process group", "SIGHUP", true, "stopped by SIGHUP"],
    ["Ctrl-C (SIGINT to its process group)", "SIGINT", true, "interrupted"],
  ] as const)(
    "%s: the file is put back and the lock removed",
    async (_, signal, group, said) => {
      const { dir, file, lock } = await sleepingWorkspace();
      const { child, exited } = startMutate(dir);
      try {
        await untilMutated(file);
        process.kill(
          group ? -(child.pid as number) : (child.pid as number),
          signal,
        );
        const { code, stderr } = await exited;

        expect(code).toBe(2);
        expect(stderr).toContain(`${said}; a.ts is back as it was\n`);
        await expectReleased(file, lock);
      } finally {
        child.kill("SIGKILL");
        await rm(lock, { force: true });
        await rm(dir, { recursive: true, force: true });
      }
    },
  );

  test("a test run that runs past the time limit is stopped, and nothing was tested", async () => {
    const { dir, file, lock } = await sleepingWorkspace();
    const { child, exited } = startMutate(dir, {
      LAZY_PUNDIT_MUTATE_LIMIT: "3",
    });
    try {
      const { code, stderr } = await exited;

      expect(code).toBe(3);
      expect(stderr).toContain(
        "the test run ran past 3s and was stopped; a.ts is back as it was\n",
      );
      await expectReleased(file, lock);
    } finally {
      child.kill("SIGKILL");
      await rm(lock, { force: true });
      await rm(dir, { recursive: true, force: true });
    }
  });
});

test.each(["soon", "0", "Infinity", "3000000"])(
  "a time limit of %s seconds is a usage problem",
  async (limit) => {
    const { dir, file, lock } = await source();
    try {
      const run = spawnSync(
        "node",
        ["scripts/mutate.ts", file, "1", "changed", "test/none.test.ts"],
        {
          cwd: repo,
          encoding: "utf8",
          env: { ...process.env, LAZY_PUNDIT_MUTATE_LIMIT: limit },
        },
      );

      expect(run.status).toBe(2);
      expect(run.stderr).toBe(
        `LAZY_PUNDIT_MUTATE_LIMIT is ${limit}, not a number of seconds above 0 and up to 2147483\n`,
      );
      await expectReleased(file, lock);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
);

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
