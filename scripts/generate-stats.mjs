import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ASSETS_DIR = path.join(ROOT, 'assets');

const USERNAME = process.env.GITHUB_USERNAME || 'luizxvk';
const TOKEN = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;

if (!TOKEN) {
  console.error('Missing GITHUB_TOKEN or GH_TOKEN environment variable.');
  process.exit(1);
}

const QUERY = `
query {
  viewer {
    login
    createdAt
    contributionsCollection {
      contributionCalendar {
        totalContributions
      }
    }
    repositories(first: 100, ownerAffiliations: OWNER, isFork: false) {
      totalCount
      nodes {
        name
        stargazerCount
        languages(first: 10, orderBy: {field: SIZE, direction: DESC}) {
          edges {
            size
            node {
              name
              color
            }
          }
        }
      }
    }
  }
}
`;

async function fetchStats() {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      'Content-Type': 'application/json',
      'User-Agent': 'luizxvk-profile-stats',
    },
    body: JSON.stringify({ query: QUERY }),
  });

  if (!res.ok) {
    throw new Error(`GitHub GraphQL error: ${res.status} ${await res.text()}`);
  }

  const json = await res.json();
  if (json.errors) {
    throw new Error(`GraphQL errors: ${JSON.stringify(json.errors)}`);
  }

  const user = json.data.viewer;
  const repos = user.repositories.nodes;
  const totalRepos = user.repositories.totalCount;
  const totalStars = repos.reduce((sum, r) => sum + (r.stargazerCount || 0), 0);
  const apiContributions = user.contributionsCollection.contributionCalendar.totalContributions;
  const overrideVal = Number(process.env.CONTRIBUTIONS_OVERRIDE || 0);
  const contributions = overrideVal > apiContributions ? overrideVal : apiContributions;
  const memberSince = new Date(user.createdAt).getUTCFullYear();

  // Normalize each repository to weight 1.0 so a single repo with vendored assets cannot skew the chart
  const langMap = new Map();

  for (const repo of repos) {
    const edges = repo.languages.edges;
    const repoTotal = edges.reduce((sum, e) => sum + e.size, 0);
    if (!repoTotal) continue;

    for (const edge of edges) {
      const name = edge.node.name;
      const color = edge.node.color || '#8b949e';
      const weight = edge.size / repoTotal;
      const prev = langMap.get(name) || { name, color, weight: 0 };
      prev.weight += weight;
      langMap.set(name, prev);
    }
  }

  const sortedLangs = [...langMap.values()]
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 6);

  const totalWeight = sortedLangs.reduce((sum, l) => sum + l.weight, 0) || 1;
  const languages = sortedLangs.map((l) => ({
    ...l,
    pct: (l.weight / totalWeight) * 100,
  }));

  return {
    username: user.login || USERNAME,
    contributions,
    totalRepos,
    totalStars,
    memberSince,
    languages,
  };
}

function escapeXml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function formatNumber(n) {
  return new Intl.NumberFormat('en-US').format(n);
}

const THEMES = {
  dark: {
    bg: '#0d1117',
    border: '#30363d',
    title: '#e6edf3',
    text: '#c9d1d9',
    muted: '#8b949e',
    kpi: '#f0f6fc',
    barTrack: '#21262d',
    divider: '#21262d',
  },
  light: {
    bg: '#ffffff',
    border: '#d0d7de',
    title: '#1f2328',
    text: '#24292f',
    muted: '#656d76',
    kpi: '#1f2328',
    barTrack: '#eaeef2',
    divider: '#d8dee4',
  },
};

function renderSvg(stats, themeName) {
  const t = THEMES[themeName];
  const barWidth = 364;
  let offsetX = 0;

  const barSegments = stats.languages
    .map((lang) => {
      const w = Math.max(2, (lang.pct / 100) * barWidth);
      const seg = `<rect x="${offsetX.toFixed(2)}" y="0" width="${w.toFixed(2)}" height="6" fill="${escapeXml(lang.color)}"/>`;
      offsetX += w;
      return seg;
    })
    .join('\n        ');

  const langItems = stats.languages
    .map((lang, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const x = 452 + col * 188;
      const y = 102 + row * 24;
      return `
    <g transform="translate(${x}, ${y})">
      <circle cx="4" cy="-4" r="3.5" fill="${escapeXml(lang.color)}"/>
      <text x="14" y="0" class="label">${escapeXml(lang.name)}</text>
      <text x="174" y="0" text-anchor="end" class="num-muted">${lang.pct.toFixed(1)}%</text>
    </g>`;
    })
    .join('');

  const kpis = [
    { label: 'Contributions (12m)', value: formatNumber(stats.contributions), x: 24, y: 84 },
    { label: 'Repositories', value: formatNumber(stats.totalRepos), x: 214, y: 84 },
    { label: 'Total stars', value: formatNumber(stats.totalStars), x: 24, y: 142 },
    { label: 'Member since', value: String(stats.memberSince), x: 214, y: 142 },
  ];

  const kpiNodes = kpis
    .map(
      (k) => `
    <g transform="translate(${k.x}, ${k.y})">
      <text x="0" y="0" class="kpi">${escapeXml(k.value)}</text>
      <text x="0" y="18" class="caption">${escapeXml(k.label)}</text>
    </g>`
    )
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="840" height="176" viewBox="0 0 840 176" role="img" aria-label="GitHub activity for ${escapeXml(stats.username)}">
  <style>
    .heading { font: 600 12px -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif; letter-spacing: 0.04em; text-transform: uppercase; fill: ${t.muted}; }
    .meta { font: 400 11.5px ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace; fill: ${t.muted}; }
    .kpi { font: 600 22px -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif; font-variant-numeric: tabular-nums; fill: ${t.kpi}; }
    .caption { font: 400 11.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif; fill: ${t.muted}; }
    .label { font: 500 12px -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif; fill: ${t.text}; }
    .num-muted { font: 400 11.5px ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace; font-variant-numeric: tabular-nums; fill: ${t.muted}; }
  </style>

  <!-- Left panel: Activity -->
  <rect x="0.5" y="0.5" width="411" height="175" rx="8" fill="${t.bg}" stroke="${t.border}"/>
  <text x="24" y="30" class="heading">Activity</text>
  <text x="388" y="30" text-anchor="end" class="meta">@${escapeXml(stats.username)}</text>
  <line x1="24" y1="44" x2="388" y2="44" stroke="${t.divider}" stroke-width="1"/>
  ${kpiNodes}

  <!-- Right panel: Languages -->
  <rect x="428.5" y="0.5" width="411" height="175" rx="8" fill="${t.bg}" stroke="${t.border}"/>
  <text x="452" y="30" class="heading">Languages</text>
  <text x="816" y="30" text-anchor="end" class="meta">all repos</text>
  <line x1="452" y1="44" x2="816" y2="44" stroke="${t.divider}" stroke-width="1"/>

  <defs>
    <clipPath id="lang-bar-clip">
      <rect x="0" y="0" width="${barWidth}" height="6" rx="3"/>
    </clipPath>
  </defs>
  <g transform="translate(452, 64)">
    <rect x="0" y="0" width="${barWidth}" height="6" rx="3" fill="${t.barTrack}"/>
    <g clip-path="url(#lang-bar-clip)">
        ${barSegments}
    </g>
  </g>
  ${langItems}
</svg>
`;
}

async function main() {
  const stats = await fetchStats();
  fs.mkdirSync(ASSETS_DIR, { recursive: true });

  for (const theme of ['dark', 'light']) {
    const svg = renderSvg(stats, theme);
    const outPath = path.join(ASSETS_DIR, `stats-${theme}.svg`);
    fs.writeFileSync(outPath, svg, 'utf8');
    console.log(`Generated ${outPath}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
