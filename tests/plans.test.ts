import { afterEach, describe, expect, it } from 'vitest';
import { TRIAL_DAYS, foundingOfferOpen, monthlyPrice, trialEndsAt, trialLine, trialOfferOpen } from '@/lib/plans';

afterEach(() => {
  delete process.env.FOUNDING_SEATS;
  delete process.env.FOUNDING_UNTIL;
});

describe('plans', () => {
  it('gives 30 days free', () => {
    expect(TRIAL_DAYS).toBe(30);
    const from = new Date('2026-11-09T10:00:00Z');
    expect(trialEndsAt(from)).toBe('2026-12-09T10:00:00.000Z');
    expect(trialLine(from)).toBe('30 days free');
    expect(trialLine(new Date('2026-12-09T10:00:00Z'))).toBe('Free until 31 January');
    expect(trialLine(new Date('2027-01-01T10:00:00Z'))).toBe('30 days free');
  });

  it('gives a December sign-up its trial until the end of 31 January, Madrid time', () => {
    // 23:59:59 on 31 January in Madrid is 22:59:59 UTC (winter time).
    expect(trialEndsAt(new Date('2026-12-09T10:00:00Z'))).toBe('2027-01-31T22:59:59.000Z');
    expect(trialEndsAt(new Date('2026-12-31T22:30:00Z'))).toBe('2027-01-31T22:59:59.000Z');
    expect(trialOfferOpen(new Date('2026-12-31T22:59:00Z'))).toBe(true);
  });

  it('does not reach back to November sign-ups', () => {
    expect(trialOfferOpen(new Date('2026-11-30T22:59:00Z'))).toBe(false);
    expect(trialOfferOpen(new Date('2026-11-30T23:00:00Z'))).toBe(true);
  });

  it('goes back to 30 days from 1 January, Madrid time', () => {
    expect(trialOfferOpen(new Date('2026-12-31T23:00:00Z'))).toBe(false);
    expect(trialEndsAt(new Date('2027-01-02T10:00:00Z'))).toBe('2027-02-01T10:00:00.000Z');
  });

  it('says the price with VAT included', () => {
    expect(monthlyPrice(false)).toBe('€15 a month, VAT included');
    expect(monthlyPrice(true)).toBe('€9 a month, VAT included');
  });

  it('keeps the founding offer open for the first 100 by default', () => {
    expect(foundingOfferOpen(0)).toBe(true);
    expect(foundingOfferOpen(99)).toBe(true);
    expect(foundingOfferOpen(100)).toBe(false);
  });

  it('follows FOUNDING_SEATS and FOUNDING_UNTIL', () => {
    process.env.FOUNDING_SEATS = '0';
    expect(foundingOfferOpen(0)).toBe(false);
    process.env.FOUNDING_SEATS = '10';
    process.env.FOUNDING_UNTIL = '2026-12-31';
    expect(foundingOfferOpen(3, new Date('2026-12-31T20:00:00Z'))).toBe(true);
    expect(foundingOfferOpen(3, new Date('2027-01-01T00:00:01Z'))).toBe(false);
  });
});
