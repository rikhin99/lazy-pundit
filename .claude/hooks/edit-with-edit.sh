#!/bin/sh
# PreToolUse hook on Bash: source and test files change through the Edit tool,
# which fails loudly when its text doesn't match. Blocked: an in-place sed or
# perl edit naming src/ or test/ in its own command (split on &&, ||, ;, | and
# newlines outside quotes and backslashes, since a sed script that holds ; or |
# is quoted), so a vitest run of a test/ file beside a sed -i of scripts/
# passes (#189); an in-place edit whose files come from outside its command (an
# expansion, as in a for loop's "$f", a backtick, xargs or parallel) when its
# && segment names src/ or test/, as before #189; an in-place edit in a call
# that cds or pushds into src/ or test/, even back out (`cd ..`); and a python
# script that
# writes and names a quoted path starting at src/ or test/ (bare, ./ or the
# repo's absolute path); and a redirect or tee into a path starting at src/ or
# test/ (bare, ./ or the repo's absolute path, quoted or not), such as #92's
# `cat >> test/... <<'EOF'`. A redirect elsewhere, `2>&1` beside a test/ file
# or `> /tmp/x` after reading src/, runs.
# A python script that only reads, or writes elsewhere (docs, scripts, the
# scratchpad), runs, even when the text it writes quotes a src/ path, such as
# "$repo/src/cli.ts" in scripts/drive-wizard.exp.
cmd=$(jq -r '.tool_input.command // ""')
msg="Edit src/ and test/ files with the Edit tool: it fails loudly on a miss, unlike an in-place shell edit. Send each change as its own Edit call, all in one message; for one exact change repeated across files (a call site's arguments), \`npm run -s replace -- '<old>' '<new>' <file>...\`; to rewrite most of a file, Write it whole."
repo=$(printf '%s' "${CLAUDE_PROJECT_DIR:-$PWD}" | sed 's/[].[*^$\\]/\\&/g')
inplace='(sed|perl) +-[a-zA-Z0-9]*i'
# A path under src/ or test/: a word, a quoted path, a subfolder or a value
# (`f=test/a.ts`).
srcOrTest='(^|[ "'"'"'/=])(src|test)/'
# First a quoted `&`, `|` or `;`, a backslashed character of those or a quote,
# `$` or backtick, and a `$` or backtick in single quotes (a sed `s/$/x/`)
# each become `_`, so they don't split. Then each && segment (HEAD's split) is
# cut on ; and |. A cut that edits in place is refused when it names src/ or
# test/, and so is one whose files come from outside it (an expansion, a
# backtick, xargs or parallel) when its && segment does.
if printf '%s\n' "$cmd" | awk -v srcOrTest="$srcOrTest" -v inplace="$inplace" '
  {
    out = ""
    for (i = 1; i <= length($0); i++) {
      c = substr($0, i, 1)
      if (c == "\\" && !sq) {
        i++
        n = substr($0, i, 1)
        c = c (index("&|;$`\"\047", n) ? "_" : n)
      } else if (c == "\047" && !dq) sq = !sq
      else if (c == "\"" && !sq) dq = !dq
      else if ((sq || dq) && index("&|;", c)) c = "_"
      else if (sq && index("$`", c)) c = "_"
      out = out c
    }
    nh = split(out, heads, /&&|\|\|/)
    for (h = 1; h <= nh; h++) {
      np = split(heads[h], cuts, /;|\|/)
      for (p = 1; p <= np; p++) {
        if (cuts[p] !~ inplace) continue
        if (cuts[p] ~ srcOrTest) found = 1
        if (cuts[p] ~ /\$[A-Za-z_{(0-9@*#?!]|`|(^|[ (])(xargs|parallel)( |$)/ &&
          heads[h] ~ srcOrTest) found = 1
      }
    }
  }
  END { exit !found }'; then
  echo "$msg" >&2
  exit 2
fi
# A cd or pushd into src/ or test/ makes any in-place edit after it one there.
if printf '%s' "$cmd" | grep -Eq "$inplace" &&
  printf '%s' "$cmd" | grep -Eq "(^|[^a-z])(cd|pushd) +[\"']?(\./|$repo/)?(src|test)([/ \"';&|)]|\$)"; then
  echo "$msg" >&2
  exit 2
fi
if printf '%s' "$cmd" |
  grep -Eq "(>>?|tee( +-a)?) *[\"']?(\./|$repo/)?(src|test)/"; then
  echo "$msg" >&2
  exit 2
fi
if printf '%s' "$cmd" | grep -Eq 'python3? +(-c|-) ' &&
  printf '%s' "$cmd" | grep -Eq '\.write\(|write_text\(|write_bytes\(' &&
  printf '%s' "$cmd" | grep -Eq "[\"'](\./|$repo/)?(src|test)/[^\"']*[\"']"; then
  echo "$msg" >&2
  exit 2
fi
exit 0
