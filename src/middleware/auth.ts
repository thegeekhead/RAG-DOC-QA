import { NextResponse } from 'next/server';

/**
 * Authentication middleware seam.
 *
 * Locally this is a no-op stub — there's no real user. In production this is
 * where you'd validate a bearer token (MSAL, Auth0, NextAuth, custom JWT)
 * and attach the resolved identity to the request context.
 *
 * The contract is intentionally minimal: take a Request, return either a
 * resolved User or a NextResponse with the appropriate 401/403. Callers in
 * the API routes do `const user = await requireUser(req); if (user instanceof
 * NextResponse) return user;` and then have a typed user for the rest of the
 * handler.
 *
 * To wire MSAL in:
 *   1. Read `Authorization: Bearer <token>` from req.headers
 *   2. Validate against your tenant's JWKS endpoint (jose / msal-node)
 *   3. Resolve user from token claims (oid, preferred_username)
 *   4. On invalid/missing, return 401
 *
 * To enforce per-user data isolation:
 *   - Pass user.id to the chat service so sessions and messages can be
 *     scoped by user_id in the DB schema (add a user_id column + index).
 */

export interface User {
  id: string;
  email?: string;
  name?: string;
}

const DEV_USER: User = {
  id: 'local-dev-user',
  email: 'dev@localhost',
  name: 'Local Dev',
};

export async function requireUser(_req: Request): Promise<User | NextResponse> {
  // Local dev shortcut. Replace with real validation in production.
  if (process.env.NODE_ENV === 'production' && process.env.AUTH_PROVIDER) {
    // TODO: dispatch on AUTH_PROVIDER ('msal' | 'auth0' | ...) and validate.
    return NextResponse.json({ error: 'Auth not configured' }, { status: 500 });
  }
  return DEV_USER;
}
