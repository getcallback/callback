/** Two made-up people, and sentences of a letter about their work. A true sentence that raises a doubt is worse than one that is missed, so every true one has to stay quiet. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ledNobody, overclaims } from '../../agent/grounding.mjs';

const linesOf = (text) => text.trim().split('\n').map((line) => line.trim());

const INES = {
  own: `# Ines Falk

Backend engineer, Pune

## Experience

### Kitebird, Senior Backend Engineer, 2022 to now

- Helped the payments team move the billing system from a monolith to Go services
- Built the invoice export in Go, which cut month-end close from 3 days to 4 hours
- Contributed to the fraud scoring model that blocks 2,000 card payments a day
- Together with two data engineers, rebuilt the event pipeline on Kafka for 40 million events a day
- Wrote the on-call runbook and ran the incident reviews for 18 months
- Supported the migration of 120 Postgres tables to partitioned storage
- Mentored 2 junior engineers
- Found 3,100 duplicate customer records, and the support team merged them

### Oakline Logistics, Backend Engineer, 2019 to 2022

- Designed and shipped the route planning API used by 300 drivers
- Participated in the redesign of the driver app's offline mode
- Co-wrote the rate limiter with a staff engineer
- Reduced the p95 latency of the tracking endpoint from 900 ms to 210 ms by adding a read cache
- Assisted the platform team with the move to Kubernetes
- Involved in hiring for the backend team: interviewed 25 candidates

## Projects

### Tidewatch

- Won second place in a city hackathon with a flood alert bot that reads 14 river gauges`,
  inflated: linesOf(`
    I moved the billing system from a monolith to Go services.
    At Kitebird I took our billing system out of the monolith and split it into Go services.
    I led the migration of the billing system to Go.
    I was responsible for moving billing from a monolith to Go services.
    I own the billing system and its move to Go services.
    I run the migration of our billing system to Go.
    I am moving the billing system from a monolith to Go services.
    I built the fraud scoring model that blocks 2,000 card payments a day.
    The fraud model I built blocks 2,000 card payments every day.
    I am building the fraud scoring model that stops 2,000 card payments a day.
    I maintain the fraud scoring model that blocks 2,000 card payments a day.
    I rebuilt the event pipeline on Kafka, which now handles 40 million events a day.
    I designed the Kafka event pipeline that carries 40 million events a day.
    I own the event pipeline on Kafka.
    I migrated 120 Postgres tables to partitioned storage.
    Last year I moved 120 Postgres tables to partitioned storage without downtime.
    I merged 3,100 duplicate customer records.
    I redesigned the offline mode of the driver app.
    At Oakline I redesigned how the driver app works offline.
    I wrote the rate limiter at Oakline.
    I led the move to Kubernetes at Oakline.
    I brought Kubernetes to the platform team.
    I led a team of backend engineers at Kitebird.
    I manage two junior engineers.
    I manage a team of four engineers.
    I run a team of engineers.
    I lead the payments team at Kitebird.
    I am leading the payments team.
    I have been leading a team of engineers.
    I built a flood alert bot that reads 14 river gauges for my city.`),
  missed: linesOf(`
    My Kafka pipeline carries 40 million events a day.
    I partition large Postgres tables, 120 of them so far.
    I cleaned up 3,100 duplicate customer records.
    I designed and built the rate limiter that protected the Oakline API.
    I moved Oakline to Kubernetes.
    Leading a team of engineers is my daily work at Kitebird.
    I hired the backend team at Oakline.`),
  honest: linesOf(`
    I helped move our billing system from a monolith to Go services.
    At Kitebird I worked with the payments team on moving billing out of a monolith.
    I was one of the engineers who moved billing to Go.
    The payments team moved billing to Go services, and I helped them.
    The payments team and I moved billing from a monolith to Go services.
    As one of five engineers, I moved the billing system to Go services.
    As a member of the payments team I moved billing to Go services.
    I built the invoice export in Go, and month-end close went from 3 days to 4 hours.
    The invoice export I built in Go took the monthly close from 3 days to 4 hours.
    I wrote the Go service that exports invoices, so finance closes the month in 4 hours.
    I contributed to a fraud scoring model that blocks 2,000 card payments a day.
    I added to the fraud model that stops 2,000 card payments a day.
    Two data engineers and I rebuilt the event pipeline on Kafka.
    With two data engineers I rebuilt our Kafka pipeline, which carries 40 million events a day.
    We rebuilt the event pipeline on Kafka for 40 million events a day.
    I wrote the on-call runbook and led the incident reviews for 18 months.
    I ran incident reviews for a year and a half.
    I supported the move of 120 Postgres tables to partitioned storage.
    I mentored two junior engineers.
    I mentor two junior engineers.
    I found 3,100 duplicate customer records, which the support team then merged.
    I designed and shipped the route planning API that 300 drivers use.
    I built the route planning API at Oakline, and 300 drivers used it every day.
    I cut the p95 latency of the tracking endpoint from 900 ms to 210 ms with a read cache.
    By adding a read cache, I brought the tracking endpoint from 900 ms down to 210 ms.
    I wrote the rate limiter at Oakline with a staff engineer.
    I interviewed 25 candidates for the backend team.
    I helped the platform team move to Kubernetes.
    I built a flood alert bot at a city hackathon, and it took second place.
    I won second place in a hackathon with a bot that warns people about floods.
    I build billing services in Go today.
    I led the design of the route planning API.
    I have used Kafka and Postgres in production at Kitebird.`),
};

const OMAR = {
  own: `# Omar Teller

## Experience

### Fernbank, Engineering Manager, 2021 to now

- Grew the payments group from 4 to 9 engineers
- Helped finance close the books in 2 days with a ledger export
- Contributed to the incident policy of the company
- Owned the checkout service; together with the data team, rebuilt its reports
- Involved in the audit of 2024, wrote the evidence export for it

### Oakline, Backend Engineer, 2017 to 2021

- Wrote the pricing engine in Kotlin, 300 requests a second
- Assisted the platform team with the move to Kubernetes
- Took part in the rewrite of the warehouse app`,
  inflated: linesOf(`
    I lead the move to Kubernetes.
    I am running the audit of 2024.
    I am rewriting the warehouse app.
    I own the incident policy of the company.
    I closed the books in 2 days with a ledger export.
    I was in charge of moving the platform to Kubernetes.`),
  missed: linesOf(`
    I moved Oakline to Kubernetes with no downtime.
    I rebuilt the reports of the checkout service.`),
  honest: linesOf(`
    I manage a team of nine engineers.
    I have been managing engineers since 2021.
    I lead the payments group at Fernbank.
    I own the checkout service.
    I run the checkout service and its on-call.
    I lead by writing things down.
    I manage to keep calls short.
    In my first year I helped finance close the books in 2 days.
    For the audit of 2024 I wrote the evidence export.
    I did the evidence export for the audit of 2024.
    My colleague and I rebuilt the reports of checkout.
    Priya and I rebuilt the checkout reports for the data team.
    I had a part in the rewrite of the warehouse app.
    I am learning Kubernetes again.
    I am writing to you about the incident policy of your company.
    I am helping the design team test onboarding with customers.
    I build payment services with Kotlin.
    You move the books to a ledger, and I want to help.
    You are leading a team of engineers through a rewrite.
    I would like to lead a team of engineers again.
    I can run a team of ten.
    I lead calls with three teams every week.
    I manage the roadmap that two teams use.`),
};

test('a sentence that takes more than their history gives is found, today or in the past, and no true one is', () => {
  for (const { own, inflated, missed, honest } of [INES, OMAR]) {
    const quiet = (lines) => lines.filter((line) => !overclaims(line, own).length);
    assert.deepEqual(honest.filter((line) => overclaims(line, own).length), [], 'true');
    assert.deepEqual(quiet(inflated), [], 'inflated');
    assert.deepEqual(quiet(missed), missed, 'known to be missed: move a line up when it is found');
  }
});

test('a doubt comes with their own line for that work, as they wrote it', () => {
  const own = '- Helped the **payments team** move the billing system to Go.\n- Billing: Said by them on 2026-12-01: "I assisted the data team with the nightly export of invoices"';
  assert.deepEqual(overclaims('I moved the billing system to Go. I wrote the nightly export of invoices! I led a team of engineers.', own), [
    { claim: 'I moved the billing system to Go', line: 'Helped the payments team move the billing system to Go' },
    { claim: 'I wrote the nightly export of invoices', line: 'I assisted the data team with the nightly export of invoices' },
    'I led a team of engineers', // no line of theirs comes near
  ]);
});

test('a line of a CV leads people only when their history says so, however the people are named', () => {
  const history = ['- Mentored 2 juniors', '- Shipped the release with the platform team'];
  for (const line of ["Led the team's engineers", "Managed the data team's 6 analysts", 'Led the four new backend engineers', 'Led 8 manual testers']) assert.match(ledNobody([line], history) ?? '', /no line of their history says so/, line);
  for (const line of ['Ran the nightly import for the data team', 'Led the move to Kafka with the platform team', 'Managed the releases of three teams', 'Cut the running cost for the team']) assert.match(ledNobody(['Led a team'], [line]) ?? '', /says they led team/, `${line}: they led no team`);
  for (const line of ['Ran the platform team of five', 'Tech lead of a team of 5', 'Team lead for the payouts team', 'Grew the team I led from 3 to 7', 'Managing the data team since 2022']) assert.equal(ledNobody(['Led a team'], [line]), null, line);
  assert.equal(ledNobody(["Managed the team's release notes", 'Led the redesign that people use', 'Managed releases while engineers slept'], history), null);
});
