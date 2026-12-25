import { describe, expect, it } from "vitest";
import { contractStammdaten, isMinor, parsePlzOrt } from "../stammdaten";

describe("parsePlzOrt", () => {
  it("trennt PLZ und Ort", () => {
    expect(parsePlzOrt("72764 Reutlingen")).toEqual({
      postalCode: "72764",
      city: "Reutlingen",
    });
  });
  it("behaelt mehrteilige Orte und schneidet Leerzeichen ab", () => {
    expect(parsePlzOrt("  72574  Bad Urach ")).toEqual({
      postalCode: "72574",
      city: "Bad Urach",
    });
  });
  it("nur PLZ ohne Ort ist unvollstaendig", () => {
    expect(parsePlzOrt("72764")).toBeNull();
  });
  it("nur Ort ohne PLZ ist unvollstaendig", () => {
    expect(parsePlzOrt("Reutlingen")).toBeNull();
  });
  it("vierstellige PLZ ist keine deutsche", () => {
    expect(parsePlzOrt("7276 Reutlingen")).toBeNull();
  });
});

describe("isMinor", () => {
  it("17 Jahre: minderjaehrig", () => {
    expect(isMinor("2009-06-01", "2026-12-25")).toBe(true);
  });
  it("am 18. Geburtstag volljaehrig", () => {
    expect(isMinor("2008-12-25", "2026-12-25")).toBe(false);
  });
  it("einen Tag vor dem 18. Geburtstag noch minderjaehrig", () => {
    expect(isMinor("2008-12-26", "2026-12-25")).toBe(true);
  });
  it("ohne Geburtsdatum nicht minderjaehrig", () => {
    expect(isMinor("", "2026-12-25")).toBe(false);
  });
});

describe("contractStammdaten", () => {
  it("bildet Formular auf members-Spalten ab", () => {
    expect(
      contractStammdaten({
        strasse: " Wörthstrasse 17 ",
        plzOrt: "72764 Reutlingen",
        geburtsdatum: "2012-03-04",
        erziehungsberechtigterVorname: "Ana",
        erziehungsberechtigterNachname: "Muster",
        erziehungsberechtigterStrasse: "",
        erziehungsberechtigterPlzOrt: "",
      }),
    ).toEqual({
      street: "Wörthstrasse 17",
      postal_code: "72764",
      city: "Reutlingen",
      birth_date: "2012-03-04",
      guardian_first_name: "Ana",
      guardian_last_name: "Muster",
      guardian_street: null,
      guardian_postal_code: null,
      guardian_city: null,
    });
  });
});
