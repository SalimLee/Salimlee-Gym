import { describe, expect, it } from "vitest";
import {
  handoverReadyOn,
  invoiceLabel,
  missingForHandover,
  splitName,
} from "../collection";

const adult = {
  name: "Anna Maria Muster",
  street: "Wörthstraße 17",
  postal_code: "72764",
  city: "Reutlingen",
  birth_date: "1990-04-02",
};

describe("splitName", () => {
  it("letztes Wort ist der Nachname", () => {
    expect(splitName("Anna Maria Muster")).toEqual({
      firstName: "Anna Maria",
      lastName: "Muster",
    });
  });
  it("ein Wort: kein Nachname", () => {
    expect(splitName("Anna")).toEqual({ firstName: "Anna", lastName: "" });
  });
});

describe("handoverReadyOn", () => {
  it("7 Tage nach der letzten Mahnung", () => {
    expect(handoverReadyOn(3, "2026-12-14")).toBe("2026-12-21");
  });
  it("vor Stufe 3 nie", () => {
    expect(handoverReadyOn(2, "2026-12-14")).toBeNull();
  });
  it("ohne Datum nie", () => {
    expect(handoverReadyOn(3, "")).toBeNull();
  });
});

describe("missingForHandover", () => {
  it("vollständiger Erwachsener ist übergabefähig", () => {
    expect(missingForHandover(adult, "2025-01-10")).toEqual([]);
  });
  it("meldet fehlende Anschrift und Vertragsdatum", () => {
    expect(
      missingForHandover({ ...adult, street: "", postal_code: "7276" }, null),
    ).toEqual(["Straße", "PLZ", "Vertragsdatum"]);
  });
  it("minderjährig bei Vertragsabschluss: Erziehungsberechtigte sind Pflicht", () => {
    const kind = { ...adult, birth_date: "2012-05-01" };
    expect(missingForHandover(kind, "2025-01-10")).toEqual([
      "Erziehungsberechtigte/r",
    ]);
    expect(
      missingForHandover(
        { ...kind, guardian_first_name: "Eva", guardian_last_name: "Muster" },
        "2025-01-10",
      ),
    ).toEqual([]);
  });
});

describe("invoiceLabel", () => {
  it("Abo-Rechnung zeigt den Beitragsmonat", () => {
    const start = Date.parse("2026-11-01T00:00:00Z") / 1000;
    expect(
      invoiceLabel({
        id: "in_1",
        created: start,
        billing_reason: "subscription_cycle",
        lines: { data: [{ period: { start } }] },
      }),
    ).toBe("Beitrag November 2026");
  });
  it("sonst Beschreibung oder Nummer", () => {
    expect(
      invoiceLabel({
        id: "in_2",
        number: "A-1",
        created: 0,
        billing_reason: "manual",
      }),
    ).toBe("Rechnung A-1");
  });
});
