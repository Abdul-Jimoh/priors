import { after } from 'next/server';
import { addressResponse, checkActionResponse, optionsResponse } from '@/lib/blink';
import { checks } from '@/lib/server';

// The answer comes within BLINK_WAIT_MS; the run itself may go on for minutes after it (see after() below).
export const maxDuration = 300;

type Params = { params: Promise<{ address: string }> };

/** The Blink's card for one token. */
export async function GET(req: Request, { params }: Params) {
  const { address } = await params;
  return addressResponse(new URL(req.url).origin, address.trim());
}

/** Runs the check and answers with the next card: the verdict, or how far it got. */
export async function POST(req: Request, { params }: Params) {
  const { address } = await params;
  return checkActionResponse(checks, new URL(req.url).origin, address.trim(), (done) => after(() => done));
}

export const OPTIONS = optionsResponse;
