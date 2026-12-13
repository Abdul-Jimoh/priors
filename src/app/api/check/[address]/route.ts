import { after } from 'next/server';
import { visitorOf } from '@/lib/admission';
import { checkResponse } from '@/lib/checks';
import { checks } from '@/lib/server';

// A first check of a busy deployer can take a couple of minutes; a stored one answers at once.
export const maxDuration = 300;

/** GET /api/check/<token or wallet address>: newline-delimited JSON events, ending with the result or an error. */
export async function GET(req: Request, { params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  // The run keeps going after a visitor leaves, so its result is stored for the next one.
  return checkResponse(checks, address.trim(), (done) => after(() => done), undefined, visitorOf(req));
}
