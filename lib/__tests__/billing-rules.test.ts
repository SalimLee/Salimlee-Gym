import { describe, expect, it } from "vitest";
import { cancelAtFuer, invoiceSubscriptionId, kuendigungZum, naechsteMahnstufe, serviceFeeCyclesDue } from "../billing-rules";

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

describe('serviceFeeCyclesDue (eine Pauschale je volle 6 Monate)', () => {
  const unix = (s: string) => Date.parse(`${s}T10:00:00Z`) / 1000
  it('vor Monat 6 nichts', () => {
    expect(serviceFeeCyclesDue(unix('2026-07-15'), new Date('2026-12-04T12:00:00Z'))).toBe(0)
  })
  it('ab der Rechnung im 6. Monat eine', () => {
    expect(serviceFeeCyclesDue(unix('2026-05-05'), new Date('2026-11-01T01:00:00Z'))).toBe(1)
  })
  it('im 12. Monat die zweite', () => {
    expect(serviceFeeCyclesDue(unix('2026-04-14'), new Date('2027-04-01T01:00:00Z'))).toBe(2)
  })
})

describe('naechsteMahnstufe', () => {
  const heute = new Date('2026-12-04T18:00:00Z')
  it('erste Erinnerung', () => {
    expect(naechsteMahnstufe(0, null, heute)).toEqual({ senden: true, stufe: 1 })
  })
  it('nicht oefter als alle 7 Tage', () => {
    expect(naechsteMahnstufe(1, '2026-11-30', heute)).toEqual({ senden: false, stufe: 1 })
  })
  it('nach 7 Tagen die naechste Stufe', () => {
    expect(naechsteMahnstufe(1, '2026-11-27', heute)).toEqual({ senden: true, stufe: 2 })
  })
  it('nach der letzten Mahnung keine Mail mehr', () => {
    expect(naechsteMahnstufe(3, '2026-10-01', heute)).toEqual({ senden: false, stufe: 3 })
  })
})
