import type { Metadata } from 'next'
import Link from 'next/link'
import { LegalShell } from '@/components/site/LegalShell'

export const metadata: Metadata = {
  title: 'Datenschutzerklärung',
}

export default function DatenschutzPage() {
  return (
    <LegalShell>

      <main className="sl-legal sl-wrap">
        <h1 className="text-3xl font-black mb-8">Datenschutzerklärung</h1>

        <div className="space-y-8 text-dark-300 leading-relaxed">
          {/* 1. Verantwortlicher */}
          <section>
            <h2 className="text-xl font-bold text-dark-100 mb-3">1. Verantwortlicher</h2>
            <p>
              Salim Lee Boxing &amp; Fitness Gym<br />
              Inhaber: Saleem Fahmi Muhammad Shareef<br />
              Wörthstrasse 17<br />
              72764 Reutlingen<br />
              E-Mail: info@salimlee-gym.de<br />
              Telefon: +49 151 68457943
            </p>
          </section>

          {/* 2. Allgemeines */}
          <section>
            <h2 className="text-xl font-bold text-dark-100 mb-3">2. Allgemeines zur Datenverarbeitung</h2>
            <p>
              Wir nehmen den Schutz Ihrer persönlichen Daten sehr ernst. Wir behandeln Ihre personenbezogenen Daten
              vertraulich und entsprechend der gesetzlichen Datenschutzvorschriften sowie dieser Datenschutzerklärung.
              Die Nutzung unserer Website ist in der Regel ohne Angabe personenbezogener Daten möglich.
            </p>
          </section>

          {/* 3. Hosting */}
          <section>
            <h2 className="text-xl font-bold text-dark-100 mb-3">3. Hosting</h2>
            <p>
              Unsere Website wird bei <strong className="text-dark-100">Vercel Inc.</strong> (440 N Barranca Ave #4133,
              Covina, CA 91723, USA) gehostet. Beim Besuch unserer Website werden automatisch Informationen in sogenannten
              Server-Log-Dateien gespeichert, die Ihr Browser automatisch an uns übermittelt. Dies sind: Browsertyp und
              -version, verwendetes Betriebssystem, Referrer URL, Hostname des zugreifenden Rechners, Uhrzeit der
              Serveranfrage und IP-Adresse.
            </p>
            <p className="mt-2">
              Rechtsgrundlage: Art. 6 Abs. 1 lit. f DSGVO (berechtigtes Interesse an der sicheren Bereitstellung der Website).
            </p>
          </section>

          {/* 4. Google Maps */}
          <section>
            <h2 className="text-xl font-bold text-dark-100 mb-3">4. Google Maps</h2>
            <p>
              Diese Website nutzt den Kartendienst <strong className="text-dark-100">Google Maps</strong> der Google Ireland
              Limited (&quot;Google&quot;), Gordon House, Barrow Street, Dublin 4, Irland. Die Karte wird erst nach Ihrer
              ausdrücklichen Einwilligung geladen (Klick auf &quot;Karte laden&quot;).
            </p>
            <p className="mt-2">
              Durch das Laden der Karte erhält Google Kenntnis darüber, dass Sie die entsprechende Unterseite unserer
              Website aufgerufen haben. Zudem werden Ihre IP-Adresse sowie weitere technische Daten an Google übermittelt.
              Dies geschieht unabhängig davon, ob Google ein Nutzerkonto bereitstellt, über das Sie eingeloggt sind, oder
              ob kein Nutzerkonto besteht.
            </p>
            <p className="mt-2">
              Google kann Ihre Daten in die USA übertragen. Google hat sich dem EU-US Data Privacy Framework
              unterworfen. Weitere Informationen finden Sie in der{' '}
              <a
                href="https://policies.google.com/privacy"
                target="_blank"
                rel="noopener noreferrer"
                className="text-brand-500 hover:underline"
              >
                Datenschutzerklärung von Google
              </a>.
            </p>
            <p className="mt-2">
              Rechtsgrundlage: Art. 6 Abs. 1 lit. a DSGVO (Einwilligung). Sie können die Einwilligung jederzeit
              widerrufen, indem Sie die Seite neu laden.
            </p>
          </section>

          {/* 5. Kontaktformular */}
          <section>
            <h2 className="text-xl font-bold text-dark-100 mb-3">5. Kontaktformular / Buchungsanfragen</h2>
            <p>
              Wenn Sie uns per Kontaktformular Anfragen zukommen lassen, werden Ihre Angaben (Name, E-Mail, Telefon,
              Nachricht) zum Zwecke der Bearbeitung der Anfrage und für den Fall von Anschlussfragen bei uns
              gespeichert. Diese Daten geben wir nicht ohne Ihre Einwilligung weiter.
            </p>
            <p className="mt-2">
              Rechtsgrundlage: Art. 6 Abs. 1 lit. b DSGVO (vorvertragliche Maßnahmen).
            </p>
          </section>

          {/* 6. E-Mail-Versand */}
          <section>
            <h2 className="text-xl font-bold text-dark-100 mb-3">6. E-Mail-Versand (Resend)</h2>
            <p>
              Für den Versand von E-Mails (z.B. Vertragsbestätigung, Buchungsbestätigung) nutzen wir den Dienst{' '}
              <strong className="text-dark-100">Resend</strong> (Resend Inc., USA). Dabei werden die für den Versand
              notwendigen Daten (E-Mail-Adresse, Name) an Resend übermittelt.
            </p>
            <p className="mt-2">
              Rechtsgrundlage: Art. 6 Abs. 1 lit. b DSGVO (Vertragsdurchführung).
            </p>
          </section>

          {/* 7. Datenbank */}
          <section>
            <h2 className="text-xl font-bold text-dark-100 mb-3">7. Datenbank (Supabase)</h2>
            <p>
              Zur Speicherung von Mitgliederdaten, Buchungen und Vertragsinformationen nutzen wir{' '}
              <strong className="text-dark-100">Supabase</strong> (Supabase Inc., USA). Die Daten werden verschlüsselt
              gespeichert und sind nur für autorisierte Administratoren zugänglich.
            </p>
            <p className="mt-2">
              Rechtsgrundlage: Art. 6 Abs. 1 lit. b DSGVO (Vertragsdurchführung) und Art. 6 Abs. 1 lit. f DSGVO
              (berechtigtes Interesse an der Verwaltung der Mitgliedschaften).
            </p>
          </section>

          {/* 8. Zahlungsabwicklung */}
          <section>
            <h2 className="text-xl font-bold text-dark-100 mb-3">8. Zahlungsabwicklung (Stripe)</h2>
            <p>
              Beiträge, Servicepauschale und Gebühren rechnen wir über 
              <strong className="text-dark-100">Stripe</strong> (Stripe Payments Europe Ltd., Irland) ab, in der Regel
              per SEPA-Lastschrift. Dafür übermitteln wir Name, E-Mail-Adresse, Anschrift, Bankverbindung und die
              Rechnungsdaten an Stripe.
            </p>
            <p className="mt-2">Rechtsgrundlage: Art. 6 Abs. 1 lit. b DSGVO (Vertragsdurchführung).</p>
          </section>

          {/* 9. Forderungsmanagement */}
          <section>
            <h2 className="text-xl font-bold text-dark-100 mb-3">9. Forderungsmanagement (paywise)</h2>
            <p>
              Bleibt eine fällige Forderung trotz Mahnung offen, übergeben wir sie zum Einzug an die 
              <strong className="text-dark-100">paywise GmbH</strong> (Inkassodienstleister, Deutschland). Dabei
              übermitteln wir die dafür erforderlichen Daten: Name, Anschrift, Geburtsdatum, E-Mail-Adresse und
              Telefonnummer, Vertrags- und Rechnungsdaten, Mahnhistorie sowie Zahlungen. Bei minderjährigen Mitgliedern
              betrifft dies auch die Daten der haftenden Erziehungsberechtigten.
            </p>
            <p className="mt-2">
              Rechtsgrundlage: Art. 6 Abs. 1 lit. b DSGVO (Vertragsdurchführung) und Art. 6 Abs. 1 lit. f DSGVO
              (berechtigtes Interesse an der Durchsetzung offener Forderungen).
            </p>
          </section>

          {/* 10. Ihre Rechte */}
          <section>
            <h2 className="text-xl font-bold text-dark-100 mb-3">10. Ihre Rechte</h2>
            <p>Sie haben gegenüber uns folgende Rechte hinsichtlich der Sie betreffenden personenbezogenen Daten:</p>
            <ul className="list-disc list-inside mt-2 space-y-1">
              <li>Recht auf Auskunft (Art. 15 DSGVO)</li>
              <li>Recht auf Berichtigung (Art. 16 DSGVO)</li>
              <li>Recht auf Löschung (Art. 17 DSGVO)</li>
              <li>Recht auf Einschränkung der Verarbeitung (Art. 18 DSGVO)</li>
              <li>Recht auf Datenübertragbarkeit (Art. 20 DSGVO)</li>
              <li>Recht auf Widerspruch (Art. 21 DSGVO)</li>
            </ul>
            <p className="mt-2">
              Zudem haben Sie das Recht, sich bei einer Datenschutz-Aufsichtsbehörde über die Verarbeitung Ihrer
              personenbezogenen Daten zu beschweren. Zuständige Aufsichtsbehörde: Der Landesbeauftragte für den
              Datenschutz und die Informationsfreiheit Baden-Württemberg, Lautenschlagerstr. 20, 70173 Stuttgart.
            </p>
          </section>

          {/* 11. Aktualität */}
          <section>
            <h2 className="text-xl font-bold text-dark-100 mb-3">11. Aktualität und Änderung dieser Datenschutzerklärung</h2>
            <p>
              Diese Datenschutzerklärung ist aktuell gültig und hat den Stand Dezember 2026. Durch die Weiterentwicklung
              unserer Website oder aufgrund geänderter gesetzlicher Vorgaben kann es notwendig werden, diese
              Datenschutzerklärung zu ändern.
            </p>
          </section>
        </div>
      </main>
    </LegalShell>
  )
}
