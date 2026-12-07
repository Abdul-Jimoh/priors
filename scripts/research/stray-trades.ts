// How stray trades after a token dies change "when did it stop trading". For each token given, checks its deployer
// (scripts use the same check as the site), then, for every judged launch, finds the last candle with any trade, and with at
// least $1, $10, $50 and $100 traded, and the median time from launch to that candle over the launches that have stopped.
// Usage: npx tsx scripts/research/stray-trades.ts <token> [...]
// Writes test/fixtures/research/stray-trades-<date>.json.
import { mkdirSync, writeFileSync } from 'node:fs';
import { openCache } from '../../src/lib/cache';
import { check, checkDeps } from '../../src/lib/check';
import { CoinGecko } from '../../src/lib/coingecko';
import { marketHistory } from '../../src/lib/fates/market';
import { STOPPED_QUIET_SECONDS } from '../../src/lib/record';
import { SolanaRpc } from '../../src/lib/solana/rpc';

try { process.loadEnvFile('.env.local'); } catch {}
const tokens = process.argv.slice(2);
if (!tokens.length) throw new Error('usage: npx tsx scripts/research/stray-trades.ts <token> [...]');
const cache = openCache();
const cg = new CoinGecko({ cache });
const deps = checkDeps(new SolanaRpc(), cg, cache);
const THRESHOLDS = [0, 1, 10, 50, 100];
const median = (a: number[]) => {
  const s = [...a].sort((x, y) => x - y);
  return s.length ? s[Math.floor((s.length - 1) / 2)] : null;
};

const deployers = [];
for (const token of tokens) {
  const r = await check(deps, token);
  const now = r.checkedAt;
  const judged = (r.record?.launches ?? []).filter((l) => l.fate && l.fate.fate !== 'too-new' && l.fate.fate !== 'not-tracked' && l.blockTime);
  const stoppedAfter: Record<number, number[]> = Object.fromEntries(THRESHOLDS.map((t) => [t, []]));
  const launches = [];
  for (const l of judged) {
    const h = await marketHistory(cg, l.mint, undefined, { launchedAt: l.blockTime });
    const candles = h.pools.flatMap((p) => [...p.minute, ...p.hour]);
    const lastOver: Record<number, number | null> = {};
    for (const t of THRESHOLDS) {
      const over = candles.filter((c) => (t === 0 ? c.volumeUsd > 0 : c.volumeUsd >= t));
      const last = over.length ? Math.max(...over.map((c) => c.t)) : null;
      lastOver[t] = last === null ? null : last - l.blockTime!;
      // The same "stopped" test as the record: nothing qualifying for a day, allowing a full hour for the candle.
      if (last !== null && now - (last + 3600) >= STOPPED_QUIET_SECONDS) stoppedAfter[t].push(Math.max(0, last + 60 - l.blockTime!));
    }
    const lastTraded = candles.filter((c) => c.volumeUsd > 0).sort((a, b) => b.t - a.t)[0];
    launches.push({ mint: l.mint, launchedAt: l.blockTime, fate: l.fate!.fate, secondsToLastCandleAtLeast: lastOver, lastTradedCandleUsd: lastTraded?.volumeUsd ?? null });
  }
  const summary = THRESHOLDS.map((t) => ({ atLeastUsd: t, stopped: stoppedAfter[t].length, medianSecondsToStop: median(stoppedAfter[t]) }));
  console.log(token.slice(0, 8), r.wallet?.slice(0, 8), summary.map((s) => `${s.atLeastUsd ? `at least $${s.atLeastUsd}` : 'any trade'}: ${s.stopped} stopped, median ${s.medianSecondsToStop}s`).join(' | '));
  deployers.push({ token, deployer: r.wallet, checkedAt: now, judged: judged.length, summary, launches });
}

const date = new Date().toISOString().slice(0, 10);
mkdirSync('test/fixtures/research', { recursive: true });
const file = `test/fixtures/research/stray-trades-${date}.json`;
writeFileSync(file, JSON.stringify({ measured: date, source: 'scripts/research/stray-trades.ts', thresholdsUsd: THRESHOLDS, note: '0 means any trade; the others mean a candle with at least that many USD traded', deployers }, null, 1) + '\n');
console.log('wrote', file);
