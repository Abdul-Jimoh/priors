import { CoinGecko, NATIVE_SOL } from '../coingecko';
import { roleIn } from '../solana/creations';
import type { Rpc } from '../solana/rpc';
import { walkCreations } from '../solana/walker';
import type { ClusterDeps } from './cluster';
import { firstFunding, fundingDeps } from './funding';
import { hubDeps, hubProfile } from './hub';

/** Transactions read per linked wallet when counting its launches (Helius bills 10 credits per 100). */
export const LINKED_WALLET_TXS = 1000;

/** ClusterDeps over Helius and CoinGecko. */
export function clusterDeps(rpc: Rpc, cg: CoinGecko): ClusterDeps {
  const fd = fundingDeps(rpc, cg);
  const hd = hubDeps(rpc);
  return {
    funding: (w) => firstFunding(fd, w),
    hub: (w) => hubProfile(hd, w),
    paid: async (w, from, to) => {
      const r = await cg.walletTransfers(w, { direction: 'out', token: NATIVE_SOL, perPage: 300, from: String(from), to: String(to) });
      const payments = (r.data.data ?? []).map((d) => ({
        to: d.attributes.to_address,
        tx: d.attributes.tx_hash,
        at: Math.floor(Date.parse(d.attributes.block_timestamp) / 1000),
        sol: Number(d.attributes.amount ?? Number(d.attributes.amount_raw) / 1e9),
      }));
      return { payments, more: !!r.data.meta?.next_cursor, sources: [r.source] };
    },
    launches: async (w) => {
      const walk = await walkCreations(rpc, w, { maxTransactions: LINKED_WALLET_TXS });
      const partners = new Set<string>();
      for (const c of walk.creations) {
        if (c.creator === w && c.signer !== w) partners.add(c.signer);
        if (c.signer === w && c.creator !== w) partners.add(c.creator);
      }
      for (const c of walk.alongside) partners.add(c.creator);
      return { created: walk.creations.filter((c) => roleIn(c, w) === 'created').length, complete: walk.complete, partners: partners.size };
    },
  };
}
