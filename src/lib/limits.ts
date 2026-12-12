/** Limits the pages state to visitors, kept here so the words and the code can't drift apart (safe to import anywhere). */

/** Launches judged per check: the newest ones old enough to judge. */
export const MAX_JUDGED = 60;

/** A finished check is served from the store for this long; launches and markets move, so not for longer. */
export const RESULT_TTL_MS = 30 * 60_000;

/** Transactions read from a launcher's history, newest first; older launches past this are not counted. */
export const MAX_HISTORY_TXS = 10_000;
