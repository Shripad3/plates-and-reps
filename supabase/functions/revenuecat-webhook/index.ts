import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders } from "../_shared/cors.ts";
import { respond500 } from "../_shared/validation.ts";
import { fetchRevenueCatPremium } from "../_shared/revenuecat.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const REVENUECAT_WEBHOOK_SECRET = Deno.env.get("REVENUECAT_WEBHOOK_SECRET") ?? "";

interface RevenueCatEvent {
  event?: {
    type?: string;
    app_user_id?: string;
  };
}

/** Length-safe, constant-time string compare (no early-exit timing signal). */
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) {
    mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return mismatch === 0;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const auth = req.headers.get("Authorization") ?? "";
  const expected = REVENUECAT_WEBHOOK_SECRET ? `Bearer ${REVENUECAT_WEBHOOK_SECRET}` : "";
  if (!REVENUECAT_WEBHOOK_SECRET || !timingSafeEqual(auth, expected)) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  try {
    const payload = (await req.json().catch(() => null)) as RevenueCatEvent | null;

    // Reject malformed payloads before touching the database
    if (!payload || typeof payload !== "object") {
      return new Response(JSON.stringify({ error: "Invalid payload" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const event = payload.event;
    const userId = event?.app_user_id;

    if (typeof userId !== "string" || !userId.trim()) {
      return new Response(JSON.stringify({ ok: true, skipped: "no user" }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (typeof event?.type !== "string") {
      return new Response(JSON.stringify({ ok: true, skipped: "no event type" }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Do NOT trust the payload's claimed entitlement. Treat the webhook as a
    // signal only and re-fetch the authoritative status from RevenueCat's API,
    // so a forged webhook (even one with a leaked shared secret) can't grant or
    // revoke premium. If the lookup fails we throw → 5xx → RevenueCat retries.
    const { isPremium, premiumUntil } = await fetchRevenueCatPremium(userId);

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);
    const { error } = await supabase.rpc("set_user_premium", {
      p_user_id: userId,
      p_is_premium: isPremium,
      p_premium_until: premiumUntil,
    });

    if (error) throw error;

    return new Response(JSON.stringify({ ok: true, is_premium: isPremium }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error) {
    return respond500(error, "revenuecat-webhook");
  }
});
