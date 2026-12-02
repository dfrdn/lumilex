/**
 * Who may start or remove a deadline chain: the roles POST and DELETE
 * /api/deadlines admit. Pure. Accepting an app's deadline-chain suggestion
 * asks the same question of the person accepting, so an approval never does
 * what they could not do on the matter's own page.
 */
export function mayEditDeadlineChains(role: string | null | undefined): boolean {
  return role === 'admin' || role === 'super_user' || role === 'partner';
}
