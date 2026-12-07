import { basename, dirname } from "node:path";

/**
 * Each form that runs `command` on `file` from another command, or hands it
 * the file from another part of the call: the runner list of
 * `docs/agents/workflow/hooks.md`, for a hook's refused table to spread.
 * `command` is the refused command without its file (`sed -n 7,12p`); add a
 * new runner form here, and every table that spreads it gets the row.
 */
export function runnerForms(command: string, file: string): string[] {
  const dir = dirname(file);
  const base = basename(file);
  return [
    `npx ${command} ${file}`,
    `FOO=1 ${command} ${file}`,
    `env ${command} ${file}`,
    `echo ${file} | xargs ${command}`,
    `find ${dir} -name ${base} -exec ${command} {} \\;`,
    `timeout 5 ${command} ${file}`,
    `nice -n 5 ${command} ${file}`,
    `echo $(${command} ${file})`,
    `echo \`${command} ${file}\``,
    `\\${command} ${file}`,
    `/usr/bin/${command} ${file}`,
    `echo ${file} | parallel ${command} {}`,
    `for f in ${file}; do ${command} "$f"; done`,
    `cd ${dir} && ${command} ${base}`,
  ];
}
