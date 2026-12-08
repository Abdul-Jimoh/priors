import { holdingsResponse } from '@/lib/holdings';
import { holdingsService } from '@/lib/server';

/** GET /api/holdings/<wallet>: the tokens it holds, valued with CoinGecko, largest first. */
export async function GET(_req: Request, { params }: { params: Promise<{ wallet: string }> }) {
  const { wallet } = await params;
  return holdingsResponse(holdingsService, wallet.trim());
}
