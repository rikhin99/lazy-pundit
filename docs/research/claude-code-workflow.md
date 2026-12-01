# Claude Code as a pundit workflow: terms, packaging, web and mobile

Researched 2026-11-30. Every page below was fetched that day; dated terms give their effective date. Background: issue rikhin99/lazy-pundit#12 left "driving the pundit's Claude Code or Codex subscription CLI (`claude -p`, `codex exec`)" out of Stage 1 as a gray area under Consumer Terms §3(7). Today, with no Anthropic key, the maintainer runs one Claude Code session over a folder of league workspaces. Claude Code runs `draft` with no key for the stat lines, dumps the real prompt (`lazy-pundit-testing/tools/prompt-dump.ts`, built on `src/prompt.ts` `firstDraftPrompt`) or runs the real `draft()` with a stand-in `Llm` that answers each call from a reply file Claude wrote (`tools/stand-in-draft.ts`), then edits, adds lore, and runs `check` and `publish`. Both tools import `src/` by absolute path from a separate testing folder. They aren't shipped.

Items marked **INFERENCE** are my reading, not something a source states. Items marked **UNVERIFIED** couldn't be confirmed from a primary source.

## Summary

- **A user's Claude Code driving Lazy Pundit is ordinary Claude Code use.** Pro, Max and Ultra are under the Consumer Terms, and OAuth sign-in "is designed to support ordinary use of Claude Code". Nothing restricts which local programs Claude Code runs. Lazy Pundit never touches the Claude login.
- **Lazy Pundit spawning `claude -p` or the Agent SDK under the user's subscription is not cleared.** The Agent SDK docs say third-party developers may not offer claude.ai login "unless previously approved". The legal page bars routing requests "through Free, Pro, Max, or Ultra plan credentials on behalf of their users". It does allow an end user to sign in to the unmodified binary, but under a "run Claude Code in your products" clause that requires the Commercial Terms. Still gray. Ask Anthropic before building it.
- **Packaging: one Claude Code plugin, in a marketplace in this GitHub repo.** It would hold skills (the weekly flow as `/lazy-pundit:week`), maybe hooks and a local MCP server. A user installs it with two commands. It loads in the CLI, the desktop app's Code tab and VS Code. Its skills also load in claude.ai chat and Cowork. Its local MCP servers and hooks don't load in chat.
- **Phone:** Remote Control runs the session on the pundit's own machine and steers it from the Claude app, with local files, credentials and plugins. A cloud session needs a GitHub repo, a Limited-network allowlist for the platform APIs, and the plugin added through claude.ai. User-installed plugins don't carry over to it. An ESPN cookie there is either a plain environment variable that anyone using that environment can read, or a network secret, which **UNVERIFIED** may not suit a cookie.
- **Codex:** ChatGPT-plan sign-in is fine for interactive use, but OpenAI recommends API keys for programmatic runs. Its Terms of Use bar programmatic extraction of Output. Codex reads `AGENTS.md`, skills in `.agents/skills`, and plugins with a root `plugin.json`, and it accepts "Claude-compatible manifests". One skill set can serve both tools.

## 1. Terms

### 1a. The user's Claude Code, on a subscription, driving the `lazy-pundit` CLI

- Which terms apply: "[Consumer Terms of Service] - for Free, Pro, Max, and Ultra users" and "[Commercial Terms] - for Team, Enterprise, and Claude API users" ([Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance)).
- Consumer Terms (effective Oct 8, 2025), §3 "Use of our Services", item 7. You may not use the Services: "Except when you are accessing our Services via an Anthropic API Key or where we otherwise explicitly permit it, to access the Services through automated or non-human means, whether through a bot, script, or otherwise." ([Consumer Terms](https://www.anthropic.com/legal/consumer-terms))
- Consumer Terms §2: "You may not share your Account login information, Anthropic API key, or Account credentials with anyone else. You also may not make your Account available to anyone else." ([Consumer Terms](https://www.anthropic.com/legal/consumer-terms))
- Legal and compliance, "Authentication and credential use": "**OAuth authentication** is intended exclusively for purchasers of Claude Free, Pro, Max, Ultra, Team, and Enterprise subscription plans and is designed to support ordinary use of Claude Code and other native Anthropic applications." ([Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance))
- Legal and compliance, "Acceptable use": "Advertised usage limits for Pro, Max, and Ultra plans assume ordinary, individual usage of Claude Code and the Agent SDK." ([Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance))

**INFERENCE:** in 1a the person is the one using Claude Code, Anthropic's own app, interactively. Claude Code running a local CLI through its Bash tool is what it is built for. No credential leaves Anthropic's app, and Lazy Pundit doesn't call Anthropic. §3(7) is about how the Services are reached, and here they are reached through Anthropic's own client. I found nothing that limits which local programs Claude Code may run. The maintainer's current workflow and a "Lazy Pundit for Claude Code" plugin both fit here.

### 1b. A third-party tool spawning `claude -p`, or using the Agent SDK, under the user's subscription

- Legal and compliance: "**Developers** building products or services that interact with Claude's capabilities, including those using the Agent SDK, should use API key authentication through Claude Console or a supported cloud provider. Anthropic does not permit third-party developers to offer Claude.ai login into their own applications, or to route requests through Free, Pro, Max, or Ultra plan credentials on behalf of their users. Moreover, developers may not collect, store, or intermediate Claude.ai credentials or session tokens — sign-in to a Claude account must complete through Anthropic's own flow." ([Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance))
- Same section: "Nor does it prevent an end user from signing in to the unmodified Claude Code binary with their own Claude subscription, including where a platform hosts Claude Code as described under *Can customers offer Claude Code in their products?* above." ([Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance))
- "Can customers offer Claude Code in their products?": "preinstalling or running Claude Code in your products or services (e.g. in hosted sandboxes or other agent infrastructure) requires agreeing to our Commercial Terms of Service and complying with the conditions below". The conditions: "**The Claude Code binary must not be modified.**", and "Each end user must authenticate with their own Anthropic API key, Claude subscription plan credentials, or 3P inference provider credential". A product may say in plain text that it "runs Claude Code", but may not use the name in its own product name. ([Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance))
- Agent SDK overview and quickstart: "Unless previously approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products, including agents built on the Claude Agent SDK. Use the API key authentication methods described in the Quickstart instead." The SDK "is governed by Anthropic's Commercial Terms of Service". ([Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview), [quickstart](https://code.claude.com/docs/en/agent-sdk/quickstart))
- The SDK "runs the Claude Code binary". The docs offer `claude -p … --output-format json` as the way to drive the same loop from other languages, so `claude -p` is the SDK's CLI form. ([Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview), [Run Claude Code programmatically](https://code.claude.com/docs/en/headless))
- Anthropic offers subscription auth for the user's own scripts: `claude setup-token` makes "a one-year OAuth token" for "CI pipelines, scripts, or other environments where interactive browser login isn't available", which "authenticates with your Claude subscription". ([Authentication](https://code.claude.com/docs/en/authentication))
- Technical catches. In `-p`, `ANTHROPIC_API_KEY` "is always used when present", ahead of the subscription login. `--bare` "never reads OAuth credentials or the system keychain". `--bare` "will become the default for `-p` in a future release". ([Authentication](https://code.claude.com/docs/en/authentication), [headless](https://code.claude.com/docs/en/headless))
- Enforcement: "Anthropic reserves the right to take measures to enforce these restrictions and may do so without prior notice." ([Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance))

**INFERENCE:**
- **Agent SDK under a subscription login: not allowed** without Anthropic's approval. This is stated outright.
- **`lazy-pundit` spawning the user's own `claude -p`: still gray.** In its favour: the binary is unmodified, each user signs in with their own subscription through Anthropic's flow, and Lazy Pundit never sees the token. Anthropic also offers subscription tokens for a user's own scripts, which may be the "explicitly permit" in §3(7). Against it: Lazy Pundit would be a third-party product sending requests through plan credentials for its users. The clause that allows a user's own sign-in sits under "running Claude Code in your products", which requires the maintainer to accept the Commercial Terms. And `--bare` becoming the `-p` default would cut subscription auth off. This is the same gray area #12 found, with clearer wording.
- What's clear is **1a**: the user starts Claude Code, and Claude Code runs `lazy-pundit`. That direction needs nothing from Anthropic.

### 1c. OpenAI Codex CLI on a ChatGPT plan

- Codex auth: "Sign in with ChatGPT for subscription access" or "Sign in with an API key for usage-based access". It also says: "Use API key authentication for programmatic Codex CLI workflows, such as CI/CD jobs", and API keys "are still the recommended default for automation". No date shown. ([Codex authentication](https://learn.chatgpt.com/docs/auth), redirected from developers.openai.com/codex/auth)
- OpenAI Terms of Use (effective January 1, 2026), "What you cannot do": "Automatically or programmatically extract data or Output". Under Registration: "You may not share your account credentials or make your account available to anyone else". ([Terms of Use](https://openai.com/policies/row-terms-of-use/))
- **INFERENCE:** a person running Codex interactively and having it run `lazy-pundit` matches 1a. A tool running `codex exec` under ChatGPT sign-in goes against OpenAI's API-key recommendation and comes close to "programmatically extract … Output". I found no Codex clause like Anthropic's legal page that names third-party tools.

## 2. Packaging options (Claude Code)

| Option | What it can ship | How a semi-technical user installs it | Versioning |
| --- | --- | --- | --- |
| Project `CLAUDE.md` (or `AGENTS.md`) | Instructions only | Lives in the folder. Files above the working directory load at launch, and those in subdirectories load on demand ([memory](https://code.claude.com/docs/en/memory)). Claude Code reads `AGENTS.md` when there's no `CLAUDE.md` ([memory](https://code.claude.com/docs/en/memory)) | Whatever wrote the file. `lazy-pundit init` could write it |
| Skills (`SKILL.md`; slash commands merged into skills) | Instructions plus bundled scripts (`${CLAUDE_SKILL_DIR}`), `allowed-tools`, `disable-model-invocation`, `argument-hint`, `context: fork` ([skills](https://code.claude.com/docs/en/skills)) | Copy into `~/.claude/skills/<name>/` (every project) or `.claude/skills/` (one repo). Run as `/name`. "Custom commands have been merged into skills" ([skills](https://code.claude.com/docs/en/skills)) | None, unless shipped in a plugin. Follows the Agent Skills open standard ([skills](https://code.claude.com/docs/en/skills)) |
| Plugin | Skills, agents, hooks, MCP servers, LSP servers, `bin/` executables, settings, `userConfig` options; manifest at `.claude-plugin/plugin.json` ([plugins](https://code.claude.com/docs/en/plugins), [platform support](https://claude.com/docs/plugins/platform-support)) | Add the marketplace, then install the plugin: `claude plugin marketplace add owner/repo`, then `claude plugin install <plugin>@<marketplace>`. Or one step with `claude plugin install <plugin> --marketplace owner/repo` (v2.1.292+). In a session, `/plugin marketplace add owner/repo` ([install](https://code.claude.com/docs/en/plugins/install)). Desktop: **+**, then **Add plugins** ([install](https://code.claude.com/docs/en/plugins/install)) | `version` in `plugin.json`: "users stay on their cached copy until the string changes". Or omit it so users track commits. Pin with `#<ref>` on the add command, or `ref`/`sha` on the entry. Auto-update is "off by default" for third-party marketplaces, so users run `claude plugin update <plugin>@<marketplace>` or turn auto-update on in `/plugin` ([host-marketplace](https://code.claude.com/docs/en/plugins/host-marketplace), [install](https://code.claude.com/docs/en/plugins/install)) |
| Marketplace | `.claude-plugin/marketplace.json` with `name`, `owner` and `plugins[]`; a source may be a relative path, `github`, `git-subdir`, `url`, `archive`, `npm` or `command` ([create-marketplace](https://code.claude.com/docs/en/plugin-marketplaces)) | As above. Needs `git`. Users without a GitHub SSH key should set `CLAUDE_CODE_PLUGIN_PREFER_HTTPS=1`, since in-session installs and updates "don't fall back" ([host-marketplace](https://code.claude.com/docs/en/plugins/host-marketplace)) | `claude plugin validate .`. Use a `renames` map when renaming ([host-marketplace](https://code.claude.com/docs/en/plugins/host-marketplace)) |
| Hooks | Commands at lifecycle events, in `.claude/settings.json` or a plugin's `hooks/hooks.json` ([plugins](https://code.claude.com/docs/en/plugins)) | Shipped in the plugin or in the workspace's settings | With the plugin |
| Local stdio MCP server | Typed tools; prompts | `claude mcp add [options] <name> -- <command> [args...]`. Scopes: local (default, `~/.claude.json`), project (`.mcp.json`, "prompts for approval" in interactive sessions) and user. A plugin can ship one in `.mcp.json`, and "When you enable a plugin, Claude Code starts its MCP servers automatically" ([MCP](https://code.claude.com/docs/en/mcp)) | With the npm package or the plugin |
| Claude Desktop | Code tab: plugins from the **+** menu at user, project or local scope. Local sessions load `~/.claude/skills/` ([desktop](https://code.claude.com/docs/en/desktop)). "The terminal, the desktop app's local sessions, and the VS Code extension on one computer read the same settings files" ([install](https://code.claude.com/docs/en/plugins/install)) | Same install, by GUI | Same |

Desktop chat and Cowork read plugins from the claude.ai account, not from `~/.claude`. Per the [platform-support table](https://claude.com/docs/plugins/platform-support):
- Skills load on every surface.
- Chat ignores agents, hooks and local MCP servers. Cowork loads them "when the Cowork session runs on your computer".
- A plugin with a top-level `bin/` "Can't be installed" in chat or Cowork.
- Plugins added on a claude.ai account sync to Claude Code as `<name>@synced`, but nothing syncs back the other way ([install](https://code.claude.com/docs/en/plugins/install)).

In `claude -p`, plugins already installed still load, and user-invoked skills work as `/skill-name` in the prompt ([headless](https://code.claude.com/docs/en/headless), [install](https://code.claude.com/docs/en/plugins/install)).

## 3. Web, mobile and remote sessions

**Two different things**, per [Remote Control](https://code.claude.com/docs/en/remote-control):
- **Remote Control** "executes on your machine, so your local MCP servers, tools, and project configuration stay available". You start it with `claude remote-control` or `/remote-control` and steer it from claude.ai/code or the Claude app.
  - Plans: Pro, Max, Ultra, Team and Enterprise. "API keys are not supported."
  - Limits: "Local process must keep running". Terminal-only commands such as `/plugin` "work only from the local CLI".
- **Cloud sessions** run on an Anthropic VM. You can start one from claude.ai/code, from "the **Code** tab in the Claude app", from Desktop, or with `claude --cloud` ([cloud](https://code.claude.com/docs/en/claude-code-on-the-web)).
  - Plans: Pro, Max, Ultra and Team. Usage "counts toward your plan's usage limits". Cloud sessions "always use your subscription credentials" ([authentication](https://code.claude.com/docs/en/authentication)).
  - Repositories: cloning and PR creation "require GitHub". Results come back as pushed branches or PRs ([cloud](https://code.claude.com/docs/en/claude-code-on-the-web)).

**What a cloud session loads.** "Cloud sessions start from a fresh clone of your repository" ([cloud-environments](https://code.claude.com/docs/en/cloud-environments)).
- Loads: the repo's `CLAUDE.md`, its `.claude/settings.json` hooks, `.mcp.json` servers, and `.claude/skills/`, `agents/` and `commands/`.
- Doesn't load:
  - marketplaces listed in the repo's `extraKnownMarketplaces` ("No, in an Anthropic-hosted environment");
  - user `~/.claude/skills/`;
  - plugins enabled only in user settings;
  - MCP servers added at local or user scope.
- To use a plugin there, "add it to your claude.ai account at claude.ai/customize/plugins" ([install](https://code.claude.com/docs/en/plugins/install)).

**Network.** New environments start at **Limited**: package registries, GitHub and cloud SDKs, plus any **Allowed domains** you list (a leading `*.` matches subdomains). **Full** allows any domain, and **None** blocks all ([cloud-environments](https://code.claude.com/docs/en/cloud-environments)). **INFERENCE:** the Sleeper, ESPN and Yahoo API hosts aren't on the default list, so a pundit has to add them by hand or pick Full.

**Tools.** The VM is Ubuntu 24.04 with Node 20, 21 and 22 (22 on `PATH`), npm, git and gh, and setup scripts can install more ([cloud-environments](https://code.claude.com/docs/en/cloud-environments)). So `npm i -g lazy-pundit` from a setup script, or a SessionStart hook, would work.

**Secrets** ([cloud-environments](https://code.claude.com/docs/en/cloud-environments)):
- Environment variables are ordinary variables "that any command Claude runs can read", and "Anyone who uses the environment can read the values".
- A **network secret** is attached by Anthropic's proxy "to requests for the hosts you list", so "the key itself stays outside the VM". The default type is a Bearer `Authorization` header. Custom header names are allowed, for example `X-Api-Key`.
- **UNVERIFIED:** whether a `Cookie` header works as a network secret. The plugin docs say Claude Code drops `Cookie` from plugin-entry headers. That is a different feature, but a hint ([host-marketplace](https://code.claude.com/docs/en/plugins/host-marketplace)).
- Lazy Pundit reads the ESPN cookie from `credentials.yaml`. A cloud session would need it as an environment variable, which Claude and anyone using the environment can read.
- "Interactive auth like AWS SSO" is "Not supported" ([cloud-environments](https://code.claude.com/docs/en/cloud-environments)). **INFERENCE:** a browser OAuth step for Yahoo would fail the same way.

**Limits** ([cloud-environments](https://code.claude.com/docs/en/cloud-environments)):
- About 4 vCPU, 16 GB RAM and 30 GB disk.
- Foreground commands get 2 minutes by default, up to 10.
- Idle VMs pause and can be reclaimed.

**Could a pundit run the weekly flow from a phone?**
- Yes, through **Remote Control**, if their computer is on. This is the closest match to the maintainer's flow: same folder, same plugin, same credentials.
- Through a **cloud session** against a GitHub repo of workspaces, plausibly yes for Sleeper, which needs no auth: Limited network plus `api.sleeper.app` (**INFERENCE** on the hostnames needed), lazy-pundit installed by a setup script, and the plugin added on claude.ai.
- ESPN needs the cookie handled as above. Private league data and lore would sit in a GitHub repo, which should be private.
- **INFERENCE:** `publish` writes files in the clone. The pundit then copies the plain text from the session, or Claude pushes a branch.

## 4. OpenAI Codex equivalents

- **Instructions:** Codex reads `AGENTS.override.md`, then `AGENTS.md`, then names in `project_doc_fallback_filenames`, from the git root down to the current directory, combined up to `project_doc_max_bytes` (32 KiB by default) ([AGENTS.md](https://learn.chatgpt.com/docs/agent-configuration/agents-md)). It doesn't read `CLAUDE.md` unless that name is added to the list. Adding it should work, **UNVERIFIED**.
- **Skills:** `.agents/skills` from the current directory up to the repo root, `$HOME/.agents/skills`, and admin and system locations. `SKILL.md` needs `name` and `description`, and "Skills build on the open agent skills standard". Invoke with `/skills` or `$skill` ([Codex skills](https://learn.chatgpt.com/docs/build-skills)).
- **Plugins:**
  - A "portable plugin has a `plugin.json` manifest at its root", with `skills/`, a root `mcp.json` and `hooks/hooks.json`. Hooks work only "for plugins installed manually in Codex desktop".
  - The marketplace file is `.agents/plugins/marketplace.json`, added with `codex plugin marketplace add owner/repo`.
  - "OpenAI also accepts legacy and Claude-compatible manifests". The desktop app reads `$REPO_ROOT/.claude-plugin/marketplace.json`. ([Package your plugin](https://developers.openai.com/plugins/build/plugins))
- **MCP:** `codex mcp add <name> --env VAR=VALUE -- <command>`, or `[mcp_servers.<name>]` in `~/.codex/config.toml` (global) or `.codex/config.toml` (trusted projects). The app, CLI and IDE extension share this config ([Codex MCP](https://learn.chatgpt.com/docs/extend/mcp?surface=cli)).
- **Codex cloud:** the agent phase has no internet by default. Per-environment allowlists are available. Secrets are "available only during setup" ([search summary of the Codex internet-access docs](https://learn.chatgpt.com/docs/cloud/internet-access); not read in full).

**INFERENCE:** one repo can serve both tools:
- the skills, in `SKILL.md` folders, with the same files listed for each tool's plugin;
- a Claude manifest at `.claude-plugin/plugin.json`, which Codex also accepts as Claude-compatible;
- an `AGENTS.md`, which both tools read.

Claude-only frontmatter fields such as `disable-model-invocation` and `context` would need checking against Codex.

---

## Implications for Lazy Pundit

My reading, kept apart from the cited facts above.

**What the terms allow.** Build the supported workflow in direction 1a: the pundit opens Claude Code (or Codex), and it runs `lazy-pundit`. Lazy Pundit should never start `claude -p`, `codex exec` or the Agent SDK under a subscription login. #12's exclusion stands for that direction, and the Agent SDK wording makes it firmer. The supported docs can describe it as "use Lazy Pundit from Claude Code". Don't put "Claude Code" in the product or plugin name (plain-text mention is fine, per the legal page).

**Best packaging for the multi-league flow:**
- One plugin in a marketplace in `rikhin99/lazy-pundit` (`.claude-plugin/marketplace.json` at the root, plugin under `plugins/lazy-pundit/` or the repo root). Name it `lazy-pundit`, not "…-claude-code".
- Its skills:
  - `/lazy-pundit:week [league…]`: the whole loop for one league or all of them (refresh or draft, write the blurbs to the rules, check until 0 hard, preview, stop for the pundit's go-ahead, publish);
  - `/lazy-pundit:lore`: the lore-question flow;
  - `/lazy-pundit:revise`: an edit without the API.
- Prefer skills plus the CLI over an MCP server. Skills load on every surface, and the CLI is already the interface. Add MCP only if structured tools clearly help, such as "get the prompt pack for league X".
- Skip a top-level `bin/` so the plugin still installs in chat and Cowork.
- Install: `claude plugin install lazy-pundit --marketplace rikhin99/lazy-pundit`. Leave `version` unset so users track commits, or bump it with each npm release and tell users to turn on auto-update. Tying the plugin version to the CLI version, with a `doctor` check that they match, would catch drift.
- `lazy-pundit init` could also write a small `CLAUDE.md` or `AGENTS.md` in each workspace pointing at the skill, for users who skip the plugin.

**What the CLI must expose** so the skill doesn't need `src/` imports or the testing-folder tools:
1. **A supported prompt pack:** something like `lazy-pundit draft --prompt-only` (or `prompt`), printing the same system prompt and first-draft prompt that `prompt-dump.ts` prints, from `src/prompt.ts`, for the newest snapshot. JSON output would make it easier for a skill to parse.
2. **A supported way to hand in blurbs written elsewhere:** something like `lazy-pundit draft --from <reply.md>` (and `revise <team> --from <file>`), which runs the same gate as `stand-in-draft.ts`. It parses the `## {intro}` and `## {team=<id>}` reply, validates claims, writes `week-NN.md`, and records the author as "external" in the LLM prose file instead of spending. For gate failures it prints the "Sections to rewrite" prompt so the agent can answer only those, with no API call.
3. **`--all` across workspaces:** run `refresh`, `draft --prompt-only`, `check` or `status` over every workspace under a parent folder, with one line per league (needs a draft / problems / ready to publish). Even a plain `lazy-pundit status --all` would let a skill drive the loop.
4. **Agent-safe output and exit codes:** non-interactive confirmations (`publish --yes` or similar), machine-readable `check` (`--json`), and no prompts that hang a Bash tool call. The 2-minute default Bash timeout matters most in the cloud.
5. **Credentials by environment variable** (ESPN cookie, Yahoo token) for cloud sessions, with a `doctor` warning that the values can be read in that environment.

**Phone use.** Document Remote Control first, since it keeps everything local. Treat a cloud session on a private GitHub repo as a later, Sleeper-first option. It needs a setup script that installs `lazy-pundit`, an allowlist of platform API hosts, the plugin added on claude.ai, and an answer for ESPN cookies and Yahoo OAuth.

**Codex.** Keep the skills portable: plain instructions plus CLI calls, no Claude-only frontmatter the flow relies on. Ship an `AGENTS.md`. Test whether Codex installs the Claude-format marketplace before writing a second manifest.

**Open questions:**
- Does Anthropic count a local open-source CLI that spawns the user's own unmodified `claude -p` as "running Claude Code in your products", or as "where we otherwise explicitly permit it"? Ask through the contact link on the legal page before any "Lazy Pundit calls Claude Code for you" feature.
- Should a draft written outside the API carry a different provenance in the LLM prose file and on published pages, for example "written in Claude Code"?
- Can a cloud network secret carry a `Cookie` header for the ESPN hosts? Only a test will tell.
- Which exact hosts do the Sleeper, ESPN and Yahoo adapters call? That list is the cloud allowlist.
- Does Codex load a `.claude-plugin` marketplace from the CLI, or only in the desktop app (the doc names the desktop app)? Do Claude-only `SKILL.md` fields break Codex?
- Plugin `version` policy: follow npm releases or track commits?
