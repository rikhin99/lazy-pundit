#!/bin/sh
# PostToolUse hook on Edit and Write: in #177 an Edit anchored on a function's
# first line slid a new doc-commented helper between that function and its doc
# comment, and test/doc-comments.test.ts caught it only in the pre-commit
# suite, a second commit round (#180). This runs the test's own check
# (scripts/stacked-doc-comments.ts) on a .ts file under src/, test/ or
# scripts/ as it now stands, and names each stacked pair's line. It doesn't
# block: the edit has already happened, and exit 2 only shows the message so
# the next call fixes it.
input=$(cat)
file=$(printf '%s' "$input" | jq -r '.tool_input.file_path // ""')
dir=${CLAUDE_PROJECT_DIR:-.}

case "$file" in
"$dir"/src/*.ts | "$dir"/test/*.ts | "$dir"/scripts/*.ts) ;;
*) exit 0 ;;
esac

script="$(dirname "$0")/../../scripts/stacked-doc-comments.ts"
cd "$dir" || exit 0
if ! found=$(node "$script" "${file#"$dir"/}"); then
  printf '%s\n' "$found" >&2
  exit 2
fi
exit 0
