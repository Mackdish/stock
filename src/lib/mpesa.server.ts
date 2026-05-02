import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { z } from "zod";

const SUBSCRIPTION_AMOUNT = 2000; // KES 2,000 / month

const StkInputSchema = z.object({
  phone: z.string().min(9).max(15).regex(/^\+?\d+$/, "Invalid phone number"),
});

function normalizeKenyanMsisdn(raw: string): string {
  // Accept: 07xxxxxxxx, 7xxxxxxxx, +2547xxxxxxxx, 2547xxxxxxxx → 2547xxxxxxxx
  const digits = raw.replace(/\D/g, "");
  if (digits.startsWith("254")) return digits;
  if (digits.startsWith("0")) return "254" + digits.slice(1);
  if (digits.startsWith("7") || digits.startsWith("1")) return "254" + digits;
  return digits;
}

/**
 * Initiate an M-Pesa STK Push via Tuma API for the authenticated tenant's
 * subscription. Records a `pending` payment row keyed by the Tuma reference
 * so the webhook can match the callback back to the right tenant.
 */
export const initiateSubscriptionStkPush = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => StkInputSchema.parse(input))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;

    // Resolve the tenant for this user via authenticated client (RLS-safe)
    const { data: profile, error: profErr } = await supabase
      .from("profiles")
      .select("tenant_id, role")
      .eq("id", userId)
      .maybeSingle();

    if (profErr || !profile?.tenant_id) {
      throw new Error("No tenant for current user");
    }

    if (profile.role !== "owner") {
      throw new Error("Only the workspace owner can pay for the subscription");
    }

    const tenantId = profile.tenant_id;
    const msisdn = normalizeKenyanMsisdn(data.phone);

    const TUMA_API_BASE_URL = process.env.TUMA_API_BASE_URL;
    const TUMA_API_KEY = process.env.TUMA_API_KEY;
    const TUMA_SHORTCODE = process.env.TUMA_SHORTCODE;

    // Build a unique merchant reference we control. Tuma will echo this back.
    const tumaReference = `SUB-${tenantId.slice(0, 8)}-${Date.now()}`;

    // Build callback URL from request host
    const { getRequest } = await import("@tanstack/react-start/server");
    const req = getRequest();
    const proto = req.headers.get("x-forwarded-proto") ?? "https";
    const host = req.headers.get("host") ?? "";
    const callbackUrl = `${proto}://${host}/api/public/tuma-callback`;

    // Insert pending payment FIRST so we have idempotency anchor even if Tuma fails
    const { error: insErr } = await supabaseAdmin.from("payments").insert({
      tenant_id: tenantId,
      amount: SUBSCRIPTION_AMOUNT,
      phone_number: msisdn,
      status: "pending",
      purpose: "subscription",
      tuma_reference: tumaReference,
    });
    if (insErr) {
      console.error("payment insert failed", insErr);
      throw new Error("Failed to create payment record");
    }

    // If Tuma is not configured yet, return a clear message but keep pending row
    if (!TUMA_API_BASE_URL || !TUMA_API_KEY || !TUMA_SHORTCODE) {
      return {
        ok: false,
        configured: false,
        tumaReference,
        message:
          "M-Pesa is not yet configured. Add TUMA_API_KEY, TUMA_API_BASE_URL and TUMA_SHORTCODE in Cloud secrets to enable live payments.",
      };
    }

    // Call Tuma STK Push
    try {
      const res = await fetch(`${TUMA_API_BASE_URL.replace(/\/$/, "")}/stk-push`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${TUMA_API_KEY}`,
        },
        body: JSON.stringify({
          shortcode: TUMA_SHORTCODE,
          phone: msisdn,
          amount: SUBSCRIPTION_AMOUNT,
          reference: tumaReference,
          description: "InventoryMS subscription",
          callback_url: callbackUrl,
        }),
      });

      const json = (await res.json().catch(() => ({}))) as { message?: string };

      if (!res.ok) {
        await supabaseAdmin
          .from("payments")
          .update({ status: "failed", failure_reason: `Tuma ${res.status}` })
          .eq("tuma_reference", tumaReference);
        return {
          ok: false,
          configured: true,
          tumaReference,
          message: json.message || `Tuma rejected the request (${res.status})`,
        };
      }

      return { ok: true, configured: true, tumaReference, message: "STK Push sent. Approve on your phone." };
    } catch (err) {
      console.error("Tuma STK push error", err);
      await supabaseAdmin
        .from("payments")
        .update({ status: "failed", failure_reason: "Network error contacting Tuma" })
        .eq("tuma_reference", tumaReference);
      return {
        ok: false,
        configured: true,
        tumaReference,
        message: "Could not reach M-Pesa provider. Please try again.",
      };
    }
  });

const StatusInputSchema = z.object({
  tumaReference: z.string().min(3).max(120),
});

/** Poll the status of a payment we initiated. */
export const getPaymentStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => StatusInputSchema.parse(input))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;

    const { data: profile } = await supabase
      .from("profiles")
      .select("tenant_id")
      .eq("id", userId)
      .maybeSingle();

    if (!profile?.tenant_id) throw new Error("No tenant");

    const { data: payment } = await supabase
      .from("payments")
      .select("status, mpesa_receipt_number, failure_reason")
      .eq("tuma_reference", data.tumaReference)
      .eq("tenant_id", profile.tenant_id)
      .maybeSingle();

    return { payment: payment ?? null };
  });
