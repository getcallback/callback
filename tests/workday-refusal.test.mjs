// tests/workday-refusal.test.mjs — a 429 ends the requests to that tenant for the
// run, and to no other tenant.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import workday, { resetWorkdayRefusals } from '../engine/providers/workday.mjs';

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

test('three tenants that refuse do not stop the others', async () => {
  const { ctx } = makeCtx((host) => {
    if (host.startsWith('delta.')) return { total: 1, jobPostings: [{ title: 'AML Analyst', externalPath: '/job/Pune/AML-Analyst_R1', locationsText: 'Pune' }] };
    throw make429();
  });
  for (const h of ['alpha', 'bravo', 'charlie']) assert.equal((await scan(ctx, h)).status, 429);
  assert.equal((await scan(ctx, 'delta')).length, 1);
});

test('a tenant that answered 429 is asked once', async () => {
  const { ctx, calls } = makeCtx(() => { throw make429(); });
  for (let i = 0; i < 3; i++) assert.equal((await scan(ctx, 'alpha')).status, 429);
  assert.equal(calls.length, 1);
  assert.equal(logs.filter((l) => l.includes('not asked again this run')).length, 1);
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
