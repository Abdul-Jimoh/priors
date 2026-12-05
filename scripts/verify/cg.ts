// Minimal CoinGecko Pro client for verification scripts. Never logs the key.
try { process.loadEnvFile('.env.local'); } catch {}

const KEY = process.env.COINGECKO_API_KEY;
if (!KEY) {
  const names = Object.keys(process.env).filter((n) => /COIN|GECKO|CG/i.test(n));
  throw new Error(`COINGECKO_API_KEY not set. Related env names present: ${names.join(', ') || 'none'}`);
}

export const BASE = 'https://pro-api.coingecko.com/api/v3';

export async function cg<T = any>(path: string): Promise<{ status: number; body: T }> {
  const res = await fetch(BASE + path, { headers: { 'x-cg-pro-api-key': KEY!, accept: 'application/json' } });
  const text = await res.text();
  let body: any;
  try { body = JSON.parse(text); } catch { body = text.slice(0, 300); }
  return { status: res.status, body };
}
