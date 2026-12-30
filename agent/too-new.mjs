/** Years with a tool that nobody can have, because the tool is younger than that. A post that asks for them shows no gap of theirs. */
import { localToday } from '../engine/lib/local-today.mjs';
import { inDigits } from '../web/src/lib/money.mjs';

/**
 * A tool, how a post writes it, and the month it came out. Only months that its own makers give: tests/agent/too-new.test.mjs has the page of each.
 * shortcut: a short list kept by hand, so years of any other new tool still count as a gap. Add one, with its page, when posts begin to ask for it.
 */
const CAME_OUT = [
  ['GitHub Copilot', 'github copilot', '2021-06'], ['LangChain', 'lang ?chain', '2022-10'], ['LlamaIndex', 'llama[ -]?index', '2022-11'], ['ChatGPT', 'chat ?gpt', '2022-11'], ['vLLM', 'vllm', '2023-06'], ['LangGraph', 'lang ?graph', '2024-01'],
  // "MCP" alone is also a certificate and a kind of chip.
  ['the Model Context Protocol', String.raw`(?:the )?model context protocol(?: \(mcp\))?|mcp (?:servers?|clients?|tools?)`, '2024-11'], ['Claude Code', 'claude code', '2025-02'],
];
const YEARS = String.raw`(?<![\d.])(?<n>\d{1,2})\s*(?:\+|plus)?(?:\s*(?:-|–|to)\s*\d{1,2}\s*\+?)?\s*(?:years?|yrs?)\b['’]?`;
/** Words between the years and the tool that name nothing else: in "5 years of Python and LangChain" the years are of Python first. */
const FILL = String.raw`(?:\s+(?:of|in|on|with|using|for|the|proven|professional|hands-on|solid|strong|deep|real|relevant|practical|direct|commercial|production|work|working|building|developing|experience|expertise|exp)\b)*`;
/** With "or similar" behind it, older tools count too. */
const ALONE = String.raw`(?![\w-]|\s*\/|(?:[^.;\n]|\.\w)*\b(?:or|similar|equivalent|etc|alike)\b)`;
const TOOLS = CAME_OUT.map(([tool, named, out]) => ({
  tool, out, named: new RegExp(String.raw`\b(?:${named})\b`, 'i'),
  asked: [new RegExp(String.raw`${YEARS}${FILL}\s+(?:${named})${ALONE}`, 'gi'), new RegExp(String.raw`(?<!(?:[/&,]|\band)\s*)\b(?:${named})(?:\s+(?:experience|expertise))?\s*(?:[(:–—-]|\bfor\b)\s*(?:at least |min(?:imum|\.)?(?: of)? )?${YEARS}(?=\s*(?:experience|required)?\s*(?:[).,;\n]|$))${ALONE}`, 'gi')],
}));
const months = (month) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7));

/** @returns {{ tool: string, named: RegExp, years: number, since: string, words: string }[]} each tool once, with the fewest years they ask for. `since`: "October 2022" */
export function nobodyHas(text, today = localToday()) {
  const said = inDigits(text);
  return TOOLS.flatMap(({ tool, out, named, asked }) => {
    const [most] = asked.flatMap((re) => [...said.matchAll(re)]).map(({ 0: words, groups }) => ({ words, years: Number(groups.n) })).filter(({ years }) => years * 12 > months(today) - months(out)).sort((a, b) => a.years - b.years);
    return most ? [{ tool, named, ...most, since: new Date(`${out}-15T12:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }) }] : [];
  });
}

/** What may stand beside such years in a gap: "5+ years of LangChain, and you have 2". Anything more is a gap of its own. */
const ONLY_THAT = /^\W*(?:(?:at least|minimum(?: of)?|no|not)\W+)?#\W*(?:(?:and|but|while|where)\W+)?(?:(?:you|your|they|asked|shown|required)\b.*)?$/is;
/** Lines of what is missing, without those that nobody could have. */
export const possible = (lines) => lines.filter((line) => { const said = inDigits(line); return !nobodyHas(said).some(({ words }) => ONLY_THAT.test(said.replace(words, '#'))); });

/** For whoever reads such a post and marks it, or nothing. */
export const noteOn = (post) => nobodyHas(post).map(({ tool, years, since }) => `\nNobody can have ${years} years of ${tool}: it came out in ${since}. Read the post as asking for work with it and naming no years. No field mentions those years, and no mark is lower for them.`).join('');
