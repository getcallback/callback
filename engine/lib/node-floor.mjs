// The lowest Node.js version, in one place: undici 8, which the scanner uses with
// CALLBACK_TRUST_PROXY_EGRESS=1, needs 22.19.0. The `engines` of package.json and web/package.json have
// the same numbers, and tests/node-floor.test.mjs compares them.

export const NODE_MIN = '22.19.0';

// The first 23.x releases are older than 22.19.
export const NODE_MIN_23 = '23.4.0';

const minorOf = (v) => v.split('.').slice(0, 2).join('.');

const WHY = `undici, which the scanner uses with CALLBACK_TRUST_PROXY_EGRESS=1, needs Node ${minorOf(NODE_MIN)} or later.`;

// Only the numbers: "-rc.1" would make the patch NaN.
const parse = (v) => String(v).replace(/^v/, '').split(/[-+]/, 1)[0].split('.').map(Number);

const compareCore = (version, floor) => {
  for (let i = 0; i < 3; i += 1) {
    const left = version[i] ?? 0;
    const right = floor[i] ?? 0;
    if (left !== right) return left > right ? 1 : -1;
  }
  return 0;
};

/**
 * Whether a Node version is new enough.
 *
 * @param {string} versionStr - A Node version string, e.g. "22.12.0".
 * @returns {{pass: boolean, label: string, fix?: string[]}}
 */
export function nodeFloor(versionStr) {
  const [major, minor] = parse(versionStr);
  const [minMajor, minMinor] = parse(NODE_MIN);
  const [, min23Minor] = parse(NODE_MIN_23);
  const floor = `${minMajor}.${minMinor}`;

  // A version that cannot be read is no pass.
  if (!Number.isFinite(major) || !Number.isFinite(minor)) {
    return {
      pass: false,
      label: `Could not read the Node.js version ("${versionStr}"), so the Node ${floor}+ requirement could not be verified`,
      fix: [`Check your Node install, then confirm it is ${floor} or later: node --version`],
    };
  }

  // A pre-release above the lowest version is newer than that version. At or below it, nobody knows.
  const order = compareCore(parse(versionStr), parse(major === 23 ? NODE_MIN_23 : NODE_MIN));
  if (String(versionStr).replace(/^v/, '').includes('-') && order <= 0) {
    return {
      pass: false,
      label: `Node.js ${versionStr} is a pre-release, so the Node ${floor}+ floor could not be verified`,
      fix: [
        `Install a stable Node.js ${floor} or later (the current LTS is a safe choice) from https://nodejs.org`,
        WHY,
      ],
    };
  }

  if (order >= 0) {
    return { pass: true, label: `Node.js >= ${floor} (v${versionStr})` };
  }

  return {
    pass: false,
    label: major === 23
      ? `Node.js 23 needs 23.${min23Minor} or later (found v${versionStr})`
      : `Node.js >= ${floor} required (found v${versionStr})`,
    fix: [
      `Install Node.js ${floor} or later (the current LTS is a safe choice) from https://nodejs.org`,
      WHY,
    ],
  };
}
