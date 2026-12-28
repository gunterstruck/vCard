/**
 * KontaktFuchs – Oberfläche. Alles läuft auf dem Gerät: kein Konto, kein Server, strenge CSP.
 */
import { qrErzeugen, qrAlsSvg } from './qrcode.js?v=46';
import { AUFKLEBER, aufkleberSvg } from './aufkleber.js?v=46';
import {
    BASIS_URL, GRENZEN, bereinigen, fehlerInKarte, gleicheKarte, istWebadresse,
    karteBeschreiben, karteErkennen, linkErzeugen, linkLesen, nfcNachricht, vcardErzeugen, vcardLesen,
} from './karte.js?v=46';

const SPEICHER = {
    karte: 'kontaktfuchs-eigene-karte',
    farbe: 'kontaktfuchs-theme',
    weg: 'kontaktfuchs-weg-seen',
    chip: 'kontaktfuchs-letzte-nfc-karte',
};
const SCHREIB_ZEIT = 25000;
const LESE_ZEIT = 60000;
const VERSUCHE = 6;
// Chrome liest beim Start zuerst über die alte Verbindung zur noch anliegenden Karte. Bei frisch
// eingerichteten Karten kommt dabei immer „leer“ zurück (NdefFormattableHandler.read in Chromium).
const ALTE_VERBINDUNG = 2000;
const FELDER_MEHR = ['telWork', 'url', 'street', 'zip', 'city', 'country'];
const NFC_BILD = 'M34 17a10 10 0 0 1 0 14M39 12a17 17 0 0 1 0 24';

const $ = (id) => document.getElementById(id);
const hatNfc = 'NDEFReader' in window;
const istIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent)
    || (navigator.userAgent.includes('Mac') && navigator.maxTouchPoints > 1);

let texte = {};
let eigene = {};
let empfangen = null;
let ansicht = '';
let nfcLauf = null;
let dateiZiel = 'eigen';
let installFrage = null;
let meldungUhr = null;

// ---------- Kleine Helfer ----------
const t = (schluessel) => texte[schluessel] || schluessel;

function merken(schluessel, wert) {
    try {
        if (wert === null) localStorage.removeItem(schluessel);
        else localStorage.setItem(schluessel, wert);
    } catch { /* privater Modus: gilt dann nur für diesen Besuch */ }
}
function erinnern(schluessel) {
    try { return localStorage.getItem(schluessel); } catch { return null; }
}

function neu(tag, klasse, text) {
    const el = document.createElement(tag);
    if (klasse) el.className = klasse;
    if (text) el.textContent = text;
    return el;
}

function melden(text) {
    const el = $('meldung');
    el.textContent = text;
    el.hidden = false;
    clearTimeout(meldungUhr);
    meldungUhr = setTimeout(() => { el.hidden = true; }, 4200);
}

const hatKarte = () => Object.keys(eigene).length > 0;
const vollerName = (d) => [d.fn, d.ln].filter(Boolean).join(' ') || d.org || d.email || d.tel || '';
const anschrift = (d) => [d.street, [d.zip, d.city].filter(Boolean).join(' '), d.country].filter(Boolean).join(', ');
const dateiName = (d) => `${vollerName(d).replace(/[^\p{L}\p{N}-]+/gu, '_') || 'kontakt'}.vcf`;

// ---------- Sprache ----------
async function spracheLaden() {
    const wunsch = (navigator.language || 'de').split('-')[0];
    const sprache = ['de', 'en', 'es', 'fr'].includes(wunsch) ? wunsch : 'en';
    for (const l of [sprache, 'de']) {
        try {
            const antwort = await fetch(`./lang/${l}.json?v=46`);
            if (!antwort.ok) continue;
            texte = await antwort.json();
            document.documentElement.lang = l;
            break;
        } catch { /* nächste Sprache versuchen */ }
    }
    document.querySelectorAll('[data-i18n]').forEach((el) => {
        if (texte[el.dataset.i18n]) el.textContent = texte[el.dataset.i18n];
    });
    document.querySelectorAll('[data-i18n-label]').forEach((el) => {
        if (texte[el.dataset.i18nLabel]) el.setAttribute('aria-label', texte[el.dataset.i18nLabel]);
    });
}

// ---------- Farbwelt ----------
function farbeZeigen() {
    const nacht = document.documentElement.dataset.theme === 'night';
    $('farbe-knopf').textContent = nacht ? '☀️' : '🌙';
    document.querySelector('meta[name="theme-color"]').content = nacht ? '#0b0a1a' : '#f8fafc';
}
function farbeWechseln() {
    const neuFarbe = document.documentElement.dataset.theme === 'night' ? 'pastel' : 'night';
    document.documentElement.dataset.theme = neuFarbe;
    merken(SPEICHER.farbe, neuFarbe);
    farbeZeigen();
}

// ---------- Ansichten ----------
const ANSICHTEN = ['start', 'weg', 'daten', 'kontakt', 'aufkleber', 'karte'];

function zeigen(name) {
    blattSchliessen();
    $('meldung').hidden = true;
    ansicht = name;
    for (const a of ANSICHTEN) $(`ansicht-${a}`).hidden = a !== name;
    $('weg-knopf').hidden = name === 'weg' || name === 'kontakt';
    window.scrollTo(0, 0);
    if (name === 'start') startZeigen();
    if (name === 'daten') { formularFuellen(); chipZeigen(); }
    if (name === 'aufkleber') aufkleberZeigen();
    if (name === 'weg') {
        merken(SPEICHER.weg, '1');
        $('weg-los').textContent = hatKarte() ? t('wegZurueck') : t('wegLos');
        spurBauen();
    }
}

/** Wechselt über die Adresse, damit die Zurück-Taste des Handys funktioniert. */
function gehe(name) {
    const ziel = name === 'start' ? location.pathname : `#${name}`;
    if (name !== ansicht) history.pushState(null, '', ziel);
    zeigen(name);
}

function ausAdresse() {
    try {
        const daten = linkLesen(location.href);
        if (daten) {
            kontaktZeigen(daten, true);
            return;
        }
    } catch (fehler) {
        history.replaceState(null, '', location.pathname);
        zeigen('start');
        melden(t(fehler.message));
        return;
    }
    const name = location.hash.slice(1);
    if (name === 'kontakt' && empfangen) zeigen('kontakt');
    else if (['weg', 'daten', 'aufkleber', 'karte'].includes(name)) zeigen(name);
    else zeigen(!hatKarte() && erinnern(SPEICHER.weg) !== '1' ? 'weg' : 'start');
}

// ---------- Eigene Karte ----------
function karteLaden() {
    try { eigene = bereinigen(JSON.parse(erinnern(SPEICHER.karte)) || {}); } catch { eigene = {}; }
}
function karteSetzen(daten) {
    eigene = bereinigen(daten);
    merken(SPEICHER.karte, hatKarte() ? JSON.stringify(eigene) : null);
}
const darfErsetzen = (daten) => !hatKarte() || gleicheKarte(eigene, daten) || confirm(t('ersetzenFrage'));

/** Prüft die eigene Karte; bei Lücken geht es direkt zum Formular. */
function karteBereit() {
    const fehler = fehlerInKarte(eigene);
    if (!fehler) return true;
    gehe('daten');
    if (hatKarte()) melden(t(fehler));
    return false;
}

const nachricht = () => nfcNachricht(eigene, `${t('notiz')} ${BASIS_URL}`);

function startZeigen() {
    const voll = hatKarte();
    $('eigen-name').textContent = voll ? vollerName(eigene) : t('eigenLeer');
    const zeilen = voll
        ? [[eigene.title, eigene.org].filter(Boolean).join(' · '), eigene.tel || eigene.telWork]
        : [t('eigenLeerText')];
    $('eigen-zeilen').replaceChildren(...zeilen.filter(Boolean).map((z) => neu('p', '', z)));
    $('aendern-knopf').hidden = !voll;
    $('eintragen-knopf').hidden = voll;

    const fehler = voll && fehlerInKarte(eigene);
    const qr = voll && !fehler && qrBauen();
    $('qr-hinweis').textContent = !voll ? '' : t(fehler || (qr ? 'qrBlatt' : 'qrZuGross'));
    if (qr) $('qr-gross').replaceChildren(qr);
    else {
        const fuchs = neu('img');
        fuchs.src = './assets/icon.svg';
        fuchs.alt = '';
        $('qr-gross').replaceChildren(fuchs);
    }

    const alt = voll && chipVeraltet();
    $('chip-alt').hidden = !alt;
    $('schreiben-knopf').hidden = !voll;
    $('schreiben-knopf').textContent = t(alt ? 'schreibenNeu' : 'schreiben');
}

// ---------- Was zuletzt auf der NFC-Karte stand ----------
const chipMerken = (daten) => merken(SPEICHER.chip, daten ? JSON.stringify(bereinigen(daten)) : null);

/** Nur bei derselben Person: Wer eine Karte verschenkt hat, soll keinen Hinweis bekommen. */
function chipVeraltet() {
    let chip;
    try { chip = JSON.parse(erinnern(SPEICHER.chip)); } catch { /* unlesbar zählt als unbekannt */ }
    if (!chip || gleicheKarte(chip, eigene)) return false;
    return chip.fn === eigene.fn || chip.ln === eigene.ln;
}

function qrBauen() {
    try {
        return qrAlsSvg(qrErzeugen(vcardErzeugen(eigene), { stufe: 'L' }), t('qrBlatt'));
    } catch {
        return null;
    }
}

function formularFuellen() {
    const form = $('karte-form');
    for (const feld of form.elements) if (feld.name) feld.value = eigene[feld.name] || '';
    $('mehr-felder').open = FELDER_MEHR.some((f) => eigene[f]);
}

function formularLesen() {
    karteSetzen(Object.fromEntries(new FormData($('karte-form'))));
    chipZeigen();
}

function chipZeigen() {
    const el = $('chip-hinweis');
    el.classList.remove('zu-gross');
    if (!hatKarte()) { el.textContent = ''; return; }
    const { bytes } = nachricht();
    if (bytes <= GRENZEN.NTAG215) el.textContent = t('chipKlein');
    else if (bytes <= GRENZEN.NTAG216) el.textContent = t('chipGross');
    else {
        el.textContent = t('chipZuGross');
        el.classList.add('zu-gross');
    }
}

// ---------- Empfangener Kontakt ----------
function kontaktZeigen(daten, ausLink = false) {
    empfangen = daten;
    $('kontakt-name').textContent = vollerName(daten);
    $('kontakt-rolle').textContent = [daten.title, daten.fn || daten.ln ? daten.org : ''].filter(Boolean).join(' · ');
    $('kontakt-kuerzel').textContent = ([daten.fn, daten.ln].filter(Boolean).map((w) => [...w][0]).join('')
        || [...vollerName(daten)][0] || '?').toUpperCase();
    $('kontakt-privat').hidden = !ausLink;
    $('speicher-hinweis').hidden = true;
    $('selbst-titel').textContent = t(istIOS ? 'selbstIos' : 'selbst');
    $('selbst-text').textContent = t(istIOS ? 'selbstIosText' : 'selbstText');

    const zeilen = [
        ['tel', daten.tel, `tel:${(daten.tel || '').replace(/[^\d+]/g, '')}`],
        ['telWork', daten.telWork, `tel:${(daten.telWork || '').replace(/[^\d+]/g, '')}`],
        ['email', daten.email, `mailto:${encodeURIComponent(daten.email || '').replace('%40', '@')}`],
        ['url', daten.url, istWebadresse(daten.url) ? daten.url : ''],
        ['org', daten.org], ['title', daten.title], ['adresse', anschrift(daten)],
    ];
    $('kontakt-liste').replaceChildren(...zeilen.filter(([, wert]) => wert).map(([name, wert, ziel]) => {
        const zeile = neu('div');
        const feld = neu('dd', '', ziel ? '' : wert);
        if (ziel) {
            const link = neu('a', '', wert);
            link.href = ziel;
            if (name === 'url') { link.target = '_blank'; link.rel = 'noopener noreferrer'; }
            feld.append(link);
        }
        zeile.append(neu('dt', '', t(name)), feld);
        return zeile;
    }));
    if (ausLink) zeigen('kontakt');
    else gehe('kontakt');
}

function dateiLaden(daten) {
    const vcard = vcardErzeugen(daten);
    if (istIOS) {
        location.href = `data:text/vcard;charset=utf-8,${encodeURIComponent(vcard)}`;
        return;
    }
    const adresse = URL.createObjectURL(new Blob([vcard], { type: 'text/vcard;charset=utf-8' }));
    const link = neu('a');
    link.href = adresse;
    link.download = dateiName(daten);
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(adresse), 10000);
}

function alsDatei(daten) {
    return new File([vcardErzeugen(daten)], dateiName(daten), { type: 'text/vcard' });
}
const kannTeilen = () => {
    try { return Boolean(navigator.canShare?.({ files: [new File(['x'], 'x.vcf', { type: 'text/vcard' })] })); } catch { return false; }
};
async function teilen(daten) {
    try {
        await navigator.share({ files: [alsDatei(daten)] });
    } catch (fehler) {
        if (fehler.name !== 'AbortError') dateiLaden(daten);
    }
}

function kontaktSpeichern() {
    if (!empfangen) return;
    $('speicher-text').textContent = t(istIOS ? 'speicherIos' : 'speicherAndroid');
    $('speicher-anders').hidden = !kannTeilen();
    $('speicher-hinweis').hidden = false;
    dateiLaden(empfangen);
}

// ---------- Blatt von unten ----------
function blattZeigen({ titel, text = '', bild = null, knoepfe = [], ende = 'schliessen' }) {
    $('blatt-titel').textContent = t(titel);
    $('blatt-text').textContent = text;
    $('blatt-text').hidden = !text;
    $('blatt-bild').replaceChildren(...(bild ? [bild] : []));
    const alle = knoepfe.map(([name, tun], i) => {
        const k = neu('button', i === 0 ? 'haupt' : 'neben', t(name));
        k.type = 'button';
        k.addEventListener('click', tun);
        return k;
    });
    const zu = neu('button', 'neben', t(ende));
    zu.type = 'button';
    zu.addEventListener('click', blattSchliessen);
    $('blatt-knoepfe').replaceChildren(...alle, zu);
    if (!$('blatt').open) $('blatt').showModal();
}
function blattSchliessen() {
    nfcBeenden();
    if ($('blatt').open) $('blatt').close();
}

function bildWellen(wartet = false) {
    const NS = 'http://www.w3.org/2000/svg';
    const huelle = neu('div', wartet ? 'wellen wartet' : 'wellen');
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 48 48');
    svg.setAttribute('aria-hidden', 'true');
    const karte = document.createElementNS(NS, 'rect');
    for (const [k, v] of Object.entries({ x: 6, y: 13, width: 22, height: 22, rx: 4 })) karte.setAttribute(k, v);
    const wellen = document.createElementNS(NS, 'path');
    wellen.setAttribute('d', NFC_BILD);
    svg.append(karte, wellen);
    huelle.append(svg);
    return huelle;
}
function bildZeichen(zeichen) {
    const el = neu('div', 'wellen', zeichen);
    el.setAttribute('aria-hidden', 'true');
    return el;
}

async function linkKopieren() {
    try {
        await navigator.clipboard.writeText(linkErzeugen(eigene));
        blattSchliessen();
        melden(t('linkKopiert'));
    } catch {
        blattSchliessen();
        melden(t('linkNicht'));
    }
}

// ---------- NFC ----------
/** Jeder Vorgang hat einen eigenen Lauf; Antworten eines beendeten Laufs zählen nicht mehr. */
function nfcStarten(zeit, beiAblauf) {
    nfcBeenden();
    const lauf = new AbortController();
    nfcLauf = lauf;
    lauf.uhr = setTimeout(() => {
        if (nfcLauf !== lauf) return;
        nfcBeenden();
        beiAblauf();
    }, zeit);
    return lauf;
}
function nfcBeenden() {
    if (!nfcLauf) return;
    const lauf = nfcLauf;
    nfcLauf = null;
    clearTimeout(lauf.uhr);
    lauf.abort();
}
const brummen = () => navigator.vibrate?.(140);

function nfcFehler(fehler, nochmal, sonst) {
    nfcBeenden();
    const art = { NotAllowedError: 'nichtErlaubt', NotReadableError: 'nfcAus', NotSupportedError: 'nfcAus' }[fehler?.name] || sonst;
    blattZeigen({ titel: art, text: t(`${art}Text`), bild: bildZeichen('!'), knoepfe: [['nochmal', nochmal]] });
}
const keineKarte = (nochmal) => () => blattZeigen({
    titel: 'keineKarte', text: t('keineKarteText'), bild: bildZeichen('?'), knoepfe: [['nochmal', nochmal]],
});

async function karteSchreiben() {
    if (!karteBereit()) return;
    if (!hatNfc) {
        blattZeigen({
            titel: 'ohneSchreiben', text: t('ohneSchreibenText'), bild: bildWellen(),
            knoepfe: [['linkKopieren', linkKopieren]],
        });
        return;
    }
    const { message, bytes } = nachricht();
    if (bytes > GRENZEN.NTAG216) {
        gehe('daten');
        melden(t('chipZuGross'));
        return;
    }
    const lauf = nfcStarten(SCHREIB_ZEIT, keineKarte(karteSchreiben));
    blattZeigen({
        titel: 'haltenTitel', bild: bildWellen(true), ende: 'abbrechen',
        text: t(bytes > GRENZEN.NTAG215 ? 'haltenGross' : 'haltenSchreiben'),
    });
    const leser = new window.NDEFReader();
    for (let versuch = 1; ; versuch++) {
        try {
            await leser.write(message, { signal: lauf.signal });
            break;
        } catch (fehler) {
            if (nfcLauf !== lauf) return;
            const endgueltig = ['NotAllowedError', 'NotReadableError', 'NotSupportedError'].includes(fehler.name);
            if (endgueltig || versuch >= VERSUCHE) {
                nfcFehler(fehler, karteSchreiben, 'schreibFehler');
                return;
            }
            await new Promise((r) => setTimeout(r, 400));
            if (nfcLauf !== lauf) return;
        }
    }
    if (nfcLauf !== lauf) return;
    brummen();
    chipMerken(eigene);
    startZeigen();
    blattZeigen({ titel: 'geschrieben', text: t('geschriebenText'), bild: bildZeichen('✓') });
    kartePruefen();
}

/** Liest die frische Karte zurück. Ohne zweites Anhalten bleibt es bei „beschrieben“. */
async function kartePruefen() {
    const lauf = nfcStarten(LESE_ZEIT, () => {});
    const leser = new window.NDEFReader();
    const beginn = Date.now();
    leser.onreading = (e) => {
        if (nfcLauf !== lauf) return;
        const fund = karteErkennen(e.message.records);
        const passt = fund.hatVcard && fund.hatLink && gleicheKarte(fund.daten, eigene);
        if (!passt && Date.now() - beginn < ALTE_VERBINDUNG) return;
        nfcBeenden();
        if (passt) {
            brummen();
            blattZeigen({
                titel: 'geprueft', text: t('geprueftText'), bild: bildZeichen('✓'),
                knoepfe: [['aufkleberLink', () => gehe('aufkleber')]],
            });
        } else {
            blattZeigen({
                titel: 'falsch', text: `${t('falschText')} (${karteBeschreiben(e.message.records)})`,
                bild: bildZeichen('!'), knoepfe: [['nochmal', karteSchreiben]],
            });
        }
    };
    try {
        await leser.scan({ signal: lauf.signal });
    } catch {
        if (nfcLauf === lauf) nfcBeenden();
    }
}

/**
 * Mit „uebernehmen“ landen die gelesenen Daten gleich im eigenen Formular. Steht hier schon
 * eine eigene Karte und die gelesene gehört jemand anderem, erscheint sie als Kontakt.
 */
async function karteLesen(uebernehmen = false) {
    const nochmal = () => karteLesen(uebernehmen);
    if (!hatNfc) {
        blattZeigen({
            titel: 'ohneLesen', text: t(istIOS ? 'ohneLesenIos' : 'ohneLesenText'), bild: bildWellen(),
            knoepfe: [['ausDatei', () => { blattSchliessen(); dateiWaehlen('empfangen'); }]],
        });
        if (!istIOS) $('blatt-titel').textContent = t('ohneSchreiben');
        return;
    }
    const lauf = nfcStarten(LESE_ZEIT, keineKarte(nochmal));
    blattZeigen({ titel: 'haltenTitel', text: t('haltenLesen'), bild: bildWellen(true), ende: 'abbrechen' });
    const leser = new window.NDEFReader();
    const beginn = Date.now();
    // Liegt die Karte schon an, zählt „leer“ nicht: erst wegnehmen und neu anhalten lassen.
    const nochAlt = () => {
        if (Date.now() - beginn >= ALTE_VERBINDUNG) return false;
        $('blatt-text').textContent = t('neuAnhalten');
        return true;
    };
    leser.onreading = (e) => {
        if (nfcLauf !== lauf) return;
        const fund = karteErkennen(e.message.records);
        if (fund.art === 'leer' && nochAlt()) return;
        nfcBeenden();
        brummen();
        const fremd = hatKarte() && vollerName(fund.daten || {}) !== vollerName(eigene);
        if (uebernehmen && fund.art === 'kontakt' && !fremd) {
            blattSchliessen();
            if (eigeneUebernehmen(fund.daten, 'uebernommen')) chipMerken(fund.daten);
        } else fundZeigen(fund);
    };
    leser.onreadingerror = () => {
        if (nfcLauf === lauf && !nochAlt()) nfcFehler(null, nochmal, 'leseFehler');
    };
    try {
        await leser.scan({ signal: lauf.signal });
    } catch (fehler) {
        if (nfcLauf === lauf) nfcFehler(fehler, nochmal, 'leseFehler');
    }
}

function fundZeigen(fund) {
    const beschreiben = [['beschreiben', karteSchreiben]];
    if (fund.art === 'kontakt') {
        if (!gleicheKarte(fund.daten, eigene)) {
            if (vollerName(fund.daten) !== vollerName(eigene)) { kontaktZeigen(fund.daten); return; }
            chipMerken(fund.daten);
            startZeigen();
            blattZeigen({ titel: 'karteEigen', text: t('karteEigenAnders'), bild: bildWellen(), knoepfe: beschreiben });
            return;
        }
        const aktuell = fund.hatVcard && fund.hatLink;
        chipMerken(fund.daten);
        startZeigen();
        blattZeigen({
            titel: 'karteEigen', text: t(aktuell ? 'karteEigenText' : 'karteEigenAlt'),
            bild: bildZeichen('✓'), knoepfe: aktuell ? [] : beschreiben,
        });
        return;
    }
    const [titel, text] = {
        leer: ['karteLeer', t('karteLeerText')],
        link: ['karteLink', String(fund.wert).slice(0, 200)],
        text: ['karteText', String(fund.wert).slice(0, 200)],
        anderes: ['karteAnders', t('karteAndersText')],
    }[fund.art];
    blattZeigen({ titel, text, bild: bildWellen(), knoepfe: beschreiben });
}

// ---------- Dateien und Adressbuch ----------
function dateiWaehlen(ziel) {
    dateiZiel = ziel;
    $('datei-wahl').click();
}
async function dateiGewaehlt(e) {
    const datei = e.target.files?.[0];
    if (!datei) return;
    try {
        const daten = vcardLesen(await datei.text());
        if (dateiZiel === 'empfangen') kontaktZeigen(daten);
        else eigeneUebernehmen(daten);
    } catch {
        melden(t('errVcf'));
    } finally {
        e.target.value = '';
    }
}
function eigeneUebernehmen(daten, text = 'gespeichert') {
    if (!darfErsetzen(daten)) return false;
    karteSetzen(daten);
    gehe('daten');
    melden(t(text));
    return true;
}

async function ausKontakten() {
    try {
        const [k] = await navigator.contacts.select(['name', 'email', 'tel', 'address'], { multiple: false });
        if (!k) return;
        const [fn, ...rest] = (k.name?.[0] || '').trim().split(/\s+/);
        const ort = k.address?.[0] || {};
        eigeneUebernehmen({
            fn, ln: rest.join(' '), email: k.email?.[0], tel: k.tel?.[0], telWork: k.tel?.[1],
            street: ort.addressLine?.[0], city: ort.city, zip: ort.postalCode, country: ort.country,
        });
    } catch (fehler) {
        if (fehler.name !== 'AbortError') melden(t('errKontakte'));
    }
}

// ---------- Aufkleber für die Rückseite ----------
let aufkleberBild = null;
async function aufkleberLaden() {
    const fuchs = await (await fetch('./assets/icon.svg')).text();
    const svg = aufkleberSvg({ fuchs, spruch: t('aufkleberSpruch'), klein: t('aufkleberKlein') });
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
async function aufkleberZeigen() {
    try {
        aufkleberBild ||= await aufkleberLaden();
    } catch {
        melden(t('aufkleberFehler'));
        return;
    }
    $('aufkleber-bild').src = aufkleberBild;
    $('aufkleber-bild').alt = `KontaktFuchs: ${t('aufkleberSpruch')}`;
    if ($('druckbogen').childElementCount) return;
    $('druckbogen').append(...Array.from({ length: AUFKLEBER.proBogen }, () => {
        const bild = neu('img');
        bild.src = aufkleberBild;
        bild.alt = '';
        return bild;
    }));
}
async function aufkleberDrucken() {
    await aufkleberZeigen();
    if (!aufkleberBild) return;
    await Promise.all([...$('druckbogen').children].map((b) => b.decode().catch(() => {})));
    window.print();
}
async function aufkleberSpeichern() {
    await aufkleberZeigen();
    if (!aufkleberBild) return;
    const bild = new Image();
    bild.src = aufkleberBild;
    await bild.decode();
    const flaeche = neu('canvas');
    flaeche.width = AUFKLEBER.breite * 2;
    flaeche.height = AUFKLEBER.hoehe * 2;
    flaeche.getContext('2d').drawImage(bild, 0, 0, flaeche.width, flaeche.height);
    const link = neu('a');
    link.href = flaeche.toDataURL('image/png');
    link.download = 'KontaktFuchs-Aufkleber.png';
    document.body.append(link);
    link.click();
    link.remove();
}

// ---------- Der Weg ----------
let punkte = [];
function spurBauen() {
    if (ansicht !== 'weg') return;
    const rahmen = $('spur').getBoundingClientRect();
    punkte = [...document.querySelectorAll('.punkt')].map((p) => {
        const r = p.getBoundingClientRect();
        return { x: r.left - rahmen.left + r.width / 2, y: r.top - rahmen.top + r.height / 2 };
    });
    let von = { x: rahmen.width / 2, y: 0 };
    let d = `M${von.x} 0`;
    for (const nach of punkte) {
        const h = (nach.y - von.y) * 0.55;
        d += ` C${von.x} ${von.y + h},${nach.x} ${nach.y - h},${nach.x} ${nach.y}`;
        von = nach;
    }
    document.querySelectorAll('.spur-linie > path').forEach((p) => p.setAttribute('d', d));
    spurLaufen();
}
function spurLaufen() {
    if (ansicht !== 'weg' || !punkte.length) return;
    const oben = $('spur').getBoundingClientRect().top;
    const amEnde = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
    const blick = window.innerHeight * 0.55 - oben;
    let letzte = 0;
    document.querySelectorAll('.punkt').forEach((p, i) => {
        const da = amEnde || i === 0 || (window.scrollY > 10 && punkte[i].y <= blick);
        p.classList.toggle('erreicht', da);
        if (da) letzte = i;
    });
    const ort = punkte[letzte];
    $('spur-hoehe').setAttribute('height', String(ort.y + 20));
    $('weg-fuchs').style.left = `${ort.x}px`;
    $('weg-fuchs').style.top = `${ort.y - 40}px`;
}

// ---------- Aktualisieren und Installieren ----------
async function aktualisieren() {
    try {
        await fetch(`./manifest.webmanifest?frisch=${Date.now()}`, { cache: 'no-store' });
    } catch {
        melden(t('aktuellOffline'));
        return;
    }
    // Nur eigene Zwischenspeicher: Auf derselben Adresse wohnen weitere Füchse.
    const namen = 'caches' in window ? await caches.keys() : [];
    await Promise.all(namen.filter((n) => n.startsWith('kontaktfuchs-')).map((n) => caches.delete(n)));
    const reg = await navigator.serviceWorker?.getRegistration('./');
    await reg?.unregister();
    location.reload();
}

function serviceWorkerStarten() {
    if (!('serviceWorker' in navigator)) return;
    const hatteVorgaenger = Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker.addEventListener('controllerchange', () => {
        // Beim ersten Besuch nie neu laden: Dein Gegenüber speichert gerade einen Kontakt.
        if (!hatteVorgaenger) return;
        if (ansicht === 'start' && !$('blatt').open) location.reload();
        else $('update-banner').hidden = false;
    });
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => { /* geht auch ohne */ });
}

function verdrahten() {
    const klick = (id, tun) => $(id).addEventListener('click', tun);
    document.querySelectorAll('[data-geh]').forEach((k) => k.addEventListener('click', () => gehe(k.dataset.geh)));
    klick('farbe-knopf', farbeWechseln);
    klick('schreiben-knopf', karteSchreiben);
    klick('lesen-knopf', () => karteLesen());
    klick('karte-aendern', () => karteLesen(true));
    klick('aufkleber-drucken', aufkleberDrucken);
    klick('aufkleber-speichern', aufkleberSpeichern);
    klick('weg-los', () => gehe(hatKarte() ? 'start' : 'daten'));

    $('karte-form').addEventListener('input', formularLesen);
    $('karte-form').addEventListener('submit', (e) => { e.preventDefault(); $('daten-fertig').click(); });
    $('karte-form').elements.url.addEventListener('change', (e) => {
        const wert = e.target.value.trim();
        if (wert.includes('.') && !/^[a-z]+:/i.test(wert)) e.target.value = `https://${wert}`;
        formularLesen();
    });
    klick('daten-fertig', () => {
        const fehler = fehlerInKarte(eigene);
        if (fehler) {
            melden(t(fehler));
            if (fehler === 'errUrl') $('mehr-felder').open = true;
            $('karte-form').elements[{ errName: 'fn', errEmail: 'email', errUrl: 'url' }[fehler]].focus();
            return;
        }
        gehe('start');
    });
    klick('adressbuch-knopf', ausKontakten);
    klick('datei-knopf', () => dateiWaehlen('eigen'));
    $('datei-wahl').addEventListener('change', dateiGewaehlt);
    klick('datei-speichern', () => {
        const fehler = fehlerInKarte(eigene);
        if (fehler) melden(t(fehler));
        else dateiLaden(eigene);
    });
    klick('karte-teilen', () => {
        const fehler = fehlerInKarte(eigene);
        if (fehler) melden(t(fehler));
        else teilen(eigene);
    });
    klick('karte-leeren', () => {
        if (!hatKarte() || !confirm(t('leerenFrage'))) return;
        karteSetzen({});
        chipMerken(null);
        formularFuellen();
        chipZeigen();
    });

    klick('kontakt-speichern', kontaktSpeichern);
    klick('speicher-anders', () => teilen(empfangen));
    klick('selbst-knopf', () => gehe('weg'));
    klick('kontakt-uebernehmen', () => eigeneUebernehmen(empfangen));

    // „close“ kommt verspätet: Ist schon das nächste Blatt offen, gehört NFC diesem.
    $('blatt').addEventListener('close', () => { if (!$('blatt').open) nfcBeenden(); });
    $('blatt').addEventListener('click', (e) => { if (e.target === $('blatt')) blattSchliessen(); });
    window.addEventListener('popstate', ausAdresse);
    window.addEventListener('scroll', spurLaufen, { passive: true });
    window.addEventListener('resize', spurBauen);
    klick('aktualisieren-knopf', aktualisieren);
    klick('update-laden', () => location.reload());

    window.addEventListener('beforeinstallprompt', (e) => {
        e.preventDefault();
        installFrage = e;
        $('installieren-knopf').hidden = false;
        spurBauen();
    });
    klick('installieren-knopf', async () => {
        if (!installFrage) return;
        installFrage.prompt();
        await installFrage.userChoice;
        installFrage = null;
        $('installieren-knopf').hidden = true;
    });
    window.addEventListener('appinstalled', () => {
        $('installieren-knopf').hidden = true;
        melden(t('installiert'));
    });
}

async function los() {
    karteLaden();
    await spracheLaden();
    farbeZeigen();
    $('adressbuch-knopf').hidden = !('contacts' in navigator && 'ContactsManager' in window);
    $('karte-teilen').hidden = !kannTeilen();
    $('karte-ohne-nfc').hidden = hatNfc;
    $('installieren-ios').hidden = !istIOS || navigator.standalone === true;
    verdrahten();
    ausAdresse();
    serviceWorkerStarten();
}
los();
