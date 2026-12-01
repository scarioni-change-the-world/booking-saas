import { handleError, ok, requireDateParam } from '@/lib/api';
import { requireTenantAdmin } from '@/lib/auth';
import { providerForTenant } from '@/lib/calendar';
import type { CalendarConnectionRow } from '@/lib/db/types';
import { DateTime } from 'luxon';

/**
 * The busy times in the business's own Google or Outlook calendar for one
 * week, so Your calendar shows them next to the bookings: the same times
 * the booking page already keeps clients out of.
 *
 * Start and end only. khloe never asks either calendar for titles or who
 * else is invited, so there is nothing else to show, or to leak.
 *
 * A calendar that cannot be read says so (`unavailable`) rather than
 * failing the week: the bookings and hours still show.
 */
export async function GET(request: Request, ctx: { params: Promise<{ slug: string }> }) {
  try {
    const { slug } = await ctx.params;
    const { tenant, scope } = await requireTenantAdmin(request, slug);
    const params = new URL(request.url).searchParams;
    const monday = requireDateParam(params, 'from');

    const { data, error } = await scope.select('calendar_connections').limit(1).maybeSingle();
    if (error) throw error;
    const connection = data as unknown as CalendarConnectionRow | null;
    if (!connection) return ok({ provider: null, busy: [], unavailable: false });

    const start = DateTime.fromISO(monday, { zone: tenant.timezone }).startOf('day');
    const end = start.plus({ days: 7 });
    try {
      const provider = await providerForTenant(tenant.id);
      const busy = await provider.getBusy({ from: start.toISO()!, to: end.toISO()!, timezone: tenant.timezone });
      return ok({ provider: connection.provider, busy, unavailable: false });
    } catch {
      return ok({ provider: connection.provider, busy: [], unavailable: true });
    }
  } catch (error) {
    return handleError(error);
  }
}
