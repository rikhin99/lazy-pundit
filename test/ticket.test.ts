import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { ticketText } from "../scripts/ticket-text.ts";

const ROOT = join(import.meta.dirname, "..");

const BODY =
  "## What happened\n\nA read went through.\n\n## Input from triage\n\nOld notes.\n";
const BRIEF = "## Agent Brief\n\n**Summary:** Refuse it.";

describe("a ticket as step 1 reads it", () => {
  test("with an Agent Brief: the body up to its Input sections, then the brief and every comment after it", () => {
    expect(
      ticketText({
        title: "Reads go through",
        body: BODY,
        comments: [
          { body: "An early note." },
          { body: BRIEF },
          { body: "Decision: (a)." },
        ],
      }),
    ).toBe(
      [
        "Reads go through",
        "## What happened\n\nA read went through.\n\n",
        BRIEF,
        "Decision: (a).",
        "",
      ].join("\n"),
    );
  });

  test("the last of two briefs is the one that holds", () => {
    expect(
      ticketText({
        title: "T",
        body: "B",
        comments: [{ body: BRIEF }, { body: `${BRIEF} Again.` }],
      }),
    ).toBe(["T", "B", `${BRIEF} Again.`, ""].join("\n"));
  });

  test("without a brief: the title, the whole body and every comment", () => {
    expect(
      ticketText({
        title: "T",
        body: BODY,
        comments: [{ body: "One." }, { body: "Two." }],
      }),
    ).toBe(["T", BODY, "One.", "Two.", ""].join("\n"));
  });
});

describe("npm run ticket", () => {
  // A stand-in `gh` that prints a canned reply and records its arguments.
  const bin = mkdtempSync(join(tmpdir(), "lazy-pundit-gh-"));
  const reply = join(bin, "reply.json");
  writeFileSync(
    reply,
    JSON.stringify({
      title: "Reads go through",
      body: BODY,
      comments: [{ body: BRIEF }],
    }),
  );
  writeFileSync(
    join(bin, "gh"),
    `#!/bin/sh\necho "$@" > "${join(bin, "args")}"\ncat "${reply}"\n`,
  );
  chmodSync(join(bin, "gh"), 0o755);
  /** A folder holding a stand-in `gh` that runs `script`. */
  const ghRunning = (script: string) => {
    const dir = mkdtempSync(join(tmpdir(), "lazy-pundit-gh-"));
    writeFileSync(join(dir, "gh"), `#!/bin/sh\n${script}\n`);
    chmodSync(join(dir, "gh"), 0o755);
    return dir;
  };
  const runOn = (path: string, ...args: string[]) =>
    spawnSync(process.execPath, [join(ROOT, "scripts", "ticket.ts"), ...args], {
      env: { ...process.env, PATH: path },
      encoding: "utf8",
    });
  const run = (...args: string[]) =>
    runOn(`${bin}:${process.env.PATH}`, ...args);

  test("passes on gh's exit code when gh fails", () => {
    const { stderr, status } = runOn(
      ghRunning("echo 'no issue 9999' >&2; exit 3"),
      "9999",
    );
    expect(status).toBe(3);
    expect(stderr).toBe("no issue 9999\n");
  });

  test("exits 1 when gh can't run", () => {
    const empty = mkdtempSync(join(tmpdir(), "lazy-pundit-nogh-"));
    const { stderr, status } = runOn(empty, "171");
    expect(status).toBe(1);
    expect(stderr).toMatch(/^gh didn't run: /);
  });

  test("exits 1 when gh's reply isn't JSON", () => {
    const { stderr, status } = runOn(ghRunning("echo '<html>'"), "171");
    expect(status).toBe(1);
    expect(stderr).toMatch(/^gh's reply wasn't JSON: /);
  });

  test("prints the brief and no Input section", () => {
    const { stdout, status } = run("171");
    expect(status).toBe(0);
    expect(stdout).toContain(BRIEF);
    expect(stdout).not.toContain("## Input from");
  });

  test("asks gh for the title, body and comments of that ticket", () => {
    run("#171");
    expect(readFileSync(join(bin, "args"), "utf8")).toBe(
      "issue view 171 --json title,body,comments\n",
    );
  });

  test.each([[[]], [["abc"]], [["171", "172"]]])(
    "exits 2 with usage on %j",
    (args) => {
      const { stderr, status } = run(...args);
      expect(status).toBe(2);
      expect(stderr).toContain("usage: npm run -s ticket -- <n>");
    },
  );
});
