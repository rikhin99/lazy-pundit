---
name: lore
description: File a fact about a fantasy league's people in its lazy-pundit lore, in the right section of lore.md. Use when the operator tells you something about a manager, a team, a rivalry or a running joke that the blurbs should know.
argument-hint: "[league] [fact]"
---

# File lore

Lore is what the pundits know about a league that the platform data doesn't: managers, teams, rivalries, running jokes, nicknames. It lives in `lore.md` at the league workspace's root (`~/lazy-pundit/<slug>/lore.md` unless the operator put it elsewhere). It's context for the prose, never evidence, and a blurb that uses an entry cites its section.

## 1. Lasting, or this week only?

Ask the operator whether the fact should stay (a nickname, a rivalry, a league history) or is for this week's ranking only (a trash-talk line from this week's chat).

**This week only:** file it in the week's note, not `lore.md`. The week is the last scored week `lazy-pundit status --league <slug>` shows. The note is `week-NN.notes.md` (`week-08.notes.md` for week 8) in the pundit's season folder, `pundits/<pundit>/<season>/`, beside that week's `week-NN.md` draft. If it isn't there, create it with `format: 1` between two `---` lines. Below them it's free text: add `- <the fact>` at the end, in the operator's words, outside any `<!-- … -->` comment, and with no `{…}` tag (a draft refuses the note while any line holds one). A blurb that uses it cites `{lore=week}`. It reaches only that week's `prompt`, hand-ins and revisions, never another week's. Then go to step 3's check.

## 2. Find the section

Read `lore.md`. Below its front matter (`lore: 1` between two `---` lines), each `## ` heading starts a section:

- `## League`: the league's type and history.
- `## {manager=<handle>}`: one manager, by their platform handle. A `nicknames:` line there gives the names they go by.
- `## {team=<platform>:<id>}`: one team.
- Any other heading the pundit made up, such as `## Relationships` or `## Running jokes`.

File the fact under the section it's about: a manager's own section for a fact about one manager, `Relationships` for two of them, `Running jokes` for a joke. If the right section isn't there, ask before adding a heading. Never add a second section with a name already used, since `lore.md` is refused with two.

## 3. Write it

Add one line to the end of the section, `- <the fact>`, in the operator's words as far as possible. Keep it out of the comments (`<!-- … -->`), which aren't read. Don't mark it `{local}`: a draft refuses `lore.md` while any line holds that marker. Leave the other lines as they are.

Show the operator the line and its section, or its week note. Then run `lazy-pundit check --league <slug>`, which reads `lore.md` and the latest draft's week note and says if it can't, or warns about personal data, and show anything it says about lore or the note. A note for a week not yet drafted is read, and warned about, by that week's `lazy-pundit draft`.

Lore reaches blurbs written after it: the next `prompt` or `revise --prompt`. It doesn't change the draft's blurbs that are already written; to work it into one, use the `revise` skill.
