import { formResponse, optionsResponse } from '@/lib/blink';

/** The Blink's card: asks for a token or wallet address. */
export function GET(req: Request) {
  return formResponse(new URL(req.url).origin);
}

export const OPTIONS = optionsResponse;
