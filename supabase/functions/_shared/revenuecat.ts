// Authoritative RevenueCat entitlement lookup. Both the client-triggered sync
// (sync-revenuecat-premium) and the webhook use this as the single source of
// truth, so premium is always decided by RevenueCat's API — never by a value a
// caller (or a forged webhook) supplied.

export const PREMIUM_ENTITLEMENT = "premium";

interface RevenueCatSubscriberResponse {
  subscriber?: {
    entitlements?: Record<
      string,
      {
        expires_date?: string | null;
        grace_period_expires_date?: string | null;
      }
    >;
  };
}

export function isEntitlementActive(
  expiresDate?: string | null,
  gracePeriodExpiresDate?: string | null
): boolean {
  const now = Date.now();
  if (gracePeriodExpiresDate && new Date(gracePeriodExpiresDate).getTime() > now) {
    return true;
  }
  if (!expiresDate) return true; // no expiry → lifetime entitlement
  return new Date(expiresDate).getTime() > now;
}

export interface PremiumStatus {
  isPremium: boolean;
  premiumUntil: string | null;
}

/**
 * Fetch a user's authoritative premium status from RevenueCat's REST API.
 * Throws if REVENUECAT_SECRET_KEY is unset or the API call fails — callers
 * should surface that as a 5xx so RevenueCat/the client retries (fail-closed:
 * we never grant premium on an unverified/errored lookup).
 */
export async function fetchRevenueCatPremium(appUserId: string): Promise<PremiumStatus> {
  const key = Deno.env.get("REVENUECAT_SECRET_KEY") ?? "";
  if (!key) throw new Error("REVENUECAT_SECRET_KEY not configured");

  const res = await fetch(
    `https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(appUserId)}`,
    { headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" } }
  );
  if (!res.ok) {
    throw new Error(`RevenueCat API ${res.status}: ${await res.text().catch(() => "")}`);
  }

  const data = (await res.json()) as RevenueCatSubscriberResponse;
  const entitlement = data.subscriber?.entitlements?.[PREMIUM_ENTITLEMENT];
  const isPremium =
    !!entitlement &&
    isEntitlementActive(entitlement.expires_date, entitlement.grace_period_expires_date);
  return { isPremium, premiumUntil: entitlement?.expires_date ?? null };
}
