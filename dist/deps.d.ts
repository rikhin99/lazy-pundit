import { type Llm } from "./anthropic.ts";
import { type Chrome } from "./chrome.ts";
import { type Clipboard } from "./clipboard.ts";
import { type Clock } from "./clock.ts";
import { type Transport } from "./transport.ts";
/**
 * What every library entry point is handed instead of reaching the outside
 * world itself. Tests pass a file transport, a fixed clock, a recording
 * clipboard and temp folders, so nothing touches the real home directory.
 */
export interface Deps {
    transport: Transport;
    /** The LLM that writes blurbs and the week intro, called only with a key. */
    llm: Llm;
    clock: Clock;
    clipboard: Clipboard;
    /** Chrome, which `publish` renders each style page's style image with. */
    chrome: Chrome;
    /** The operator's cache folder for large platform files. */
    cacheDir: string;
    /** The operator's config folder: `config.yaml`, `credentials.yaml`, `spend.yaml`. */
    configDir: string;
    /** The folder new league workspaces go in by default, one per league slug. */
    workspacesDir: string;
    /** The operator's home folder, which a typed `~` stands for. */
    homeDir: string;
    /** The folder the command was run from, which places init's default folder. */
    cwd: string;
    /** What the environment overrides or reports. */
    env: Environment;
}
export interface Environment {
    /** `ANTHROPIC_API_KEY`: used instead of the stored Anthropic key. */
    anthropicApiKey?: string;
    /** `LAZY_PUNDIT_ESPN_S2`: used instead of the stored `espn_s2` cookie. */
    espnS2?: string;
    /** The running Node's version, such as `v24.1.0`. */
    nodeVersion: string;
    /** `NO_COLOR`, set and not empty: no bold or colour in the terminal. */
    noColor?: true;
    /** `CLAUDE_CONFIG_DIR`: Claude Code's folder, instead of `~/.claude`. */
    claudeConfigDir?: string;
}
/**
 * The installed release's version, read from package.json at runtime so it
 * can't drift: the package root is one level above `src/` and `dist/` alike.
 */
export declare function packageVersion(): string;
/**
 * The real network, system time and system clipboard, with folders and
 * overrides read from the environment. This is the only place that reads
 * environment variables:
 *
 *   XDG_CONFIG_HOME        config folder, else ~/.config (then /lazy-pundit)
 *   XDG_CACHE_HOME         cache folder, else ~/.cache (then /lazy-pundit)
 *   ANTHROPIC_API_KEY      overrides the stored Anthropic key
 *   LAZY_PUNDIT_ESPN_S2    overrides the stored espn_s2 cookie
 *   NO_COLOR               not empty: the terminal output has no bold
 *   LAZY_PUNDIT_CLIPBOARD  `off` leaves the clipboard alone, as on a machine
 *                          without one, so scripted runs don't overwrite it
 *   LAZY_PUNDIT_REPLAY     a snapshot's folder: every request replays it, not
 *                          the network, so scripted runs stay offline; one it
 *                          didn't record gets a 404, and the key check and
 *                          every LLM call fail with a reason that says
 *                          nothing went to Anthropic
 *   LAZY_PUNDIT_NOW        with LAZY_PUNDIT_REPLAY, an ISO time the clock
 *                          reads instead of the system's, so a scripted run
 *                          asks for the replay's season
 *   LAZY_PUNDIT_REPLAY_COOKIE  with LAZY_PUNDIT_REPLAY, the one espn_s2 the
 *                          replayed ESPN league reads with: any other, or
 *                          none, gets a 401, as from a private league
 *   CLAUDE_CONFIG_DIR      Claude Code's folder, else ~/.claude, where doctor
 *                          reads which lazy-pundit plugin is installed
 *   CHROME                 Chrome's binary, else the usual places, for the
 *                          style images publish writes
 */
export declare function systemDeps(): Deps;
