import { base58Decode, base58Encode, toHex } from './base58';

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
export interface Layout {
  launchpad: Launchpad;
  name: string;
  disc: string;
  mint: number;
  /** Account index of the creator, or 'args' when the program records the creator in the instruction data. */
  creator: number | 'args';
  /** Account index of the wallet that signed the launch, kept as evidence. */
  signer: number;
}

export const LAYOUTS: Record<string, Layout[]> = {
  // pump.fun takes the creator as an argument (name, symbol, uri, creator); its CreateEvent and UI use that value.
  // The signing `user` can differ: in fixture 34qfRsyV a different wallet signed for the creator.
  // Launches from before the argument existed (fixture yENJ1xym, March 2024) carry only name, symbol, uri;
  // their CreateEvent has no creator and the signing user is the launcher.
  [PROGRAMS.pumpfun]: [
    { launchpad: 'pump.fun', name: 'create', disc: '181ec828051c0777', mint: 0, creator: 'args', signer: 7 },
    { launchpad: 'pump.fun', name: 'create_v2', disc: 'd6904cec5f8b31b4', mint: 0, creator: 'args', signer: 5 },
  ],
  [PROGRAMS.meteoraDbc]: [
    { launchpad: 'meteora-dbc', name: 'initialize_virtual_pool_with_spl_token', disc: '8c55d7b06636684f', mint: 3, creator: 2, signer: 2 },
    { launchpad: 'meteora-dbc', name: 'initialize_virtual_pool_with_token2022', disc: 'a976334e916edc9b', mint: 3, creator: 2, signer: 2 },
  ],
  [PROGRAMS.raydiumLaunchlab]: [
    { launchpad: 'raydium-launchlab', name: 'initialize', disc: 'afaf6d1f0d989bed', mint: 6, creator: 1, signer: 0 },
    { launchpad: 'raydium-launchlab', name: 'initialize_v2', disc: '4399af27da102620', mint: 6, creator: 1, signer: 0 },
    { launchpad: 'raydium-launchlab', name: 'initialize_with_token_2022', disc: '25be7ede2c9aab11', mint: 6, creator: 1, signer: 0 },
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
  /** The wallet that signed the launch instruction (can differ from the creator). */
  signer: string;
  /**
   * Every wallet that signed the transaction, when the transaction says (parsed account keys); else undefined. Accounts
   * the transaction itself creates are left out (the new mint, or any other fresh keypair): such a keypair signs only
   * so its account can be made, and it is not a wallet.
   */
  signers?: string[];
  /** Plain SPL mints only: the mint authority and decimals set at creation. */
  mintAuthority?: string | null;
  decimals?: number;
}

/** The parts of a jsonParsed getTransaction result this parser reads. */
export interface ParsedTx {
  blockTime?: number | null;
  meta: { err: unknown; innerInstructions?: { instructions: ParsedIx[] }[] | null } | null;
  transaction: {
    signatures: string[];
    message: { accountKeys: ({ pubkey: string; signer?: boolean } | string)[]; instructions: ParsedIx[] };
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

/** pump.fun create/create_v2 data: discriminator, then borsh name, symbol, uri (u32 length + bytes), then creator. */
export function pumpCreatorArg(data: Uint8Array): string | null {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let o = 8;
  for (let i = 0; i < 3; i++) {
    if (o + 4 > data.length) return null;
    const n = view.getUint32(o, true);
    o += 4 + n;
  }
  if (o + 32 > data.length) return null;
  return base58Encode(data.subarray(o, o + 32));
}

function matchLaunchpad(ix: ParsedIx) {
  const layouts = LAYOUTS[ix.programId];
  if (!layouts || !ix.data || !ix.accounts) return null;
  let bytes: Uint8Array;
  try {
    bytes = base58Decode(ix.data);
  } catch {
    return null;
  }
  const head = toHex(bytes.subarray(0, 8));
  const l = layouts.find((x) => x.disc === head);
  if (!l) return null;
  const mint = ix.accounts[l.mint];
  const signer = ix.accounts[l.signer];
  const creator = l.creator === 'args' ? (pumpCreatorArg(bytes) ?? signer) : ix.accounts[l.creator];
  if (!mint || !creator || !signer) return null;
  return { l, mint, creator, signer };
}

/**
 * Every token creation in one transaction: launchpad creations (top-level or called from another program)
 * and plain SPL / Token-2022 mints that no launchpad instruction accounts for. Failed transactions create nothing.
 */
export function parseCreations(tx: ParsedTx): Creation[] {
  if (!tx.meta || tx.meta.err) return [];
  const signature = tx.transaction.signatures[0];
  const keys = tx.transaction.message.accountKeys;
  const feePayer = key(keys[0]);
  const blockTime = tx.blockTime ?? null;
  // Parsed account keys say which accounts signed; plain string keys do not.
  const signed = keys.every((k) => typeof k === 'object' && typeof k.signer === 'boolean')
    ? keys.filter((k) => (k as { signer: boolean }).signer).map(key)
    : undefined;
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
    out.push({ mint: m.mint, creator: m.creator, signer: m.signer, launchpad: m.l.launchpad, instruction: m.l.name, signature, blockTime, feePayer });
  }
  for (const ix of all) {
    if (ix.program !== 'spl-token' && ix.program !== 'spl-token-2022') continue;
    const p = typeof ix.parsed === 'object' ? ix.parsed : undefined;
    if (p?.type !== 'initializeMint' && p?.type !== 'initializeMint2') continue;
    const mint = String(p.info?.mint ?? '');
    if (!mint || seen.has(mint)) continue;
    seen.add(mint);
    const mintAuthority = (p.info?.mintAuthority as string | undefined) ?? null;
    const decimals = Number(p.info?.decimals ?? NaN);
    out.push({ mint, creator: feePayer, signer: feePayer, launchpad: 'spl-token', instruction: p.type, signature, blockTime, feePayer, mintAuthority, decimals });
  }
  if (!signed) return out;
  const created = new Set(out.map((c) => c.mint));
  for (const ix of all) {
    const p = typeof ix.parsed === 'object' ? ix.parsed : undefined;
    if (ix.program === 'system' && (p?.type === 'createAccount' || p?.type === 'createAccountWithSeed') && p.info?.newAccount) created.add(String(p.info.newAccount));
  }
  const signers = signed.filter((w) => !created.has(w));
  return out.map((c) => ({ ...c, signers }));
}

/**
 * Creations in a transaction that belong to `wallet`.
 * Launchpads: the wallet is the creator the launchpad records, or it signed the launch instruction or paid for it. A
 * launcher can sign and name a throwaway wallet as creator; crediting the signer keeps that launch on the record that
 * made it. A wallet that only co-signed (a buyer bundled into someone's launch) did not launch it.
 * (The named creator often never appears in the transaction, so its own history would not show the launch.)
 * Plain mints: the wallet both paid for the mint and holds its mint authority, and the token has decimals.
 * Paying alone also matches pool shares, position tokens and mints made for others; holding the authority alone
 * can be assigned by anyone; whole-number tokens are NFTs. None of those is a token launch.
 */
export function creationsBy(tx: ParsedTx, wallet: string): Creation[] {
  return parseCreations(tx).filter((c) =>
    c.launchpad === 'spl-token'
      ? c.feePayer === wallet && c.mintAuthority === wallet && (c.decimals ?? 0) > 0
      : c.creator === wallet || launchedFor(c, wallet),
  );
}

/**
 * How `wallet` took part in a launch it is credited with. A wallet created a launch only if it signed or paid for it:
 * a launchpad lets anyone name any wallet as creator, so being named alone ('named-by-another-wallet') proves nothing,
 * and counting it would let anyone fill a stranger's record with dead tokens. Measured 2026-12-08 over 1,931 launches
 * crediting six deployers (two read only in their latest 10,300 transactions, so the total moves over time), 2 were
 * such launches (strangers' tokens naming GOAT's deployer EZX7c1hA…, per test/fixtures/deployer/goat-CzLSujWB.json); in 40
 * sampled fresh tokens the named creator always signed
 * (test/fixtures/research/signed-launches-2026-12-08.json, from scripts/research/signed-launches.ts).
 */
export function roleIn(c: Creation, wallet: string): 'created' | 'signed-for-another-wallet' | 'named-by-another-wallet' | null {
  if (c.creator === wallet) return signedBy(c, wallet) ? 'created' : 'named-by-another-wallet';
  if (launchedFor(c, wallet)) return 'signed-for-another-wallet';
  return null;
}

/**
 * Whether `wallet` signed the transaction behind a launch: it is the launch instruction's signer or the fee payer (both
 * always sign), or it is on the transaction's own list of signers (absent in older stored walks).
 */
export function signedBy(c: Creation, wallet: string): boolean {
  // The instruction signer and the fee payer always sign, whatever the signer list says.
  return launchedFor(c, wallet) || (c.signers?.includes(wallet) ?? false);
}

/** Whether `wallet` carried out a launch: it signed the launch instruction or paid for the transaction. */
export function launchedFor(c: Creation, wallet: string): boolean {
  return c.signer === wallet || c.feePayer === wallet;
}
