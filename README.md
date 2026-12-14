# Priors

**Who's behind this token, and what happened to their other tokens?**

Paste a Solana token. Priors finds the wallet that launched it and reads that wallet's history from the blockchain. It then shows what happened to every other token the same wallet launched, judged with CoinGecko market data by written rules.

Priors doesn't score how a token looks today. It shows what its launcher actually did before: *"This wallet launched 244 tokens. 38 of the 60 most recent fell 90% within a day."*

Built for the CoinGecko API × Superteam "Long Tail" hackathon (Consumer Apps track). The project was started during the hackathon: the first commit is from 5 Dec 2026.

## Try it

**Live:** https://thepriors.site. There's no sign-up, and no wallet is needed.

**Demo video (2:51):** https://youtu.be/48tvD4zG-14

Paste a token address, or a link to its page on pump.fun, Jupiter, Birdeye, GeckoTerminal, Solscan or Solana Explorer. A DexScreener or other pool link works too: Priors asks CoinGecko which token the pool trades. Or open one of these real tokens. Each shows a different case:

| Token | What it shows |
|---|---|
| [Gingy On Wheels](https://thepriors.site/check/9vxvQnC42JPYTqchj6YCucRQ1qE5LymRK41F6z2Jpump) | A launcher with more than 200 tokens behind it |
| [Goatseus Maximus](https://thepriors.site/check/CzLSujWBLFsSjncfkh59rUFqvafWcY5tzedWJSuypump) | A famous token: what else did its launcher make? |
| [Marvel Coin](https://thepriors.site/check/GgPYBUQZKYGkbuy5KwcGgEqn8SzJDPLqWB1f4tgfpump) | A launcher tied to other wallets |
| [Fartcoin](https://thepriors.site/check/9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump) | A very busy wallet, and how much of it Priors could read |

- **Check what a wallet holds:** on [/wallet](https://thepriors.site/wallet), paste an address, connect your wallet, or try a real example. One example is [Goatseus Maximus's launcher](https://thepriors.site/wallet/EZX7c1hARBCiVTY62EJLEPwVsUaZWhmvKkuW3nxexidY), which holds 463 tokens, many of them airdropped. Checking holdings never asks for a signature.
- **A wallet's own launch record:** paste a wallet address instead of a token, for example [Gingy On Wheels's launcher](https://thepriors.site/check/AqqyVxcy26YKrgi8xNzytxJ5ritCyVgpgpDgyD2A16Pg).
- **As a Blink:** [try the Blink card](https://thepriors.site/blink). The page draws the Priors Action's cards from its live API, as a Blink viewer does. On X itself, Blink cards appear only for Actions approved in Dialect's registry, and Dialect's viewer and registry were down when last checked (13 Dec 2026). So for now the Blink is used from the web; shared `thepriors.site/check/…` links already map to the Action through `actions.json`, so the cards can appear on X once a registry is back.
- **Save a record on Solana (optional):** at the bottom of any record, or in the Blink after a check. Your wallet signs a memo transaction and pays the network fee.
- **First check of a token:** most take from a few seconds to about a minute; a launcher with a very long history can take two or three. The page shows each step as it happens. Results are then saved for 30 minutes, so opening the same record again is instant.

**Run it locally:**

```bash
git clone https://github.com/Abdul-Jimoh/priors && cd priors
npm install
cp .env.example .env.local   # add a CoinGecko Pro API key and a Helius RPC URL
npm run dev                  # http://localhost:3000
npm test                     # 299 offline tests over recorded real data; no keys needed
```

## Screenshots

| | |
|---|---|
| ![Home page: the search box beside a field of dots, one per token a real launcher made, grouped by what happened to each](docs/screenshots/home.png) | ![A token's record: its name, the wallet that launched it, and what happened to this token](docs/screenshots/record.png) |
| ![The launcher's record: 244 tokens launched, 38 of the 60 most recent fell 90% within a day](docs/screenshots/record-summary.png) | ![A wallet's holdings, valued with CoinGecko prices, each with a "Who launched it?" button](docs/screenshots/holdings.png) |

## The problem

Anyone can launch a Solana token in a minute, and the same wallet can launch hundreds of them. A buyer looking at a new token sees a name, a picture and a price chart. They don't see that the wallet behind it has done this many times before.

Here's a real case. On 10 Dec 2026, the wallet that launched the token "Gingy On Wheels" (`9vxv…pump`) had launched **231 tokens**. Priors judged its 62 newest:
- 38 fell 90% or more within a day;
- 20 never took off;
- 2 faded;
- 2 were too new to judge.

Gingy On Wheels itself fell 90% within two minutes of launch. All of this is public on Solana, but it's spread across thousands of transactions that no buyer is going to read.

It's common. Solidus Labs' 2025 report on Solana found that about 98.6% of tokens launched on pump.fun showed rug-pull or pump-and-dump patterns ([Solidus Labs](https://www.soliduslabs.com/reports/solana-rug-pulls-pump-dumps-crypto-compliance), [CoinDesk](https://www.coindesk.com/business/2025/05/07/98-of-tokens-on-pump-fun-have-been-rug-pulls-or-an-act-of-fraud-new-report-says)).

## Why this solution

The most useful fact about a new token is often what its launcher did before. That fact lives in two places:
- Solana holds every launch the wallet ever made.
- CoinGecko holds the market history of each of those tokens.

Priors joins the two and answers one question in plain words: *what happened to this wallet's other tokens?*

It states facts about wallets, never labels about people:
- It doesn't call anyone a scammer.
- It doesn't guess who owns a wallet.
- It says what it couldn't read.

The same written rules judge every token, so anyone can check a result.

## What was built

- **Token record** (`/check/<token>`). It accepts a token address or a link to the token's page, and it shows each step live while the check runs. The record contains:
  - **the token:** its name, picture and holders, whether more can be minted or balances frozen, and how much the developer holds;
  - **the launcher:** the wallet that launched the token, with the launch transaction, and the outcome of this token itself;
  - **the summary:** the launcher's record in plain words, an outcome bar and four key numbers;
  - **the judged launches** (the 60 newest old enough to judge) as cards, each with its outcome and the reason for it, filterable by outcome; older launches are counted, and ones too new to tell are folded into one line;
  - **tied wallets:** wallets tied to the launcher by money or shared launches, drawn as a map, each tie with the transaction that proves it, stopping at exchanges;
  - **"How we worked this out":** every step and every CoinGecko request behind the answer;
  - **sharing:** a share card (copy link, post on X, download the image) and the optional save on Solana.
- **Wallet record** (`/check/<wallet>`). Paste a wallet instead of a token to see its own launch record. Every tied wallet has a "Look up this wallet" link.
- **Wallet holdings** (`/wallet/<address>`). Paste an address, connect a wallet (read-only), or pick a real example. The page lists the tokens the wallet holds, valued by CoinGecko and ordered by what their markets could actually pay, so an airdropped token "worth" millions on an empty market sinks to the bottom. Each token has a one-tap "Who launched it?".
- **Blink (Solana Action).** The same check inside X or any Blink-aware wallet, and on [/blink](https://thepriors.site/blink). The button runs the check and returns the record's summary as the next card. Checking needs no signature.
- **Save this record on Solana.** This is optional and available on the record page and in the Blink. Your own wallet signs a memo transaction that writes the record's summary on chain: what was checked, the launcher, the outcome counts, when, and a link back. You pay only the network fee, and Priors holds no keys.
- **HTTP API.** It streams a check's progress and result as NDJSON, serves wallet holdings, and backs the Action. See [/developers](https://thepriors.site/developers).
- **[How it works](https://thepriors.site/how-it-works).** Every rule and threshold, written out, plus what Priors can't tell you.

## How it was built

A check runs in five steps. The page shows each one live.

1. **Find who launched it.** Priors reads the token's first transactions and finds the one that created it. That transaction names the creator wallet, which must also have signed it. Priors cross-checks it against CoinGecko's listed developer and says when the two disagree.
2. **Read the launcher's history.** Priors reads the wallet's transactions, up to 10,000 of them. It picks out every token launch the wallet signed or paid for.
3. **Judge each past token.** Each of the 60 newest launches old enough to judge gets exactly one outcome, from its CoinGecko pools, price candles and liquidity events. The outcomes are: fell within a day, liquidity removed, never took off, faded, far below its peak, still trading, too new, or no trading data.
4. **Find tied wallets.** Priors follows who sent the launcher its first SOL, and which wallets signed launches with it. The trail stops at exchanges and other busy hubs, so strangers aren't linked together.
5. **Save and stream.** Results are saved for 30 minutes in SQLite (libSQL, or Turso in production), so nobody waits twice. Checks for the same token share one run, and requests stay inside CoinGecko's rate limit.

**Stack:**
- Next.js 16 and TypeScript;
- the official `@coingecko/coingecko-typescript` SDK;
- Solana JSON-RPC through Helius;
- libSQL for the cache;
- Vitest for the tests;
- GSAP, Lenis and WebGL for the interface.

### How CoinGecko API is used

CoinGecko's on-chain (GeckoTerminal) data on the Pro API drives every judgement Priors makes:

| Endpoint | Used for |
|---|---|
| `/onchain/networks/solana/tokens/{address}/info` | The token's name, picture, holders, mint and freeze authority, developer address and developer holding, shown at the top of a record. The developer address is also cross-checked against the chain. |
| `/onchain/networks/solana/tokens/{address}/pools` | Every past token's pools, to find where it traded. |
| `/onchain/networks/solana/pools/{pool}/ohlcv/minute` and `/hour` | Price and volume candles that decide each outcome. Minute candles cover the first day (did it fall 90% within a day?) and hour candles cover its life (is it still trading, and how far below its peak?). |
| `/onchain/networks/solana/pools/{pool}/liquidity_events` | Liquidity added and removed, for the "liquidity removed" outcome. |
| `/onchain/networks/solana/tokens/multi/{addresses}` | Names, pictures, prices and pool reserves, used for wallet holdings and the token cards. |
| `/onchain/networks/solana/wallets/{wallet}/transfers` | The launcher's first incoming SOL, which leads to its funder for the tied-wallets map. |
| `/onchain/networks/solana/pools/{address}` | The token a pasted pool link trades (a DexScreener or GeckoTerminal pool page). |

Every record lists the exact CoinGecko requests behind it, under "How we worked this out". The credit "Data powered by CoinGecko" appears with CoinGecko's official logo wherever its data is shown.

### How Solana is used

- **On-chain history.** Helius's `getTransactionsForAddress` reads token and wallet histories. Priors decodes the creation instructions of four launchers:
  - pump.fun (`6EF8rr…`);
  - Meteora Dynamic Bonding Curve (`dbcij3…`);
  - Raydium LaunchLab (`LanMV9…`);
  - plain SPL Token `InitializeMint`.

  It checks each transaction's signers, so a launch counts against a wallet only if that wallet signed it or paid for it.
- **Wallet holdings.** `getTokenAccountsByOwner` reads balances across both token programs (SPL Token and Token-2022).
- **Wallet connect.** It's read-only on the wallet page: it asks Phantom, Solflare or Backpack for the public address only.
- **Saving a record on chain.** One SPL Memo v2 instruction carries the record's summary (`src/lib/memo.ts`), and the visitor's wallet pays for it and signs it. On the site, it's signed through the wallet standard (`solana:signAndSendTransaction`). In the Blink, it's an Action `transaction` response, followed by a closing card that links the transaction.
- **Solana Actions / Blinks.** These follow spec v2.4. The routes are `/api/actions/check`, `/api/actions/check/{address}`, and `/api/actions/save/{address}` for the optional memo. `/actions.json` maps shared `/check/*` links to the Action.
- **Evidence.** Every launch, tie and funding link opens the actual transaction on Solana Explorer.

## Results

Real numbers from building and testing Priors, misses included.

- **299 offline tests** run over recorded real data: Solana transactions, CoinGecko responses and wallets. They need no keys (`npm test`). The memo transaction is built by hand, then decoded and signed in tests with Solana's own `@solana/web3.js`.
- **A real record, checked live on 13 Dec 2026:**
  - wallet `AqqyVx…16Pg` had launched 244 tokens;
  - Priors read its whole history (6,660 transactions);
  - 38 of the 60 most recent judged tokens fell 90% within a day, and 20 never took off.
- **Check times**, measured on the development build on 9 Dec 2026: Goatseus Maximus took 9.6 s and Gingy On Wheels took 32 s. A launcher with a long history can take two or three minutes.
- **Signed launches.** Across 6 launchers and 1,931 launches, only 2 named a wallet that didn't sign. In a sample of 40 tokens, every creator signed its own launch. Data: `test/fixtures/research/signed-launches-2026-12-08.json`.
- **Funders.** Where both sources found one, the first funder from CoinGecko's transfers matched the one read from the chain in 25 of 25 wallets.
- **Saved on Solana, for real.** A record saved from the live site on 13 Dec 2026 is [this mainnet transaction](https://explorer.solana.com/tx/KoeJLRFT4cCEqTeXyEhVwFvWoNAhsYVJjaVjEXd7xPFpkvjK2t2qkjWYXGf8zBp41mFXLdfePPYSMvSD7TUq3u8). Priors built one Memo v2 instruction holding the record's summary; the visitor's wallet signed and paid for it, adding its own compute-budget and safety instructions as wallets do.

**Misses and limits:**
- **Very busy wallets** hit the 10,000-transaction cap. Their record then covers one unbroken stretch of the latest transactions (a little over half the cap), says how far back it reaches, and doesn't count older launches. Fartcoin's launcher is one.
- **Unlisted tokens can't be judged.** A token CoinGecko doesn't list shows as "No trading data". In early checks (run by hand with `scripts/verify/01-key-and-developer.ts`, output not kept), 2 of 10 brand-new tokens had no developer address on CoinGecko yet.
- **The trades endpoint** returned data for only 2 of 20 dead tokens in a hand-run check (`scripts/verify/04-dead-tokens.ts`, output not kept), because it covers recent trades only. Outcomes therefore come from candles and pool data instead.
- **Hub rule.** The rule that stops at exchanges and other hubs was fitted on samples of 30, 42 and 44 real wallets. It errs toward stopping: a missed link only hides a tie, but a false link would tie strangers together.
- **Supported launchpads.** Only the four above are read. Tokens from other launchpads may show "launcher not found", or follow CoinGecko's listed developer.
- **One server at a time.** The queue, shared runs and the limit of three checks at once all apply per server instance.
- **Limits on new checks.** To keep API spending bounded, one visitor can start 15 new checks an hour and the site 150 a day. Records already checked still open, and the examples linked above never count against the limits.

Priors is research, not financial advice.

## Licence

[MIT](LICENSE)
