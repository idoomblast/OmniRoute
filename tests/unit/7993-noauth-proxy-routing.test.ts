/**
 * #7993 — sibling no-auth hydration map.
 *
 * Historically "OpenCode Free" had two identities: the no-auth "opencode"
 * provider and the "opencode-zen" gateway that shared its public endpoint, so
 * credential hydration for "opencode-zen" had to look up the "opencode" row
 * for proxies/fingerprints.
 *
 * OpenCode retired external free-tier access: the keyless "opencode" provider is
 * gone from NOAUTH_PROVIDERS and opencode-zen / opencode-go no longer carry
 * anonymousFallback, so there is no sibling to hydrate anymore. The helper must
 * stay identity-only (no retired-id probing) so a keyed connection can never
 * inherit another provider's proxy config.
 */
import test from "node:test";
import assert from "node:assert/strict";

const { getNoAuthHydrationProviderIds } =
  await import("../../src/sse/services/noAuthProviderSiblings.ts");

test("#7993 opencode-zen hydration does not consult the retired 'opencode' sibling", () => {
  assert.deepEqual(getNoAuthHydrationProviderIds("opencode-zen"), ["opencode-zen"]);
});

test("#7993 opencode-go hydration is identity-only", () => {
  assert.deepEqual(getNoAuthHydrationProviderIds("opencode-go"), ["opencode-go"]);
});
