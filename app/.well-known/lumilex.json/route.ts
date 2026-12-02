import { NextResponse } from 'next/server';
import { absoluteAppUrl } from '@/lib/app-url';
import { instanceVersion } from '@/lib/api/v1/instance';
import { authorizeUrl, oauthIssuer, revokeEndpointUrl, tokenEndpointUrl } from '@/lib/oauth/tokens';

/**
 * Where this instance's API is, for a developer's client to discover
 * (docs/rfcs/0001-implementation-spec.md, 0.8). Public documentation, no data:
 * the same for every caller, and the same whether or not any firm here has
 * the Developer API or Connected apps. The OAuth endpoints are where a
 * connected app sends a partner to install it and exchanges its code
 * (docs/developers/oauth.md).
 */
export function GET() {
  return NextResponse.json(
    {
      api_base: absoluteAppUrl('/api/v1'),
      api_versions: [1],
      openapi_url: absoluteAppUrl('/api/v1/openapi.json'),
      issuer: oauthIssuer(),
      authorize_url: authorizeUrl(),
      token_url: tokenEndpointUrl(),
      revocation_url: revokeEndpointUrl(),
      jwks_url: absoluteAppUrl('/.well-known/lumilex/jwks.json'),
      grant_types_supported: ['authorization_code', 'refresh_token', 'urn:ietf:params:oauth:grant-type:token-exchange'],
      manifest_schema_url: absoluteAppUrl('/schemas/app-manifest.v1.json'),
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['private_key_jwt'],
      token_endpoint_auth_signing_alg_values_supported: ['EdDSA'],
      instance_version: instanceVersion(),
    },
    { headers: { 'Cache-Control': 'public, max-age=300' } },
  );
}
