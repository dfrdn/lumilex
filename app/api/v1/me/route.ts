import { withApi } from '@/lib/api/v1/with-api';
import { endpoints } from '@/lib/api/v1/endpoints';

export const GET = withApi(endpoints.me, async (ctx) => ({
  object: 'me',
  app: { id: ctx.app.id, name: ctx.app.name },
  installation: { id: ctx.app.installationId, status: 'active' },
  key: { id: ctx.key.id, prefix: ctx.key.prefix, expires_at: ctx.key.expiresAt },
  scopes: ctx.scopes,
  principal: ctx.principal,
}));
