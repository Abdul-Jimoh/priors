/** Limits the pages state to visitors, kept here so the words and the code can't drift apart (safe to import anywhere). */

/** Launches judged per check: the newest ones old enough to judge. */
export const MAX_JUDGED = 60;

/** A finished check is served from the store for this long; launches and markets move, so not for longer. */
export const RESULT_TTL_MS = 30 * 60_000;

/** Transactions read from a launcher's history, newest first; older launches past this are not counted. */
export const MAX_HISTORY_TXS = 10_000;

/** New checks one visitor may start per hour. Stored results and checks already running don't count. */
export const NEW_CHECKS_PER_VISITOR_HOUR = 15;

/** New checks the whole site starts per day (UTC), so the API credits behind it can't be run down. */
export const NEW_CHECKS_PER_DAY = 250;

/** Checks that may wait for a free slot; past this, a visitor is asked to try again shortly. */
export const MAX_WAITING = 30;

/**
 * The examples linked from the README and the site (four tokens, and the launchers of three of them). Checking one
 * never counts against the limits above, so anyone trying the examples can't be turned away; the queue still applies.
 */
export const EXAMPLE_INPUTS: ReadonlySet<string> = new Set([
  'CzLSujWBLFsSjncfkh59rUFqvafWcY5tzedWJSuypump', // Goatseus Maximus
  '9vxvQnC42JPYTqchj6YCucRQ1qE5LymRK41F6z2Jpump', // Gingy On Wheels
  'GgPYBUQZKYGkbuy5KwcGgEqn8SzJDPLqWB1f4tgfpump', // Marvel Coin
  '9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump', // Fartcoin
  'EZX7c1hARBCiVTY62EJLEPwVsUaZWhmvKkuW3nxexidY', // Goatseus Maximus's launcher
  'AqqyVxcy26YKrgi8xNzytxJ5ritCyVgpgpDgyD2A16Pg', // Gingy On Wheels's launcher
  'CmG77oUckdgjXwTXEanL24FXwcgU1YYzVhAaRc2BQMjc', // Marvel Coin's launcher
]);
