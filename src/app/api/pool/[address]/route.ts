import { poolResponse } from '@/lib/pool';
import { coingecko } from '@/lib/server';

/** GET /api/pool/<pool address>: the token that pool trades, from CoinGecko's pool data. */
export async function GET(_req: Request, { params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  return poolResponse(coingecko, address.trim());
}
