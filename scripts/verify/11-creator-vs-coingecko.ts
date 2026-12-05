// For each creation fixture: which instruction account equals CoinGecko's developer_address for the mint?
import { readdirSync, readFileSync } from 'node:fs';
import { cg } from './cg.ts';
const P = new Set(['6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P', 'dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN', 'LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj']);
for (const f of readdirSync('test/fixtures/tx').filter((x) => x.startsWith('create-'))) {
  const { tx } = JSON.parse(readFileSync(`test/fixtures/tx/${f}`, 'utf8'));
  const inner = (tx.meta.innerInstructions ?? []).flatMap((x: any) => x.instructions);
  const mint = inner.find((i: any) => /initializeMint/.test(i.parsed?.type ?? ''))?.parsed.info.mint;
  const ix = tx.transaction.message.instructions.find((i: any) => P.has(i.programId));
  const info = await cg(`/onchain/networks/solana/tokens/${mint}/info`);
  const dev = info.body?.data?.attributes?.developer_address ?? null;
  const at = dev ? ix.accounts.map((a: string, i: number) => (a === dev ? i : -1)).filter((i: number) => i >= 0) : [];
  console.log(f.padEnd(52), 'cg', info.status, 'dev', dev?.slice(0, 8) ?? null, 'at accounts', JSON.stringify(at), 'feePayer==dev', tx.transaction.message.accountKeys[0].pubkey === dev);
}
