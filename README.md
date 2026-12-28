# KontaktFuchs *(ehem. vCard)*

**Digitale Visitenkarte per NFC & Offline-QR – lokal auf deinem Gerät, ohne Server und ohne App-Zwang.**  
Teil der [Fuchs-Familie](https://gunterstruck.github.io/) von Dipl.-Ing. Günter Struck (`gstruck@online.de`).

**Live:** https://gunterstruck.github.io/vCard/

## Was KontaktFuchs kann

- **Eigene Karte lokal speichern:** Einmal eintippen, aus dem Handy-Adressbuch importieren oder als `.vcf`-Datei laden – KontaktFuchs merkt sich deine Visitenkarte lokal im Browser (`localStorage`).
- **NFC-Karten beschreiben (Chrome auf Android):** Jede Karte trägt zwei Datensätze: zuerst die Visitenkarte (`text/vcard`, Android öffnet die Kontakte), dann den Link `#d=` (iPhone öffnet die Auswahlseite). Passt mit den wichtigsten Angaben auf `NTAG215` (492 Bytes), mit allen auf `NTAG216` (868 Bytes). Nach dem Schreiben prüft KontaktFuchs die Karte.
- **Offline-QR-Code:** Steht beim Öffnen sofort groß auf der Hauptseite, für iPhone und Android. Enthält die Visitenkarte selbst, lokal erzeugt, ohne Internet.
- **Auswahl beim Gegenüber:** „Kontakt speichern“ oder „Selbst Karten beschreiben“.
- **Aufkleber für die Rückseite:** Druckbogen mit QR-Code zu KontaktFuchs (`#karte`), damit Beschenkte ihre Karte selbst ändern können. Diese Adresse ist gedruckt und darf sich nie ändern.
- **Karte lesen:** Sagt klar, was auf einer Karte steht: Kontakt, leer, anderer Link oder etwas anderes.
- **Der Weg:** fünf Stationen entlang einer geschwungenen Linie, danach die Hauptseite mit drei Karten.
- **Hell und dunkel** im Aurora-Stil mit Fuchs-Himmel (Luftballons bei Tag, Sterne bei Nacht), vier Sprachen (DE, EN, ES, FR).
- **Beweisbare Privatsphäre:** Strenge Content-Security-Policy (`script-src 'self'; style-src 'self'`), kein Konto, keine Cookies, kein Tracking.

## Aufbau

`assets/karte.js` enthält vCard, Link und NFC-Nachricht ohne Oberfläche, `assets/app.js` die Bedienung. Tests: `node --test tests/karte.test.mjs`

Bei Änderungen die Versionsnummer (`?v=…` und Cache-Name) in `index.html`, `offline.html`, `sw.js` und `assets/app.js` gemeinsam erhöhen.

## Kontakt & Rechtliches

Angaben gemäß § 5 DDG: Günter Struck · Lönsberg 8 · 45136 Essen · `gstruck@online.de`  
[Datenschutzerklärung](./assets/datenschutz.html)
