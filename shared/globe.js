/* TravelBase – Globus und Equal Earth als weitere Ansichten der Reisekarte (window.TBGlobe)

   Umschalter „Karte · Globus · Equal Earth“ oben in der Karte. Beide Ansichten liegen als Zeichenfläche (canvas) über der
   Leaflet-Karte in #map; Vollbild, Route mit Karte daneben und Größenänderungen gelten dadurch von selbst.
   Keine Kacheln, keine API, kein Schlüssel: Umrisse der Länder aus Natural Earth (world-atlas), gerechnet mit d3-geo.
   Bibliotheken und Umrisse lädt erst der erste Wechsel in eine der Ansichten (jsDelivr, danach offline im Service Worker).
   Reine Übersicht: Linien bearbeiten (lines.js) schaltet zurück auf die flache Karte.

   TBGlobe.init({ box, points, lines, onView })   box = #map
     points() → [{ lat, lng, no, color, popup, hop }]       no: Zahl, '' = kleiner Punkt, null = Punkt ohne Nummern; hop = Zwischenstopp
     lines()  → [{ pts: [[lat, lng]…], arc, strokes, popup }]   arc = Flug als Bogen, strokes = Striche von TBLines.strokes()
                (gespeicherte Strecken alter Reisen stattdessen { stroke, weight, dash, offset, alpha } an der Linie selbst)
     tour()   → Ablauf der Reise (TBLines.tour()) oder null; Knopf „Reise abspielen“, gezeichnet von tour.js über TOUR
   TBGlobe.show('map' | 'globe' | 'equal'), .refresh() nach Änderungen, .view() */
(function () {
    'use strict';
    const CDN = 'https://cdn.jsdelivr.net/npm/';
    const LIBS = [
        ['d3-array@3.2.4/dist/d3-array.min.js', 'sha384-VpKMdU+TlpggHFip46tJ/xkFUs8NFBwLqUMo3+3uiu411lU6eUQYsHVU+JFpA5ja'],
        ['d3-geo@3.1.1/dist/d3-geo.min.js', 'sha384-VNiKRUXp0MmglFfqDwkfuk+Y78C3WTJShdKSaFwOacLR3UmamxHIJLBTD3BadIXD'],
        ['topojson-client@3.1.0/dist/topojson-client.min.js', 'sha384-Ukv1p/xTma6P4/2bY5KzWBw+ydSpXmhCMtyciIQVDJ1RmOxtCYNMF1uXT9T63H67']
    ];
    const LOW = ['world-atlas@2.0.2/countries-110m.json', 'sha384-yOCJ+8ShBm8UDqtAVtAvxTDDf4gXo5edxl/YG0FmVC5OTmqVLl7utuVGBDEeZWHf'];
    /* nur für den A4-Export kleiner Reisegebiete (trip-export.js) */
    const FINEST = ['world-atlas@2.0.2/countries-10m.json', 'sha384-86ydyMoiGgbfzePhviVUQRxGHBRgX2NsExlwHhu3xjVY3WAu5/KICCdwX96EkGyU'];
    const FINE = ['world-atlas@2.0.2/countries-50m.json', 'sha384-Aw4s9pX1PTPntIYkZ/qV9IYiF5Gv8eTl6Dd/TT56zfO1Wwd+owFwYUuuXNUMrWkc'];
    const VIEWS = [['map', 'Karte'], ['globe', 'Globus'], ['equal', 'Equal Earth']], KEY = 'tb_map_view', MAX = 40, SPHERE = { type: 'Sphere' };
    const ic = n => window.tbIcon ? tbIcon(n) : '';
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
    const coarse = () => !!(window.matchMedia && matchMedia('(pointer: coarse)').matches);
    const still = () => !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);

    let O = null, view = 'map', wrap = null, cv = null, cx = null, top = null, under = null, erde = '', blick = '', stand = 0, grob = false, later = 0, pop = null, sw = null;
    let low = null, fine = null, W = 0, H = 0, shown = '', raf = 0, anim = 0, sharp = 2;
    /* c = Mitte des Globus [Länge, Breite]; z = Vergrößerung; ox/oy = Verschiebung der Equal-Earth-Karte in Pixeln */
    let S = { c: [10, 30], z: 1, ox: 0, oy: 0 }, DRAWN = { pts: [], lines: [] }, PAL = null, openAt = null;
    /* CUR = Projektion des aktuellen Bildes; lift = Bildmitte nach oben schieben (Platz für die Leiste beim Abspielen) */
    let CUR = null, lift = 0, TOUR = null;
    const playing = () => !!(TOUR && TOUR.on());

    /* ---------- Laden (erst bei Bedarf) ---------- */
    let libsP = null, fineP = null;
    const script = ([src, sri]) => new Promise((ok, no) => {
        const s = Object.assign(document.createElement('script'), { src: CDN + src, integrity: sri, crossOrigin: 'anonymous', async: false });
        s.onload = ok; s.onerror = () => { s.remove(); no(new Error(src)); };
        document.head.appendChild(s);
    });
    const outlines = ([src, sri]) => fetch(CDN + src, { integrity: sri }).then(r => { if (!r.ok) throw new Error(src); return r.json(); }).then(w => ({
        land: topojson.feature(w, w.objects.land), borders: topojson.mesh(w, w.objects.countries, (a, b) => a !== b), grid: d3.geoGraticule10()
    }));
    const shapes = file => outlines(file).then(TBEarth.prepare);
    function load() {
        if (!libsP) {
            const job = Promise.all(LIBS.map(script)).then(() => shapes(LOW)).then(x => { low = x; });
            libsP = (window.TB && TB.withTimeout ? TB.withTimeout(job, 15000) : job).catch(e => { libsP = null; throw e; });
        }
        return libsP;
    }
    /* feine Umrisse danach; ohne sie bleibt es bei den groben. Vorbereiten im Leerlauf, damit das erste Bild nicht hängt. */
    function loadFine() {
        if (!fineP) fineP = shapes(FINE).then(x => { ['land', 'borders', 'grid'].forEach(k => x[view === 'equal' ? 'sheets' : 'solid'](k)); fine = x; paint(); }).catch(() => { fineP = null; });
    }

    /* ---------- Farben ---------- */
    const COL = new Map();   /* aufgelöste Punktfarben, damit nicht jedes Bild neu gesucht wird */
    function palette() {
        const st = getComputedStyle(document.documentElement), memo = {}, v = n => memo[n] === undefined ? memo[n] = st.getPropertyValue(n).trim() : memo[n];
        COL.clear();
        PAL = { v, sea: v('--gl-sea'), deep: v('--gl-deep'), land: v('--gl-land'), edge: v('--gl-edge'), grid: v('--gl-grid'), halo: v('--gl-halo'), shade: v('--gl-shade'), casing: v('--gl-casing') };
    }
    /* „var(--x, #abc)“ auflösen, alles andere unverändert */
    const plain = c => { const m = /^var\(\s*(--[\w-]+)\s*(?:,\s*(.+))?\)$/.exec(c || ''); return m ? PAL.v(m[1]) || (m[2] || '').trim() || '#2563eb' : c || '#2563eb'; };
    /* Punktfarbe: einzelne Farbe oder conic-gradient mit den Farben der Reisenden */
    const parts = c => { if (!COL.has(c)) COL.set(c, split(c)); return COL.get(c); };
    const split = c => { const m = /gradient/.test(c || '') ? c.match(/#[0-9a-f]{3,8}\b|rgba?\([^)]*\)|hsla?\([^)]*\)|var\([^)]*\)/gi) : null; return [...new Set(m || [c])].map(plain); };

    /* ---------- Projektion ---------- */
    const globeR = () => Math.min(W, H) * .45 * S.z;
    /* Equal Earth, eingepasst in die Fläche (Vergrößerung 1), mit den Grenzen des Kartenrands */
    let BASE = null;
    function base() {
        if (!BASE || BASE.W !== W || BASE.H !== H) { const p = d3.geoEqualEarth().fitExtent([[12, 12], [W - 12, H - 12]], SPHERE); BASE = { W, H, p, k: p.scale(), t: p.translate(), b: d3.geoPath(p).bounds(SPHERE) }; }
        return BASE;
    }
    const flatBase = () => base().p;
    /* Weltkarte nicht aus dem Bild schieben; ist sie kleiner als die Fläche, bleibt sie mittig */
    function bound() {
        S.z = clamp(S.z, playing() && view === 'globe' ? .6 : 1, MAX);
        S.c = [((S.c[0] + 540) % 360) - 180, clamp(S.c[1], -89, 89)];
        const b = base().b, w = (b[1][0] - b[0][0]) * S.z, h = (b[1][1] - b[0][1]) * S.z;
        const mx = Math.max(0, (w - W) / 2 + 12), my = Math.max(0, (h - H) / 2 + 12);
        S.ox = clamp(S.ox, -mx, mx); S.oy = clamp(S.oy, -my, my);
    }

    /* ---------- Zeichnen ---------- */
    function paint() {
        if (view === 'map' || !low || !cv) return;
        /* Größe messen kostet bei jedem Bild Zeit; beim Abspielen meldet der ResizeObserver Änderungen */
        if (!W || !playing()) { W = wrap.clientWidth; H = wrap.clientHeight; }
        if (!W || !H) return;
        if (!PAL) palette();
        const dpr = Math.min(window.devicePixelRatio || 1, playing() ? sharp : 2);
        const size = (c, q) => { const w = Math.round(W * q), h = Math.round(H * q); if (c.width !== w || c.height !== h) { c.width = w; c.height = h; } };
        size(cv, dpr);
        if (shown !== view) { if (!playing()) start(); shown = view; }
        if (playing()) TOUR.camera();
        bound();
        const globe = view === 'globe', R = globe ? globeR() : 0, X = W / 2, Y = H / 2 - lift, geo = fine || low, f = base();
        CUR = globe ? { R } : { k: f.k * S.z, x: W / 2 + (f.t[0] - W / 2) * S.z + S.ox, y: H / 2 + (f.t[1] - H / 2) * S.z + S.oy };
        /* Erde und Reise liegen auf zwei Flächen: steht die Kamera still (z. B. während eines langen Flugs), bleibt die Erde einfach stehen.
           Während einer Kamerafahrt beim Abspielen wird die Erde gröber gezeichnet, kurz nach dem Stillstand einmal scharf. */
        const now = [view, W, H, S.z.toFixed(4), S.c.map(v => v.toFixed(4)), S.ox.toFixed(1), S.oy.toFixed(1), lift].join(), t = performance.now();
        if (now !== blick) { grob = playing() && blick !== ''; blick = now; stand = t; } else if (t - stand > 250 || !playing()) grob = false;
        clearTimeout(later); if (grob) later = setTimeout(paint, 300);   /* auch wenn gerade angehalten ist */
        const q = grob ? Math.min(dpr, 1.25) : dpr, key = [now, q, grob, geo === fine, PAL.sea].join();
        TBEarth.view({ ...(globe ? { globe, c: S.c, R, x: X, y: Y } : CUR), W, H, rough: grob });
        if (key !== erde) { erde = key; size(under.canvas, q); cx = under; wipe(q); earth(globe, geo, R, X, Y); }
        cx = top; wipe(dpr);
        drawLines();
        drawPoints();
        if (playing()) TOUR.marks();
        placePop();
    }
    const wipe = dpr => { cx.setTransform(dpr, 0, 0, dpr, 0, 0); cx.clearRect(0, 0, W, H); };
    function earth(globe, geo, R, X, Y) {
        const near = R < Math.hypot(W, H) * 1.5;
        const ball = (r, fill) => { cx.beginPath(); cx.arc(X, Y, r, 0, 2 * Math.PI); cx.fillStyle = fill; cx.fill(); };
        const radial = (x, y, r0, x1, y1, r1, stops) => { const g = cx.createRadialGradient(x, y, r0, x1, y1, r1); stops.forEach(([o, c]) => g.addColorStop(o, c)); return g; };
        if (globe) {
            /* Schein und Schatten nur, wenn der Rand der Kugel in der Nähe ist */
            if (near) { cx.beginPath(); cx.arc(X, Y, R * 1.08, 0, 2 * Math.PI); cx.arc(X, Y, R * .99, 0, 2 * Math.PI); cx.fillStyle = radial(X, Y, R * .97, X, Y, R * 1.08, [[0, PAL.halo], [1, 'rgba(0, 0, 0, 0)']]); cx.fill('evenodd'); }
            ball(R, radial(X - R * .35, Y - R * .4, R * .1, X, Y, R, [[0, PAL.sea], [1, PAL.deep]]));
        } else { TBEarth.edge(cx, geo); cx.fillStyle = PAL.sea; cx.fill(); }
        cx.lineJoin = 'round';
        TBEarth.lines(cx, geo, 'grid'); cx.strokeStyle = PAL.grid; cx.lineWidth = 1; cx.stroke();
        TBEarth.land(cx, geo); cx.fillStyle = PAL.land; cx.fill('evenodd'); cx.strokeStyle = PAL.edge; cx.lineWidth = .8; cx.stroke();
        TBEarth.lines(cx, geo, 'borders'); cx.lineWidth = .6; cx.stroke();
        if (globe && near) ball(R, radial(X - R * .4, Y - R * .45, R * .3, X, Y, R * 1.02, [[0, 'rgba(255, 255, 255, .1)'], [.6, 'rgba(0, 0, 0, 0)'], [1, PAL.shade]]));
    }
    /* Bildschirmstelle eines Punkts q = [Länge, Breite]; up = Höhe über der Kugel (1 = Boden); null = hinter der Erde */
    const spot = (q, up = 1) => view === 'globe' ? TBEarth.spot(TBEarth.vec(q[0], q[1]), up) : onSheet(TBEarth.flat(q[0], q[1]));
    const onSheet = p => [p[0] * CUR.k + CUR.x, p[1] * CUR.k + CUR.y];
    /* Stelle einer Linie bei Anteil f (0–1): { q, up }. Flüge steigen über die Kugel; hinter dem Rand sieht man sie, solange sie hoch genug sind. */
    function along(l, f) {
        if (!l.cum) { l.cum = [0]; for (let i = 1; i < l.pts.length; i++) l.cum.push(l.cum[i - 1] + d3.geoDistance([l.pts[i - 1][1], l.pts[i - 1][0]], [l.pts[i][1], l.pts[i][0]])); }
        const all = l.cum[l.cum.length - 1], d = clamp(f, 0, 1) * all;
        let i = 1; while (i < l.cum.length - 1 && l.cum[i] < d) i++;
        const a = l.pts[i - 1], b = l.pts[i], len = l.cum[i] - l.cum[i - 1];
        return { q: len ? d3.geoInterpolate([a[1], a[0]], [b[1], b[0]])((d - l.cum[i - 1]) / len) : [a[1], a[0]], up: l.arc ? 1 + Math.sin(Math.PI * f) * Math.min(.15, all * .15) : 1 };
    }
    /* Zwischenpunkte einer Linie, einmal berechnet: Anteil f, Höhe up, Lage auf der Kugel v und auf der Karte p */
    function steps(l) {
        if (l.steps) return l.steps;
        along(l, 0);
        const all = l.cum[l.cum.length - 1], n = clamp(Math.ceil(all * 60), 2, 90), fs = [];
        for (let j = 0; j <= n; j++) fs.push(j / n);
        if (l.pts.length > 2 && all) fs.push(...l.cum.slice(1, -1).map(c => c / all));
        return l.steps = fs.sort((a, b) => a - b).map(f => step(l, f));
    }
    const step = (l, f) => { const o = along(l, f); return { f, up: o.up, v: TBEarth.vec(o.q[0], o.q[1]), p: TBEarth.flat(o.q[0], o.q[1]) }; };
    /* Linie (bis Anteil to) als Folge sichtbarer Bildschirmpunkte, zum Zeichnen und Antippen */
    function trace(l, to = 1) {
        const out = [], globe = view === 'globe'; let run = [], last = null;
        const cut = () => { if (run.length > 1) out.push(run); run = []; };
        const add = o => {
            const p = globe ? TBEarth.spot(o.v, o.up) : onSheet(o.p);
            /* über die Datumsgrenze: Linie am Kartenrand trennen */
            if (!p || (last && !globe && Math.abs(p[0] - last[0]) > CUR.k)) cut();
            if (p) run.push(p);
            last = p;
        };
        for (const o of steps(l)) { if (o.f > to) break; add(o); }
        if (to < 1) add(step(l, to));
        cut();
        return out;
    }
    function stroke(runs, color, width, dash = [], off = 0, alpha = 1, cap = 'round') {
        cx.beginPath(); runs.forEach(r => r.forEach((p, i) => i ? cx.lineTo(p[0], p[1]) : cx.moveTo(p[0], p[1])));
        cx.lineCap = cap; cx.lineJoin = 'round'; cx.strokeStyle = color; cx.lineWidth = width; cx.setLineDash(dash); cx.lineDashOffset = off; cx.globalAlpha = alpha; cx.stroke();
        cx.setLineDash([]); cx.globalAlpha = 1;
    }
    const dashOf = l => String(l.dash || '').split(/[\s,]+/).map(Number).filter(n => n > 0);
    function drawLines() {
        /* beim Abspielen bleibt der Rest der Reise blass, die gefahrene Strecke zeichnet tour.js darüber */
        const dim = playing() ? .3 : 1;
        DRAWN.lines = O.lines().map(l => ({ l, runs: trace(l) }));
        if (dim === 1) DRAWN.lines.forEach(({ l, runs }) => { if (l.strokes) stroke(runs, PAL.casing, l.strokes[0].weight + 2.5); });
        DRAWN.lines.forEach(({ l, runs }) => (l.strokes || [l]).forEach(s => stroke(runs, plain(s.stroke), s.weight, dashOf(s), +s.offset || 0, (s.alpha == null ? 1 : s.alpha) * dim, s.cap)));
        if (playing()) TOUR.trail();
    }
    /* Punkte: überlappen sich mehrere, behält der erste seine Zahl, die anderen werden kleine Punkte (heranzoomen zeigt alle) */
    function drawPoints() {
        const out = [];
        const rank = p => p.no != null && p.no !== '' ? 0 : 1;
        O.points().map((p, i) => ({ p, i })).sort((a, b) => rank(a.p) - rank(b.p) || (+a.p.no || 0) - (+b.p.no || 0) || a.i - b.i).forEach(({ p }) => {
            const q = [p.lng, p.lat];
            const xy = spot(q);
            if (!xy || xy[0] < -20 || xy[1] < -20 || xy[0] > W + 20 || xy[1] > H + 20) return;
            const big = rank(p) === 0 && !out.some(o => o.r > 6 && Math.hypot(o.x - xy[0], o.y - xy[1]) < 20);
            out.push({ p, x: xy[0], y: xy[1], r: big ? 11 : p.hop ? 4 : rank(p) ? 5.5 : 4.5 });
        });
        cx.textAlign = 'center'; cx.textBaseline = 'middle'; cx.font = '700 11px ' + (PAL.v('--font') || 'system-ui, sans-serif');
        /* kleine zuerst, damit sie keine Zahl verdecken */
        out.slice().reverse().sort((a, b) => a.r - b.r).forEach(({ p, x, y, r }) => {
            const cs = parts(p.color), a = 2 * Math.PI / cs.length;
            cs.forEach((c, i) => { cx.beginPath(); cx.moveTo(x, y); cx.arc(x, y, r, i * a - Math.PI / 2, (i + 1) * a - Math.PI / 2); cx.fillStyle = c; cx.fill(); });
            cx.beginPath(); cx.arc(x, y, r, 0, 2 * Math.PI); cx.strokeStyle = p.hop ? plain('var(--ml-ink, #2f3a4a)') : '#fff'; cx.lineWidth = r > 6 || p.hop ? 2 : 1.5; cx.stroke();
            if (r > 6) { cx.fillStyle = '#fff'; cx.fillText(String(p.no), x, y + .5); }
        });
        DRAWN.pts = out;
    }

    /* ---------- Ausschnitt ---------- */
    /* Mitte und Ausdehnung der Reise (Mittelpunkt auf der Kugel, damit auch Reisen über die Datumsgrenze passen) */
    function trip() {
        const qs = O.points().map(p => [p.lng, p.lat]);
        O.lines().forEach(l => { [l.pts[0], l.pts[l.pts.length - 1]].forEach(q => qs.push([q[1], q[0]])); });
        if (!qs.length) return null;
        const r = Math.PI / 180, v = [0, 0, 0];
        /* Ausdehnung zählt, nicht wie viele Punkte an einem Ort liegen: die beiden am weitesten entfernten Orte bestimmen die Mitte */
        const s = qs.reduce((m, q) => { const c = Math.cos(q[1] * r); return [m[0] + c * Math.cos(q[0] * r), m[1] + c * Math.sin(q[0] * r), m[2] + Math.sin(q[1] * r)]; }, v);
        const mean = [Math.atan2(s[1], s[0]) / r, Math.atan2(s[2], Math.hypot(s[0], s[1])) / r], far = o => qs.reduce((m, q) => d3.geoDistance(q, o) > d3.geoDistance(m, o) ? q : m, qs[0]);
        const a = far(mean), b = far(a), c = d3.geoInterpolate(a, b)(.5);
        return { qs, c, rad: Math.max(.004, ...qs.map(q => d3.geoDistance(q, c))) };
    }
    /* Ausschnitt, der die ganze Reise zeigt; max begrenzt die Vergrößerung */
    function fit(max) {
        const t = trip(), n = { c: S.c, z: 1, ox: 0, oy: 0 };
        if (!t) return n;
        n.c = t.c;
        if (view === 'globe') { n.z = clamp(t.rad > 1.2 ? 1 : .8 / Math.sin(t.rad), 1, max); return n; }
        const p = flatBase(), xy = t.qs.map(p), x = xy.map(q => q[0]), y = xy.map(q => q[1]), x0 = Math.min(...x), x1 = Math.max(...x), y0 = Math.min(...y), y1 = Math.max(...y);
        /* links und oben Platz für Knöpfe und Umschalter, unten für die Legende */
        const L = 76, R = 28, T = 76, B = 64;
        n.z = clamp(Math.min((W - L - R) / Math.max(1, x1 - x0), (H - T - B) / Math.max(1, y1 - y0)), 1, max);
        n.ox = (W / 2 - (x0 + x1) / 2) * n.z + (L - R) / 2; n.oy = (H / 2 - (y0 + y1) / 2) * n.z + (T - B) / 2;
        return n;
    }
    /* erster Blick: ganze Erde, die Reise in der Mitte; Equal Earth im Hochformat größer, sonst bliebe die Karte ein schmaler Streifen */
    let auto = '';   /* 'start' = ganze Erde, 'fit' = auf die Reise eingepasst, '' = selbst verschoben */
    /* neue Fläche (Gerät gedreht, Vollbild): denselben Ausschnitt neu einpassen, sonst die Stelle in der Mitte behalten */
    function resized() {
        const w = wrap.clientWidth, h = wrap.clientHeight;
        if (!low || shown !== view || !w || !h || (w === W && h === H)) return;
        cancelAnimationFrame(anim);
        const at = view === 'equal' ? flatBase().invert([W / 2 - S.ox / S.z, H / 2 - S.oy / S.z]) : null;
        W = w; H = h; closePop();
        if (playing()) return;
        if (auto === 'start') return start();
        if (auto === 'fit') { S = fit(MAX); return; }
        if (at) { const p = flatBase()(at); S.ox = (W / 2 - p[0]) * S.z; S.oy = (H / 2 - p[1]) * S.z; }
    }
    function start() { auto = 'start'; S = fit(view === 'globe' ? 1 : W < H ? 2.2 : 1); }
    function glide(to) {
        cancelAnimationFrame(anim);
        if (still()) { S = to; return paint(); }
        const a = { ...S }, turn = d3.geoInterpolate(a.c, to.c), t0 = performance.now(), mix = (x, y, e) => x + (y - x) * e;
        const step = now => {
            const t = clamp((now - t0) / 450, 0, 1), e = 1 - Math.pow(1 - t, 3), z = a.z * Math.pow(to.z / a.z, e);
            /* Verschiebung passend zur Vergrößerung, sonst schwimmt das Ziel aus dem Bild */
            S = { c: turn(e), z, ox: mix(a.ox / a.z, to.ox / to.z, e) * z, oy: mix(a.oy / a.z, to.oy / to.z, e) * z };
            paint();
            if (t < 1) anim = requestAnimationFrame(step);
        };
        anim = requestAnimationFrame(step);
    }
    function moving() {
        if (!raf) raf = requestAnimationFrame(() => { raf = 0; paint(); });
    }
    function pan(dx, dy) {
        auto = ''; if (playing()) TOUR.hold();
        if (view === 'globe') { const f = 180 / Math.PI / globeR(); S.c = [S.c[0] - dx * f / Math.max(.3, Math.cos(S.c[1] * Math.PI / 180)), S.c[1] + dy * f]; }
        else { S.ox += dx; S.oy += dy; }
        bound(); moving();
    }
    /* x/y = Stelle, die beim Zoomen stehen bleibt */
    function zoom(f, x = W / 2, y = H / 2) {
        auto = ''; if (playing()) TOUR.hold();
        const z = clamp(S.z * f, 1, MAX), k = z / S.z, dx = x - W / 2, dy = y - H / 2, on = view === 'globe' && Math.hypot(dx, dy) < globeR() * .9;
        S.ox = (S.ox + W / 2 - x) * k - W / 2 + x; S.oy = (S.oy + H / 2 - y) * k - H / 2 + y; S.z = z;
        if (on && k !== 1) return pan(dx * (1 - k), dy * (1 - k));
        bound(); moving();
    }

    /* ---------- Info-Fenster ---------- */
    const toLine = (runs, x, y) => {
        let m = Infinity;
        runs.forEach(r => { for (let i = 1; i < r.length; i++) { const [ax, ay] = r[i - 1], bx = r[i][0] - ax, by = r[i][1] - ay, t = clamp(((x - ax) * bx + (y - ay) * by) / (bx * bx + by * by || 1), 0, 1); m = Math.min(m, Math.hypot(ax + bx * t - x, ay + by * t - y)); } });
        return m;
    };
    function hit(x, y) {
        const c = coarse(), p = DRAWN.pts.map(o => ({ o, d: Math.hypot(o.x - x, o.y - y) - o.r })).sort((a, b) => a.d - b.d)[0];
        if (p && p.d < (c ? 12 : 4)) return { popup: p.o.p.popup, at: [p.o.p.lng, p.o.p.lat], up: p.o.r };
        const l = DRAWN.lines.map(o => ({ o, d: o.l.popup ? toLine(o.runs, x, y) : Infinity })).sort((a, b) => a.d - b.d)[0];
        return l && l.d < (c ? 14 : 8) ? { popup: l.o.l.popup, xy: [x, y], up: 2 } : null;
    }
    function tap(x, y) {
        const h = hit(x, y);
        openAt = null; pop.hidden = true;
        if (!h || !h.popup) return;
        pop.querySelector('div').innerHTML = typeof h.popup === 'function' ? h.popup() : h.popup;
        openAt = h; pop.hidden = false; paint();
    }
    const closePop = () => { openAt = null; if (pop) pop.hidden = true; };
    function placePop() {
        if (!openAt) return;
        let xy = openAt.xy;
        if (openAt.at) xy = spot(openAt.at);
        if (!xy) return closePop();
        const w = pop.offsetWidth, h = pop.offsetHeight, above = xy[1] - h - openAt.up - 8 > 4;
        pop.style.left = clamp(xy[0] - w / 2, 8, Math.max(8, W - w - 8)) + 'px';
        pop.style.top = clamp(above ? xy[1] - h - openAt.up - 8 : xy[1] + openAt.up + 8, 8, Math.max(8, H - h - 8)) + 'px';
    }

    /* ---------- Bedienung ---------- */
    function build() {
        wrap = document.createElement('div'); wrap.className = 'gl'; wrap.hidden = true;
        wrap.innerHTML = `<canvas tabindex="0" role="img"></canvas><canvas class="gl-base" aria-hidden="true"></canvas>
            <div class="gl-zoom" role="group" aria-label="Ausschnitt">
                <button type="button" data-gl="in" title="Vergrößern" aria-label="Vergrößern">${ic('plus')}</button>
                <button type="button" data-gl="out" title="Verkleinern" aria-label="Verkleinern">${ic('minus')}</button>
                <button type="button" data-gl="trip" title="Ganze Reise zeigen" aria-label="Ganze Reise zeigen">${ic('route')}</button>
                <button type="button" class="gl-play" data-gl="tour" title="Reise abspielen" aria-label="Reise abspielen" hidden>${ic('play')}</button>
            </div>
            <div class="gl-pop" role="status" hidden><button type="button" aria-label="Schließen">${ic('x')}</button><div></div></div>
            <span class="gl-src">Umrisse: Natural Earth</span>`;
        O.box.appendChild(wrap);
        cv = wrap.querySelector('canvas'); top = cv.getContext('2d'); under = wrap.querySelector('.gl-base').getContext('2d'); pop = wrap.querySelector('.gl-pop');
        /* nichts davon an die Leaflet-Karte darunter weitergeben */
        ['mousedown', 'touchstart', 'pointerdown', 'dblclick', 'click', 'contextmenu', 'keydown'].forEach(t => wrap.addEventListener(t, e => e.stopPropagation()));
        wrap.addEventListener('wheel', e => { e.preventDefault(); e.stopPropagation(); closeLine(); const r = cv.getBoundingClientRect(); zoom(Math.exp(-clamp(e.deltaY * (e.deltaMode ? 30 : 1), -240, 240) * .0022), e.clientX - r.left, e.clientY - r.top); }, { passive: false });
        wrap.querySelector('.gl-zoom').addEventListener('click', e => {
            const b = e.target.closest('[data-gl]'); if (!b) return;
            closePop();
            if (b.dataset.gl === 'tour') return TOUR && TOUR.open();
            if (b.dataset.gl === 'trip') { glide(fit(MAX)); auto = 'fit'; } else glideZoom(b.dataset.gl === 'in' ? 1.8 : 1 / 1.8);
        });
        pop.querySelector('button').onclick = closePop;
        if (window.TBTour) TOUR = TBTour.attach({
            wrap, box: O.box, data: () => O.tour ? O.tour() : null, fmt: O.fmt, points: () => O.points(),
            size: () => ({ W, H }), view: () => view, max: MAX, flat: flatBase, coarse,
            get S() { return S; }, set S(v) { S = v; }, set lift(v) { lift = v; },
            draw: q => { sharp = q; cancelAnimationFrame(anim); paint(); }, along, spot, trace, stroke, dashOf, plain, casing: () => PAL.casing, parts,
            done: () => { glide(fit(MAX)); auto = 'fit'; }
        });
        playBtn();
        const P = new Map(); let gap = 0, way = 0;
        cv.addEventListener('pointerdown', e => { if (e.button) return; cancelAnimationFrame(anim); cv.setPointerCapture(e.pointerId); if (!P.size) way = 0; P.set(e.pointerId, [e.clientX, e.clientY]); gap = 0; });
        cv.addEventListener('pointermove', e => {
            const o = P.get(e.pointerId);
            if (!o) { if (e.pointerType === 'mouse') { const r = cv.getBoundingClientRect(); cv.classList.toggle('on', !!hit(e.clientX - r.left, e.clientY - r.top)); } return; }
            const dx = e.clientX - o[0], dy = e.clientY - o[1];
            way += Math.hypot(dx, dy);
            P.set(e.pointerId, [e.clientX, e.clientY]);
            if (way < 5) return;
            closeLine();
            if (P.size === 1) return pan(dx, dy);
            const [a, b] = [...P.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]), r = cv.getBoundingClientRect();
            if (gap) { pan(dx / 2, dy / 2); zoom(d / gap, (a[0] + b[0]) / 2 - r.left, (a[1] + b[1]) / 2 - r.top); }
            gap = d;
        });
        const up = e => { if (!P.delete(e.pointerId)) return; gap = 0; if (e.type === 'pointerup' && !P.size && way < 5) { const r = cv.getBoundingClientRect(); tap(e.clientX - r.left, e.clientY - r.top); } };
        cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
        cv.addEventListener('dblclick', e => { const r = cv.getBoundingClientRect(); zoom(2, e.clientX - r.left, e.clientY - r.top); });
        cv.addEventListener('keydown', e => {
            const s = 60, k = { ArrowLeft: [s, 0], ArrowRight: [-s, 0], ArrowUp: [0, s], ArrowDown: [0, -s] }[e.key];
            if (k) { e.preventDefault(); closeLine(); pan(...k); }
            else if (e.key === '+' || e.key === '=') zoom(1.5); else if (e.key === '-') zoom(1 / 1.5);
            else if (e.key === ' ' && playing()) { e.preventDefault(); TOUR.toggle(); }
            else if (e.key === 'Escape') { if (!pop.hidden) closePop(); else if (playing()) TOUR.close(); }
        });
        if (window.ResizeObserver) new ResizeObserver(() => { if (view !== 'map') { resized(); paint(); } }).observe(wrap);
        new MutationObserver(() => { PAL = null; paint(); }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    }
    /* Knopf nur, wenn es etwas abzuspielen gibt */
    const playBtn = () => { const b = wrap && wrap.querySelector('.gl-play'); if (b) b.hidden = !(TOUR && O.tour && O.tour()); };
    /* das Fenster einer Linie hängt an einer Bildschirmstelle und passt nach dem Drehen nicht mehr */
    const closeLine = () => { if (openAt && openAt.xy) closePop(); };
    function glideZoom(f) { auto = ''; const z = clamp(S.z * f, 1, MAX), k = z / S.z; glide({ c: S.c, z, ox: S.ox * k, oy: S.oy * k }); }

    /* ---------- Umschalten ---------- */
    function marks() {
        sw.querySelectorAll('button').forEach(b => { const on = b.dataset.view === view; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
        O.box.classList.toggle('gl-on', view !== 'map');
    }
    function show(v, keep) {
        if (!O || !VIEWS.some(x => x[0] === v)) return Promise.resolve();
        if (keep) { try { localStorage.setItem(KEY, v); } catch (e) {} }
        if (v === view) return Promise.resolve();
        if (v !== 'map' && O.onView) O.onView(v);
        if (v === 'map' && playing()) TOUR.close(true);
        view = v; closePop(); cancelAnimationFrame(anim);
        if (!wrap && v !== 'map') build();
        marks();
        if (wrap) wrap.hidden = v === 'map';
        if (v === 'map') return Promise.resolve();
        cv.setAttribute('aria-label', (v === 'globe' ? 'Globus' : 'Weltkarte (Equal Earth)') + ' mit den Orten und Linien der Reise. Pfeiltasten verschieben, Plus und Minus zoomen.');
        shown = ''; wrap.classList.toggle('wait', !low);
        return load().then(() => { wrap.classList.remove('wait'); paint(); loadFine(); }).catch(() => {
            if (window.TB && TB.hint) TB.hint('Ansicht konnte nicht geladen werden', 'wifiOff');
            show('map');
        });
    }
    function init(o) {
        if (O || !o || !o.box) return;
        O = o;
        sw = document.createElement('div'); sw.className = 'gl-sw'; sw.setAttribute('role', 'group'); sw.setAttribute('aria-label', 'Darstellung der Karte');
        sw.innerHTML = VIEWS.map(([v, t]) => `<button type="button" data-view="${v}">${t}</button>`).join('');
        ['mousedown', 'touchstart', 'pointerdown', 'dblclick', 'wheel'].forEach(t => sw.addEventListener(t, e => e.stopPropagation(), { passive: true }));
        sw.addEventListener('click', e => { e.stopPropagation(); const b = e.target.closest('[data-view]'); if (b) show(b.dataset.view, true); });
        O.box.appendChild(sw);
        marks();
        /* gemerkte Ansicht erst laden, wenn die Karte wirklich zu sehen ist */
        let last = 'map'; try { last = localStorage.getItem(KEY) || 'map'; } catch (e) {}
        if (last === 'map' || !window.IntersectionObserver) return;
        const io = new IntersectionObserver(l => { if (!l.some(x => x.isIntersecting)) return; io.disconnect(); if (view === 'map' && !(window.TBLines && TBLines.editing())) show(last); });
        io.observe(O.box);
    }
    /* Umrisse als GeoJSON für den A4-Export (d3 ist danach geladen) */
    const atlas = finest => { const job = load().then(() => outlines(finest ? FINEST : FINE)); return window.TB && TB.withTimeout ? TB.withTimeout(job, 20000) : job; };
    window.TBGlobe = { init, show, atlas, view: () => view, refresh: () => { playBtn(); if (playing()) TOUR.reload(); if (view !== 'map') { closePop(); paint(); } } };
})();
