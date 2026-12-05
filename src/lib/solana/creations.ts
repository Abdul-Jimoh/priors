import { base58Decode, toHex } from './base58';

export const PROGRAMS = {
  pumpfun: '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P',
  meteoraDbc: 'dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN',
  raydiumLaunchlab: 'LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj',
} as const;

export type Launchpad = 'pump.fun' | 'meteora-dbc' | 'raydium-launchlab' | 'spl-token';

/**
 * Creation instructions we recognise: Anchor discriminator (sha256("global:<name>")[0..8], checked in tests)
 * and where the mint and the creator sit in the instruction's accounts.
 * Each layout was read from a real transaction in test/fixtures/tx; where CoinGecko knows the token,
 * the creator account equals CoinGecko's developer_address.
 */
export const LAYOUTS: Record<string, { launchpad: Launchpad; name: string; disc: string; mint: number; creator: number }[]> = {
  [PROGRAMS.pumpfun]: [
    { launchpad: 'pump.fun', name: 'create', disc: '181ec828051c0777', mint: 0, creator: 7 },
    { launchpad: 'pump.fun', name: 'create_v2', disc: 'd6904cec5f8b31b4', mint: 0, creator: 5 },
  ],
  [PROGRAMS.meteoraDbc]: [
    { launchpad: 'meteora-dbc', name: 'initialize_virtual_pool_with_spl_token', disc: '8c55d7b06636684f', mint: 3, creator: 2 },
    { launchpad: 'meteora-dbc', name: 'initialize_virtual_pool_with_token2022', disc: 'a976334e916edc9b', mint: 3, creator: 2 },
  ],
  [PROGRAMS.raydiumLaunchlab]: [
    { launchpad: 'raydium-launchlab', name: 'initialize', disc: 'afaf6d1f0d989bed', mint: 6, creator: 1 },
    { launchpad: 'raydium-launchlab', name: 'initialize_v2', disc: '4399af27da102620', mint: 6, creator: 1 },
    { launchpad: 'raydium-launchlab', name: 'initialize_with_token_2022', disc: '25be7ede2c9aab11', mint: 6, creator: 1 },
  ],
};

export interface Creation {
  mint: string;
  creator: string;
  launchpad: Launchpad;
  instruction: string;
  signature: string;
  blockTime: number | null;
  feePayer: string;
  /** Plain SPL mints only: the mint authority set at creation. */
  mintAuthority?: string | null;
}

/** The parts of a jsonParsed getTransaction result this parser reads. */
export interface ParsedTx {
  blockTime?: number | null;
  meta: { err: unknown; innerInstructions?: { instructions: ParsedIx[] }[] | null } | null;
  transaction: {
    signatures: string[];
    message: { accountKeys: ({ pubkey: string } | string)[]; instructions: ParsedIx[] };
  };
}

export interface ParsedIx {
  programId: string;
  accounts?: string[];
  data?: string;
  program?: string;
  parsed?: { type?: string; info?: Record<string, unknown> } | string;
}

function key(k: { pubkey: string } | string): string {
  return typeof k === 'string' ? k : k.pubkey;
}

function matchLaunchpad(ix: ParsedIx) {
  const layouts = LAYOUTS[ix.programId];
  if (!layouts || !ix.data || !ix.accounts) return null;
  let head: string;
  try {
    head = toHex(base58Decode(ix.data).subarray(0, 8));
  } catch {
    return null;
  }
  const l = layouts.find((x) => x.disc === head);
  if (!l) return null;
  const mint = ix.accounts[l.mint];
  const creator = ix.accounts[l.creator];
  if (!mint || !creator) return null;
  return { l, mint, creator };
}

/**
 * Every token creation in one transaction: launchpad creations (top-level or called from another program)
 * and plain SPL / Token-2022 mints that no launchpad instruction accounts for. Failed transactions create nothing.
 */
export function parseCreations(tx: ParsedTx): Creation[] {
  if (!tx.meta || tx.meta.err) return [];
  const signature = tx.transaction.signatures[0];
  const feePayer = key(tx.transaction.message.accountKeys[0]);
  const blockTime = tx.blockTime ?? null;
  const all = [
    ...tx.transaction.message.instructions,
    ...(tx.meta.innerInstructions ?? []).flatMap((g) => g.instructions),
  ];

  const out: Creation[] = [];
  const seen = new Set<string>();
  for (const ix of all) {
    const m = matchLaunchpad(ix);
    if (!m || seen.has(m.mint)) continue;
    seen.add(m.mint);
    out.push({ mint: m.mint, creator: m.creator, launchpad: m.l.launchpad, instruction: m.l.name, signature, blockTime, feePayer });
  }
  for (const ix of all) {
    if (ix.program !== 'spl-token' && ix.program !== 'spl-token-2022') continue;
    const p = typeof ix.parsed === 'object' ? ix.parsed : undefined;
    if (p?.type !== 'initializeMint' && p?.type !== 'initializeMint2') continue;
    const mint = String(p.info?.mint ?? '');
    if (!mint || seen.has(mint)) continue;
    seen.add(mint);
    const mintAuthority = (p.info?.mintAuthority as string | undefined) ?? null;
    out.push({ mint, creator: feePayer, launchpad: 'spl-token', instruction: p.type, signature, blockTime, feePayer, mintAuthority });
  }
  return out;
}

/** Creations in a transaction that belong to `wallet`: it is the launchpad creator, or for a plain mint, the payer or mint authority. */
export function creationsBy(tx: ParsedTx, wallet: string): Creation[] {
  return parseCreations(tx).filter((c) =>
    c.launchpad === 'spl-token' ? c.feePayer === wallet || c.mintAuthority === wallet : c.creator === wallet,
  );
}
