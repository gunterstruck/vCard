/**
 * KontaktFuchs – Digitale Visitenkarte per NFC & Offline-QR
 * 100 % lokal · CSP-rein (keine Inline-Styles, keine Inline-Skripte)
 */
import { qrErzeugen, qrAlsSvg } from './qrcode.js';

const STORAGE_KEYS = {
    CARD: 'kontaktfuchs-eigene-karte',
    THEME: 'kontaktfuchs-theme',
    FORMAT: 'kontaktfuchs-nfc-format',
    TILT_SEEN: 'kontaktfuchs-tilt-seen',
    WEG_SEEN: 'kontaktfuchs-weg-seen',
};

const CONFIG = {
    COOLDOWN_DURATION: 1600,
    NFC_WRITE_TIMEOUT: 6000,
    MAX_WRITE_RETRIES: 3,
    WRITE_RETRY_DELAY: 220,
    NTAG215_MAX: 492,
    NTAG216_MAX: 868,
    MAX_VCF_DOWNLOAD: 4096,
    MAX_FIELD_LENGTH: 300,
    MAX_LOG_ENTRIES: 15,
};

const SHORT_KEYS = {
    fn: 'n', ln: 'l', org: 'o', title: 't', tel: 'p', telWork: 'w',
    email: 'e', url: 'u', street: 's', city: 'c', zip: 'z', country: 'k',
};
const FULL_KEYS = Object.fromEntries(Object.entries(SHORT_KEYS).map(([k, v]) => [v, k]));

const WEG_COORDS = [
    { x: 24, y: 6 },
    { x: 108, y: 66 },
    { x: 158, y: 146 },
    { x: 222, y: 206 },
    { x: 288, y: 180 },
];

const state = {
    translations: {},
    receivedData: null,
    activeTab: 'my-card-tab',
    wegStep: 0,
    isNfcBusy: false,
    abortController: null,
    nfcTimeoutId: null,
    deferredPrompt: null,
    eventLog: [],
    toastTimer: null,
};

// ---------- Helpers ----------
const $ = (id) => document.getElementById(id);

function isIOS() {
    return /iPad|iPhone|iPod/.test(navigator.platform)
        || (navigator.userAgent.includes('Mac') && 'ontouchend' in document)
        || /iPhone|iPad|iPod/i.test(navigator.userAgent);
}

function sanitizeValue(value) {
    if (!value) return '';
    return String(value)
        .replace(/[\x00-\x08\x0B-\x0C\x0E-\x1F\x7F]/g, '')
        .trim()
        .slice(0, CONFIG.MAX_FIELD_LENGTH);
}

function safeStorageGet(key) {
    try { return localStorage.getItem(key); } catch { return null; }
}
function safeStorageSet(key, value) {
    try { localStorage.setItem(key, value); } catch { /* ignore quota / private mode */ }
}
function safeStorageRemove(key) {
    try { localStorage.removeItem(key); } catch { /* ignore */ }
}

function byteLength(text) {
    return new TextEncoder().encode(text).length;
}

function t(key, fallback = '') {
    const val = key.split('.').reduce((obj, part) => obj?.[part], state.translations);
    return typeof val === 'string' && val ? val : (fallback || key);
}

function addLog(message, type = 'info') {
    const time = new Date().toLocaleTimeString(document.documentElement.lang || 'de', {
        hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    state.eventLog.unshift({ time, message, type });
    if (state.eventLog.length > CONFIG.MAX_LOG_ENTRIES) state.eventLog.pop();
    const out = $('event-log-output');
    if (!out) return;
    out.replaceChildren();
    for (const entry of state.eventLog) {
        const div = document.createElement('div');
        div.className = `log-entry ${entry.type}`;
        const ts = document.createElement('span');
        ts.className = 'log-timestamp';
        ts.textContent = entry.time;
        div.append(ts, document.createTextNode(` ${entry.message}`));
        out.appendChild(div);
    }
}

function showMessage(text, type = 'info', duration = 4200) {
    const banner = $('message-banner');
    if (!banner) return;
    banner.textContent = text;
    banner.className = `message-banner ${type}`;
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => banner.classList.add('hidden'), duration);
    addLog(text, type);
}

function setBanner(id, text, type = 'info') {
    const el = $(id);
    if (!el) return;
    if (!text) {
        el.classList.add('hidden');
        el.textContent = '';
        return;
    }
    el.textContent = text;
    el.className = `nfc-live-banner ${type}`;
}

// ---------- i18n ----------
async function loadTranslations() {
    const browserLang = (navigator.language || 'de').split('-')[0];
    const lang = ['de', 'en', 'es', 'fr'].includes(browserLang) ? browserLang : 'de';
    try {
        const res = await fetch(`./lang/${lang}.json`);
        if (!res.ok) throw new Error('lang fetch failed');
        state.translations = await res.json();
        document.documentElement.lang = lang;
    } catch {
        try {
            const res = await fetch('./lang/de.json');
            if (res.ok) state.translations = await res.json();
        } catch {
            state.translations = {};
        }
        document.documentElement.lang = 'de';
    }
}

function applyTranslations() {
    document.querySelectorAll('[data-i18n]').forEach((el) => {
        const key = el.dataset.i18n;
        const val = t(key, '');
        if (val && val !== key) el.textContent = val;
    });
    document.querySelectorAll('[data-i18n-title]').forEach((el) => {
        const key = el.dataset.i18nTitle;
        const val = t(key, '');
        if (val && val !== key) el.title = val;
    });
}

// ---------- Theme (Pastell-Tag ↔ Sternennacht + Kopfneig-Fuchs) ----------
function applyTheme(theme, notify = false) {
    const next = theme === 'night' ? 'night' : 'pastel';
    document.documentElement.setAttribute('data-theme', next);
    safeStorageSet(STORAGE_KEYS.THEME, next);

    const btn = $('theme-toggle-btn');
    if (btn) {
        btn.textContent = next === 'night' ? '☀️ Pastell' : '🌙 Nacht';
        btn.setAttribute('aria-pressed', String(next === 'night'));
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', next === 'night' ? '#0a1929' : '#0d9488');

    if (notify) {
        showMessage(
            next === 'night'
                ? 'Farbwelt: Sternennacht aktiv'
                : 'Farbwelt: Pastell-Tag aktiv',
            'info',
            2200
        );
    }
}

function toggleTheme() {
    const current = document.documentElement.getAttribute('data-theme');
    applyTheme(current === 'night' ? 'pastel' : 'night', true);
}

function maybeTiltFoxOnce() {
    if (safeStorageGet(STORAGE_KEYS.TILT_SEEN) === '1') return;
    const foxBtn = $('fox-theme-trigger');
    if (!foxBtn) return;
    setTimeout(() => {
        foxBtn.classList.add('tilt-once');
        safeStorageSet(STORAGE_KEYS.TILT_SEEN, '1');
        setTimeout(() => foxBtn.classList.remove('tilt-once'), 1200);
    }, 1500);
}

// ---------- vCard Encode / Decode ----------
function escapeVCardValue(value) {
    return String(value || '')
        .replace(/\\/g, '\\\\')
        .replace(/;/g, '\\;')
        .replace(/,/g, '\\,')
        .replace(/\n/g, '\\n');
}

function unescapeVCardValue(value) {
    return String(value || '')
        .replace(/\\n/g, '\n')
        .replace(/\\,/g, ',')
        .replace(/\\;/g, ';')
        .replace(/\\\\/g, '\\');
}

function createVCardString(data) {
    const lines = ['BEGIN:VCARD', 'VERSION:3.0'];
    const fullName = [data.fn, data.ln].filter(Boolean).join(' ').trim();
    if (fullName) {
        lines.push(`FN;CHARSET=UTF-8:${escapeVCardValue(fullName)}`);
        lines.push(`N;CHARSET=UTF-8:${escapeVCardValue(data.ln || '')};${escapeVCardValue(data.fn || '')};;;`);
    }
    if (data.org) lines.push(`ORG;CHARSET=UTF-8:${escapeVCardValue(data.org)}`);
    if (data.title) lines.push(`TITLE;CHARSET=UTF-8:${escapeVCardValue(data.title)}`);
    if (data.tel) lines.push(`TEL;TYPE=CELL:${data.tel}`);
    if (data.telWork) lines.push(`TEL;TYPE=WORK,VOICE:${data.telWork}`);
    if (data.email) lines.push(`EMAIL;TYPE=INTERNET:${data.email}`);
    if (data.url) lines.push(`URL:${data.url}`);
    if (data.street || data.city || data.zip || data.country) {
        lines.push(
            `ADR;TYPE=WORK;CHARSET=UTF-8:;;${escapeVCardValue(data.street || '')};`
            + `${escapeVCardValue(data.city || '')};;${escapeVCardValue(data.zip || '')};`
            + `${escapeVCardValue(data.country || '')}`
        );
    }
    lines.push('END:VCARD');
    return lines.join('\r\n');
}

function parseVCard(vcfString) {
    if (!vcfString || !vcfString.includes('BEGIN:VCARD') || !vcfString.includes('END:VCARD')) {
        throw new Error('Ungültiges vCard-Format.');
    }
    const data = {};
    const lines = String(vcfString)
        .replace(/\r?\n[ \t]/g, '')
        .split(/\r?\n/)
        .map((line) => line.replace(/^[A-Za-z0-9-]+\.(?=[A-Za-z-]+[;:])/, ''));

    for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('BEGIN:') || trimmed.startsWith('END:') || trimmed.startsWith('VERSION:')) {
            continue;
        }
        const colonIdx = trimmed.indexOf(':');
        if (colonIdx === -1) continue;
        const header = trimmed.slice(0, colonIdx).toUpperCase();
        const rawVal = trimmed.slice(colonIdx + 1);

        if (header === 'N' || header.startsWith('N;')) {
            const parts = rawVal.split(';');
            if (parts[1]) data.fn = sanitizeValue(unescapeVCardValue(parts[1]));
            if (parts[0]) data.ln = sanitizeValue(unescapeVCardValue(parts[0]));
        } else if (header === 'FN' || header.startsWith('FN;')) {
            const fullName = sanitizeValue(unescapeVCardValue(rawVal));
            const parts = fullName.split(/\s+/);
            if (!data.fn) data.fn = parts[0] || '';
            if (!data.ln && parts.length > 1) data.ln = parts.slice(1).join(' ');
        } else if (header === 'ORG' || header.startsWith('ORG;')) {
            data.org = sanitizeValue(unescapeVCardValue(rawVal).split(';')[0]);
        } else if (header === 'TITLE' || header.startsWith('TITLE;')) {
            data.title = sanitizeValue(unescapeVCardValue(rawVal));
        } else if (header === 'TEL' || header.startsWith('TEL;')) {
            const tel = sanitizeValue(rawVal);
            if (header.includes('WORK')) {
                data.telWork = tel;
            } else if (!data.tel) {
                data.tel = tel;
            }
        } else if (header === 'EMAIL' || header.startsWith('EMAIL;')) {
            const email = sanitizeValue(rawVal);
            if (email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) data.email = email;
        } else if (header === 'URL' || header.startsWith('URL;')) {
            const urlCandidate = sanitizeValue(rawVal.replace(/\\:/g, ':'));
            try {
                const parsed = new URL(urlCandidate);
                if (parsed.protocol === 'http:' || parsed.protocol === 'https:') data.url = urlCandidate;
            } catch { /* ignore invalid URL */ }
        } else if (header === 'ADR' || header.startsWith('ADR;')) {
            const parts = rawVal.split(';');
            if (parts.length >= 7) {
                if (parts[2]) data.street = sanitizeValue(unescapeVCardValue(parts[2]));
                if (parts[3]) data.city = sanitizeValue(unescapeVCardValue(parts[3]));
                if (parts[5]) data.zip = sanitizeValue(unescapeVCardValue(parts[5]));
                if (parts[6]) data.country = sanitizeValue(unescapeVCardValue(parts[6]));
            }
        }
    }

    if (!data.fn && !data.ln && !data.email && !data.tel) {
        throw new Error('Keine Kontaktdaten in der .vcf-Datei gefunden.');
    }
    return data;
}

// ---------- URL Encoding / Decoding (#d= privat!) ----------
function encodeContactDataToUrl(data) {
    const compact = {};
    for (const [fullKey, val] of Object.entries(data)) {
        const clean = sanitizeValue(val);
        if (clean && SHORT_KEYS[fullKey]) compact[SHORT_KEYS[fullKey]] = clean;
    }
    if (Object.keys(compact).length === 0) {
        throw new Error('Bitte zuerst mindestens einen Namen eintragen.');
    }
    const bytes = new TextEncoder().encode(JSON.stringify(compact));
    let bin = '';
    for (const b of bytes) bin += String.fromCharCode(b);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeContactDataFromUrl(encodedData) {
    const b64 = String(encodedData).replace(/[ -]/g, '+').replace(/_/g, '/');
    const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
    const bin = atob(b64 + pad);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const json = new TextDecoder('utf-8').decode(bytes);
    const compact = JSON.parse(json);
    if (!compact || typeof compact !== 'object') throw new Error('Ungültige Link-Daten.');
    const data = {};
    for (const [shortKey, val] of Object.entries(compact)) {
        const fullKey = FULL_KEYS[shortKey];
        if (fullKey && val) data[fullKey] = sanitizeValue(val);
    }
    if (Object.keys(data).length === 0) throw new Error('Keine Kontaktfelder gefunden.');
    return data;
}

function generateContactUrl(data) {
    const encoded = encodeContactDataToUrl(data);
    const base = window.location.origin + window.location.pathname;
    return `${base}#d=${encoded}`;
}

function getEncodedContactData(urlString) {
    try {
        const url = new URL(urlString);
        return new URLSearchParams(url.hash.slice(1)).get('d') || url.searchParams.get('d');
    } catch {
        return null;
    }
}

// ---------- Form & Local Persistence ----------
function getFormData() {
    const form = $('nfc-write-form');
    if (!form) return {};
    const fd = new FormData(form);
    const data = {};
    for (const [k, v] of fd.entries()) {
        const clean = sanitizeValue(v);
        if (clean) data[k] = clean;
    }
    return data;
}

function setFormData(data, persist = true) {
    const form = $('nfc-write-form');
    if (!form) return;
    form.reset();
    for (const [k, v] of Object.entries(data || {})) {
        const el = form.elements[k];
        if (el && typeof el.value === 'string') el.value = v;
    }
    if (persist) saveOwnCard(data || {});
    refreshMyCardUI();
}

function saveOwnCard(data) {
    if (!data || Object.keys(data).length === 0) {
        safeStorageRemove(STORAGE_KEYS.CARD);
    } else {
        safeStorageSet(STORAGE_KEYS.CARD, JSON.stringify(data));
    }
}

function loadOwnCard() {
    try {
        const raw = safeStorageGet(STORAGE_KEYS.CARD);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
        return null;
    }
}

function getNfcFormat() {
    const checked = document.querySelector('input[name="nfcFormat"]:checked');
    return checked?.value === 'vcard' ? 'vcard' : 'url';
}

function restoreNfcFormat() {
    const saved = safeStorageGet(STORAGE_KEYS.FORMAT);
    const val = saved === 'vcard' ? 'vcard' : 'url';
    const radio = document.querySelector(`input[name="nfcFormat"][value="${val}"]`);
    if (radio) radio.checked = true;
}

function validateCard(data) {
    const errors = [];
    if (!data.fn && !data.ln) errors.push('Bitte mindestens Vor- oder Nachnamen eingeben.');
    if (data.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) {
        errors.push('Bitte eine gültige E-Mail-Adresse eingeben.');
    }
    if (data.url) {
        try {
            const u = new URL(data.url);
            if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('protocol');
        } catch {
            errors.push('Bitte eine gültige Webadresse mit https:// eingeben.');
        }
    }
    return errors;
}

function getInitials(data) {
    const a = (data.fn || '').trim()[0] || '';
    const b = (data.ln || '').trim()[0] || '';
    return (a + b || 'KF').toUpperCase();
}

function buildSafeHref(kind, val) {
    if (kind === 'tel') return `tel:${val.replace(/[^\d+]/g, '')}`;
    if (kind === 'mailto') return `mailto:${val}`;
    if (kind === 'url') {
        try {
            const u = new URL(val);
            if (u.protocol === 'http:' || u.protocol === 'https:') return u.href;
        } catch {
            return '';
        }
    }
    return '';
}

function formatAddress(data) {
    return [data.street, [data.zip, data.city].filter(Boolean).join(' '), data.country]
        .filter(Boolean)
        .join(', ');
}

function renderHeroCard(container, data, emptyHtml = null) {
    container.replaceChildren();
    if (!data || Object.keys(data).length === 0) {
        const p = document.createElement('p');
        p.className = 'biz-empty';
        p.textContent = emptyHtml || 'Noch keine eigene Karte hinterlegt – unten kurz ausfüllen, aus dem Adressbuch laden oder eine .vcf-Datei öffnen. KontaktFuchs merkt sie sich lokal auf diesem Gerät.';
        container.appendChild(p);
        return;
    }

    const head = document.createElement('div');
    head.className = 'biz-card-head';

    const initials = document.createElement('div');
    initials.className = 'biz-initials';
    initials.textContent = getInitials(data);

    const textWrap = document.createElement('div');
    const nameEl = document.createElement('p');
    nameEl.className = 'biz-name';
    nameEl.textContent = [data.fn, data.ln].filter(Boolean).join(' ') || data.org || 'Kontakt';
    textWrap.appendChild(nameEl);

    const roleText = [data.title, data.org].filter(Boolean).join(' · ');
    if (roleText) {
        const roleEl = document.createElement('p');
        roleEl.className = 'biz-role';
        roleEl.textContent = roleText;
        textWrap.appendChild(roleEl);
    }

    head.append(initials, textWrap);
    container.appendChild(head);

    const meta = document.createElement('div');
    meta.className = 'biz-meta';

    const addItem = (icon, value, linkKind = null) => {
        if (!value) return;
        const row = document.createElement('div');
        row.className = 'biz-meta-item';
        const ic = document.createElement('span');
        ic.setAttribute('aria-hidden', 'true');
        ic.textContent = icon;
        row.appendChild(ic);

        const href = linkKind ? buildSafeHref(linkKind, value) : '';
        if (href) {
            const a = document.createElement('a');
            a.href = href;
            if (linkKind === 'url') {
                a.target = '_blank';
                a.rel = 'noopener noreferrer';
            }
            a.textContent = value;
            row.appendChild(a);
        } else {
            const span = document.createElement('span');
            span.textContent = value;
            row.appendChild(span);
        }
        meta.appendChild(row);
    };

    addItem('📱', data.tel, 'tel');
    addItem('☎️', data.telWork, 'tel');
    addItem('✉️', data.email, 'mailto');
    addItem('🌐', data.url, 'url');
    addItem('📍', formatAddress(data));

    if (meta.childElementCount > 0) container.appendChild(meta);
}

function refreshMyCardUI() {
    const data = getFormData();
    const preview = $('my-card-preview');
    const pill = $('chip-fit-pill');
    const payloadOut = $('payload-output');
    const payloadSize = $('payload-size');
    const qrPanel = $('my-qr-panel');

    renderHeroCard(preview, data);

    const hasData = Object.keys(data).length > 0;
    const shareBtn = $('share-vcf-btn');
    if (shareBtn) {
        shareBtn.classList.toggle('hidden', !hasData || !navigator.share);
    }

    if (!hasData) {
        if (pill) {
            pill.textContent = 'Bereit für deine Karte';
            pill.className = 'status-pill';
        }
        if (payloadOut) payloadOut.value = '';
        if (payloadSize) {
            payloadSize.textContent = '0 Bytes';
            payloadSize.className = 'payload-size';
        }
        if (qrPanel && !qrPanel.classList.contains('hidden')) {
            $('my-qr-mount')?.replaceChildren();
            qrPanel.classList.add('hidden');
        }
        return;
    }

    const format = getNfcFormat();
    const vcard = createVCardString(data);
    const vcardBytes = byteLength(vcard);
    let url = '';
    let urlBytes = 0;
    try {
        url = generateContactUrl(data);
        urlBytes = byteLength(url);
    } catch {
        url = '';
    }

    const activeBytes = format === 'vcard' ? vcardBytes : urlBytes;
    if (pill) {
        if (activeBytes <= CONFIG.NTAG215_MAX) {
            pill.textContent = `✓ Passt auf NTAG215 & 216 (${activeBytes} B)`;
            pill.className = 'status-pill ok';
        } else if (activeBytes <= CONFIG.NTAG216_MAX) {
            pill.textContent = `ℹ️ NTAG216 empfohlen (${activeBytes} B)`;
            pill.className = 'status-pill warn';
        } else {
            pill.textContent = `⚠️ Für NFC kürzen (${activeBytes} / ${CONFIG.NTAG216_MAX} B)`;
            pill.className = 'status-pill err';
        }
    }

    if (payloadOut) {
        payloadOut.value = format === 'vcard'
            ? `Reine vCard (text/vcard, ${vcardBytes} Bytes):\n\n${vcard}`
            : `Universal-Link #d= (${urlBytes} Bytes):\n${url}\n\n--- vCard (${vcardBytes} Bytes) ---\n${vcard}`;
    }
    if (payloadSize) {
        payloadSize.textContent = `Aktiv (${format === 'vcard' ? 'vCard' : 'Link #d='}): ${activeBytes} B · NTAG215 bis ${CONFIG.NTAG215_MAX} B · NTAG216 bis ${CONFIG.NTAG216_MAX} B`;
        payloadSize.classList.toggle('limit-exceeded', activeBytes > CONFIG.NTAG216_MAX);
    }

    if (qrPanel && !qrPanel.classList.contains('hidden') && url) {
        renderQrIntoMount(url);
    }
}

function renderQrIntoMount(url) {
    const mount = $('my-qr-mount');
    if (!mount) return;
    mount.replaceChildren();
    try {
        const code = qrErzeugen(url, { stufe: 'L' });
        mount.appendChild(qrAlsSvg(code, 'QR-Code der eigenen KontaktFuchs-Visitenkarte'));
    } catch {
        const p = document.createElement('p');
        p.className = 'muted';
        p.textContent = 'Die Angaben sind zu umfangreich für einen kompakten QR-Code. Bitte etwas kürzen.';
        mount.appendChild(p);
    }
}

// ---------- Tabs ----------
function switchTab(tabId) {
    abortNfc();
    state.activeTab = tabId;
    document.querySelectorAll('.tab-link').forEach((btn) => {
        const active = btn.dataset.tab === tabId;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-selected', String(active));
    });
    document.querySelectorAll('.tab-content').forEach((sec) => {
        sec.classList.toggle('active', sec.id === tabId);
    });
    if (tabId === 'my-card-tab') refreshMyCardUI();
    if (tabId === 'weg-tab') safeStorageSet(STORAGE_KEYS.WEG_SEEN, '1');
}

// ---------- Received Contact View ----------
function displayReceivedContact(data, rawVcard, sourceLabel = 'Empfangen') {
    state.receivedData = data;
    const emptyView = $('receive-empty-view');
    const cardView = $('received-card-view');
    const hero = $('contact-hero');
    const list = $('contact-card');
    const rawDetails = $('receive-raw-details');
    const rawOut = $('raw-data-output');
    const pill = $('receive-source-pill');
    const shareBtn = $('share-scanned-btn');

    renderHeroCard(hero, data);

    list.replaceChildren();
    const pairs = [
        ['Vorname', data.fn],
        ['Nachname', data.ln],
        ['Firma', data.org],
        ['Position', data.title],
        ['Telefon (Mobil)', data.tel, 'tel'],
        ['Telefon (Arbeit)', data.telWork, 'tel'],
        ['E-Mail', data.email, 'mailto'],
        ['Webseite', data.url, 'url'],
        ['Adresse', formatAddress(data)],
    ];
    for (const [label, val, linkKind] of pairs) {
        if (!val) continue;
        const row = document.createElement('div');
        row.className = 'data-pair';
        const lSpan = document.createElement('span');
        lSpan.className = 'data-pair-label';
        lSpan.textContent = label;
        const vSpan = document.createElement('span');
        vSpan.className = 'data-pair-value';
        const href = linkKind ? buildSafeHref(linkKind, val) : '';
        if (href) {
            const a = document.createElement('a');
            a.href = href;
            if (linkKind === 'url') { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
            a.textContent = val;
            vSpan.appendChild(a);
        } else {
            vSpan.textContent = val;
        }
        row.append(lSpan, vSpan);
        list.appendChild(row);
    }

    if (rawOut) rawOut.value = rawVcard || createVCardString(data);
    if (pill) {
        pill.textContent = sourceLabel;
        pill.className = 'status-pill ok';
    }
    emptyView?.classList.add('hidden');
    cardView?.classList.remove('hidden');
    rawDetails?.classList.remove('hidden');
    shareBtn?.classList.toggle('hidden', !navigator.share);
}

function checkUrlForContact() {
    const encoded = getEncodedContactData(window.location.href);
    if (!encoded) return false;
    try {
        const data = decodeContactDataFromUrl(encoded);
        displayReceivedContact(data, createVCardString(data), '✓ Über Link geladen');
        switchTab('read-tab');
        showMessage('Visitenkarte empfangen – bereit zum Speichern.', 'ok', 3500);
        return true;
    } catch (err) {
        showMessage(err.message || 'Die Kontaktdaten im Link konnten nicht gelesen werden.', 'err');
        return false;
    }
}

// ---------- Save / Share / Import ----------
function downloadVcf(data) {
    const errors = validateCard(data);
    if (errors.length > 0) {
        showMessage(errors[0], 'err');
        return;
    }
    const vcard = createVCardString(data);
    const size = byteLength(vcard);
    if (size > CONFIG.MAX_VCF_DOWNLOAD) {
        showMessage(`Kontaktdatei ist zu groß (${size} Bytes).`, 'err');
        return;
    }
    const name = [data.fn, data.ln].filter(Boolean).join('_').replace(/[^a-z0-9äöüß_-]/gi, '_') || 'kontakt';
    const filename = `${name}.vcf`;

    if (isIOS()) {
        window.location.href = 'data:text/vcard;charset=utf-8,' + encodeURIComponent(vcard);
        showMessage('Kontakt wird geöffnet – oben auf „Speichern“ tippen.', 'ok', 5000);
        return;
    }

    const blob = new Blob([vcard], { type: 'text/vcard;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showMessage(`Gespeichert als ${filename} (${size} Bytes).`, 'ok');
}

async function shareVcf(data) {
    const errors = validateCard(data);
    if (errors.length > 0) {
        showMessage(errors[0], 'err');
        return;
    }
    if (!navigator.share) {
        downloadVcf(data);
        return;
    }
    const vcard = createVCardString(data);
    const name = [data.fn, data.ln].filter(Boolean).join('_').replace(/[^a-z0-9äöüß_-]/gi, '_') || 'kontakt';
    const file = new File([vcard], `${name}.vcf`, { type: 'text/vcard' });
    try {
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
            await navigator.share({ files: [file], title: `${data.fn || ''} ${data.ln || ''}`.trim() || 'Visitenkarte' });
        } else {
            await navigator.share({ title: 'KontaktFuchs Visitenkarte', url: generateContactUrl(data) });
        }
        showMessage('Visitenkarte geteilt.', 'ok', 2800);
    } catch (err) {
        if (err.name !== 'AbortError') downloadVcf(data);
    }
}

function handleVcfFileInput(event, target) {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
        try {
            const parsed = parseVCard(String(reader.result || ''));
            if (target === 'receive') {
                displayReceivedContact(parsed, createVCardString(parsed), '📂 Aus .vcf geladen');
                switchTab('read-tab');
                showMessage('Kontaktdatei geöffnet.', 'ok');
            } else {
                setFormData(parsed, true);
                const details = $('card-editor-details');
                if (details) details.open = false;
                showMessage('Eigene Karte aus .vcf übernommen und lokal gespeichert.', 'ok');
            }
        } catch (err) {
            showMessage(err.message || 'Die .vcf-Datei konnte nicht gelesen werden.', 'err');
        } finally {
            event.target.value = '';
        }
    };
    reader.readAsText(file, 'utf-8');
}

async function importFromContacts() {
    if (!('contacts' in navigator && 'ContactsManager' in window)) {
        showMessage('Direkter Adressbuch-Import wird auf diesem Gerät nicht angeboten. Nutze einfach „.vcf-Datei laden“.', 'info');
        return;
    }
    try {
        const contacts = await navigator.contacts.select(['name', 'email', 'tel', 'address'], { multiple: false });
        if (!contacts || contacts.length === 0) return;
        const c = contacts[0];
        const data = {};
        if (c.name?.[0]) {
            const parts = c.name[0].trim().split(/\s+/);
            data.fn = parts[0] || '';
            if (parts.length > 1) data.ln = parts.slice(1).join(' ');
        }
        if (c.email?.[0]) data.email = c.email[0];
        if (c.tel?.[0]) data.tel = c.tel[0];
        if (c.tel?.[1]) data.telWork = c.tel[1];
        if (c.address?.[0] && typeof c.address[0] === 'object') {
            data.street = c.address[0].addressLine?.[0] || '';
            data.city = c.address[0].city || '';
            data.zip = c.address[0].postalCode || '';
            data.country = c.address[0].country || '';
        }
        setFormData(data, true);
        showMessage('Kontakt übernommen und lokal gespeichert.', 'ok');
    } catch (err) {
        if (err.name !== 'AbortError') showMessage('Adressbuch-Import wurde abgebrochen oder ist nicht verfügbar.', 'info');
    }
}

// ---------- Web NFC ----------
function abortNfc() {
    clearTimeout(state.nfcTimeoutId);
    if (state.abortController && !state.abortController.signal.aborted) {
        state.abortController.abort();
    }
    state.abortController = null;
    state.isNfcBusy = false;
    setBanner('write-nfc-banner', '');
    setBanner('read-nfc-banner', '');
}

function readContactRecord(record) {
    const decoder = new TextDecoder();
    if (record.recordType === 'url' || record.recordType === 'absolute-url') {
        const encoded = getEncodedContactData(decoder.decode(record.data));
        if (!encoded) return null;
        const data = decodeContactDataFromUrl(encoded);
        return { data, raw: createVCardString(data), source: '📲 Per NFC-Link gelesen' };
    }
    if (record.mediaType === 'text/vcard' || record.mediaType === 'text/x-vcard') {
        const raw = decoder.decode(record.data);
        return { data: parseVCard(raw), raw, source: '📲 Per NFC-vCard gelesen' };
    }
    return null;
}

async function writeNfcCard() {
    if (!('NDEFReader' in window)) {
        showMessage(
            'Physische NFC-Karten lassen sich nur mit Chrome auf Android beschreiben. Nutze direkt hier deinen Offline-QR-Code oder speichere die .vcf-Datei!',
            'info',
            6000
        );
        return;
    }
    if (state.isNfcBusy) return;

    const data = getFormData();
    const errors = validateCard(data);
    if (errors.length > 0) {
        showMessage(errors[0], 'err');
        const details = $('card-editor-details');
        if (details) details.open = true;
        return;
    }

    const format = getNfcFormat();
    let message;
    let payloadBytes;

    if (format === 'vcard') {
        const vcard = createVCardString(data);
        const bytes = new TextEncoder().encode(vcard);
        payloadBytes = bytes.byteLength;
        message = {
            records: [{ recordType: 'mime', mediaType: 'text/vcard', data: bytes }],
        };
    } else {
        const url = generateContactUrl(data);
        payloadBytes = byteLength(url);
        message = {
            records: [{ recordType: 'url', data: url }],
        };
    }

    if (payloadBytes > CONFIG.NTAG216_MAX) {
        showMessage(`Daten sind zu groß für den NFC-Chip (${payloadBytes} / ${CONFIG.NTAG216_MAX} Bytes). Bitte etwas kürzen.`, 'err');
        return;
    }

    state.isNfcBusy = true;
    state.abortController = new AbortController();
    setBanner('write-nfc-banner', 'Jetzt NFC-Karte an die Rückseite des Handys halten …', 'info');

    state.nfcTimeoutId = setTimeout(() => {
        if (state.abortController && !state.abortController.signal.aborted) {
            state.abortController.abort(new DOMException('Zeitüberschreitung', 'TimeoutError'));
        }
    }, CONFIG.NFC_WRITE_TIMEOUT);

    try {
        const ndef = new window.NDEFReader();
        for (let attempt = 1; attempt <= CONFIG.MAX_WRITE_RETRIES; attempt++) {
            try {
                await ndef.write(message, { signal: state.abortController.signal });
                clearTimeout(state.nfcTimeoutId);
                if ('vibrate' in navigator) navigator.vibrate(140);
                setBanner('write-nfc-banner', `✓ Visitenkarte erfolgreich beschrieben (${payloadBytes} Bytes)!`, 'ok');
                showMessage('NFC-Karte fertig – einfach mit einem anderen Handy testen!', 'ok');
                setTimeout(() => {
                    if (state.activeTab === 'my-card-tab') setBanner('write-nfc-banner', '');
                }, 4000);
                break;
            } catch (err) {
                if (attempt === CONFIG.MAX_WRITE_RETRIES || err.name === 'AbortError' || err.name === 'TimeoutError') {
                    throw err;
                }
                await new Promise((r) => setTimeout(r, CONFIG.WRITE_RETRY_DELAY));
            }
        }
    } catch (err) {
        clearTimeout(state.nfcTimeoutId);
        const msg = err.name === 'NotAllowedError'
            ? 'NFC-Berechtigung wurde nicht erteilt.'
            : err.name === 'TimeoutError'
                ? 'Keine NFC-Karte erkannt – bitte noch einmal kurz an die Rückseite halten.'
                : 'NFC-Schreiben hat nicht geklappt. Karte kurz ruhig anlegen und erneut tippen.';
        setBanner('write-nfc-banner', msg, 'err');
        addLog(`NFC-Write Fehler: ${err.name || err.message}`, 'err');
    } finally {
        state.isNfcBusy = false;
        state.abortController = null;
    }
}

async function scanNfcCard() {
    if (!('NDEFReader' in window)) return;
    if (state.isNfcBusy) return;
    state.isNfcBusy = true;
    state.abortController = new AbortController();
    setBanner('read-nfc-banner', 'Suche NFC-Karte … bitte kurz an die Rückseite halten.', 'info');

    try {
        const ndef = new window.NDEFReader();
        await ndef.scan({ signal: state.abortController.signal });
        ndef.onreading = (event) => {
            try {
                for (const record of event.message.records) {
                    const hit = readContactRecord(record);
                    if (hit) {
                        if ('vibrate' in navigator) navigator.vibrate(140);
                        displayReceivedContact(hit.data, hit.raw, hit.source);
                        setBanner('read-nfc-banner', '');
                        showMessage('Visitenkarte erfolgreich gelesen!', 'ok');
                        abortNfc();
                        return;
                    }
                }
                showMessage('Auf dieser Karte wurden keine Kontaktdaten gefunden.', 'err');
            } catch (err) {
                showMessage(err.message || 'NFC-Karte konnte nicht gelesen werden.', 'err');
            }
        };
        ndef.onreadingerror = () => {
            setBanner('read-nfc-banner', 'Lesefehler – bitte Karte noch einmal ruhig anlegen.', 'err');
        };
    } catch (err) {
        state.isNfcBusy = false;
        if (err.name !== 'AbortError') {
            setBanner('read-nfc-banner', 'NFC-Lesen nicht gestartet – bitte Berechtigung prüfen.', 'err');
        }
    }
}

// ---------- Der Weg ----------
function setWegStep(step) {
    const clamped = Math.max(0, Math.min(4, step));
    state.wegStep = clamped;
    document.querySelectorAll('.weg-knoten').forEach((n) => {
        n.classList.toggle('ist-aktiv', Number(n.dataset.step) === clamped);
    });
    document.querySelectorAll('.weg-station').forEach((n) => {
        n.classList.toggle('ist-aktiv', Number(n.dataset.step) === clamped);
    });
    const fox = $('weg-fuchs-gruppe');
    if (fox) {
        const pos = WEG_COORDS[clamped];
        fox.setAttribute('transform', `translate(${pos.x}, ${pos.y})`);
    }
    const label = $('weg-step-label');
    if (label) label.textContent = `Schritt ${clamped + 1} / 5`;
    const nextBtn = $('weg-next-btn');
    if (nextBtn) nextBtn.textContent = clamped === 4 ? 'Von vorn ↺' : 'Weiter →';
}

// ---------- Event Wiring ----------
function wireEvents() {
    $('fox-theme-trigger')?.addEventListener('click', toggleTheme);
    $('theme-toggle-btn')?.addEventListener('click', toggleTheme);

    document.querySelectorAll('.tab-link').forEach((btn) => {
        btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    $('open-weg-btn')?.addEventListener('click', () => switchTab('weg-tab'));
    $('weg-next-btn')?.addEventListener('click', () => {
        setWegStep(state.wegStep === 4 ? 0 : state.wegStep + 1);
    });
    $('weg-start-btn')?.addEventListener('click', () => switchTab('my-card-tab'));
    document.querySelectorAll('.weg-station, .weg-knoten').forEach((el) => {
        el.addEventListener('click', () => setWegStep(Number(el.dataset.step)));
    });

    // Meine Karte
    const form = $('nfc-write-form');
    const onFormChange = () => {
        saveOwnCard(getFormData());
        refreshMyCardUI();
    };
    form?.addEventListener('input', onFormChange);
    form?.addEventListener('change', onFormChange);

    document.querySelectorAll('input[name="nfcFormat"]').forEach((radio) => {
        radio.addEventListener('change', () => {
            safeStorageSet(STORAGE_KEYS.FORMAT, getNfcFormat());
            refreshMyCardUI();
        });
    });

    $('write-nfc-btn')?.addEventListener('click', writeNfcCard);
    $('toggle-qr-btn')?.addEventListener('click', () => {
        const data = getFormData();
        const errors = validateCard(data);
        if (errors.length > 0) {
            showMessage(errors[0], 'err');
            const details = $('card-editor-details');
            if (details) details.open = true;
            return;
        }
        const panel = $('my-qr-panel');
        if (!panel) return;
        const willOpen = panel.classList.contains('hidden');
        panel.classList.toggle('hidden', !willOpen);
        $('toggle-qr-btn').textContent = willOpen ? '🔳 QR-Code verbergen' : '🔳 QR-Code zeigen';
        if (willOpen) renderQrIntoMount(generateContactUrl(data));
    });

    $('save-vcf-btn')?.addEventListener('click', () => downloadVcf(getFormData()));
    $('share-vcf-btn')?.addEventListener('click', () => shareVcf(getFormData()));
    $('import-contact-btn')?.addEventListener('click', importFromContacts);
    $('load-vcf-input')?.addEventListener('change', (e) => handleVcfFileInput(e, 'own'));
    $('load-vcf-receive-input')?.addEventListener('change', (e) => handleVcfFileInput(e, 'receive'));

    $('clear-form-btn')?.addEventListener('click', () => {
        setFormData({}, true);
        const panel = $('my-qr-panel');
        panel?.classList.add('hidden');
        const btn = $('toggle-qr-btn');
        if (btn) btn.textContent = '🔳 QR-Code zeigen';
        const details = $('card-editor-details');
        if (details) details.open = true;
        showMessage('Eigene Karte lokal gelöscht.', 'info', 2600);
    });

    // Empfangen
    $('scan-nfc-btn')?.addEventListener('click', scanNfcCard);
    $('save-scanned-btn')?.addEventListener('click', () => {
        if (state.receivedData) downloadVcf(state.receivedData);
    });
    $('share-scanned-btn')?.addEventListener('click', () => {
        if (state.receivedData) shareVcf(state.receivedData);
    });
    $('copy-to-form-btn')?.addEventListener('click', () => {
        if (!state.receivedData) return;
        setFormData(state.receivedData, true);
        const details = $('card-editor-details');
        if (details) details.open = false;
        switchTab('my-card-tab');
        showMessage('Als eigene Vorlage übernommen & lokal gespeichert.', 'ok');
    });

    // Updates / Cache
    $('check-for-update-btn')?.addEventListener('click', async () => {
        if (!('serviceWorker' in navigator)) {
            showMessage('Keine Updates verfügbar.', 'info');
            return;
        }
        const reg = await navigator.serviceWorker.getRegistration();
        if (!reg) {
            showMessage('Aktuelle Version geladen.', 'ok');
            return;
        }
        const updated = await reg.update();
        if (updated.waiting) $('update-banner')?.classList.remove('hidden');
        else showMessage('Du nutzt bereits die neueste Version.', 'ok');
    });

    $('clear-cache-btn')?.addEventListener('click', async () => {
        if (!confirm('Zwischengespeicherte App-Dateien leeren? Deine eigene Karte bleibt lokal erhalten.')) return;
        if ('caches' in window) {
            const keys = await caches.keys();
            await Promise.all(keys.map((k) => caches.delete(k)));
        }
        if ('serviceWorker' in navigator) {
            const regs = await navigator.serviceWorker.getRegistrations();
            await Promise.all(regs.map((r) => r.unregister()));
        }
        window.location.reload();
    });

    $('reload-button')?.addEventListener('click', async () => {
        const reg = await navigator.serviceWorker?.getRegistration();
        reg?.waiting?.postMessage({ type: 'SKIP_WAITING' });
    });

    // Install Prompt
    window.addEventListener('beforeinstallprompt', (e) => {
        e.preventDefault();
        state.deferredPrompt = e;
        $('install-btn')?.classList.remove('hidden');
    });
    $('install-btn')?.addEventListener('click', async () => {
        if (!state.deferredPrompt) return;
        state.deferredPrompt.prompt();
        await state.deferredPrompt.userChoice;
        state.deferredPrompt = null;
        $('install-btn')?.classList.add('hidden');
    });
    window.addEventListener('appinstalled', () => {
        $('install-btn')?.classList.add('hidden');
        showMessage('KontaktFuchs wurde installiert!', 'ok');
    });

    window.addEventListener('hashchange', checkUrlForContact);
}

// ---------- Service Worker ----------
function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    if (window.location.protocol !== 'https:' && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
        return;
    }
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js', { scope: './' })
            .then((reg) => {
                reg.addEventListener('updatefound', () => {
                    const nw = reg.installing;
                    nw?.addEventListener('statechange', () => {
                        if (nw.state === 'installed' && navigator.serviceWorker.controller) {
                            $('update-banner')?.classList.remove('hidden');
                        }
                    });
                });
            })
            .catch(() => { /* offline or unsupported */ });

        navigator.serviceWorker.addEventListener('controllerchange', () => {
            window.location.reload();
        });
    });
}

// ---------- Bootstrap ----------
async function init() {
    await loadTranslations();
    applyTranslations();

    const savedTheme = safeStorageGet(STORAGE_KEYS.THEME);
    applyTheme(savedTheme === 'night' ? 'night' : 'pastel', false);
    restoreNfcFormat();

    if ('contacts' in navigator && 'ContactsManager' in window) {
        $('import-contact-btn')?.classList.remove('hidden');
    }
    if ('NDEFReader' in window) {
        $('scan-nfc-btn')?.classList.remove('hidden');
    } else if (isIOS()) {
        const hint = $('receive-hint-text');
        if (hint) {
            hint.textContent = 'Halte eine KontaktFuchs-NFC-Karte oben an dein iPhone – Safari öffnet sie automatisch ohne geöffnete App.';
        }
    }

    const savedCard = loadOwnCard();
    if (savedCard && Object.keys(savedCard).length > 0) {
        setFormData(savedCard, false);
        const details = $('card-editor-details');
        if (details) details.open = false;
    } else {
        refreshMyCardUI();
    }

    wireEvents();
    registerServiceWorker();
    maybeTiltFoxOnce();
    setWegStep(0);

    const openedFromLink = checkUrlForContact();
    if (!openedFromLink) {
        switchTab('my-card-tab');
        if ((!savedCard || Object.keys(savedCard).length === 0) && safeStorageGet(STORAGE_KEYS.WEG_SEEN) !== '1') {
            $('intro-tip')?.classList.remove('hidden');
        }
    }
}

document.addEventListener('DOMContentLoaded', init);
