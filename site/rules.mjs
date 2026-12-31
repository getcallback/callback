/**
 * The rules behind the parts of the page that answer. They are small copies of the app's own, and tests/agent/site.test.mjs holds
 * them to it: the same words for the same thing. Nothing here reads a file, asks a server or keeps what somebody writes.
 */

/** What somebody can wish for in each place: the money they think in, and what one of it is worth in thousands of dollars. The figures are for made-up posts, so near enough is enough. */
export const PLACES = {
  bengaluru: { name: 'Bengaluru', country: 'India', least: 10, most: 90, step: 2, start: 42, worth: 1.11, say: (n) => `₹${n} lakh` },
  london: { name: 'London', country: 'the United Kingdom', least: 30, most: 160, step: 5, start: 70, worth: 1.3, say: (n) => `£${n},000` },
  berlin: { name: 'Berlin', country: 'Germany', least: 30, most: 140, step: 5, start: 65, worth: 1.15, say: (n) => `€${n},000` },
  'new york': { name: 'New York', country: 'the United States', least: 60, most: 260, step: 10, start: 140, worth: 1, say: (n) => `$${n},000` },
};

/**
 * Why a post goes, or null when it stays. What is wrong with the post comes first, because then no wish matters.
 * @param {{ place: string, only?: string, pay?: string, not?: string }} post `only`: remote, for people who live there. `pay`: the most it pays, in thousands of dollars. `not`: why it is for nobody
 * @param {{ home: keyof typeof PLACES, remote: boolean, least: number }} wish
 */
export function whyNot({ place, only, pay, not }, { home, remote, least }) {
  const here = PLACES[home];
  if (not) return not;
  if (place === 'remote' && !remote) return 'It is remote, and you said no to that';
  if (only && only !== home) return `Remote, but only inside ${PLACES[only].country}`;
  if (place !== 'remote' && place !== home) return `In ${PLACES[place].name}, and you live in ${here.name}`;
  if (pay && Number(pay) < least * here.worth) return 'Below your lowest pay';
  return null;
}

/** The jobs by what matters most, the highest first. Where that says nothing of two of them, they stay in the order of the work. @param {HTMLElement[]} jobs @param {string} most */
export const inOrder = (jobs, most) => [...jobs].sort((a, b) => (b.dataset[most] ?? 0) - (a.dataset[most] ?? 0));

/** Names that a line of a CV can claim. The app knows thousands of them. */
const TOOLS = ['Airflow', 'Azure', 'BigQuery', 'C++', 'Cassandra', 'Databricks', 'Django', 'DynamoDB', 'Flink', 'Flask', 'GCP', 'GraphQL', 'Hadoop', 'Java', 'JavaScript', 'Kafka', 'Kotlin', 'Kubernetes', 'MongoDB', 'MySQL', 'Next.js', 'Node.js', 'RabbitMQ', 'React', 'Ruby', 'Rust', 'Scala', 'Snowflake', 'Spark', 'Swift', 'TensorFlow', 'Terraform', 'TypeScript', 'Vue'];
/** Somebody who led the work has not led people: a word such as "with" in between ends it. */
const WHOM = String.raw`\s+(?:(?!(?:with|for|by|to|of|in|on|at|from|across|between|that|which|while|when|where|as|so)\b)[\p{L}\d'’-]+\s+){0,4}?(teams?|engineers?|developers?|testers?|designers?|scientists?|analysts?|people|reports|staff|interns?|juniors?|squads?|department|organi[sz]ation)\b(?!['’])`;
const LED = new RegExp(String.raw`\b(?:led|managed|headed|supervised|directed)${WHOM}`, 'iu');
const LEADS = new RegExp(String.raw`\b(?:led|leads?|leading|managed|manages?|managing|headed|heads?|ran|runs?|running|supervised|directed)${WHOM}`, 'iu');
/** Every number in Tara's history, also those that stand there as words. */
const NUMBERS = '1 2 2.4 3 5 6 9 11 12 14 40 50 70 88 97 200 300 310 640 1800 2000 2021 2024 2025 4000 9000 25000 2400000';
const named = (names, flags = 'iu') => new RegExp(`(?<![\\p{L}\\p{N}])(?:${[names].flat().map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![\\p{L}\\p{N}+])`, flags);
const ANY_TOOL = named(TOOLS, 'giu'); // one for all of them, because this runs on every key they press

/**
 * The first claim in a line that Tara's history does not have.
 * @param {string} line @param {string[]} told what Tara told me, line by line @param {string[]} vouched claims that were said to be true
 * @returns {{ kind: 'number' | 'tool' | 'led', claim: string } | null}
 */
export function newClaim(line, told, vouched = []) {
  const fine = (claim) => vouched.includes(claim.toLowerCase());
  const known = NUMBERS.split(' ');
  const number = (line.match(/(?:\d[\d,.]*\d|\d)%?/g) ?? []).find((one) => !known.includes(one.replace(/[,%]/g, '')) && !fine(one));
  if (number) return { kind: 'number', claim: number };
  const tool = (line.match(ANY_TOOL) ?? []).find((name) => !fine(name) && !told.some((own) => named(name).test(own)));
  if (tool) return { kind: 'tool', claim: tool };
  const [led, whom] = line.match(LED) ?? [];
  return led && !fine(led) && !told.some((own) => LEADS.test(own) && new RegExp(`\\b${whom.replace(/s$/i, '')}`, 'i').test(own)) ? { kind: 'led', claim: led } : null;
}
