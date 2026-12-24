/* TravelBase – Reise abspielen (window.TBTour, Teil von Globus und Equal Earth in globe.js)

   Fährt die Reise in zeitlicher Reihenfolge ab: Jede Person ist ein Punkt in ihrer Farbe, wer zusammen reist, teilt sich einen Punkt.
   Die Kamera folgt dem Geschehen: nah an den Etappen, bei weiten Wegen so weit weg, dass Start und Ziel zu sehen sind.
   Daten: TBLines.tour(), Zeit t in Tagen. Der „Film“ rechnet sie um: Wege dauern je nach Entfernung 0,5 bis 4,5 Sekunden, Aufenthalte
   je nach Nächten 0,3 bis 1,5 Sekunden. Alles hängt nur von der Stelle im Film ab, deshalb lässt sich frei vor- und zurückspulen.

   TBTour.attach(G) → { on, open, close, toggle, hold, reload, camera, trail, marks }   G = Zugriff auf die Zeichenfläche (globe.js) */
(function () {
    'use strict';
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), mix = (a, b, f) => a + (b - a) * f, ease = f => f * f * (3 - 2 * f);
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
    const ic = n => window.tbIcon ? tbIcon(n) : '';
    const GO = { flight: 'Flug nach', train: 'Zug nach', bus: 'Bus nach', ferry: 'Fähre nach', walk: 'Zu Fuß nach', car: 'Fahrt nach', road: 'Fahrt nach', none: 'Weiter nach' };
    /* „Flughafen Bangkok (BKK)“ → „Bangkok (BKK)“: spart Platz, das Symbol zeigt den Flug */
    const short = o => String(o.name || '').replace(/^Flughafen\s+(?=\S)/, '');
    const SPEEDS = [1, 2, .5], LONGEST = 100, END = 2.6, SOFT = 1, NEAR = .035, KM = 6371;

    function attach(G) {
        let T = null, film = null, box = null, layer = null, pos = 0, run = false, raf = 0, last = 0, speed = 1, follow = '', free = false, from = null, slow = 0, seen = '', tall = 0, wrote = 0;

        /* ---------- Film: Abschnitte { a, b (Tage), f, len (Sekunden), shot } ---------- */
        const length = m => m.km < 5 ? .45 : .8 + 3.7 * Math.sqrt(Math.min(1, m.km / 9000));
        /* Stand einer Person zur Zeit t: letzte begonnene Bewegung zählt */
        function state(p, t) {
            let m = null;
            for (const x of p.moves) { if (x.t0 > t) break; m = x; }
            if (!m) return { p, there: t >= p.from, at: p.at };
            return t < m.t1 ? { p, there: true, m, f: ease((t - m.t0) / (m.t1 - m.t0)), at: m.B } : { p, there: true, at: m.B, last: m };
        }
        const rad = (a, b) => d3.geoDistance([a.lng, a.lat], [b.lng, b.lat]);
        /* Bildausschnitt um mehrere Orte: Mitte zwischen den beiden entferntesten und Radius */
        function around(list) {
            const q = list.map(o => [o.lng, o.lat]), far = o => q.reduce((m, x) => d3.geoDistance(x, o) > d3.geoDistance(m, o) ? x : m, q[0]);
            const a = far(q[0]), b = far(a), c = d3.geoInterpolate(a, b)(.5);
            return { c, r: Math.max(NEAR, ...q.map(x => d3.geoDistance(x, c))) };
        }
        function build() {
            T = G.data();
            if (!T) return false;
            const marks = new Set([T.t0, T.t1]);
            T.people.forEach(p => p.moves.forEach(m => { marks.add(m.t0); marks.add(m.t1); }));
            const ts = [...marks].filter(t => t >= T.t0 && t <= T.t1).sort((a, b) => a - b), parts = [];
            for (let i = 1; i < ts.length; i++) {
                const a = ts[i - 1], b = ts[i];
                if (b - a < 1e-6) continue;
                const st = T.people.map(p => state(p, (a + b) / 2)), go = st.filter(s => s.m);
                parts.push({ a, b, go: go.length > 0, len: go.length ? Math.max(...go.map(s => length(s.m) * (b - a) / (s.m.t1 - s.m.t0))) : clamp(.15 + .3 * (b - a), st.some(s => s.last && s.last.stop) ? .7 : .3, 1.5) });
            }
            const sum = parts.reduce((s, x) => s + x.len, 0), k = Math.min(1, LONGEST / sum);
            let f = 0; parts.forEach(x => { x.len *= k; x.f = f; f += x.len; });
            film = { parts, end: f, len: f + END, all: around(T.people.flatMap(p => [p.at, ...p.moves.map(m => m.B)])) };
            shots();
            return true;
        }
        /* Kamera je Abschnitt: sind Leute unterwegs, zeigt sie deren Wege, sonst bleibt sie dort, wo zuletzt jemand ankam */
        function shots() {
            const list = T.people.filter(p => !follow || p.id === follow), n = film.parts.length;
            let was = null;
            film.parts.forEach((x, i) => {
                const t = (x.a + x.b) / 2, st = list.map(p => state(p, t)), go = st.filter(s => s.m);
                if (go.length) { x.shot = around(go.flatMap(s => [s.m.A, s.m.B])); was = go[0].m.B; x.who = go; }
                else {
                    const s = st.filter(o => o.there).sort((a, b) => (b.last ? b.last.t1 : 0) - (a.last ? a.last.t1 : 0))[0] || st[0], here = was || s.at;
                    /* Umgebung passend zu den nächsten Wegen, damit die Kamera bei kurzen Strecken ruhig bleibt */
                    const next = s.p.moves.find(m => m.t0 >= t), d = Math.min(...[s.last, next].filter(Boolean).map(m => m.km > 5 ? m.km / KM : .05), .08);
                    /* Umstieg: nicht heranzoomen, sondern schon den Weiterflug zeigen */
                    x.shot = s.last && s.last.stop && next ? around([here, next.B]) : { c: [here.lng, here.lat], r: clamp(d * .7, NEAR, .06) };
                    x.who = st.filter(o => o.there && rad(o.at, here) < .002); if (!x.who.length) x.who = [s];
                }
            });
            if (n) film.first = film.parts[0].shot;
        }
        const partAt = f => { const l = film.parts; let i = 0, j = l.length - 1; while (i < j) { const m = (i + j + 1) >> 1; if (l[m].f <= f) i = m; else j = m - 1; } return l[i]; };
        const timeAt = f => { const x = partAt(f); return mix(x.a, x.b, clamp((f - x.f) / x.len, 0, 1)); };
                /* Mittel mehrerer Ausschnitte; der nähere bestimmt die Mitte stärker, sonst verlässt der Punkt beim Herauszoomen das Bild */
        function blend(list) {
            const v = [0, 0, 0], D = Math.PI / 180; let w = 0, lr = 0;
            list.forEach(([s, g]) => { w += g; lr += g * Math.log(s.r); });
            list.forEach(([s, g]) => { const k = g / Math.sqrt(s.r), c = Math.cos(s.c[1] * D); v[0] += k * c * Math.cos(s.c[0] * D); v[1] += k * c * Math.sin(s.c[0] * D); v[2] += k * Math.sin(s.c[1] * D); });
            const c = [Math.atan2(v[1], v[0]) / D, Math.atan2(v[2], Math.hypot(v[0], v[1])) / D];
            /* Wechsel zwischen weit entfernten Orten: zwischendurch herauszoomen, statt nah über leeres Meer zu fahren */
            let far = 0, sum = 0; list.forEach(([s, g]) => { const k = g / Math.sqrt(s.r); sum += k; far += k * d3.geoDistance(s.c, c) ** 2; });
            return { c, r: Math.max(Math.exp(lr / w), Math.min(1.3, 1.15 * Math.sqrt(far / sum))) };
        }
        /* Kamerafahrt: gleitendes Mittel über SOFT Sekunden vor und nach der Stelle. Jeder Abschnitt zählt mit seinem genauen Anteil
           (Fläche unter der Glockenkurve), einzelne Stichproben würden die Kamera in Stufen springen lassen. */
        const share = u => { const x = clamp(u / SOFT, -1, 1); return (x + 1) / 2 + Math.sin(Math.PI * x) / (2 * Math.PI); };
        function camAt(f) {
            const l = [], add = (s, a, b) => { const g = share(b - f) - share(a - f); if (g > 1e-9) l.push([s, g]); };
            film.parts.forEach((x, i) => { if (x.f + x.len > f - SOFT && x.f < f + SOFT || !i) add(x.shot, i ? x.f : -Infinity, x.f + x.len); });
            add(film.all, film.end, Infinity);
            return blend(l);
        }
        /* Platz ohne Leiste unten und Umschalter oben */
        const room = () => { const { W, H } = G.size(), b = tall ? tall + 16 : 0, t = 56; return { W, H, h: Math.max(120, H - b - t), lift: (b - t) / 2 }; };
        const PAD = .74;
        function toS(s) {
            const { W, H, h, lift } = room(), half = Math.min(W, h) / 2 * PAD;
            if (G.view() === 'globe') { G.lift = lift; return { c: s.c, z: clamp(half / (Math.min(W, H) * .45 * Math.sin(Math.min(1.3, s.r))), h / H * .95, G.max), ox: 0, oy: 0 }; }
            G.lift = 0;
            const p = G.flat(), xy = p(s.c), z = clamp(half / (p.scale() * s.r), 1, G.max);
            return { c: s.c, z, ox: (W / 2 - xy[0]) * z, oy: (H / 2 - xy[1]) * z - lift };
        }
        /* aktueller Ausschnitt der Karte in derselben Form (für den weichen Einstieg) */
        function fromS() {
            const { W, H } = G.size(), S = G.S, half = Math.min(W, H) / 2 * PAD;
            if (G.view() === 'globe') return { c: S.c, r: Math.asin(clamp(half / (Math.min(W, H) * .45 * S.z), .01, .96)) };
            const p = G.flat(), c = p.invert([W / 2 - S.ox / S.z, H / 2 - S.oy / S.z]);
            return { c: c && isFinite(c[0]) ? c : S.c, r: clamp(half / (p.scale() * S.z), .01, 2.5) };
        }
        function camera() {
            if (free) return;
            let s = camAt(pos);
            if (from) { const f = ease(clamp((performance.now() - from.t) / 900, 0, 1)); if (f < 1) s = blend([[from.s, 1 - f], [s, f]]); else from = null; }
            G.S = toS(s);
        }

        /* ---------- Zeichnen (ruft globe.js bei jedem Bild) ---------- */
        /* gefahrene Strecke: jede Bewegung einmal, auch wenn mehrere mitfahren */
        function trail() {
            const t = timeAt(pos), done = new Set(), out = [];
            T.people.forEach(p => { if (!follow || p.id === follow) p.moves.forEach(m => {
                /* hin und zurück auf derselben Strecke = eine Linie */
                const go = t < m.t1, id = [[m.A.lat, m.A.lng].join(), [m.B.lat, m.B.lng].join()].sort().join('|') + m.mode + (go ? m.t0.toFixed(2) : '');
                if (m.t0 > t || done.has(id)) return;
                done.add(id); out.push([m, G.trace(m, go ? Math.max(.001, ease((t - m.t0) / (m.t1 - m.t0))) : 1)]);
            }); });
            out.forEach(([m, r]) => G.stroke(r, G.casing(), TBLines.strokes(m.mode)[0].weight + 3));
            out.forEach(([m, r]) => TBLines.strokes(m.mode).forEach(s => G.stroke(r, G.plain(s.stroke), s.weight + .4, G.dashOf(s), 0, s.alpha, s.cap)));
        }
        /* Reisende: nahe beieinander = ein gemeinsamer Punkt mit allen Farben; unterwegs mit Symbol des Verkehrsmittels */
        function marks() {
            const t = timeAt(pos), groups = [];
            T.people.forEach(p => {
                const s = state(p, t); if (!s.there) return;
                const o = s.m ? G.along(s.m, s.f) : { q: [s.at.lng, s.at.lat], up: 1 }, xy = G.spot(o.q, o.up); if (!xy) return;
                const g = groups.find(g => Math.hypot(g.xy[0] - xy[0], g.xy[1] - xy[1]) < 20);
                if (!g) groups.push({ xy, list: [p], mode: s.m && s.m.mode, on: p.id === follow });
                else { g.list.push(p); if (s.m && !g.mode) { g.mode = s.m.mode; g.xy = xy; } if (p.id === follow) g.on = true; }
            });
            while (layer.children.length < groups.length) layer.appendChild(document.createElement('span'));
            [...layer.children].forEach((el, i) => {
                const g = groups[i]; el.hidden = !g; if (!g) return;
                const cs = g.list.map(p => p.color), key = cs + '|' + g.mode + '|' + (follow && !g.on);
                if (el.dataset.k !== key) {
                    el.dataset.k = key; el.className = 'gl-me' + (g.mode ? ' go' : '') + (follow && !g.on ? ' dim' : '');
                    el.style.background = cs.length > 1 ? `conic-gradient(${cs.map((c, j) => `${c} ${j / cs.length * 360}deg ${(j + 1) / cs.length * 360}deg`).join(', ')})` : cs[0];
                    el.innerHTML = g.mode && g.mode !== 'none' ? ic(TBLines.ICON[g.mode]) : esc(g.list.length === 1 ? (g.list[0].name || '').slice(0, 1) : '');
                }
                el.style.transform = `translate(${g.xy[0].toFixed(1)}px, ${g.xy[1].toFixed(1)}px)`;
            });
            /* Text und Regler höchstens zehnmal pro Sekunde, das spart Layout-Arbeit */
            const now = performance.now();
            if (!run || !seen || now - wrote > 100) { wrote = now; text(t); }
        }
        /* Leiste: Datum, was gerade passiert, wo jede Person ist */
        function text(t) {
            const x = partAt(pos), end = pos >= film.end, who = x.who, s = who[0], day = Math.floor(t + 1e-6);
            const iso = T.start ? new Date(Date.parse(T.start + 'T00:00:00Z') + day * 864e5).toISOString().slice(0, 10) : '';
            const what = end ? 'Reise zu Ende' : s.m ? `${GO[s.m.mode] || 'Weiter nach'} ${short(s.m.B)}` : s.last && s.last.stop ? `Umstieg in ${short(s.at)}` : short(s.at), icon = end ? 'check' : s.m ? TBLines.ICON[s.m.mode] : 'pin';
            const when = [iso ? TBPlanner._k.fmt(iso) : '', T.dated && T.days ? `Tag ${clamp(day + 1, 1, T.days + 1)} von ${T.days + 1}` : ''].filter(Boolean).join(' · ');
            const at = T.people.map(p => { const o = state(p, t); return !o.there ? 'später' : o.m ? '→ ' + short(o.m.B) : short(o.at); });
            const key = [what, icon, when, at, run, follow, speed].join('|');
            box.querySelector('input').value = String(Math.round(pos / film.len * 1000));
            if (key === seen) return; seen = key;
            box.querySelector('.gl-t-what').innerHTML = ic(icon) + `<span>${esc(what)}</span>`;
            box.querySelector('.gl-t-when').textContent = when;
            box.querySelectorAll('.gl-t-p').forEach((b, i) => { b.querySelector('small').textContent = at[i]; b.classList.toggle('off', at[i] === 'später'); b.classList.toggle('on', follow === T.people[i].id); b.setAttribute('aria-pressed', String(follow === T.people[i].id)); });
            const p = box.querySelector('[data-t=play]'); p.innerHTML = ic(run ? 'pause' : 'play'); p.title = run ? 'Anhalten' : 'Abspielen'; p.setAttribute('aria-label', p.title);
            box.querySelector('[data-t=speed]').textContent = String(speed).replace('.', ',') + '×';
        }

        /* ---------- Ablauf ---------- */
        let beat = 0, late = 0;
        function frame(now) {
            raf = 0;
            if (!film) return;
            const dt = Math.min(.1, (now - last) / 1000); last = now;
            if (run) { pos = Math.min(film.len, pos + dt * speed); if (pos >= film.len) run = false; }
            /* schafft das Gerät keine 30 Bilder pro Sekunde, wird während der Bewegung etwas gröber gezeichnet (bleibt so, damit nichts flackert) */
            const moving = run || !!from;
            if (moving && beat) { late = clamp(late + (now - beat > 34 ? 1 : -.3), 0, 12); if (late >= 12 && slow < 2) { slow++; late = 0; } }
            beat = moving ? now : 0;
            G.draw(moving ? [2, 1.5, 1][slow] : 2);
            if (run || from) tick(); else seen || text(timeAt(pos));
        }
        const tick = () => { if (!raf) raf = requestAnimationFrame(frame); };
        const soft = () => { from = { s: fromS(), t: performance.now() }; };
        function play(on) { if (on && pos >= film.len - .01) pos = 0; if (on) { soft(); free = false; last = performance.now(); } run = on; seen = ''; tick(); }
        function panel() {
            box = document.createElement('div'); box.className = 'gl-tour'; box.setAttribute('role', 'group'); box.setAttribute('aria-label', 'Reise abspielen');
            const many = T.people.length > 1;
            box.innerHTML = `<div class="gl-t-top"><div><b class="gl-t-what"></b><small class="gl-t-when"></small></div><button type="button" data-t="close" title="Schließen" aria-label="Schließen">${ic('x')}</button></div>
                <div class="gl-t-bar"><button type="button" data-t="play"></button><input type="range" min="0" max="1000" step="1" value="0" aria-label="Stelle der Reise"><button type="button" data-t="speed" title="Geschwindigkeit" aria-label="Geschwindigkeit ändern"></button></div>
                ${many ? `<div class="gl-t-ps">${T.people.map((p, i) => `<button type="button" class="gl-t-p" data-p="${i}" title="Nur ${esc(p.name)} folgen"><i style="background:${p.color}"></i><span>${esc(p.name)}<small></small></span></button>`).join('')}</div>` : ''}`;
            layer = document.createElement('div'); layer.className = 'gl-mes'; layer.setAttribute('aria-hidden', 'true');
            G.wrap.append(layer, box);
            tall = box.offsetHeight;
            if (window.ResizeObserver) new ResizeObserver(() => { if (box) tall = box.offsetHeight; }).observe(box);
            box.addEventListener('click', e => {
                const b = e.target.closest('button'); if (!b) return;
                if (b.dataset.p) {
                    const id = T.people[+b.dataset.p].id; follow = follow === id ? '' : id;
                    /* wer später dazukommt: gleich zu ihrem Beginn springen */
                    if (follow && timeAt(pos) < T.people[+b.dataset.p].from) { const x = film.parts.find(q => q.b > T.people[+b.dataset.p].from) || film.parts[0]; pos = x.f + .01; }
                    soft(); free = false; shots(); seen = '';
                    return tick();
                }
                if (b.dataset.t === 'close') return close();
                if (b.dataset.t === 'play') return play(!run);
                speed = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length]; seen = ''; tick();
            });
            box.querySelector('input').addEventListener('input', e => { run = false; free = false; from = null; pos = +e.target.value / 1000 * film.len; seen = ''; tick(); });
        }
        function open() {
            if (film || !build()) return;
            follow = ''; pos = 0; speed = 1; free = false; slow = 0; seen = '';
            soft(); panel(); G.box.classList.add('gl-touring'); play(true);
            box.querySelector('[data-t=play]').focus({ preventScroll: true });
        }
        function close(quiet) {
            if (!film) return;
            cancelAnimationFrame(raf); raf = 0; run = false; film = null; from = null;
            G.lift = 0; box.remove(); layer.remove(); box = layer = null; G.box.classList.remove('gl-touring');
            if (!quiet) G.done();
        }
        return {
            on: () => !!film, open, close, camera, trail, marks, toggle: () => play(!run),
            /* Karte von Hand verschoben: anhalten, „Abspielen“ führt die Kamera wieder zurück */
            hold: () => { if (free && !run) return; run = false; free = true; from = null; seen = ''; },
            /* Reise wurde geändert, während sie läuft */
            reload: () => { const f = pos / film.len, keep = film; if (!build()) { film = keep; return close(); } pos = f * film.len; if (!T.people.some(p => p.id === follow)) follow = ''; box.remove(); layer.remove(); panel(); seen = ''; tick(); }
        };
    }
    window.TBTour = { attach };
})();
