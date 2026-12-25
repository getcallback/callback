// tests/workday-429-breaker.test.mjs — a 429 ends the requests to that tenant for
// the run, and refusals from WORKDAY_BREAKER_HOSTS distinct tenant hosts in a row
// end every Workday request.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import workday, {
  resetWorkdayRefusals,
  WORKDAY_BREAKER_HOSTS,
  workdayBreakerOpen,
} from '../engine/providers/workday.mjs';

const entry = (host) => ({
  name: host,
  api: `https://${host}.wd1.myworkdayjobs.com/wday/cxs/${host}/Ext/jobs`,
  careers_url: `https://${host}.wd1.myworkdayjobs.com/Ext`,
});

function make429() {
  return Object.assign(new Error('HTTP 429 Too Many Requests'), { status: 429, retryAfter: '5' });
}

function makeCtx(handler) {
  const calls = [];
  return {
    calls,
    ctx: {
      titleFilterPositive: ['AML'],
      sleep: async () => {},
      fetchJson: async (url, opts) => {
        calls.push(new URL(url).host);
        return handler(new URL(url).host, opts);
      },
    },
  };
}

let logs;
const realError = console.error;
const realLog = console.log;
beforeEach(() => {
  resetWorkdayRefusals();
  logs = [];
  console.error = (...a) => logs.push(a.join(' '));
  console.log = () => {};
});
afterEach(() => {
  console.error = realError;
  console.log = realLog;
});

async function scan(ctx, host) {
  try {
    return await workday.fetch(entry(host), ctx);
  } catch (err) {
    return err;
  }
}

test('breaker threshold is 3 distinct tenant hosts', () => {
  assert.equal(WORKDAY_BREAKER_HOSTS, 3);
});

test('429s on N distinct hosts open the breaker and later tenants make no request', async () => {
  const { ctx, calls } = makeCtx(() => { throw make429(); });
  for (const h of ['alpha', 'bravo', 'charlie']) await scan(ctx, h);
  assert.equal(workdayBreakerOpen(), true);
  const before = calls.length;
  await scan(ctx, 'delta');
  assert.equal(calls.length, before, 'no request after the breaker opens');
  const lines = logs.filter((l) => l.includes('circuit breaker'));
  assert.equal(lines.length, 1, 'one clear breaker line');
});

test('a success between 429s resets the streak', async () => {
  const ok = { total: 0, jobPostings: [] };
  const { ctx } = makeCtx((host) => {
    if (host.startsWith('charlie.')) return ok;
    throw make429();
  });
  for (const h of ['alpha', 'bravo', 'charlie', 'delta', 'echo']) await scan(ctx, h);
  assert.equal(workdayBreakerOpen(), false);
});

test('a tenant that answered 429 is asked once, and does not open the breaker alone', async () => {
  const { ctx, calls } = makeCtx(() => { throw make429(); });
  for (let i = 0; i < 3; i++) assert.equal((await scan(ctx, 'alpha')).status, 429);
  assert.equal(calls.length, 1);
  assert.equal(logs.filter((l) => l.includes('not asked again this run')).length, 1);
  assert.equal(workdayBreakerOpen(), false);
});

test('detail enrichment stops at the first refusal', async () => {
  let details = 0;
  const ctx = {
    titleFilterPositive: ['AML'],
    sleep: async () => {},
    fetchJson: async (url, opts) => {
      if (opts?.method === 'POST') {
        return {
          total: 6,
          jobPostings: Array.from({ length: 6 }, (_, i) => ({
            title: `AML Analyst ${i}`, externalPath: `/job/Multi/AML-Analyst_R${i}`, locationsText: '2 Locations',
          })),
        };
      }
      details++;
      throw make429();
    },
  };
  await scan(ctx, 'detail');
  assert.equal(details, 1);
});
