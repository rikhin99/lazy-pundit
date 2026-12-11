#!/usr/bin/env node
import { relative } from "node:path";
import { createInterface } from "node:readline/promises";
import { styleText } from "node:util";
import { PasswordPrompt } from "@clack/core";
import {
  cancel,
  confirm,
  intro,
  isCancel,
  log,
  multiselect,
  outro,
  S_BAR,
  S_BAR_END,
  select,
  symbol,
  text,
} from "@clack/prompts";
import { Command } from "@commander-js/extra-typings";
import {
  AssistantRefusal,
  assistantDraftRevision,
  assistantDraftRevisionPrompt,
  assistantPrompt,
  assistantRevision,
  assistantRevisionPrompt,
  buyInProblem,
  type ChecklistItem,
  COMMON_HOUSE_RULES,
  ConfigFileError,
  CookieRefusal,
  changeAnswersNote,
  check,
  checkEspnLeague,
  checkKey,
  checkLeague,
  checkWorkspace,
  type Deps,
  type DoctorCheck,
  DraftExistsError,
  DraftRefusal,
  type DraftRevision,
  defaultPunditName,
  defaultWorkspaceFolder,
  deleteTranscripts,
  doctor,
  draft,
  ESPN_COOKIE_HELP,
  ESPN_LEAGUE_ID_PROMPT,
  eachLeague,
  editsWorkspace,
  espnLeagueIdProblem,
  espnWorkspaceLeague,
  FetchError,
  familyLeagueDefault,
  familyLeagueLowers,
  findWorkspace,
  GATE_RETRIES,
  HANDLES_SKIPPED,
  type HandEdit,
  handIn,
  handleProblem,
  isRerunStep,
  isWholeDraft,
  KEY_EXPLANATION,
  KEY_SKIPPED,
  LEAGUE_TYPE_CHOICES,
  type LeagueCheck,
  type LeagueType,
  LORE_CLOSING,
  LORE_NOTICE,
  type LoreAnswers,
  list,
  type ManagerHandle,
  METHOD_CHOICES,
  MoveRefusal,
  move,
  nicknamesOf,
  nicknamesProblem,
  operatorSteps,
  outcomeProblem,
  type PersonaRecord,
  type PlatformChoice,
  type PowerScoreMethod,
  PRESETS,
  type PresetName,
  type Problem,
  PublishWriteError,
  packageVersion,
  payoutsOf,
  payoutsProblem,
  personaDefault,
  platformStop,
  problemLine,
  problemsHeading,
  proposedHandles,
  proposedNicknames,
  publish,
  publishAll,
  punditNameProblem,
  type RerunStep,
  type RetryPrompt,
  type RevisionChange,
  RevisionRefusal,
  refresh,
  refuseLeagueSetUp,
  refuseUneditableWorkspace,
  renderStatsTable,
  rerunLeague,
  rerunNicknames,
  rerunPreselections,
  rerunStep,
  rerunStop,
  reviseDraft,
  reviseSection,
  SetupRefusal,
  STAKES_QUESTION,
  STATS_TABLE_SORTS,
  type StakesAnswers,
  type StakesFields,
  StatsTableRefusal,
  type StatsTableSort,
  type StepRerun,
  setUpWorkspace,
  setupChecklist,
  sleeperLeagues,
  sortProblem,
  spendCapNote,
  spendCapProblem,
  spendCapWarning,
  startPreview,
  stats,
  statsTable,
  statsTableLook,
  statsView,
  status,
  systemDeps,
  type TeamNicknames,
  WINNER_TAKES_ALL,
  WorkspaceFileError,
  withoutTrailingDots,
} from "./index.ts";

const VERSION = packageVersion();

/** The `lazy-pundit` bin: it parses args, prompts and prints. The library does the rest. */
const program = new Command()
  .name("lazy-pundit")
  .description("Power rankings with checked stats for your fantasy league.")
  .version(VERSION)
  .option("--league <slug>", "act on this league's workspace from anywhere")
  .showHelpAfterError();

const cwd = process.cwd();
const shown = (path: string) => relative(cwd, path) || path;

/** The workspace `--league` names, or the one the current folder is in. */
function workspace(deps: Deps): Promise<string> {
  const { league } = program.opts();
  return findWorkspace(deps, { cwd, ...(league ? { league } : {}) });
}

/**
 * Runs a command on its one workspace, or with `--all` on every league
 * `config.yaml` lists: each league's output under its slug (unless `headings`
 * is false, for output whose lines already name it), a failed or skipped
 * league that printed nothing as one line naming it, and a failing exit when
 * any league failed.
 */
async function oneOrAll(
  all: boolean | undefined,
  deps: Deps,
  run: (dir: string) => Promise<void>,
  { headings = true } = {},
): Promise<void> {
  if (!all) return run(await workspace(deps));
  if (refusedWithLeague()) return;
  const { log, error } = console;
  let blocks = 0;
  let open: string | undefined;
  // A league's block begins with its first line: on stdout, a blank line
  // after the block before, then its slug as a heading. A league that only
  // fails or is skipped leaves no bare heading, and a failure line alone,
  // naming its league, goes to stderr with no blank line on stdout.
  const begin = (slug: string, heading = true) => {
    if (!headings || open === slug) return;
    open = slug;
    if (blocks++ > 0) log("");
    if (heading) log(`${slug}:`);
  };
  const outcomes = await eachLeague(
    deps,
    async ({ slug, dir }) => {
      console.log = (...line) => {
        begin(slug);
        log(...line);
      };
      console.error = (...line) => {
        begin(slug);
        error(...line);
      };
      try {
        await run(dir);
      } finally {
        console.log = log;
        console.error = error;
      }
    },
    (o) => {
      if (o.outcome === "failed") {
        error(`${MARKS.fail} ${o.slug}: ${o.reason}`);
      } else if (o.outcome === "skipped") {
        begin(o.slug, false);
        log(`${o.slug}: skipped, ${o.reason}`);
      }
    },
  );
  if (outcomes.some((o) => o.outcome === "failed")) process.exitCode = 1;
}

/** Refuses `--all` given with `--league`, saying so: true when refused. */
function refusedWithLeague(): boolean {
  if (program.opts().league === undefined) return false;
  console.error(
    "--all and --league each choose the leagues to act on, so use one or the other.",
  );
  process.exitCode = 1;
  return true;
}

const ALL_HELP =
  "Act on every league workspace config.yaml lists, in its order, from any folder.";

const MARKS: Record<DoctorCheck["status"], string> = {
  ok: "✓",
  note: "·",
  warn: "!",
  fail: "✗",
};

/** The problems list as the library ordered it: one line per item. */
function printProblems(problems: Problem[]): void {
  for (const p of problems) console.log(`  ${problemLine(p)}`);
}

/** A heading and the list, or a note that there's nothing to fix. */
function report(problems: Problem[]): void {
  console.log(problemsHeading(problems));
  printProblems(problems);
}

/**
 * Asks `question` and says whether the answer matches `yes`. Anything else,
 * including closed input as in a script, is the default answer: false.
 */
async function ask(question: string, yes: RegExp): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const closed = new Promise<string>((resolve) =>
    rl.once("close", () => resolve("")),
  );
  try {
    const answer = await Promise.race([rl.question(question), closed]);
    return yes.test(answer.trim());
  } finally {
    rl.close();
  }
}

/** Publish anyway / Back to editing, defaulting to Back to editing. */
function confirmPublish(): Promise<boolean> {
  return ask(
    "Publish anyway, or Back to editing? [p/B] ",
    /^p(ublish)?( anyway)?$/i,
  );
}

/** Publish with a relaxed family-league persona, defaulting to No. */
function confirmRelaxed(persona: PersonaRecord): Promise<boolean> {
  console.log(
    `The family league is on, and this draft's persona relaxes it: swearing ${persona.swearing}, teasing ${persona.teasing}.`,
  );
  return ask("Publish with it? [y/N] ", /^y(es)?$/i);
}

function printWarnings(warnings: string[]): void {
  for (const w of warnings) console.error(`${MARKS.warn} ${w}`);
}

program
  .command("draft")
  .description("Fetch the league and start a draft for the last scored week.")
  .option(
    "--include-in-progress",
    "Add the week in progress's stats as evidence, every claim citing them provisional.",
  )
  .option(
    "--from <file>",
    "Hand in an assistant's reply to lazy-pundit prompt: write each section into the latest draft, through the same checks as the LLM's, without fetching.",
  )
  .option(
    "--keep",
    "With --from: write each section that fails the LLM gate anyway, as its best attempt, with a gate failure on each fault.",
  )
  .option(
    "--force",
    "With --from: write over sections the pundit has edited since the tool wrote them.",
  )
  .option("--all", ALL_HELP)
  .action(
    async (opts: {
      includeInProgress?: boolean;
      from?: string;
      keep?: boolean;
      force?: boolean;
      all?: boolean;
    }) => {
      const deps = systemDeps();
      if ((opts.keep || opts.force) && opts.from === undefined) {
        console.error(
          "--keep and --force are for handing in an assistant's reply, so they go with --from <file>.",
        );
        process.exitCode = 1;
        return;
      }
      if (opts.all && opts.from !== undefined) {
        console.error(
          "--from hands one assistant's reply in to one league's draft, so it can't go with --all.",
        );
        process.exitCode = 1;
        return;
      }
      if (opts.from !== undefined) {
        if (opts.includeInProgress) {
          console.error(
            "--include-in-progress is for a new draft, and --from hands in to the latest one, so use one or the other.",
          );
          process.exitCode = 1;
          return;
        }
        const handed = await handIn(await workspace(deps), opts.from, {
          onWarnings: printWarnings,
          keep: opts.keep === true,
          force: opts.force === true,
        });
        const n = handed.sections.length;
        if (n > 0) {
          console.log(
            `Handed in ${n} section${n === 1 ? "" : "s"} to ${shown(handed.path)}.`,
          );
        }
        report(handed.problems);
        if (handed.retry) {
          printRetry(
            handed.retry,
            "Hand in the sections the prompt above asks for; after two retries, hand them in with --keep to write each one's best attempt.",
          );
        }
        return;
      }
      await oneOrAll(opts.all, deps, async (dir) => {
        const result = await draft(dir, deps, {
          onWarnings: printWarnings,
          includeInProgress: opts.includeInProgress === true,
        });
        if (result.fallback) console.error(`${MARKS.warn} ${result.fallback}`);
        console.log(
          `Drafted week ${result.week}: ${shown(result.path)} (snapshot ${result.snapshot})`,
        );
        console.log(
          result.week === 0
            ? "See the teams' stats: lazy-pundit table"
            : "See the stats behind the starting order: lazy-pundit table",
        );
        report(result.problems);
      });
    },
  );

program
  .command("prompt")
  .description(
    "Print the first-draft instructions and prompt the LLM would be sent for the latest draft, with lore as it is now, for an assistant to write the week from. Hand its reply in with lazy-pundit draft --from <file>.",
  )
  .action(async () => {
    const { system, prompt } = await assistantPrompt(
      await workspace(systemDeps()),
      { onWarnings: printWarnings },
    );
    console.log(`${system}\n\n${prompt}`);
  });

program
  .command("table")
  .description(
    "Show the Stats table: the latest draft's teams in its order, each with its starting place (none at week 0) and stats. In a terminal it opens full screen (←/→ sort, ↑/↓ move, q quit); piped, or with --sort, it's printed.",
  )
  .option(
    "--sort <column>",
    `best first by ${STATS_TABLE_SORTS.join(", ")}; ties keep the draft's order`,
  )
  .action(async (opts: { sort?: string }) => {
    const deps = systemDeps();
    const problem =
      opts.sort === undefined ? undefined : sortProblem(opts.sort);
    if (problem) {
      console.error(problem);
      process.exitCode = 1;
      return;
    }
    // In a terminal without --sort, the full-screen view; piped, or sorted
    // by --sort, the static table, so it can be pasted.
    if (
      opts.sort === undefined &&
      process.stdout.isTTY &&
      process.stdin.isTTY
    ) {
      process.exitCode = await statsView(await workspace(deps), {
        input: process.stdin,
        output: process.stdout,
        env: deps.env,
      });
      return;
    }
    const table = await statsTable(await workspace(deps), {
      ...(opts.sort ? { sort: opts.sort as StatsTableSort } : {}),
    });
    process.stdout.write(
      renderStatsTable(table, statsTableLook(process.stdout, deps.env)),
    );
  });

program
  .command("check")
  .description("Check the latest draft's claims and add tags to clear ones.")
  .option("--all", ALL_HELP)
  .action(async (opts: { all?: boolean }) => {
    await oneOrAll(opts.all, systemDeps(), async (dir) => {
      const result = await check(dir);
      printWarnings(result.warnings);
      if (result.autoTagged > 0) {
        console.log(
          `Tagged ${result.autoTagged} claim${result.autoTagged === 1 ? "" : "s"} in ${shown(result.path)}.`,
        );
      }
      report(result.problems);
    });
  });

/**
 * A revised section's label to start a line: the intro's capitalised, and a
 * team's name as the platform has it, lower case too (`team c's blurb`).
 */
function sectionLabel({
  section,
  what,
}: Pick<RevisionChange, "section" | "what">): string {
  return section === "intro"
    ? `${what.charAt(0).toUpperCase()}${what.slice(1)}`
    : what;
}

/** A revision's change: the section's lines as they stand, then as revised. */
function printChange(change: RevisionChange): void {
  console.log(`${sectionLabel(change)}:`);
  for (const line of change.before ? change.before.split("\n") : []) {
    console.log(styleText("red", `- ${line}`));
  }
  for (const line of change.after.split("\n")) {
    console.log(styleText("green", `+ ${line}`));
  }
}

/**
 * A revision of the whole draft: each change, then why its retries ended
 * early, the sections left failing the check and those left out as edited.
 */
function printDraftRevision(revision: DraftRevision, decliner: string): void {
  for (const change of revision.changes) printChange(change);
  const { ended, failed, edited } = revision;
  if (ended) {
    // The stop's message can end in its own fix, so it stands alone.
    console.log(
      "stopped" in ended
        ? `${ended.stopped}.\nThe retries stopped.`
        : `${decliner} declined the retry: ${ended.declined}`,
    );
  }
  if (failed.length > 0) {
    console.log(
      `Left as ${failed.length === 1 ? "it was" : "they were"}, failing the check:`,
    );
    for (const f of failed) {
      console.log(`  ${sectionLabel(f)}:`);
      for (const c of f.complaints) console.log(`    - ${c}`);
    }
  }
  if (edited.length > 0) {
    const them = edited.length === 1 ? "it" : "them";
    console.log(
      `Left out, as you edited ${them} since the tool wrote ${them}: ${list(edited)}. Add --force to revise ${them} too.`,
    );
  }
}

/**
 * The retry prompt for an assistant's sections that failed the LLM gate, then
 * which they were and `next`, what the assistant does with it.
 */
function printRetry(retry: RetryPrompt, next: string): void {
  const failed = retry.what.length;
  console.log(`\n${retry.system}\n\n${retry.prompt}`);
  console.error(
    `${MARKS.fail} ${failed} section${failed === 1 ? "" : "s"} failed the LLM gate, so ${failed === 1 ? "it wasn't" : "they weren't"} written: ${list(retry.what)}. ${next}`,
  );
  process.exitCode = 1;
}

/** `revise draft`, by the LLM provider or, with `from`, an assistant. */
async function reviseWholeDraft(
  deps: Deps,
  opts: {
    instruction: () => string;
    from?: string | undefined;
    yes?: boolean | undefined;
    keep?: boolean | undefined;
    force?: boolean | undefined;
  },
): Promise<void> {
  const decliner = opts.from === undefined ? "The LLM" : "The assistant";
  const tty = process.stdin.isTTY && process.stdout.isTTY;
  const answer = {
    yes: opts.yes ?? false,
    force: opts.force ?? false,
    onWarnings: printWarnings,
    ...(tty && {
      confirm: (revision: DraftRevision) => {
        printDraftRevision(revision, decliner);
        const n = revision.changes.length;
        return ask(
          `Write ${n === 1 ? "this revision" : `these ${n} revisions`}? [y/N] `,
          /^y(es)?$/i,
        );
      },
    }),
  };
  const dir = await workspace(deps);
  const handed =
    opts.from === undefined
      ? undefined
      : await assistantDraftRevision(dir, opts.from, {
          ...answer,
          keep: opts.keep ?? false,
        });
  const result =
    handed ??
    (await reviseDraft(dir, deps, {
      instruction: opts.instruction(),
      ...answer,
    }));
  // A turned-down revision wrote nothing, so the retry's "other sections
  // passed" wouldn't hold.
  const retry = result.outcome === "rejected" ? undefined : handed?.retry;
  if (result.outcome === "accepted") {
    if (opts.yes) printDraftRevision(result, decliner);
    const n = result.changes.length;
    console.log(
      `Revised ${n} section${n === 1 ? "" : "s"} in ${shown(result.path)}.`,
    );
    report(result.problems);
  } else {
    process.exitCode = 1;
    if (result.outcome === "rejected") {
      if (tty) console.log("Not revised; nothing was written.");
      else {
        printDraftRevision(result, decliner);
        console.log(
          "Not revised: with no terminal to ask in, nothing was written. Add --yes to write it.",
        );
      }
    } else if (result.outcome === "unchanged") {
      printDraftRevision(result, decliner);
      console.log(
        "No section passed the check with a change, so nothing was written.",
      );
    } else if (result.outcome === "declined") {
      console.log(`${decliner} declined: ${result.reason}`);
      console.log("Nothing was written.");
    } else {
      console.log(
        `${result.message}.\nThe revision stopped, so the draft is unchanged.`,
      );
    }
  }
  if (retry) {
    printRetry(
      retry,
      "Revise the sections the prompt above asks for and hand them in with revise draft --from; after two retries, add --keep to write each one's best attempt.",
    );
  }
}

program
  .command("revise")
  .description(
    "Have the LLM revise one team's blurb, the week intro, or the whole draft (the intro and every blurb, to one instruction) in the latest draft, following your instruction, through the same checks as a draft. Shows the change, and writes it only when you accept.",
  )
  .argument(
    "<team|intro|draft>",
    "the team's name, a nickname, or its place in the draft; intro, for the week intro; or draft, for the intro and every blurb",
  )
  .argument(
    "[instruction]",
    'what to change, such as "make it meaner"; not with --from',
  )
  .option("-y, --yes", "write a revision that passes the checks without asking")
  .option(
    "--prompt",
    "Print the revision instructions and prompt the LLM would be sent, for an assistant to write the revision. Hand its reply in with --from <file>.",
  )
  .option(
    "--from <file>",
    "Take an assistant's reply to revise --prompt through the same checks as the LLM's revision, then show the change and write it only when you accept.",
  )
  .option(
    "--keep",
    "With draft --from: write each section that fails the LLM gate anyway, as its best attempt, with a gate failure on each fault.",
  )
  .option(
    "--force",
    "With draft: revise the sections you edited since the tool wrote them too.",
  )
  .action(async (target, instruction, opts, cmd) => {
    const whole = isWholeDraft(target);
    const refusal =
      opts.prompt && opts.from !== undefined
        ? "--prompt prints the revision prompt and --from hands in the reply, so use one or the other."
        : opts.prompt && opts.yes
          ? "--yes writes a revision, so it can't go with --prompt."
          : opts.from !== undefined && instruction !== undefined
            ? "--from hands in a revision the assistant already wrote, so it takes no instruction."
            : opts.prompt && instruction === undefined
              ? 'revise --prompt needs an instruction: revise <team|intro|draft> "<instruction>" --prompt.'
              : (opts.keep || opts.force) && !whole
                ? "--keep and --force are for revise draft, so they can't go with one team or the intro."
                : opts.keep && opts.from === undefined
                  ? "--keep writes an assistant's failing sections, so it goes with revise draft --from <file>."
                  : undefined;
    if (refusal) {
      console.error(refusal);
      process.exitCode = 1;
      return;
    }
    const deps = systemDeps();
    // Commander's own error, as when <instruction> was required.
    const said = () =>
      instruction ??
      cmd.error("error: missing required argument 'instruction'");
    if (whole && opts.prompt) {
      const { system, prompt } = await assistantDraftRevisionPrompt(
        await workspace(deps),
        {
          instruction: said(),
          force: opts.force ?? false,
          onWarnings: printWarnings,
        },
      );
      console.log(`${system}\n\n${prompt}`);
      return;
    }
    if (whole) {
      await reviseWholeDraft(deps, { ...opts, instruction: said });
      return;
    }
    if (opts.prompt) {
      const { system, prompt } = await assistantRevisionPrompt(
        await workspace(deps),
        { target, instruction: said(), onWarnings: printWarnings },
      );
      console.log(`${system}\n\n${prompt}`);
      return;
    }
    const tty = process.stdin.isTTY && process.stdout.isTTY;
    const answer = {
      yes: opts.yes ?? false,
      onWarnings: printWarnings,
      ...(tty && {
        confirm: (change: RevisionChange) => {
          printChange(change);
          return ask("Write this revision? [y/N] ", /^y(es)?$/i);
        },
      }),
    };
    const result =
      opts.from === undefined
        ? await reviseSection(await workspace(deps), deps, {
            target,
            instruction: said(),
            ...answer,
          })
        : await assistantRevision(await workspace(deps), opts.from, {
            target,
            ...answer,
          });
    const decliner = opts.from === undefined ? "The LLM" : "The assistant";
    if (result.outcome === "accepted") {
      if (opts.yes) printChange(result);
      console.log(`Revised ${result.what} in ${shown(result.path)}.`);
      report(result.problems);
      return;
    }
    process.exitCode = 1;
    if (result.outcome === "rejected") {
      if (tty) {
        console.log("Not revised; nothing was written.");
      } else {
        printChange(result);
        console.log(
          "Not revised: with no terminal to ask in, nothing was written. Add --yes to write it.",
        );
      }
      return;
    }
    if (result.outcome === "declined") {
      console.log(`${decliner} declined: ${result.reason}`);
      console.log("Nothing was written.");
      return;
    }
    // The stop's message can end in its own fix, so it stands alone.
    console.log(
      result.outcome === "stopped"
        ? `${result.message}.\nThe revision stopped, so the draft is unchanged.`
        : opts.from === undefined
          ? `The revision still failed the check after ${GATE_RETRIES} retries, so it was discarded and the draft is unchanged:`
          : "The revision failed the check, so it was discarded and the draft is unchanged:",
    );
    for (const c of result.complaints) console.log(`  - ${c}`);
  });

program
  .command("move")
  .description(
    "Move a team's section, heading and blurb together, to another place in the latest draft. Group headings stay before the same places.",
  )
  .argument("<team>", "the team's name, a nickname, or its place in the draft")
  .argument("<place>", "the place to move it to, 1 to the number of teams")
  .action(async (team: string, place: string) => {
    const result = await move(await workspace(systemDeps()), team, place);
    printWarnings(result.warnings);
    if (!result.written) {
      console.log(
        `${result.name} is already at ${result.place} in ${result.file}, so nothing was written.`,
      );
      return;
    }
    console.log(`Moved ${result.name} to ${result.place} in ${result.file}:`);
    result.order.forEach((t, i) => {
      const start =
        t.startingPlace === undefined
          ? ""
          : ` (starting place ${t.startingPlace})`;
      const mark = t.team === result.team ? `  ← moved${start}` : "";
      console.log(`${String(i + 1).padStart(4)}  ${t.name}${mark}`);
    });
    console.log("Run lazy-pundit check to see the draft's problems.");
  });

program
  .command("preview")
  .description(
    "Serve a local page showing what you'd share if you published now; it follows each save of the draft.",
  )
  .action(async () => {
    const deps = systemDeps();
    const preview = await startPreview(await workspace(deps), deps);
    console.log(
      `Open ${preview.url} in VS Code's Simple Browser or any browser`,
    );
    process.once("SIGINT", () => {
      void preview.stop().then(() => process.exit(0));
    });
  });

program
  .command("stats")
  .description(
    "Summarise your published weeks for the demand test, to paste to the builder; nothing is sent.",
  )
  .action(async () => {
    const summary = await stats(await workspace(systemDeps()));
    console.log(summary.text);
  });

program
  .command("status")
  .description(
    "Print one line on where the league stands: last scored week, the latest draft's week, prose source (stat lines, LLM, assistant or mixed) and problems, whether it's published, and whether newer data on disk changed it. Nothing is fetched.",
  )
  .option("--all", ALL_HELP)
  .action(async (opts: { all?: boolean }) => {
    const deps = systemDeps();
    await oneOrAll(
      opts.all,
      deps,
      async (dir) => console.log((await status(dir, deps)).line),
      // Each status line starts with the league's slug.
      { headings: false },
    );
  });

program
  .command("refresh")
  .description(
    "Refetch the league and move the latest draft onto any new data, leaving your order and words.",
  )
  .option(
    "--full",
    "Fetch every week, not only the last 2 scored weeks and the one in progress.",
  )
  .option("--all", ALL_HELP)
  .action(async (opts: { full?: boolean; all?: boolean }) => {
    const deps = systemDeps();
    await oneOrAll(opts.all, deps, (dir) => refreshOne(dir, deps, opts));
  });

/** One league's refresh, and what it changed. */
async function refreshOne(dir: string, deps: Deps, opts: { full?: boolean }) {
  const result = await refresh(dir, deps, {
    full: opts.full === true,
  });
  printWarnings(result.warnings);
  if (result.methodChanged) {
    console.log(
      result.week === 0
        ? "The draft now records your settings' power-score method; a week-0 draft keeps the platform's order."
        : "The draft recorded another power-score method or weights: its starting order now follows your settings.",
    );
  }
  if (result.changes.length === 0) {
    if (!result.methodChanged && !result.fromLastComplete) {
      console.log(`No changes since ${result.dataAsOf}.`);
    }
  } else {
    console.log(
      `Data changed since ${result.dataAsOf}: week ${result.week} now stands on snapshot ${result.snapshot}.`,
    );
    if (result.newlyStale.length > 0) {
      console.log("Newly stale:");
      printProblems(result.newlyStale);
    }
  }
  if (result.scoredWeek !== undefined) {
    console.log(
      `week ${result.scoredWeek} is scored; start a week ${result.scoredWeek} draft`,
    );
  }
  report(result.problems);
}

program
  .command("publish")
  .description("Check and freeze the latest draft and write the plain text.")
  .option(
    "-y, --yes",
    "publish even with hard problems or a relaxed family-league persona, without asking; with --all, publish the leagues under Will publish without asking (held leagues stay held)",
  )
  .option(
    "--all",
    "Publish every league config.yaml lists whose latest draft isn't published, was changed since, or is missing a published file (then only the missing files are written, keeping the edition), after one question; a league that would ask first is held back. The clipboard is left alone.",
  )
  .action(async (opts: { yes?: boolean; all?: boolean }) => {
    if (opts.all) return publishEveryLeague(opts.yes ?? false);
    let asked = false;
    const deps = systemDeps();
    const result = await publish(await workspace(deps), deps, {
      yes: opts.yes ?? false,
      confirm: async (hard) => {
        asked = true;
        console.log("Hard problems:");
        printProblems(hard);
        return confirmPublish();
      },
      confirmRelaxed,
      onWarnings: printWarnings,
      onPreseasonNote: (note) => console.log(note),
      showPath: shown,
    });
    if (!result.published) {
      console.log(
        result.stoppedBy === "relaxed"
          ? "Not published, so nothing was written. Publish again to confirm, or lower the persona in persona.md and draft again."
          : "Back to editing; nothing was published.",
      );
      process.exitCode = 1;
      return;
    }
    const left = asked
      ? result.problems.filter((p) => p.severity === "soft")
      : result.problems;
    if (left.length > 0) report(left);
    if (result.keptEdition !== undefined) {
      console.log(
        `Week ${result.week} stays edition ${result.keptEdition}; wrote its missing files:`,
      );
    } else {
      console.log(`Published week ${result.week}:`);
      console.log(`  ${shown(result.publishedPath)}`);
    }
    for (const path of [...result.written, ...result.images]) {
      console.log(`  ${shown(path)}`);
    }
    for (const note of result.imageNotes) console.log(`${MARKS.warn} ${note}`);
    if (result.chromeNote) console.log(result.chromeNote);
    console.log(
      result.copied
        ? "Copied the text to the clipboard."
        : "No clipboard found; paste from the .txt file.",
    );
  });

/**
 * `publish --all`: one line per league, the leagues it will publish, one
 * y/N (or `--yes`, which a run with no terminal needs), then each published
 * league's files. A held league, an answer other than yes or a failed league
 * makes the exit non-zero.
 */
async function publishEveryLeague(yes: boolean): Promise<void> {
  if (refusedWithLeague()) return;
  const deps = systemDeps();
  const terminal = process.stdin.isTTY && process.stdout.isTTY;
  let failed = false;
  let publishing = false;
  const result = await publishAll(deps, {
    yes,
    ...(terminal && {
      confirm: (slugs: string[]) =>
        ask(
          `Publish ${slugs.length} league${slugs.length === 1 ? "" : "s"}? [y/N] `,
          /^y(es)?$/i,
        ),
    }),
    onPlanned: (league) => {
      if (league.outcome === "failed") {
        failed = true;
        console.error(`${MARKS.fail} ${league.slug}: ${league.reason}`);
        return;
      }
      console.log(league.line);
      if (league.outcome === "skipped") return;
      for (const note of league.notes) {
        console.log(note.replace(/^/gm, "  "));
      }
    },
    onSelected: (slugs) => {
      console.log("");
      console.log(
        slugs.length > 0
          ? `Will publish: ${slugs.join(", ")}`
          : "Nothing to publish.",
      );
    },
    onPublished: (outcome) => {
      // A blank line between the question and the first league published.
      if (!publishing) console.log("");
      publishing = true;
      if (outcome.outcome !== "done") {
        failed = true;
        console.error(`${MARKS.fail} ${outcome.slug}: ${outcome.reason}`);
        return;
      }
      const { week, written, keptEdition, images, imageNotes } = outcome.result;
      console.log(
        keptEdition !== undefined
          ? `Wrote ${outcome.slug} week ${week}'s missing files, keeping edition ${keptEdition}:`
          : `Published ${outcome.slug} week ${week}:`,
      );
      for (const path of [...written, ...images]) {
        console.log(`  ${shown(path)}`);
      }
      for (const note of imageNotes) console.log(`  ${MARKS.warn} ${note}`);
    },
    showPath: shown,
  });
  if (result.answer === "no one to ask") {
    console.error(
      "No terminal to ask in, so nothing was published. Add --yes to publish the leagues under Will publish.",
    );
  } else if (result.answer === "no") {
    console.log("Nothing was published.");
  }
  if (result.chromeNote) console.log(result.chromeNote);
  const held = result.leagues.some((l) => l.outcome === "held");
  const unanswered =
    result.answer === "no" || result.answer === "no one to ask";
  if (failed || held || unanswered) process.exitCode = 1;
}

program
  .command("transcripts")
  .description("Manage the workspace's LLM transcripts.")
  .command("delete")
  .description("Delete every LLM transcript in the workspace.")
  .action(async () => {
    const deps = systemDeps();
    const { path, files } = await deleteTranscripts(await workspace(deps));
    console.log(
      files > 0
        ? `Deleted ${files} LLM transcript${files === 1 ? "" : "s"} in ${shown(path)}.`
        : "No LLM transcripts to delete.",
    );
  });

/** The pundit cancelled a prompt, which ends setup rather than asking again. */
class SetupCancelled extends Error {}

/** Leagues this run of `init` has written, so a cancel says what it left. */
let leaguesReady = 0;

/** Whether the wizard's frame is open, so an error that ends it closes it. */
let frameOpen = false;

function openFrame(title: string): void {
  intro(title);
  frameOpen = true;
}

function closeFrame(message: string): void {
  outro(message);
  frameOpen = false;
}

/** A prompt's answer, or stops setup with nothing more written if the pundit cancels. */
function answered<T>(answer: T): Exclude<T, symbol> {
  if (isCancel(answer)) {
    throw new SetupCancelled(
      leaguesReady === 0
        ? "Setup cancelled. Nothing was written."
        : "Setup cancelled. Nothing was written for this league.",
    );
  }
  return answer as Exclude<T, symbol>;
}

/** The league ID the pundit picks from their Sleeper leagues, or types. */
async function askLeagueId(deps: Deps): Promise<string> {
  const accountName = answered(
    await text({
      message: "Your Sleeper username (leave empty to type a league ID)",
    }),
  )?.trim();
  if (accountName) {
    const leagues = await sleeperLeagues(deps, accountName);
    if (leagues.length === 0)
      log.warn(`${accountName} has no leagues this season.`);
    else {
      const picked = answered(
        await select({
          message: "Which league?",
          options: [
            ...leagues.map((l) => ({
              value: l.leagueId,
              label: `${l.name} (${l.season}, ${l.teams} teams)${l.setUpIn === undefined ? "" : `, set up in ${l.setUpIn}`}`,
            })),
            { value: "", label: "Type a league ID instead" },
          ],
        }),
      );
      if (picked) return picked;
    }
  }
  return answered(
    await text({
      message: "Sleeper league ID (the number in the league's URL)",
      validate: (v) => (v?.trim() ? undefined : "Enter the league ID."),
    }),
  ).trim();
}

/**
 * Asks for a league until one isn't set up yet and passes the live fetch,
 * with the ESPN cookie typed for it, if one was.
 */
async function askLeague(
  deps: Deps,
  punditName: string,
  platform: "sleeper" | "espn",
): Promise<{ league: LeagueCheck; cookie?: string }> {
  for (;;) {
    try {
      if (platform === "espn") return await askEspnLeague(deps, punditName);
      const leagueId = await askLeagueId(deps);
      await refuseLeagueSetUp(deps, { punditName, platform, leagueId });
      log.info("Fetching the league from Sleeper…");
      return { league: await checkLeague(deps, leagueId) };
    } catch (err) {
      if (!(err instanceof SetupRefusal)) throw err;
      log.error(err.message);
    }
  }
}

/**
 * An ESPN league by its typed ID, read with the cookie held or none, then
 * with a typed one for as long as ESPN asks for one, unless the pundit
 * chooses to type the ID again: a mistyped ID can be another private league.
 */
async function askEspnLeague(
  deps: Deps,
  punditName: string,
): Promise<{ league: LeagueCheck; cookie?: string }> {
  for (;;) {
    const leagueId = answered(
      await text({
        message: ESPN_LEAGUE_ID_PROMPT,
        validate: (v) => espnLeagueIdProblem(v ?? ""),
      }),
    ).trim();
    await refuseLeagueSetUp(deps, { punditName, platform: "espn", leagueId });
    const read = await readEspnLeague(deps, leagueId);
    if (read) return read;
  }
}

/** The league read, or undefined when the pundit chose to type its ID again. */
async function readEspnLeague(
  deps: Deps,
  leagueId: string,
): Promise<{ league: LeagueCheck; cookie?: string } | undefined> {
  let cookie: string | undefined;
  for (;;) {
    log.info("Fetching the league from ESPN…");
    try {
      const league = await checkEspnLeague(
        deps,
        leagueId,
        cookie === undefined ? {} : { cookie },
      );
      return cookie === undefined ? { league } : { league, cookie };
    } catch (err) {
      if (!(err instanceof CookieRefusal)) throw err;
      log.warn(err.message);
      const next = answered(
        await select({
          message: "Next?",
          options: [
            { value: "cookie", label: "Paste the espn_s2 cookie" },
            { value: "id", label: "Type the league ID again" },
          ],
        }),
      );
      if (next === "id") return undefined;
      cookie = await askCookie();
    }
  }
}

/** The ESPN cookie, after how to copy it, at a masked prompt. */
async function askCookie(): Promise<string> {
  log.info(ESPN_COOKIE_HELP);
  return askMasked("espn_s2 cookie", "Paste the cookie, or Esc.");
}

/** "1 character", "312 characters". */
function characters(n: number): string {
  return `${n} ${n === 1 ? "character" : "characters"}`;
}

/**
 * A secret at a prompt that shows only its length, trimmed, so a pasted
 * 300-character cookie stays on one line: clack's `password` masks each
 * character and wraps past the frame's gutter. Answered, it reads
 * "pasted, N characters".
 */
async function askMasked(message: string, emptyError: string): Promise<string> {
  // The frame's gutter, coloured as clack's own prompts colour it per state.
  const bar = (color: "gray" | "cyan" | "yellow") => styleText(color, S_BAR);
  const prompt = new PasswordPrompt({
    validate: (v) => (v?.trim() ? undefined : emptyError),
    render() {
      const head = `${bar("gray")}\n${symbol(this.state)}  ${message}\n`;
      const input = this.userInput ?? "";
      const length = input.trim().length;
      const count = input ? characters(length) : "";
      switch (this.state) {
        case "submit":
          return `${head}${bar("gray")}  ${styleText("dim", `pasted, ${characters(length)}`)}`;
        case "cancel":
          return `${head}${bar("gray")}  ${styleText(["strikethrough", "dim"], count)}${count ? `\n${bar("gray")}` : ""}`;
        case "error":
          return `${head.trim()}\n${bar("yellow")}  ${count}\n${styleText("yellow", S_BAR_END)}  ${styleText("yellow", this.error)}\n`;
        default:
          return `${head}${bar("cyan")}  ${count}${styleText(["inverse", "hidden"], "_")}\n${styleText("cyan", S_BAR_END)}\n`;
      }
    },
  });
  return (answered(await prompt.prompt()) ?? "").trim();
}

const SKIP = "skip";
const SKIP_REST = "skip-rest";
const SKIPS = [
  { value: SKIP, label: "Skip" },
  { value: SKIP_REST, label: "Skip the rest" },
];
/** A re-run step has no later steps to skip. */
const RERUN_SKIPS = SKIPS.slice(0, 1);

/** Step 3: the proposed handles, accepted as a list or renamed one at a time. */
async function askHandles(
  league: LeagueCheck,
  skips = SKIPS,
  proposed = proposedHandles(league),
): Promise<{ handles?: ManagerHandle[]; skipRest: boolean }> {
  let handles = proposed;
  if (handles.length === 0) return { skipRest: false };
  for (;;) {
    const picked = answered(
      await select({
        message:
          "Manager handles: lore's names for managers, each linked to their account. Pick one to rename it.",
        options: [
          { value: "accept", label: "Accept these handles" },
          ...handles.map((h) => ({
            value: h.account,
            label: `${h.handle} (${h.displayName})`,
          })),
          ...skips,
        ],
      }),
    );
    if (picked === "accept") return { handles, skipRest: false };
    if (picked === SKIP || picked === SKIP_REST) {
      log.warn(HANDLES_SKIPPED);
      return { skipRest: picked === SKIP_REST };
    }
    const i = handles.findIndex((h) => h.account === picked);
    const others = handles.filter((_, j) => j !== i).map((h) => h.handle);
    const renamed = answered(
      await text({
        message: `Handle for ${handles[i]?.displayName}`,
        initialValue: handles[i]?.handle ?? "",
        validate: (v) => handleProblem((v ?? "").trim(), others),
      }),
    ).trim();
    handles = handles.map((h, j) => (j === i ? { ...h, handle: renamed } : h));
  }
}

/** Step 6: the power-score method, the default on the first key. */
async function askMethod(skips = SKIPS): Promise<{
  method?: PowerScoreMethod;
  skipRest: boolean;
}> {
  const picked = answered(
    await select<string>({
      message: "How should the starting order be worked out?",
      options: [...METHOD_CHOICES, ...skips],
    }),
  );
  if (picked === SKIP || picked === SKIP_REST) {
    return { skipRest: picked === SKIP_REST };
  }
  return { method: picked as PowerScoreMethod, skipRest: false };
}

/** Step 7: the Anthropic key and spend cap, each asked only when missing. */
async function askKeyAndCap(
  deps: Deps,
  skipRest: boolean,
): Promise<{ key?: string; spendCap?: number; skipRest: boolean }> {
  const steps = await operatorSteps(deps);
  if (skipRest) {
    if (steps.askKey) log.warn(KEY_SKIPPED);
    return { skipRest };
  }
  let key: string | undefined;
  if (steps.askKey) {
    const asked = await askKey(deps);
    if (asked.key === undefined) return asked;
    key = asked.key;
  }
  if (!steps.askCap) {
    return key === undefined ? { skipRest: false } : { key, skipRest: false };
  }
  const spendCap = await askCap(deps, steps.spendCap);
  return { ...(key === undefined ? {} : { key }), spendCap, skipRest: false };
}

/** The Anthropic key, asked until one passes the live check or the step is skipped. */
async function askKey(
  deps: Deps,
  skips = SKIPS,
): Promise<{ key?: string; skipRest: boolean }> {
  log.info(KEY_EXPLANATION);
  for (;;) {
    const picked = answered(
      await select({
        message: "Add an Anthropic key?",
        options: [{ value: "key", label: "Enter a key" }, ...skips],
      }),
    );
    if (picked !== "key") {
      log.warn(KEY_SKIPPED);
      return { skipRest: picked === SKIP_REST };
    }
    const typed = await askMasked("Anthropic key", "Enter the key, or Esc.");
    log.info("Checking the key with Anthropic…");
    const { problem, warning } = await checkKey(deps, typed);
    if (problem) log.error(problem);
    else {
      if (warning) log.warn(warning);
      return { key: typed, skipRest: false };
    }
  }
}

/** The spend cap, which has no Skip, warned of when one call can't fit under it. */
async function askCap(deps: Deps, initial: number): Promise<number> {
  const spendCap = Number(
    answered(
      await text({
        message:
          "Spend cap: the most LLM calls may spend in a calendar month, in US dollars",
        initialValue: String(initial),
        validate: (v) => spendCapProblem(v ?? ""),
      }),
    ).trim(),
  );
  const tooSmall = await spendCapWarning(deps, spendCap);
  if (tooSmall) log.warn(tooSmall);
  return spendCap;
}

/**
 * Step 4: the league type, then each team's nicknames, accepted as a list or
 * changed a team at a time. A re-run starts from `lore.md`'s type and nicknames.
 */
async function askLore(
  league: LeagueCheck,
  handles: ManagerHandle[],
  skips = SKIPS,
  rerun: { type?: LeagueType; nicknames?: TeamNicknames[] } = {},
): Promise<{ lore?: LoreAnswers; skipRest: boolean }> {
  log.info(LORE_NOTICE);
  const type = answered(
    await select<string>({
      message: "What kind of league is this?",
      options: [...LEAGUE_TYPE_CHOICES, ...skips],
      ...(rerun.type ? { initialValue: rerun.type } : {}),
    }),
  );
  if (type === SKIP || type === SKIP_REST) {
    return { skipRest: type === SKIP_REST };
  }
  const withNicknames = (all: TeamNicknames[], i: number, typed: string) =>
    all.map((t, j) => (j === i ? { ...t, nicknames: nicknamesOf(typed) } : t));
  let nicknames = rerun.nicknames ?? proposedNicknames(league, handles);
  for (;;) {
    const picked = answered(
      await select({
        message:
          "The nicknames each team goes by. Pick a team to change its nicknames.",
        options: [
          { value: "accept", label: "Accept these nicknames" },
          ...nicknames.map((t) => ({
            value: t.team,
            label: `${t.teamName}: ${t.nicknames.join(", ") || "none"}`,
          })),
        ],
      }),
    );
    if (picked === "accept") {
      log.info(LORE_CLOSING);
      return { lore: { type: type as LeagueType, nicknames }, skipRest: false };
    }
    const i = nicknames.findIndex((t) => t.team === picked);
    const typed = answered(
      await text({
        message: `Nicknames for ${nicknames[i]?.teamName}, separated by commas`,
        initialValue: nicknames[i]?.nicknames.join(", ") ?? "",
        validate: (v) =>
          nicknamesProblem(
            league,
            handles,
            withNicknames(nicknames, i, v ?? ""),
          ),
      }),
    );
    nicknames = withNicknames(nicknames, i, typed);
  }
}

/** Step 5: the stakes, No on the first key, then the family league. */
async function askStakes(
  type: LeagueType | undefined,
  skips = SKIPS,
): Promise<{ stakes?: StakesAnswers; skipRest: boolean }> {
  const atStake = answered(
    await select<string>({
      message: STAKES_QUESTION,
      options: [
        { value: "no", label: "No, bragging rights only" },
        { value: "yes", label: "Yes" },
        ...skips,
      ],
    }),
  );
  if (atStake === SKIP || atStake === SKIP_REST) {
    return { skipRest: atStake === SKIP_REST };
  }
  let stakes: StakesAnswers["stakes"] = "none";
  if (atStake === "yes") {
    const buyIn = Number(
      answered(
        await text({
          message: "Buy-in per team, in US dollars",
          validate: (v) => buyInProblem(v ?? ""),
        }),
      ).trim(),
    );
    const payouts = payoutsOf(
      answered(
        await text({
          message:
            "Payouts by place, first place first: dollars such as $100, or shares of the pot such as 70%",
          initialValue: WINNER_TAKES_ALL.join(", "),
          validate: (v) => payoutsProblem(v ?? ""),
        }),
      ),
    );
    const picked = answered(
      await multiselect<string>({
        message:
          "Which of these house rules does the league play? (space picks)",
        options: COMMON_HOUSE_RULES.map((r) => ({
          value: r.id,
          label: r.name,
        })),
        required: false,
      }),
    );
    const houseRules: StakesFields["houseRules"] = [];
    for (const rule of COMMON_HOUSE_RULES.filter((r) =>
      picked.includes(r.id),
    )) {
      const outcome = answered(
        await text({
          message: `${rule.name}: its outcome, in dollars such as $10, FAAB such as 5 FAAB, or words`,
          validate: (v) => outcomeProblem(v ?? ""),
        }),
      ).trim();
      houseRules.push({ rule, outcome });
    }
    stakes = { buyIn, payouts, houseRules };
  }
  const familyLeague = answered(
    await confirm({
      message:
        "Is this a family league, read by people of any age? Every persona then stays clean.",
      initialValue: familyLeagueDefault(type),
    }),
  );
  return { stakes: { stakes, familyLeague }, skipRest: false };
}

/** Step 8: the persona, preselected from the league type, with each preset sample. */
async function askPersona(
  type: LeagueType | undefined,
  familyLeague: boolean,
): Promise<PresetName | undefined> {
  const picked = answered(
    await select<string>({
      message: "Which persona should the prose be written in?",
      initialValue: personaDefault(type),
      options: [
        ...Object.entries(PRESETS).map(([value, p]) => ({
          value,
          label: p.name,
          hint: [
            familyLeagueLowers(value as PresetName, familyLeague),
            p.sample,
          ]
            .filter(Boolean)
            .join(" "),
        })),
        { value: SKIP, label: "Skip" },
      ],
    }),
  );
  return picked === SKIP ? undefined : (picked as PresetName);
}

/**
 * Asks for the workspace folder until one is accepted, questioning a last part
 * that ends in a dot before anything is checked or made.
 */
async function askFolder(
  deps: Deps,
  punditName: string,
  league: LeagueCheck,
): Promise<{ slug: string; dir: string }> {
  const emptyAnswer = await defaultWorkspaceFolder(deps, league);
  const { reason } = emptyAnswer;
  if (reason !== undefined && "workspaceYoureIn" in reason) {
    log.info(
      `A new workspace goes next to ${reason.workspaceYoureIn}, the workspace you're in.`,
    );
  } else if (reason !== undefined) {
    log.info("A new workspace goes in the folder you're in.");
  }
  for (;;) {
    const typed = answered(
      await text({
        message: `Workspace folder (leave empty for ${emptyAnswer.dir})`,
      }),
    )?.trim();
    const fixed = typed ? withoutTrailingDots(typed) : undefined;
    const dir =
      typed && fixed
        ? answered(
            await select({
              message: `${typed} ends in a dot. Which folder?`,
              options: [
                { value: fixed, label: fixed },
                { value: typed, label: `${typed}, as typed` },
              ],
            }),
          )
        : typed;
    try {
      return await checkWorkspace(deps, {
        punditName,
        league,
        ...(dir ? { dir } : {}),
      });
    } catch (err) {
      if (!(err instanceof SetupRefusal)) throw err;
      log.error(err.message);
    }
  }
}

/** One league through every step, or false if the platform stops setup. */
async function setUpLeague(deps: Deps): Promise<boolean> {
  const punditName = answered(
    await text({
      message: "Your pundit name",
      initialValue: (await defaultPunditName(deps)) ?? "",
      validate: (v) => punditNameProblem(v ?? ""),
    }),
  );
  const platform = answered(
    await select<PlatformChoice>({
      message: "Which platform is the league on?",
      options: [
        { value: "sleeper", label: "Sleeper" },
        { value: "espn", label: "ESPN" },
        { value: "yahoo", label: "Yahoo" },
      ],
    }),
  );
  const stop = platformStop(platform);
  // Yahoo always stops; its check narrows the platform for askLeague.
  if (stop !== undefined || platform === "yahoo") {
    if (stop !== undefined) log.warn(stop);
    return false;
  }
  const { league, cookie } = await askLeague(deps, punditName, platform);
  log.success(`${league.name}, ${league.season}: ${league.teams} teams.`);
  for (const warning of league.warnings) log.warn(warning);
  const folder = await askFolder(deps, punditName, league);
  log.info(changeAnswersNote(deps, { ...folder, platform: league.platform }));
  const where = { punditName, league, dir: folder.dir };
  const handles = await askHandles(league);
  const lore = handles.skipRest
    ? { skipRest: true }
    : await askLore(league, handles.handles ?? []);
  const type = "lore" in lore ? lore.lore?.type : undefined;
  const stakes = lore.skipRest ? { skipRest: true } : await askStakes(type);
  const staked = "stakes" in stakes ? stakes.stakes : undefined;
  const method = stakes.skipRest ? { skipRest: true } : await askMethod();
  const { skipRest, ...person } = await askKeyAndCap(deps, method.skipRest);
  const persona = skipRest
    ? undefined
    : await askPersona(type, staked?.familyLeague ?? false);
  const workspace = await setUpWorkspace(deps, {
    ...where,
    ...(handles.handles ? { handles: handles.handles } : {}),
    ...("lore" in lore && lore.lore ? { lore: lore.lore } : {}),
    ...(staked ? { stakes: staked } : {}),
    ...("method" in method && method.method ? { method: method.method } : {}),
    ...person,
    ...(persona ? { persona } : {}),
    ...(cookie ? { cookie } : {}),
  });
  leaguesReady++;
  log.success(
    `Workspace ready in ${workspace.dir}. Next: lazy-pundit --league ${workspace.slug} draft`,
  );
  return true;
}

program
  .command("init")
  .description("Set up a league, step by step.")
  .action(async () => {
    if (!process.stdin.isTTY) {
      throw new SetupRefusal("init asks questions, so run it in a terminal.");
    }
    const deps = systemDeps();
    openFrame("Lazy Pundit setup");
    while (await setUpLeague(deps)) {
      const another = answered(
        await confirm({
          message: "Set up another league?",
          initialValue: false,
        }),
      );
      if (!another) break;
    }
    closeFrame(
      leaguesReady > 0
        ? "Run lazy-pundit setup in a workspace to see its setup checklist."
        : "Nothing was written.",
    );
  });

const STATUS_MARKS: Record<ChecklistItem["status"], string> = {
  done: "✓",
  default: "·",
  skipped: "-",
};

program
  .command("setup")
  .description("Show the setup checklist: each step, done, skipped or default.")
  .argument("[step]", "a step to re-run on its own, such as lore or cap")
  .action(async (step) => {
    const deps = systemDeps();
    if (step === undefined) {
      for (const item of await setupChecklist(deps, await workspace(deps))) {
        console.log(
          `${STATUS_MARKS[item.status]} ${item.step}: ${item.status}${item.note ? `, ${item.note}` : ""}`,
        );
      }
      return;
    }
    if (!isRerunStep(step)) {
      throw new SetupRefusal(rerunStop(step) ?? `No setup step ${step}.`);
    }
    // Before any question, so none is answered for nothing. A step that
    // doesn't edit workspace.md doesn't look for one here.
    if (editsWorkspace(step)) {
      await refuseUneditableWorkspace(await workspace(deps), step);
    }
    if (step === "espn") await espnWorkspaceLeague(await workspace(deps));
    if (!process.stdin.isTTY) {
      throw new SetupRefusal(
        `setup ${step} asks questions, so run it in a terminal.`,
      );
    }
    const dir = await workspace(deps);
    openFrame(`Lazy Pundit setup ${step}`);
    const rerun = await askRerun(deps, dir, step);
    let confirmed: string[] = [];
    const { written, warnings } = await rerunStep(deps, dir, rerun, (edit) => {
      confirmed = edit.warnings;
      return confirmOverwrite(edit);
    });
    // A confirm already showed its warnings, with the diff.
    for (const warning of warnings) {
      if (!confirmed.includes(warning)) log.warn(warning);
    }
    closeFrame(written ? `${step} set.` : `${step} left as it was.`);
  });

/** One step's answers, asked as `init` asks them, with no Skip the rest. */
async function askRerun(
  deps: Deps,
  dir: string,
  step: RerunStep,
): Promise<StepRerun> {
  const { type, familyLeague } = await rerunPreselections(dir);
  switch (step) {
    case "handles": {
      const { league, proposed } = await rerunLeague(deps, dir);
      const { handles } = await askHandles(league, RERUN_SKIPS, proposed);
      return { step, league, ...(handles ? { handles } : {}) };
    }
    case "lore": {
      const { league, linked } = await rerunLeague(deps, dir);
      const nicknames = await rerunNicknames(dir, league, linked);
      const { lore } = await askLore(league, linked, RERUN_SKIPS, {
        ...(type ? { type } : {}),
        nicknames,
      });
      return { step, league, ...(lore ? { lore } : {}) };
    }
    case "stakes": {
      const { stakes } = await askStakes(type, RERUN_SKIPS);
      return { step, ...(stakes ? { stakes } : {}) };
    }
    case "method": {
      const { method } = await askMethod(RERUN_SKIPS);
      return { step, ...(method ? { method } : {}) };
    }
    case "espn":
      return { step, ...(await askNewCookie(deps, dir)) };
    case "key": {
      const { key } = await askKey(deps, RERUN_SKIPS);
      return { step, ...(key ? { key } : {}) };
    }
    case "cap": {
      log.info(await spendCapNote(deps));
      const { spendCap } = await operatorSteps(deps);
      return { step, spendCap: await askCap(deps, spendCap) };
    }
    case "persona": {
      const persona = await askPersona(type, familyLeague);
      return { step, ...(persona ? { persona } : {}) };
    }
  }
}

/**
 * `setup espn`: a new cookie, asked until ESPN reads the workspace's league
 * with it, or nothing when skipped, which keeps the stored one.
 */
async function askNewCookie(
  deps: Deps,
  dir: string,
): Promise<{ cookie?: string }> {
  const { leagueId, season } = await espnWorkspaceLeague(dir);
  if (deps.env.espnS2 !== undefined) {
    log.warn(
      "LAZY_PUNDIT_ESPN_S2 is set, so ESPN gets it instead of the stored cookie until it's unset.",
    );
  }
  for (;;) {
    const picked = answered(
      await select({
        message: "Save a new espn_s2 cookie?",
        options: [{ value: "cookie", label: "Paste a cookie" }, ...RERUN_SKIPS],
      }),
    );
    if (picked !== "cookie") return {};
    const cookie = await askCookie();
    log.info("Checking the cookie with ESPN…");
    try {
      await checkEspnLeague(deps, leagueId, { cookie, season });
      return { cookie };
    } catch (err) {
      if (!(err instanceof CookieRefusal)) throw err;
      log.error(err.message);
    }
  }
}

/** Shows a file's hand edits against the step's text and asks to overwrite, defaulting to No. */
async function confirmOverwrite(edit: HandEdit): Promise<boolean> {
  log.warn(
    `${shown(edit.file)} differs from what this step writes (- the file, + the step):\n${edit.diff}`,
  );
  for (const warning of edit.warnings) log.warn(warning);
  return answered(
    await confirm({
      message: `Overwrite ${shown(edit.file)}?`,
      initialValue: false,
    }),
  );
}

program
  .command("doctor")
  .description("Check Node, your config and credentials, and each workspace.")
  .action(async () => {
    const result = await doctor(systemDeps());
    console.log(`lazy-pundit ${VERSION}`);
    for (const c of result.checks) {
      console.log(`${MARKS[c.status]} ${c.subject}: ${c.message}`);
      if (c.fix) console.log(`    Fix: ${c.fix}`);
    }
    if (!result.ok) process.exitCode = 1;
  });

try {
  await program.parseAsync();
} catch (err) {
  if (
    err instanceof WorkspaceFileError ||
    err instanceof ConfigFileError ||
    err instanceof DraftExistsError ||
    err instanceof DraftRefusal ||
    err instanceof AssistantRefusal ||
    err instanceof RevisionRefusal ||
    err instanceof MoveRefusal ||
    err instanceof FetchError ||
    err instanceof PublishWriteError ||
    err instanceof SetupRefusal ||
    err instanceof StatsTableRefusal ||
    err instanceof SetupCancelled
  ) {
    // A cancel keeps its look: the cancelled prompt already ended the frame.
    if (frameOpen && !(err instanceof SetupCancelled)) {
      cancel(err.message, { output: process.stderr });
    } else {
      console.error(err.message);
    }
    process.exitCode = 1;
  } else {
    throw err;
  }
}
