# AGENTS.md

A map of this repository for any agent reading it: what lives where, how to run it, and which file, test or command backs each claim in the README.

## What it is

Priors is a Next.js web app.
- **Input:** a Solana token address (or a link containing one).
- **Steps:** it finds the wallet that launched the token, reads that wallet's transaction history (Solana RPC via Helius), and judges each other token the wallet launched with CoinGecko on-chain market data.
- **Interfaces:** a web page, an HTTP API and a Solana Action (Blink).
- **Optional:** a visitor can save a record's summary on Solana in a memo transaction signed by their own wallet.

## Setup and running

```bash
npm install
cp .env.example .env.local   # COINGECKO_API_KEY (Pro), SOLANA_RPC_URL (Helius); see .env.example
npm run dev                  # http://localhost:3000
```

Without the two keys, the pages render, but checks answer with a plain error. The tests below need no keys.

## History

The repository's full history starts on 5 Dec 2026 (`git log --reverse`). A shallow clone (`--depth 1`) shows a single commit holding everything; clone without `--depth` to see how it was built.

## Tests

| Command | What it runs | Expected |
|---|---|---|
| `npm test` | Vitest over `test/unit`. Offline, replaying recorded real data in `test/fixtures` | 24 files, 299 tests pass |
| `npm run typecheck` | `tsc` over the app and `scripts/` | no errors |
| `npx next build` | production build | every route compiles |
| `npm run test:live` | `test/live`: real CoinGecko and RPC calls | needs both keys, and uses paid API credits |

## Where things live

| Path | What it is |
|---|---|
| `src/lib/check.ts` | One check from start to finish: deployer, history, record, links |
| `src/lib/checks.ts` | The run queue: one run per address, at most `MAX_RUNNING` (3) at once, results stored for `RESULT_TTL_MS` (30 min), NDJSON stream |
| `src/lib/deployer.ts` | Finds who launched a token: the creation transaction on chain, cross-checked with CoinGecko's `developer_address` |
| `src/lib/solana/creations.ts` | Decodes creation instructions: pump.fun, Meteora DBC, Raydium LaunchLab, SPL `InitializeMint` |
| `src/lib/solana/walker.ts`, `history.ts`, `rpc.ts` | Reads a wallet's history (Helius `getTransactionsForAddress`), up to `MAX_HISTORY_TXS` (10,000, in `src/lib/limits.ts`) |
| `src/lib/fates/classify.ts`, `market.ts` | The written rules (`RULES`) that give each token one outcome, and the CoinGecko market history they read |
| `src/lib/record.ts` | Counts outcomes and writes the record's plain-language summary |
| `src/lib/links/` | Tied wallets: first funder (`funding.ts`), the hub stop rule (`hub.ts`), the cluster (`cluster.ts`) |
| `src/lib/coingecko.ts` | CoinGecko Pro client (official SDK), cached and rate-limited; every call is recorded as a source |
| `src/lib/cache.ts`, `limiter.ts` | libSQL/SQLite cache (Turso in production), token-bucket rate limiter |
| `src/lib/holdings.ts` | Wallet holdings: `getTokenAccountsByOwner` (both token programs), and CoinGecko prices ordered by `liquidUsd` |
| `src/lib/admission.ts` | Limits on new checks (`src/lib/limits.ts`): per visitor per hour (by a hash of the IP), per day for the site, counted in the shared store; the queue holds at most `MAX_WAITING` |
| `src/lib/blink.ts` | The Solana Action responses (spec v2.4) |
| `src/lib/blinkClient.ts`, `src/app/blink/` | The `/blink` page: draws the Action's cards from its live API, and posts only to Priors' own `/api/actions/` paths |
| `src/lib/memo.ts` | The save-on-Solana memo: its text, and the unsigned legacy transaction (one SPL Memo v2 instruction) |
| `src/app/api/` | Routes: `check/[address]` (NDJSON), `holdings/[wallet]`, `pool/[address]`, `actions/check`, `actions/save`, `actions/saved`, `actions/open`; plus `src/app/actions.json` and the `/blink` page |
| `src/app/check/[address]/` | The record page (`CheckView`, `Record`, `Ties`, `Share`, `SaveOnSolana`) and its share image. A wallet address here gives that wallet's own launch record. |
| `src/lib/input.ts` | Reads the address out of what was pasted: a bare address, or a pump.fun, Jupiter, Birdeye, GeckoTerminal, Solscan or Solana Explorer link |
| `src/lib/pool.ts`, `src/app/api/pool/` | A pasted pool link (DexScreener, GeckoTerminal, Photon): CoinGecko's pool data names the token it trades (`test/unit/pool.test.ts`) |
| `src/components/useWallets.ts`, `ConnectWallet.tsx` | Finds Solana wallets through the wallet standard. Connecting reads the address only; `SaveOnSolana` uses `solana:signAndSendTransaction` |
| `src/app/wallet/`, `how-it-works/`, `developers/` | The other pages |
| `src/data/hero-record.json` | A real record saved by `scripts/hero-snapshot.ts`, drawn on the home page |
| `scripts/verify/`, `scripts/research/` | The measurements behind the rules. They make real API calls; their outputs are in `test/fixtures` |
| `test/fixtures/` | Recorded real transactions, CoinGecko responses, wallets and research samples, each dated |

## README claims and their evidence

| Claim | Evidence |
|---|---|
| The launcher is the creation transaction's signer, cross-checked with CoinGecko | `test/unit/deployer.test.ts`: "the on-chain creator, confirmed by CoinGecko"; "follows the chain when CoinGecko names a different developer, and says so" |
| Four launchpads' creation instructions are decoded from real transactions | `test/unit/creations.test.ts`: "every layout has a recorded real transaction"; fixtures in `test/fixtures/tx` |
| A launch counts only if the wallet signed or paid for it | `test/unit/creations.test.ts`: "pump.fun create_v2 naming another wallet that did not sign…" |
| Each token gets exactly one outcome by written rules | `src/lib/fates/classify.ts` (`RULES`); `test/unit/fates.test.ts`, `test/unit/record.test.ts` |
| A fall that recovered isn't counted as a fall | `test/unit/fates.test.ts`, fixture `test/fixtures/fates/recovered-CzLSujWB.json` |
| The tied-wallet trail stops at hubs and doesn't link strangers | `test/unit/cluster.test.ts`: "stops at a hub funder…"; "follows a real funder, does not tie together the hundreds of wallets it paid…" |
| Hub rule fitted on samples of 30, 42 and 44 wallets | `test/fixtures/funders/profiles-2026-12-05.json`, `cluster-sample-2026-12-06.json`, `cluster-sample-2026-12-07.json` |
| First funder: CoinGecko and chain agreed in 25 of 25 | `test/fixtures/funders/cg-vs-helius-2026-12-06.json`, `summary` (`bothFound` 25, `sameFunder` 25) |
| 1,931 launches across 6 launchers, 2 named without signing; 40/40 sampled creators signed | `test/fixtures/research/signed-launches-2026-12-08.json`, `totals` |
| Airdropped tokens priced on empty markets sink in holdings | `test/unit/holdings.test.ts`: "orders by what its markets could pay…" (fixture `airdropped-EZX7c1hA.json`) |
| The Blink follows the Actions spec (CORS, version and chain headers) | `test/unit/blink.test.ts` |
| `/blink` reads every response type the Action sends, and follows no link outside Priors' own Action paths | `test/unit/blinkClient.test.ts` |
| The memo transaction is one Memo v2 instruction, paid and signed by the visitor, and fits in a transaction | `test/unit/memo.test.ts` (decoded and signed with `@solana/web3.js`); a real one on mainnet: `KoeJLRFT…TUq3u8` (13 Dec 2026, linked in the README; the wallet added its own compute-budget and safety instructions around the memo) |
| Saving never runs a check, and needs a record stored within 30 minutes | `test/unit/memo.test.ts`: "never runs a check…" |
| The home page's field of dots is a real record (231 launches, 62 judged, 10 Dec 2026) | `src/data/hero-record.json`, produced by `scripts/hero-snapshot.ts` |
| Check times (9.6 s, 32 s) and the live record of 13 Dec (244 launches, 6,660 transactions, 38 of 60 fell within a day) | Measured by hand on the running app. Live data changes, so these can't be reproduced offline. |
| CoinGecko attribution wherever its data appears | `src/components/identity.tsx` (`CoinGeckoCredit`); logos in `public/brand/` are the brand-kit files, unmodified |

## Demo data

- **No accounts.** None are needed, and none are seeded.
- **Example tokens:** the four in the README (`src/app/page.tsx`, `EXAMPLES`) are real mainnet tokens.
- **Example wallets:** the three on `/wallet` (`src/app/wallet/page.tsx`, `EXAMPLES`). They are the launchers of Goatseus Maximus (`EZX7…xidY`), Gingy On Wheels (`Aqqy…16Pg`) and Marvel Coin (`CmG7…QMjc`, its on-chain creator; see `test/unit/deployer.test.ts`).

## Known limits

- **History cap.** At most 10,000 transactions of a launcher are read. When the cap is hit, the record covers one unbroken stretch from the newest transaction back (`readSince`), a little over half the cap, and says so; launches before it aren't counted (`test/unit/walker.test.ts`).
- **Judging cap.** 60 launches are judged per check (`MAX_JUDGED`); older ones are counted, not judged.
- **Unlisted tokens.** Tokens CoinGecko doesn't list show as "No trading data".
- **Launchpads.** Only the four listed launchpads are decoded.
- **Hub rule.** It's fitted on samples and errs toward stopping.
- **Unusual co-signers.** Signers that a transaction doesn't create (a nonce authority, a session key, a multisig) can appear as "launched together" ties. Gasless relayers paying for launches are marked "signed for another wallet".
- **Per-instance state.** The queue, shared runs and the 3-run limit apply per server instance. The limits on new checks are counted in the shared store, approximately (read, then write).
- **New-check limits.** 15 new checks per visitor per hour and 150 per day for the site; stored results, running checks and the README's example tokens and wallets (`EXAMPLE_INPUTS`) don't count (`test/unit/admission.test.ts`).

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
