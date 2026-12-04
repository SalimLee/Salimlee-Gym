import { describe, expect, it } from "vitest";
import {
  cancelAtFuer,
  invoiceSubscriptionId,
  kuendigungZum,
} from "../billing-rules";

describe("invoiceSubscriptionId", () => {
  it("liest das Abo aus parent.subscription_details (API dahlia)", () => {
    expect(
      invoiceSubscriptionId({
        parent: { subscription_details: { subscription: "sub_neu" } },
      }),
    ).toBe("sub_neu");
  });
  it("faellt auf das alte Top-Level-Feld zurueck", () => {
    expect(invoiceSubscriptionId({ subscription: { id: "sub_alt" } })).toBe(
      "sub_alt",
    );
  });
  it("liefert null ohne Abo", () => {
    expect(invoiceSubscriptionId({ parent: null })).toBeNull();
  });
});

describe("kuendigungZum (14 Tage zum Monatsende, nicht vor Ende der Mindestlaufzeit)", () => {
  const am = (s: string) => new Date(`${s}T12:00:00`);
  it("genug Vorlauf: zum Ende des laufenden Monats", () => {
    expect(kuendigungZum(am("2026-12-04"))).toBe("2026-12-31");
  });
  it("weniger als 14 Tage: zum Ende des Folgemonats", () => {
    expect(kuendigungZum(am("2026-12-20"))).toBe("2027-01-31");
  });
  it("in der Mindestlaufzeit: frühestens zu deren Ende", () => {
    // 6 Monate ab 01.05. → end_date 01.11., gebunden bis 31.10.
    expect(kuendigungZum(am("2026-08-10"), "2026-11-01")).toBe("2026-10-31");
  });
  it("Bindung endet mitten im Monat: zum Ende dieses Monats", () => {
    expect(kuendigungZum(am("2026-08-10"), "2026-11-05")).toBe("2026-11-30");
  });
  it("Mindestlaufzeit vorbei: nur noch die Frist zählt", () => {
    expect(kuendigungZum(am("2026-12-04"), "2026-11-01")).toBe("2026-12-31");
  });
  it("cancel_at ist der 1. des Folgemonats, 00:00 UTC (= Abrechnungsanker)", () => {
    expect(cancelAtFuer("2026-11-30")).toBe(1796083200);
  });
});
