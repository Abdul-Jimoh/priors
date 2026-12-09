import type { Metadata } from 'next';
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

export default function Developers() {
  return (
    <article className={`page ${styles.article}`}>
      <p className="eyebrow">Developers</p>
      <h1 className={`display ${styles.title}`}>The same checks, over HTTP.</h1>
      <p className={styles.lede}>Everything the site shows comes from these endpoints. No key is needed to call a running Priors; to run your own, you need a CoinGecko API key and a Solana RPC.</p>

      <nav className={styles.toc} aria-label="On this page">
        <a href="#check">Check a token or wallet</a>
        <a href="#holdings">Wallet holdings</a>
        <a href="#actions">Solana Action (Blink)</a>
        <a href="#run">Run it yourself</a>
      </nav>

      <section id="check" className={styles.section}>
        <h2>Check a token or wallet</h2>
        <div className={styles.body}>
          <pre className={dev.code}>GET /api/check/{'{address}'}</pre>
          <p>
            Streams newline-delimited JSON (<span className="mono">application/x-ndjson</span>), one event per line, while the check runs. The last line is the result or an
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
            <li><strong>Results are kept {RESULT_TTL_MS / 60_000} minutes.</strong> Asking again within that time returns the saved result at once, with <span className="mono">cached: true</span>.</li>
            <li><strong>{MAX_RUNNING} checks run at once</strong> per server; others queue and get <span className="mono">queued</span> events saying how many are ahead.</li>
            <li><strong>Errors</strong> arrive as <span className="mono">{'{"type":"error","message":"…"}'}</span> in plain words. A bad address gets HTTP 400 before anything runs.</li>
            <li><strong>Sources.</strong> <span className="mono">result.sources</span> lists every CoinGecko request behind the answer, once each, with when it was fetched.</li>
          </ul>
          <pre className={dev.code}>{`curl -N https://<host>/api/check/${EXAMPLE}`}</pre>
        </div>
      </section>

      <section id="holdings" className={styles.section}>
        <h2>Wallet holdings</h2>
        <div className={styles.body}>
          <pre className={dev.code}>GET /api/holdings/{'{wallet}'}?max=20</pre>
          <p>
            The tokens a wallet holds, with CoinGecko&apos;s name, picture and price. Ordered by <span className="mono">liquidUsd</span>: the value, capped at what the
            token&apos;s markets hold, so airdropped tokens priced in the millions on empty markets sink. <span className="mono">max</span> is 1 to {MAX_LISTED}; up to{' '}
            {MAX_PRICED} tokens are priced, and <span className="mono">unpriced</span> counts the rest.
          </p>
          <p>The shape, with illustrative values:</p>
          <pre className={dev.code}>{`{ "wallet":"…", "held":77, "more":57, "unpriced":0,
  "tokens":[{ "mint":"…", "name":"…", "symbol":"…", "imageUrl":"https://…", "amount":1250000,
              "priceUsd":0.0012, "valueUsd":1500, "reserveUsd":48000, "liquidUsd":1500, "listed":true, "major":false }] }`}</pre>
        </div>
      </section>

      <section id="actions" className={styles.section}>
        <h2>Solana Action (Blink)</h2>
        <div className={styles.body}>
          <p>Priors follows the Solana Actions spec v2.4. It never returns a transaction: the button runs the check and the answer comes back as the next card.</p>
          <ul className={styles.list}>
            <li><span className="mono">GET /api/actions/check</span>: a card asking for an address.</li>
            <li><span className="mono">GET /api/actions/check/{'{address}'}</span>: a card for one token.</li>
            <li><span className="mono">POST /api/actions/check/{'{address}'}</span>: runs the check and answers within {BLINK_WAIT_MS / 1000} seconds with the record&apos;s summary, or how far it got and a &ldquo;Check again&rdquo; button. The check keeps running after the answer.</li>
            <li><span className="mono">GET /actions.json</span>: maps <span className="mono">/check/*</span> pages to the Action, so a shared link unfurls as a Blink.</li>
          </ul>
          <p>Every response carries the spec&apos;s CORS headers, <span className="mono">X-Action-Version: 2.4</span> and <span className="mono">X-Blockchain-Ids</span> for Solana mainnet.</p>
        </div>
      </section>

      <section id="run" className={styles.section}>
        <h2>Run it yourself</h2>
        <div className={styles.body}>
          <pre className={dev.code}>{`git clone <repo> && cd priors
npm install
cp .env.example .env.local   # then fill in the values below
npm run dev                  # http://localhost:3000
npm test                     # offline tests over recorded real data`}</pre>
          <ul className={styles.list}>
            <li><span className="mono">COINGECKO_API_KEY</span>: a CoinGecko Pro API key (on-chain endpoints).</li>
            <li><span className="mono">SOLANA_RPC_URL</span>: a Solana mainnet RPC that serves full transaction history (Helius works).</li>
            <li><span className="mono">CACHE_DB_URL</span>, <span className="mono">CACHE_DB_TOKEN</span>: optional; a libSQL/Turso database for the cache. Without them a local file is used.</li>
            <li><span className="mono">SITE_URL</span>: optional; the public address of the site, for share cards and Blink links.</li>
          </ul>
        </div>
      </section>
    </article>
  );
}
