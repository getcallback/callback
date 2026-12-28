// A person already saved at the same company comes before anybody new. All names are fictional.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findContactsByCompany } from '../engine/contact-lookup.mjs';
import { parseContacts } from '../engine/contacts.mjs';

const row = (cells) => cells.join('\t');

const FIXTURE = [
  '# name\tcompany\ttype\ttitle\tphone\temail\tlinkedin\ttracker\tnotes',
  row(['Priya Shah', 'Northwind Robotics', 'interviewer', 'Eng Director', '', 'priya@northwind.example', '', '014', 'interviewed me for the Platform Eng role, Feb 2026']),
  row(['Devon Ward', 'Globex Logistics', 'peer', '', '', 'devon@globex.example', '', '-', 'met via meetup']),
  row(['Old Priya', 'Northwind Robotics', 'recruiter', 'Former Recruiter', '', '', '', '007', 'older saved line, same company']),
].join('\n');

test('findContactsByCompany: exact company name matches all rows at that company', () => {
  const { contacts } = parseContacts(FIXTURE);
  const matches = findContactsByCompany(contacts, 'Northwind Robotics');
  assert.equal(matches.length, 2);
});

test('findContactsByCompany: normalized match tolerates case/punctuation differences', () => {
  const { contacts } = parseContacts(FIXTURE);
  const matches = findContactsByCompany(contacts, 'NORTHWIND, Robotics');
  assert.equal(matches.length, 2);
});

test('findContactsByCompany: most-recently-listed row comes first', () => {
  const { contacts } = parseContacts(FIXTURE);
  const matches = findContactsByCompany(contacts, 'Northwind Robotics');
  assert.equal(matches[0].name, 'Old Priya');
  assert.equal(matches[1].name, 'Priya Shah');
});

test('findContactsByCompany: a company with no saved contact returns an empty array', () => {
  const { contacts } = parseContacts(FIXTURE);
  assert.deepEqual(findContactsByCompany(contacts, 'Initech Holdings'), []);
});

test('findContactsByCompany: a distinct company never leaks a match from another', () => {
  const { contacts } = parseContacts(FIXTURE);
  const matches = findContactsByCompany(contacts, 'Globex Logistics');
  assert.equal(matches.length, 1);
  assert.equal(matches[0].name, 'Devon Ward');
});

test('findContactsByCompany: empty query never matches every row', () => {
  const { contacts } = parseContacts(FIXTURE);
  assert.deepEqual(findContactsByCompany(contacts, ''), []);
});

test('findContactsByCompany: "?" placeholder query never matches every row', () => {
  const { contacts } = parseContacts(FIXTURE);
  assert.deepEqual(findContactsByCompany(contacts, '?'), []);
});

test('findContactsByCompany: a query with a legal suffix finds contacts saved without one', () => {
  const { contacts } = parseContacts(FIXTURE);
  const matches = findContactsByCompany(contacts, 'Northwind Robotics GmbH');
  assert.deepEqual(matches.map((c) => c.name), ['Old Priya', 'Priya Shah']);
});

test('findContactsByCompany: a contact saved with a legal suffix surfaces for the bare name', () => {
  const content = [
    row(['Mara Lin', 'Northwind Robotics GmbH', 'interviewer', '', '', '', '', '021', '']),
    row(['Sam Ito', 'Northwind Robotics', 'recruiter', '', '', '', '', '022', '']),
  ].join('\n');
  const { contacts } = parseContacts(content);
  // The exact row does not hide the GmbH one, and file order (newest last) still ranks.
  const matches = findContactsByCompany(contacts, 'Northwind Robotics');
  assert.deepEqual(matches.map((c) => c.name), ['Sam Ito', 'Mara Lin']);
});

test('findContactsByCompany: an extra token that is not a corporate form is a different company', () => {
  const { contacts } = parseContacts(FIXTURE);
  assert.deepEqual(findContactsByCompany(contacts, 'Northwind'), []);
  assert.deepEqual(findContactsByCompany(contacts, 'Northwind Robotics Labs'), []);
});

test('parseContacts: internal-referral stays distinct from peer', () => {
  const { contacts } = parseContacts([
    row(['A', 'Acme', 'peer', '', '', '', '', '-', '']),
    row(['B', 'Acme', 'internal-referral', '', '', '', '', '-', '']),
  ].join('\n'));
  assert.deepEqual(contacts.map((contact) => contact.type), ['peer', 'internal-referral']);
});
