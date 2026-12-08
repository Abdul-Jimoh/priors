import { openResponse, optionsResponse } from '@/lib/blink';

/** The Blink's "See the full record" button: a link to the check's page on the site. */
export async function POST(req: Request, { params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  return openResponse(new URL(req.url).origin, address.trim());
}

export const OPTIONS = optionsResponse;
