// Fuchs-Himmel – ruhiger Animations-Hintergrund der Fuchs-Familie
// (Sternennacht: Sterne & Sternschnuppen · Pastell-Tag: schwebende Luftballons)
// CSP-rein: keine Inline-Styles, nur Klassen. Optionaler Wirt: [data-fh-sky-host].
(() => {
  const PARTS = [
    "fh-stars fh-stars--far",
    "fh-stars fh-stars--near",
    "fh-spark fh-spark--1",
    "fh-spark fh-spark--2",
    "fh-spark fh-spark--3",
    "fh-spark fh-spark--4",
    "fh-shoot fh-shoot--1",
    "fh-shoot fh-shoot--2",
    "fh-drift fh-drift--1",
    "fh-drift fh-drift--2",
    "fh-drift fh-drift--3",
    "fh-balloon fh-balloon--1",
    "fh-balloon fh-balloon--2",
    "fh-balloon fh-balloon--3",
    "fh-balloon fh-balloon--4",
  ];

  const mount = () => {
    if (document.querySelector(".fh-sky")) return;
    const host = document.querySelector("[data-fh-sky-host]") || document.body;
    if (!host) return;
    const sky = document.createElement("div");
    sky.className = "fh-sky";
    sky.setAttribute("aria-hidden", "true");
    for (const cls of PARTS) {
      const s = document.createElement("span");
      s.className = cls;
      sky.appendChild(s);
    }
    host.insertBefore(sky, host.firstChild);
    const sync = () => sky.classList.toggle("fh-paused", document.hidden);
    document.addEventListener("visibilitychange", sync);
    sync();
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mount, { once: true });
  } else {
    mount();
  }
})();

