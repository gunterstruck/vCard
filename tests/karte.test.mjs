// Aufruf: node --test tests/karte.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
    BASIS_URL, GRENZEN, bereinigen, gleicheKarte, karteErkennen, linkErzeugen, linkLesen,
    nfcNachricht, vcardErzeugen, vcardLesen,
} from '../assets/karte.js';

const kurz = { fn: 'Max', ln: 'Mustermann', tel: '+49 170 1234567', email: 'max.mustermann@example.de' };
const voll = {
    ...kurz, org: 'Müller; Söhne, Bau', title: 'Vertrieb \\ Süd', telWork: '+49 201 1234567',
    url: 'https://www.beispiel.de/a;b,c', street: 'Musterstraße 12, Hof', zip: '45136', city: 'Essen', country: 'Deutschland',
};
const NOTIZ = `Eigene Karte machen: ${BASIS_URL}`;
const enc = (t) => new TextEncoder().encode(t);
const wieGelesen = (m) => m.records.map((r) => (typeof r.data === 'string' ? { ...r, data: enc(r.data) } : r));

test('vCard und Link gehen verlustfrei hin und zurück', () => {
    for (const d of [kurz, voll, { fn: 'Nur' }, { ln: 'Nachname' }, { fn: 'A', org: 'Bau; Co;', country: 'x;', tel: '0201\\5' }, { fn: 'Anna Lena', ln: 'von der Heide 🦊' }]) {
        assert.deepEqual(vcardLesen(vcardErzeugen(d, NOTIZ)), bereinigen(d));
        assert.deepEqual(linkLesen(linkErzeugen(d)), bereinigen(d));
    }
});

test('Karte: zuerst vCard (Android), dann Link (iPhone)', () => {
    const { message, bytes, mitNotiz } = nfcNachricht(kurz, NOTIZ);
    assert.equal(message.records[0].mediaType, 'text/vcard');
    assert.equal(message.records[1].recordType, 'url');
    assert.ok(message.records[1].data.startsWith(BASIS_URL));
    assert.ok(mitNotiz && bytes <= GRENZEN.NTAG215, `${bytes}`);
    assert.ok(nfcNachricht(voll, NOTIZ).bytes <= GRENZEN.NTAG216);
});

test('Notiz macht nie eine größere Karte nötig', () => {
    for (let n = 1; n < 300; n++) {
        const d = { ...kurz, org: 'x'.repeat(n) };
        const ohne = nfcNachricht(d).bytes;
        const mit = nfcNachricht(d, NOTIZ).bytes;
        for (const g of [GRENZEN.NTAG215, GRENZEN.NTAG216]) if (ohne <= g) assert.ok(mit <= g);
    }
});

test('Gelesene Karten werden richtig erkannt', () => {
    const v = enc(vcardErzeugen(kurz));
    const eigene = karteErkennen(wieGelesen(nfcNachricht(kurz, NOTIZ).message));
    assert.ok(eigene.hatVcard && eigene.hatLink && gleicheKarte(eigene.daten, kurz));
    for (const mediaType of ['text/vcard', 'text/x-vCard', 'text/vcard;charset=utf-8', 'TEXT/VCARD']) {
        assert.equal(karteErkennen([{ recordType: 'mime', mediaType, data: v }]).art, 'kontakt', mediaType);
    }
    const link = karteErkennen([{ recordType: 'url', data: enc(linkErzeugen(kurz)) }]);
    assert.ok(link.hatLink && !link.hatVcard);
    assert.equal(karteErkennen([]).art, 'leer');
    assert.equal(karteErkennen([{ recordType: 'empty' }]).art, 'leer');
    assert.equal(karteErkennen([{ recordType: 'url', data: enc('https://example.com/x') }]).art, 'link');
    assert.equal(karteErkennen([{ recordType: 'text', data: enc('Hallo') }]).art, 'text');
    assert.equal(karteErkennen([{ recordType: 'mime', mediaType: 'image/png', data: enc('x') }]).art, 'anderes');
    assert.equal(karteErkennen([{ recordType: 'smart-poster', toRecords: () => [{ recordType: 'url', data: enc('https://example.com') }] }]).art, 'link');
    assert.equal(karteErkennen([{ recordType: 'mime', mediaType: 'text/vcard', data: enc('kaputt') }]).art, 'anderes');
});

test('Fremde Daten schleusen nichts ein', () => {
    const boese = vcardErzeugen({ fn: 'A', tel: '1\r\nNOTE:x', url: 'javascript:alert(1)' });
    assert.ok(!/^NOTE/m.test(boese));
    assert.equal(vcardLesen(boese).url, undefined);
    assert.throws(() => linkLesen(`${BASIS_URL}#d=%%%`), /errLink/);
    assert.equal(linkLesen(`${BASIS_URL}#weg`), null);
});

test('Links der bisherigen Karten bleiben lesbar', () => {
    const alt = Buffer.from(JSON.stringify({ n: 'Jörg', l: 'Alt', p: '0201 1' })).toString('base64url');
    assert.deepEqual(linkLesen(`${BASIS_URL}#d=${alt}`), { fn: 'Jörg', ln: 'Alt', tel: '0201 1' });
    assert.deepEqual(linkLesen(`${BASIS_URL}?d=${alt}`), { fn: 'Jörg', ln: 'Alt', tel: '0201 1' });
});

test('Alle Texte sind in allen Sprachen da', () => {
    const lies = (d) => fs.readFileSync(new URL(`../${d}`, import.meta.url), 'utf8');
    const app = lies('assets/app.js');
    const html = lies('index.html');
    const benutzt = new Set([...html.matchAll(/data-i18n(?:-label)?="(\w+)"/g)].map((m) => m[1]));
    for (const m of app.matchAll(/\bt\('(\w+)'\)/g)) benutzt.add(m[1]);
    for (const m of app.matchAll(/titel: '(\w+)'/g)) benutzt.add(m[1]);
    const de = JSON.parse(lies('lang/de.json'));
    for (const k of benutzt) assert.ok(de[k], `fehlt: ${k}`);
    for (const l of ['en', 'es', 'fr']) assert.deepEqual(Object.keys(JSON.parse(lies(`lang/${l}.json`))), Object.keys(de));
});
