/**
 * THEME BOOTSTRAP – KontaktFuchs
 * Lädt die gespeicherte Farbwelt (Pastell-Tag ↔ Sternennacht) vor dem ersten Paint,
 * ohne Inline-Styles und ohne Netzwerkabfrage.
 */
(function () {
    try {
        const saved = localStorage.getItem('kontaktfuchs-theme');
        const theme = saved === 'night' ? 'night' : 'pastel';
        document.documentElement.setAttribute('data-theme', theme);
        const meta = document.querySelector('meta[name="theme-color"]');
        if (meta) {
            meta.setAttribute('content', theme === 'night' ? '#0a1929' : '#0d9488');
        }
    } catch {
        document.documentElement.setAttribute('data-theme', 'pastel');
    } finally {
        document.documentElement.classList.add('theme-loaded');
    }
})();
