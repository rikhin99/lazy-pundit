#!/bin/sh
# PreToolUse hook on Read and Bash: three docs are read the way
# docs/agents/ticket-workflow.md asks. The workflow itself a step at a time, as
# its opening paragraph says (read whole six times in #162 to #177, ~5k each);
# and, as its step 1 says, GLOSSARY.md by heading,
# never a line range (#171: +3.3k); module-map.md by a clipped grep, a row at a
# time (#168: part of a 6.5k jump). Subagents read them on purpose (the sweep,
# the reviews), so this holds only in the main session. A line range of the
# workflow stays inside one step, the opening paragraph counting as one (#165
# read steps 1 to 3 in one `sed -n 1,66p`, about 5k).
input=$(cat)
[ -n "$(printf '%s' "$input" | jq -r '.agent_id // ""')" ] && exit 0

# Whether lines $1 to $2 of the workflow $3 hold a `## ` heading after the
# first: a range that starts on a step's heading reads that step only. $2 may
# be sed's `$` (the last line) or `+N` (N lines after $1).
crosses() {
  grep -n '^## ' "$3" 2>/dev/null | awk -F: -v a="$1" -v b="$2" '
    BEGIN { if (b == "$") b = 1e18; else if (b ~ /^\+/) b = a + substr(b, 2) }
    $1 > a + 0 && $1 <= b + 0 { hit = 1 }
    END { exit !hit }'
}

wmsg="Read docs/agents/ticket-workflow.md a step at a time, not whole: list the steps with \`grep -n '^## ' docs/agents/ticket-workflow.md\`, then read one with \`sed -n '/^## 2\./,/^## 3\./p' docs/agents/ticket-workflow.md\` (step 2 here)."
gmsg="Read GLOSSARY.md by heading, never whole or by line range: list the headings with \`grep -n '^\*\*' GLOSSARY.md\`, then read each entry the ticket names with \`grep -n -A2 '^\*\*<Term>\*\*' GLOSSARY.md\`. To edit an entry, Read its line with \`offset\` at its line number and \`limit\` 1."
mmsg="Find a module-map row by name: \`grep -n -i -E '<names>' docs/agents/module-map.md | cut -c1-200\`, then Read one row with \`offset\` at its line number and \`limit\` 1 to edit it."

case $(printf '%s' "$input" | jq -r '.tool_name') in
Read)
  path=$(printf '%s' "$input" | jq -r '.tool_input.file_path // ""')
  offset=$(printf '%s' "$input" | jq -r '.tool_input.offset // ""')
  limit=$(printf '%s' "$input" | jq -r '.tool_input.limit // ""')
  # By name, so a `..` in the path doesn't hide the file.
  case $path in
  */ticket-workflow.md)
    # A limit as long as the file reads it whole too.
    start=${offset:-1}
    if [ -z "$limit" ] || { [ "$start" -le 1 ] &&
      [ "$limit" -ge "$(wc -l <"$path" | tr -d ' ')" ]; } ||
      crosses "$start" "$((start + limit - 1))" "$path"; then
      echo "$wmsg" >&2
      exit 2
    fi
    ;;
  */GLOSSARY.md)
    if [ "$limit" != 1 ]; then
      echo "$gmsg" >&2
      exit 2
    fi
    ;;
  */module-map.md)
    # Whole, the map is read only when a grep matches nothing (step 1).
    if { [ -n "$limit" ] && [ "$limit" -gt 1 ]; } ||
      { [ -z "$limit" ] && [ -n "$offset" ]; }; then
      echo "$mmsg" >&2
      exit 2
    fi
    ;;
  esac
  ;;
Bash)
  cmd=$(printf '%s' "$input" | jq -r '.tool_input.command // ""')
  # Each simple command on its own line, with what runs it set aside. Inside
  # quotes, `&`, `|`, `;`, `<` and `>` are text (an awk `NR>=1 && NR<=9`).
  segments=$(printf '%s\n' "$cmd" | awk '{
      out = ""
      for (i = 1; i <= length($0); i++) {
        c = substr($0, i, 1)
        if (c == "\047" && !dq) sq = !sq
        else if (c == "\"" && !sq) dq = !dq
        else if ((sq || dq) && index("&|;<>", c)) c = "_"
        out = out c
      }
      print out
    }' | awk '{gsub(/&&|\|\||;|\||\$\(|`/, "\n"); print}' |
    sed -E 's/^[ ({!]*//' |
    sed -E 's/^(([A-Za-z_][A-Za-z0-9_]*=[^ ]* +)|(then|do|else|command|sudo|env|xargs|exec|time|nice|timeout) +|-n +-?[0-9]+ +|[0-9.]+[smhd]? +)*//')
  verdict=$(printf '%s\n' "$segments" | while IFS= read -r s; do
    # A file named only as a write target (`> f`) isn't read.
    read=$(printf '%s' "$s" | sed -E 's/>>? *[^ ]+//g')
    if printf '%s' "$read" | grep -Eq 'ticket-workflow\.md|ticket-[^ ]*\*|docs/agents/\*'; then
      doc=w
    elif printf '%s' "$read" | grep -Eq 'GLOSSARY\.md'; then
      doc=g
    else
      continue
    fi
    # A leading `< file` is the input of the command after it. `\cat` and
    # `/bin/cat` run cat too.
    word=$(printf '%s' "$read" | sed -E 's/^< *[^ ]+ *//' | awk '{print $1}' |
      sed -E 's/^\\//; s#^/([^ /]*/)*##')
    case $word in
    # A pattern opens with `(` here: inside `$(…)`, a bare `)` ends it.
    (cat | bat | less | more | nl | tac | head | tail | view | cut | paste | tr)
      echo $doc
      ;;
    (awk)
      # A regex address reads a section. A line range (NR) reads part of the
      # workflow, but is the glossary read step 1 rules out. Neither is whole.
      if { [ $doc = g ] && printf '%s' "$read" | grep -q 'NR'; } ||
        ! printf '%s' "$read" | grep -Eq "awk +['\"]?(/|NR)"; then
        echo $doc
      fi
      ;;
    (sed)
      # `sed -i` edits in place (macOS's takes an empty suffix, `-i ''`). No
      # address (or `1,$`) reads either file whole; a line address reads a
      # range, refused for the glossary, and for the workflow when it crosses
      # a step's heading. Each `A,B` in the script (`-e`s, `;`s) on its own.
      if [ $doc = g ]; then
        whole="[0-9\$]|p['\"]? |['\"]{2}"
      else
        whole="(1,\\\$)?p['\"]? |['\"]{2}"
      fi
      if printf '%s' "$read" | grep -Eq 'sed( +-[A-Za-z]+)* +-[A-Za-z]*i'; then
        continue
      elif printf '%s' "$read" | grep -Eq "sed( +-[A-Za-z]+)* +['\"]?($whole)"; then
        echo $doc
      elif [ $doc = w ] &&
        ! printf '%s' "$read" | grep -Eq ' (-[A-Za-z]*n[A-Za-z]*|--quiet|--silent)( |$)'; then
        # Without -n, sed prints every line, whatever range its script names.
        echo w
      elif [ $doc = w ]; then
        # sed takes a space beside the comma (`7, 12p`).
        for range in $(printf '%s' "$read" |
          grep -oE '[0-9]+ *, *([0-9]+|\$|\+[0-9]+)' | tr -d ' '); do
          if crosses "${range%%,*}" "${range#*,}" "${CLAUDE_PROJECT_DIR:-.}/docs/agents/ticket-workflow.md"; then
            echo w
            break
          fi
        done
      fi
      ;;
    (grep | rg)
      # A pattern every line matches, or `-v`, prints the file (nearly) whole.
      if printf '%s' "$read" | grep -Eq "^(grep|rg)( +-[A-Za-z0-9]+)* +(''|\"\"|'?\\.'?|'?\\^'?|'?\\$'?|'?\\.\\*'?)( |$)" ||
        printf '%s' "$read" | grep -Eq '^(grep|rg)( +-[A-Za-z0-9]+)* +-[A-Za-z0-9]*v'; then
        echo $doc
      fi
      ;;
    esac
  done)
  case $verdict in
  *w*)
    echo "$wmsg" >&2
    exit 2
    ;;
  *g*)
    echo "$gmsg" >&2
    exit 2
    ;;
  esac
  ;;
esac
exit 0
