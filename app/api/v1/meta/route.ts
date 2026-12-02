import { withApi } from '@/lib/api/v1/with-api';
import { endpoints } from '@/lib/api/v1/endpoints';
import { getFirmConfig } from '@/lib/firm/config';
import { instanceVersion } from '@/lib/api/v1/instance';

export const GET = withApi(endpoints.meta, async (ctx) => {
  const firm = await getFirmConfig(ctx.firmId);
  return {
    object: 'meta',
    api_version: 1,
    instance_version: instanceVersion(),
    firm: { id: firm.id, name: firm.name },
  };
});
