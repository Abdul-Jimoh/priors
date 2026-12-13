import { after } from 'next/server';
import { addressResponse, checkActionResponse, optionsResponse, originOf } from '@/lib/blink';
import { visitorOf } from '@/lib/admission';
import { checks } from '@/lib/server';

// The answer comes within BLINK_WAIT_MS; the run itself may go on for minutes after it (see after() below).
export const maxDuration = 300;

type Params = { params: Promise<{ address: string }> };

/** The Blink's card for one token. */
export async function GET(req: Request, { params }: Params) {
  const { address } = await params;
  return addressResponse(originOf(req), address.trim());
}

/** Runs the check and answers with the next card: the verdict, or how far it got. */
export async function POST(req: Request, { params }: Params) {
  const { address } = await params;
  return checkActionResponse(checks, originOf(req), address.trim(), (done) => after(() => done), undefined, undefined, visitorOf(req));
}

export const OPTIONS = optionsResponse;
