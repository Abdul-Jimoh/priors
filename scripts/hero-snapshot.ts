// Save a compact snapshot of one real record for the home page's field of launches.
// Usage: npx tsx scripts/hero-snapshot.ts <token mint> [base url, default http://localhost:3000]
// Reads the check stream from a running Priors server and writes src/data/hero-record.json.
import { writeFileSync } from 'node:fs';

const [mint, base = 'http://localhost:3000'] = process.argv.slice(2);
if (!mint) throw new Error('usage: npx tsx scripts/hero-snapshot.ts <token mint> [base url]');
const text = await (await fetch(`${base}/api/check/${mint}`)).text();
const result = text.trim().split('\n').map((l) => JSON.parse(l)).find((e) => e.type === 'result')?.result;
if (!result?.record) throw new Error('no record in the stream');
const r = result.record;
const snapshot = {
  token: mint,
  wallet: r.wallet,
  checkedAt: result.checkedAt,
  created: r.created,
  judged: r.judged,
  // Whether the whole history was read; if not, the page says "found in the latest transactions" instead of "launched".
  complete: r.scan.complete,
  // Newest first, as the record lists them: launch time and fate (null when older than the judging budget).
  launches: r.launches.map((l: { blockTime: number | null; fate: { fate: string } | null; face?: { symbol?: string | null } | null }) => ({
    t: l.blockTime,
    f: l.fate?.fate ?? null,
    s: l.face?.symbol ?? null,
  })),
};
writeFileSync('src/data/hero-record.json', JSON.stringify(snapshot) + '\n');
console.log(`src/data/hero-record.json: ${snapshot.launches.length} launches, ${snapshot.launches.filter((l: { f: string | null }) => l.f).length} judged, checked ${new Date(result.checkedAt * (result.checkedAt < 1e12 ? 1000 : 1)).toISOString()}`);
