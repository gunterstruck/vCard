/**
 * Aufkleber für die Kartenrückseite als eigenständiges SVG (80 × 50 mm).
 * Der QR-Code enthält nur die Adresse von KontaktFuchs, keine Kontaktdaten.
 */
import { qrErzeugen } from './qrcode.js?v=44';
import { BASIS_URL } from './karte.js?v=44';

export const AUFKLEBER = { breite: 800, hoehe: 500, proBogen: 10, adresse: `${BASIS_URL}#karte` };

const sicher = (w) => String(w).replace(/[&<>"]/g, (z) => `&#${z.charCodeAt(0)};`);

function umbrechen(text, laenge) {
    const zeilen = [''];
    for (const wort of String(text).split(' ')) {
        const letzte = zeilen[zeilen.length - 1];
        if (letzte && letzte.length + 1 + wort.length > laenge) zeilen.push(wort);
        else zeilen[zeilen.length - 1] = letzte ? `${letzte} ${wort}` : wort;
    }
    return zeilen;
}

function qrPfad(x, y, groesse) {
    const code = qrErzeugen(AUFKLEBER.adresse, { stufe: 'M' });
    const modul = groesse / (code.groesse + 8);
    let d = '';
    for (let z = 0; z < code.groesse; z++) {
        for (let s = 0; s < code.groesse; s++) {
            if (code.module[z * code.groesse + s]) d += `M${s + 4} ${z + 4}h1v1h-1z`;
        }
    }
    return `<path transform="translate(${x} ${y}) scale(${modul})" d="${d}" fill="#0f172a" shape-rendering="crispEdges"/>`;
}

export function aufkleberSvg({ fuchs, spruch, klein }) {
    const { breite, hoehe } = AUFKLEBER;
    const bild = fuchs.replace(/^[\s\S]*?<svg/, '<svg').replace('<svg', '<svg x="40" y="44" width="116" height="116"');
    const zeilen = umbrechen(spruch, 21)
        .map((z, i) => `<text x="40" y="${282 + i * 42}" font-size="33" font-weight="600">${sicher(z)}</text>`).join('');
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${breite} ${hoehe}" width="${breite}" height="${hoehe}">
<defs><linearGradient id="v"><stop stop-color="#0d9488"/><stop offset=".52" stop-color="#2563eb"/><stop offset="1" stop-color="#7c3aed"/></linearGradient></defs>
<rect width="${breite}" height="${hoehe}" fill="#fff"/><rect y="${hoehe - 16}" width="${breite}" height="16" fill="url(#v)"/>
${bild}
<g fill="#0f172a" font-family="'Segoe UI', Roboto, Helvetica, Arial, sans-serif">
<text x="40" y="226" font-size="50" font-weight="700">Kontakt<tspan fill="#6d28d9">Fuchs</tspan></text>${zeilen}
<text x="40" y="444" font-size="23" fill="#56637a">${sicher(klein)}</text>
<text x="606" y="444" font-size="20" fill="#56637a" text-anchor="middle">${BASIS_URL.replace(/^https:\/\/|\/$/g, '')}</text></g>
${qrPfad(426, 44, 360)}</svg>`;
}
