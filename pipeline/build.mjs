// Builds Duelnote's data packs into an output folder: the calculator bundle,
// sample sets, usage statistics, learnsets and layout profiles, then a manifest with
// SHA-256 checksums signed with ed25519.
//
// Usage: node pipeline/build.mjs --out out --work work [--key signing.key] [--months 1]
// The signing key is read from --key, or from the DUELNOTE_SIGNING_KEY
// environment variable (PKCS#8 PEM). Needs git, npm and esbuild on PATH.

import { execFileSync } from 'node:child_process';
import { createHash, createPrivateKey, sign } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCHEMA = 1;
const CALC_REPO = 'https://github.com/smogon/damage-calc.git';
const STATS = 'https://www.smogon.com/stats/';
// Showdown's data for this game (MIT): the movepool each species can have.
const SHOWDOWN = 'smogon/pokemon-showdown';
const LEARNSETS = 'data/mods/champions/learnsets.ts';
// The regulation being played now. Set by hand when the game moves on; the
// usage statistics follow by themselves once Smogon publishes them.
const REGULATION = 'M-D';
// Singles and doubles ladders, current regulation first. Usage for a new
// regulation is published a month after it starts, so until then the
// previous regulation's statistics are used and the manifest says so.
const USAGE_FORMATS = {
  singles: ['gen9championsbssregmd', 'gen9championsbssregmc'],
  doubles: ['gen9championsvgc2026regmd', 'gen9championsvgc2026regmc'],
};
const CUTOFFS = [0, 1500, 1630, 1760];
// Entries kept per list in each species' usage: plenty for prediction, a
// fraction of the raw file.
const KEEP = 12;
// A generic client name: no personal details go to any source.
const AGENT = 'duelnote-data-pipeline';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

function args() {
  const a = { out: 'out', work: 'work', key: null, months: 1 };
  const v = process.argv.slice(2);
  for (let i = 0; i < v.length; i += 2) a[v[i].replace(/^--/, '')] = v[i + 1];
  a.months = Number(a.months);
  a.out = resolve(a.out);
  a.work = resolve(a.work);
  return a;
}

const run = (cmd, argv, cwd) => execFileSync(cmd, argv, { cwd, stdio: ['ignore', 'pipe', 'inherit'] }).toString().trim();
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

async function fetchText(url) {
  const headers = { 'User-Agent': AGENT };
  // GitHub's API limits unsigned calls per address, which shared CI runners
  // run out of; the workflow's own token lifts that.
  if (url.startsWith('https://api.github.com/') && process.env.GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return res.text();
}

function write(out, path, data) {
  const file = join(out, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, data);
}

/** Clones or updates damage-calc and returns its commit. */
function calcCheckout(work) {
  const dir = join(work, 'damage-calc');
  if (existsSync(join(dir, '.git'))) {
    run('git', ['fetch', '--depth', '1', 'origin', 'master'], dir);
    run('git', ['reset', '--hard', 'FETCH_HEAD'], dir);
  } else {
    mkdirSync(work, { recursive: true });
    run('git', ['clone', '--depth', '1', CALC_REPO, dir]);
  }
  return { dir, commit: run('git', ['rev-parse', 'HEAD'], dir) };
}

function buildCalc(checkout, out) {
  const entry = join(checkout.dir, 'duelnote-entry.ts');
  cpSync(join(here, 'calc-entry.ts'), entry);
  try {
    const file = join(out, 'calc', 'calc.js');
    mkdirSync(dirname(file), { recursive: true });
    run('esbuild', ['duelnote-entry.ts', '--bundle', '--format=iife', '--target=es2020',
      '--minify', '--legal-comments=none', `--outfile=${file}`], checkout.dir);
  } finally {
    rmSync(entry);
  }
  return [{ path: 'calc/calc.js', kind: 'calc', source: 'smogon-damage-calc', version: checkout.commit }];
}

function copySets(checkout, out) {
  const text = readFileSync(join(checkout.dir, 'src/js/data/sets/champions.js'));
  write(out, 'sets/smogon-calc/champions.js', text);
  return [{ path: 'sets/smogon-calc/champions.js', kind: 'sets', source: 'smogon-calc', version: checkout.commit }];
}

function copyProfiles(out) {
  return readdirSync(join(root, 'profiles')).filter((f) => f.endsWith('.toml')).map((f) => {
    write(out, `profiles/${f}`, readFileSync(join(root, 'profiles', f)));
    return { path: `profiles/${f}`, kind: 'profile', source: 'duelnote', version: '1' };
  });
}

/** The top entries of a usage list, as shares of the species' total. */
function top(list, total) {
  return Object.entries(list ?? {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, KEEP)
    .map(([name, n]) => [name, Math.round((n / total) * 1e4) / 1e4]);
}

/** Lead counts by species, from a leads table ("| 1 | Garchomp | 5.2% | 4794 | 4.9% |"). */
function parseLeads(text) {
  const leads = {};
  for (const line of text.split('\n')) {
    const cells = line.split('|').map((c) => c.trim());
    if (cells.length < 6 || !/^\d+$/.test(cells[1])) continue;
    leads[cells[2]] = Number(cells[4]);
  }
  return leads;
}

function trimUsage(raw, leads) {
  const data = {};
  for (const [species, s] of Object.entries(raw.data)) {
    const total = s['Raw count'] || 1;
    data[species] = {
      usage: Math.round(s.usage * 1e5) / 1e5,
      // How often it leads, of the teams it's on.
      lead: leads[species] != null ? Math.round((leads[species] / total) * 1e3) / 1e3 : null,
      moves: top(s.Moves, total),
      items: top(s.Items, total),
      abilities: top(s.Abilities, total),
      spreads: top(s.Spreads, total),
      teammates: top(s.Teammates, total),
    };
  }
  return { battles: raw.info?.['number of battles'] ?? 0, data };
}

/** "gen9championsbssregmc" gives "M-C". */
function regulationOf(id) {
  const m = id.match(/reg([a-z]+)$/);
  return m ? m[1].toUpperCase().split('').join('-') : null;
}

/** Usage shards, and the regulations they came from. */
async function usage(out, months) {
  const index = await fetchText(STATS);
  const all = [...index.matchAll(/href="(\d{4}-\d{2})\/"/g)].map((m) => m[1]);
  const shards = [];
  const used = new Set();
  for (const month of all.slice(-months)) {
    const listing = await fetchText(`${STATS}${month}/chaos/`);
    for (const [format, ids] of Object.entries(USAGE_FORMATS)) {
      const id = ids.find((i) => listing.includes(`"${i}-0.json"`));
      if (!id) continue;
      used.add(regulationOf(id));
      for (const cutoff of CUTOFFS) {
        const name = `${id}-${cutoff}.json`;
        if (!listing.includes(`"${name}"`)) continue;
        const raw = JSON.parse(await fetchText(`${STATS}${month}/chaos/${name}`));
        const leads = parseLeads(await fetchText(`${STATS}${month}/leads/${id}-${cutoff}.txt`).catch(() => ''));
        const path = `usage/smogon/${format}/${month}-${cutoff}.json`;
        write(out, path, JSON.stringify(trimUsage(raw, leads)));
        shards.push({ path, kind: 'usage', source: 'smogon', format, month, cutoff, version: month });
      }
    }
  }
  return { shards, regulations: [...used] };
}

/**
 * Every move each species can learn in this game, from Showdown, as
 * { species id: [move ids] }. Read line by line rather than run: the source
 * is TypeScript, and nothing fetched is ever executed.
 */
async function learnsets(out) {
  const commit = JSON.parse(await fetchText(`https://api.github.com/repos/${SHOWDOWN}/commits/master`)).sha;
  const text = await fetchText(`https://raw.githubusercontent.com/${SHOWDOWN}/${commit}/${LEARNSETS}`);
  const table = {};
  let species = null;
  for (const line of text.split('\n')) {
    const mon = line.match(/^\t([a-z0-9]+): \{/);
    if (mon) {
      species = mon[1];
      continue;
    }
    const move = line.match(/^\t\t\t([a-z0-9]+): \[/);
    if (move && species) (table[species] ??= []).push(move[1]);
  }
  if (Object.keys(table).length < 100) throw new Error(`learnsets: only ${Object.keys(table).length} species read`);
  write(out, 'learnsets/champions.json', JSON.stringify(table));
  return [{ path: 'learnsets/champions.json', kind: 'learnsets', source: 'showdown', version: commit }];
}

function signingKey(path) {
  const pem = path ? readFileSync(path, 'utf8') : process.env.DUELNOTE_SIGNING_KEY;
  if (!pem) throw new Error('no signing key: pass --key or set DUELNOTE_SIGNING_KEY');
  return createPrivateKey(pem);
}

async function main() {
  const a = args();
  const key = signingKey(a.key);
  rmSync(a.out, { recursive: true, force: true });
  mkdirSync(a.out, { recursive: true });
  const checkout = calcCheckout(a.work);
  const stats = await usage(a.out, a.months);
  const shards = [
    ...buildCalc(checkout, a.out),
    ...copySets(checkout, a.out),
    ...copyProfiles(a.out),
    ...stats.shards,
    ...(await learnsets(a.out)),
  ];
  // Named only when the usage isn't from the current regulation yet.
  const usageRegulation = stats.regulations.includes(REGULATION) ? undefined : stats.regulations.sort().at(-1);
  for (const s of shards) {
    const buf = readFileSync(join(a.out, s.path));
    s.sha256 = sha256(buf);
    s.size = buf.length;
  }
  const manifest = JSON.stringify(
    {
      schema: SCHEMA,
      built_at: new Date().toISOString(),
      regulation: REGULATION,
      usage_regulation: usageRegulation,
      shards,
    },
    null,
    1,
  );
  writeFileSync(join(a.out, 'manifest.json'), manifest);
  writeFileSync(join(a.out, 'manifest.json.sig'), sign(null, Buffer.from(manifest), key).toString('base64') + '\n');
  const total = shards.reduce((n, s) => n + s.size, 0);
  console.log(
    `${shards.length} shards, ${(total / 1e6).toFixed(1)} MB, regulation ${REGULATION}` +
      (usageRegulation ? `, usage from ${usageRegulation}` : '') +
      ', signed',
  );
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
