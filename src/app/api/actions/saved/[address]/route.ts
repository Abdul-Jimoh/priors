import { optionsResponse, originOf, savedResponse } from '@/lib/blink';

/** The card after the memo transaction is sent: where to see it on chain. */
export async function POST(req: Request, { params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  const body = await req.json().catch(() => null);
  return savedResponse(originOf(req), address.trim(), body);
}

export const OPTIONS = optionsResponse;
