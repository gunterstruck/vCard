/**
 * KontaktFuchs – Kern ohne Oberfläche: vCard, Link, NFC-Nachricht, Karten erkennen.
 *
 * Auf jede Karte kommen zwei Datensätze, in dieser Reihenfolge:
 *   1. text/vcard – Android richtet sich nach dem ersten Datensatz und öffnet die Kontakte.
 *   2. Link mit #d= – iPhones suchen in der Nachricht nach einem Link und öffnen die Auswahlseite.
 */
export const GRENZEN = { NTAG215: 492, NTAG216: 868, FELD: 300 };
export const BASIS_URL = 'https://gunterstruck.github.io/vCard/';

const KURZ = {
    fn: 'n', ln: 'l', org: 'o', title: 't', tel: 'p', telWork: 'w',
    email: 'e', url: 'u', street: 's', city: 'c', zip: 'z', country: 'k',
};
const LANG = Object.fromEntries(Object.entries(KURZ).map(([k, v]) => [v, k]));
const VCARD_TYPEN = ['text/vcard', 'text/x-vcard', 'text/directory'];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const byteLaenge = (text) => new TextEncoder().encode(text).length;

export function saeubern(wert) {
    if (typeof wert !== 'string' && typeof wert !== 'number') return '';
    return String(wert)
        .replace(/[\r\n\t]+/g, ' ')
        .replace(/[\x00-\x1F\x7F]/g, '')
        .trim()
        .slice(0, GRENZEN.FELD)
        .trim();
}

/** Nur bekannte, gefüllte Felder in fester Reihenfolge. */
export function bereinigen(daten) {
    const sauber = {};
    for (const feld of Object.keys(KURZ)) {
        const roh = saeubern(daten?.[feld]);
        const wert = feld.startsWith('tel') ? roh.replace(/^(tel:\s*)+/i, '') : roh;
        if (wert) sauber[feld] = wert;
    }
    return sauber;
}

export function gleicheKarte(a, b) {
    return JSON.stringify(bereinigen(a)) === JSON.stringify(bereinigen(b));
}

export function istWebadresse(wert) {
    try {
        return ['http:', 'https:'].includes(new URL(wert).protocol);
    } catch {
        return false;
    }
}

/** Liefert den Textschlüssel des ersten Fehlers oder null. */
export function fehlerInKarte(d) {
    if (!d.fn && !d.ln) return 'errName';
    if (d.email && !EMAIL.test(d.email)) return 'errEmail';
    if (d.url && !istWebadresse(d.url)) return 'errUrl';
    return null;
}

// ---------- vCard ----------
const maskieren = (w) => String(w || '').replace(/([\\;,])/g, '\\$1').replace(/\n/g, '\\n');
const entmaskieren = (w) => String(w || '').replace(/\\([\\;,:nN])/g, (_, z) => (z === 'n' || z === 'N' ? ' ' : z));
const teile = (w) => [...String(w).matchAll(/((?:\\.|[^;\\])*)(?:;|$)/g)]
    .map((m) => saeubern(entmaskieren(m[1])));

export function vcardErzeugen(daten, notiz = '') {
    const d = bereinigen(daten);
    const m = maskieren;
    const zeilen = ['BEGIN:VCARD', 'VERSION:3.0', `N:${m(d.ln)};${m(d.fn)};;;`,
        `FN:${m([d.fn, d.ln].filter(Boolean).join(' ') || d.org)}`];
    if (d.org) zeilen.push(`ORG:${m(d.org)}`);
    if (d.title) zeilen.push(`TITLE:${m(d.title)}`);
    if (d.tel) zeilen.push(`TEL;TYPE=CELL:${d.tel}`);
    if (d.telWork) zeilen.push(`TEL;TYPE=WORK:${d.telWork}`);
    if (d.email) zeilen.push(`EMAIL:${d.email}`);
    if (d.url) zeilen.push(`URL:${d.url}`);
    if (d.street || d.city || d.zip || d.country) {
        zeilen.push(`ADR;TYPE=WORK:;;${m(d.street)};${m(d.city)};;${m(d.zip)};${m(d.country)}`);
    }
    if (notiz) zeilen.push(`NOTE:${m(notiz)}`);
    zeilen.push('END:VCARD');
    return zeilen.join('\r\n');
}

/** Liest eine vCard. Wirft einen Fehler mit Textschlüssel, wenn nichts Brauchbares drinsteht. */
export function vcardLesen(text) {
    if (!/BEGIN:VCARD/i.test(text || '')) throw new Error('errVcf');
    const d = {};
    let anzeigename = '';
    const zeilen = String(text)
        .replace(/\r?\n[ \t]/g, '')
        .split(/\r?\n/)
        .map((z) => z.trim().replace(/^[A-Za-z0-9-]+\.(?=[A-Za-z-]+[;:])/, ''));

    for (const zeile of zeilen) {
        const doppelpunkt = zeile.indexOf(':');
        if (doppelpunkt < 1) continue;
        const kopf = zeile.slice(0, doppelpunkt).toUpperCase();
        const wert = zeile.slice(doppelpunkt + 1);
        const einzeln = saeubern(entmaskieren(wert));
        switch (kopf.split(';')[0]) {
            case 'N': [d.ln, d.fn] = teile(wert); break;
            case 'FN': anzeigename = einzeln; break;
            case 'ORG': d.org = teile(wert)[0]; break;
            case 'TITLE': d.title = einzeln; break;
            case 'TEL':
                if (/WORK/.test(kopf) && !/CELL/.test(kopf)) d.telWork ||= saeubern(wert);
                else d.tel ||= saeubern(wert);
                break;
            case 'EMAIL': if (EMAIL.test(einzeln)) d.email ||= einzeln; break;
            case 'URL': if (istWebadresse(einzeln)) d.url ||= einzeln; break;
            case 'ADR': {
                const [, , strasse, ort, , plz, land] = teile(wert);
                Object.assign(d, { street: strasse, city: ort, zip: plz, country: land });
                break;
            }
            default:
        }
    }
    if (!d.fn && !d.ln && anzeigename) {
        const [erster, ...rest] = anzeigename.split(/\s+/);
        d.fn = erster;
        d.ln = rest.join(' ');
    }
    const sauber = bereinigen(d);
    if (!sauber.fn && !sauber.ln && !sauber.org && !sauber.email && !sauber.tel) throw new Error('errVcf');
    return sauber;
}

// ---------- Link: Daten stehen hinter # und gehen an keinen Server ----------
export function linkErzeugen(daten, basis = BASIS_URL) {
    const kompakt = {};
    for (const [feld, wert] of Object.entries(bereinigen(daten))) kompakt[KURZ[feld]] = wert;
    let bin = '';
    for (const b of new TextEncoder().encode(JSON.stringify(kompakt))) bin += String.fromCharCode(b);
    return `${basis}#d=${btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
}

/** Kontakt aus einem Link; null, wenn der Link gar keinen Kontakt trägt. */
export function linkLesen(adresse) {
    let code;
    try {
        const url = new URL(adresse);
        code = new URLSearchParams(url.hash.slice(1)).get('d') || url.searchParams.get('d');
    } catch {
        return null;
    }
    if (!code) return null;
    try {
        const b64 = code.replace(/[ -]/g, '+').replace(/_/g, '/');
        const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
        const kompakt = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (z) => z.charCodeAt(0))));
        const d = {};
        for (const [kurz, wert] of Object.entries(kompakt)) if (LANG[kurz]) d[LANG[kurz]] = wert;
        const sauber = bereinigen(d);
        if (Object.keys(sauber).length === 0) throw new Error('leer');
        return sauber;
    } catch {
        throw new Error('errLink');
    }
}

// ---------- NFC ----------
/** Größe der fertigen NDEF-Nachricht auf dem Chip. „https://“ belegt dort nur ein Byte. */
export function ndefGroesse(datensaetze) {
    return datensaetze.reduce((summe, r) => {
        const istLink = r.recordType === 'url';
        const typ = istLink ? 1 : r.mediaType.length;
        const inhalt = istLink
            ? 1 + byteLaenge(r.data.replace(/^https?:\/\/(www\.)?/, ''))
            : r.data.byteLength;
        return summe + 2 + (inhalt > 255 ? 4 : 1) + typ + inhalt;
    }, 0);
}

/** Baut die Karte. Die Notiz entfällt, sobald sie eine größere Karte nötig machen würde. */
export function nfcNachricht(daten, notiz = '', basis = BASIS_URL) {
    const bauen = (n) => {
        const records = [
            { recordType: 'mime', mediaType: 'text/vcard', data: new TextEncoder().encode(vcardErzeugen(daten, n)) },
            { recordType: 'url', data: linkErzeugen(daten, basis) },
        ];
        return { message: { records }, bytes: ndefGroesse(records), mitNotiz: Boolean(n) };
    };
    const ohne = bauen('');
    if (!notiz) return ohne;
    const mit = bauen(notiz);
    const grenze = ohne.bytes <= GRENZEN.NTAG215 ? GRENZEN.NTAG215 : GRENZEN.NTAG216;
    return mit.bytes <= grenze ? mit : ohne;
}

/** Kurzfassung der Datensätze für Fehlermeldungen, ohne Inhalte. */
export function karteBeschreiben(records) {
    return (records || []).map((r) => `${r.mediaType || r.recordType} ${r.data?.byteLength ?? 0} B`).join(', ') || '0 B';
}

/**
 * Erkennt, was auf einer gelesenen Karte steht.
 * art: 'kontakt' | 'leer' | 'link' | 'text' | 'anderes'
 */
export function karteErkennen(records) {
    const text = (r) => (r.data ? new TextDecoder(r.encoding || 'utf-8').decode(r.data) : '');
    const alle = [];
    for (const r of records || []) {
        if (r.recordType === 'smart-poster') {
            try { alle.push(...(r.toRecords?.() || [])); } catch { /* unlesbar: zählt als anderes */ }
        }
        alle.push(r);
    }
    const inhalt = alle.filter((r) => r.recordType !== 'empty');
    if (inhalt.length === 0) return { art: 'leer' };

    const gefunden = { vcard: null, link: null };
    let adresse = '';
    let freitext = '';
    for (const r of inhalt) {
        try {
            const typ = String(r.mediaType || '').split(';')[0].trim().toLowerCase();
            if (r.recordType === 'url' || r.recordType === 'absolute-url') {
                const ziel = text(r);
                adresse ||= ziel;
                gefunden.link ||= linkLesen(ziel);
            } else if (VCARD_TYPEN.includes(typ)) {
                gefunden.vcard ||= vcardLesen(text(r));
            } else if (r.recordType === 'text') {
                const t = text(r);
                if (/BEGIN:VCARD/i.test(t)) gefunden.vcard ||= vcardLesen(t);
                else freitext ||= t;
            }
        } catch { /* beschädigter Datensatz: die übrigen zählen */ }
    }
    const daten = gefunden.vcard || gefunden.link;
    if (daten) return { art: 'kontakt', daten, hatVcard: !!gefunden.vcard, hatLink: !!gefunden.link };
    if (adresse) return { art: 'link', wert: adresse };
    if (freitext) return { art: 'text', wert: freitext };
    return { art: 'anderes' };
}
