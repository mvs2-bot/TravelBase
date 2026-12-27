/* TravelBase – Linien auf der Karte (window.TBLines, lädt nach planner.js)

   Grundsatz: Jede Person hat eine durchgehende Strecke. Sie verbindet die Etappen, an denen sie dabei ist (places[k].who, fehlt = alle),
   in zeitlicher Reihenfolge; gemeinsame Wege erscheinen einmal. Trennen sich die Wege oder läuft eine Etappe parallel, gibt es
   je Person die richtige Verbindung. Eingetragene Transporte (flights) werden dem passenden Weg zugeordnet (Flughafen-Code, Ortsname,
   Datum, Reisende) und bestimmen sein Verkehrsmittel. Transporte ohne passenden Weg (z. B. von zu Hause) bekommen eine eigene Linie.

   Anpassungen (Admin in der Karte, Schalter „Linien bearbeiten“; Verkehrsmittel auch über die Pille im Etappen-Zeitstrahl):
     places[a].lines = { "<Schlüssel b>": { mode, off, on, via } }
       mode  Verkehrsmittel (car train bus ferry flight walk, none = Weg offen); älter: places[a].next für den Weg zur nächsten Etappe
       off   Linie ausgeblendet        on   selbst gezogene Linie (verbindet zwei beliebige Orte)
       via   [[lat, lng], …] Zwischenpunkte des Verlaufs
     places[k].noLine = true   Etappe wird nicht mit Linien verbunden
     flights[].noMap  = true   Linie dieses Transports aus (Häkchen im Transport, gleicher Schalter wie in der Karte)

   Zwischenstopps: Flüge mit flights[].stops laufen über ihre Umstiege (Lage aus airports.js), je Teilstrecke eine eigene Linie. Teilen sich
   zwei Flüge eine Teilstrecke, liegt sie einmal da. Unbekannter Flughafen = Linie überspringt ihn. Ein von Hand gezogener Verlauf (via) hat Vorrang. */
(function () {
    'use strict';
    const K = () => window.TBPlanner && TBPlanner._k;
    const H = () => K().H;
    const raw = () => H().raw;
    const places = () => raw().places || {};
    const flights = () => Array.isArray(raw().flights) ? raw().flights : [];
    const valid = p => !!p && p.lat != null && p.lat !== '' && p.lng != null && p.lng !== '' && isFinite(+p.lat) && isFinite(+p.lng);
    const baseKey = (k, P) => P[k] && P[k].same && P[P[k].same] ? P[k].same : k;
    const dn = iso => Math.round(Date.parse(iso + 'T00:00:00Z') / 864e5);
    const isDay = s => K().ISO.test(s || '');

    /* Alle Linien in einer neutralen Farbe (--ml-ink in trip.css), denn Farben stehen auf der Karte für Personen.
       Die Transportart zeigt allein die Strichart; Zug = Bahnlinie: breite Linie mit hellen Schwellen darin (inner). */
    const INK = 'var(--ml-ink, #2f3a4a)', INNER = 'var(--ml-in, #ffffff)';
    const STYLE = {
        road: { weight: 3.2 },
        bus: { weight: 3.2, dashArray: '13, 7' },
        train: { weight: 5, lineCap: 'butt', inner: { weight: 2.4, dashArray: '6, 6', lineCap: 'butt' } },
        ferry: { weight: 2.8, dashArray: '11, 6, .1, 6' },
        flight: { weight: 2, dashArray: '7, 5' },
        walk: { weight: 3.6, dashArray: '.1, 7' },
        none: { weight: 2, opacity: .6, dashArray: '3, 8' }
    };
    const styleOf = m => STYLE[m === 'car' ? 'road' : m] || STYLE.road;
    /* Striche einer Transportart zum Zeichnen auf Globus/Equal Earth: [{ stroke, weight, dash, cap, alpha }], von unten nach oben */
    const strokes = m => { const s = styleOf(m), one = (x, stroke) => ({ stroke, weight: x.weight, dash: x.dashArray, cap: x.lineCap || 'round', alpha: x.opacity || 1 }); return [one(s, INK), ...(s.inner ? [one(s.inner, INNER)] : [])]; };
    /* Muster für die Legende (Flug als Bogen wie auf dem Globus) */
    const sample = m => `<svg class="ml-lg" viewBox="0 0 40 16" aria-hidden="true">${strokes(m).map(x => `<path d="${m === 'flight' ? 'M3 12.5Q20 .5 37 12.5' : 'M3 8H37'}" style="stroke:${x.stroke}" stroke-width="${x.weight}" stroke-linecap="${x.cap}" stroke-dasharray="${x.dash || 'none'}" opacity="${x.alpha}"/>`).join('')}</svg>`;
    const TXT = { road: 'Straße', car: 'Auto', bus: 'Bus', train: 'Zug', ferry: 'Fähre', flight: 'Flug', walk: 'Zu Fuß', none: 'Weg offen' };
    const ICON = { road: 'car', car: 'car', bus: 'bus', train: 'train', ferry: 'ship', flight: 'plane', walk: 'walk', none: 'more' };

    /* Heimat-Flughäfen ohne eigene Etappe: Linie bis dorthin, der Kartenausschnitt zeigt sie mit. „Europa“ ohne Code bleibt ohne Linie. */
    const AIRPORTS = {
        MUC: [48.354, 11.786, 'München'], VIE: [48.110, 16.570, 'Wien'], FRA: [50.038, 8.562, 'Frankfurt'], ZRH: [47.458, 8.555, 'Zürich'],
        NUE: [49.499, 11.078, 'Nürnberg'], STR: [48.690, 9.222, 'Stuttgart'], SZG: [47.793, 13.004, 'Salzburg'], BER: [52.366, 13.503, 'Berlin'],
        HAM: [53.630, 9.988, 'Hamburg'], DUS: [51.289, 6.767, 'Düsseldorf'], GVA: [46.238, 6.109, 'Genf'], INN: [47.260, 11.344, 'Innsbruck'],
        GRZ: [46.991, 15.440, 'Graz'], LNZ: [48.233, 14.188, 'Linz'], MAD: [40.472, -3.561, 'Madrid'], BCN: [41.297, 2.078, 'Barcelona'],
        LIS: [38.774, -9.134, 'Lissabon'], CDG: [49.010, 2.548, 'Paris'], AMS: [52.310, 4.768, 'Amsterdam'], LHR: [51.470, -0.454, 'London'],
        FCO: [41.800, 12.239, 'Rom'], IST: [41.262, 28.742, 'Istanbul'], CPH: [55.618, 12.656, 'Kopenhagen'], BRU: [50.901, 4.484, 'Brüssel']
    };
    function homeAirport(end) {
        const codes = K().endCodes(end), code = codes.find(c => AIRPORTS[c]);
        let hit = code && [code, AIRPORTS[code]];
        /* anderer Code in derselben Stadt (z. B. „London (LGW)“) zählt über den Namen */
        if (!hit) hit = Object.entries(AIRPORTS).find(([, x]) => K().endScore(end, { name: x[2] }) >= 1);
        return hit ? { lat: hit[1][0], lng: hit[1][1], name: `${hit[1][2]} (${hit[0]})`, home: true } : null;
    }

    /* ---------- Zwischenstopps ---------- */
    const NEAR_KM = 40;   /* so nah an einer Etappe gilt ein Flughafen als dieser Ort */
    /* Stopp als { code, city, time }; ältere Einträge sind Text („LIM“, „Madrid“) */
    const stopOf = s => s && typeof s === 'object' ? s : /^[A-Z]{3}$/.test(String(s || '').trim()) ? { code: String(s).trim() } : { city: String(s || '').trim() };
    /* Lage eines Zwischenstopps: Flughafen-Code, sonst Name; gibt es den Ort mehrmals, zählt der mit dem kleinsten Umweg */
    function airport(s, A, B) {
        const big = window.TBAirports, code = K().endCodes(s).find(c => AIRPORTS[c] || (big && big.get(c)));
        if (code) { const x = AIRPORTS[code] || big.get(code); return { lat: x[0], lng: x[1], name: `${s.city || x[2] || ''} (${code})`.trim() }; }
        const home = homeAirport(s); if (home) return { lat: home.lat, lng: home.lng, name: home.name };
        const way = x => K().km(A, { lat: x[1], lng: x[2] }) + K().km({ lat: x[1], lng: x[2] }, B);
        const x = big && s.city ? big.named(s.city).sort((a, b) => way(a) - way(b))[0] : null;
        return x ? { lat: x[1], lng: x[2], name: `${s.city} (${x[0]})` } : null;
    }
    /* Umstiege eines Flugs zwischen A und B: { hops: [{ lat, lng, name, time, k?, hop }], miss: [unbekannte] }. Start und Ziel selbst zählen nicht. */
    function stopovers(f, A, B, P) {
        const hops = [], miss = [], ends = [...K().endCodes(f.from), ...K().endCodes(f.to)];
        (Array.isArray(f.stops) ? f.stops : []).map(stopOf).forEach(s => {
            if (!s.code && !s.city) return;
            if (s.code && ends.includes(String(s.code).toUpperCase())) return;
            const x = airport(s, A, B);
            if (!x) return miss.push(s.city || s.code);
            /* liegt dort eine Etappe, läuft die Linie durch deren Punkt */
            const k = Object.keys(P).filter(k => valid(P[k]) && baseKey(k, P) === k).map(k => ({ k, d: K().km(x, P[k]) })).filter(o => o.d < NEAR_KM).sort((a, b) => a.d - b.d)[0];
            const h = { ...x, ...(k ? { k: k.k, lat: +P[k.k].lat, lng: +P[k.k].lng } : {}), time: s.time || '', hop: true };
            if ([A, B, hops[hops.length - 1]].some(o => o && K().km(o, h) < NEAR_KM)) return;
            hops.push(h);
        });
        return { hops, miss };
    }
    const isFlight = f => (f.mode || 'flight') === 'flight';

    /* ---------- Modell ---------- */
    /* Reisende einer Etappe: eigene Angabe, sonst aus dem Tagesplan (ältere Reisen), sonst alle.
       Bewusst niemand (who: []) zählt für Linien wie „alle“, damit die Strecke nicht abreißt. */
    function whoAt(k, P) {
        const ps = K().persons();
        if (!ps.length) return ['*'];
        const all = ps.map(K().pkey), own = P[k] && P[k].who;
        const w = (Array.isArray(own) ? own : (H().placeWho && H().placeWho(k)) || []).filter(x => all.includes(x));
        return w.length ? w : all;
    }
    function flightWho(f) {
        const ps = K().persons();
        if (!ps.length) return ['*'];
        const w = Array.isArray(f.who) ? ps.filter(x => f.who.includes(x.name) || f.who.includes(K().pkey(x))).map(K().pkey) : [];
        return w.length ? w : ps.map(K().pkey);
    }
    /* alle Wege und Linien der Reise; on = Etappen haben Nächte (nur dann bestimmen sie die Linien der Karte) */
    let cache = null;
    function model(P, F) {
        P = P || places(); F = F || flights();
        const sig = JSON.stringify([P, F, K().persons(), (H().meta() || {}).start]);
        if (cache && cache.sig === sig) return cache;
        const L = K().legs(P), score = K().endScore, ptOf = k => P[baseKey(k, P)];
        /* ohne Nächte (alte Reisen): eine Strecke in der Reihenfolge der Orte */
        const src = L.on ? L.list : K().routeStops(P).map((x, i) => ({ k: x.k, p: x.p, n: 0, d0: i, d1: i }));
        const stages = src.map((g, i) => ({ ...g, i, o: ptOf(g.k) })).filter(g => valid(g.o));
        const nextKey = new Map(); stages.forEach((g, i) => { if (stages[i + 1]) nextKey.set(g.k, stages[i + 1].k); });
        const linked = stages.filter(g => !g.p.noLine), ids = L.on && K().persons().length ? K().persons().map(K().pkey) : ['*'];
        const chains = new Map(ids.map(id => [id, linked.filter(g => ids[0] === '*' || whoAt(g.k, P).includes(id)).sort((a, b) => a.d0 - b.d0 || a.i - b.i)]));
        const legs = new Map(), idOf = (a, b) => a + '\n' + b;
        chains.forEach((c, id) => { for (let i = 1; i < c.length; i++) { const q = idOf(c[i - 1].k, c[i].k); if (!legs.has(q)) legs.set(q, { a: c[i - 1], b: c[i], who: [], trs: [], whole: [] }); legs.get(q).who.push(id); } });

        /* Transporte den Wegen zuordnen */
        const spots = Object.keys(P).filter(k => valid(P[k]) && baseKey(k, P) === k);
        const known = end => spots.some(k => score(end, P[k]) > 0) || !!homeAirport(end);
        const gapDays = (d, from, to, wantEnd) => !isDay(d) || !from ? .5 : d < from ? dn(from) - dn(d) : d > to ? dn(d) - dn(to) : (wantEnd ? dn(to) - dn(d) : dn(d) - dn(from)) * .3;
        function fit(f, a, b, skip, kn) {
            const sa = score(f.from, a.o), sb = score(f.to, b.o);
            if ((!sa && kn.a) || (!sb && kn.b)) return -1;
            const d = f.from.date, e = isDay(f.to.date) ? f.to.date : d, da = gapDays(d, a.from, a.to, true), db = gapDays(e, b.from, b.to, false);
            /* unbekannter Name („Khao San Road“): zählt nur, wenn die Tage genau zum Wechsel zwischen den beiden Etappen passen */
            if (!sa || !sb) { if (skip || !isDay(d) || !a.from || da > (sa || sb ? 1 : 0) || db > (sa || sb ? 1 : 0)) return -1; }
            return 10 + sa + sb - .6 * (Math.min(da, 5) + Math.min(db, 5)) - skip;
        }
        const free = [];
        F.forEach((f, idx) => {
            if (!f || !f.from || !f.to) return;
            const fw = flightWho(f), kn = { a: known(f.from), b: known(f.to) };
            let best = null;
            chains.forEach((c, id) => {
                if (id !== '*' && !fw.includes(id)) return;
                for (let i = 0; i < c.length - 1; i++) for (let j = i + 1; j < c.length && j <= i + 4; j++) {
                    /* über reine Zwischenstopps hinweg (z. B. Ort → Bahnhof → Flughafen) darf ein Transport mehrere Wege abdecken */
                    if (j > i + 1 && c[j - 1].n) break;
                    const s = fit(f, c[i], c[j], j - i - 1, kn);
                    if (s > 0 && (!best || s > best.s)) best = { s, a: c[i].k, b: c[j].k };
                }
            });
            if (!best) return free.push({ f, idx, fw });
            chains.forEach((c, id) => {
                if (id !== '*' && !fw.includes(id)) return;
                const i = c.findIndex(g => g.k === best.a), j = c.findIndex(g => g.k === best.b);
                if (i >= 0 && j > i && j <= i + 4 && !c.slice(i + 1, j).some(g => g.n)) for (let x = i; x < j; x++) { const g = legs.get(idOf(c[x].k, c[x + 1].k)); if (!g.trs.includes(idx)) g.trs.push(idx); if (j === i + 1 && !g.whole.includes(idx)) g.whole.push(idx); }
            });
        });
        /* übrige Transporte: Ort mit bestem Namen (bei Gleichstand nach Datum), Heimat-Flughafen, sonst Etappe der Reisenden an diesem Tag */
        const items = [];
        const mineAt = (g, fw) => ids[0] === '*' || whoAt(g.k, P).some(x => fw.includes(x));
        const spot = (end, fw, d) => {
            let b = null, bs = 0;
            spots.forEach(k => {
                let s = score(end, P[k]); if (!s) return;
                const near = stages.filter(g => baseKey(g.k, P) === k && mineAt(g, fw)).map(g => gapDays(d, g.from, g.to, true));
                s -= near.length ? Math.min(.4, Math.min(...near) * .02) : .5;
                if (s > bs) { bs = s; b = { k, ...pick(P[k]) }; }
            });
            return b;
        };
        const byDay = (fw, ok, dist) => stages.filter(g => g.from && mineAt(g, fw) && ok(g)).sort((x, y) => dist(x) - dist(y)).map(g => ({ k: baseKey(g.k, P), ...pick(g.o) }))[0] || null;
        const pick = p => ({ lat: +p.lat, lng: +p.lng, name: p.name });
        free.forEach(({ f, idx, fw }) => {
            const d = f.from.date, e = isDay(f.to.date) ? f.to.date : d, day = isDay(d);
            const A = spot(f.from, fw, d) || homeAirport(f.from) || (day ? byDay(fw, g => g.from <= d && d <= g.to, g => dn(g.to) - dn(d)) : null);
            const B = spot(f.to, fw, e) || homeAirport(f.to) || (day ? byDay(fw, g => g.from >= d && dn(g.from) <= dn(e) + 1, g => Math.abs(dn(g.from) - dn(e))) : null);
            if (!A || !B || (A.home && B.home) || (A.lat === B.lat && A.lng === B.lng)) return;
            items.push({ src: 'tr', A, B, mode: f.mode || 'flight', sure: true, legs: [], trs: [idx], who: fw, off: !!f.noMap, home: A.home ? A : B.home ? B : null });
            /* fliegt jemand zwischendurch heim, gibt es für diese Person keinen direkten Weg zwischen den beiden Etappen */
            if (day && (A.home || B.home)) fw.forEach(id => {
                const c = chains.get(id) || [];
                c.forEach((g, i) => {
                    if (B.home && baseKey(g.k, P) === A.k && g.to && Math.abs(dn(g.to) - dn(d)) <= 1 && c[i + 1]) drop(g.k, c[i + 1].k, id);
                    if (A.home && baseKey(g.k, P) === B.k && g.from && Math.abs(dn(g.from) - dn(e)) <= 1 && c[i - 1]) drop(c[i - 1].k, g.k, id);
                });
            });
        });
        function drop(a, b, id) { const g = legs.get(idOf(a, b)); if (g) g.who = g.who.filter(x => x !== id); }

        /* Verkehrsmittel und Sichtbarkeit je Weg */
        const optOf = (a, b) => (P[a] && P[a].lines && typeof P[a].lines === 'object' && P[a].lines[b]) || {};
        legs.forEach((g, q) => {
            const o = optOf(g.a.k, g.b.k), nx = nextKey.get(g.a.k) === g.b.k ? g.a.p.next || '' : '';
            g.km = K().km(g.a.o, g.b.o);
            if (!g.who.length && !o.on) return legs.delete(q);
            const tr = g.trs.map(i => F[i]), t = tr.find(f => !f.noMap) || tr[0], own = o.mode || nx;
            const est = K().legacyMode(g.a.k, g.b.k, P) || (g.km >= 800 ? 'flight' : 'road');
            g.own = own; g.auto = t ? t.mode || 'flight' : est;
            g.mode = own && !(own === 'none' && t) ? own : g.auto;
            g.off = !!o.off || (tr.length > 0 && tr.every(f => f.noMap));
            if (g.km >= .3) items.push({ src: 'leg', A: { k: baseKey(g.a.k, P), ...pick(g.a.o) }, B: { k: baseKey(g.b.k, P), ...pick(g.b.o) }, mode: g.mode, sure: !!(own || t), legs: [g], trs: g.trs.slice(), who: g.who.slice(), off: g.off, via: viaOf(o) });
        });
        /* selbst gezogene Linien */
        Object.keys(P).forEach(a => Object.entries((P[a] && P[a].lines) || {}).forEach(([b, o]) => {
            if (!o || !o.on || legs.has(idOf(a, b)) || !valid(ptOf(a)) || !valid(ptOf(b))) return;
            const x = ptOf(a), y = ptOf(b);
            items.push({ src: 'man', A: { k: baseKey(a, P), ...pick(x) }, B: { k: baseKey(b, P), ...pick(y) }, mode: o.mode || (K().km(x, y) >= 800 ? 'flight' : 'road'), sure: true, legs: [{ a: { k: a }, b: { k: b }, own: o.mode || '', auto: K().km(x, y) >= 800 ? 'flight' : 'road', trs: [] }], trs: [], who: [], off: !!o.off, via: viaOf(o) });
        }));

        const lines = [], pt = o => o.lat.toFixed(3) + ',' + o.lng.toFixed(3), pair = x => [pt(x.A), pt(x.B)].sort().join('|');
        /* Zwischenstopps: x.routes = [{ hops, trs, by }], je Flugroute eine (by = Umstiege je Flug mit dessen Uhrzeiten). Ausgeblendete Flüge
           zählen nur, wenn der Weg keinen sichtbaren hat; ein Flug über mehrere Etappen läuft schon durch deren Punkte. */
        items.forEach(x => {
            x.routes = [{ hops: [], trs: x.trs, by: {} }];
            if (x.mode !== 'flight' || (x.via && x.via.length)) return;
            const whole = x.src === 'leg' ? x.legs[0].whole : x.trs, all = x.trs.filter(i => isFlight(F[i]) && whole.includes(i)), seen = all.filter(i => !F[i].noMap);
            const by = new Map();
            all.forEach(i => { const { hops } = stopovers(F[i], x.A, x.B, P), q = hops.map(pt).join('|'); if (seen.length && !seen.includes(i) && !by.has(q)) return; if (!by.has(q)) by.set(q, { hops, trs: [], by: {} }); const o = by.get(q); o.trs.push(i); o.by[i] = hops; });
            if (!by.size) return;
            x.routes = [...by.values()]; x.routes[0].trs.push(...x.trs.filter(i => !all.includes(i)));
            if (x.src === 'leg') { const l = [x.A, ...x.routes[0].hops, x.B]; x.legs[0].len = l.slice(1).reduce((s, q, i) => s + K().km(l[i], q), 0); }
        });
        items.sort((x, y) => y.sure - x.sure || x.off - y.off);
        /* Geschätztes folgt Eingetragenem, auch über dessen Zwischenstopps */
        items.filter(x => !x.sure && !(x.via && x.via.length)).forEach(x => {
            const y = items.find(o => o.sure && pair(o) === pair(x)), h = y ? y.routes[0].hops : [];
            if (h.length) x.routes = [{ hops: pt(y.A) === pt(x.A) ? h : h.slice().reverse(), trs: x.trs, by: {} }];
        });
        const pieces = x => x.routes.flatMap(o => {
            const l = [x.A, ...o.hops, x.B];
            return l.slice(1).map((B, i) => ({ ...x, A: l[i], B, trs: o.trs, hop: o.hops.length > 0, home: x.home && [l[i], B].includes(x.home) ? x.home : null }));
        });
        /* gleiche Strecke (hin und zurück) = eine Linie; nur Flug und Landweg stehen nebeneinander. Geschätztes folgt Eingetragenem. */
        items.flatMap(pieces).forEach(x => {
            const g = lines.find(l => pair(l) === pair(x) && (!x.sure || (l.mode === 'flight') === (x.mode === 'flight')));
            if (!g) return lines.push({ ...x, legs: x.legs.slice(), trs: x.trs.slice(), who: x.who.slice() });
            x.legs.forEach(i => { if (!g.legs.includes(i)) g.legs.push(i); }); x.trs.forEach(i => { if (!g.trs.includes(i)) g.trs.push(i); }); x.who.forEach(i => { if (!g.who.includes(i)) g.who.push(i); });
            if (g.off && !x.off) g.mode = x.mode;
            g.off = g.off && x.off; g.home = g.home || x.home; g.hop = g.hop || x.hop;
            if (!g.via && x.via) g.via = pt(g.A) === pt(x.A) ? x.via : x.via.slice().reverse();
            if (x.src === 'leg') g.src = g.src === 'man' ? 'leg' : g.src;
        });
        lines.forEach(l => { l.id = pair(l) + '|' + (l.mode === 'flight' ? 'f' : 'l'); l.km = K().km(l.A, l.B); });
        return cache = { sig, on: L.on, legs: [...legs.values()], lines, items, chains, total: L.total || 0, start: L.on ? L.start : null };
    }
    const viaOf = o => Array.isArray(o.via) ? o.via.filter(q => Array.isArray(q) && isFinite(+q[0]) && isFinite(+q[1])).map(q => [+q[0], +q[1]]) : null;

    /* ---------- Zeichnen ---------- */
    const proj = q => L.Projection.SphericalMercator.project(L.latLng(q[0], q[1])), unproj = p => { const q = L.Projection.SphericalMercator.unproject(p); return [q.lat, q.lng]; };
    /* Verlauf: Zwischenpunkte weich verbunden; Flüge ohne Zwischenpunkte als Bogen Richtung Pol; sonst gerade */
    function path(l) {
        const a = [l.A.lat, l.A.lng], b = [l.B.lat, l.B.lng];
        if (l.via && l.via.length) return smooth([a, ...l.via, b]);
        if (Math.abs(b[1] - a[1]) > 180) b[1] += b[1] < a[1] ? 360 : -360;
        if (l.mode !== 'flight') return [a, b];
        const p = proj(a), q = proj(b), dx = q.x - p.x, dy = q.y - p.y, s = (dx || dy) >= 0 ? 1 : -1, up = a[0] + b[0] >= 0 ? 1 : -1;
        const c = L.point((p.x + q.x) / 2 - dy * s * up * .16, (p.y + q.y) / 2 + dx * s * up * .16);
        return Array.from({ length: 49 }, (_, i) => { const t = i / 48, u = 1 - t; return unproj(L.point(u * u * p.x + 2 * u * t * c.x + t * t * q.x, u * u * p.y + 2 * u * t * c.y + t * t * q.y)); });
    }
    function smooth(pts) {
        const out = [];
        for (let i = 0; i < pts.length - 1; i++) {
            const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
            for (let j = 0; j < 12; j++) {
                const t = j / 12, f = n => .5 * (2 * p1[n] + (p2[n] - p0[n]) * t + (2 * p0[n] - 5 * p1[n] + 4 * p2[n] - p3[n]) * t * t + (3 * p1[n] - p0[n] - 3 * p2[n] + p3[n]) * t * t * t);
                out.push([f(0), f(1)]);
            }
        }
        return out.concat([pts[pts.length - 1]]);
    }
    /* über die Datumsgrenze: Linie auf beiden Seiten der Weltkarte zeichnen */
    const wrap = pts => { const s = pts.some(q => q[1] > 180) ? -360 : pts.some(q => q[1] < -180) ? 360 : 0; return s ? [pts, pts.map(q => [q[0], q[1] + s])] : [pts]; };
    /* zeichnet alle Linien in eine Leaflet-Karte oder -Ebene; false, wenn die Etappen (noch) keine Linien bestimmen */
    function draw(layer, P, o = {}) {
        if (!window.L || !layer || !K() || !H()) return false;
        const M = model(P);
        if (!M.on) return false;
        const edit = !!o.main && E.on, show = M.lines.filter(l => edit || !l.off), homes = new Set(), coarse = !!(window.matchMedia && matchMedia('(pointer: coarse)').matches);
        if (o.main) E.els = new Map();
        /* heller Rand unter allen Linien, damit sie sich auf jeder Karte abheben */
        show.forEach(l => { l.pts = path(l); if (!l.off) L.polyline(wrap(l.pts), { color: '#ffffff', weight: styleOf(l.mode).weight + 3, opacity: .75, interactive: false, className: 'ml-case' }).addTo(layer); });
        show.forEach(l => {
            const { inner, ...own } = styleOf(l.mode), st = l.off ? { color: '#94a3b8', weight: 2.5, opacity: .8, dashArray: '3, 7' } : { color: '#2f3a4a', opacity: 1, ...own };
            const line = L.polyline(wrap(l.pts), { ...st, interactive: false, className: l.off ? 'ml-off' : 'ml-line' }).addTo(layer);
            const rail = inner && !l.off ? L.polyline(wrap(l.pts), { color: '#ffffff', opacity: 1, ...inner, interactive: false, className: 'ml-in' }).addTo(layer) : null;
            /* breite, unsichtbare Trefferfläche */
            const hit = L.polyline(wrap(l.pts), { color: '#000', opacity: 0, weight: edit ? (coarse ? 30 : 20) : coarse ? 22 : 14, className: 'ml-hit' }).addTo(layer);
            if (edit) hit.on('click', e => { L.DomEvent.stop(e); if (!E.shape) editLine(l); });
            else hit.bindPopup(() => info(l), { maxWidth: 280, className: 'ml-pop' });
            if (o.main) E.els.set(l.id, { line, rail, l });
            if (l.home && !homes.has(l.home.name)) { homes.add(l.home.name); L.circleMarker([l.home.lat, l.home.lng], { radius: 4, color: '#2f3a4a', weight: 2, fillColor: '#ffffff', fillOpacity: 1, className: 'ml-line' }).bindTooltip(K().esc(l.home.name), { direction: 'top' }).addTo(layer); }
        });
        /* Umstiege: kleiner heller Punkt ohne Nummer mit eigenem Fenster (beim Bearbeiten nur Anzeige) */
        hopPoints(P).forEach(h => {
            const at = [h.lat, h.lng];
            L.circleMarker(at, { radius: 4, color: '#2f3a4a', weight: 2, fillColor: '#ffffff', fillOpacity: 1, className: 'ml-line', interactive: false }).addTo(layer);
            if (!edit) L.circleMarker(at, { radius: coarse ? 16 : 10, stroke: false, fillColor: '#000', fillOpacity: 0, className: 'ml-hit' }).bindPopup(h.popup, { maxWidth: 280, className: 'ml-pop' }).addTo(layer);
        });
        return true;
    }
    /* Umstiege der sichtbaren Linien, die nicht ohnehin eine Etappe sind: [{ lat, lng, name, popup }] */
    function hopPoints(P) {
        const M = K() && H() ? model(P) : { on: false }, F = flights(), out = new Map();
        if (!M.on) return [];
        M.lines.filter(l => !l.off).forEach(l => [l.A, l.B].forEach(h => { if (h.hop && !h.k) out.set(h.lat + ',' + h.lng, { lat: h.lat, lng: h.lng, name: h.name, list: new Map() }); }));
        M.items.filter(x => !x.off).forEach(x => x.routes.forEach(o => o.trs.forEach(i => (o.by[i] || []).forEach(h => { const p = out.get(h.lat + ',' + h.lng); if (p) p.list.set(i, h.time); }))));
        return [...out.values()].map(p => ({ ...p, popup: () => {
            const { esc, ic, fmt } = K();
            return `<b class="ml-t">${ic('plane')}${esc(p.name)}</b><small class="ml-s">Zwischenstopp</small><ul class="ml-rows">${[...p.list].map(([i, t]) => { const f = F[i]; return `<li>${ic('clock')}<span>${esc(t || 'ohne Uhrzeit')}<small>${esc([K().trRoute(f), fmt(f.from.date), names(flightWho(f)), f.planned ? 'offen' : f.info ? 'nur Info' : ''].filter(Boolean).join(' · '))}</small></span></li>`; }).join('')}</ul>`;
        } }));
    }
    /* Punkte außerhalb der Etappen (Heimat-Flughäfen, Umstiege), die der Kartenausschnitt mit zeigen soll */
    const homePoints = P => { const M = K() && H() ? model(P) : { on: false }; return M.on ? [...M.lines.filter(l => l.home && !l.off).map(l => l.home), ...hopPoints(P)].map(q => [q.lat, q.lng]) : []; };
    /* sichtbare Linien für Globus und Equal Earth (globe.js): Flüge ohne eigenen Verlauf nur mit Start und Ziel, der Bogen entsteht dort */
    function shapes(P) {
        const M = model(P);
        return M.lines.filter(l => !l.off).map(l => {
            const own = l.via && l.via.length;
            return { pts: own ? path(l) : [[l.A.lat, l.A.lng], [l.B.lat, l.B.lng]], arc: l.mode === 'flight' && !own, strokes: strokes(l.mode), popup: () => info(l) };
        });
    }
    /* Ablauf der Reise für „Reise abspielen“ (tour.js): je Person ihre Bewegungen der Reihe nach, Zeit t in Tagen ab Reisebeginn.
       Zeiten aus den eingetragenen Transporten, sonst mittags am Tag des Wechsels. Ausgeblendete Linien zählen mit (die Reise findet ja statt).
       { start: ISO | null, t0, t1, people: [{ id, name, color, from, at: { lat, lng, name }, moves: [{ A, B, mode, pts, arc, km, t0, t1 }] }] } */
    function tour() {
        const M = model(), F = flights(), ps = K().persons();
        const at = e => M.start && e && isDay(e.date) ? dn(e.date) - dn(M.start) + (/^\d\d?:\d\d/.test(e.time || '') ? (+e.time.split(':')[0] + e.time.split(':')[1].slice(0, 2) / 60) / 24 : .5) : null;
        const move = (A, B, mode, via, extra) => {
            const km = K().km(A, B), own = via && via.length;
            return { A, B, mode, km, arc: mode === 'flight' && !own, pts: own ? path({ A, B, via, mode }) : [[A.lat, A.lng], [B.lat, B.lng]], ...extra };
        };
        const time = (m, trs, day, end) => {
            const a = trs.length ? at(F[trs[0]].from) : null, b = trs.length ? at(F[trs[trs.length - 1]].to) : null, dur = Math.min(.9, (m.mode === 'flight' ? 1 + m.km / 800 : .3 + m.km / 70) / 24);
            /* Datum des Transports nur, wenn es zum Wechsel der Etappen passt */
            m.fixed = a != null && (day == null || (a > day - 2 && a < end + 2));
            m.t0 = m.fixed ? a : day + .5; m.t1 = Math.max(m.t0 + .02, m.fixed ? (b == null ? a + dur : Math.min(b, a + 3)) : Math.max(end + .3, day + .5 + dur));
            return m;
        };
        /* Flug mit Zwischenstopps → je Teilstrecke eine Bewegung, dazwischen Pause (stop). Umstiegszeiten wie eingetragen,
           sonst (oder wenn sie nicht zwischen Abflug und Ankunft passen) nach Entfernung verteilt. */
        const split = (m, x, trs) => {
            const o = x.routes.find(q => trs.some(i => q.by[i])) || x.routes[0], i = trs.find(i => o.by[i]), hops = m.mode !== 'flight' ? [] : i == null ? o.hops : o.by[i];
            if (!hops.length) return [m];
            const l = [m.A, ...hops, m.B], cut = [m.t0];
            const clock = m.fixed && i != null && /^\d\d?:\d\d/.test(F[i].from.time || '') && hops.every(h => (String(h.time).match(/\d\d?:\d\d/g) || []).length === 2);
            if (clock) hops.forEach(h => h.time.match(/\d\d?:\d\d/g).forEach(c => { const v = cut[cut.length - 1], q = c.split(':'), n = Math.floor(v) + (+q[0] + q[1] / 60) / 24; cut.push(n > v ? n : n + 1); }));
            if (!clock || cut[cut.length - 1] >= m.t1) {
                const km = l.slice(1).map((q, n) => K().km(l[n], q)), all = km.reduce((a, b) => a + b, 0), rest = .08, d = m.t1 - m.t0, fly = d * (1 - rest * hops.length);
                cut.length = 1; hops.forEach((h, n) => { const a = cut[cut.length - 1] + fly * km[n] / all; cut.push(a, a + d * rest); });
            }
            cut.push(m.t1);
            return l.slice(1).map((B, n) => move(l[n], B, m.mode, null, { fixed: m.fixed, t0: cut[2 * n], t1: cut[2 * n + 1], stop: n < hops.length }));
        };
        /* eigener Flug der Person, sonst irgendeiner auf diesem Weg; ausgeblendete und „nur Info“ zuletzt */
        const mine = (trs, id) => { const a = trs.filter(i => flightWho(F[i]).includes(id)), b = a.filter(i => !F[i].noMap && !F[i].info); return b.length ? b : a.length ? a : trs; };
        const byLeg = new Map(), extra = [];
        M.items.forEach(x => {
            if (x.src === 'leg') byLeg.set(x.legs[0], { x, done: new Map() });
            else if (x.src === 'tr' && at(F[x.trs[0]].from) != null) split(time(move(x.A, x.B, x.mode), x.trs, null, 0), x, x.trs).forEach(m => extra.push({ who: x.who, m }));
        });
        /* wer denselben Transport nimmt, teilt sich dieselben Bewegungen */
        const movesOf = (g, id) => {
            const o = byLeg.get(g); if (!o) return [];
            const trs = mine(g.trs, id), q = trs.join(), x = o.x;
            if (!o.done.has(q)) o.done.set(q, split(time(move(x.A, x.B, x.mode, x.via), trs, Math.min(g.a.d1, g.b.d0), g.b.d0), x, trs));
            return o.done.get(q);
        };
        /* Reihenfolge der Etappen gilt vor den Uhrzeiten: Wege ohne Zeit rücken vor den nächsten, jeder beginnt nach dem vorigen */
        const own = new Map([...M.chains.keys()].map(id => [id, []]));
        M.chains.forEach((c, id) => { for (let i = 1; i < c.length; i++) { const g = M.legs.find(x => x.a === c[i - 1] && x.b === c[i]) || M.legs.find(x => x.a.k === c[i - 1].k && x.b.k === c[i].k), l = g && g.who.includes(id) ? movesOf(g, id) : []; own.get(id).push(...l); } });
        for (let r = 0; r < 4; r++) own.forEach(l => {
            for (let i = l.length - 2; i >= 0; i--) if (!l[i].fixed && l[i].t0 >= l[i + 1].t0) { const d = Math.min(.04, l[i].t1 - l[i].t0); l[i].t0 = l[i + 1].t0 - d - .01; l[i].t1 = l[i].t0 + d; }
            for (let i = 1; i < l.length; i++) {
                const a = l[i - 1], b = l[i];
                if (a.t1 <= b.t0) continue;
                if (b.t0 - a.t0 > .02) a.t1 = b.t0; else { const d = b.t1 - b.t0; b.t0 = a.t1; b.t1 = Math.max(b.t1, b.t0 + Math.min(d, .04)); }
            }
        });
        const people = [...M.chains].map(([id, c]) => {
            const p = ps.find(x => K().pkey(x) === id) || {}, l = own.get(id).concat(extra.filter(x => x.who.includes(id)).map(x => x.m)).sort((a, b) => a.t0 - b.t0), moves = [];
            if (!c.length && !l.length) return null;
            const first = l[0] && (!c.length || l[0].t0 <= c[0].d0 + .01) ? l[0].A : { ...ptName(c[0]) };
            let pos = first, end = -Infinity;
            l.forEach(m => {
                /* Lücke im Weg (z. B. Fahrt nach Hause nicht eingetragen): kurzer Sprung davor */
                if (K().km(pos, m.A) > 1) { const z = m.t0 - .005, km = K().km(pos, m.A); moves.push(move(pos, m.A, km >= 800 ? 'flight' : 'road', null, { t0: Math.min(z - .001, Math.max(end, z - .08)), t1: z })); }
                moves.push(m); pos = m.B; end = m.t1;
            });
            return { id, name: p.name || '', color: TB.safeColor(p.color, '#2563eb'), from: Math.min(c.length ? c[0].d0 : Infinity, l.length ? l[0].t0 - .2 : Infinity), at: first, moves };
        }).filter(Boolean);
        if (!people.some(p => p.moves.length)) return null;
        return { start: M.start, dated: M.on, days: M.total, t0: Math.min(...people.map(p => p.from)), t1: Math.max(M.on ? M.total : 0, ...people.flatMap(p => p.moves.map(m => m.t1))) + .2, people };
    }
    const ptName = g => ({ lat: +g.o.lat, lng: +g.o.lng, name: g.o.name });
    /* Legende: die Linienarten, die auf der Karte vorkommen */
    function legend(P) {
        const M = K() && H() ? model(P) : { on: false };
        if (!M.on) return null;
        const seen = new Set(M.lines.filter(l => !l.off).map(l => l.mode === 'car' ? 'road' : l.mode));
        return Object.keys(STYLE).filter(m => seen.has(m)).map(m => [INK, sample(m), m === 'road' ? 'Auto / Straße' : TXT[m]]);
    }

    /* ---------- Beschreibung einer Linie ---------- */
    const nameOf = k => { const P = places(), p = P[k] || {}; return p.name || (P[baseKey(k, P)] || {}).name || k; };
    const names = ids => { const ps = K().persons(); return ids.length && ids[0] !== '*' && ids.length < ps.length ? ps.filter(p => ids.includes(K().pkey(p))).map(p => p.name).join(', ') : ''; };
    function info(l, plain) {
        const { esc, ic, fmt, kmText, travelText } = K(), rows = [], done = new Set();
        const via = f => { const s = (Array.isArray(f.stops) && isFlight(f) ? f.stops : []).map(stopOf).map(x => x.city || x.code).filter(Boolean); return s.length ? 'über ' + s.join(', ') : ''; };
        const row = (i, t, s) => rows.push(`<li>${ic(i)}<span>${esc(t)}<small>${esc(s.filter(Boolean).join(' · '))}</small></span></li>`);
        const trRow = i => { const f = flights()[i]; if (!f || done.has(i)) return; done.add(i); row(ICON[f.mode || 'flight'], K().trRoute(f) || f.label || 'Transport', [fmt(f.from.date), f.from.time, via(f), names(flightWho(f)), f.planned ? 'offen' : f.info ? 'nur Info' : '']); };
        l.legs.forEach(g => { if (g.trs.length) g.trs.filter(i => l.trs.includes(i)).forEach(trRow); else if (g.a.o) row(ICON[g.mode], `${nameOf(g.a.k)} → ${nameOf(g.b.k)}`, [g.a.to ? fmt(g.a.to) : '', g.own ? TXT[g.mode] : g.mode === 'none' ? '' : 'geschätzt', names(g.who)]); });
        l.trs.forEach(trRow);
        const t = l.mode === 'none' ? '' : ` · ${travelText(l.km, l.mode === 'road' ? 'car' : l.mode)}`;
        return `${plain ? '' : `<b class="ml-t">${ic(ICON[l.mode])}${esc(l.A.name)} – ${esc(l.B.name)}</b>`}<small class="ml-s">${esc(TXT[l.mode])} · ${kmText(Math.round(l.km))} Luftlinie${esc(t)}</small>${rows.length ? `<ul class="ml-rows">${rows.join('')}</ul>` : ''}`;
    }

    /* ---------- Linien bearbeiten (nur Admin, Schalter im Kopf der Karte; nach dem Laden immer aus) ---------- */
    const E = { on: false, from: null, shape: null, els: new Map() };
    const canLines = () => !!(K() && H() && H().role === 'admin' && !H().offline && model().on);
    const redraw = () => { if (H().redrawMap) H().redrawMap(); };
    /* Schalter und Hinweisleiste im Karten-Kopf (#mapBox) */
    function mountUi() {
        const box = document.getElementById('mapBox'), fs = document.getElementById('fs');
        if (!box || !fs || !K() || !H()) return;
        const { ic, esc } = K();
        let b = document.getElementById('mapLines'), bar = box.querySelector('.ml-bar');
        if (!canLines()) { E.on = false; if (b) b.remove(); if (bar) bar.remove(); box.classList.remove('ml-edit'); return; }
        if (!b) {
            fs.insertAdjacentHTML('beforebegin', `<button id="mapLines" type="button" class="ml-tg" title="Linien bearbeiten" aria-label="Linien auf der Karte bearbeiten">${ic('pencil')}</button>`);
            b = document.getElementById('mapLines');
            b.onclick = () => toggle(!E.on);
            box.querySelector('.mh').insertAdjacentHTML('afterend', '<div class="ml-bar" role="status" hidden></div>');
            bar = box.querySelector('.ml-bar');
            bar.addEventListener('click', e => { const x = e.target.closest('[data-ml]'); if (x) BAR[x.dataset.ml](); });
        }
        b.classList.toggle('on', E.on); b.setAttribute('aria-pressed', String(E.on)); box.classList.toggle('ml-edit', E.on);
        bar.hidden = !E.on;
        if (!E.on) return;
        bar.classList.toggle('shape', !!E.shape);
        const btn = (a, t, c = '') => `<button type="button" data-ml="${a}"${c ? ` class="${c}"` : ''}>${t}</button>`, off = model().lines.filter(l => l.off).length;
        bar.innerHTML = E.shape ? `<span>${ic('route')}Griffe ziehen, gesetzten Punkt antippen = entfernen.</span>${btn('straight', 'Zurücksetzen')}${btn('cancel', 'Abbrechen')}${btn('save', 'Speichern', 'ok')}`
            : E.from ? `<span>${ic('pin')}Start: <b>${esc(nameOf(E.from))}</b>. Jetzt den zweiten Punkt antippen.</span>${btn('cancel', 'Abbrechen')}`
            : `<span>${ic('pencil')}Linie antippen zum Bearbeiten. Neue Linie: zwei Punkte nacheinander antippen.${off ? ` Grau = ausgeblendet (${off}).` : ''}</span>${btn('done', 'Fertig', 'ok')}`;
    }
    function toggle(on) {
        endShape(); E.on = on; E.from = null;
        /* bearbeitet wird nur auf der flachen Karte */
        if (on && window.TBGlobe) TBGlobe.show('map');
        mountUi(); redraw();
        if (window.TB && TB.hint) TB.hint(on ? 'Linien bearbeiten an' : 'Linien bearbeiten aus', 'pencil');
    }
    const BAR = {
        done: () => toggle(false),
        cancel: () => { const s = E.shape; endShape(); E.from = null; mountUi(); if (s) redraw(); else mark(); },
        straight: () => { if (E.shape) { E.shape.via = []; handles(); } },
        save: () => {
            const s = E.shape; if (!s) return;
            endShape();
            patch(s.l, o => { delete o.via; }, (o, i) => { if (i || !s.via.length) return; const v = s.via.map(q => [+q[0].toFixed(4), +q[1].toFixed(4)]); o.via = baseKey(s.l.legs[0].a.k, places()) === s.l.A.k ? v : v.reverse(); });
            mountUi(); redraw();
        }
    };
    /* gewählten Startpunkt hervorheben */
    const mark = () => { if (H().markPlace) H().markPlace(E.from); };
    /* Punkt auf der Karte im Bearbeiten-Modus angetippt (trip.js) */
    function point(k) {
        if (E.shape) return;
        if (!E.from) { E.from = k; mountUi(); return mark(); }
        const a = E.from; E.from = null; mountUi(); mark();
        if (a === k) return;
        const old = model().lines.find(l => (l.A.k === a && l.B.k === k) || (l.A.k === k && l.B.k === a));
        if (old) return editLine(old);
        /* Flug mit Zwischenstopps: besteht aus Teilstrecken, das Fenster gilt für den ganzen Weg */
        const it = model().items.find(x => x.routes.some(o => o.hops.length) && ((x.A.k === a && x.B.k === k) || (x.A.k === k && x.B.k === a)));
        if (it) return editLine({ ...it, km: (it.legs[0] || {}).len || K().km(it.A, it.B), hop: true });
        const P = places(), x = P[a], y = P[k];
        if (!x || !y) return;
        const km = K().km(x, y), auto = km >= 800 ? 'flight' : 'road';
        editLine({ src: 'new', A: { k: a, lat: +x.lat, lng: +x.lng, name: x.name }, B: { k, lat: +y.lat, lng: +y.lng, name: y.name }, mode: auto, km, legs: [{ a: { k: a }, b: { k }, own: '', auto, trs: [] }], trs: [], who: [], off: false });
    }
    /* Anpassungen speichern: clean(o) für jeden Weg der Linie, dann set(o, Nummer); leere Einträge fallen weg */
    function patch(l, clean, set, more = [], extra) {
        K().commit(['places', ...more], () => {
            const P = places();
            l.legs.forEach((g, i) => {
                const p = P[g.a.k]; if (!p) return;
                const all = { ...(p.lines || {}) }, o = { ...(all[g.b.k] || {}) };
                clean(o); set(o, i);
                if (Object.keys(o).length) all[g.b.k] = o; else delete all[g.b.k];
                if (Object.keys(all).length) p.lines = all; else delete p.lines;
            });
            if (extra) extra();
        });
    }
    function setMode(l, v) {
        patch(l, () => {}, o => { if (v) o.mode = v; else delete o.mode; if (l.src === 'new') o.on = true; }, [], () => {
            /* ältere Angabe places[a].next geht in lines auf */
            l.legs.forEach(g => { const p = places()[g.a.k]; if (p && p.next && g.a.p && g.own === p.next) delete p.next; });
        });
    }
    /* Aus-/Einblenden: hängt ein Transport nur an dieser Linie, gilt derselbe Schalter wie im Transport (noMap) */
    function setOff(l, off) {
        const M = model(), only = l.trs.filter(i => !M.legs.some(g => g.trs.includes(i) && !l.legs.some(x => x.a.k === g.a.k && x.b.k === g.b.k)));
        /* „nur Info“ bleibt aus, wenn der eigentliche Flug wieder erscheint (er kann über andere Umstiege führen) */
        const real = l.trs.filter(i => !flights()[i].info), more = off ? only : real.length ? real : l.trs;
        patch(l, () => {}, (o, n) => { const t = l.legs[n].trs.filter(i => l.trs.includes(i)); if (off && !(t.length && t.every(i => only.includes(i)))) o.off = true; else delete o.off; }, more.length ? ['flights'] : [],
            () => more.forEach(i => { const f = flights()[i]; if (off) f.noMap = true; else delete f.noMap; }));
    }
    const PICK = [['', 'Automatisch', 'route'], ['car', 'Auto', 'car'], ['train', 'Zug', 'train'], ['bus', 'Bus', 'bus'], ['ferry', 'Fähre', 'ship'], ['flight', 'Flug', 'plane'], ['walk', 'Zu Fuß', 'walk'], ['none', 'Weg offen', 'more']];
    /* Fenster einer Linie; map = aus der Karte geöffnet (Verlauf, Ausblenden), sonst aus dem Etappen-Zeitstrahl */
    function editLine(l, fromStops) {
        const { esc, ic, kmText, travelText, sheet, editable } = K();
        if (!editable()) return;
        const isNew = l.src === 'new', own = l.legs.length ? l.legs.map(g => g.own).find(Boolean) || '' : null, close = () => K().dlg.close();
        const sub = v => v === '' ? `${TXT[(l.legs[0] || {}).auto] || ''}${l.trs.length ? ' (Transport)' : ''}` : v === 'none' ? 'gepunktet, ohne Zeit' : `${kmText(Math.round(l.km))} · ${travelText(l.km, v)}`;
        const tr = l.trs.length ? l.trs.map(i => `<button type="button" class="btn-action" data-pl="tr-edit" data-i="${i}">${ic(ICON[(flights()[i] || {}).mode || 'flight'])}${l.trs.length > 1 ? esc(K().trRoute(flights()[i])) + ' öffnen' : 'Transport öffnen'}</button>`).join('') : '';
        sheet({
            title: isNew ? 'Neue Linie' : `${l.A.name} – ${l.B.name}`,
            body: `<div class="ml-info">${isNew ? `<b>${esc(l.A.name)} – ${esc(l.B.name)}</b><small class="ml-s">Verkehrsmittel wählen, dann erscheint die Linie auf der Karte.</small>` : info(l, true)}</div>
                ${isNew ? '' : `<button type="button" class="ml-vis" role="switch" aria-checked="${!l.off}"><span><b>Auf der Karte anzeigen</b>${l.trs.length ? '<small>Gilt auch für das Häkchen im Transport</small>' : ''}</span><i></i></button>`}
                ${l.hop ? '<p class="note">Flug mit Zwischenstopp: Änderungen gelten für die ganze Strecke. Die Umstiege stehen im Transport.</p>' : ''}${own == null ? '<p class="note">Das Verkehrsmittel kommt aus dem Transport.</p>' : `<div class="pl-legpick">${PICK.map(([v, t, i]) => `<button type="button" class="pl-legpick-btn${v === own && !isNew ? ' on' : ''}" data-v="${v}" aria-pressed="${v === own && !isNew}">${ic(i)}<span><b>${t}</b><small>${esc(sub(v))}</small></span>${v === own && !isNew ? ic('check') : ''}</button>`).join('')}</div>`}
                <div class="ml-acts">${tr}${!isNew && !fromStops && l.legs.length && !l.off && !l.hop ? `<button type="button" class="btn-action" data-shape>${ic('route')}Verlauf anpassen</button>` : ''}${l.src === 'man' ? `<button type="button" class="btn-action danger" data-del>${ic('trash')}Linie löschen</button>` : ''}</div>
                ${fromStops ? '<p class="note pl-legpick-note">Gebuchte Transporte trägst du über das „+“ zwischen den Etappen ein.</p>' : ''}`,
            onOpen: f => {
                f.querySelector('.pl-save').hidden = true;
                f.querySelectorAll('[data-v]').forEach(b => b.onclick = () => { close(); if (isNew || b.dataset.v !== own) setMode(l, b.dataset.v); });
                const vis = f.querySelector('.ml-vis'); if (vis) vis.onclick = () => { vis.setAttribute('aria-checked', String(!!l.off)); close(); setOff(l, !l.off); };
                const sh = f.querySelector('[data-shape]'); if (sh) sh.onclick = () => { close(); startShape(l); };
                const del = f.querySelector('[data-del]'); if (del) del.onclick = () => { close(); patch(l, o => { Object.keys(o).forEach(k => delete o[k]); }, () => {}); };
            },
            done: () => true
        });
    }
    /* Verlauf: Griffe auf der Linie. Kleine Griffe in der Mitte fügen einen Punkt ein, große verschieben ihn. */
    function startShape(l) {
        const map = H().map && H().map(); if (!map) return;
        E.shape = { l, via: (l.via || []).map(q => q.slice()), layer: L.layerGroup().addTo(map), map };
        mountUi(); handles();
    }
    function endShape() { if (E.shape) { E.shape.layer.remove(); E.shape = null; } }
    function handles() {
        const s = E.shape, el = E.els.get(s.l.id), a = [s.l.A.lat, s.l.A.lng], b = [s.l.B.lat, s.l.B.lng];
        const line = () => { const pts = path({ ...s.l, via: s.via }); if (el) [el.line, el.rail].forEach(x => x && x.setLatLngs(wrap(pts))); s.pre.setLatLngs(pts); };
        s.layer.clearLayers();
        s.pre = L.polyline([], { color: '#2563eb', weight: 5, opacity: .35, interactive: false }).addTo(s.layer);
        line();
        const icon = c => L.divIcon({ className: 'ml-h ' + c, html: '<i></i>', iconSize: [36, 36], iconAnchor: [18, 18] });
        const mk = (q, c, i, title) => {
            const m = L.marker(q, { draggable: true, icon: icon(c), title, zIndexOffset: 2000 }).addTo(s.layer);
            let j = i;
            m.on('dragstart', () => { if (c === 'add') s.via.splice(i, 0, q.slice()); });
            m.on('drag', () => { const p = m.getLatLng(); s.via[j] = [p.lat, p.lng]; line(); });
            m.on('dragend', handles);
            if (c === 'pt') m.on('click', () => { s.via.splice(i, 1); handles(); });
        };
        const pts = [a, ...s.via, b];
        if (s.via.length < 12) for (let i = 1; i < pts.length; i++) mk(s.via.length || s.l.mode !== 'flight' ? [(pts[i - 1][0] + pts[i][0]) / 2, (pts[i - 1][1] + pts[i][1]) / 2] : path(s.l)[24], 'add', i - 1, 'Ziehen, um den Verlauf zu ändern');
        s.via.forEach((q, i) => mk(q, 'pt', i, 'Ziehen zum Verschieben, antippen zum Entfernen'));
    }

    /* ---------- Etappen-Zeitstrahl und Transport-Formular ---------- */
    /* Wege ab einer Etappe (planner.js: Pille mit Verkehrsmittel, km und Zeit) */
    const nexts = (k, P) => model(P).legs.filter(g => g.a.k === k && g.km >= .3);
    function editLeg(a, b) {
        const M = model(), g = M.legs.find(x => x.a.k === a && x.b.k === b);
        if (!g) return;
        editLine({ src: 'leg', A: { k: a, name: nameOf(a) }, B: { k: b, name: nameOf(b) }, mode: g.mode, km: g.len || g.km, legs: [g], trs: g.trs, who: g.who, off: g.off }, true);
    }
    /* Luftlinie aller Wege (jeder Weg einmal, auch wenn mehrere ihn gemeinsam gehen) */
    const totalKm = P => Math.round(model(P).legs.reduce((s, g) => s + (g.len || g.km), 0));
    /* Klartext für das Häkchen im Transport: welche Linie entsteht bzw. warum keine */
    function explain(f, idx) {
        const F = flights().slice(), i = idx != null && idx >= 0 ? idx : F.length, keep = cache;
        F[i] = { ...f, noMap: undefined };
        const M = model(places(), F); cache = keep;
        if (!M.on) return '';
        const l = M.lines.find(x => x.trs.includes(i));
        if (l) { const g = l.legs.filter(x => x.trs.includes(i)), a = g[0] && nameOf(g[0].a.k), b = g[0] && nameOf(g[g.length - 1].b.k); 
            const x = M.items.find(o => o.trs.includes(i)), S = x.mode === 'flight' && !(x.via && x.via.length) ? stopovers(F[i], x.A, x.B, places()) : { hops: [], miss: [] };
            const way = (g[0] ? [a, b] : [x.A.name, x.B.name]); way.splice(1, 0, ...S.hops.map(h => h.name));
            return `Linie: ${way.join(' → ')}${S.miss.length ? `. Zwischenstopp „${S.miss.join('“, „')}“ nicht gefunden, bitte mit Flughafen-Kürzel eintragen (z. B. IST).` : ''}`; }
        if (M.legs.some(g => g.trs.includes(i))) return 'Start und Ziel liegen zu nah beieinander für eine Linie.';
        const P = places(), un = e => !Object.values(P).some(p => K().endScore(e, p)) && !homeAirport(e), t = e => e.city || e.code || '?';
        const bad = [f.from, f.to].filter(e => e && (e.city || e.code) && un(e)).map(t);
        return bad.length ? `Keine Linie: „${bad.join('“ und „')}“ passt zu keiner Etappe. Name wie bei der Etappe oder Flughafen-Kürzel eintragen.` : 'Keine Linie: Start und Ziel sind derselbe Ort oder noch nicht eingetragen.';
    }
    /* Häkchen „Linie auf der Karte“ wieder gesetzt: einzeln ausgeblendete Wege dieses Transports ebenfalls zeigen */
    const hasOff = () => Object.values(places()).some(p => p && p.lines && Object.values(p.lines).some(o => o && o.off));
    function unhide(f) {
        const i = flights().indexOf(f);
        model().legs.filter(g => g.trs.includes(i)).forEach(g => { const p = places()[g.a.k], o = p.lines && p.lines[g.b.k]; if (o && o.off) { delete o.off; if (!Object.keys(o).length) delete p.lines[g.b.k]; if (!Object.keys(p.lines).length) delete p.lines; } });
    }
    /* Etappe gelöscht: Verweise anderer Etappen auf sie entfernen */
    function forget(P, keys) { Object.values(P).forEach(p => { if (p && p.lines) { keys.forEach(k => delete p.lines[k]); if (!Object.keys(p.lines).length) delete p.lines; } }); }

    window.TBLines = { model, reset: () => { cache = null; }, draw, homePoints, hopPoints, shapes, path, tour, legend, mountUi, point, editing: () => E.on, picked: () => E.from, nexts, editLeg, totalKm, explain, hasOff, unhide, forget, strokes, STYLE, ICON, TXT };
})();
