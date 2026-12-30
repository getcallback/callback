import { chromiumSandboxStatus, withWindowPosition } from './lib/browser-launch.mjs';

export class ApplyScopeError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ApplyScopeError';
  }
}

const LAUNCH_KEYS = new Set(['headless', 'channel', 'args', 'timeout']);
const LAUNCH_CHANNELS = new Set(['chrome', 'chromium', 'msedge']);
const MAX_TIMER_MS = 2_147_483_647;
const ATTACH_ARG = /remote-debugging|user-data-dir|DevToolsActivePort|devtools/i;
const UNSAFE_LAUNCH_ARG = /(?:^--?(?:no-sandbox|single-process|disable-(?:setuid-|namespace-|gpu-|seccomp-filter-)?sandbox|disable-web-security|allow-file-access-from-files|allow-running-insecure-content|ignore-certificate-errors|proxy-server|proxy-pac-url|host-resolver-rules|host-rules)(?:=|$))|js-flags/i;

export function freshLaunchOptions(requested = {}) {
  if (requested == null || typeof requested !== 'object' || Array.isArray(requested)) {
    throw new ApplyScopeError('Apply refused to attach to an existing browser.');
  }
  for (const key of Object.keys(requested)) {
    if (!LAUNCH_KEYS.has(key)) {
      throw new ApplyScopeError('Apply refused to attach to an existing browser.');
    }
  }
  if (requested.channel != null && !LAUNCH_CHANNELS.has(requested.channel)) {
    throw new ApplyScopeError('Apply refused to attach to an existing browser.');
  }
  const args = requested.args ?? [];
  if (!Array.isArray(args)) {
    throw new ApplyScopeError('Apply refused invalid browser launch arguments.');
  }
  for (const arg of args) {
    if (typeof arg !== 'string' || arg.trim() === '' || arg.includes('\0')) {
      throw new ApplyScopeError('Apply refused invalid browser launch arguments.');
    }
    if (ATTACH_ARG.test(arg)) {
      throw new ApplyScopeError('Apply refused to attach to an existing browser.');
    }
    if (UNSAFE_LAUNCH_ARG.test(arg.trim())) {
      throw new ApplyScopeError('Apply refused unsafe browser launch flag.');
    }
  }
  if (requested.timeout !== undefined && (typeof requested.timeout !== 'number' || !Number.isFinite(requested.timeout) || requested.timeout < 0 || requested.timeout > MAX_TIMER_MS)) {
    throw new ApplyScopeError('Apply refused out-of-range browser launch timeout.');
  }
  // An application form is a third-party page. Set here rather than accepted as
  // a key, so no caller can ask for a launch without the sandbox. The channel
  // names the browser, whose sandbox helper decides it on Linux.
  const options = { chromiumSandbox: chromiumSandboxStatus({ channel: requested.channel }).enabled };
  if (requested.headless !== undefined) options.headless = Boolean(requested.headless);
  if (requested.channel !== undefined) options.channel = requested.channel;
  if (requested.timeout !== undefined) options.timeout = requested.timeout;
  if (args.length) options.args = args.map(String);
  return options;
}

// The form can stand in a frame far down the page, and Chrome loads such a frame only when somebody scrolls to it.
const WINDOW = ['--window-position=-3200,-3200', '--window-size=1280,940', '--blink-settings=lazyLoadEnabled=false'];

export const HEADED_APPLY_LAUNCH = freshLaunchOptions({
  channel: 'chrome',
  headless: false,
  args: withWindowPosition(WINDOW),
});

export const BUNDLED_HEADED_LAUNCH = freshLaunchOptions({
  headless: false,
  args: withWindowPosition(WINDOW),
});
