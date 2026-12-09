import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { contributionWindow, refreshStats } from './refresh-stats.mjs';

const now = new Date('2024-02-29T15:00:00.000Z');
const token = 'ghp_test';
const collection = {
  totalCommitContributions: 1234,
  totalPullRequestContributions: 0,
  totalPullRequestReviewContributions: 5,
  totalIssueContributions: 3,
};
const data = { user: { contributionsCollection: collection } };
const unscoped = { 'x-oauth-scopes': '' };

async function temporaryCard(t) {
  const dir = await mkdtemp(join(tmpdir(), 'profile-stats-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return join(dir, 'stats.svg');
}

test('the CLI fails explicitly without a token', () => {
  const script = fileURLToPath(new URL('./refresh-stats.mjs', import.meta.url));
  const { status, stderr } = spawnSync(process.execPath, [script], {
    env: { ...process.env, PROFILE_STATS_TOKEN: '' },
    encoding: 'utf8',
  });
  assert.equal(status, 1);
  assert.match(stderr, /PROFILE_STATS_TOKEN must be a classic PAT/);
});

test('the UTC window uses the prior year and clamps February 29', () => {
  assert.deepEqual(contributionWindow(now), {
    from: '2023-02-28T15:00:00.000Z',
    to: '2024-02-29T15:00:00.000Z',
  });
  assert.equal(contributionWindow(new Date('2025-12-31T23:59:59Z')).from, '2024-12-31T23:59:59.000Z');
});

test('uses the four contribution fields and displays real zeros', async (t) => {
  const output = await temporaryCard(t);
  const request = async (url, options) => {
    assert.equal(url, 'https://api.github.com/graphql');
    assert.equal(options.headers.Authorization, `Bearer ${token}`);
    const { query, variables } = JSON.parse(options.body);
    assert.match(query, /user\(login: "oyj135"\)/);
    for (const field of Object.keys(collection)) assert.ok(query.includes(field));
    assert.doesNotMatch(query, /restrictedContributionsCount/);
    assert.deepEqual(variables, contributionWindow(now));
    return Response.json({ data }, { headers: unscoped });
  };
  await refreshStats({ token, now, output, request });
  const svg = await readFile(output, 'utf8');
  assert.match(svg, />1,234<\/text>/);
  assert.match(svg, />0<\/text>/);
  assert.match(svg, /发起的 PR：0；PR 评审：5；发起的 Issue：3/);
  assert.match(svg, /2023-02-28 至 2024-02-29（UTC）/);
  await refreshStats({ token, now, output, request });
  assert.equal(await readFile(output, 'utf8'), svg);
});

test('leaves the previous card unchanged when validation or fetching fails', async (t) => {
  const output = await temporaryCard(t);
  const previous = '<svg>previous card</svg>';
  await writeFile(output, previous);
  const cases = [
    ['scoped token', () => Response.json({ data }, { headers: { 'x-oauth-scopes': 'repo, read:user' } }), /unscoped token/],
    ['missing scopes header', () => Response.json({ data }), /unscoped token/],
    ['HTTP error', () => new Response(null, { status: 503 }), /HTTP 503/],
    ['network error', () => { throw new Error('connection failed'); }, /could not be reached/],
    ['invalid JSON', () => new Response('not JSON', { headers: unscoped }), /valid JSON/],
    ['partial GraphQL result', () => Response.json({ data, errors: [{ message: 'failed' }] }, { headers: unscoped }), /rejected/],
    ['missing count', () => Response.json({ data: { user: { contributionsCollection: {} } } }, { headers: unscoped }), /invalid contribution counts/],
  ];
  for (const [name, response, error] of cases) {
    await t.test(name, async () => {
      await assert.rejects(refreshStats({ token, now, output, request: async () => response() }), error);
      assert.equal(await readFile(output, 'utf8'), previous);
    });
  }
  await assert.rejects(refreshStats({ output, request: assert.fail }), /classic PAT/);
  await assert.rejects(refreshStats({ token: 'not-a-classic-pat', output, request: assert.fail }), /classic PAT/);
  assert.equal(await readFile(output, 'utf8'), previous);
});
