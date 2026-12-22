#!/bin/sh
# PreToolUse hook on Bash: an issue, PR, comment, label, release or repo
# description sent with `gh`, and any `gh api` call, never holds a real name
# from fixtures/denylist.txt, since an edited-out name stays in the text's edit
# history on the public repo (docs/agents/issue-tracker.md, "Personal data
# stays off GitHub"). Commits are checked by .husky's hooks.
input=$(cat)
cmd=$(printf '%s' "$input" | jq -r '.tool_input.command // ""')

# Quotes and backslashes are dropped first, since `g""h iss'ue'` still runs
# `gh issue` (#155). Every `gh api` call is read, even one that only reads,
# since a search query or a title is text as a body is, and gh's flags (`-R
# o/r`) may come before the command (#156), or between its two words (`gh pr
# -R o/r review`, #157).
flags='([[:space:]]+-[^[:space:]]*([[:space:]]+[^-[:space:]][^[:space:]]*)?)*'
printf '%s' "$cmd" | tr -d "\"'\\\\" | grep -Eq "gh$flags[[:space:]]+((issue|pr)$flags[[:space:]]+(create|comment|edit|close|review|merge)|(label|release)$flags[[:space:]]+(create|edit)|repo$flags[[:space:]]+edit|api)\b" || exit 0

refuse() {
  printf 'denylist-gh.sh %s\n' "$1" >&2
  exit 2
}

# Each body file the command names (--body-file, gh release's --notes-file,
# -F, gh api's --input or -F <key>=@<f>), read as the shell reads the
# command, from the Bash call's folder (#147). Where it can't tell which text
# gh reads, it refuses (#153).
failed="couldn't read the command's body files, so its text wasn't checked for real names: check that node runs scripts/gh-body-files.ts."
if ! resolved=$(printf '%s' "$input" | node "$CLAUDE_PROJECT_DIR/scripts/gh-body-files.ts"); then
  refuse "${resolved:-$failed}"
fi

# The command's own text (an inline --body), then each body file's.
if ! {
  printf '%s\n' "$cmd"
  printf '%s\n' "$resolved" | while IFS= read -r p; do [ -n "$p" ] && cat "$p"; done
} | node "$CLAUDE_PROJECT_DIR/scripts/denylist-check.ts"; then
  exit 2
fi
exit 0
