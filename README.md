# lazy-pundit

## What you get

Each week, the pundit gets a drafted power ranking for the fantasy football league: a blurb for every team in the persona you choose, the stats behind the order, and every number and result checked against the league's data before you publish. You keep the order and the words, then post the week to your league chat as text or a phone-sized image. It runs on your machine, from the command line.

![A published week in the broadcast style: the masthead, the week's intro and awards, then the top four teams, each with its record, a blurb and how far it moved since last week](docs/images/demo-week.broadcast.png)

_The league, teams and managers in this image are made up._

It works with [Sleeper](https://docs.sleeper.com/) leagues, and experimentally with ESPN leagues scored by head-to-head points. Lazy Pundit isn't affiliated with Sleeper or ESPN.

**The fastest way to try it.** With git and Node 24 or later (see [Before you install](#before-you-install)), install it and set up your league:

```sh
npm i -g github:rikhin99/lazy-pundit#semver:^0
lazy-pundit init
```

Then draft a week, either of two ways:

- **In Claude Code, with no Anthropic key:** install the plugin with `claude plugin install lazy-pundit --marketplace rikhin99/lazy-pundit`, restart Claude Code, and run `/lazy-pundit:week`. Claude writes the intro and blurbs, and stops to show you the draft.
- **From the terminal:** run `lazy-pundit draft` in the league's workspace folder. With an Anthropic key, the LLM writes the intro and blurbs.

With neither a key nor an assistant, `draft` writes a stat line for each team instead of a blurb (such as its points rank, streak and latest result), and you write the words yourself. The details are in [Install](#install), [Set up your league](#set-up-your-league), [A week's ranking](#a-weeks-ranking) and [Using Lazy Pundit from Claude Code](#using-lazy-pundit-from-claude-code).

## Before you install

You need two free programs, git and Node 24 or later. Open a terminal (on a Mac: Terminal, in Applications → Utilities) and check for each:

```sh
git --version
node -v
```

- **git**: npm fetches Lazy Pundit from GitHub with it. On a Mac, if `git --version` offers to install the command line developer tools, click Install, wait for it to finish, and run `git --version` again. On Linux, install `git` with your package manager.
- **Node**: `node -v` should print `v24` or higher. If it prints an older version or isn't found, install the LTS version from [nodejs.org](https://nodejs.org/), then open a new terminal and run `node -v` again. Node comes with npm, which installs Lazy Pundit.

On Windows, Lazy Pundit works inside WSL (Windows Subsystem for Linux): run everything there as on Linux, and install Node inside WSL with a version manager such as [nvm](https://github.com/nvm-sh/nvm), since the installer from nodejs.org installs Windows' own Node. It hasn't been tried outside WSL, in PowerShell or cmd.

## Install

```sh
npm i -g github:rikhin99/lazy-pundit#semver:^0
```

That installs the latest 0.x release, with no GitHub account needed. Check it with `lazy-pundit --help`. With npm 12 or later (`npm -v`; Node 24 and 26 ship npm 11), npm refuses installs from git unless you allow them, so add `--allow-git=all`:

```sh
npm i -g --allow-git=all github:rikhin99/lazy-pundit#semver:^0
```

Install from a release (`#semver:^0` or a tag such as `#v0.1.0`), not from `#main`: only release tags carry the built code that npm can install globally. See `CHANGELOG.md` for what each release has.

**Updating.** Run the same install line again. Lazy Pundit doesn't tell you when a new release is out: the builder (who makes Lazy Pundit and runs this test with you) will, or you can watch the repo's releases on GitHub (Watch → Custom → Releases). Updating leaves your workspace where it is. Within 0.x a release may change the files a workspace holds, and its entry in `CHANGELOG.md` says how.

**Back up your workspace before updating.** Copy its folder, or keep it in git (`git init` inside it; its `.gitignore` already leaves out the cached league data and the LLM transcripts). Reinstalling never touches it, but a bad release could damage files `init` can't rebuild: your house rules and Log in `league.md`, your lore, your published weeks and a draft in progress. With a backup, the worst case is restoring a folder.

## Set up your league

Run `lazy-pundit init`. It asks:

1. **Your name**, as it goes on your rankings.
2. **Which platform the league is on.** Pick Sleeper or ESPN (experimental); Yahoo stops there for now.
3. **Your league.** For ESPN, open the league on espn.com and copy the number after `leagueId=` in its URL. Init reads the league straight away: a public league needs nothing more, and a private one needs your `espn_s2` cookie, which init shows how to copy from your browser and asks for at a masked prompt. It's saved in `credentials.yaml`, never in the workspace, and `doctor` warns when it's about to go stale; renew it with `lazy-pundit setup espn`. A cookie ESPN rejects and a league ID it doesn't know each get their own message, and init asks again.

   For Sleeper, when it asks for your Sleeper account, type your account name on Sleeper (not the email or phone number you sign in with), and pick the league from that account's leagues this season. If you're not sure of the name, leave it empty and type the league ID instead: the number in the league's URL on sleeper.com. Every Sleeper league can be read this way, with no login. An account name Sleeper doesn't know gives "Sleeper has no account named …", and init asks again. An account with no leagues this season says so, and init asks for a league ID.
4. **The workspace folder**: the folder itself, not one to make it in. Type its full path (`/Users/you/leagues/fear-the-turtle`, say) or start it with `~/` (`~/leagues/fear-the-turtle`); init refuses any other path and asks again. Leave it empty for the folder the question names, a new one named after the league, placed by the folder you ran `init` from: next to the workspace you're in, if you're in one; in `~/lazy-pundit/` from your home folder or above it (`~/lazy-pundit/fear-the-turtle`); otherwise in the folder you're in (`~/leagues/fear-the-turtle`, run from `~/leagues`). A path ending in `.` is likely a typo, so init asks whether to use it without the dot.
5. **The setup steps**: manager handles, lore and nicknames, stakes and house rules (with whether it's a family league, read by people of any age, which keeps every persona clean), the power-score method, your Anthropic key and spend cap, and the persona. Each one but the spend cap can be skipped (the cap is passed over when you skip the key), with "Skip the rest" for all that are left, and answered later with `lazy-pundit setup <step>`.

**One league per workspace.** Each league gets its own folder, so for several leagues run `init` for each (or answer Yes to "Set up another league?"), and keep their folders under one parent, such as `~/leagues/fear-the-turtle` and `~/leagues/<another league>`. Run `init` from that parent, or from inside one of its workspaces, and it offers the next folder there.

**Moving a workspace.** Nothing in a workspace records where it is, so move its folder, then change its line under `workspaces:` in `config.yaml` (see Config and credentials) to the new full path. Everything in it comes along. Deleting the folder and running `init` again, as init's note says, sets the league up from scratch instead.

**The Anthropic key is optional.** With one, the LLM (Claude) writes a first draft of the intro and blurbs in your persona. With none, `draft` writes a stat line for each team instead, and you write the words yourself. To get a key, make an account at [console.anthropic.com](https://console.anthropic.com/), add a little credit to the account, and create an API key. You can add the key later with `lazy-pundit setup key`.

**What a week spends.** A draft makes one to three LLM calls. On the default model (Claude Sonnet 5.5) a call can spend at most about $0.17 with a short lore file, so a draft at most about $0.50, and it's usually much less, since that ceiling assumes the longest possible reply. A long lore file sends more with each call, and `draft` says when it makes a draft cost more. Each call's real spend is in its transcript, and the month's total in `spend.yaml` in the config folder (see Config and credentials). The spend cap (5 USD a month by default, set with `lazy-pundit setup cap`) is checked before every call: a call that could take the month past it is never made, and the draft falls back to stat lines (or keeps the LLM's prose so far).

## A week's ranking

From inside the workspace folder (`cd ~/lazy-pundit/<league>`), or from anywhere with `--league <slug>`:

```sh
lazy-pundit draft     # fetch the league; write pundits/<you>/<season>/week-NN.md in the starting order
lazy-pundit table     # the Stats table: each team in the draft's order, its starting place and stats
                      # now edit week-NN.md: reorder the ## team sections, rewrite the intro and blurbs
lazy-pundit check     # list the draft's problems and tag the claims it can check
lazy-pundit preview   # serve a page showing what you'd share if you published now; it follows each save
lazy-pundit publish   # freeze week-NN.published.md, write week-NN.txt and copy it to the clipboard,
                      # write the style pages week-NN.tabloid.html and week-NN.broadcast.html,
                      # and a phone-width image of each, week-NN.tabloid.png and week-NN.broadcast.png
```

Then paste into your league chat. If there's no clipboard, `publish` says so: open `week-NN.txt` and copy it from there. To share a picture instead, post a style image: `week-NN.tabloid.png` or `week-NN.broadcast.png`, each style page laid out at a phone's width (390px, rendered at 2x for a sharp image in a group chat) and whole, top to bottom. `publish` makes them with Google Chrome or Chromium, in one headless run, and finds it in the usual places on macOS and Linux, or where `CHROME` names. With no Chrome it still publishes, and says once that no images were made: open a style page in a browser and screenshot it instead. If Chrome fails on a page, it names the page and publishing stands. Each republish makes them again, and an image that wasn't made this time is removed, so you never post an older edition's. `doctor` says whether it found Chrome. `week-NN.tabloid.html` is a newspaper front page: the intro as a headline, with the week's awards and a quote from each blurb. `week-NN.broadcast.html` is a sports-show graphic: "The week" strip, the awards as chips, and a row for each team with its place in big numbers.

Running more than one league? `status`, `draft`, `refresh` and `check` take `--all`, which runs them on every league in your `config.yaml`, in its order, from any folder. Each league's output comes under its slug; a league that fails says why on its own line and the rest still run, and a league whose draft already exists is skipped. `publish --all` lists every league first, holds back any with hard problems or a newly relaxed family-league persona ("fix it or publish it alone"), names the leagues it will publish and asks once; without a terminal it needs `--yes`. It leaves the clipboard alone and lists each league's plain-text file, style pages and style images; with no Chrome it says so once for the run.

With an Anthropic key, `draft` has the LLM write the intro and blurbs, and writes each call's prompt and reply to `transcripts/<season>/` in the workspace. With no key, past the spend cap, or on any error from Anthropic, it writes stat lines instead (or the LLM's prose so far, if it stopped partway) and says why. `draft` drafts the last scored week. Run while a week's matchups are still being played, it says a week is in progress and drafts the week before; `draft --include-in-progress` adds the in-progress week's stats as evidence, so claims about it are listed as provisional until the week is scored.

Before any week is scored, `draft` makes week 0, the preseason ranking: the teams in the platform's own order (Sleeper's roster IDs, ESPN's team IDs), each section just the team's heading, and no LLM call, so you order them by gut and write any blurbs yourself. A team with no manager yet keeps the platform's name, such as "Team 3". `publish` titles it "Preseason", with no movement marks, and first prints a note that there's no starting order and which teams have no blurb; it asks nothing it wouldn't ask at a later week. Week 1's movement is then measured from your preseason places.

### Editing a draft

Open `week-NN.md` in any text editor. Leave the front matter (the lines between the two `---`) as it is. Below it is the intro, then a `## <team>` section for each team:

```markdown
## Gus Bus {team=sleeper:1}
[6th]{ev=pf_rank} in points · [beat]{ev=w8.result} [Pylon Patrol]{ev=w8.opponent} by [55]{ev=w8.margin}
```

- **To reorder**, run `lazy-pundit move <team> <place>`, such as `lazy-pundit move "Gus Bus" 1` or `lazy-pundit move 7 1`. Name the team by its name, a nickname from `lore.md`, or its place in your order. It moves the team's whole section, heading and blurb together, and leaves the rest of the file as it was; a group heading stays before the same place, so a team moved to a group's first place lands under its heading. It prints the new order, with the moved team's starting place beside it, and moving a section doesn't count as editing its blurb. You can still move whole sections by hand: the order of the sections is your ranking. Keep each heading line as it is: `{team=…}` says which team it is.
- **To rewrite a blurb**, replace the text under the heading. A tag such as `[55]{ev=w8.margin}` marks a claim and names the stat it's checked against. Publishing strips the tags, so the league sees only `55`. You don't need to write tags: `check` adds them to the claims it can match to one stat, and leaves the words as they are.
- **To have the LLM revise one blurb or the intro**, run `lazy-pundit revise <team> "<instruction>"`, such as `lazy-pundit revise "Gus Bus" "make it meaner"` or `lazy-pundit revise 3 "mention the trade with Pylon Patrol"`, or `lazy-pundit revise intro "<instruction>"` for the week intro. Name the team by its name, a nickname from `lore.md`, or its place in your order. A correction line at the top of the intro isn't sent and stays first, above the revised intro; with the persona's intro off, there's no intro to revise. It needs an Anthropic key, writes in the persona the draft was written in (a family league's limits too), and goes through the same checks as a draft, up to two retries. It may say where the team sits in your order now ("takes over #1"), checked against the file. It shows the old blurb and the new one and asks before writing; `--yes` writes without asking, and with no terminal to ask in it writes nothing. If the revision still fails the check, or the LLM declines because the stat you asked for isn't in the evidence, it says why and leaves the file as it was. With no key, your assistant (Claude Code, Codex) can write the revision: `lazy-pundit revise <team> "<instruction>" --prompt` prints what the LLM would be sent, and `lazy-pundit revise <team> --from <file>` takes the assistant's reply through the same checks, once, then shows it and asks before writing. Or edit the blurb with any outside LLM yourself, then run `check`.
- **To revise the whole draft to one instruction**, run `lazy-pundit revise draft "<instruction>"`, such as `lazy-pundit revise draft "make every blurb livelier"`: the intro and every blurb go to the LLM in one request, instead of one `revise` per team. `draft` means the whole draft in any case, even when a team is called that. Each section goes through the same checks as a one-blurb revision; a section that fails is retried alone, and one that still fails after two retries keeps its text and is listed with what failed. A blurb or intro you edited yourself since the tool wrote it is left out and named, unless you add `--force`. It shows each change, then the sections left as they were, and asks once: yes writes every change, no writes none; `--yes` writes without asking. If the LLM declines the whole revision, it says why and writes nothing. With no key, `lazy-pundit revise draft "<instruction>" --prompt` prints what the LLM would be sent, and `lazy-pundit revise draft --from <file>` takes your assistant's reply (the `## {intro}` and `## {team=<team id>}` sections a hand-in uses) through the same checks. A section that fails isn't written: it prints those sections alone with what failed, pointing back to the prompt for the rest, and after two retries `--from <file> --keep` writes each one's best attempt with a gate failure for each fault. It works on one league at a time; there's no `--all`.
- **`lazy-pundit table`** shows the stats behind the starting order (record, standings rank, points per game, all-play record, form, luck and streak), with each team's place now (#) against its starting place (Start). In a terminal it opens full screen: ←/→ sorts it best first by a column (PPG, Luck and the rest), ↑/↓ moves a highlight over the rows, and `q` (or Esc) puts your terminal back as it was. Below about 69 columns the full screen cuts each line at the window's edge, so widen the window to see every column. Piped (`lazy-pundit table | pbcopy`), or with `--sort ppg` (or `start`, `record`, `rank`, `all-play`, `form`, `luck`), it prints the table instead, best first with `--sort`; run it again after moving sections, and below about 69 columns a printed row wraps.
- **In a week-0 draft** there's no starting order: the sections start in the platform's order, moving one never lists it as a moved team, and Start reads "—" in `table` and on the preview's Check tab, so `--sort start` refuses and the full screen's ←/→ skip it.

Say you move Gus Bus to the top and write "Gus Bus beat Pylon Patrol by 55 and are 6-2." `check` tags the claims and finds one wrong:

```text
Tagged 2 claims in pundits/rikhin/2025/week-08.md.
Problems: 1 hard, 8 soft
  ✗ line 28 Gus Bus: "6-2" wrong: record is 4-4, allplay is 45-43
  · League: correction timing: Scored. Corrections may land through Thursday
  · line 27 Gus Bus: "Gus Bus" you moved this team: starting place 7, now 1
  ...
```

A hard problem (✗) would put something false in front of the league: fix it, and run `check` again. Soft ones (·) are worth a look, such as the teams you moved. `publish` runs the same check and asks before publishing over a hard problem, or with a relaxed family-league persona; `-y` skips the question.

### Which files are yours

- `pundits/<you>/<season>/week-NN.md`: the week's draft. Edit it.
- `pundits/<you>/<season>/week-NN.notes.md`: a week note, lore for that week only (this week's trash talk, a bet made this week), which you write by hand beside the draft: `format: 1` between two `---` lines, then free text. It goes with that week's draft, `prompt`, hand-ins and revisions, and never another week's. A sentence that uses it cites `{lore=week}`, so `lore.md` can't have a section named `week`.
- `lore.md`'s `## Off limits` heading (`Off-limits` or any case works too): the off-limits topics, subjects your league never wants in its rankings, one per `- ` line, such as `- relationships between managers`. Every draft, `prompt` and revision is told never to bring them up, even as a joke or a callback, and a revision that asks for one is declined. They're a rule, not lore, so they're never sent as lore or cited. Nothing checks a blurb against them, so read the draft as usual. They go only in `lore.md`: a week note has no headings, so a line there is just note text.
- `lore.md`, `seasons/<season>/league.md` (stakes, house rules and the Log), `pundits/<you>/persona.md` and `pundits/<you>/settings.md` (the power-score method): what `init` asked. Change them with `lazy-pundit setup <step>`, which shows a diff before overwriting a hand edit, or edit them by hand.
- Leave the rest alone: `workspace.md`, `.snapshots/` (the league data as fetched), `transcripts/`, and each `week-NN.published.md`, the frozen copy of a published week. `week-NN.txt`, `week-NN.tabloid.html` and `week-NN.broadcast.html` are written again on each publish, so an edit to them is lost: edit the draft and publish again.

**Also:**

- `lazy-pundit refresh` refetches the league after stat corrections or late scoring and moves the draft onto the new data, leaving your order and words. `--full` refetches every week.
- `lazy-pundit status` prints one line on where the league stands: the last scored week on disk or that `refresh` last saw (with `(not drafted)` when it's later than the draft), the latest draft's week, who wrote its blurbs, the persona preset it was written in (`broadcast`, `family`, `banter` or `roast`, the draft's own, so a change to `persona.md` shows after the next draft), its problem counts, whether it's published, and whether newer data on disk changed since the draft. It fetches nothing.
- `lazy-pundit stats` prints a summary of your published weeks (time to publish, teams moved, how much LLM text you kept) to paste to the builder. Nothing is sent anywhere.
- `lazy-pundit setup` shows the setup checklist. `lazy-pundit setup <step>` re-runs one step: `espn` (a fresh cookie, for an ESPN league), `handles`, `lore`, `stakes`, `method`, `key`, `cap` or `persona`. `setup lore` rewrites only the league type and the nicknames, and keeps lore's entries and the sections you added.
- `lazy-pundit doctor` checks Node, your config and credentials, each workspace, the clipboard and Chrome.
- `lazy-pundit transcripts delete` removes the workspace's LLM transcripts.

## Using Lazy Pundit from Claude Code

No Anthropic key? The `lazy-pundit` plugin teaches Claude Code the week, so it can run the CLI and write the blurbs for you. It comes from the latest release, so its skills match the released CLI. It first ships in 0.1.4 (until that release is out, installing it fails) and needs `lazy-pundit` 0.1.4 or later. Install it once, from a terminal:

```sh
claude plugin install lazy-pundit --marketplace rikhin99/lazy-pundit
```

(or `/plugin install lazy-pundit --marketplace rikhin99/lazy-pundit` inside Claude Code), then restart Claude Code. It adds three skills:

- **`/lazy-pundit:week [league…]`** runs the week for one league, several, or `all`: `status`, then `draft` or `refresh`, then it writes the intro and blurbs from `lazy-pundit prompt` and hands them in with `draft --from`, rewriting any section that fails the check up to twice, runs `check`, and stops to show you the drafts.
- **`/lazy-pundit:lore`** files something you tell it about the league's people in the right section of `lore.md`, or corrects or removes an entry after showing you the change, then names the latest draft's blurbs that cite it and offers to revise them.
- **`/lazy-pundit:revise <team|intro|draft> "<instruction>"`** writes a revision of one blurb, the intro, or the whole draft through `revise --prompt` and `revise --from`.

You can also just ask ("do this week's rankings for all my leagues"). What the assistant may and may not do:

- It runs `lazy-pundit` commands and writes blurbs and revisions, which pass the same checks as the LLM's and are recorded as the assistant's. The tool never starts or calls an assistant.
- It publishes nothing, and passes no `--yes` or `--force`, until you say so in chat. It shows you what `publish` would do first, and asks again for a league held back for hard problems.
- It doesn't edit your draft's text by hand or write over a blurb you edited without asking.

`lazy-pundit doctor` warns when the installed plugin's version isn't the CLI's, since its skills may then describe commands that differ. Update both after a release.

**From your phone:** Claude Code's [Remote Control](https://code.claude.com/docs/en/remote-control) runs the session on your own computer and lets you steer it from the Claude app, with your workspaces, credentials and the plugin all there. Start `claude remote-control` (or `/remote-control` in a session) on the computer, leave it on, and run the week from the app.

## Help and feedback

Something broken or confusing: tell the builder, or open an issue at [github.com/rikhin99/lazy-pundit/issues](https://github.com/rikhin99/lazy-pundit/issues). Include the command you ran, what it printed and the output of `lazy-pundit doctor`. Issues are public, and an edited-out name stays in an issue's edit history, so leave out league-mates' names, team names and league IDs, or send those to the builder directly.

After each published week, run `lazy-pundit stats` and paste its summary to the builder. It's how the builder learns whether the tool saves you time, and it holds only numbers about your weeks.

### Config and credentials

The operator's files live in `$XDG_CONFIG_HOME/lazy-pundit/` (else `~/.config/lazy-pundit/`), never in a workspace:

```yaml
# config.yaml
format: 1
name: Rikhin
model: claude-sonnet-5-5     # the default
spend_cap_usd: 5             # the default; a call that could pass it is never made
prices:                      # optional: add a model, or correct the shipped price (USD per million tokens)
  claude-sonnet-5-5: { input_per_mtok: 2, output_per_mtok: 10 }
workspaces:
  fear-the-turtle: /Users/you/lazy-pundit/fear-the-turtle
```

`spend.yaml` counts LLM spend by local calendar month, across every league. `credentials.yaml` holds the Anthropic key and the `espn_s2` cookie at mode 0600; the tool warns if others can read it.

Environment variables:

| Variable | Effect |
|---|---|
| `ANTHROPIC_API_KEY` | used instead of the stored Anthropic key |
| `LAZY_PUNDIT_ESPN_S2` | used instead of the stored `espn_s2` cookie |
| `XDG_CONFIG_HOME`, `XDG_CACHE_HOME` | where the config and cache folders go |
| `LAZY_PUNDIT_CLIPBOARD=off` | publish copies nothing, for scripted runs |
| `CHROME` | the Chrome or Chromium binary publish makes style images with, instead of the usual places |

## Development

Needs Node 24 (see `.nvmrc`; `.npmrc` makes npm refuse other versions). A pre-commit hook runs typecheck, lint and tests.

```sh
npm install        # also builds dist/ via prepare
npm run typecheck
npm run lint
npm test
```

The library never reaches the network or the system clock directly: every entry point takes injected `Deps`: a **transport**, a **clock**, a **clipboard**, the **cache**, **config** and **workspaces** folders, and the environment's overrides (`systemDeps()` in production, the only place that reads `process.env`). Tests drive `draft()` and `publish()` against a temp workspace, replaying snapshot folders through `fileTransport()` with a fixed clock and a recording clipboard (see `test/support/workspace.ts`).

### Fixtures

`fixtures/sleeper/fear-the-turtle-2025/` is a scrubbed, committed snapshot set (see `fixtures/sleeper/README.md`). It's made from the private raw fixtures on the local `fixtures/raw` branch, which hold real names and are never pushed:

```sh
npm run fixtures:raw     # unpacks the local fixtures/raw branch: untracked and gitignored
npm run scrub:sleeper
```

The branch, not the unpacked folder, is what exists: list it with `git ls-tree -r --name-only fixtures/raw`, and rerun `npm run fixtures:raw` after the branch changes, since an older unpack goes stale silently.

Tests that need the raw files run only when `fixtures/raw/` is present. The fixture name check reads an optional, never-committed `fixtures/denylist.txt` (one real name per line, `#` comments allowed). So do the commit hooks (each commit's diff and message) and an agent hook on `gh` issue and comment text, through `scripts/denylist-check.ts`: without the file, they pass everything.

### Releasing

`npm i -g` can't install a git ref whose `package.json` has a `prepare` or `build` script (npm 11.6.1 and 11.21.2 alike). It installs the clone globally, as a link to a temp folder that npm then deletes. So `main` isn't installable, and each release tag points at a release commit made on top of `main`, with the built `dist/` added and no `scripts` block. To cut a release:

1. On `main`, set `package.json`'s version (`npm pkg set version=<version>`, then `npm install --package-lock-only --ignore-scripts`) and the plugin's to match (`version` in `plugins/lazy-pundit/.claude-plugin/plugin.json`; `test/plugin-version.test.ts` fails until they match) and the plugin's tag (`ref` in `.claude-plugin/marketplace.json`, to `v<version>`; the same test checks it), and add a `## <version>` entry to `CHANGELOG.md`: what's in it and what isn't yet. Commit.
2. Push `main` and wait for CI to pass (`gh run watch`). Its `install:smoke` step has then installed this exact commit the way a pundit would.
3. Run `npm run -s release -- <version>`. It refuses a tree with changes, a branch other than `main`, a `package.json` or marketplace `ref` with another version, a tag that exists and a CHANGELOG without the entry. Then it builds and tags `v<version>` on the release commit, leaving `main` and your working tree as they are.
4. Push the tag (`git push origin v<version>`) soon after CI passes: Claude Code reads the marketplace from `main`, so from step 2 until the tag is on GitHub a new plugin install names a tag that isn't there and fails. Then make the GitHub release with the printed `gh release create` command. Its notes are the CHANGELOG entry, written to `dist/RELEASE_NOTES.md`.
5. Check the real install, from GitHub, in a clean HOME:

   ```sh
   export HOME=$(mktemp -d) && npm i -g --prefix "$HOME/p" github:rikhin99/lazy-pundit#semver:^0 && "$HOME/p/bin/lazy-pundit" doctor
   ```

   Run it in a new terminal, since it changes `HOME`. It should install `<version>` and `doctor` should run.

If a pushed release is broken, leave its tag where it is: pundits may have installed it, and npm caches git refs. Fix it on `main` and release the next patch version, which the install line's `#semver:^0` picks up when a pundit runs it again.

`npm run -s install:smoke` (run in CI after the tests) does steps 3 and 5 in a throwaway clone of HEAD, from the clone instead of GitHub: it tags a release commit there, installs it by `#semver:^0` into an empty prefix with a clean HOME, once with the npm in use and once with npm 12 and `--allow-git=all`, and fails unless `--help` lists every command and `doctor` exits 0. Only committed work is tested.
