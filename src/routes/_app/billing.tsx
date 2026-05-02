import { createFileRoute } from "@tanstack/react-router";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/lib/auth-context";
import { CheckCircle2, CreditCard, Loader2, Phone, ShieldAlert } from "lucide-react";
import { formatDateDMY } from "@/lib/format";
import { useState } from "react";
import { toast } from "sonner";

export const Route = createFileRoute("/_app/billing")({
  head: () => ({ meta: [{ title: "Billing — InventoryMS" }] }),
  component: Billing,
});

type PaymentState =
  | { kind: "idle" }
  | { kind: "initiating" }
  | { kind: "success"; receipt: string | null }
  | { kind: "failed"; reason: string };

function Billing() {
  const { tenant, profile } = useAuth();
  const trialEnds = tenant?.trial_ends_at;
  const expiresAt = tenant?.subscription_expires_at;

  const [phone, setPhone] = useState("");
  const [state, setState] = useState<PaymentState>({ kind: "idle" });

  const isOwner = profile?.role === "owner";

  // ✅ M-Pesa disabled safely
  const handlePay = async () => {
    if (!phone.trim()) {
      toast.error("Enter your M-Pesa phone number");
      return;
    }

    setState({ kind: "initiating" });

    setTimeout(() => {
      setState({
        kind: "failed",
        reason: "M-Pesa payments are not enabled yet",
      });
      toast.error("Payments are currently disabled");
    }, 1500);
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Subscription & billing</h1>
        <p className="text-sm text-muted-foreground">Manage your InventoryMS plan.</p>
      </div>

      <Card className="overflow-hidden">
        <div className="bg-primary p-6 text-primary-foreground">
          <div className="flex items-start justify-between">
            <div>
              <div className="text-sm opacity-90">Current plan</div>
              <div className="mt-1 text-2xl font-bold">Pro — KES 2,000 / month</div>
              <div className="mt-2 inline-block rounded-full bg-white/15 px-3 py-1 text-xs font-semibold uppercase tracking-wide">
                {tenant?.subscription_status ?? "—"}
              </div>
            </div>
            <CreditCard className="h-8 w-8 opacity-80" />
          </div>
        </div>

        <div className="space-y-4 p-6">
          {tenant?.subscription_status === "trial" && (
            <div className="rounded-lg bg-warning/15 p-4 text-sm">
              Your free trial ends on{" "}
              <span className="font-semibold">{formatDateDMY(trialEnds)}</span>.
            </div>
          )}

          {tenant?.subscription_status === "active" && expiresAt && (
            <div className="rounded-lg bg-success/15 p-4 text-sm">
              Subscription active until{" "}
              <span className="font-semibold">{formatDateDMY(expiresAt)}</span>.
            </div>
          )}

          {(tenant?.subscription_status === "expired" ||
            tenant?.subscription_status === "cancelled") && (
            <div className="flex items-start gap-3 rounded-lg bg-destructive/15 p-4 text-sm text-destructive">
              <ShieldAlert className="h-5 w-5 shrink-0" />
              <div>Your subscription is inactive. Renew below to unlock InventoryMS.</div>
            </div>
          )}

          <div className="space-y-2">
            {[
              "Unlimited products & categories",
              "Sales, purchases & deliveries",
              "Invoices, bills & PDF export",
              "Role-based staff access",
              "Excel export everywhere",
            ].map((b) => (
              <div key={b} className="flex items-center gap-3 text-sm">
                <CheckCircle2 className="h-5 w-5 text-primary" />
                <span>{b}</span>
              </div>
            ))}
          </div>

          <div className="rounded-lg border bg-muted/40 p-4">
            <div className="mb-3 flex items-center gap-2">
              <span className="rounded bg-success/10 px-2 py-0.5 text-xs font-semibold text-success">
                M-PESA
              </span>
              <span className="text-sm font-medium">
                Pay with M-Pesa STK Push
              </span>
            </div>

            {!isOwner ? (
              <p className="text-sm text-muted-foreground">
                Only the workspace owner can renew the subscription.
              </p>
            ) : state.kind === "success" ? (
              <div className="rounded-md bg-success/10 p-3 text-sm">
                <div className="font-semibold text-success">
                  Payment received ✓
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div>
                  <Label htmlFor="phone" className="text-xs">
                    Safaricom phone number
                  </Label>
                  <div className="mt-1 flex items-center gap-2">
                    <Phone className="h-4 w-4 text-muted-foreground" />
                    <Input
                      id="phone"
                      placeholder="07xx xxx xxx"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      disabled={state.kind === "initiating"}
                      inputMode="tel"
                    />
                  </div>
                </div>

                {state.kind === "failed" && (
                  <div className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
                    {state.reason}
                  </div>
                )}

                <Button
                  onClick={handlePay}
                  disabled={state.kind === "initiating"}
                  className="bg-primary hover:opacity-90"
                >
                  {state.kind === "initiating" ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      Processing...
                    </>
                  ) : (
                    "Pay KES 2,000 with M-Pesa"
                  )}
                </Button>
              </div>
            )}
          </div>
        </div>
      </Card>
    </div>
  );
}