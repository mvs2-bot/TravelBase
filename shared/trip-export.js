/* TravelBase – Reise als eine A4-Seite (window.TBTripExport)
   Wird von shared/trip.js erst beim Antippen von „Als A4-Seite“ ([data-export]) bzw. über den Link #export nachgeladen.
   TBTripExport.open({ title, slug, lines, hint })
     lines()  = gezeichnete Linien der Karte (GLOBE.lines aus trip.js), nur für alte Reisen ohne Etappen-Nächte
   Alles Weitere kommt aus TBPlanner/TBLines: exportiert wird nur, was die eigene Rolle ohnehin geladen hat (Gäste ohne Buchungscodes usw.).

   Aufbau: collect() Daten je Auswahl → layout() verteilt sie auf genau eine Seite (Schrift so groß wie möglich, Karte füllt den Rest,
   zwei Spalten) → SVG in Punkt (595 × 842 = A4 hoch, Schriftgröße = pt auf Papier) → Drucken (Vektor) bzw. PNG/JPEG → PDF.
   Hohe schmale Reisen: Karte in der linken Spalte, sonst über die ganze Breite.
   Schwarz-Weiß ist eine eigene Gestaltung (Kürzel statt Farben, kaum Flächen), kein Graufilter.
   Karte: Umrisse aus Natural Earth über TBGlobe.atlas(), kein Kartendienst; das Dokument entsteht nur im Browser. */
(function () {
    'use strict';
    const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const ic = n => window.tbIcon ? tbIcon(n) : '';
    const plain = s => { const d = document.createElement('div'); d.innerHTML = window.TB && TB.safeHtml ? TB.safeHtml(String(s ?? '')) : esc(s); return d.textContent.replace(/\s+/g, ' ').trim(); };
    const ISO = /^\d{4}-\d\d-\d\d$/;
    const dn = iso => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 864e5;
    const isoOf = d => new Date(d * 864e5).toISOString().slice(0, 10);
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
    const FONT = "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
    /* A4 hoch in Punkt; Rand 30 pt ≈ 10,6 mm (druckt jeder Drucker) */
    const W = 595.28, H = 841.89, M = 30, CW = W - 2 * M, GAP = 18;
    const PAL = {
        color: { ink: '#1c1c1e', mute: '#5b5b60', line: '#dcdce1', accent: '#1f6fb2', warn: '#b25f00', sea: '#e6f0f7', land: '#fbf9f3', edge: '#cfc8b8', coast: '#9fb3c2', band: '#dfecf7', band2: '#eef5fb', we: '#fbf3e4', route: '#2f3a4a' },
        bw: { ink: '#000000', mute: '#333333', line: '#b5b5b5', accent: '#000000', warn: '#000000', sea: '#ffffff', land: '#f1f1f1', edge: '#a8a8a8', coast: '#777777', band: '#e2e2e2', band2: '#ffffff', we: '#f1f1f1', route: '#000000' }
    };
    /* Bereiche in der Reihenfolge der Auswahl */
    const PARTS = [['map', 'Karte'], ['cal', 'Anwesenheit'], ['stops', 'Etappen'], ['stays', 'Unterkünfte'], ['trs', 'Flüge & Transporte'], ['prog', 'Programm'], ['code', 'Buchungscodes'], ['notes', 'Platz für Notizen']];
    const PREF_KEY = 'tb_trip_export';
    const pref = () => { try { return JSON.parse(localStorage.getItem(PREF_KEY) || '{}') || {}; } catch (e) { return {}; } };
    const setPref = o => { try { localStorage.setItem(PREF_KEY, JSON.stringify(o)); } catch (e) { /* egal */ } };

    /* ---------- Text und Symbole ---------- */
    const cx = document.createElement('canvas').getContext('2d');
    const width = (t, s, b) => { cx.font = `${b || 400} 100px ${FONT}`; return cx.measureText(t).width * s / 100; };
    const cut = (t, s, b, max) => {
        if (width(t, s, b) <= max) return t;
        let a = 0, z = t.length;
        while (a < z) { const m = Math.ceil((a + z) / 2); if (width(t.slice(0, m).trimEnd() + '…', s, b) <= max) a = m; else z = m - 1; }
        return a ? t.slice(0, a).trimEnd() + '…' : '';
    };
    const n1 = v => Math.round(v * 100) / 100;
    const txt = (x, y, s, c, t, b, a = '') => t ? `<text x="${n1(x)}" y="${n1(y)}" font-size="${n1(s)}" fill="${c}"${b ? ` font-weight="${b}"` : ''} ${a}>${esc(t)}</text>` : '';
    const line = (x1, y1, x2, y2, c, w = .5, a = '') => `<line x1="${n1(x1)}" y1="${n1(y1)}" x2="${n1(x2)}" y2="${n1(y2)}" stroke="${c}" stroke-width="${w}" ${a}/>`;
    const icon = (n, x, y, s, c) => `<use href="#te-${n}" x="${n1(x)}" y="${n1(y)}" width="${n1(s)}" height="${n1(s)}" fill="none" stroke="${c}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`;
    const defs = used => [...used].map(n => { const s = document.getElementById('i-' + n); return s ? `<symbol id="te-${n}" viewBox="0 0 24 24">${s.innerHTML}</symbol>` : ''; }).join('');
    /* CSS-Variablen (Personenfarbe, gespeicherte Linien) in echte Farben auflösen */
    function realColor(c) {
        if (!/var\(/.test(String(c))) return c || '#1f6fb2';
        const el = document.createElement('i');
        el.style.color = c; document.body.appendChild(el);
        const v = getComputedStyle(el).color; el.remove();
        return v || '#1f6fb2';
    }
    /* Punkt: in Farbe Tortenstücke in den Farben der Reisenden (wie auf der Karte), in Schwarz-Weiß heller Kreis mit Rand */
    function disc(x, y, r, cols, label, C, bw, fs) {
        let s = '';
        if (bw) s = `<circle cx="${n1(x)}" cy="${n1(y)}" r="${n1(r - .45)}" fill="#fff" stroke="#000" stroke-width=".9"/>`;
        else if (cols.length < 2) s = `<circle cx="${n1(x)}" cy="${n1(y)}" r="${n1(r)}" fill="${esc(cols[0] || C.accent)}"/>`;
        else cols.forEach((c, i) => {
            const a = i / cols.length * 2 * Math.PI - Math.PI / 2, b = (i + 1) / cols.length * 2 * Math.PI - Math.PI / 2;
            s += `<path d="M${n1(x)} ${n1(y)}L${n1(x + r * Math.cos(a))} ${n1(y + r * Math.sin(a))}A${n1(r)} ${n1(r)} 0 ${b - a > Math.PI ? 1 : 0} 1 ${n1(x + r * Math.cos(b))} ${n1(y + r * Math.sin(b))}Z" fill="${esc(c)}"/>`;
        });
        const t = String(label ?? ''), z = fs || r * (t.length > 1 ? 1.05 : 1.25);
        return s + txt(x, y + z * .36, z, bw ? '#000' : '#fff', t, 700, 'text-anchor="middle"');
    }

    /* ---------- Daten ---------- */
    const PL = () => window.TBPlanner, K = () => PL()._k, raw = () => K().H.raw;
    const baseKey = (k, P) => P[k] && P[k].same && P[P[k].same] ? P[k].same : k;
    const valid = p => !!p && p.lat != null && p.lat !== '' && p.lng != null && p.lng !== '' && isFinite(+p.lat) && isFinite(+p.lng);
    /* Datumstext alter Reisen („Sa, 18.07. 2026“) in die übliche Form „18.07. (Sa)“ bringen */
    const dayText = (t, year) => plain(t).replace(/\b(Mo|Di|Mi|Do|Fr|Sa|So),\s*(?=\d)/g, '').replace(/(\d{1,2})\.(\d{1,2})\.(?:\s*(\d{4}))?(?!\s*\()/g, (m, d, mo, y) => {
        const iso = `${y || year}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`;
        return ISO.test(iso) && !isNaN(dn(iso)) ? PL()._k.fmt(iso) : m;
    });
    /* reine Durchgangsorte: stehen schon bei den Transporten */
    const HUB = /flughafen|airport|bahnhof|busbahnhof|\([A-Z]{3}\)/i;
    const MODE = { flight: ['Flug', 'plane'], train: ['Zug', 'train'], ferry: ['Fähre', 'ship'], bus: ['Bus', 'bus'], car: ['Auto', 'car'], walk: ['Zu Fuß', 'walk'] };
    function people() {
        const seen = {}, pres = new Map(PL().presence().map(p => [p.key, p]));
        return K().persons().map(x => {
            const key = K().pkey(x), name = plain(x.name || key), pr = pres.get(key);
            return { key, name, c: realColor(K().color(x.color, 'var(--p1)')), pr, start: pr && pr.start, end: pr && pr.end };
        }).map((p, i, all) => {
            /* Kürzel: ein Buchstabe, bei gleichen Anfangsbuchstaben zwei */
            const one = p.name.slice(0, 1).toUpperCase(), twin = all.filter(o => o.name.slice(0, 1).toUpperCase() === one).length > 1;
            let t = twin ? p.name.slice(0, 2) : one;
            while (seen[t] && t.length < p.name.length) t = p.name.slice(0, t.length + 1);
            seen[t] = 1;
            return { ...p, ini: t };
        });
    }
    const endName = e => plain(String(e && (e.city || e.name || e.code) || '')).replace(/\s*\([A-Z]{3,4}\)/g, '').replace(/^(internationaler\s+)?flughafen\s+/i, '');
    const timeOf = t => { const m = /^(\d{1,2}):(\d{2})/.exec(t || ''); return m ? m[1].padStart(2, '0') + ':' + m[2] : ''; };
    function collect(all, sel) {
        const R = raw(), P = R.places || {}, L = PL().legs(), lab = PL().labels(), F = K().fmt, h = K().H, meta = h.meta() || {};
        const ps = all.filter(p => sel.has(p.key));
        /* Beteiligte einer Etappe/eines Transports unter den ausgewählten Personen; null = betrifft keine von ihnen, leer = alle */
        const among = keys => { if (!all.length || !keys.length) return []; const l = ps.filter(p => keys.includes(p.key)); return l.length ? (l.length === ps.length ? [] : l) : null; };
        const keysOf = who => (Array.isArray(who) ? who : who ? [who] : []).map(w => { const p = all.find(x => x.key === w || x.name === plain(w)); return p ? p.key : ''; }).filter(Boolean);
        const colsOf = keys => (all.length ? ps.filter(p => !keys.length || keys.includes(p.key)).map(p => p.c) : []);

        /* Etappen */
        const src = L.on ? L.list.map(g => ({ ...g })) : PL().stopList(P).filter(x => x.p).map(x => ({ k: x.k, p: x.p, n: 0, text: dayText(x.p.date, (meta.start || '').slice(0, 4)) }));
        const stops = [];
        src.forEach(g => {
            const b = baseKey(g.k, P), o = P[b] || g.p, name = plain(o.name || g.p.name || g.k), no = lab.get(g.k), who = h.placeWho(g.k) || [];
            if (L.on && !g.n && (g.p.same || g.p.noRoute || HUB.test(name))) return;
            if (L.on && g.n && g.p.noStay && no === '' && HUB.test(name)) return;
            const w = among(who); if (!w) return;
            const cols = colsOf(who);
            stops.push({ k: g.k, b, o, name, no: no ?? '', who: w, n: g.n, from: g.from || '', to: g.to || '', cols: cols.length ? cols : [/^#|^rgb/.test(o.color || '') && !all.length ? o.color : realColor(h.placeColor(g.k)).replace(/^conic.*$/, '#1f6fb2')],
                when: g.from ? (g.n ? `${F(g.from)} – ${F(g.to)}` : F(g.from)) : g.text || (g.n ? '' : dayText(o.date, (meta.start || '').slice(0, 4))) });
        });
        /* Zeitraum: ausgewählte Personen, sonst die Reise */
        const pr = ps.filter(p => p.start), isos = L.on && L.start ? [L.start, isoOf(dn(L.start) + L.total)] : [meta.start, meta.end].filter(x => ISO.test(x || ''));
        const first = pr.length ? pr.map(p => p.start).sort()[0] : isos[0] || '', last = pr.length ? pr.map(p => p.end).sort().pop() : isos[1] || isos[0] || '';

        /* Unterkünfte und Programm aus den Tagen (gleiche Quelle wie die Karte „Heute“) */
        const stays = new Map(), prog = [], seen = new Set();
        const d0 = isos[0] && dn(isos[0] < first || !first ? isos[0] : first), d1 = isos[0] && dn(last > (isos[1] || '') ? last : isos[1] || isos[0]);
        if (isos[0]) for (let d = d0; d <= d1 && d - d0 < 400; d++) {
            const iso = isoOf(d), f = PL().dayFacts(iso), at = f.night.concat(f.stops), stopName = at.length ? plain(at[at.length - 1].name) : '';
            f.stays.forEach(s => stays.set(s.g + ':' + s.i, s));
            f.ots.forEach(o => {
                if (seen.has('o' + o.i)) return; seen.add('o' + o.i);
                const r = (R.others || [])[o.i] || {}, w = r.place && P[r.place] ? among(h.placeWho(r.place) || []) : [];
                if (w) prog.push({ icon: o.icon, title: plain(o.title), right: o.dated ? F(iso) + (o.time ? ' ' + o.time : '') : '', sub: r.place && P[r.place] ? plain(P[r.place].name) : '', who: w, open: o.open, code: plain(o.code) });
            });
            f.ideas.forEach(i => {
                const pk = Object.keys(P).find(k => P[k] && P[k].name === i.location_name), w = pk ? among(h.placeWho(pk) || []) : [];
                if (w) prog.push({ icon: 'bulb', title: plain(i.title), right: F(iso), sub: plain(i.location_name || stopName), who: w });
            });
        }
        const stayList = [...stays.values()].map(s => ({ ...s, name: plain(s.name).replace(/^[^\p{L}\p{N}]+/u, ''), code: plain(s.code) })).filter(s => { const g = P[s.place]; return !g || among(h.placeWho(s.place) || []); });

        /* Transporte: „nur zur Info“ zählt nicht */
        const trs = (R.flights || []).filter(f => f && !f.info).map(f => {
            const w = among(keysOf(f.who)); if (!w) return null;
            const m = MODE[f.mode] || MODE.flight, nos = [].concat(f.flightNos || []).map(plain).join(', '), base = { icon: m[1], who: w, open: !!f.planned, code: plain(f.booking) };
            if (!f.from || !f.to) return { ...base, sort: '9', title: plain(f.route || f.label || m[0]), right: plain(f.date).replace(/\s*•.*$/, ''), sub: plain(f.label && f.route ? f.label : '') };
            const a = f.from, b = f.to, t0 = timeOf(a.time), t1 = timeOf(b.time), plus = ISO.test(a.date || '') && ISO.test(b.date || '') ? dn(b.date) - dn(a.date) : 0;
            const via = [].concat(f.stops || []).map(s => plain(s && (s.city || s.code))).filter(Boolean).join(', ');
            const times = t0 && t1 ? `${t0} – ${t1}${plus > 0 ? ' +' + plus : ''}` : t0 ? 'ab ' + t0 : t1 ? 'an ' + t1 : '';
            return { ...base, sort: (ISO.test(a.date || '') ? a.date : '9') + (t0 || '99'), title: [endName(a), endName(b)].filter(Boolean).join(' → ') || plain(f.label || m[0]),
                right: [ISO.test(a.date || '') ? F(a.date) : plain(a.date), times].filter(Boolean).join('  '), sub: [nos, plain(f.airline), via && 'über ' + via].filter(Boolean).join(' · ') || plain(f.label) };
        }).filter(Boolean).sort((a, b) => a.sort.localeCompare(b.sort));

        const regions = [...new Set(stops.map(s => plain(s.o.region)).filter(Boolean))];
        return { ps, all, stops, stays: stayList, trs, prog, first, last, regions, legsOn: L.on, km: ps.length === all.length ? PL().totalKm(P) : 0, period: plain(meta.period) };
    }
    /* Linien der ausgewählten Personen: [{ pts, strokes: [{ stroke, weight, dash, cap, alpha }], mode }] */
    function routes(D, o, bw) {
        const C = PAL[bw ? 'bw' : 'color'], P = raw().places || {};
        if (D.legsOn && window.TBLines) {
            const keys = D.ps.map(p => p.key), M = TBLines.model(P);
            return M.lines.filter(l => !l.off && (!keys.length || !l.who.length || l.who.some(w => w === '*' || keys.includes(w))))
                .map(l => ({ pts: TBLines.path(l), mode: l.mode, strokes: TBLines.strokes(l.mode).map((s, i) => ({ ...s, stroke: i ? '#ffffff' : C.route })) }));
        }
        return (o.lines ? o.lines() : []).map(l => ({ pts: l.pts, strokes: l.strokes ? l.strokes.map((s, i) => ({ ...s, stroke: i ? '#ffffff' : C.route })) : [{ stroke: bw ? C.route : realColor(l.stroke), weight: l.weight, dash: l.dash, cap: 'round', alpha: bw ? 1 : l.alpha ?? 1 }] }));
    }

    /* ---------- Karte ---------- */
    /* Punkte der Karte: je Ort einer (erneute Besuche zählen zum ersten), Farben aller Besuche */
    function spots(D) {
        const by = new Map();
        D.stops.forEach(s => {
            if (!valid(s.o)) return;
            const g = by.get(s.b);
            if (!g) return by.set(s.b, { lat: +s.o.lat, lng: +s.o.lng, no: s.no, name: s.name, region: plain(s.o.region), cols: s.cols.slice() });
            s.cols.forEach(c => { if (!g.cols.includes(c)) g.cols.push(c); });
            if (g.no === '') g.no = s.no;
        });
        return [...by.values()];
    }
    const mercY = lat => Math.log(Math.tan(Math.PI / 4 + clamp(lat, -84, 84) * Math.PI / 360)) * 180 / Math.PI;
    function extent(pts) {
        const x = pts.map(p => p.lng), y = pts.map(p => mercY(p.lat));
        return { w: Math.max(...x) - Math.min(...x), h: Math.max(...y) - Math.min(...y), x: (Math.max(...x) + Math.min(...x)) / 2, y: (Math.max(...y) + Math.min(...y)) / 2 };
    }
    /* Seitenverhältnis der Reise (Breite : Höhe), sehr Schmales begrenzt */
    const ratio = pts => { const e = extent(pts), m = Math.max(e.w, e.h, .1) * .25; return Math.max(e.w, m) / Math.max(e.h, m); };
    /* Liegen Reisegebiete weit auseinander (z. B. Thailand und Sri Lanka), bekommt jedes sein eigenes Kartenfeld (höchstens drei),
       sonst schrumpfen die Etappen zu einem Haufen. Getrennt wird am größten Abstand zwischen zwei Gruppen von Orten. */
    function areas(pts, max = 3) {
        if (max < 2 || pts.length < 4) return [pts];
        const far = (a, b) => Math.hypot(a.lng - b.lng, mercY(a.lat) - mercY(b.lat)), rest = pts.slice(1), tree = [];
        const near = rest.map(p => [far(p, pts[0]), pts[0]]);
        while (rest.length) { const i = near.reduce((m, q, j) => q[0] < near[m][0] ? j : m, 0), p = rest.splice(i, 1)[0], q = near.splice(i, 1)[0]; tree.push([q[0], q[1], p]); rest.forEach((o, j) => { const d = far(o, p); if (d < near[j][0]) near[j] = [d, p]; }); }
        const cut = tree.reduce((m, q) => q[0] > m[0] ? q : m), side = new Set([cut[2]]);
        for (let grown = true; grown;) { grown = false; tree.forEach(q => { if (q !== cut && side.has(q[1]) !== side.has(q[2])) { side.add(q[1]); side.add(q[2]); grown = true; } }); }
        const a = pts.filter(p => !side.has(p)), b = pts.filter(p => side.has(p)), size = l => { const e = extent(l); return Math.max(e.w, e.h); };
        if (a.length < 2 || b.length < 2 || cut[0] < Math.max(size(a), size(b)) * .8) return [pts];
        const n = size(a) >= size(b) ? areas(a, max - 1) : [a], m = areas(b, max - n.length);
        return [...n, ...m].sort((x, y) => pts.indexOf(x[0]) - pts.indexOf(y[0]));
    }
    const aspect = pts => { const l = areas(pts); return l.length < 2 ? ratio(pts) : l.reduce((n, a) => n + clamp(ratio(a), .6, 1.6), 0); };
    /* Karte bzw. Kartenfelder nebeneinander, mit dem Land als Überschrift */
    function maps(pts, lines, x, y, w, h, C, bw, id) {
        const l = areas(pts), share = l.map(a => clamp(ratio(a), .6, 1.6)), sum = share.reduce((n, v) => n + v, 0), gap = 8;
        let px = x;
        return l.map((a, i) => {
            const pw = (w - gap * (l.length - 1)) * share[i] / sum, names = [...new Set(a.map(p => p.region).filter(Boolean))].join(' · ');
            const s = mapSvg(a, lines, px, y, pw, h, C, bw, id + i, l.length > 1 ? names : ''); px += pw + gap; return s;
        }).join('');
    }
    let ATLAS = {};
    const small = pts => { const e = extent(pts); return Math.max(e.w, e.h) < 14; }, fineFor = pts => areas(pts).some(small);
    /* winzige Inseln, die in den gerundeten Umrissen verkehrt herum laufen, gälten sonst als „ganze Welt außer der Insel“ */
    const tidy = a => {
        const ok = c => d3.geoArea({ type: 'Polygon', coordinates: c }) < 2 * Math.PI, polys = (a.land.features || [a.land]).flatMap(f => { const g = f.geometry || f; return g.type === 'Polygon' ? [g.coordinates] : g.coordinates; });
        return { land: { type: 'MultiPolygon', coordinates: polys.filter(ok) }, borders: a.borders };
    };
    const CACHE = new Map();
    function mapSvg(pts, lines, x, y, w, h, C, bw, id, name) {
        const e = extent(pts), pad = 30, k = Math.min((w - 2 * pad) / Math.max(e.w, .12), (h - 2 * pad) / Math.max(e.h, .12));
        const X = lng => x + w / 2 + (lng - e.x) * k, Y = lat => y + h / 2 - (mercY(lat) - e.y) * k;
        let s = `<clipPath id="${id}"><rect x="${n1(x)}" y="${n1(y)}" width="${n1(w)}" height="${n1(h)}" rx="7"/></clipPath><g clip-path="url(#${id})"><rect x="${n1(x)}" y="${n1(y)}" width="${n1(w)}" height="${n1(h)}" fill="${C.sea}"/>`;
        const geo = ATLAS[small(pts) ? 'fine' : 'mid'] || ATLAS.mid || ATLAS.fine;
        if (geo && window.d3 && d3.geoMercator) {
            const key = [geo === ATLAS.fine, x, y, w, h, k, e.x, e.y].map(v => typeof v === 'number' ? v.toFixed(3) : v).join();
            if (!CACHE.has(key)) {
                if (CACHE.size > 12) CACHE.clear();
                const pr = d3.geoMercator().scale(k * 180 / Math.PI).rotate([-e.x, 0]).translate([x + w / 2, y + h / 2 + e.y * k]).clipExtent([[x - 4, y - 4], [x + w + 4, y + h + 4]]);
                const path = d3.geoPath(pr).digits(1);
                CACHE.set(key, [path(geo.land) || '', path(geo.borders) || '']);
            }
            const [land, borders] = CACHE.get(key);
            s += `<path d="${land}" fill="${C.land}" stroke="${C.coast}" stroke-width=".6" stroke-linejoin="round"/><path d="${borders}" fill="none" stroke="${C.edge}" stroke-width=".7" stroke-dasharray="${bw ? '3 2' : 'none'}"/>`;
        }
        /* Linien: halb so kräftig wie am Bildschirm, heller Rand darunter */
        const d = l => { let o = '', px = null; l.pts.forEach(q => { let g = q[1]; if (px != null) { while (g - px > 180) g -= 360; while (g - px < -180) g += 360; } else { while (g - e.x > 180) g -= 360; while (g - e.x < -180) g += 360; } px = g; o += `${o ? 'L' : 'M'}${n1(X(g))} ${n1(Y(q[0]))}`; }); return o; };
        const z = .5, ds = lines.map(d);
        lines.forEach((l, i) => { s += `<path d="${ds[i]}" fill="none" stroke="#fff" stroke-width="${n1(l.strokes[0].weight * z + 1.8)}" stroke-opacity=".8" stroke-linecap="round" stroke-linejoin="round"/>`; });
        lines.forEach((l, i) => l.strokes.forEach(t => { s += `<path d="${ds[i]}" fill="none" stroke="${esc(t.stroke)}" stroke-width="${n1(t.weight * z)}" stroke-opacity="${t.alpha ?? 1}" stroke-linecap="${t.cap || 'round'}" stroke-linejoin="round"${t.dash && t.dash !== 'none' ? ` stroke-dasharray="${String(t.dash).split(/[\s,]+/).map(v => n1(v * z)).join(' ')}"` : ''}/>`; }));
        /* Punkte: überlappende auseinanderschieben, feine Linie zum wahren Ort */
        const R = 6.4, ds2 = pts.map(p => ({ p, r: p.no === '' ? 2.9 : R, x: X(p.lng), y: Y(p.lat), x0: X(p.lng), y0: Y(p.lat) }));
        for (let n = 0; n < 60; n++) {
            let hit = false;
            ds2.forEach((a, i) => ds2.slice(i + 1).forEach((b, j) => {
                const want = a.r + b.r + .8; let dx = b.x - a.x, dy = b.y - a.y, q = Math.hypot(dx, dy);
                if (q >= want) return;
                if (q < .01) { const t = (i * 7 + j) * 1.3; dx = Math.cos(t); dy = Math.sin(t); q = 1; }
                const m = (want - Math.min(q, want)) / 2 + .05; hit = true;
                a.x -= dx / q * m; a.y -= dy / q * m; b.x += dx / q * m; b.y += dy / q * m;
            }));
            if (!hit) break;
        }
        ds2.forEach(a => { a.x = clamp(a.x, x + a.r + 2, x + w - a.r - 2); a.y = clamp(a.y, y + a.r + 2, y + h - a.r - 2); });
        ds2.forEach(a => { if (Math.hypot(a.x - a.x0, a.y - a.y0) > 3) s += line(a.x0, a.y0, a.x, a.y, C.route, .6) + `<circle cx="${n1(a.x0)}" cy="${n1(a.y0)}" r="1.1" fill="${C.route}"/>`; });
        ds2.forEach(a => { s += a.p.no === '' ? `<circle cx="${n1(a.x)}" cy="${n1(a.y)}" r="${a.r}" fill="${bw ? '#000' : esc(a.p.cols[0] || C.accent)}" stroke="#fff" stroke-width="1"/>` : `<circle cx="${n1(a.x)}" cy="${n1(a.y)}" r="${a.r + .9}" fill="#fff"/>` + disc(a.x, a.y, a.r, a.p.cols, a.p.no, C, bw); });
        if (name) { const t = cut(name, 8, 700, w - 20), tw = width(t, 8, 700); s += `<rect x="${n1(x + 6)}" y="${n1(y + 6)}" width="${n1(tw + 10)}" height="14" rx="4" fill="#fff" fill-opacity=".9"/>` + txt(x + 11, y + 16, 8, C.accent, t, 700); }
        /* Namen: erster freier Platz neben dem Punkt, sonst nur die Nummer (steht in der Liste) */
        const fs = 7.4, boxes = ds2.map(a => [a.x - a.r, a.y - a.r, a.x + a.r, a.y + a.r]);
        if (name) boxes.push([x, y, x + 20 + width(name, 8, 700), y + 21]);
        ds2.forEach(a => {
            const name = a.p.name.replace(/\s*\(.*\)$/, ''), tw = width(name, fs, 600), r = a.r + 2.5, up = fs * .36;
            const at = [[r, up, 'start'], [-r, up, 'end'], [0, -r - 1, 'middle'], [0, r + fs * .75, 'middle'], [r * .75, -r * .75, 'start'], [r * .75, r * .75 + fs * .6, 'start'], [-r * .75, -r * .75, 'end'], [-r * .75, r * .75 + fs * .6, 'end']]
                .map(([dx, dy, an]) => { const tx = a.x + dx, ty = a.y + dy, l = an === 'start' ? tx : an === 'end' ? tx - tw : tx - tw / 2; return { tx, ty, an, b: [l - 1, ty - fs * .8, l + tw + 1, ty + fs * .22] }; })
                .find(o => o.b[0] > x + 3 && o.b[2] < x + w - 3 && o.b[1] > y + 3 && o.b[3] < y + h - 3 && !boxes.some(q => q[0] < o.b[2] && q[2] > o.b[0] && q[1] < o.b[3] && q[3] > o.b[1]));
            if (!at) return;
            boxes.push(at.b);
            s += txt(at.tx, at.ty, fs, '#fff', name, 600, `text-anchor="${at.an}" stroke="#fff" stroke-width="2.4" stroke-linejoin="round" stroke-opacity=".9"`) + txt(at.tx, at.ty, fs, C.ink, name, 600, `text-anchor="${at.an}"`);
        });
        s += `</g><rect x="${n1(x)}" y="${n1(y)}" width="${n1(w)}" height="${n1(h)}" rx="7" fill="none" stroke="${bw ? '#777' : C.line}" stroke-width=".7"/>`;
        return s;
    }
    /* Legende der Verkehrsmittel unter der Karte */
    function legend(lines, x, y, w, C) {
        const T = { road: 'Straße', car: 'Auto', bus: 'Bus', train: 'Zug', ferry: 'Fähre', flight: 'Flug', walk: 'Zu Fuß', none: 'Weg offen' };
        let s = '', px = x;
        [...new Map(lines.filter(l => l.mode).map(l => [l.mode, l])).values()].forEach(l => {
            const t = T[l.mode] || l.mode, tw = width(t, 6.8) + 32;
            if (px + tw > x + w) return;
            l.strokes.forEach(q => { s += `<path d="M${n1(px)} ${n1(y - 2.4)}h20" fill="none" stroke="${q.stroke}" stroke-width="${n1(q.weight * .5)}" stroke-linecap="${q.cap}" stroke-opacity="${q.alpha}"${q.dash ? ` stroke-dasharray="${q.dash.split(/[\s,]+/).map(v => n1(v * .5)).join(' ')}"` : ''}/>`; });
            s += txt(px + 24, y, 6.8, C.mute, t); px += tw + 8;
        });
        return s;
    }

    /* ---------- Anwesenheit: eine Zeile je Person, darüber die Nummern der Etappen, darunter die Montage ---------- */
    const calRow = 12.5, calHeight = D => 15 + 13 + D.ps.filter(p => p.pr).length * calRow + 13;
    function calSvg(D, x, y, w, C, bw) {
        const ps = D.ps.filter(p => p.pr), a = dn(D.first), N = dn(D.last) - a + 1, lw = Math.min(90, 14 + Math.max(...ps.map(p => width(p.name, 8, 600))));
        const x0 = x + lw, cw = (w - lw) / N, X = iso => x0 + (dn(iso) - a) * cw;
        let s = head('Anwesenheit', 'users', x, y, w, 8.6, C); y += 15;
        const h = ps.length * calRow;
        for (let d = 0; d < N; d++) { const g = new Date((a + d) * 864e5).getUTCDay(); if (g === 0 || g === 6) s += `<rect x="${n1(x0 + d * cw)}" y="${n1(y + 12)}" width="${n1(cw)}" height="${n1(h + 1)}" fill="${C.we}"/>`; }
        /* Etappen gelten für alle Zeilen; reisen die Personen getrennt, entscheidet die erste passende */
        let used = -1;
        D.stops.filter(g => g.from && g.n).sort((p, q) => p.from.localeCompare(q.from)).forEach((g, i) => {
            const l = Math.max(X(g.from), x0), r = Math.min(X(g.to), x0 + w - lw);
            if (l < used - .5 || r - l < 4) return; used = r;
            s += `<rect x="${n1(l + .4)}" y="${n1(y)}" width="${n1(r - l - .8)}" height="10" rx="2.5" fill="${i % 2 ? C.band2 : C.band}"${bw ? ' stroke="#777" stroke-width=".4"' : ''}/>`;
            const full = [g.no, g.name].filter(v => v !== '').join(' '), t = width(full, 6.4, 600) < r - l - 4 ? full : String(g.no) || cut(g.name, 6.4, 600, r - l - 4);
            if (width(t, 6.4, 600) < r - l - 1) s += txt((l + r) / 2, y + 7.3, 6.4, C.ink, t, 600, 'text-anchor="middle"');
        });
        y += 13;
        ps.forEach((p, i) => {
            const py = y + i * calRow, bh = calRow - 4;
            s += txt(x, py + bh * .82, 8, bw ? C.ink : p.c, cut(p.name, 8, 600, lw - 6), 600);
            let run = null;
            const flush = () => { if (run) s += `<rect x="${n1(x0 + run[0] * cw + .3)}" y="${n1(py)}" width="${n1((run[1] - run[0] + 1) * cw - .6)}" height="${bh}" rx="2" fill="${bw ? '#3a3a3a' : p.c}"/>`; run = null; };
            for (let d = 0; d < N; d++) {
                const v = p.pr.days.get(isoOf(a + d));
                if (v === 'on') { if (run) run[1] = d; else run = [d, d]; continue; }
                flush();
                if (v) s += `<rect x="${n1(x0 + d * cw + .7)}" y="${n1(py + .4)}" width="${n1(cw - 1.4)}" height="${bh - .8}" rx="1.8" fill="#fff" stroke="${bw ? '#000' : p.c}" stroke-width=".8"/>`;
            }
            flush();
        });
        y += h + 7;
        /* Datum an jedem Montag bzw. bei kurzen Reisen an jedem Tag, der Platz hat */
        const step = cw >= 34 ? 1 : 7; let end = -9;
        for (let d = 0; d < N; d++) {
            const t = new Date((a + d) * 864e5);
            if (step === 7 && d && t.getUTCDay() !== 1) continue;
            const l = K().fmt(isoOf(a + d)), px = x0 + d * cw, tw = width(l, 6.4);
            if (px < end + 5 || px + tw > x + w + 2) continue;
            s += line(px, y - 7, px, y - 4, C.mute, .5) + txt(px, y + 2, 6.4, C.mute, l); end = px + tw;
        }
        return s;
    }

    /* ---------- Listen ---------- */
    const head = (t, i, x, y, w, fs, C) => icon(i, x, y + fs * .02, fs * 1.15, C.accent) + txt(x + fs * 1.5, y + fs, fs, C.accent, t, 700) + line(x, y + fs * 1.45, x + w, y + fs * 1.45, C.line, .6);
    const rowH = (r, fs) => r.head ? fs * 2.35 : fs * (r.sub || r.sub2 ? 2.72 : 1.75);
    function rowSvg(r, x, y, w, fs, C, bw) {
        if (r.head) return head(r.head, r.icon, x, y + fs * .45, w, fs * 1.04, C);
        const g = fs * 1.95, base = y + fs * 1.12, s2 = fs * .86, rw = width(r.right || '', s2), chips = r.who || [], cr = fs * .5, cws = chips.length * (cr * 2 + 1.2);
        const max = w - g - rw - 6 - (chips.length ? cws + 3 : 0), t = cut(r.title, fs, 600, max);
        let s = r.stop ? (r.no === '' ? `<circle cx="${n1(x + fs * .72)}" cy="${n1(base - fs * .34)}" r="${n1(fs * .3)}" fill="${bw ? '#000' : esc(r.cols[0] || C.accent)}"/>` : disc(x + fs * .72, base - fs * .34, fs * .72, r.cols, r.no, C, bw, fs * .82)) : icon(r.icon, x + fs * .1, base - fs * .98, fs * 1.25, C.ink);
        s += txt(x + g, base, fs, C.ink, t, 600) + txt(x + w, base, s2, C.ink, r.right, 0, 'text-anchor="end"');
        let cxp = x + g + width(t, fs, 600) + 3 + cr;
        chips.forEach(p => { s += disc(cxp, base - fs * .34, cr, [p.c], p.ini, C, bw, fs * (p.ini.length > 1 ? .48 : .64)); cxp += cr * 2 + 1.2; });
        if (r.sub || r.sub2) {
            const w2 = r.sub2 ? width(r.sub2, s2, r.warn ? 600 : 0) : 0;
            s += txt(x + g, base + fs * 1.1, s2, C.mute, cut(r.sub || '', s2, 0, w - g - (w2 ? w2 + 6 : 0))) + txt(x + w, base + fs * 1.1, s2, r.warn ? C.warn : C.mute, r.sub2, r.warn ? 600 : 0, 'text-anchor="end"');
        }
        return s + line(x + g, y + rowH(r, fs) - fs * .08, x + w, y + rowH(r, fs) - fs * .08, C.line, .35);
    }
    function lists(D, on, used, tight) {
        const out = [], add = (t, i, rows) => { if (!rows.length) return; used.add(i); out.push([{ head: t, icon: i }, ...rows]); };
        const nights = n => n ? `${n} ${n === 1 ? 'Nacht' : 'Nächte'}` : '', F = K().fmt, taken = new Set();
        const open = o => o ? { sub2: 'noch offen', warn: true } : {}, code = c => on.code && c ? { sub2: c } : {};
        if (on.stops) add('Etappen', 'route', D.stops.map(g => {
            const st = on.stays ? D.stays.filter(s => s.place === g.k) : [];
            st.forEach(s => taken.add(s));
            const c = on.code ? st.map(s => s.code).filter(Boolean).join(', ') : '';
            return { stop: true, no: g.no, cols: g.cols, title: g.name, who: g.who, right: [g.when, g.n ? g.n + ' N' : ''].filter(Boolean).join(' · '), sub: st.map(s => s.name).join(' / '), ...(st.length && st.every(s => s.status === 'open') ? open(true) : c ? code(c) : {}) };
        }));
        if (on.trs) add('Flüge & Transporte', 'plane', D.trs.map(t => { used.add(t.icon); return { ...t, ...(t.open ? open(true) : code(t.code)) }; }));
        if (on.stays) add(on.stops ? 'Weitere Unterkünfte' : 'Unterkünfte', 'bed', D.stays.filter(s => !taken.has(s)).sort((a, b) => a.cin.localeCompare(b.cin)).map(s => { const g = D.stops.find(x => x.k === s.place); return { icon: 'bed', title: s.name, who: g ? g.who : [], right: `${F(s.cin)} – ${F(s.cout)}`, sub: [g && g.name, nights(s.n)].filter(Boolean).join(' · '), ...(s.status === 'open' ? open(true) : code(s.code)) }; }));
        if (on.prog) add('Programm', 'ticket', D.prog.map(p => { used.add(p.icon); return { ...p, ...(p.open ? open(true) : code(p.code)) }; }));
        /* sehr volle Seiten: nur eine Zeile je Eintrag, „offen“ und Code wandern nach vorn */
        return tight ? out.map(b => b.map(r => r.head ? r : { ...r, sub: '', sub2: '', title: r.title + (r.sub2 ? ` (${r.sub2})` : '') })) : out;
    }

    /* ---------- Seite ---------- */
    function page(D, o, on, bw, title) {
        const C = PAL[bw ? 'bw' : 'color'], used = new Set(['users']), F = K().fmtY;
        let s = '', y = M;
        /* Kopf */
        const ts = Math.min(23, 23 * CW / Math.max(CW, width(title, 23, 700)));
        s += txt(M, y + 19, ts, C.ink, title, 700); y += 27;
        const days = D.first && D.last ? dn(D.last) - dn(D.first) + 1 : 0;
        const facts = [D.first ? `${F(D.first)}${D.last !== D.first ? ' – ' + F(D.last) : ''}` : D.period, days > 1 ? `${days} Tage` : '', D.stops.length ? `${new Set(D.stops.map(x => x.b)).size} Orte` : '', D.km ? `ca. ${D.km.toLocaleString('de-DE')} km` : ''].filter(Boolean).join(' · ');
        s += txt(M, y + 9, 9.6, C.ink, cut(facts, 9.6, 0, CW)); y += 14;
        if (D.regions.length) { s += txt(M, y + 8, 8.6, C.mute, cut(D.regions.join(' · '), 8.6, 0, CW)); y += 12; }
        if (D.ps.length) {
            let px = M; y += 5;
            D.ps.forEach(p => {
                const t = p.name, d = p.start && D.ps.length > 1 ? ` ${K().fmt(p.start)} – ${K().fmt(p.end)}` : '', tw = 15 + width(t, 8.6, 600) + width(d, 7.6) + 14;
                if (px + tw > M + CW + 14) { px = M; y += 14; }
                s += disc(px + 5.5, y + 5, 5.5, [p.c], p.ini, C, bw, p.ini.length > 1 ? 5.2 : 7) + txt(px + 15, y + 8, 8.6, C.ink, t, 600) + txt(px + 17 + width(t, 8.6, 600), y + 8, 7.6, C.mute, d.trim());
                px += tw;
            });
            y += 15;
        }
        y += 8;
        const bottom = H - M - 12, pts = on.map ? spots(D) : [], lines = pts.length ? routes(D, o, bw) : [], modes = lines.some(l => l.mode), LG = modes ? 12 : 0;
        const calH = on.cal && D.first && D.ps.some(p => p.pr) ? calHeight(D) + 8 : 0;
        const wide = !pts.length || aspect(pts) >= .95, avail = bottom - y - calH, colW = (CW - GAP) / 2;
        const sum = (a, fs) => a.reduce((n, r) => n + rowH(r, fs), 0);

        /* beste Verteilung bei Schriftgröße fs: Bereiche möglichst nicht teilen. fixed = Höhe der Karte in der linken Spalte */
        function split(blocks, fs, room) {
            const all = blocks.flat(), cand = [];
            let n = 0; const edges = new Set(blocks.map(b => n += b.length));
            const more = i => { let h = null; for (let j = i - 1; j >= 0; j--) if (all[j].head) { h = all[j]; break; } return h && !edges.has(i) && i ? [{ ...h, head: h.head + ' (weiter)' }] : []; };
            for (let i = 0; i <= all.length; i++) {
                if (i && all[i - 1].head) continue;
                const a = all.slice(0, i), b = [...(i < all.length ? more(i) : []), ...all.slice(i)];
                /* angeschnittene Bereiche behalten auf jeder Seite mindestens drei Einträge */
                const start = all.slice(0, i).map(r => !!r.head).lastIndexOf(true), stop = all.findIndex((r, j) => j >= i && r.head), edge = edges.has(i) || !i;
                if (!edge && (i - start < 4 || (stop < 0 ? all.length : stop) - i < 3)) continue;
                cand.push({ a, b, ha: sum(a, fs), hb: sum(b, fs), edge });
            }
            const pick = l => l.sort((p, q) => Math.max(p.ha, p.hb) - Math.max(q.ha, q.hb))[0];
            if (!wide && pts.length) {
                /* Etappen rechts neben der Karte, der Rest darunter */
                const ok = cand.filter(c => c.ha <= avail && avail - c.hb - LG - 10 >= room), e = ok.filter(c => c.edge && c.ha > c.hb * .5);
                return (e.length ? e : ok).sort((p, q) => p.hb - q.hb || p.ha - q.ha)[0] || null;
            }
            const ok = cand.filter(c => Math.max(c.ha, c.hb) + (pts.length ? room + LG + 8 : 0) <= avail), best = ok.length && pick(ok.slice());
            if (!best) return null;
            const e = pick(ok.filter(c => c.edge && c.a.length && c.b.length && Math.max(c.ha, c.hb) <= Math.max(best.ha, best.hb) * 1.3));
            return e ? e : best;
        }
        let L = null, fs = 0, over = 0;
        const BIG = 10.2, SMALL = 6;
        search: for (const tight of [false, true]) for (const room of [175, 125]) {
            const blocks = lists(D, on, used, tight);
            if (!blocks.length) { L = { a: [], b: [], ha: 0, hb: 0 }; fs = BIG; break search; }
            for (fs = BIG; fs >= (tight ? SMALL : 6.8) - .01; fs -= .2) if ((L = split(blocks, fs, room))) break;
            if (!L) continue;
            /* lieber eine Spur kleiner als ein Bereich über zwei Spalten */
            if (!L.edge) for (let z = fs - .2; z >= Math.max(6.8, fs * .88); z -= .2) { const e = split(blocks, z, room); if (e && e.edge) { L = e; fs = z; break; } }
            break search;
        }
        if (!L) {
            /* passt auch so nicht: beide Spalten füllen, Rest zählen */
            fs = SMALL; const all = lists(D, on, used, true).flat(), max = avail - (pts.length && wide ? 125 + LG + 8 : 0) - fs * 2, a = [], b = []; let ha = 0, hb = !wide && pts.length ? 125 + LG + 10 : 0;
            all.forEach(r => { const h = rowH(r, fs); if (ha + h <= max && !b.length) { a.push(r); ha += h; } else if (hb + h <= max) { b.push(r); hb += h; } else if (!r.head) over++; });
            L = { a, b, ha, hb: hb - (!wide && pts.length ? 125 + LG + 10 : 0) };
        }
        const col = (rows, x, yy) => { rows.forEach(r => { s += rowSvg(r, x, yy, r.w || colW, fs, C, bw); yy += rowH(r, fs); }); return yy; };
        const id = 'tem' + (bw ? 'b' : 'c'), two = L.b.length && L.a.length;
        let yl, yr;
        if (pts.length && wide) {
            const listH = Math.max(L.ha, L.hb), mh = clamp(avail - listH - LG - 8, 125, Math.max(190, Math.min(380, CW / aspect(pts) * 1.25)));
            s += maps(pts, lines, M, y, CW, mh, C, bw, id); y += mh; if (LG) { s += legend(lines, M, y + 9, CW, C); y += LG; } y += 8;
        }
        if (calH) { s += calSvg(D, M, y, CW, C, bw); y += calH; }
        if (pts.length && !wide) {
            const mh = clamp(bottom - y - L.hb - LG - 10, 125, Math.max(230, Math.min(460, colW / aspect(pts) * 1.05)));
            s += maps(pts, lines, M, y, colW, mh, C, bw, id); let yy = y + mh; if (LG) { s += legend(lines, M, yy + 9, colW, C); yy += LG; }
            yl = col(L.b, M, yy + (L.b.length ? 6 : 0)); yr = col(L.a, M + colW + GAP, y - fs * .45);
        } else if (two) { yl = col(L.a, M, y - fs * .45); yr = col(L.b, M + colW + GAP, y - fs * .45); }
        else { const w = CW, rows = [...L.a, ...L.b].map(r => ({ ...r, w })); yl = yr = col(rows, M, y - fs * .45); }
        /* Notizen: Linien im freien Platz (ganze Breite; ist nur eine Spalte frei, dort) */
        if (on.notes) {
            const put = (x, yy, w) => { yy += 10; if (bottom - yy < 52) return false; used.add('pencil'); s += head('Notizen', 'pencil', x, yy, w, 8.6, C); for (let q = yy + 34; q <= bottom - 2; q += 19) s += line(x, q, x + w, q, bw ? '#999' : '#c4c4ca', .5); return true; };
            if (!put(M, Math.max(yl, yr), CW) && (two || (pts.length && !wide))) yl < yr ? put(M, yl, colW) : put(M + colW + GAP, yr, colW);
        }
        if (over) s += txt(W / 2, bottom - 2, 7, C.warn, `… ${over} weitere Einträge passen nicht auf die Seite`, 600, 'text-anchor="middle"');
        s += txt(M, H - M + 4, 6.6, C.mute, `Stand ${F(K().H.today && ISO.test(K().H.today) ? K().H.today : new Date().toISOString().slice(0, 10))}`) + txt(W - M, H - M + 4, 6.6, C.mute, 'TravelBase', 0, 'text-anchor="end"');
        return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="${esc(FONT)}"><defs>${defs(used)}</defs><rect width="${W}" height="${H}" fill="#fff"/>${s}</svg>`, fs, over };
    }

    /* ---------- Ausgabe ---------- */
    /* 300 dpi: 2480 × 3508 Bildpunkte (unter der Canvas-Grenze von iOS) */
    function toBlob(svg, type) {
        return new Promise((res, rej) => {
            const im = new Image();
            im.onload = () => {
                const c = document.createElement('canvas');
                c.width = 2480; c.height = 3508;
                const x = c.getContext('2d');
                x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(im, 0, 0, c.width, c.height);
                c.toBlob(b => b ? res(b) : rej(new Error('Bild')), type, .94);
            };
            im.onerror = () => rej(new Error('SVG'));
            im.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
        });
    }
    /* kleinstmögliches PDF: eine A4-Seite mit dem Bild in 300 dpi */
    async function toPdf(svg, title) {
        const jpg = new Uint8Array(await (await toBlob(svg, 'image/jpeg')).arrayBuffer()), enc = new TextEncoder(), parts = [], at = [];
        let len = 0;
        const add = d => { const u = typeof d === 'string' ? enc.encode(d) : d; parts.push(u); len += u.length; };
        const obj = (n, d, stream) => { at[n] = len; add(`${n} 0 obj\n${d}\n`); if (stream) { add('stream\n'); add(stream); add('\nendstream\n'); } add('endobj\n'); };
        const hex = 'FEFF' + [...Array(title.length).keys()].map(i => title.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0')).join('');
        const draw = enc.encode(`q ${W} 0 0 ${H} 0 0 cm /I Do Q`);
        add('%PDF-1.4\n%\u00e2\u00e3\n');
        obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
        obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
        obj(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /I 4 0 R >> >> /Contents 5 0 R >>`);
        obj(4, `<< /Type /XObject /Subtype /Image /Width 2480 /Height 3508 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpg.length} >>`, jpg);
        obj(5, `<< /Length ${draw.length} >>`, draw);
        obj(6, `<< /Title <${hex}> /Producer (TravelBase) >>`);
        const x = len;
        add(`xref\n0 7\n0000000000 65535 f \n${at.slice(1).map(v => String(v).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size 7 /Root 1 0 R /Info 6 0 R >>\nstartxref\n${x}\n%%EOF\n`);
        return new Blob(parts, { type: 'application/pdf' });
    }
    /* Drucken: das SVG liegt kurz allein auf der Seite (gestochen scharf, funktioniert auch dort, wo Drucken aus einem iframe fehlt) */
    function print(svg, title) {
        const box = document.createElement('div'), st = document.createElement('style');
        /* eigene Kennungen: die Vorschau trägt dieselben und ist beim Drucken ausgeblendet */
        box.id = 'tePrint'; box.innerHTML = svg.replace(/(id="|url\(#|href="#)te/g, '$1tp');
        st.textContent = '#tePrint{display:none}@media print{@page{size:A4 portrait;margin:0}html,body{margin:0!important;padding:0!important;background:#fff!important;height:auto!important;min-height:0!important}body>*:not(#tePrint){display:none!important}#tePrint{display:block;width:210mm;height:296mm;overflow:hidden}#tePrint svg{display:block;width:210mm;height:297mm}}';
        document.head.appendChild(st); document.body.appendChild(box);
        const name = document.title, done = () => { box.remove(); st.remove(); document.title = name; removeEventListener('afterprint', done); };
        document.title = title;   /* Vorschlag für den Dateinamen bei „Als PDF sichern“ */
        addEventListener('afterprint', done);
        window.print();
        /* iOS meldet „afterprint“ nicht immer: spätestens beim nächsten Öffnen aufräumen */
        return done;
    }
    const slugPart = t => String(t || '').replace(/[äÄöÖüÜß]/g, c => ({ ä: 'ae', Ä: 'Ae', ö: 'oe', Ö: 'Oe', ü: 'ue', Ü: 'Ue', ß: 'ss' }[c])).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    function download(blob, name) {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob); a.download = name;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    }

    let clean = null;
    function open(o) {
        if (!PL() || !PL().ready) return;
        if (clean) { clean(); clean = null; }
        const all = people(), pr = pref(), off = new Set(Array.isArray(pr.off) ? pr.off : ['code']), full = collect(all, new Set(all.map(p => p.key)));
        /* nur Bereiche anbieten, für die es Daten gibt */
        const has = { map: spots(full).length > 0, cal: all.some(p => p.pr), stops: full.stops.length, stays: full.stays.length, trs: full.trs.length, prog: true, notes: true, code: full.trs.concat(full.stays, full.prog).some(x => x.code) };
        const parts = PARTS.filter(([k]) => has[k]), pdf = pr.file !== 'png', can = type => { try { return !!(navigator.canShare && navigator.share && navigator.canShare({ files: [new File([''], 'a.' + (type === 'png' ? 'png' : 'pdf'), { type: type === 'png' ? 'image/png' : 'application/pdf' })] })); } catch (e) { return false; } };
        const share = can('pdf') && matchMedia('(pointer: coarse)').matches;
        const seg = (n, l, opts, v) => `<div class="pe-seg" role="radiogroup" aria-label="${l}">${opts.map(([k, t]) => `<label><input type="radio" name="${n}" value="${k}"${k === v ? ' checked' : ''}>${t}</label>`).join('')}</div>`;
        const body = `<div class="te-grid"><div class="te-prev" aria-live="polite"><div class="te-sheet"></div><small class="te-info"></small></div><div class="te-set">
            <div class="pe-sec">Druck</div>${seg('te-c', 'Druck', [['color', 'Farbe'], ['bw', 'Schwarz-Weiß']], pr.bw ? 'bw' : 'color')}
            ${all.length > 1 ? `<div class="pe-sec">Personen</div><div class="pe-people">${all.map(p => `<label><i style="background:${esc(p.c)}"></i><span>${esc(p.name)}</span>${p.start ? `<small>${esc(K().fmt(p.start))} – ${esc(K().fmt(p.end))}</small>` : ''}<input type="checkbox" name="te-p" value="${esc(p.key)}" checked></label>`).join('')}</div>` : ''}
            <div class="pe-sec">Inhalt</div><div class="pe-people te-parts">${parts.map(([k, t]) => `<label><span>${esc(t)}</span><input type="checkbox" name="te-on" value="${k}"${off.has(k) ? '' : ' checked'}></label>`).join('')}</div>
            <div class="pe-sec">Datei</div>${seg('te-f', 'Datei', [['pdf', 'PDF'], ['png', 'Bild']], pdf ? 'pdf' : 'png')}
        </div></div>`;
        const main = share ? 'Teilen' : 'Speichern';
        let svg = '', blob = null, name = '', token = 0;
        const extra = `<button type="button" class="btn-action te-print">${ic('printer')}Drucken</button>${share ? `<button type="button" class="btn-action te-save">${ic('download')}Speichern</button>` : ''}`;
        const f = PL().sheet({
            title: 'Reise als A4-Seite', body, extra, submit: main, wide: true,
            done: () => {
                if (!blob) return false;
                if (!share) { download(blob, name); o.hint(name.endsWith('.pdf') ? 'PDF gespeichert' : 'Bild gespeichert', 'download'); return true; }
                return navigator.share({ files: [new File([blob], name, { type: blob.type })], title: o.title }).then(() => true, e => { if (e && e.name !== 'AbortError') { download(blob, name); return true; } return false; });
            }
        });
        const q = s => f.querySelector(s), box = q('.te-sheet'), info = q('.te-info'), save = q('.pl-save'), save2 = q('.te-save'), pb = q('.te-print');
        save.innerHTML = ic(share ? 'external' : 'download') + main;
        if (save2) save2.onclick = () => { if (blob) { download(blob, name); o.hint('Gespeichert', 'download'); } };
        /* Vorschau antippen = vergrößern (darin verschieben), nochmals = ganze Seite */
        box.onclick = () => box.classList.toggle('zoom');
        if (typeof window.print !== 'function') pb.hidden = true;
        pb.onclick = () => { if (svg) { if (clean) clean(); clean = print(svg, name.replace(/\.\w+$/, '')); } };
        const busy = v => [save, save2, pb].forEach(b => { if (b) b.disabled = v; });
        async function update() {
            const vals = n => [...f.querySelectorAll(`[name="${n}"]:checked`)].map(x => x.value), my = ++token;
            const bw = vals('te-c')[0] === 'bw', type = vals('te-f')[0] || 'pdf', sel = new Set(all.length > 1 ? vals('te-p') : all.map(p => p.key)), want = new Set(vals('te-on'));
            const on = Object.fromEntries(PARTS.map(([k]) => [k, !!has[k] && want.has(k)]));
            setPref({ bw, file: type, off: PARTS.map(x => x[0]).filter(k => has[k] ? !want.has(k) : off.has(k)) });
            blob = null; svg = ''; busy(true);
            if (all.length && !sel.size) { box.innerHTML = ''; info.textContent = 'Mindestens eine Person auswählen.'; return; }
            const D = collect(all, sel), pts = on.map ? spots(D) : [], g = pts.length && (fineFor(pts) ? 'fine' : 'mid');
            /* Umrisse laden; ohne Netz bleibt die Karte ohne Länder, Punkte und Linien stehen trotzdem */
            let bare = false;
            if (g && !ATLAS[g] && window.TBGlobe && TBGlobe.atlas) {
                if (!box.firstChild) box.innerHTML = `<p class="note">${ic('refresh')} Karte wird geladen …</p>`;
                await TBGlobe.atlas(g === 'fine').then(a => { ATLAS[g] = tidy(a); }, () => { bare = !ATLAS.mid && !ATLAS.fine; });
                if (my !== token) return;
            }
            const r = page(D, o, on, bw, o.title), who = !all.length || sel.size === all.length ? '' : D.ps.map(p => slugPart(p.name)).join('-').slice(0, 60);
            svg = r.svg; box.innerHTML = svg; pb.disabled = false;
            name = [slugPart(o.title) || slugPart(o.slug) || 'Reise', 'A4', who, bw ? 'sw' : ''].filter(Boolean).join('_') + '.' + type;
            info.textContent = r.over ? `${r.over} Einträge passen nicht auf die Seite. Weniger Inhalt oder Personen auswählen.` : bare ? 'Länderumrisse fehlen gerade (offline).' : r.fs < 7.2 ? `Volle Seite: Schrift nur ${r.fs.toFixed(1).replace('.', ',')} pt. Mit weniger Inhalt wird sie größer.` : '';
            try { const b = type === 'png' ? await toBlob(svg, 'image/png') : await toPdf(svg, o.title); if (my === token) { blob = b; busy(false); } }
            catch (e) { if (my === token) info.textContent = 'Datei konnte nicht erzeugt werden. Drucken geht trotzdem.'; }
        }
        const again = () => { if (!f.isConnected || !f.closest('dialog').open || !f.contains(box)) return document.removeEventListener('tb:ideas', again); update(); };
        document.addEventListener('tb:ideas', again);
        q('.pl-body').addEventListener('change', update);
        update();
    }
    window.TBTripExport = { open };
})();
