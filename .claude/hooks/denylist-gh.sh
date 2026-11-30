#!/bin/sh
# PreToolUse hook on Bash: an issue, PR or comment sent with `gh` never holds
# a real name from fixtures/denylist.txt, since an edited-out name stays in the
# text's edit history on the public repo (docs/agents/issue-tracker.md,
# "Personal data stays off GitHub"). Commits are checked by .husky's hooks.
input=$(cat)
cmd=$(printf '%s' "$input" | jq -r '.tool_input.command // ""')

printf '%s' "$cmd" | grep -Eq 'gh +(issue|pr) +(create|comment|edit|close|review)\b|gh +api\b.*(body|mutation|--input|=@)' || exit 0

refuse() {
  printf 'denylist-gh.sh %s\n' "$1" >&2
  exit 2
}
unchecked="so its text wasn't checked for real names:"

# Each body file the command names: --body-file <f>, -F <f>, gh api's
# --input <f> or -F <key>=@<f>, as written. gh api's -F <key>=<value> is a
# field. Where the hook can't tell which text gh reads, it refuses (#153).
flags='--body-file|--input|-F'
tokens=$(printf '%s' "$cmd" | grep -Eo "($flags)[ =]+[^ ;&|]+")

# gh reads a body file from the Bash call's folder, after the shell expands
# `~`, so the hook reads it from there too. One it can't read refuses the
# command, since its text would go out unchecked (#147).
cwd=$(printf '%s' "$input" | jq -r '.cwd // ""')
resolved=""
while IFS= read -r raw; do
  [ -n "$raw" ] || continue
  f=$(printf '%s' "$raw" | sed -E "s/^($flags)[ =]+//; s/[\"']//g")
  # A field's key can nest (labels[], x.y), so it's anything before `=` that
  # holds no `/` or `@`.
  printf '%s' "$f" | grep -Eq '^[^=/@]+=([^@]|$)' && continue
  f=$(printf '%s' "$f" | sed -E 's/^[^=\/@]+=@//; s/^@//')
  case "$f" in
  - | /dev/stdin | /dev/fd/0 | /proc/self/fd/0)
    # Stdin: a heredoc's text is part of the command's text, but a pipe's or
    # a redirect's isn't. Each line naming it has no pipe or redirect before
    # it, and gives gh a heredoc (not a `<<<` here-string) before any `;`,
    # `&`, `|`, `#` or redirect, with no `<` after.
    if ! printf '%s\n' "$cmd" | awk -v t="$raw" '
      { i = index($0, t) }
      !i { next }
      {
        b = substr($0, 1, i - 1); a = substr($0, i + length(t))
        if (b ~ /[|<>]/ || a !~ /^[^;&|#<>]*<<[^<]/ || a ~ /(^|[^<])<([^<(]|$)/) bad = 1
      }
      END { exit bad }'; then
      refuse "couldn't read the body $raw takes from stdin, since only a heredoc's text is part of the command, $unchecked write the body to a file and name it by its absolute path, or send it as a heredoc."
    fi
    continue
    ;;
  "~"*)
    # The shell expands only an unquoted `~/` starting the word.
    printf '%s' "$raw" | grep -Eq "^($flags) +~/" ||
      refuse "couldn't tell which file $raw names, since the shell leaves a quoted ~, or one after = or @, as it is and gh then reads a folder named ~, $unchecked name the file by its absolute path."
    path="$HOME/${f#\~/}"
    ;;
  /*) path="$f" ;;
  *)
    # A relative path after a `cd` or `pushd`, anywhere before the last place
    # the command names it, is read from a folder the hook doesn't know.
    if printf '%s\n' "${cmd%"$raw"*}" | grep -Eq '(^|[;&|(`[:space:]])(cd|pushd|popd)([[:space:]]|$)'; then
      refuse "couldn't tell which file $raw names, since the command runs cd or pushd before gh, $unchecked name the file by its absolute path."
    fi
    path="${cwd:-.}/$f"
    ;;
  esac
  if ! [ -f "$path" ] || ! [ -r "$path" ]; then
    where="$f"
    [ "$path" = "$f" ] || where="$f at $path"
    refuse "couldn't read the body file $where, $unchecked write the file there first, or name it by its absolute path."
  fi
  resolved="$resolved
$path"
done <<EOF
$tokens
EOF

# The command's own text (an inline --body), then each body file's.
if ! {
  printf '%s\n' "$cmd"
  printf '%s\n' "$resolved" | while IFS= read -r p; do [ -n "$p" ] && cat "$p"; done
} | node "$CLAUDE_PROJECT_DIR/scripts/denylist-check.ts"; then
  exit 2
fi
exit 0
