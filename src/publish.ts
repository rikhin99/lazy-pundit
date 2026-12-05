import { readFile, rm, stat } from "node:fs/promises";
import { join, relative } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  type CheckedDraft,
  checkDraft,
  isBlurbProblem,
  type Problem,
} from "./check.ts";
import { noChromeFound } from "./chrome.ts";
import type { Deps } from "./deps.ts";
import { list } from "./evidence-pack.ts";
import {
  rawFrontMatterValue,
  setFrontMatterValue,
  WorkspaceFileError,
} from "./front-matter.ts";
import type { PersonaRecord } from "./persona.ts";
import { renderPlainText } from "./plain-text.ts";
import {
  frozenCopy,
  lastPublished,
  type PublishRecord,
  parseRanking,
  publishRecordOf,
  type RankingMeta,
} from "./ranking-file.ts";
import { freshDataWarnings } from "./refresh.ts";
import { houseRuleOutcomes, logRecord } from "./stakes.ts";
import {
  renderBroadcast,
  renderTabloid,
  stylePageInput,
} from "./style-pages.ts";
import { writeOutput, writeWorkspaceFile } from "./workspace-files.ts";

export interface PublishOptions {
  /** Publish even with hard problems, without asking (`--yes`). */
  yes?: boolean;
  /**
   * Asked once when the draft has hard problems: true is Publish anyway,
   * false is Back to editing. With no one to ask, it's Back to editing.
   */
  confirm?: (hard: Problem[]) => Promise<boolean>;
  /**
   * Asked when the draft's persona relaxes the family league and differs from
   * the persona of the last ranking published (or none was): true publishes.
   * With no one to ask, it's No. `yes` skips it too.
   */
  confirmRelaxed?: (persona: PersonaRecord) => Promise<boolean>;
  /**
   * Told the data-changed warning or the failed fetch's note before anything
   * is asked or written. The result carries them too.
   */
  onWarnings?: (warnings: string[]) => void;
  /**
   * Told the preseason note, on a week-0 draft, after the warnings and before
   * anything is asked or written. The result carries it too.
   */
  onPreseasonNote?: (note: string) => void;
  /**
   * How a `PublishWriteError` shows a file's path: the CLI's own way, so the
   * message matches the paths it lists. Relative to the league workspace when
   * not given.
   */
  showPath?: (path: string) => string;
}

export type PublishResult =
  | {
      published: true;
      week: number;
      /** The frozen copy. */
      publishedPath: string;
      /** The plain text file. */
      textPath: string;
      /** Each publish style's page: `week-NN.tabloid.html`, then `week-NN.broadcast.html`. */
      stylePaths: string[];
      /**
       * Each published output this publish wrote, in that order: all of them,
       * or, keeping the edition, only those that were missing.
       */
      written: string[];
      /**
       * The frozen copy's edition, when the week was published, outputs
       * missing: the frozen copy was left as it was, and only the missing
       * published outputs were written.
       */
      keptEdition?: number;
      /**
       * Each style image written, `week-NN.<style>.png` beside its page: not
       * published outputs, so one missing never changes the publish state.
       */
      images: string[];
      /** For each style page whose image Chrome failed on, why and what to do. */
      imageNotes: string[];
      /** When style pages were written but no Chrome was found: no images. */
      chromeNote?: string;
      /** The plain text, as written and copied. */
      text: string;
      /** Whether the text reached a clipboard. */
      copied: boolean;
      /** The problems published with, hard first. */
      problems: Problem[];
      /** The data-changed warning, or a note that the fetch failed. */
      warnings: string[];
      /** The preseason note, on a week-0 draft. */
      preseasonNote?: string;
    }
  | {
      /** Nothing was written. */
      published: false;
      /** Hard problems, or a relaxed persona the pundit didn't confirm. */
      stoppedBy: "hard" | "relaxed";
      week: number;
      problems: Problem[];
      warnings: string[];
    };

/**
 * Checks the latest draft and diffs fresh data against its snapshot, warning
 * without re-snapshotting. Then it freezes the draft as `week-NN.published.md`,
 * renders the plain text from the frozen copy into `week-NN.txt`, writes each
 * publish style's page beside it, and copies the text to the clipboard. Hard problems are put to `confirm` first; soft ones are only
 * returned.
 */
export async function publish(
  workspaceDir: string,
  deps: Deps,
  opts: PublishOptions = {},
): Promise<PublishResult> {
  const prepared = await preparePublish(workspaceDir, deps);
  const { week, problems, hard, warnings, preseasonNote } = prepared;
  opts.onWarnings?.(warnings);
  if (preseasonNote) opts.onPreseasonNote?.(preseasonNote);

  if (hard.length > 0 && !opts.yes && !(await opts.confirm?.(hard))) {
    return { published: false, stoppedBy: "hard", week, problems, warnings };
  }
  if (!opts.yes) {
    const persona = await relaxedPersona(prepared);
    if (persona && !(await opts.confirmRelaxed?.(persona))) {
      return {
        published: false,
        stoppedBy: "relaxed",
        week,
        problems,
        warnings,
      };
    }
  }
  return writePublished(prepared, deps, {
    showPath: opts.showPath ?? ((path) => relative(workspaceDir, path)),
  });
}

/**
 * The latest draft checked for publishing, with what publishing it says
 * before anything is asked. Nothing is written yet but the draft's auto-tags.
 */
export interface PreparedPublish {
  checked: CheckedDraft;
  week: number;
  /** The problems it would be published with, hard first. */
  problems: Problem[];
  /** Its hard problems, which the publish confirm asks about. */
  hard: Problem[];
  /** The data-changed warning, or a note that the fetch failed. */
  warnings: string[];
  /** The preseason note, on a week-0 draft. */
  preseasonNote?: string;
  /** The week's own frozen copy, before this publish. */
  ownCopy: LastEdition | undefined;
  /**
   * The published outputs that aren't there, by file name, when the week is
   * published, outputs missing: publishing it writes only these and keeps
   * the frozen copy.
   */
  missing?: Set<string>;
}

/**
 * Checks the latest draft, as `publish` does first, and diffs fresh data
 * against its snapshot, warning without re-snapshotting.
 */
export async function preparePublish(
  workspaceDir: string,
  deps: Deps,
): Promise<PreparedPublish> {
  const checked = await checkDraft(workspaceDir);
  const name = `${checked.stem}.published.md`;
  const ownCopy = await lastEdition(join(checked.dir, name), name);
  const warnings = [
    ...checked.warnings,
    ...(await freshDataWarnings(workspaceDir, checked, deps)),
    ...(ownCopy?.warnings ?? []),
  ];
  const preseasonNote = preseasonNoteOf(checked);
  // A frozen copy that can't be read is replaced, so only one that can be is
  // compared.
  const { missing } = ownCopy?.meta !== undefined ? await stateOf(checked) : {};
  return {
    checked,
    week: checked.week,
    problems: checked.problems,
    hard: checked.problems.filter((p) => p.severity === "hard"),
    warnings,
    ownCopy,
    ...(preseasonNote && { preseasonNote }),
    ...(missing && { missing }),
  };
}

/** Where a ranking week's draft stands against its frozen copy. */
export type PublishState =
  | "published"
  | "published, outputs missing"
  | "changed since publishing"
  | "not published";

/**
 * The draft against its week's frozen copy: published when freezing the draft
 * as it stands, with that copy's publish record, gives that copy back, and
 * published, outputs missing when a published output isn't there as a file
 * too. A refresh that found no change moves only `checked_at`, so that line
 * isn't compared.
 */
export async function publishStateOf(
  checked: CheckedDraft,
): Promise<PublishState> {
  return (await stateOf(checked)).state;
}

/**
 * `publishStateOf`'s state, with the missing published outputs by file name
 * when it is published, outputs missing.
 */
async function stateOf(
  checked: CheckedDraft,
): Promise<{ state: PublishState; missing?: Set<string> }> {
  const name = `${checked.stem}.published.md`;
  const frozen = await readIfThere(join(checked.dir, name));
  if (frozen === undefined) return { state: "not published" };
  const { meta } = parseRanking(name, frozen);
  const draft = setFrontMatterValue(
    name,
    checked.text,
    "checked_at",
    meta.checked_at,
  );
  const refrozen = frozenCopy(
    name,
    draft,
    publishRecordOf(meta, checked.ranking.meta),
  );
  if (refrozen !== frozen) return { state: "changed since publishing" };
  const missing = await missingOutputs(checked);
  return missing.size > 0
    ? { state: "published, outputs missing", missing }
    : { state: "published" };
}

/**
 * The checked draft's published outputs, by file name, that aren't there as a
 * file: a folder in the way counts as missing.
 */
async function missingOutputs({
  dir,
  stem,
}: CheckedDraft): Promise<Set<string>> {
  const files = [
    `${stem}.txt`,
    ...PUBLISH_STYLES.map(([, file]) => `${stem}.${file}.html`),
  ];
  const missing = new Set<string>();
  for (const file of files) {
    if (!(await isFile(join(dir, file)))) missing.add(file);
  }
  return missing;
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw err;
  }
}

async function readIfThere(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw err;
  }
}

/**
 * The draft's persona when it relaxes the family league and differs from the
 * persona of the last ranking published (or none was), which publishing asks
 * about first.
 */
export async function relaxedPersona({
  checked,
  ownCopy,
}: PreparedPublish): Promise<PersonaRecord | undefined> {
  const { persona } = checked.ranking.meta;
  if (!persona.family_league_relaxed) return undefined;
  // This week's own frozen copy counts, so a republish isn't asked again,
  // unless it can't be read: then the persona counts as changed.
  const last = ownCopy
    ? ownCopy.meta
    : (await lastPublished(checked.dir, checked.week))?.ranking.meta;
  const unchanged =
    last !== undefined && isDeepStrictEqual(last.persona, persona);
  return unchanged ? undefined : persona;
}

/**
 * Freezes a prepared draft, writes its plain text and style pages, and copies
 * the text to the clipboard unless `copy` is false. Nothing is asked.
 */
export async function writePublished(
  {
    checked,
    ownCopy,
    week,
    problems,
    warnings,
    preseasonNote,
    missing,
  }: PreparedPublish,
  deps: Deps,
  {
    showPath: shown,
    copy = true,
  }: { showPath: (path: string) => string; copy?: boolean },
): Promise<Extract<PublishResult, { published: true }>> {
  const { dir, stem } = checked;
  const name = `${stem}.published.md`;
  const publishedPath = join(dir, name);
  // The frozen copy is the checked draft with its edition, so the draft's
  // parse and order evidence render it. Every output is rendered before the
  // first write, so a rendering failure leaves nothing half-published.
  const text = renderPlainText(
    checked.ranking,
    checked.league,
    checked.order,
    checked.baseline,
  );
  // A week published, outputs missing keeps its frozen copy and edition, and
  // writes only what's missing.
  const kept = missing !== undefined && ownCopy !== undefined;
  const wanted = (file: string) => !kept || missing.has(file);
  const allPages = stylePages(stem, checked);
  const pages = allPages.filter(([, file]) => wanted(file));
  let edition: number;
  if (kept) {
    edition = ownCopy.edition;
  } else {
    const record = publishRecord(ownCopy, checked, deps.clock.now());
    edition = record.edition;
    try {
      await writeWorkspaceFile(
        publishedPath,
        frozenCopy(name, checked.text, record),
      );
    } catch (cause) {
      // A frozen copy this build can't read back is a bug, not a write to clear.
      if (!(cause as NodeJS.ErrnoException).code) throw cause;
      const { why, fix } = unwritable(cause);
      throw new PublishWriteError(
        `Week ${week} wasn't published: couldn't write its frozen copy to ${shown(publishedPath)}: ${why}. Nothing else was written or copied. ${fix}, then run \`lazy-pundit publish\` again in the league's workspace.`,
        { cause },
      );
    }
  }
  // From here the week is published, so an output that can't be written ends
  // on a message saying what was done and how to write what's missing.
  const unwritten = (
    failure: Omit<UnwrittenOutput, "week" | "edition" | "kept">,
  ) =>
    new PublishWriteError(
      unwrittenMessage({ week, edition, kept, ...failure }),
      { cause: failure.cause },
    );
  const textPath = join(dir, `${stem}.txt`);
  const writesText = wanted(`${stem}.txt`);
  if (writesText) {
    try {
      await writeOutput(textPath, text);
    } catch (cause) {
      const notDone = [
        ...(copy ? ["the text wasn't copied"] : []),
        ...(pages.length > 0 ? ["no style page was written"] : []),
      ].join(", and ");
      throw unwritten({
        done: "",
        what: "its text",
        path: shown(textPath),
        cause,
        notDone: notDone && `${notDone[0]?.toUpperCase()}${notDone.slice(1)}.`,
      });
    }
  }
  const copied = copy && (await deps.clipboard.write(text));
  // The last edition's style image of each page about to be written goes
  // first, so a page that can't be written, a page Chrome fails on or a
  // machine without Chrome never leaves an older edition's image to post. One
  // that can't be removed (a folder in the way) fails its write later instead.
  for (const [, file] of pages) {
    await rm(styleImageOf(join(dir, file)), { force: true }).catch(() => {});
  }
  // The text is in hand by now, so a page that can't be written doesn't
  // cost it.
  const written: { style: string; path: string }[] = [];
  for (const [i, [style, file, html]] of pages.entries()) {
    const path = join(dir, file);
    try {
      await writeOutput(path, html);
    } catch (cause) {
      throw unwritten({
        done: doneBefore({
          shown,
          textPath,
          writesText,
          copy,
          copied,
          written,
        }),
        what: `the ${style} page`,
        path: shown(path),
        cause,
        notDone: pages
          .slice(i + 1)
          .map(([s]) => `The ${s} page wasn't written either.`)
          .join(" "),
      });
    }
    written.push({ style, path });
  }
  const images = await writeStyleImages(written, deps, shown);

  return {
    published: true,
    week,
    publishedPath,
    textPath,
    stylePaths: allPages.map(([, file]) => join(dir, file)),
    written: [...(writesText ? [textPath] : []), ...written.map((w) => w.path)],
    ...(kept && { keptEdition: edition }),
    ...images,
    text,
    copied,
    problems,
    warnings,
    ...(preseasonNote && { preseasonNote }),
  };
}

/** A style page's style image: `week-NN.<style>.png` beside it. */
function styleImageOf(page: string): string {
  return page.replace(/\.html$/, ".png");
}

/**
 * Writes each written style page's style image beside it, in one Chrome run.
 * A failure here is only a note: the week is published by now.
 */
async function writeStyleImages(
  pages: { style: string; path: string }[],
  deps: Deps,
  shown: (path: string) => string,
): Promise<{ images: string[]; imageNotes: string[]; chromeNote?: string }> {
  if (pages.length === 0) return { images: [], imageNotes: [] };
  if (!(await deps.chrome.find())) {
    const { why, fix } = noChromeFound(deps.chrome);
    return {
      images: [],
      imageNotes: [],
      chromeNote: `${why}, so no style images were made. ${fix}; until then, open each style page in a browser and screenshot it.`,
    };
  }
  const captures = await deps.chrome
    .capture(pages.map((p) => p.path))
    .catch((err: Error) => pages.map(() => ({ why: err.message })));
  const images: string[] = [];
  const imageNotes: string[] = [];
  for (const [i, { style, path }] of pages.entries()) {
    const capture = captures[i] ?? { why: "Chrome gave no image" };
    let why: string;
    if ("png" in capture) {
      try {
        await writeOutput(styleImageOf(path), capture.png);
        images.push(styleImageOf(path));
        continue;
      } catch (cause) {
        why = `couldn't write ${shown(styleImageOf(path))}: ${unwritable(cause).why}`;
      }
    } else {
      why = capture.why;
    }
    imageNotes.push(
      `Couldn't make the ${style} page's style image: ${why}. Open ${shown(path)} in a browser and screenshot it.`,
    );
  }
  return { images, imageNotes };
}

/**
 * What a publish did before a style page failed, each part after ", ": the
 * clipboard copy, when the text was there already, then what it wrote.
 */
function doneBefore(d: {
  shown: (path: string) => string;
  textPath: string;
  writesText: boolean;
  copy: boolean;
  copied: boolean;
  written: { style: string; path: string }[];
}): string {
  const noClipboard = " (no clipboard found; paste from the .txt file)";
  const clipboard = !d.copy
    ? ""
    : d.writesText
      ? d.copied
        ? " and copied it to the clipboard"
        : noClipboard
      : d.copied
        ? ", copied its text to the clipboard"
        : noClipboard;
  const wrote = [
    ...(d.writesText ? [`its text to ${d.shown(d.textPath)}${clipboard}`] : []),
    ...d.written.map((w) => `the ${w.style} page to ${d.shown(w.path)}`),
  ];
  return `${d.writesText ? "" : clipboard}${wrote.length > 0 ? `, wrote ${wrote.join(" and ")}` : ""}`;
}

/**
 * The preseason note a week-0 draft is published with: it has no starting
 * order, and which teams have no blurb, by their headings. None at a later week.
 */
function preseasonNoteOf({ ranking }: CheckedDraft): string | undefined {
  if (ranking.meta.week !== 0) return undefined;
  const noBlurb = ranking.entries.flatMap((e) =>
    e.kind === "team" && e.blurb.trim() === "" ? [e.label] : [],
  );
  if (noBlurb.length === 0) return "Note: week 0 has no starting order.";
  const teams =
    noBlurb.length === 1 ? "1 team has" : `${noBlurb.length} teams have`;
  return `Note: week 0 has no starting order, and ${teams} no blurb: ${list(noBlurb)}.`;
}

/**
 * Each publish style's page, rendered from the frozen copy (the checked draft
 * with its edition), by its file name `week-NN.<style>.html`.
 */
function stylePages(
  stem: string,
  checked: CheckedDraft,
): [style: string, file: string, html: string][] {
  const input = stylePageInput(checked);
  return PUBLISH_STYLES.map(([style, file, render]) => [
    style,
    `${stem}.${file}.html`,
    render(input),
  ]);
}

/** Each publish style, with its page's file name part and its renderer. */
const PUBLISH_STYLES = [
  ["Tabloid", "tabloid", renderTabloid],
  ["Broadcast", "broadcast", renderBroadcast],
] as const;

/**
 * `publish` couldn't write one of its files. The frozen copy first: nothing
 * was published. Then `week-NN.txt` or a style page: the week is published,
 * and the message says what else was done. Either way it says why and how to
 * publish again.
 */
export class PublishWriteError extends Error {
  override name = "PublishWriteError";
}

interface UnwrittenOutput {
  week: number;
  /** The edition just published, or the one kept. */
  edition: number;
  /** Whether the frozen copy was kept, writing only missing outputs. */
  kept: boolean;
  /** What was done besides the frozen copy, each part after ", ", or "". */
  done: string;
  /** The output that couldn't be written: "its text" or "the Tabloid page". */
  what: string;
  /** Its path, as `PublishOptions.showPath` shows it. */
  path: string;
  cause: unknown;
  /** Sentences on what wasn't done because of it, or "". */
  notDone: string;
}

function unwrittenMessage(u: UnwrittenOutput): string {
  const notDone = u.notDone ? ` ${u.notDone}` : "";
  const { why, fix } = unwritable(u.cause);
  const lead = u.kept
    ? `Week ${u.week} stays edition ${u.edition}`
    : `Published week ${u.week} as edition ${u.edition}`;
  return `${lead}${u.done}, but couldn't write ${u.what} to ${u.path}: ${why}.${notDone} ${fix}, then run \`lazy-pundit publish\` again in the league's workspace; that writes what's missing and keeps edition ${u.edition}.`;
}

/** Why a write failed, in words, from its error code, and what clears it. */
function unwritable(err: unknown): { why: string; fix: string } {
  const code = (err as NodeJS.ErrnoException).code;
  if (code === "EISDIR") {
    return { why: "it's a folder", fix: "Move or remove that folder" };
  }
  if (code === "EACCES" || code === "EPERM") {
    return {
      why: "Lazy Pundit isn't allowed to write there",
      fix: "Make the file and its folder writable",
    };
  }
  return {
    why: `the write failed (${code ?? String(err)})`,
    fix: "Fix what stops a file being written at that path",
  };
}

/**
 * The week's last edition: its frozen copy at `path` (none before the week's
 * first publish) and its edition number (an old frozen copy with no edition
 * counts as 1). A frozen copy that can't be read gives no `meta`: its edition
 * comes from a top-level `edition:` line, if it has one, and a warning that
 * publishing replaces it.
 */
async function lastEdition(
  path: string,
  name: string,
): Promise<LastEdition | undefined> {
  const text = await readFile(path, "utf8").catch(() => undefined);
  if (text === undefined) return undefined;
  try {
    const meta = parseRanking(name, text).meta;
    return { edition: meta.edition ?? 1, meta, warnings: [] };
  } catch (error) {
    if (!(error instanceof WorkspaceFileError)) throw error;
    const written = rawFrontMatterValue(text, "edition") ?? "";
    const edition = /^[1-9]\d*$/.test(written) ? Number(written) : 1;
    return {
      edition,
      warnings: [
        `${name} can't be read, so publishing replaces it with edition ${edition + 1}, and any edits made in it are lost`,
      ],
    };
  }
}

interface LastEdition {
  edition: number;
  /** The frozen copy's front matter, unless it can't be read. */
  meta?: RankingMeta;
  /** That publishing replaces a frozen copy that can't be read. */
  warnings: string[];
}

/**
 * The publish record of a new edition after `last`: edition 1 on the week's
 * first publish, else one more than the last, keeping the last edition's first
 * publish time when it froze the same draft (`createdAt`): a draft made again
 * after the week was published starts its own. The Log entries and house
 * rules' outcomes are taken fresh, as `league.md` stands now, so a later load
 * warns only of what changed after this publish.
 */
function publishRecord(
  last: LastEdition | undefined,
  checked: CheckedDraft,
  now: Date,
): PublishRecord {
  const { meta } = checked.ranking;
  const blurb = checked.problems.filter(isBlurbProblem);
  const sameDraft = last?.meta?.created_at === meta.created_at;
  const outcomes = houseRuleOutcomes(checked.stakes);
  return {
    edition: last === undefined ? 1 : last.edition + 1,
    firstPublishedAt:
      (sameDraft && last?.meta?.first_published_at) || now.toISOString(),
    blurbProblems: {
      hard: blurb.filter((p) => p.severity === "hard").length,
      soft: blurb.filter((p) => p.severity === "soft").length,
    },
    logEntries: logRecord(checked.stakes, checked.week),
    // Left as the draft wrote it when unchanged, so the line stays as it is.
    ...(outcomes &&
      !isDeepStrictEqual(outcomes, meta.house_rule_outcomes) && {
        houseRuleOutcomes: outcomes,
      }),
  };
}
