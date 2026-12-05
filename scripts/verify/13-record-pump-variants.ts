// Record pump.fun launches the parser must handle: the old create layout without a creator argument (2024),
// and a create_v2 whose creator argument differs from the signing user (account 5).
import { createHash } from 'node:crypto';
import { readdirSync, writeFileSync } from 'node:fs';
import { rpc } from './rpc.ts';
const disc = (n: string) => createHash('sha256').update('global:' + n).digest().subarray(0, 8).toString('hex');
const A = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const bytes = (s: string) => { let n = 0n; for (const c of s) n = n * 58n + BigInt(A.indexOf(c)); let h = n.toString(16); if (h.length % 2) h = '0' + h; return Buffer.from(h, 'hex'); };
const enc = (b: Buffer) => { let n = BigInt('0x' + (b.toString('hex') || '0')); let s = ''; while (n > 0n) { s = A[Number(n % 58n)] + s; n /= 58n; } for (const x of b) { if (x) break; s = '1' + s; } return s; };
const PUMP = '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P';
/** Bytes left after discriminator + 3 borsh strings. */
function afterStrings(d: Buffer) { let o = 8; for (let i = 0; i < 3; i++) o += 4 + d.readUInt32LE(o); return { o, rest: d.length - o }; }

const have = readdirSync('test/fixtures/tx');
const targets = [
  { file: 'pump-fun-create-noarg', ix: 'create', dates: ['2024-03-15', '2024-06-01', '2024-09-01', '2024-12-01', '2025-03-01'],
    match: (d: Buffer) => afterStrings(d).rest === 0 },
  { file: 'pump-fun-create-v2-other-creator', ix: 'create_v2', dates: ['2026-12-04', '2026-11-20', '2026-10-01'],
    match: (d: Buffer, accts: string[]) => { const { o } = afterStrings(d); return enc(d.subarray(o, o + 32)) !== accts[5]; } },
];
for (const t of targets) {
  if (have.some((f) => f.startsWith(`create-${t.file}-`))) { console.log(t.file, 'already recorded'); continue; }
  const want = disc(t.ix); let done = false;
  for (const day of t.dates) {
    const gte = Date.parse(day) / 1000; let token: string | undefined;
    for (let page = 0; page < 30 && !done; page++) {
      const r: any = await rpc('getTransactionsForAddress', [PUMP, { transactionDetails: 'full', encoding: 'jsonParsed', maxSupportedTransactionVersion: 1, limit: 100, sortOrder: 'asc', paginationToken: token, filters: { status: 'succeeded', blockTime: { gte, lt: gte + 86400 } } }]);
      for (const tx of r.data) {
        const ix = tx.transaction.message.instructions.find((i: any) => i.programId === PUMP && i.data && bytes(i.data).subarray(0, 8).toString('hex') === want);
        if (!ix) continue;
        let ok = false; try { ok = t.match(bytes(ix.data), ix.accounts); } catch {}
        if (!ok) continue;
        const sig = tx.transaction.signatures[0];
        const full: any = await rpc('getTransaction', [sig, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 1 }]);
        const out = `test/fixtures/tx/create-${t.file}-${sig.slice(0, 8)}.json`;
        writeFileSync(out, JSON.stringify({ dex: 'pump-fun', instruction: t.ix, signature: sig, tx: full }, null, 1));
        console.log(t.file, day, '->', out); done = true; break;
      }
      token = r.paginationToken; if (!token) break;
    }
    if (done) break;
    console.log(t.file, 'none on', day);
  }
}
