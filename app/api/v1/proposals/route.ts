import { ApiReply, withApi } from '@/lib/api/v1/with-api';
import { endpoints } from '@/lib/api/v1/endpoints';
import { fileAppProposal, listAppProposals } from '@/lib/agents/app-proposals';

export const GET = withApi(endpoints.listProposals, (ctx, { page, query }) => listAppProposals(ctx, page, query));

export const POST = withApi(endpoints.fileProposal, async (ctx, { body }) => {
  const filed = await fileAppProposal(ctx, body);
  return filed.status === 201 ? filed.body : new ApiReply(200, filed.body);
});
