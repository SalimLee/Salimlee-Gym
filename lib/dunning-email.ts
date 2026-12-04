/**
 * Mails des automatischen Mahnwesens (Cron) — gleiche Optik wie die übrigen Gym-Mails.
 */

export interface MahnPosten {
  label: string;
  cents: number;
  url: string;
}

const eur = (cents: number) =>
  `${(cents / 100).toFixed(2).replace(".", ",")} €`;

function layout(heading: string, body: string): string {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"></head>
  <body style="font-family:Arial,sans-serif;background:#09090b;margin:0;padding:20px">
  <div style="max-width:600px;margin:0 auto;background:#18181b;border-radius:16px;overflow:hidden;border:1px solid rgba(176,0,0,0.3)">
    <div style="background:linear-gradient(to right,#b00000,#900000);padding:30px;text-align:center">
      <div style="font-size:32px;font-weight:900;color:#fff">SALIM LEE</div>
      <div style="color:#fff;letter-spacing:3px;font-size:12px;opacity:.9">BOXING &amp; FITNESS GYM</div>
    </div>
    <div style="padding:40px 30px">
      <h2 style="color:#ffa500;margin:0 0 10px">${heading}</h2>
      ${body}
      <p style="color:#a1a1aa;line-height:1.8">Fragen? <a href="mailto:info@salimlee-gym.de" style="color:#b00000">info@salimlee-gym.de</a> · +49 151 68457943</p>
      <p style="color:#a1a1aa;margin-top:24px">Sportliche Grüße,<br><strong style="color:#b00000">Dein Salim Lee Team</strong></p>
    </div>
    <div style="background:#09090b;padding:20px;text-align:center;color:#71717a;font-size:12px">Salim Lee Boxing &amp; Fitness Gym · Wörthstrasse 17, 72764 Reutlingen</div>
  </div></body></html>`;
}

const STUFEN: Record<
  number,
  { subject: string; heading: string; intro: string; schluss: string }
> = {
  1: {
    subject: "Zahlungserinnerung – Salim Lee Gym",
    heading: "Offene Beiträge",
    intro:
      "bei uns sind noch Beiträge für deine Mitgliedschaft offen. Vielleicht ist das nur untergegangen — mit den Buttons unten kannst du sie direkt per Karte oder Lastschrift begleichen.",
    schluss:
      'Bitte begleiche die Beträge innerhalb von <strong style="color:#fafafa">7 Tagen</strong>. Hat sich deine Bankverbindung geändert? Dann melde dich kurz bei uns.',
  },
  2: {
    subject: "Mahnung – Salim Lee Gym",
    heading: "Mahnung: Beiträge weiterhin offen",
    intro:
      "trotz unserer Erinnerung sind die folgenden Beiträge für deine Mitgliedschaft noch nicht bei uns eingegangen.",
    schluss:
      'Bitte begleiche die Beträge innerhalb von <strong style="color:#fafafa">7 Tagen</strong>. Laut Vertrag können bei Zahlungsverzug Mahngebühren anfallen und die Mitgliedschaft gesperrt werden.',
  },
  3: {
    subject: "Letzte Mahnung – Salim Lee Gym",
    heading: "Letzte Mahnung",
    intro:
      "trotz Erinnerung und Mahnung sind die folgenden Beiträge für deine Mitgliedschaft weiterhin offen. Dies ist unsere letzte Mahnung.",
    schluss:
      'Sind die Beträge nicht innerhalb von <strong style="color:#fafafa">7 Tagen</strong> beglichen, behalten wir uns vor, die Forderung ohne weitere Ankündigung an ein Inkassounternehmen zu übergeben. Die dadurch entstehenden Kosten gehen zu deinen Lasten.',
  },
};

export function buildDunningEmail(p: {
  name: string;
  stufe: number;
  posten: MahnPosten[];
}): { subject: string; html: string } {
  const s = STUFEN[Math.min(Math.max(p.stufe, 1), 3)];
  const summe = p.posten.reduce((a, b) => a + b.cents, 0);
  const zeilen = p.posten
    .map(
      (x) => `<tr>
        <td style="color:#fafafa;padding:10px 0;border-bottom:1px solid #27272a">${x.label}</td>
        <td style="color:#fafafa;padding:10px 0;border-bottom:1px solid #27272a;text-align:right;white-space:nowrap">${eur(x.cents)}</td>
        <td style="padding:10px 0 10px 14px;border-bottom:1px solid #27272a;text-align:right"><a href="${x.url}" style="display:inline-block;padding:8px 16px;background:#b00000;color:#fff;font-weight:bold;text-decoration:none;border-radius:6px;white-space:nowrap">Bezahlen</a></td>
      </tr>`,
    )
    .join("");
  const body = `<p style="color:#a1a1aa;line-height:1.8">Hallo <strong style="color:#fafafa">${p.name}</strong>,<br><br>${s.intro}</p>
    <table style="width:100%;border-collapse:collapse;margin:18px 0">${zeilen}
      <tr><td style="color:#fafafa;padding:12px 0;font-weight:bold">Gesamt</td><td style="color:#fafafa;padding:12px 0;text-align:right;font-weight:bold;white-space:nowrap">${eur(summe)}</td><td></td></tr>
    </table>
    <p style="color:#a1a1aa;line-height:1.8">${s.schluss}</p>`;
  return { subject: s.subject, html: layout(s.heading, body) };
}

/** Hinweis, wenn eine fällige Servicepauschale nachberechnet wird (SEPA-Vorabankündigung). */
export function buildServiceFeeNoticeEmail(p: {
  name: string;
  anzahl: number;
}): { subject: string; html: string } {
  const betrag = eur(p.anzahl * 3000);
  const body = `<p style="color:#a1a1aa;line-height:1.8">Hallo <strong style="color:#fafafa">${p.name}</strong>,<br><br>
    laut deinem Mitgliedsvertrag fällt <strong style="color:#fafafa">alle 6 Monate eine Servicepauschale von 30 €</strong> an.
    Sie wurde bei dir bisher nicht berechnet. Wir ziehen ${p.anzahl > 1 ? `die ${p.anzahl} offenen Pauschalen (${betrag})` : `sie (${betrag})`}
    deshalb <strong style="color:#fafafa">zusammen mit deinem nächsten Monatsbeitrag</strong> per Lastschrift ein.</p>
    <p style="color:#a1a1aa;line-height:1.8">Du musst nichts tun. Bitte sorge nur für ausreichende Deckung auf deinem Konto.</p>`;
  return {
    subject: "Hinweis zur Servicepauschale – Salim Lee Gym",
    html: layout("Hinweis zur Servicepauschale", body),
  };
}
