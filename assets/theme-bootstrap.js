/**
 * Farbwelt vor dem ersten Bild setzen: gespeicherte Wahl, sonst Systemeinstellung.
 */
(function () {
    let theme = null;
    try { theme = localStorage.getItem('kontaktfuchs-theme'); } catch { /* privater Modus */ }
    if (theme !== 'night' && theme !== 'pastel') {
        theme = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'night' : 'pastel';
    }
    document.documentElement.setAttribute('data-theme', theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'night' ? '#0b0a1a' : '#f8fafc');
})();
