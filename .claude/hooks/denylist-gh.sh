#!/bin/sh
# PreToolUse hook on Bash: an issue, PR or comment sent with `gh` never holds
# a real name from fixtures/denylist.txt, since an edited-out name stays in the
# text's edit history on the public repo (docs/agents/issue-tracker.md,
# "Personal data stays off GitHub"). Commits are checked by .husky's hooks.
input=$(cat)
cmd=$(printf '%s' "$input" | jq -r '.tool_input.command // ""')

printf '%s' "$cmd" | grep -Eq 'gh +(issue|pr) +(create|comment|edit|close|review)\b|gh +api\b.*(body|mutation)' || exit 0

# Each body file the command names: --body-file <f>, -F <f>, or gh api's
# -F <key>=@<f>, as written. gh api's -F <key>=<value> is a field, and `-`
# is stdin: a heredoc's text is part of the command's text, but a body piped
# or redirected from a file isn't read here.
# A field's key can nest (labels[], x.y), so it's anything before `=` that
# holds no `/` or `@`.
named=$(printf '%s' "$cmd" |
  grep -Eo '(--body-file|-F)[ =]+[^ ;&|]+' |
  sed -E "s/^(--body-file|-F)[ =]+//; s/[\"']//g; /^[^=\/@]+=([^@]|$)/d; /^-$/d; s/^[^=\/@]+=@//; s/^@//")

# gh reads a body file from the Bash call's folder, after the shell expands
# `~`, so the hook reads it from there too. One it can't read refuses the
# command, since its text would go out unchecked (#147).
cwd=$(printf '%s' "$input" | jq -r '.cwd // ""')
resolved=""
for f in $named; do
  case "$f" in
  "~/"*) path="$HOME/${f#\~/}" ;;
  /*) path="$f" ;;
  *) path="${cwd:-.}/$f" ;;
  esac
  if ! [ -f "$path" ] || ! [ -r "$path" ]; then
    where="$f"
    [ "$path" = "$f" ] || where="$f at $path"
    echo "denylist-gh.sh couldn't read the body file $where, so its text wasn't checked for real names: write the file there first, or name it by its absolute path." >&2
    exit 2
  fi
  resolved="$resolved
$path"
done

# The command's own text (an inline --body), then each body file's.
if ! {
  printf '%s\n' "$cmd"
  printf '%s\n' "$resolved" | while IFS= read -r p; do [ -n "$p" ] && cat "$p"; done
} | node "$CLAUDE_PROJECT_DIR/scripts/denylist-check.ts"; then
  exit 2
fi
exit 0
