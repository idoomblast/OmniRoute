import {
  isAntigravityQuotaVisibleNonChatModelId,
  isUserCallableAntigravityModelId,
  toClientAntigravityModelId,
} from "@omniroute/open-sse/config/antigravityModelAliases.ts";
import { isDisabledAntigravityModelId } from "@omniroute/open-sse/config/antigravityThinkingLevels.ts";
import { isDiscoverableAgyModelId } from "@omniroute/open-sse/config/agyModels.ts";

type JsonRecord = Record<string, unknown>;

export function isRecord(value: unknown): value is JsonRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function isUsageQuotaKeyAllowed(provider: string, quotaKey: string): boolean {
  if (quotaKey === "credits" || quotaKey === "models") return true;
  // `gemini-4-*-disabled` buckets are advertised by the cli catalog for accounts that
  // are NOT entitled to those tiers (no quota, 404 on generation). The permissive AGY
  // discovery predicate accepts them, so this boundary — which both the live response
  // and the cached read pass through — is where they must be dropped, for BOTH
  // surfaces that share the Cloud Code catalog.
  if (
    (provider === "antigravity" || provider === "agy") &&
    isDisabledAntigravityModelId(quotaKey)
  ) {
    return false;
  }
  // Quota visibility is BROADER than chat-callable: the usage service also emits the
  // weekly group buckets (`<family>_weekly` from the quota summary) and image models
  // that expose their own quota. Those are legitimate rows. Unknown junk keys are still
  // dropped — the predicate deliberately does not fall back to "any discoverable id".
  if (provider === "antigravity") {
    return (
      /_weekly$/.test(quotaKey) ||
      isUserCallableAntigravityModelId(quotaKey) ||
      isAntigravityQuotaVisibleNonChatModelId(quotaKey)
    );
  }
  if (provider === "agy") return isDiscoverableAgyModelId(quotaKey);
  return true;
}

export function normalizeUsageQuotaKey(provider: string, quotaKey: string): string | null {
  if (quotaKey === "credits" || quotaKey === "models") return quotaKey;
  if (provider === "antigravity" || provider === "agy") {
    const clientKey = toClientAntigravityModelId(quotaKey);
    return isUsageQuotaKeyAllowed(provider, clientKey) ? clientKey : null;
  }
  return isUsageQuotaKeyAllowed(provider, quotaKey) ? quotaKey : null;
}

export function normalizeUsageQuotasForProvider(
  provider: string,
  quotas: JsonRecord | null | undefined
): JsonRecord | null {
  if (!isRecord(quotas)) return quotas ?? null;

  const normalized: JsonRecord = {};
  let changed = false;

  for (const [quotaKey, quota] of Object.entries(quotas)) {
    const normalizedKey = normalizeUsageQuotaKey(provider, quotaKey);
    if (!normalizedKey) {
      changed = true;
      continue;
    }

    const existing = normalized[normalizedKey];
    if (existing && isRecord(existing) && isRecord(quota)) {
      const existingSource = String(existing.quotaSource ?? "");
      const nextSource = String(quota.quotaSource ?? "");
      const sourceRank: Record<string, number> = {
        fetchAvailableModels: 0,
        localUsageHistory: 1,
        retrieveUserQuota: 2,
      };
      if ((sourceRank[existingSource] ?? 0) > (sourceRank[nextSource] ?? 0)) {
        continue;
      }
    }

    normalized[normalizedKey] = quota as JsonRecord;
    if (normalizedKey !== quotaKey) changed = true;
  }

  return changed ? normalized : quotas;
}

export function sanitizeUsageQuotasForProvider(provider: string, usage: JsonRecord): JsonRecord {
  if (provider !== "antigravity" && provider !== "agy") return usage;

  let sanitized = usage;
  if (isRecord(usage.quotas)) {
    const quotas = normalizeUsageQuotasForProvider(provider, usage.quotas);
    if (quotas !== usage.quotas) sanitized = { ...sanitized, quotas };
  }
  // `modelQuotas` (per-model windows) is a second quota map on the same response;
  // leaving it raw lets a disabled bucket survive the boundary.
  if (isRecord(usage.modelQuotas)) {
    const modelQuotas = normalizeUsageQuotasForProvider(provider, usage.modelQuotas);
    if (modelQuotas !== usage.modelQuotas) sanitized = { ...sanitized, modelQuotas };
  }
  return sanitized;
}
