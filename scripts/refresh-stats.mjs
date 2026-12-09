import { realpathSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const statsPath = new URL('../assets/github-stats.svg', import.meta.url);
const metrics = [
  ['totalCommitContributions', '提交'],
  ['totalPullRequestContributions', '发起的 PR'],
  ['totalPullRequestReviewContributions', 'PR 评审'],
  ['totalIssueContributions', '发起的 Issue'],
];

export function contributionWindow(now) {
  const from = new Date(now);
  const day = from.getUTCDate();
  from.setUTCDate(1);
  from.setUTCFullYear(from.getUTCFullYear() - 1);
  const lastDay = new Date(from);
  lastDay.setUTCMonth(lastDay.getUTCMonth() + 1, 0);
  from.setUTCDate(Math.min(day, lastDay.getUTCDate()));
  return { from: from.toISOString(), to: now.toISOString() };
}

export async function refreshStats({ token, now = new Date(), output = statsPath, request = fetch }) {
  if (!/^ghp_[A-Za-z0-9]+$/.test(token ?? '')) {
    throw new Error('PROFILE_STATS_TOKEN must be a classic PAT without any scopes.');
  }

  const dates = contributionWindow(now);
  const response = await request('https://api.github.com/graphql', {
    method: 'POST',
    redirect: 'error',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(20_000),
    body: JSON.stringify({
      query: `query ProfileStats($from: DateTime!, $to: DateTime!) {
        user(login: "oyj135") {
          contributionsCollection(from: $from, to: $to) {
            ${metrics.map(([field]) => field).join('\n            ')}
          }
        }
      }`,
      variables: dates,
    }),
  }).catch(() => { throw new Error('GitHub GraphQL could not be reached.'); });
  if (!response.ok) throw new Error(`GitHub GraphQL returned HTTP ${response.status}.`);
  if (response.headers.get('x-oauth-scopes')?.trim() !== '') {
    throw new Error('GitHub did not confirm an unscoped token; no card was generated.');
  }
  const body = await response.json().catch(() => { throw new Error('GitHub did not return valid JSON.'); });
  if (body?.errors !== undefined) throw new Error('GitHub rejected the contribution query.');
  const collection = body?.data?.user?.contributionsCollection;
  const values = metrics.map(([field]) => collection?.[field]);
  if (values.some((value) => !Number.isInteger(value) || value < 0 || value > 2_147_483_647)) {
    throw new Error('GitHub returned missing or invalid contribution counts.');
  }

  const cells = metrics.map(([, label], i) => {
    const x = i % 2 === 0 ? 28 : 335;
    const y = i < 2 ? 78 : 145;
    return `    <text x="${x}" y="${y}" font-size="22">${label}</text>
    <text x="${x}" y="${y + 32}" font-size="30" font-weight="700">${values[i].toLocaleString('en-US')}</text>`;
  }).join('\n');
  const range = `${dates.from.slice(0, 10)} 至 ${dates.to.slice(0, 10)}（UTC）`;
  const description = metrics.map(([, label], i) => `${label}：${values[i]}`).join('；');

  await writeFile(output, `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="232" viewBox="0 0 640 232" role="img" aria-labelledby="title desc">
  <title id="title">最近 12 个月的公开贡献</title>
  <desc id="desc">${range}；${description}。</desc>
  <rect width="640" height="232" rx="16" fill="#F3F8F7"/>
  <path d="M28 48H612 M28 123H612 M28 190H612" stroke="#B8D1D3"/>
  <g fill="#173B45" font-family="system-ui, 'Microsoft YaHei', 'PingFang SC', sans-serif">
    <text x="28" y="34" font-size="22" font-weight="600">最近 12 个月 · 公开贡献</text>
${cells}
    <text x="28" y="218" font-size="20">${range}</text>
  </g>
</svg>
`, 'utf8');
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    await refreshStats({ token: process.env.PROFILE_STATS_TOKEN });
  } catch (error) {
    console.error(`Statistics not updated: ${error.message}`);
    process.exitCode = 1;
  }
}
