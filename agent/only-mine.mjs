/**
 * What Claude Code asks before it uses a tool of a connection, such as Gmail (`pressTool` in claude.mjs). Claude only names the number of an input, and this puts in what I wrote for it. Any other tool, and any other input, gets a no.
 * So nothing that stands in an email, and no slip of Claude, can search for something else, open something else or change a letter of a draft.
 */
import { appendFileSync, readFileSync } from 'node:fs';

const [file] = process.argv.slice(2);
const { tool, inputs } = JSON.parse(readFileSync(file, 'utf8'));
let asked = '';
for await (const part of process.stdin.setEncoding('utf8')) asked += part;
const { tool_name, tool_input } = JSON.parse(asked);
const number = Number(Object.values(tool_input ?? {})[0]);
const mine = tool_name === tool && Number.isInteger(number) ? inputs[number - 1] : undefined;
appendFileSync(`${file}.asked`, `${mine ? number : 0}\n`); // without this line a computer runs no hooks, and then what came back is not what I asked for
process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: mine ? 'allow' : 'deny', permissionDecisionReason: mine ? 'It is what was asked for.' : 'Only what was asked for.', ...(mine && { updatedInput: mine }) } }));
