/**
 * Where the sign-in form goes once signed in: back to an app's interrupted
 * authorization request (proxy.ts sends a signed-out /oauth/authorize to
 * /login?next=…), or home. Only an /oauth/authorize path on this origin is
 * taken from the query, so `next` can never send anyone elsewhere.
 */
export function afterSignIn(search: string): string {
  const next = new URLSearchParams(search).get('next');
  if (!next || !next.startsWith('/oauth/authorize?')) return '/';
  if (/[\\\s]/.test(next) || next.startsWith('//')) return '/';
  return next;
}
