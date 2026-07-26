import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders } from "../_shared/cors.ts";
import { respond500 } from "../_shared/validation.ts";
import { fetchRevenueCatPremium } from "../_shared/revenuecat.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SUPABASE_SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const REVENUECAT_SECRET_KEY = Deno.env.get("REVENUECAT_SECRET_KEY") ?? "";

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  if (!REVENUECAT_SECRET_KEY) {
    return new Response(JSON.stringify({ error: "REVENUECAT_SECRET_KEY not configured" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
  });
  const {
    data: { user },
    error: userError,
  } = await userClient.auth.getUser();
  if (userError || !user) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  // No rate limit here: this is a subscription-status sync (cheap RevenueCat
  // read), not a billable AI feature, and it runs on every login/foreground.
  // Capping it would wrongly demote active premium users to free.
  const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);

  try {
    const { isPremium, premiumUntil } = await fetchRevenueCatPremium(user.id);

    const { error } = await admin.rpc("set_user_premium", {
      p_user_id: user.id,
      p_is_premium: isPremium,
      p_premium_until: premiumUntil,
    });
    if (error) throw error;

    return new Response(JSON.stringify({ ok: true, is_premium: isPremium, premium_until: premiumUntil }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error) {
    return respond500(error, "sync-revenuecat-premium");
  }
});
