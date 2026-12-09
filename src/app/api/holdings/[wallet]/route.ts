import { holdingsResponse } from '@/lib/holdings';
import { holdingsService } from '@/lib/server';

/** GET /api/holdings/<wallet>: the tokens it holds, valued with CoinGecko, largest first. */
export async function GET(req: Request, { params }: { params: Promise<{ wallet: string }> }) {
  const { wallet } = await params;
  const max = Number(new URL(req.url).searchParams.get('max') ?? 20);
  return holdingsResponse(holdingsService, wallet.trim(), undefined, max);
}
