/**
 * What khloe costs, in one place: the trial, the price, and the founding
 * price for the businesses that joined early.
 *
 * The amounts here are what the interface says. What Stripe charges comes
 * from the Stripe prices (STRIPE_PRICE_ID, STRIPE_FOUNDING_PRICE_ID), both
 * created tax-inclusive, so the two must be kept the same by hand.
 */

/** Days of full access from sign-up, with nothing to pay. */
export const TRIAL_DAYS = 30;

/** The monthly price, VAT included, as shown. */
export const STANDARD_PRICE = '€15';

/**
 * The founding price: for businesses that signed up while the founding
 * offer was open, for as long as they keep the account.
 */
export const FOUNDING_PRICE = '€9';

/** The same two prices in cents, for the owner console's revenue figures. */
export const STANDARD_PRICE_MINOR = 1500;
export const FOUNDING_PRICE_MINOR = 900;

/** How many businesses can get the founding price, unless FOUNDING_SEATS says otherwise. */
const DEFAULT_FOUNDING_SEATS = 100;

/**
 * A sign-up offer: a business that signs up from `signUpFrom` to the end of `signUpBy` gets
 * its trial until the end of `freeUntil`, when that is later than the usual
 * 30 days. December's: sign up before the holidays and still have January
 * to try khloe properly. Days end at midnight in Madrid. After `signUpBy`
 * it changes nothing, so it can stay here until the next one.
 */
export const TRIAL_OFFER = {
  signUpFrom: '2026-12-01',
  signUpBy: '2026-12-31',
  freeUntil: '2027-01-31',
  /** As said at sign-up while it is open. */
  label: 'Free until 31 January',
} as const;

const OFFER_ZONE = 'Europe/Madrid';

/** Midnight in Madrid at the start of `day` plus `addDays` days. */
function madridMidnight(day: string, addDays = 0): Date {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const utcGuess = Date.UTC(y, m - 1, d + addDays, 0, 0, 0);
  const offset = madridOffsetMinutes(new Date(utcGuess));
  return new Date(utcGuess - offset * 60 * 1000);
}

/** Midnight at the end of that day in Madrid: 23:00 or 22:00 UTC. */
const endOfDay = (day: string) => madridMidnight(day, 1);

/** Madrid's offset from UTC, in minutes, at that moment (60 or 120). */
function madridOffsetMinutes(at: Date): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: OFFER_ZONE,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'));
  return Math.round((asUtc - at.getTime()) / 60000);
}

/** Whether a business signing up at `now` gets the offer. */
export function trialOfferOpen(now = new Date()): boolean {
  const t = now.getTime();
  return t >= madridMidnight(TRIAL_OFFER.signUpFrom).getTime() && t < endOfDay(TRIAL_OFFER.signUpBy).getTime();
}

/** When the free trial of a business signing up at `from` ends. */
export function trialEndsAt(from = new Date()): string {
  const usual = from.getTime() + TRIAL_DAYS * 24 * 60 * 60 * 1000;
  if (trialOfferOpen(from)) {
    const offer = endOfDay(TRIAL_OFFER.freeUntil).getTime() - 1000;
    if (offer > usual) return new Date(offer).toISOString();
  }
  return new Date(usual).toISOString();
}

/** How the free trial is described to someone about to sign up. */
export function trialLine(now = new Date()): string {
  return trialOfferOpen(now) ? TRIAL_OFFER.label : `${TRIAL_DAYS} days free`;
}

export function monthlyPrice(founding: boolean): string {
  return `${founding ? FOUNDING_PRICE : STANDARD_PRICE} a month, VAT included`;
}

/**
 * Whether a business signing up now gets the founding price: while fewer
 * than FOUNDING_SEATS businesses have it, and, if FOUNDING_UNTIL is set
 * (a date, YYYY-MM-DD), until the end of that day. FOUNDING_SEATS=0 closes
 * the offer.
 */
/** How many businesses the founding price is for (FOUNDING_SEATS, or 100). */
export function foundingSeats(): number {
  const seatsRaw = process.env.FOUNDING_SEATS?.trim();
  return seatsRaw && /^\d+$/.test(seatsRaw) ? Number(seatsRaw) : DEFAULT_FOUNDING_SEATS;
}

export function foundingOfferOpen(foundingSoFar: number, now = new Date()): boolean {
  if (foundingSoFar >= foundingSeats()) return false;

  const until = process.env.FOUNDING_UNTIL?.trim();
  if (until && /^\d{4}-\d{2}-\d{2}$/.test(until)) {
    const end = new Date(`${until}T23:59:59Z`);
    if (now.getTime() > end.getTime()) return false;
  }
  return true;
}
