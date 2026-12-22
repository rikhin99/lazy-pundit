/**
 * The body files a Bash command hands `gh`, for `.claude/hooks/denylist-gh.sh`:
 * each `--body-file <f>`, `--notes-file <f>`, `-F <f>` and `gh api`'s
 * `--input <f>` or `-F <key>=@<f>`, read the way the shell reads the command
 * (#155), so a flag named only in quoted text or a heredoc's body isn't one,
 * and a flag written in quotes or after a tab is.
 *
 *   node scripts/gh-body-files.ts < hook-input.json
 *
 * Reads the hook's JSON input (`tool_input.command`, `cwd`) and `HOME`. Prints
 * each body file's path, one a line, and exits 0; or prints why it can't tell
 * which text `gh` reads and exits 2. Where the hook can't tell, it refuses
 * (#153): a body from stdin that isn't a heredoc, a `~` the shell leaves as it
 * is, a relative path after `cd`, a path through a variable, a file it can't
 * read, and a word the shell expands where a body-file flag, or a `cd` before
 * a relative body file, could stand (#157).
 *
 * Quoted text and heredoc bodies are read as commands too when the command
 * gives text to a shell or turns it into words: a shell or `eval`, `xargs`
 * and the like named anywhere in it, an unquoted `$X` or `$(…)`, or an array
 * expansion. `$(…)`, backticks and `<(…)` always are, as is `$(…)` in a
 * heredoc whose delimiter isn't quoted, since the shell runs them.
 *
 * An interpreter (`node`, `python3`, `perl`, …) counts only when its code
 * comes inline (#158): a code flag (`-e`, `-c`, `-p`, `--eval`), stdin (a
 * pipe, heredoc, here-string, `-` or `/dev/stdin`, or no path written out
 * after its flags), or always for awk, whose program is an argument.
 * `node scripts/x.ts` runs a file the hook never sees, so it doesn't count.
 */
import { accessSync, constants, readFileSync, statSync } from "node:fs";

/** A word of the command as the shell splits it, with its quotes removed. */
interface Word {
  /** The word as written. */
  raw: string;
  value: string;
  start: number;
  end: number;
  /** Its place among every word the command holds, nested ones included. */
  seq: number;
  quoted: boolean;
  /** Holds `$X`, `${…}`, `$(…)` or a backtick, quoted or not. */
  expands: boolean;
  /** Its value before its first expansion, when it holds one. */
  lead: string | undefined;
  /** Holds an expansion outside quotes, which the shell splits into words. */
  splits: boolean;
  /** Holds `$@`, `$*` or `${a[@]}`, which can turn text into words. */
  array: boolean;
}

/** A simple command: its words, and where its stdin comes from. */
interface Command {
  src: string;
  words: Word[];
  /** A heredoc (`<<`, not `<<<`) on stdin. */
  heredoc: boolean;
  /** Any other redirect onto stdin. */
  otherStdin: boolean;
  /** Reads a pipe from the command before it. */
  afterPipe: boolean;
}

interface Context {
  /** Quoted text and heredoc bodies are read as commands. */
  live: boolean;
  /** The next word's `seq`. */
  nextSeq: number;
  commands: Command[];
  /** How many `list()` calls are open, nested inside one another. */
  nesting: number;
}

/** A heredoc whose body starts on the line after its command. */
interface PendingHeredoc {
  delim: string;
  /** `<<-`: leading tabs are dropped from each line. */
  strip: boolean;
  /** Its delimiter isn't quoted, so `$(…)` in its body runs. */
  expand: boolean;
}

/** A body-file flag's value, as written (`raw`, flag included) and as read. */
interface BodyFlag {
  raw: string;
  /** Undefined when the flag ends the command, as when xargs adds its file. */
  value: string | undefined;
  /** `gh api`'s `-F`/`--field`, where `<key>=<value>` is a field, not a file. */
  field: boolean;
  /** The value's own word, when it isn't joined to the flag. */
  separate: Word | undefined;
}

/** Thrown past `MAX_NESTING`, so the hook refuses rather than guess. */
class NestingError extends Error {}

const UNCHECKED = "so its text wasn't checked for real names:";

/**
 * Other languages' interpreters, which run text that can call `gh` (each
 * takes code in an argument: `python3 -c`, `perl -e`, `awk '…system()…'`).
 */
const INTERPRETERS =
  /^(python[0-9.]*|perl[0-9.]*|ruby|node|nodejs|deno|bun|php|lua|tclsh|osascript|expect|[gmn]?awk)$/;

/** Commands that run text as a command or turn text into words. */
const RUNNERS = new Set([
  "sh",
  "bash",
  "zsh",
  "dash",
  "ksh",
  "mksh",
  "yash",
  "fish",
  "busybox",
  "eval",
  "source",
  "xargs",
  "parallel",
  "ssh",
  "watch",
  "su",
  "script",
]);
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*(\[[^\]]*\])?\+?=/;
const REDIRECT =
  /(\d+|\{[A-Za-z_][A-Za-z0-9_]*\})?(<<-|<<<|<<|<>|<&|<|>>|>&|>\||>|&>>|&>)/y;
/** `gh`'s one-letter flags that take a value, so a letter after one is it. */
const VALUE_LETTERS = new Set("abfHlmpqRrtTX".split(""));
/**
 * A long flag that may name a body file, with its value next or after `=`
 * (`gh api`'s `--field` names one only as `<key>=@<f>`).
 */
const BODY_FILE_FLAGS = ["--body-file", "--notes-file", "--input", "--field"];
const BODY_FILE_FLAG = new RegExp(`^(${BODY_FILE_FLAGS.join("|")})(=|$)`);
/**
 * `gh`'s long flags that take a value, in the commands the hook reads and
 * those a call often runs beside them, so the word after one is its value.
 */
const VALUE_FLAGS = new Set([
  ...BODY_FILE_FLAGS.map((f) => f.slice(2)),
  ...["repo", "hostname", "title", "body", "notes", "notes-start-tag"],
  ...["raw-field", "method", "header", "jq", "template", "cache", "preview"],
  ...["assignee", "label", "milestone", "project", "recover", "base", "head"],
  ...["reviewer", "add-assignee", "remove-assignee", "add-label"],
  ...["remove-label", "add-project", "remove-project", "add-reviewer"],
  ...["remove-reviewer", "comment", "reason", "duplicate-of", "subject"],
  ...["author-email", "match-head-commit", "color", "description", "name"],
  ...["target", "discussion-category", "homepage", "default-branch"],
  ...["add-topic", "remove-topic", "visibility", "json", "search", "state"],
  ...["limit", "author", "app", "mention", "sort", "order", "branch"],
]);
/** The commands the hook reads whose number is optional, or that take none. */
const OPTIONAL_NUMBER = new Set([
  "pr comment",
  "pr edit",
  "pr review",
  "pr merge",
  "repo edit",
]);
const NO_NUMBER = new Set(["issue create", "pr create"]);
/** Words that start a command without being its name (`if $C sub`). */
const BEFORE_NAME = new Set(
  "! { if then else elif do while until time command builtin".split(" "),
);
const STDIN = new Set(["-", "/dev/stdin", "/dev/fd/0", "/proc/self/fd/0"]);
const MAX_NESTING = 20;

class Lexer {
  private i = 0;
  private readonly s: string;
  private readonly ctx: Context;

  constructor(s: string, ctx: Context) {
    this.s = s;
    this.ctx = ctx;
  }

  /**
   * Reads a list of commands to the end of the text, or, with `stop`, to the
   * `)` that closes a `$(` or `<(`; returns the index after it.
   */
  list(stop = false): number {
    const { s, ctx } = this;
    if (++ctx.nesting > MAX_NESTING) throw new NestingError();
    const pending: PendingHeredoc[] = [];
    let parens = 0;
    // Open `case` commands, where a `)` ends a pattern rather than a `$(`.
    let cases = 0;
    let cmd = this.command(false);
    const end = (afterPipe: boolean) => {
      if (cmd.words.length || cmd.heredoc || cmd.otherStdin) {
        ctx.commands.push(cmd);
      }
      cmd = this.command(afterPipe);
    };
    while (this.i < s.length) {
      const c = s.charAt(this.i);
      const next = s.charAt(this.i + 1);
      if (c === " " || c === "\t") {
        this.i++;
      } else if (c === "\\" && next === "\n") {
        this.i += 2;
      } else if (c === "\n") {
        end(false);
        this.i++;
        this.bodies(pending.splice(0));
      } else if (c === "#") {
        while (this.i < s.length && s.charAt(this.i) !== "\n") this.i++;
      } else if (c === ")") {
        end(false);
        this.i++;
        if (parens === 0 && cases > 0) continue;
        if (parens === 0 && stop) break;
        parens--;
      } else if (c === "(" && next === "(" && cmd.words.length === 0) {
        // `((…))` is arithmetic, where `<<` is a shift, not a heredoc.
        this.arithmetic();
      } else if (c === "(") {
        end(false);
        this.i++;
        parens++;
      } else if (c === "|") {
        this.i += next === "|" || next === "&" ? 2 : 1;
        end(next !== "|");
      } else if (c === ";" || (c === "&" && next !== ">")) {
        this.i += next === c || next === "&" ? 2 : 1;
        end(false);
      } else if (processSubstitution(c, next) || !this.redirect(cmd, pending)) {
        const w = this.word();
        if (cmd.words.length === 0 && w.value === "case") cases++;
        if (cmd.words.length === 0 && w.value === "esac") {
          cases = Math.max(0, cases - 1);
        }
        cmd.words.push(w);
      }
    }
    end(false);
    this.bodies(pending);
    ctx.nesting--;
    return this.i;
  }

  private command(afterPipe: boolean): Command {
    return {
      src: this.s,
      words: [],
      heredoc: false,
      otherStdin: false,
      afterPipe,
    };
  }

  /**
   * Reads `((…))` at the cursor, an arithmetic expression: only a `$(…)` or
   * backtick in it runs.
   */
  private arithmetic() {
    const { s } = this;
    const start = this.i;
    let parens = 0;
    do {
      const c = s.charAt(this.i);
      if (c === "(") parens++;
      else if (c === ")") parens--;
      this.i++;
    } while (this.i < s.length && parens > 0);
    new Lexer(s.slice(start + 2, this.i), this.ctx).quotedText(false);
  }

  /** Reads a redirect at the cursor, if one starts there. */
  private redirect(cmd: Command, pending: PendingHeredoc[]): boolean {
    REDIRECT.lastIndex = this.i;
    const m = REDIRECT.exec(this.s);
    if (!m) return false;
    const fd = m[1] ?? "";
    const op = m[2] ?? "";
    this.i = REDIRECT.lastIndex;
    while (" \t".includes(this.s.charAt(this.i)) && this.i < this.s.length) {
      this.i++;
    }
    const onStdin = fd === "" || fd === "0";
    const target = this.word();
    if (op === "<<" || op === "<<-") {
      pending.push({
        delim: target.value,
        strip: op === "<<-",
        expand: !target.quoted,
      });
      if (onStdin) cmd.heredoc = true;
    } else if (op.startsWith("<") && onStdin) {
      cmd.otherStdin = true;
    }
    return true;
  }

  /** Reads each pending heredoc's body, from the line after its command. */
  private bodies(pending: PendingHeredoc[]) {
    const { s, ctx } = this;
    for (const p of pending) {
      let body = "";
      while (this.i < s.length) {
        const nl = s.indexOf("\n", this.i);
        const lineEnd = nl < 0 ? s.length : nl;
        const line = s.slice(this.i, lineEnd);
        this.i = lineEnd + 1;
        if ((p.strip ? line.replace(/^\t+/, "") : line) === p.delim) break;
        body += `${line}\n`;
      }
      if (ctx.live) new Lexer(body, ctx).list();
      else if (p.expand) new Lexer(body, ctx).quotedText(false);
    }
    this.i = Math.min(this.i, s.length);
  }

  /** Reads one word at the cursor. */
  private word(): Word {
    const { s, ctx } = this;
    const start = this.i;
    const seq = ctx.nextSeq++;
    let value = "";
    let quoted = false;
    let expands = false;
    let lead: string | undefined;
    let splits = false;
    let array = false;
    while (this.i < s.length) {
      const c = s.charAt(this.i);
      const next = s.charAt(this.i + 1);
      if (processSubstitution(c, next)) {
        const at = this.i;
        this.i += 2;
        this.list(true);
        lead ??= value;
        value += s.slice(at, this.i);
        expands = true;
      } else if (" \t\n;&|()<>".includes(c)) {
        break;
      } else if (c === "\\") {
        this.i += 2;
        if (next !== "\n") value += next;
        quoted = true;
      } else if (c === "'") {
        const close = s.indexOf("'", this.i + 1);
        const end = close < 0 ? s.length : close;
        value += s.slice(this.i + 1, end);
        this.i = end + 1;
        quoted = true;
      } else if (c === "$" && next === "'") {
        value += this.ansiC();
        quoted = true;
      } else if (c === '"' || (c === "$" && next === '"')) {
        // `$"…"` is a translated string: the text in it, as `"…"` is.
        this.i += c === "$" ? 2 : 1;
        const r = this.quotedText(true);
        if (r.lead !== undefined) lead ??= value + r.lead;
        value += r.text;
        expands ||= r.expands;
        array ||= r.array;
        quoted = true;
      } else {
        const r = c === "$" || c === "`" ? this.expansion() : undefined;
        if (r) {
          lead ??= value;
          value += r.text;
          expands = splits = true;
          array ||= r.array;
        } else {
          value += c;
          this.i++;
        }
      }
    }
    this.i = Math.min(this.i, s.length);
    // An assignment's value, read as a command, starts after its `=`.
    const assigned = ASSIGNMENT.exec(value)?.[0].length ?? 0;
    if (ctx.live && quoted) new Lexer(value.slice(assigned), ctx).list();
    const end = this.i;
    return {
      raw: s.slice(start, end),
      value,
      start,
      end,
      seq,
      quoted,
      expands,
      lead,
      splits,
      array,
    };
  }

  /**
   * Reads text the way the shell reads a double-quoted string (to its `"`)
   * or, with `inQuotes` false, a heredoc's body (to the end): only `$` and
   * backticks are special.
   */
  private quotedText(inQuotes: boolean) {
    const { s } = this;
    let text = "";
    let expands = false;
    let lead: string | undefined;
    let array = false;
    while (this.i < s.length) {
      const c = s.charAt(this.i);
      const next = s.charAt(this.i + 1);
      if (inQuotes && c === '"') {
        this.i++;
        break;
      }
      if (c === "\\" && (inQuotes ? '$`"\\\n' : "$`\\\n").includes(next)) {
        this.i += 2;
        if (next !== "\n") text += next;
        continue;
      }
      const r = c === "$" || c === "`" ? this.expansion() : undefined;
      if (r) {
        lead ??= text;
        text += r.text;
        expands = true;
        array ||= r.array;
      } else {
        text += c;
        this.i++;
      }
    }
    this.i = Math.min(this.i, s.length);
    return { text, expands, lead, array };
  }

  /** Reads a `$…` or backtick expansion, or returns undefined for a plain `$`. */
  private expansion(): { text: string; array: boolean } | undefined {
    const { s, ctx } = this;
    const start = this.i;
    const next = s.charAt(this.i + 1);
    let array = false;
    if (s.charAt(this.i) === "`") {
      let inner = "";
      let j = this.i + 1;
      while (j < s.length && s.charAt(j) !== "`") {
        const c = s.charAt(j);
        if (c === "\\" && "$`\\".includes(s.charAt(j + 1))) {
          inner += s.charAt(j + 1);
          j += 2;
        } else {
          inner += c;
          j++;
        }
      }
      this.i = Math.min(j + 1, s.length);
      new Lexer(inner, ctx).list();
    } else if (next === "(" && s.charAt(this.i + 2) === "(") {
      this.i++;
      this.arithmetic();
    } else if (next === "(") {
      this.i += 2;
      this.list(true);
    } else if (next === "{") {
      // To its `}`, past quotes and expansions in it (`${X-"}"}`).
      this.i += 2;
      let braces = 1;
      while (this.i < s.length) {
        const c = s.charAt(this.i);
        if (c === "}" && --braces === 0) break;
        if (c === "{") braces++;
        if (c === "\\") {
          this.i += 2;
        } else if (c === "'") {
          const close = s.indexOf("'", this.i + 1);
          this.i = close < 0 ? s.length : close + 1;
        } else if (c === '"') {
          this.i++;
          this.quotedText(true);
        } else if ((c === "$" || c === "`") && this.expansion()) {
          // Read to its end, nested commands included.
        } else {
          this.i++;
        }
      }
      array = /^[@*]|\[[@*]\]/.test(s.slice(start + 2, this.i));
      this.i = Math.min(this.i + 1, s.length);
    } else if (/[=~^]/.test(next) && /[A-Za-z_{]/.test(s.charAt(this.i + 2))) {
      // zsh's `$=X` splits X into words, as `$~X` and `$^X` expand it.
      this.i++;
      this.expansion();
      this.i = Math.max(this.i, start + 2);
    } else if (/[A-Za-z_]/.test(next)) {
      this.i++;
      while (/[A-Za-z0-9_]/.test(s.charAt(this.i))) this.i++;
    } else if (next !== "" && "0123456789@*#?$!-".includes(next)) {
      this.i += 2;
      array = next === "@" || next === "*";
    } else {
      return undefined;
    }
    return { text: s.slice(start, this.i), array };
  }

  /** Reads a `$'…'` string, decoding its escapes. */
  private ansiC(): string {
    const { s } = this;
    const named: Record<string, string> = {
      n: "\n",
      t: "\t",
      r: "\r",
      a: "\x07",
      b: "\b",
      e: "\x1b",
      E: "\x1b",
      f: "\f",
      v: "\v",
    };
    let out = "";
    this.i += 2;
    while (this.i < s.length && s.charAt(this.i) !== "'") {
      const c = s.charAt(this.i);
      if (c !== "\\") {
        out += c;
        this.i++;
        continue;
      }
      const e = s.charAt(this.i + 1);
      const hex =
        /^(x[0-9A-Fa-f]{1,2}|u[0-9A-Fa-f]{1,4}|U[0-9A-Fa-f]{1,8})/.exec(
          s.slice(this.i + 1),
        )?.[0];
      const octal = /^[0-7]{1,3}/.exec(s.slice(this.i + 1))?.[0];
      if (hex) {
        out += String.fromCodePoint(parseInt(hex.slice(1), 16));
        this.i += 1 + hex.length;
      } else if (octal) {
        out += String.fromCharCode(parseInt(octal, 8));
        this.i += 1 + octal.length;
      } else {
        out += named[e] ?? e;
        this.i += 2;
      }
    }
    this.i = Math.min(this.i + 1, s.length);
    return out;
  }
}

/** Whether `<(` or `>(` starts at a character and the one after it. */
function processSubstitution(c: string, next: string): boolean {
  return (c === "<" || c === ">") && next === "(";
}

/** Every simple command in `text`, nested ones included. */
function commands(text: string, live: boolean): Command[] {
  const ctx: Context = { live, nextSeq: 0, commands: [], nesting: 0 };
  new Lexer(text, ctx).list();
  return ctx.commands;
}

/**
 * Whether the command gives text to a shell, or turns it into words, so its
 * quoted text and heredoc bodies have to be read as commands.
 */
function runsText(cmds: Command[]): boolean {
  return cmds.some((cmd) => {
    let leading = true;
    return cmd.words.some((w, k) => {
      const assignment = leading && ASSIGNMENT.test(w.raw);
      const first = leading && !assignment;
      if (!assignment) leading = false;
      const name = w.value.slice(w.value.lastIndexOf("/") + 1);
      return (
        (!assignment && (w.splits || w.array)) ||
        RUNNERS.has(name) ||
        (INTERPRETERS.test(name) && takesInlineCode(cmd, k, name)) ||
        (first && name === ".") ||
        (name === "env" &&
          cmd.words
            .slice(k + 1)
            .some((x) => /^(-S|--split-string)/.test(x.value)))
      );
    });
  });
}

/**
 * Whether the interpreter named by `cmd`'s word `k` takes its code inline
 * rather than from a file it can be seen to name. Awk always does, since its
 * program is an argument. Otherwise it does with a code flag anywhere after
 * it (`-e`, `-c`, `-p`, `-r`, `-E`, `-R`, `-B`, alone or in a cluster such as
 * `-ne`, or `--eval`, `--print`, `--run`, `--process-code`), with stdin
 * redirected or piped in, or when the first word after its flags isn't a path
 * written out (holding `/` or `.`, with no expansion, and not `-` or
 * `/dev/stdin`): no file, a subcommand (`deno run -`, `deno repl`), `{}` or
 * `"$f"`. A one-letter flag's next word is taken as its value (`-W ignore`),
 * so `python3 -u x.py` still counts: this errs toward reading the text.
 */
function takesInlineCode(cmd: Command, k: number, name: string): boolean {
  if (/awk$/.test(name)) return true;
  if (cmd.heredoc || cmd.otherStdin || cmd.afterPipe) return true;
  const rest = cmd.words.slice(k + 1);
  const codeFlag = /^(-[^-]*[eEcprRB]|--(eval|print|run|process-\w+)(=|$))/;
  if (rest.some((w) => codeFlag.test(w.value))) return true;
  let file = rest.shift();
  while (file && file.value !== "-" && file.value.startsWith("-")) {
    if (file.value === "--") {
      file = rest.shift();
      break;
    }
    if (/^-[A-Za-z]$/.test(file.value)) rest.shift();
    file = rest.shift();
  }
  return (
    !file || file.expands || !/[./]/.test(file.value) || STDIN.has(file.value)
  );
}

/** The paths of the body files `command` hands `gh`, or why the hook can't tell. */
function bodyFiles(
  command: string,
  cwd: string,
  home: string,
): { paths: string[] } | { refusal: string } {
  let cmds: Command[];
  try {
    cmds = commands(command, false);
    if (runsText(cmds)) cmds = commands(command, true);
  } catch (e) {
    if (!(e instanceof NestingError)) throw e;
    return {
      refusal: `couldn't read the command as the shell would, since it nests too deep, ${UNCHECKED} write the body to a file and name it by its absolute path.`,
    };
  }
  const cds = cmds
    .flatMap((c) => c.words)
    .filter((w) => ["cd", "pushd", "popd"].includes(w.value))
    .map((w) => w.seq);
  const expandedNames = cmds
    .map(commandName)
    .filter((w): w is Word => w?.expands === true);
  const paths: string[] = [];
  for (const cmd of cmds) {
    const refusal = expandedFlagRefusal(cmd);
    if (refusal) return { refusal };
    for (const [k, w] of cmd.words.entries()) {
      // Brace expansion can make a flag of a word that isn't one.
      if (
        /\{[^{}]*,[^{}]*\}/.test(w.raw) &&
        braceAlternatives(w.value).some(
          (alt) => BODY_FILE_FLAG.test(alt) || /^-[^-]*F/.test(alt),
        )
      ) {
        return {
          refusal: `couldn't tell which file ${w.raw} names, since the hook doesn't expand braces, ${UNCHECKED} write the flag and its path out in full.`,
        };
      }
      const flag = bodyFlag(cmd, k);
      if (!flag) continue;
      const { raw, separate } = flag;
      let f = flag.value;
      if (f === undefined) {
        if (!runsGh(cmd)) continue;
        return {
          refusal: `couldn't tell which file ${raw} names, since nothing follows it and a command such as xargs may add one, ${UNCHECKED} name the file in the command by its absolute path.`,
        };
      }
      if (flag.field) {
        // A field's key can nest (labels[], x.y), so it's anything before `=`
        // that holds no `/` or `@`.
        if (/^[^=/@]+=([^@]|$)/.test(f)) continue;
        f = f.replace(/^[^=/@]+=@/, "").replace(/^@/, "");
      }
      if ((separate ?? w).expands) {
        return {
          refusal: `couldn't tell which file ${raw} names, since the hook doesn't expand shell variables or $(…), ${UNCHECKED} write the path out in full.`,
        };
      }
      let path: string;
      if (STDIN.has(f)) {
        // Stdin: a heredoc's text is part of the command's text, but a pipe's
        // or a redirect's isn't.
        if (!cmd.heredoc || cmd.otherStdin || cmd.afterPipe) {
          return {
            refusal: `couldn't read the body ${raw} takes from stdin, since only a heredoc's text is part of the command, ${UNCHECKED} write the body to a file and name it by its absolute path, or send it as a heredoc.`,
          };
        }
        continue;
      } else if (f.startsWith("~")) {
        // The shell expands only an unquoted `~/` starting the word.
        if (!separate?.raw.startsWith("~/")) {
          return {
            refusal: `couldn't tell which file ${raw} names, since the shell leaves a quoted ~, or one after = or @, as it is and gh then reads a folder named ~, ${UNCHECKED} name the file by its absolute path.`,
          };
        }
        path = `${home}/${f.slice(2)}`;
      } else if (f.startsWith("/")) {
        path = f;
      } else {
        // A relative path after a `cd` or `pushd` is read from a folder the
        // hook doesn't know.
        if (cds.some((seq) => seq < w.seq)) {
          return {
            refusal: `couldn't tell which file ${raw} names, since the command runs cd or pushd before gh, ${UNCHECKED} name the file by its absolute path.`,
          };
        }
        // A command's name the shell expands could be `cd` (#157).
        const unknownCd = expandedNames.find((x) => x.seq < w.seq);
        if (unknownCd) {
          return {
            refusal: `couldn't tell whether ${unknownCd.raw} runs cd before gh, since the hook doesn't expand shell variables or $(…), ${UNCHECKED} name the file by its absolute path.`,
          };
        }
        path = `${cwd || "."}/${f}`;
      }
      if (!readable(path)) {
        const where = path === f ? f : `${f} at ${path}`;
        return {
          refusal: `couldn't read the body file ${where}, ${UNCHECKED} write the file there first, or name it by its absolute path.`,
        };
      }
      paths.push(path);
    }
  }
  return { paths };
}

/**
 * The word naming the command `cmd` runs: its first after any assignments
 * and words such as `if` or `command`, and their flags.
 */
function commandName(cmd: Command): Word | undefined {
  let k = 0;
  while (k < cmd.words.length) {
    const w = cmd.words[k];
    if (!w) break;
    const skip =
      ASSIGNMENT.test(w.raw) ||
      BEFORE_NAME.has(w.value) ||
      (k > 0 && w.value.startsWith("-"));
    if (!skip) return w;
    k++;
  }
  return undefined;
}

/**
 * Why the hook can't tell a word of a `gh` command the shell expands from a
 * flag (#157): one wholly an expansion, or whose text before it could start
 * a body-file flag (`--body-$X`, `-$X`). A flag's value, and the first
 * positional word after the subcommand (an issue or PR number, a tag, a
 * label, an endpoint), are exempt, since gh reads neither as a flag. Where
 * the number is optional, gh reads a flag in its place, so the word is
 * exempt only before a body-file flag written out, whose value gh keeps as
 * the last; where there's no number, never. A word after a long flag the
 * hook doesn't know may be its value, and gets a refusal of its own.
 */
function expandedFlagRefusal(cmd: Command): string | undefined {
  const g = cmd.words.findIndex(isGh);
  if (g < 0) return undefined;
  const review = runsPrReview(cmd);
  const takesValue = (letter: string) =>
    letter === "F" || letterTakesValue(letter, review);
  const bodyFlagAfter = (k: number) =>
    cmd.words.some((_, j) => j > k && bodyFlag(cmd, j) !== undefined);
  const expands = `the hook doesn't expand shell variables or $(…), ${UNCHECKED}`;
  const subcommand: string[] = [];
  let skipValue = false;
  let unknownFlag: string | undefined;
  for (let k = g + 1; k < cmd.words.length; k++) {
    const w = cmd.words[k];
    if (!w) break;
    if (skipValue) {
      skipValue = false;
      continue;
    }
    const v = w.value;
    const lead = w.lead;
    if (lead !== undefined) {
      const couldStart = lead.startsWith("--")
        ? BODY_FILE_FLAGS.some((f) => f.startsWith(lead))
        : lead === "" ||
          (lead.startsWith("-") && ![...lead.slice(1)].some(takesValue));
      const subcommandLength = subcommand[0] === "api" ? 1 : 2;
      const name = subcommand.join(" ");
      const numberPlace =
        lead === "" &&
        subcommand.length === subcommandLength &&
        !NO_NUMBER.has(name);
      const optional = OPTIONAL_NUMBER.has(name);
      if (couldStart && !(numberPlace && (!optional || bodyFlagAfter(k)))) {
        if (unknownFlag && lead === "") {
          return `couldn't tell whether ${w.raw} is ${unknownFlag}'s value or a flag, since the hook doesn't know ${unknownFlag} or expand shell variables or $(…), ${UNCHECKED} write ${w.raw} out in full.`;
        }
        if (numberPlace) {
          const place = name === "repo edit" ? "repository" : "number";
          return `couldn't tell whether ${w.raw} is the ${place} or a flag, since the ${place} is optional in gh ${name} and ${expands} write the ${place} out in full.`;
        }
        return `couldn't tell which flag ${w.raw} is, since ${expands} write the flag out in full.`;
      }
    }
    unknownFlag = undefined;
    if (v.startsWith("-") && v !== "-") {
      skipValue = valueNext(v, review);
      const known = review && v === "--comment";
      if (/^--[^=]+$/.test(v) && !skipValue && !known) unknownFlag = v;
    } else {
      subcommand.push(v);
    }
  }
  return undefined;
}

/**
 * Whether `cmd` runs `gh pr review`, whose `-a`, `-r` and `--comment` take no
 * value: its first two words after `gh` that are neither a flag nor a
 * flag's value (`gh pr -R o/r review`).
 */
function runsPrReview(cmd: Command): boolean {
  const g = cmd.words.findIndex(isGh);
  if (g < 0) return false;
  const subcommand: string[] = [];
  for (let k = g + 1; k < cmd.words.length && subcommand.length < 2; k++) {
    const v = cmd.words[k]?.value ?? "";
    if (valueNext(v, false)) k++;
    else if (!v.startsWith("-")) subcommand.push(v);
  }
  return subcommand.join(" ") === "pr review";
}

/** Whether the word after `gh`'s flag `v` is the flag's value. */
function valueNext(v: string, review: boolean): boolean {
  if (v.startsWith("--")) {
    const name = v.slice(2);
    return VALUE_FLAGS.has(name) && !(review && name === "comment");
  }
  const j = [...v.slice(1)].findIndex(
    (l) => l === "F" || letterTakesValue(l, review),
  );
  return /^-[^-]/.test(v) && j === v.length - 2;
}

/** Whether `gh`'s one-letter flag takes a value, so what follows it is that. */
function letterTakesValue(letter: string, review: boolean): boolean {
  return VALUE_LETTERS.has(letter) && !(review && "ar".includes(letter));
}

/** Whether a word is `gh`, run by name or by path. */
function isGh(w: Word): boolean {
  return /(^|\/)gh$/.test(w.value);
}

/** Whether a word of `cmd` is `gh`, run by name or by path. */
function runsGh(cmd: Command): boolean {
  return cmd.words.some(isGh);
}

/** Each word `{a,b}` groups in `v` make, as the shell expands them. */
function braceAlternatives(v: string): string[] {
  const m = /\{([^{}]*,[^{}]*)\}/.exec(v);
  if (!m?.[1]) return [v];
  const before = v.slice(0, m.index);
  const after = v.slice(m.index + m[0].length);
  return m[1]
    .split(",")
    .flatMap((alt) => braceAlternatives(before + alt + after))
    .slice(0, 64);
}

/**
 * The body file a word names when it's `--body-file`, `--notes-file`,
 * `--input`, `-F` or `--field` (with its value next, after `=`, or after the
 * letter), as written and as read. Only `gh api`'s `-F` takes a field;
 * `gh issue`'s is `--body-file`, and `gh release`'s `--notes-file`.
 */
function bodyFlag(cmd: Command, k: number): BodyFlag | undefined {
  const w = cmd.words[k];
  if (!w) return undefined;
  const v = w.value;
  const api = cmd.words.some((x) => x.value === "api");
  const long = BODY_FILE_FLAG.exec(v);
  let field = false;
  let rest: string | undefined;
  if (long) {
    rest = long[2] ? v.slice(long[0].length) : "";
    field = api && long[1] === "--field";
  } else if (/^-[^-]/.test(v)) {
    for (let j = 1; j < v.length; j++) {
      const letter = v.charAt(j);
      if (letter === "F") {
        rest = v.slice(j + 1).replace(/^=/, "");
        field = api;
        break;
      }
      if (letterTakesValue(letter, runsPrReview(cmd))) break;
    }
  }
  if (rest === undefined) return undefined;
  if (rest !== "")
    return { raw: w.raw, value: rest, field, separate: undefined };
  const next = cmd.words[k + 1];
  if (!next)
    return { raw: w.raw, value: undefined, field, separate: undefined };
  return {
    raw: cmd.src.slice(w.start, next.end),
    value: next.value,
    field,
    separate: next,
  };
}

function readable(path: string): boolean {
  try {
    accessSync(path, constants.R_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

if (import.meta.main) {
  const input = JSON.parse(readFileSync(0, "utf8")) as {
    cwd?: string;
    tool_input?: { command?: string };
  };
  const result = bodyFiles(
    input.tool_input?.command ?? "",
    input.cwd ?? "",
    process.env.HOME ?? "",
  );
  if ("refusal" in result) {
    process.stdout.write(result.refusal);
    process.exit(2);
  }
  for (const p of result.paths) process.stdout.write(`${p}\n`);
}
