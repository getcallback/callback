/**
 * What somebody has worked with, tapped from a list. A CV made from a few spoken lines has no skills on it, and whoever is new to this does not think of saying them. Employers search for these words, and a
 * study of a job counts the ones that are missing.
 */
import { extractSkills } from '../engine/skill-extract.mjs';

const TOOLS = {
  ai: ['Python', 'PyTorch', 'scikit-learn', 'Pandas', 'Hugging Face', 'LangChain', 'LLM APIs', 'Vector databases', 'SQL', 'Docker'],
  research: ['Python', 'PyTorch', 'TensorFlow', 'JAX', 'NumPy', 'Hugging Face', 'C++', 'LaTeX'],
  forward: ['Python', 'TypeScript', 'SQL', 'REST APIs', 'LLM APIs', 'AWS', 'Docker'],
  backend: ['Java', 'Python', 'Node.js', 'Go', 'C#', 'SQL', 'PostgreSQL', 'MongoDB', 'REST APIs', 'Docker', 'AWS'],
  frontend: ['JavaScript', 'TypeScript', 'HTML', 'CSS', 'React', 'Next.js', 'Angular', 'Vue', 'Tailwind CSS', 'REST APIs', 'Figma'],
  fullstack: ['JavaScript', 'TypeScript', 'React', 'Node.js', 'Express', 'Python', 'Java', 'SQL', 'MongoDB', 'REST APIs', 'Docker'],
  mobile: ['Kotlin', 'Java', 'Swift', 'SwiftUI', 'Jetpack Compose', 'Flutter', 'React Native', 'Firebase', 'REST APIs'],
  platform: ['Linux', 'Docker', 'Kubernetes', 'Terraform', 'AWS', 'Google Cloud', 'Azure', 'CI/CD', 'Prometheus', 'Python', 'Bash'],
  data: ['Python', 'SQL', 'Pandas', 'Spark', 'Airflow', 'dbt', 'Snowflake', 'BigQuery', 'Power BI', 'Tableau', 'Excel'],
  security: ['Linux', 'Python', 'Burp Suite', 'OWASP Top 10', 'Wireshark', 'Nmap', 'SIEM', 'AWS', 'Bash'],
  testing: ['Selenium', 'Playwright', 'Cypress', 'Postman', 'JUnit', 'Java', 'Python', 'JavaScript', 'SQL', 'Jira'],
  embedded: ['C', 'C++', 'Python', 'RTOS', 'Embedded Linux', 'ARM', 'CAN', 'I2C and SPI'],
};
const EVERYBODY = ['Git', 'AI coding tools'];
/** More than this is a list to read, and not one to tap. */
const MOST = 16;

const inText = (word, text) => new RegExp(`(?<![\\p{L}\\d])${RegExp.escape?.(word) ?? word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\d+#])`, 'iu').test(text);

/** The words to tap for these kinds of work, first those that their CV names already. @param {string[]} tracks @param {string} markdown @returns {{ all: string[], theirs: string[] }} */
export function toolsFor(tracks, markdown) {
  const named = extractSkills(markdown);
  const known = (tool) => named.has(tool) || inText(tool, markdown) || (tool === 'Node.js' && /\bnode\b/i.test(markdown));
  const all = [...new Set(tracks.flatMap((track) => TOOLS[track] ?? []))];
  if (!all.length) return { all, theirs: [] };
  const theirs = all.filter(known);
  return { all: [...theirs, ...[...all.filter((tool) => !known(tool)).slice(0, Math.max(0, MOST - theirs.length - EVERYBODY.length)), ...EVERYBODY]], theirs };
}

/** "git, postman and a bit of docker": a tool alone gets its usual name, and a limit they put on one stays with it. */
const typed = (said) => said.split(/[,;\n]|\band\b/i).map((one) => one.trim().replace(/\.$/, '')).filter(Boolean).map((one) => {
  const [only, ...more] = extractSkills(one);
  return only && !more.length && one.split(/\s+/).length <= only.split(/\s+/).length ? only : one;
});
const listOf = (answer) => (!answer || answer.skipped ? [] : [...new Set([...(answer.picked ?? []), ...typed(answer.said ?? '')])]);

const SECTION = /^## Skills[^\n]*\n[^]*?(?=^## |(?![^]))/m;
/** Their CV with these under "Skills", each one once. `before`: what they had answered until now, so that a tick they took away goes out again. */
export function withUsed(markdown, answer, before) {
  const now = listOf(answer);
  const gone = listOf(before).filter((one) => !now.includes(one));
  const [was = ''] = markdown.match(SECTION) ?? [];
  const kept = was.split('\n').flatMap((line) => {
    if (!gone.length || !line.startsWith('- ') || line.startsWith('- **')) return [line];
    const left = line.slice(2).split(', ').filter((one) => !gone.includes(one));
    return left.length ? [`- ${left.join(', ')}`] : [];
  }).join('\n');
  const more = now.filter((one) => !inText(one, kept));
  const lines = [...kept.split('\n').slice(1).filter((line) => line.trim()), ...(more.length ? [`- ${more.join(', ')}`] : [])];
  const section = lines.length ? `## Skills\n\n${lines.join('\n')}\n` : '';
  if (was) return markdown.replace(SECTION, () => (section ? `${section}${/^\n*$/.test(markdown.slice(markdown.indexOf(was) + was.length)) ? '' : '\n'}` : '')).trimEnd();
  return section ? `${markdown.trimEnd()}\n\n${section}`.trimEnd() : markdown;
}
