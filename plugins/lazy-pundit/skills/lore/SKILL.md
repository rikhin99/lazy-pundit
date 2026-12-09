---
name: lore
description: File, correct or remove a fact about a fantasy league's people in its lazy-pundit lore (lore.md, or a week note). Use when the operator tells you something about a manager, a team, a rivalry or a running joke that the blurbs should know, or asks to fix or take out something the lore says, or says a topic must never come up in the rankings.
argument-hint: "[league] [fact, or what to correct or remove]"
---

# Lore

Lore is what the pundits know about a league that the platform data doesn't: managers, teams, rivalries, running jokes, nicknames. It lives in `lore.md` at the league workspace's root (`~/lazy-pundit/<slug>/lore.md` unless the operator put it elsewhere). It's context for the prose, never evidence, and a blurb that uses an entry cites its section.

The operator asks for one of four things: to file a new fact (steps 1 to 3), to correct or remove one already there (steps 4 to 7), or to rule a topic off-limits so the rankings never bring it up (step 8).

## 1. Lasting, or this week only?

Ask the operator whether the fact should stay (a nickname, a rivalry, a league history) or is for this week's ranking only (a trash-talk line from this week's chat). Skip the question when the fact says which itself: one about this week's games, this week's chat or this week's ranking ("loses the top spot this week") is this week only. Say which you chose when you show the line.

**This week only:** file it in the week's note, not `lore.md`. The week is the last scored week `lazy-pundit status --league <slug>` shows. The note is `week-NN.notes.md` (`week-08.notes.md` for week 8) in the pundit's season folder, `pundits/<pundit>/<season>/`, beside that week's `week-NN.md` draft. If it isn't there, create it with `format: 1` between two `---` lines. Below them it's free text: add `- <the fact>` at the end, in the operator's words, outside any `<!-- … -->` comment, and with no `{…}` tag (a draft refuses the note while any line holds one). A blurb that uses it cites `{lore=week}`. It reaches only that week's `prompt`, hand-ins and revisions, never another week's. Then go to step 3's check.

## 2. Find the section

Read `lore.md`. Below its front matter (`lore: 1` between two `---` lines), each `## ` heading starts a section:

- `## League`: the league's type and history.
- `## {manager=<handle>}`: one manager, by their platform handle. A `nicknames:` line there gives the names they go by.
- `## {team=<platform>:<id>}`: one team.
- Any other heading the pundit made up, such as `## Relationships` or `## Running jokes`.
- `## Off limits` (in any case, or `Off-limits`) is no section: its lines are off-limits topics (step 8), never a fact's home.

File the fact under the section it's about: a manager's own section for a fact about one manager, `Relationships` for two of them, `Running jokes` for a joke. If the right section isn't there, ask before adding a heading. Never add a second section with a name already used, since `lore.md` is refused with two.

## 3. Write it

Add one line to the end of the section, `- <the fact>`, in the operator's words as far as possible. Keep it out of the comments (`<!-- … -->`), which aren't read. Don't mark it `{local}`: a draft refuses `lore.md` while any line holds that marker. Leave the other lines as they are.

Show the operator the line and its section, or its week note. Then run `lazy-pundit check --league <slug>`, which reads `lore.md` and the latest draft's week note and says if it can't, or warns about personal data, and show anything it says about lore or the note. A note for a week not yet drafted is read, and warned about, by that week's `lazy-pundit draft`.

Lore reaches blurbs written after it: the next `prompt` or `revise --prompt`. It doesn't change the draft's blurbs that are already written; to work it into one, use the `revise` skill.

## 4. Find the entries to correct or remove

Search two places, sections as in step 2:

- `lore.md`: every section, outside comments, and `## Off limits` too: removing a topic's line lifts that topic.
- The latest draft's week note: the draft week `lazy-pundit status --league <slug>` shows (`draft week M`): that week's `week-NN.notes.md` in the pundit's season folder. Leave other weeks' notes alone: no command sends them again.

Match what the operator means, not only their words. "Everything about their relationship" can be lines in `Relationships`, in each manager's section and in `Running jokes`, and a nickname that comes from it. List every matching line with where it is (its section's heading, or "week note"), exactly as it reads. When a correction could mean more than one line, ask which. When nothing matches, say so and change nothing.

## 5. Correct

Show each line as it is and as it will be. Only on the operator's go-ahead, replace that line and nothing else: it stays in its section, keeps its `- `, and every other line stays as it is. The new line follows the rules in steps 1 and 3. To correct a nickname, change that name in the `nicknames:` line and keep the others. Then go to step 7.

## 6. Remove

Show every line that goes, each with its section or "week note". Only on the operator's go-ahead, delete those lines and nothing else.

When a removal leaves a `lore.md` section with no entries, ask whether to remove its heading too. Keep a manager's or team's heading that still has a `nicknames:` line unless the operator says to remove it, since nicknames are entries too (the validator uses them to tell which team a sentence is about). A week note left with no lines stays, its front matter only; it then counts as no note, so `check` flags every `{lore=week}` citation in that week's draft.

## 7. Check, then offer revisions

Run `lazy-pundit check --league <slug>` and show what it says about lore or the week note. A blurb citing a section that's no longer there is now a problem.

Then read the latest draft, `pundits/<pundit>/<season>/week-NN.md`. Each blurb starts `## <team name> {team=…}`, and the intro `## Intro {intro}`. A blurb cites a section with `{lore=<section>}`: `manager:<handle>`, `team:<platform>:<id>`, `league`, or a made-up heading in lower case with dashes (`## Running jokes` is `running-jokes`), and the week note is `week`. Name each blurb, and the intro, that cites a section you changed, with the words its tag sits on (an off-limits topic is never cited, so a change there has none). As step 3 says, lore reaches only blurbs written after it, so these still say what you just corrected or removed: offer to revise each through the `revise` skill, with an instruction such as "drop the line about <the fact>" or "use <the corrected fact>", and revise only the ones the operator says yes to. When none cites it, say so.

If the operator wants the topic never to come back, offer to rule it off-limits (step 8). Recent lore shows the next drafts what the league's last three published weeks cited, so a removed joke can come back from there: when a section's heading is gone, its citations leave recent lore at once, but while the heading stays, its citations stay for up to three published weeks, removed lines' words included. A week note's citations are never recent lore.

## 8. Rule a topic off-limits

When the operator says a topic must never come up in the league's rankings (two managers who broke up, say), it's an off-limits topic, not lore. Every draft, `prompt` and revision is told never to bring it up, even as a joke or a callback, and a revision asking for it is declined. Nothing checks a blurb against it, so the operator still reads the draft.

Topics go only in `lore.md`, under its `## Off limits` heading (any case, or `Off-limits`), never in a week note, which has no headings. If `lore.md` has no such heading, ask before adding `## Off limits` at the end of the file. Add one line at the end of that section, `- <the topic>`, in the operator's words, as step 3 says for a fact: outside comments, with no `{…}` tag. Show the operator the line, then run `lazy-pundit check --league <slug>` and show anything it says about lore, such as the personal-data warning.

Then suggest removing the lore entries about the topic, since a topic's lore is still sent as context: find them as step 4 does, and remove them as step 6 does, only on the operator's go-ahead, then step 7. Point out lines that only hint at the topic too, such as a line beside it that a reader could join to it ("they all live in the same city" next to the couple): name each one and why, and offer to reword or remove it. When nothing names or hints at the topic, say so. An off-limits topic reaches prose written after it, like lore: the draft's blurbs that already bring it up stay until revised.
