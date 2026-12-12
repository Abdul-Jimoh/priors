import { optionsResponse, originOf, saveActionResponse } from '@/lib/blink';
import { checks, latestBlockhash } from '@/lib/server';

/** "Save this record on Solana": a memo transaction with the stored record's summary, for the visitor's wallet to sign. */
export async function POST(req: Request, { params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  const body = await req.json().catch(() => null);
  return saveActionResponse((a) => checks().peek(a), latestBlockhash, originOf(req), address.trim(), body);
}

export const OPTIONS = optionsResponse;
