try { process.loadEnvFile('.env.local'); } catch {}
// Keys travel in the RPC URL's query string; anything thrown from here must not carry them.
export const redact = (s: string) => s.replace(/api-key=[^"&\s]+/g, 'api-key=REDACTED');
export const RPC_URL = process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com';
let id = 0;
export async function rpc<T = any>(method: string, params: unknown[]): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(RPC_URL, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
    if (res.status === 429 && attempt < 6) { await new Promise((r) => setTimeout(r, 500 * 2 ** attempt)); continue; }
    const j: any = await res.json();
    if (j.error) throw new Error(redact(`${method}: ${JSON.stringify(j.error)}`));
    return j.result;
  }
}
