/**
 * #7993 — sibling provider ids whose no-auth `providerSpecificData`
 * (fingerprints + accountProxies) must also be consulted when hydrating
 * credentials for a provider that shares the same public endpoint.
 *
 * Empty: OpenCode retired external free-tier access, so the keyless "opencode"
 * provider (the only sibling pair) is no longer configured and no gateway
 * inherits its proxy/fingerprint row.
 */
const NOAUTH_SIBLING_PROVIDER_IDS: Record<string, string[]> = {};

/** Provider ids to query when hydrating no-auth `providerSpecificData` for `providerId`. */
export function getNoAuthHydrationProviderIds(providerId: string): string[] {
  return [providerId, ...(NOAUTH_SIBLING_PROVIDER_IDS[providerId] || [])];
}
