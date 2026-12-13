import type { Metadata } from 'next';
import Link from 'next/link';
import { DocNav } from '@/components/DocNav';
import { Words } from '@/components/Reveals';
import { MAX_RUNNING, RESULT_TTL_MS } from '@/lib/checks';
import { MAX_LISTED, MAX_PRICED } from '@/lib/holdings';
import { BLINK_WAIT_MS } from '@/lib/blink';
import styles from '../how-it-works/how.module.css';
import dev from './developers.module.css';

export const metadata: Metadata = {
  title: 'Developers',
  description: "Priors' HTTP API: stream a token's launcher record, read a wallet's holdings, or embed the check as a Solana Action (Blink).",
};

const EXAMPLE = 'CzLSujWBLFsSjncfkh59rUFqvafWcY5tzedWJSuypump';

const SECTIONS = [
  { id: 'check', label: 'Check a token or wallet' },
  { id: 'holdings', label: 'Wallet holdings' },
  { id: 'actions', label: 'Solana Action (Blink)' },
  { id: 'run', label: 'Run it yourself' },
];
const no = (id: string) => String(SECTIONS.findIndex((x) => x.id === id) + 1).padStart(2, '0');

export default function Developers() {
  return (
    <article className={`page ${styles.article}`}>
      <header className={styles.head}>
        <p className={styles.kicker} data-reveal data-intro>Developers</p>
        <h1 className={`display ${styles.title}`} data-reveal="words" data-intro>
          <Words text="The same checks, over HTTP." />
        </h1>
        <p className={styles.lede} data-reveal data-intro data-delay="0.3">
          Everything the site shows comes from these endpoints. No key is needed to call a running Priors; to run your own, you need a CoinGecko API key and a Solana RPC.
        </p>
      </header>

      <div className={styles.layout}>
      <DocNav items={SECTIONS} />
      <div className={styles.content}>

      <section id="check" className={styles.section}>
        <p className={styles.secNo}>{no('check')}</p>
        <h2>Check a token or wallet</h2>
        <div className={styles.body}>
          <pre className={dev.code}>GET /api/check/{'{address}'}</pre>
          <p>
            Streams newline-delimited JSON (application/x-ndjson), one event per line, while the check runs. The last line is the result or an
            error. The shape, with illustrative values:
          </p>
          <pre className={dev.code}>{`{"type":"queued","ahead":1}
{"type":"progress","progress":{"stage":"deployer"}}
{"type":"progress","progress":{"stage":"history","wallet":"…","transactions":2400,"launches":31}}
{"type":"progress","progress":{"stage":"fates","judged":12,"of":60}}
{"type":"progress","progress":{"stage":"links"}}
{"type":"result","cached":false,"result":{ "kind":"token", "wallet":"…", "deployer":{…}, "record":{…}, "cluster":{…}, "sources":[…] }}`}</pre>
          <ul className={styles.list}>
            <li><strong>One run per address.</strong> Anyone asking about an address that&apos;s already being checked joins that run and sees its progress so far.</li>
            <li><strong>Results are kept {RESULT_TTL_MS / 60_000} minutes.</strong> Asking again within that time returns the saved result at once, with cached: true.</li>
            <li><strong>{MAX_RUNNING} checks run at once</strong> per server; others queue and get queued events saying how many are ahead.</li>
            <li><strong>Errors</strong> arrive as {'{"type":"error","message":"…"}'} in plain words. A bad address gets HTTP 400 before anything runs.</li>
            <li><strong>Sources.</strong> result.sources lists every CoinGecko request behind the answer, once each, with when it was fetched.</li>
          </ul>
          <pre className={dev.code}>{`curl -N https://<host>/api/check/${EXAMPLE}`}</pre>
        </div>
      </section>

      <section id="holdings" className={styles.section}>
        <p className={styles.secNo}>{no('holdings')}</p>
        <h2>Wallet holdings</h2>
        <div className={styles.body}>
          <pre className={dev.code}>GET /api/holdings/{'{wallet}'}?max=20</pre>
          <p>
            The tokens a wallet holds, with CoinGecko&apos;s name, picture and price. Ordered by liquidUsd: the value, capped at what the
            token&apos;s markets hold, so airdropped tokens priced in the millions on empty markets sink. max is 1 to {MAX_LISTED}; up to{' '}
            {MAX_PRICED} tokens are priced, and unpriced counts the rest.
          </p>
          <p>The shape, with illustrative values:</p>
          <pre className={dev.code}>{`{ "wallet":"…", "held":77, "more":57, "unpriced":0,
  "tokens":[{ "mint":"…", "name":"…", "symbol":"…", "imageUrl":"https://…", "amount":1250000,
              "priceUsd":0.0012, "valueUsd":1500, "reserveUsd":48000, "liquidUsd":1500, "listed":true, "major":false }] }`}</pre>
        </div>
      </section>

      <section id="actions" className={styles.section}>
        <p className={styles.secNo}>{no('actions')}</p>
        <h2>Solana Action (Blink)</h2>
        <div className={styles.body}>
          <p>Priors follows the Solana Actions spec v2.4. Checking needs no transaction: the button runs the check and the answer comes back as the next card. The only transaction it offers is the optional save, a memo the visitor&apos;s wallet signs. <Link href="/blink" className="link">/blink</Link> draws these cards from the live Action, the way a Blink viewer does.</p>
          <ul className={styles.list}>
            <li><span className={dev.endpoint}>GET /api/actions/check</span>A card asking for an address.</li>
            <li><span className={dev.endpoint}>GET /api/actions/check/{'{address}'}</span>A card for one token.</li>
            <li><span className={dev.endpoint}>POST /api/actions/check/{'{address}'}</span>Runs the check and answers within {BLINK_WAIT_MS / 1000} seconds with the record&apos;s summary, or how far it got and a &ldquo;Check again&rdquo; button. The check keeps running after the answer.</li>
            <li><span className={dev.endpoint}>POST /api/actions/save/{'{address}'}</span>With {'{"account":"<wallet>"}'}: an unsigned transaction holding one SPL Memo instruction with the stored record&apos;s summary, paid and signed by that wallet. It never runs a check; without a record finished in the last {RESULT_TTL_MS / 60_000} minutes it answers 409.</li>
            <li><span className={dev.endpoint}>POST /api/actions/saved/{'{address}'}</span>The closing card after the memo is sent, linking the transaction on Solana Explorer.</li>
            <li><span className={dev.endpoint}>GET /actions.json</span>Maps /check/* pages to the Action, so a shared link unfurls as a Blink.</li>
          </ul>
          <p>Every response carries the spec&apos;s CORS headers, X-Action-Version: 2.4 and X-Blockchain-Ids for Solana mainnet.</p>
        </div>
      </section>

      <section id="run" className={styles.section}>
        <p className={styles.secNo}>{no('run')}</p>
        <h2>Run it yourself</h2>
        <div className={styles.body}>
          <pre className={dev.code}>{`git clone <repo> && cd priors
npm install
cp .env.example .env.local   # then fill in the values below
npm run dev                  # http://localhost:3000
npm test                     # offline tests over recorded real data`}</pre>
          <ul className={styles.list}>
            <li><span className={dev.endpoint}>COINGECKO_API_KEY</span>A CoinGecko Pro API key (on-chain endpoints).</li>
            <li><span className={dev.endpoint}>SOLANA_RPC_URL</span>A Solana mainnet RPC that serves full transaction history (Helius works).</li>
            <li><span className={dev.endpoint}>CACHE_DB_URL, CACHE_DB_TOKEN</span>Optional; a libSQL/Turso database for the cache. Without them a local file is used.</li>
            <li><span className={dev.endpoint}>SITE_URL</span>Optional; the public address of the site, for share cards and Blink links.</li>
          </ul>
        </div>
      </section>
      </div>
      </div>
    </article>
  );
}
