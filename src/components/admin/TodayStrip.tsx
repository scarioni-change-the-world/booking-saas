'use client';

import { useEffect, useMemo, useState } from 'react';
import { DateTime } from 'luxon';
import { adminFetchJson } from '@/lib/admin-fetch';
import { Lamp } from '@/components/admin/Instruments';
import type { Booking } from '@/components/admin/bookings-shared';

/**
 * Today, at the top of Your calendar: the day's sessions in order with the
 * next one marked, and below them only what needs the business (an email
 * that did not arrive, a calendar that could not be updated). No new place
 * in the menu: it is the calendar's own first line, so the quick look at
 * the day is where people already look.
 *
 * Reads the coming eight days of bookings, so an empty day can still say
 * when the next session is.
 */
export function TodayStrip({
  slug,
  timezone,
  stamp,
  onOpen,
}: {
  slug: string;
  timezone: string;
  /** Changes whenever the calendar reloads, so the strip does too. */
  stamp: number;
  onOpen: (bookingId: string, startsAt: string) => void;
}) {
  const [bookings, setBookings] = useState<Booking[] | null>(null);
  const [now, setNow] = useState(() => DateTime.now().setZone(timezone));

  useEffect(() => {
    const start = DateTime.now().setZone(timezone).startOf('day');
    const from = start.toISO()!;
    const to = start.plus({ days: 8 }).toISO()!;
    adminFetchJson<{ bookings: Booking[] }>(
      `/api/admin/${slug}/bookings?view=range&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
    )
      .then((r) => setBookings(r.bookings.filter((b) => b.status === 'confirmed')))
      .catch(() => setBookings(null));
    setNow(DateTime.now().setZone(timezone));
  }, [slug, timezone, stamp]);

  // The "next" mark moves on by itself as the day goes.
  useEffect(() => {
    const t = setInterval(() => setNow(DateTime.now().setZone(timezone)), 60_000);
    return () => clearInterval(t);
  }, [timezone]);

  const view = useMemo(() => {
    if (!bookings) return null;
    const sorted = [...bookings].sort((a, b) => a.startsAt.localeCompare(b.startsAt));
    const today = now.toFormat('yyyy-MM-dd');
    const dayOf = (iso: string) => DateTime.fromISO(iso).setZone(timezone).toFormat('yyyy-MM-dd');
    const todays = sorted.filter((b) => dayOf(b.startsAt) === today);
    const nextIndex = todays.findIndex((b) => DateTime.fromISO(b.endsAt) > now);
    const later = sorted.find((b) => dayOf(b.startsAt) > today) ?? null;
    const needs = sorted
      .filter((b) => DateTime.fromISO(b.endsAt) > now && (b.emailStatus === 'failed' || b.syncStatus === 'failed'))
      .slice(0, 3);
    return { todays, nextIndex, later, needs };
  }, [bookings, now, timezone]);

  if (!view) return null;

  const time = (iso: string) => DateTime.fromISO(iso).setZone(timezone).toFormat('HH:mm');
  const when = (iso: string) => {
    const d = DateTime.fromISO(iso).setZone(timezone);
    const tomorrow = now.plus({ days: 1 }).toFormat('yyyy-MM-dd');
    return `${d.toFormat('yyyy-MM-dd') === tomorrow ? 'tomorrow' : d.toFormat('cccc d LLLL')}, ${d.toFormat('HH:mm')}`;
  };

  return (
    <section className="wk-today" aria-labelledby="wk-today-title">
      <p className="wk-today-head">
        <span id="wk-today-title" className="wk-today-title">
          Today
        </span>
        <span className="wk-today-date">{now.toFormat('cccc d LLLL')}</span>
        {view.todays.length > 0 && (
          <span className="wk-today-count">
            {view.todays.length} {view.todays.length === 1 ? 'session' : 'sessions'}
          </span>
        )}
      </p>

      {view.todays.length > 0 ? (
        <ol className="wk-today-list">
          {view.todays.map((b, i) => {
            const past = view.nextIndex === -1 || i < view.nextIndex;
            const next = i === view.nextIndex;
            return (
              <li key={b.id}>
                <button
                  type="button"
                  className={`wk-today-item${past ? ' is-past' : ''}${next ? ' is-next' : ''}`}
                  onClick={() => onOpen(b.id, b.startsAt)}
                >
                  <span className="wk-today-time">{time(b.startsAt)}</span>
                  <span className="wk-today-who">{b.name}</span>
                  <span className="wk-today-what">{b.eventTypeName}</span>
                  {next && <span className="wk-today-next">Next</span>}
                </button>
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="wk-today-empty">
          Nothing booked today.
          {view.later && (
            <>
              {' '}
              Next:{' '}
              <button type="button" className="btn-link" onClick={() => onOpen(view.later!.id, view.later!.startsAt)}>
                {view.later.name}, {when(view.later.startsAt)}
              </button>
              .
            </>
          )}
        </p>
      )}

      {view.needs.length > 0 && (
        <ul className="wk-today-needs">
          {view.needs.map((b) => (
            <li key={b.id}>
              <Lamp tone="need" />
              <button type="button" className="btn-link" onClick={() => onOpen(b.id, b.startsAt)}>
                {b.emailStatus === 'failed'
                  ? `${b.name}’s confirmation email didn’t arrive`
                  : `${b.name}’s booking isn’t in your calendar`}
              </button>
              <span className="wk-today-when"> · {when(b.startsAt)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
