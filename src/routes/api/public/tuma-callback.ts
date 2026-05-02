import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { createHmac, timingSafeEqual } from "crypto";
import { z } from "zod";

/**
 * Public webhook endpoint for Tuma M-Pesa callbacks.
 *
 * Security:
 * - Verifies HMAC SHA-256 signature in `x-tuma-signature` against the raw body
 *   using TUMA_WEBHOOK_SECRET. If the secret is missing the endpoint refuses
 *   all requests (fail-closed).
 * - Uses the service-role admin client because the caller is unauthenticated
 *   (Tuma server). All writes go through SECURITY DEFINER RPCs that scope
 *   to the payment record matched by `tuma_reference`.
 *
 * Idempotency:
 * - Activation/failure RPCs use SELECT ... FOR UPDATE and short-circuit if
 *   the payment is already in a terminal state, so duplicate webhook
 *   deliveries cannot double-extend a subscription.
 */

const CallbackSchema = z.object({
  reference: z.string().min(3).max(120),
  status: z.enum(["success", "failed", "cancelled", "timeout"]),
  receipt: z.string().min(1).max(64).optional(),
  amount: z.number().nonnegative().optional(),
  message: z.string().max(500).optional(),
});

function verifySignature(rawBody: string, signature: string | null, secret: string): boolean {
  if (!signature) return false;
  try {
    const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
    const a = Buffer.from(signature, "utf8");
    const b = Buffer.from(expected, "utf8");
    if (a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export const Route = createFileRoute("/api/public/tuma-callback")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const secret = process.env.TUMA_WEBHOOK_SECRET;
        if (!secret) {
          // Fail-closed: refuse to process anything until the secret is set.
          return new Response("Webhook not configured", { status: 503 });
        }

        const rawBody = await request.text();
        const sig = request.headers.get("x-tuma-signature");

        if (!verifySignature(rawBody, sig, secret)) {
          return new Response("Invalid signature", { status: 401 });
        }

        let parsed;
        try {
          parsed = CallbackSchema.parse(JSON.parse(rawBody));
        } catch (e) {
          console.warn("Tuma webhook: bad payload", e);
          return new Response("Bad payload", { status: 400 });
        }

        if (parsed.status === "success") {
          const { data, error } = await supabaseAdmin.rpc(
            "activate_subscription_payment" as never,
            {
              _tuma_reference: parsed.reference,
              _mpesa_receipt: parsed.receipt ?? null,
              _amount: parsed.amount ?? null,
            } as never
          );
          if (error) {
            console.error("activate_subscription_payment error", error);
            return new Response("Activation failed", { status: 500 });
          }
          return Response.json({ ok: true, result: data });
        }

        // Any non-success outcome → mark failed (idempotent)
        const { error } = await supabaseAdmin.rpc("fail_payment" as never, {
          _tuma_reference: parsed.reference,
          _reason: parsed.message ?? parsed.status,
        } as never);
        if (error) {
          console.error("fail_payment error", error);
          return new Response("Failure handling failed", { status: 500 });
        }
        return Response.json({ ok: true, status: parsed.status });
      },
    },
  },
});
