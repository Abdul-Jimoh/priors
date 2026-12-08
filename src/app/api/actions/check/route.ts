import { formResponse, optionsResponse, originOf } from '@/lib/blink';

/** The Blink's card: asks for a token or wallet address. */
export function GET(req: Request) {
  return formResponse(originOf(req));
}

export const OPTIONS = optionsResponse;
