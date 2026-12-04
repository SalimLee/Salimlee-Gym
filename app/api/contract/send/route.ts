import { NextRequest, NextResponse } from 'next/server'
import { requireAdminClient } from '@/lib/admin-auth'

export async function POST(request: NextRequest) {
  // Nur für eingeloggte Coaches — ohne Login könnte jeder diese Aktion auslösen.
  const auth = await requireAdminClient(request)
  if (!auth.ok) return auth.response

  try {
    if (!process.env.RESEND_API_KEY) {
      return NextResponse.json(
        { error: 'E-Mail-Versand nicht konfiguriert (RESEND_API_KEY fehlt)' },
        { status: 500 }
      )
    }

    const { pdfBase64, memberEmail, memberName, contractData, tempPassword, checkoutUrl, membershipLabel, abrechnungstag } = await request.json()

    if (!pdfBase64 || !memberEmail || !memberName) {
      return NextResponse.json(
        { error: 'PDF, E-Mail und Name sind erforderlich' },
        { status: 400 }
      )
    }

    const { Resend } = await import('resend')
    const resend = new Resend(process.env.RESEND_API_KEY)
    const EMAIL_FROM = process.env.EMAIL_FROM || 'Salim Lee Gym <noreply@salimlee-gym.de>'
    const GYM_EMAIL = process.env.GYM_EMAIL || 'info@salimlee-gym.de'

    const mitgliedschaft = contractData?.mitgliedschaft || 'Nicht angegeben'
    const vertragsbeginn = contractData?.vertragsbeginn
      ? new Date(contractData.vertragsbeginn).toLocaleDateString('de-DE', {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
        })
      : 'Nicht angegeben'

    const pdfBuffer = Buffer.from(pdfBase64, 'base64')
    const fileName = `Mitgliedschaftsvertrag_${memberName.replace(/\s+/g, '_')}_${new Date().toISOString().split('T')[0]}.pdf`

    // Email to member
    const { error: memberEmailError } = await resend.emails.send({
      from: EMAIL_FROM,
      to: memberEmail,
      subject: 'Dein Mitgliedschaftsvertrag – Salim Lee Boxing & Fitness Gym',
      attachments: [
        {
          filename: fileName,
          content: pdfBuffer,
        },
      ],
      html: `
        <!DOCTYPE html>
        <html>
        <head><meta charset="utf-8"></head>
        <body style="font-family: Arial, sans-serif; background-color: #09090b; margin: 0; padding: 20px;">
          <div style="max-width: 600px; margin: 0 auto; background-color: #18181b; border-radius: 16px; overflow: hidden; border: 1px solid rgba(176,0,0,0.3);">
            <div style="background: linear-gradient(to right, #b00000, #900000); padding: 30px; text-align: center;">
              <div style="font-size: 32px; font-weight: 900; color: #ffffff; margin-bottom: 5px;">SALIM LEE</div>
              <div style="color: #ffffff; letter-spacing: 3px; font-size: 12px; opacity: 0.9;">BOXING & FITNESS GYM</div>
            </div>
            <div style="padding: 40px 30px;">
              <div style="text-align: center; margin-bottom: 30px;">
                <h2 style="color: #ffffff; margin: 0 0 10px; font-size: 22px;">Dein Mitgliedschaftsvertrag</h2>
              </div>
              <p style="color: #a1a1aa; line-height: 1.8; margin: 0 0 25px;">
                Hallo <strong style="color: #fafafa;">${memberName}</strong>,<br><br>
                vielen Dank für deine Anmeldung bei <strong style="color: #b00000;">Salim Lee Boxing & Fitness Gym</strong>!
                Im Anhang findest du deinen unterschriebenen Mitgliedschaftsvertrag als PDF.
              </p>
              <div style="background-color: #27272a; border-radius: 12px; padding: 25px; margin: 25px 0; border-left: 4px solid #b00000;">
                <h3 style="color: #b00000; margin: 0 0 15px; font-size: 14px; text-transform: uppercase; letter-spacing: 1px;">Vertragsdetails</h3>
                ${membershipLabel ? `<p style="color: #fafafa; margin: 8px 0;"><strong>Mitgliedschaft:</strong> ${membershipLabel}</p>` : ''}
                <p style="color: #fafafa; margin: 8px 0;"><strong>Vertragsbeginn:</strong> ${vertragsbeginn}</p>
                ${abrechnungstag ? `<p style="color: #fafafa; margin: 8px 0;"><strong>Rechnungsdatum:</strong> Monatlich zum ${abrechnungstag}. des Monats</p>` : ''}
                <div style="margin-top: 15px; padding: 12px 16px; background-color: #ffa50020; border: 1px solid #ffa500; border-radius: 8px; text-align: center;">
                  <p style="color: #ffa500; margin: 0; font-weight: 900; font-size: 15px; text-transform: uppercase; letter-spacing: 1px;">⚠ Zahlung ausstehend</p>
                  <p style="color: #d4d4d8; margin: 6px 0 0; font-size: 12px;">Bitte schließe deine Zahlung über den Button unten ab, um deine Mitgliedschaft zu aktivieren.</p>
                </div>
              </div>
              ${checkoutUrl ? `
              <div style="text-align: center; margin: 30px 0;">
                <a href="${checkoutUrl}" style="display: inline-block; padding: 16px 40px; background: linear-gradient(to right, #b00000, #900000); color: #ffffff; font-weight: bold; font-size: 16px; text-decoration: none; border-radius: 8px;">
                  Jetzt bezahlen
                </a>
                <p style="color: #71717a; font-size: 12px; margin-top: 12px;">
                  Klicke auf den Button, um deine Zahlung sicher über Stripe abzuschließen.
                </p>
              </div>
              ` : ''}
              ${tempPassword ? `
              <div style="background-color: #27272a; border-radius: 12px; padding: 25px; margin: 25px 0; border-left: 4px solid #b00000;">
                <h3 style="color: #b00000; margin: 0 0 15px; font-size: 14px; text-transform: uppercase; letter-spacing: 1px;">Mobile App Zugang</h3>
                <p style="color: #a1a1aa; margin: 8px 0;">Wir haben für dich einen Zugang zur Mobile App erstellt. Du kannst dich mit deiner E-Mail und folgendem temporären Passwort in der App anmelden:</p>
                <p style="color: #fafafa; margin: 8px 0; font-size: 18px; letter-spacing: 2px;"><strong>${tempPassword}</strong></p>
                <p style="color: #a1a1aa; margin: 8px 0; font-size: 12px;">Bitte ändere dein Passwort nach dem ersten Login.</p>
              </div>
              ` : ''}
              <p style="color: #a1a1aa; line-height: 1.8;">
                Bitte bewahre diesen Vertrag gut auf. Bei Fragen erreichst du uns jederzeit unter
                <a href="mailto:info@salimlee-gym.de" style="color: #b00000;">info@salimlee-gym.de</a>
                oder telefonisch unter <strong style="color: #fafafa;">+49 151 68457943</strong>.
              </p>
              <p style="color: #a1a1aa; margin-top: 30px; line-height: 1.8;">
                Wir freuen uns auf dich!<br>
                <strong style="color: #b00000;">Dein Salim Lee Team</strong>
              </p>
              <div style="margin-top: 20px; padding: 15px; background: #27272a; border-radius: 8px; text-align: center;">
                <p style="color: #71717a; font-size: 12px; margin: 0;">
                  MOTIVATION · RESPEKT · ERFOLG
                </p>
              </div>
            </div>
            <div style="background-color: #09090b; padding: 20px; text-align: center; color: #71717a; font-size: 12px;">
              Wörthstrasse 17, 72764 Reutlingen<br>
              &copy; ${new Date().getFullYear()} Salim Lee Boxing & Fitness Gym
            </div>
          </div>
        </body>
        </html>
      `,
    })

    if (memberEmailError) {
      console.error('Vertrag E-Mail an Mitglied fehlgeschlagen:', memberEmailError)
      return NextResponse.json(
        { error: `E-Mail an Mitglied fehlgeschlagen: ${memberEmailError.message}` },
        { status: 500 }
      )
    }

    // Copy to gym owner
    const { error: gymEmailError } = await resend.emails.send({
      from: EMAIL_FROM,
      to: GYM_EMAIL,
      subject: `Neuer Vertrag: ${memberName}`,
      attachments: [
        {
          filename: fileName,
          content: pdfBuffer,
        },
      ],
      html: `
        <!DOCTYPE html>
        <html>
        <head><meta charset="utf-8"></head>
        <body style="font-family: Arial, sans-serif; background-color: #09090b; margin: 0; padding: 20px;">
          <div style="max-width: 600px; margin: 0 auto; background-color: #18181b; border-radius: 16px; overflow: hidden; border: 1px solid rgba(176,0,0,0.3);">
            <div style="background: linear-gradient(to right, #b00000, #900000); padding: 30px; text-align: center;">
              <div style="font-size: 24px; font-weight: 900; color: #ffffff;">Neuer Vertrag abgeschlossen</div>
            </div>
            <div style="padding: 30px;">
              <p style="color: #a1a1aa; line-height: 1.8;">
                <strong style="color: #fafafa;">${memberName}</strong> hat einen Mitgliedschaftsvertrag digital unterschrieben.
              </p>
              <div style="background-color: #27272a; border-radius: 12px; padding: 20px; margin: 20px 0;">
                <p style="color: #fafafa; margin: 6px 0;"><strong>Name:</strong> ${memberName}</p>
                <p style="color: #fafafa; margin: 6px 0;"><strong>E-Mail:</strong> ${memberEmail}</p>
                <p style="color: #fafafa; margin: 6px 0;"><strong>Vertragsbeginn:</strong> ${vertragsbeginn}</p>
                ${membershipLabel ? `<p style="color: #fafafa; margin: 6px 0;"><strong>Mitgliedschaft:</strong> ${membershipLabel}</p>` : ''}
                ${abrechnungstag ? `<p style="color: #fafafa; margin: 6px 0;"><strong>Rechnungsdatum:</strong> Monatlich zum ${abrechnungstag}.</p>` : ''}
                <p style="color: #ffa500; margin: 6px 0; font-weight: bold;">Zahlung: ausstehend (Stripe Checkout Link wurde versendet)</p>
              </div>
              <p style="color: #71717a; font-size: 12px;">Der unterschriebene Vertrag ist als PDF angehängt.</p>
            </div>
          </div>
        </body>
        </html>
      `,
    })

    if (gymEmailError) {
      console.error('Kopie an Gym fehlgeschlagen:', gymEmailError)
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Vertragsversand fehlgeschlagen:', error)
    return NextResponse.json(
      { error: 'Vertrag konnte nicht versendet werden' },
      { status: 500 }
    )
  }
}
