import { __unsafeServiceClient } from './db/client';
import { resolveTenantBySlug, type ResolvedTenant } from './db';
import { tenantIsGated, TRIAL_ENDED_MESSAGE } from './billing-gate';
import type { MemberRole, PlatformRole } from './db/types';

export interface TenantMembership {
  slug: string;
  name: string;
  role: MemberRole;
}

/**
 * Dashboard authentication.
 *
 * Requests arrive with a Supabase session token in the Authorization header,
 * validated against Supabase Auth exactly as the reference implementation did.
 * The token proves who the caller is; membership in `tenant_members` decides
 * what they may touch, and is checked here rather than assumed from the slug in
 * the URL — otherwise any signed-in user could administer any tenant by
 * guessing a slug.
 */

/** What a signed-in person is told about a business that is not on their account. */
export const NOT_ON_THIS_ACCOUNT =
  'This business isn’t on the account you’re signed in with. Sign in with the email it was created with.';

export class AuthError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'AuthError';
  }
}

export interface AuthenticatedTenant extends ResolvedTenant {
  userId: string;
  /** The address the caller is signed in as — already on the token, so
   * free for anything that wants to default a field to "the address you
   * signed up with" instead of asking for it again. */
  userEmail: string | null;
  role: MemberRole;
}

function bearerToken(request: Request): string {
  const header = request.headers.get('authorization') ?? '';
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!match) throw new AuthError('Sign in required', 401);
  return match[1]!;
}

interface GateOptions {
  /** Let a business whose trial ended through — only for the routes that
   *  let it pay, which is the one thing it must still be able to do. */
  allowGated?: boolean;
}

/**
 * Require that the caller belongs to the tenant named in the URL, at any
 * role. The shared lookup behind requireTenantAdmin below — factored out
 * because day-to-day actions like blocking an ad hoc hour (migration 0005's
 * blocked_write policy: "members, not just admins") need this check without
 * the admin-only gate.
 */
async function requireTenantMembership(
  request: Request,
  slug: string,
  { allowGated = false }: GateOptions = {},
): Promise<AuthenticatedTenant> {
  const token = bearerToken(request);

  const { data, error } = await __unsafeServiceClient().auth.getUser(token);
  if (error || !data.user) throw new AuthError('Sign in required', 401);

  const resolved = await resolveTenantBySlug(slug);
  if (!resolved) throw new AuthError('Not found', 404);

  const membership = await __unsafeServiceClient()
    .from('tenant_members')
    .select('role')
    .eq('tenant_id', resolved.tenant.id)
    .eq('user_id', data.user.id)
    .maybeSingle();

  if (membership.error) throw membership.error;

  /* Signed in, but this business is not on their account: say so, so an
     owner with two logins knows to switch. It tells nobody that the business
     exists: every address is public already (app.khloe.io/<address>, and
     sign-up says when one is taken). */
  const role = (membership.data as { role: MemberRole } | null)?.role;
  if (!role) throw new AuthError(NOT_ON_THIS_ACCOUNT, 404);

  // 402 Payment Required — distinct from the 401/404 above so the dashboard
  // can show "your trial ended" instead of bouncing a real member back to
  // the login page, which would be the wrong message for someone who *is*
  // who they say they are.
  if (!allowGated && tenantIsGated(resolved.tenant)) throw new AuthError(TRIAL_ENDED_MESSAGE, 402);

  return {
    ...resolved,
    userId: data.user.id,
    userEmail: data.user.email ?? null,
    role,
  };
}

/**
 * Require that the caller is a member of the tenant named in the URL, at
 * any role — owner, admin, or member. For day-to-day actions any team
 * member should be able to do, like blocking off an ad hoc hour.
 */
export async function requireTenantMember(
  request: Request,
  slug: string,
): Promise<AuthenticatedTenant> {
  return requireTenantMembership(request, slug);
}

/**
 * Require that the caller is an owner or admin of the tenant named in the URL.
 *
 * Connecting or disconnecting a calendar changes what the whole tenant can
 * book, so it is deliberately not open to the `member` role.
 */
export async function requireTenantAdmin(
  request: Request,
  slug: string,
  options: GateOptions = {},
): Promise<AuthenticatedTenant> {
  const membership = await requireTenantMembership(request, slug, options);
  if (membership.role !== 'owner' && membership.role !== 'admin') {
    throw new AuthError('You do not have permission to change this setting', 403);
  }
  return membership;
}

export interface AuthenticatedStaff {
  userId: string;
  role: PlatformRole;
  /** 'aal2' when this sign-in included the authenticator-app code. */
  aal: 'aal1' | 'aal2';
}

const PLATFORM_ROLE_RANK: Record<PlatformRole, number> = {
  support: 0,
  admin: 1,
  owner: 2,
};

/**
 * Require that the caller is on the company's own staff (platform_staff),
 * not any one tenant's team — this is what /console checks instead of
 * requireTenantAdmin.
 *
 * minRole defaults to 'support': the lowest rung, so by default this just
 * proves "this person works here." Pass 'admin' or 'owner' for actions that
 * need more than that — see migration 0009 for what each rung can do.
 *
 * A single 403 covers both "not staff at all" and "staff, but not senior
 * enough" — there is nothing sensitive to hide by telling them apart, unlike
 * requireTenantAdmin's tenant lookups, which stay silent about which tenants
 * exist.
 */
/**
 * The assurance level a sign-in token carries: 'aal2' once the person has
 * also entered a code from their authenticator app (Supabase MFA), else
 * 'aal1'. Read from the token's own payload; the token itself has already
 * been verified by getUser before this is trusted.
 */
export function tokenAal(token: string): 'aal1' | 'aal2' {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')) as { aal?: string };
    return payload.aal === 'aal2' ? 'aal2' : 'aal1';
  } catch {
    return 'aal1';
  }
}

/** The message a console owner's request gets without the second step. The console reads it to ask for the code. */
export const TWO_STEP_REQUIRED = 'Two-step sign-in required';

export async function requirePlatformStaff(
  request: Request,
  minRole: PlatformRole = 'support',
  /** Only for /api/console/me, which the sign-in page asks before the code is entered. */
  options: { allowOneStep?: boolean } = {},
): Promise<AuthenticatedStaff> {
  const token = bearerToken(request);

  const { data, error } = await __unsafeServiceClient().auth.getUser(token);
  if (error || !data.user) throw new AuthError('Sign in required', 401);

  const { data: staffRow, error: staffError } = await __unsafeServiceClient()
    .from('platform_staff')
    .select('role')
    .eq('user_id', data.user.id)
    .maybeSingle();

  if (staffError) throw staffError;

  const role = (staffRow as { role: PlatformRole } | null)?.role;
  if (!role || PLATFORM_ROLE_RANK[role] < PLATFORM_ROLE_RANK[minRole]) {
    throw new AuthError('You do not have permission to do this', 403);
  }

  // A console owner can delete businesses and change anyone's access, so a
  // password alone is not enough: every request needs the token that the
  // authenticator-app code produces. Enforced here, on the server, not
  // only by the sign-in screen.
  const aal = tokenAal(token);
  if (role === 'owner' && aal !== 'aal2' && !options.allowOneStep) {
    throw new AuthError(TWO_STEP_REQUIRED, 401);
  }

  return { userId: data.user.id, role, aal };
}

/**
 * Which businesses a signed-in person belongs to, and what they may do there.
 *
 * Unlike requireTenantAdmin, this takes no slug — it exists for the moment
 * right after login, before the browser knows which tenant's dashboard to
 * open. A person with no memberships gets an empty list, not an error: that
 * is a legitimate state (an account exists but nobody has added them to a
 * business yet), for the caller to explain.
 */
/** The signed-in person, from the request's token, or a 401. */
export async function requireSignedInUser(request: Request) {
  const token = bearerToken(request);
  const { data, error } = await __unsafeServiceClient().auth.getUser(token);
  if (error || !data.user) throw new AuthError('Sign in required', 401);
  return data.user;
}

export async function resolveTenantMemberships(request: Request): Promise<TenantMembership[]> {
  const token = bearerToken(request);

  const { data: userData, error: userError } = await __unsafeServiceClient().auth.getUser(token);
  if (userError || !userData.user) throw new AuthError('Sign in required', 401);

  const { data, error } = await __unsafeServiceClient()
    .from('tenant_members')
    .select('role, tenants(slug, name)')
    .eq('user_id', userData.user.id);

  if (error) throw error;

  return ((data ?? []) as unknown as Array<{
    role: MemberRole;
    tenants: { slug: string; name: string } | null;
  }>)
    .filter((row) => row.tenants !== null)
    .map((row) => ({
      slug: row.tenants!.slug,
      name: row.tenants!.name,
      role: row.role,
    }));
}
