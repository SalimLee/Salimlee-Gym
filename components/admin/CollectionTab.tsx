"use client";

import { useCallback, useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminHeaders } from "@/lib/admin-headers";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  Snackbar,
  type BadgeTone,
} from "./ui";

interface Candidate {
  stripeCustomerId: string;
  name: string;
  email: string | null;
  memberId: string | null;
  lastSent: string | null;
  ready: boolean;
  readyOn: string | null;
  invoices: {
    id: string;
    number: string | null;
    label: string;
    cents: number;
  }[];
  totalCents: number;
  missing: string[];
  minor: boolean;
}

interface CollectionCase {
  id: string;
  stripe_customer_id: string;
  name: string | null;
  status: string;
  principal_cents: number;
  reference_number: string | null;
  missing_fields: unknown;
  last_error: string | null;
  handed_over_at: string | null;
  balance: { open_cents?: number } | null;
}

interface Overview {
  configured: boolean;
  environment: string | null;
  auto: boolean;
  candidates: Candidate[];
  cases: CollectionCase[];
  note?: string;
}

const euro = (cents: number) =>
  (cents / 100).toLocaleString("de-DE", { style: "currency", currency: "EUR" });
const datum = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("de-DE") : "—";

const STATUS: Record<string, { label: string; tone: BadgeTone }> = {
  draft: { label: "Entwurf – Angaben fehlen", tone: "warning" },
  submitted: { label: "Bei paywise in Prüfung", tone: "info" },
  accepted: { label: "Inkasso läuft", tone: "brand" },
  rejected: { label: "Abgelehnt", tone: "danger" },
  withdrawn: { label: "Zurückgezogen", tone: "neutral" },
  expired: { label: "Abgelaufen", tone: "neutral" },
  closed: { label: "Erledigt", tone: "success" },
};

export default function CollectionTab({
  supabase,
}: {
  supabase: SupabaseClient;
}) {
  const [data, setData] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [snackbar, setSnackbar] = useState<{
    message: string;
    tone: "success" | "danger" | "info";
  } | null>(null);

  const showSnackbar = useCallback(
    (message: string, tone: "success" | "danger" | "info" = "success") => {
      setSnackbar({ message, tone });
      setTimeout(() => setSnackbar(null), 5000);
    },
    [],
  );

  const load = useCallback(async () => {
    setLoading(true);
    const res = await fetch("/api/collection", {
      headers: await adminHeaders(supabase),
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok) setData(json);
    else
      showSnackbar(
        json.error || "Inkasso-Übersicht konnte nicht geladen werden",
        "danger",
      );
    setLoading(false);
  }, [supabase, showSnackbar]);

  useEffect(() => {
    load();
  }, [load]);

  const handover = async (c: Candidate) => {
    const ok = window.confirm(
      `${c.name}: ${c.invoices.length} Rechnung(en) über ${euro(c.totalCents)} an paywise übergeben?\n\n` +
        "Danach mahnt das Gym für diese Rechnungen nicht mehr, Stripe bucht sie nicht mehr ab, und paywise " +
        "treibt die Forderung ein. Nur übergeben, wenn die Forderung unstrittig ist.",
    );
    if (!ok) return;
    setBusy(c.stripeCustomerId);
    const res = await fetch("/api/collection/handover", {
      method: "POST",
      headers: await adminHeaders(supabase),
      body: JSON.stringify({ stripeCustomerId: c.stripeCustomerId }),
    });
    const json = await res.json().catch(() => ({}));
    setBusy(null);
    if (res.ok) showSnackbar(json.message || "An paywise übergeben");
    else showSnackbar(json.error || "Übergabe fehlgeschlagen", "danger");
    load();
  };

  if (loading && !data)
    return (
      <Card>
        <p className="admin-body">Lade Inkasso-Übersicht…</p>
      </Card>
    );
  if (!data) return null;

  const ready = data.candidates.filter((c) => c.ready);
  const waiting = data.candidates.filter((c) => !c.ready);

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader
          eyebrow="Forderungsmanagement"
          title="Inkasso (paywise)"
          description="Mitglieder, die auf drei Mahnungen nicht reagiert haben. Übergabe pro Mitglied mit allen überfälligen Rechnungen."
          actions={
            <Button size="sm" onClick={load} disabled={loading}>
              Aktualisieren
            </Button>
          }
        />
        <div className="flex flex-wrap gap-2">
          {data.configured ? (
            <Badge
              tone={data.environment === "production" ? "success" : "warning"}
              dot
            >
              paywise verbunden (
              {data.environment === "production" ? "Produktion" : "Sandbox"})
            </Badge>
          ) : (
            <Badge tone="danger" dot>
              paywise nicht eingerichtet – PAYWISE_API_KEY / PAYWISE_SANDBOX_KEY fehlt
            </Badge>
          )}
          <Badge tone={data.auto ? "brand" : "neutral"}>
            {data.auto
              ? "Automatische Übergabe an"
              : "Übergabe nur per Freigabe"}
          </Badge>
        </div>
        {data.note && <p className="admin-caption mt-3">{data.note}</p>}
      </Card>

      <Card>
        <CardHeader
          title="Bereit zur Übergabe"
          description="Letzte Mahnung verschickt und Frist von 7 Tagen abgelaufen."
        />
        {ready.length === 0 ? (
          <EmptyState
            title="Keine Fälle"
            description="Niemand ist gerade reif für das Inkasso."
          />
        ) : (
          <div className="divide-y divide-admin-border">
            {ready.map((c) => (
              <div
                key={c.stripeCustomerId}
                className="py-4 flex flex-col md:flex-row md:items-start gap-4"
              >
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold">{c.name}</span>
                    {c.minor && <Badge tone="warning">minderjährig</Badge>}
                    <span className="admin-caption">
                      letzte Mahnung {datum(c.lastSent)}
                    </span>
                  </div>
                  <ul className="admin-body mt-1 space-y-0.5">
                    {c.invoices.map((i) => (
                      <li key={i.id}>
                        {i.label}
                        {i.number ? ` (${i.number})` : ""}: {euro(i.cents)}
                      </li>
                    ))}
                  </ul>
                  {c.missing.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 mt-2">
                      {c.missing.map((m) => (
                        <Badge key={m} tone="danger">
                          fehlt: {m}
                        </Badge>
                      ))}
                    </div>
                  )}
                </div>
                <div className="flex flex-col items-start md:items-end gap-2 shrink-0">
                  <span className="text-lg font-bold">
                    {euro(c.totalCents)}
                  </span>
                  <Button
                    variant="danger"
                    size="sm"
                    disabled={
                      !data.configured || c.missing.length > 0 || busy !== null
                    }
                    onClick={() => handover(c)}
                  >
                    {busy === c.stripeCustomerId
                      ? "Übergebe…"
                      : "An Inkasso übergeben"}
                  </Button>
                  {c.missing.length > 0 && (
                    <span className="admin-caption">
                      Erst Stammdaten im Mitglieder-Tab ergänzen
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {waiting.length > 0 && (
        <Card>
          <CardHeader title="Noch nicht übergabebereit" description="Frist nach der letzten Mahnung läuft noch, oder der Fall muss erst geklärt werden." />
          <div className="divide-y divide-admin-border">
            {waiting.map((c) => (
              <div
                key={c.stripeCustomerId}
                className="py-3 flex items-center justify-between gap-4"
              >
                <span>{c.name}</span>
                <span className="admin-caption">{euro(c.totalCents)} · {c.readyOn ? `übergabebereit ab ${datum(c.readyOn)}` : c.missing[0] || "noch keine letzte Mahnung"}</span>
              </div>
            ))}
          </div>
        </Card>
      )}

      <Card>
        <CardHeader title="Fälle bei paywise" />
        {data.cases.length === 0 ? (
          <EmptyState title="Noch keine Fälle" />
        ) : (
          <div className="divide-y divide-admin-border">
            {data.cases.map((f) => {
              const s = STATUS[f.status] || {
                label: f.status,
                tone: "neutral" as BadgeTone,
              };
              return (
                <div
                  key={f.id}
                  className="py-3 flex flex-col md:flex-row md:items-center gap-2 md:gap-4"
                >
                  <span className="flex-1 font-semibold">
                    {f.name || f.stripe_customer_id}
                  </span>
                  <Badge tone={s.tone} dot>
                    {s.label}
                  </Badge>
                  <span className="admin-caption">
                    Aktenzeichen {f.reference_number || "—"}
                  </span>
                  <span className="admin-caption">
                    übergeben {datum(f.handed_over_at)}
                  </span>
                  <span className="font-semibold">
                    {euro(f.principal_cents)}
                    {typeof f.balance?.open_cents === "number" && (
                      <span className="admin-caption">
                        {" "}
                        · offen {euro(f.balance.open_cents)}
                      </span>
                    )}
                  </span>
                  {f.last_error && (
                    <span className="admin-caption text-status-danger">
                      {f.last_error}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {snackbar && <Snackbar message={snackbar.message} tone={snackbar.tone} />}
    </div>
  );
}
