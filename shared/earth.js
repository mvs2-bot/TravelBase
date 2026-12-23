/* TravelBase – schnelles Zeichnen der Länderumrisse für Globus und Equal Earth (window.TBEarth, genutzt von globe.js)

   d3-geo rechnet jeden Umriss bei jedem Bild komplett neu (~100.000 Punkte), das ruckelt am Handy. Hier werden die Punkte einmal
   umgerechnet (Globus: Einheitsvektoren, Equal Earth: Kartenkoordinaten) und je Bild nur noch gedreht bzw. verschoben. Gezeichnet
   wird, was im Bild liegt. Je weiter weg, desto gröber: STEPS vereinfachte Fassungen, Abweichung immer unter einem halben Bildpunkt.

   TBEarth.prepare({ land, borders, grid }) → Umrisse (GeoJSON) vorbereiten
   TBEarth.view({ globe, c, R, k, x, y, W, H, rough }) → Blick des aktuellen Bilds: c = Mitte [Länge, Breite], R = Radius, k = Maßstab, x/y = Mitte bzw. Nullpunkt,
   rough = gröber (während einer Kamerafahrt)
   TBEarth.land(cx, geo), .lines(cx, geo, 'borders' | 'grid') → Pfad in cx anlegen (füllen mit 'evenodd')
   TBEarth.vec(länge, breite), .flat(länge, breite), .spot(v, up) → Bildschirmstelle oder null (hinter der Erde) */
(function () {
    'use strict';
    const D = Math.PI / 180, M = Math.sqrt(3) / 2, A = [1.340264, -.081106, .000893, .003796];
    const vec = (lng, lat) => { const c = Math.cos(lat * D); return [c * Math.cos(lng * D), c * Math.sin(lng * D), Math.sin(lat * D)]; };
    /* Equal Earth (Šavrič, Patterson, Jenny 2018), Maßstab 1, y nach unten */
    function flat(lng, lat) {
        const t = Math.asin(M * Math.sin(lat * D)), q = t * t, s = q * q * q;
        return [lng * D * Math.cos(t) / (M * (A[0] + 3 * A[1] * q + s * (7 * A[2] + 9 * A[3] * q))), -t * (A[0] + A[1] * q + s * (A[2] + A[3] * q))];
    }

    /* ---------- Vorbereiten ---------- */
    const ringsOf = g => g.type === 'FeatureCollection' ? g.features.flatMap(f => ringsOf(f.geometry)) : g.type === 'Feature' ? ringsOf(g.geometry) : g.type === 'GeometryCollection' ? g.geometries.flatMap(ringsOf)
        : g.type === 'MultiPolygon' ? g.coordinates.flatMap(p => p.map((r, i) => [r, i ? -1 : 1])) : g.type === 'Polygon' ? g.coordinates.map((r, i) => [r, i ? -1 : 1])
            : (g.type === 'MultiLineString' ? g.coordinates : [g.coordinates]).map(r => [r, 0]);
    /* side: 1 = Außenrand, -1 = Loch, 0 = Linie; m/r = Mittelpunkt und Winkelradius (zum Aussortieren) */
    function solid([pts, side]) {
        const v = new Float32Array(pts.length * 3), m = [0, 0, 0];
        pts.forEach((q, i) => { const p = vec(q[0], q[1]); for (let j = 0; j < 3; j++) { v[i * 3 + j] = p[j]; m[j] += p[j]; } });
        const n = Math.hypot(...m) || 1; for (let j = 0; j < 3; j++) m[j] /= n;
        let d = 1; for (let i = 0; i < v.length; i += 3) d = Math.min(d, v[i] * m[0] + v[i + 1] * m[1] + v[i + 2] * m[2]);
        return { v, side, m, r: Math.acos(Math.max(-1, d)) };
    }
    /* Equal Earth schneidet d3 einmal an der Datumsgrenze auf */
    function sheets(g, closed) {
        const out = []; let cur = null;
        const ctx = { moveTo(x, y) { out.push(cur = [x / 1000, y / 1000]); }, lineTo(x, y) { cur.push(x / 1000, y / 1000); }, closePath() {}, arc() {} };
        d3.geoPath(d3.geoEqualEarth().scale(1000).translate([0, 0]).precision(.2), ctx)(g);
        return out.map(a => {
            const p = new Float32Array(a); let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
            for (let i = 0; i < p.length; i += 2) { x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]); y0 = Math.min(y0, p[i + 1]); y1 = Math.max(y1, p[i + 1]); }
            return { p, x0, y0, x1, y1, closed };
        });
    }
    /* Vereinfachen (Douglas-Peucker): für jeden Punkt einmal, ab welcher Abweichung er wegfallen darf; d = Zahlen je Punkt */
    function weights(p, d) {
        const n = p.length / d, w = new Float32Array(n), todo = [[0, n - 1, Infinity]];
        w[0] = w[n - 1] = Infinity;
        while (todo.length) {
            const [a, b, top] = todo.pop(); if (b - a < 2) continue;
            const ax = p[a * d], ay = p[a * d + 1], az = d > 2 ? p[a * d + 2] : 0, bx = p[b * d] - ax, by = p[b * d + 1] - ay, bz = d > 2 ? p[b * d + 2] - az : 0, l = bx * bx + by * by + bz * bz;
            let m = -1, at = a + 1;
            for (let i = a + 1; i < b; i++) {
                const x = p[i * d] - ax, y = p[i * d + 1] - ay, z = d > 2 ? p[i * d + 2] - az : 0, t = l ? Math.max(0, Math.min(1, (x * bx + y * by + z * bz) / l)) : 0;
                const u = x - t * bx, v = y - t * by, q = z - t * bz, e = u * u + v * v + q * q;
                if (e > m) { m = e; at = i; }
            }
            const e = w[at] = Math.min(top, Math.sqrt(m));
            todo.push([a, at, e], [at, b, e]);
        }
        return w;
    }
    const FINEST = 1 / 16000, STEPS = 7;   /* Fassung i: Abweichung bis FINEST * 2^i (Kugelradius bzw. Kartenmaßstab = 1) */
    function levels(list, key, d) {
        const all = list.map(g => weights(g[key], d));
        return Array.from({ length: STEPS + 1 }, (_, s) => !s ? list : list.map((g, j) => {
            const p = g[key], w = all[j], min = FINEST * 2 ** s, out = [];
            for (let i = 0; i < w.length; i++) if (w[i] >= min) for (let c = 0; c < d; c++) out.push(p[i * d + c]);
            return { ...g, [key]: new Float32Array(out) };
        }));
    }
    /* passende Fassung zum Maßstab (Bildpunkte je Einheit) */
    const level = (l, scale) => l[Math.max(0, Math.min(STEPS, Math.floor(Math.log2((V.rough ? 1 : .45) / scale / FINEST))))];
    function prepare(src) {
        const memo = {}, get = (k, f) => memo[k] || (memo[k] = f());
        return { solid: k => get('s' + k, () => levels(ringsOf(src[k]).map(solid), 'v', 3)), sheets: k => get('f' + k, () => levels(sheets(src[k], k === 'land'), 'p', 2)), edge: () => get('edge', () => sheets({ type: 'Sphere' }, true)) };
    }

    /* ---------- Blick ---------- */
    let V = null;
    function view(o) {
        V = o;
        if (!o.globe) return;
        const l = o.c[0] * D, p = o.c[1] * D, sl = Math.sin(l), cl = Math.cos(l), sp = Math.sin(p), cp = Math.cos(p);
        V.e = [-sl, cl, 0]; V.n = [-sp * cl, -sp * sl, cp]; V.o = [cp * cl, cp * sl, sp];
        /* sichtbarer Winkel um die Bildmitte; ist der Rand der Kugel im Bild, zählt die ganze Vorderseite */
        const far = Math.hypot(Math.max(o.x, o.W - o.x), Math.max(o.y, o.H - o.y)) + 20;
        V.clip = far < o.R ? Math.asin(far / o.R) : Math.PI / 2;
    }
    function spot(v, up = 1) {
        const { e, n, o, R } = V, x = (e[0] * v[0] + e[1] * v[1]) * R * up, y = -(n[0] * v[0] + n[1] * v[1] + n[2] * v[2]) * R * up;
        return o[0] * v[0] + o[1] * v[1] + o[2] * v[2] > .01 || x * x + y * y > R * R ? [V.x + x, V.y + y] : null;
    }

    /* ---------- Pfad ausdünnen ---------- */
    /* Punkte außerhalb des Bilds auf derselben Seite werden übersprungen (nur der letzte zählt), ebenso Punkte näher als ein halber Bildpunkt */
    const MARGIN = 12, tiny = () => V.rough ? 1.2 : .7;   /* Inselchen unter dieser Größe weglassen */
    let cx = null, n = 0, lx = 0, ly = 0, acc = 0, held = false, hx = 0, hy = 0, sx = 0, sy = 0, open = false;
    const side = (x, y) => (x < -MARGIN ? 1 : x > V.W + MARGIN ? 2 : 0) | (y < -MARGIN ? 4 : y > V.H + MARGIN ? 8 : 0);
    /* der Pfad beginnt erst mit der ersten sichtbaren Kante: Umrisse ganz neben dem Bild kosten nichts */
    const edge = (x, y) => { if (!open) { cx.moveTo(sx, sy); open = true; } cx.lineTo(x, y); lx = x; ly = y; };
    const shut = () => { if (open) { if (held) cx.lineTo(hx, hy); cx.closePath(); } };
    function to(x, y) {
        const s = side(x, y);
        if (!n++) { sx = lx = x; sy = ly = y; acc = s; return; }
        if (s & acc) { acc &= s; held = true; hx = x; hy = y; return; }
        if (held) { edge(hx, hy); held = false; acc = side(hx, hy); if (s & acc) { acc &= s; held = true; hx = x; hy = y; return; } }
        const dx = x - lx, dy = y - ly;
        if (!s && !acc && dx * dx + dy * dy < .8) return;
        edge(x, y); acc = s;
    }
    const begin = () => { n = 0; held = open = false; };

    /* ---------- Globus ---------- */
    const seen = g => { const o = V.o, m = g.m, d = Math.acos(Math.max(-1, Math.min(1, o[0] * m[0] + o[1] * m[1] + o[2] * m[2]))); return g.r > 1.45 || (d - g.r < V.clip && g.r * V.R > tiny()); };
    /* Fläche: Punkte hinter der Erde rutschen auf den Rand der Kugel und laufen dort entlang */
    function ball(g) {
        const { e, n: u, o, R, x: X, y: Y } = V, v = g.v;
        let turn = 0, px = 0, py = 0, back = false, bx = 0, by = 0;
        begin();
        for (let i = 0; i < v.length; i += 3) {
            const a = v[i], b = v[i + 1], c = v[i + 2], x = e[0] * a + e[1] * b, y = -(u[0] * a + u[1] * b + u[2] * c);
            /* wie oft läuft der Umriss um die Blickachse? (Schnitte mit der Halbachse nach rechts) */
            if (i && (py < 0) !== (y < 0) && px + (x - px) * -py / (y - py) > 0) turn += y > py ? 1 : -1;
            px = x; py = y;
            if (o[0] * a + o[1] * b + o[2] * c >= 0) { to(X + x * R, Y + y * R); back = false; continue; }
            const k = 1 / (Math.hypot(x, y) || 1e-9), nx = x * k, ny = y * k;
            if (back && bx * nx + by * ny < .97) {
                const a0 = Math.atan2(by, bx); let d = Math.atan2(ny, nx) - a0; if (d > Math.PI) d -= 2 * Math.PI; else if (d < -Math.PI) d += 2 * Math.PI;
                for (let j = 1, m = Math.ceil(Math.abs(d) / .2); j < m; j++) to(X + Math.cos(a0 + d * j / m) * R, Y + Math.sin(a0 + d * j / m) * R);
            }
            to(X + nx * R, Y + ny * R); back = true; bx = nx; by = ny;
        }
        shut();
        /* der Gegenpol liegt in der Fläche: gemalt wird die andere Seite des Umrisses */
        if (turn * g.side < 0) { cx.moveTo(X + R, Y); cx.arc(X, Y, R, 0, 2 * Math.PI); cx.closePath(); }
    }
    function wire(g) {
        const { e, n: u, o, R, x: X, y: Y } = V, v = g.v;
        let x = 0, y = 0, on = false;
        const end = () => { if (on && open) cx.lineTo(x, y); on = false; };
        for (let i = 0; i < v.length; i += 3) {
            const a = v[i], b = v[i + 1], c = v[i + 2];
            if (o[0] * a + o[1] * b + o[2] * c < 0) { end(); continue; }
            x = X + (e[0] * a + e[1] * b) * R; y = Y - (u[0] * a + u[1] * b + u[2] * c) * R;
            if (!on) { begin(); on = true; }
            to(x, y);
        }
        end();
    }
    /* ---------- Equal Earth ---------- */
    function sheet(g) {
        const { k, x: X, y: Y, W, H } = V, p = g.p;
        if (g.x1 * k + X < -MARGIN || g.x0 * k + X > W + MARGIN || g.y1 * k + Y < -MARGIN || g.y0 * k + Y > H + MARGIN || Math.max(g.x1 - g.x0, g.y1 - g.y0) * k < tiny() * 2) return;
        begin();
        for (let i = 0; i < p.length; i += 2) to(p[i] * k + X, p[i + 1] * k + Y);
        if (g.closed) shut(); else if (open) cx.lineTo(p[p.length - 2] * k + X, p[p.length - 1] * k + Y);
    }
    const draw = (c, geo, key) => { cx = c; cx.beginPath(); if (!V.globe) level(geo.sheets(key), V.k).forEach(sheet); else level(geo.solid(key), V.R).forEach(g => { if (seen(g)) (g.side ? ball : wire)(g); }); };
    window.TBEarth = { prepare, view, vec, flat, spot, land: (c, geo) => draw(c, geo, 'land'), lines: draw, edge: (c, geo) => { cx = c; cx.beginPath(); geo.edge().forEach(sheet); } };
})();
