/* TravelBase – Karte „Heute“ (window.TBToday)
   Steht am Handy oben auf der Start-Übersicht, ab 768 px oben in der Route (beide Stellen: <div data-today>, gezeichnet von trip-mobile.js).
   Drei Zustände:
   - vor der Reise (ab 90 Tagen vorher): „Vorbereitung“ – offene To-Dos, Packliste, fehlende Unterkünfte, offene Buchungen, Storno-Fristen, erster Transport
   - unterwegs: der Tag mit Ort, Wetter, Transporten, Unterkunft, Buchungen, gewählten Ideen, Notiz und dem nächsten Schritt; ‹ › blättert durch die Tage
   - danach: offener Ausgleich der Ausgaben
   Daten: TBPlanner.dayFacts(iso) (planner.js), Listen über TBTrip/TBPack/TBBudget. Wetter: Open-Meteo (nur Koordinaten der Etappe,
   Vorhersage bis 16 Tage), je Ort 3 Std. in localStorage „tb_wx_<Ort>“, damit es auch offline steht. */
(function () {
    'use strict';
    const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const ic = n => window.tbIcon ? tbIcon(n) : '';
    const dn = iso => Math.round(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 864e5);
    const isoOf = n => new Date(n * 864e5).toISOString().slice(0, 10);
    const WD = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
    const fmt = iso => iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}. (${WD[new Date(iso + 'T12:00:00Z').getUTCDay()]})` : '';
    const n1 = (n, a, b) => `${n} ${n === 1 ? a : b}`;
    const PREP_DAYS = 90, WX_TTL = 3 * 3600e3;
    let H = null, day = null;

    const PL = () => window.TBPlanner && TBPlanner.ready && TBPlanner.dayFacts ? TBPlanner : null;
    const phase = () => {
        const m = H && H.meta() || {};
        if (!H || !m.start || !PL()) return '';
        const end = m.end || m.start;
        if (H.today > end) return 'after';
        return H.today >= m.start ? 'on' : dn(m.start) - dn(H.today) <= PREP_DAYS && !H.maybe ? 'before' : '';
    };

    /* ---------- Wetter ---------- */
    const WX = c => c <= 1 ? ['sun', 'sonnig'] : c === 2 ? ['cloudSun', 'teils bewölkt'] : c === 3 ? ['cloud', 'bedeckt'] : c <= 48 ? ['cloud', 'Nebel'] : c <= 57 ? ['rain', 'Niesel'] : (c >= 71 && c <= 77) || c === 85 || c === 86 ? ['snow', 'Schnee'] : c >= 95 ? ['storm', 'Gewitter'] : ['rain', c >= 80 ? 'Schauer' : 'Regen'];
    const wxKey = p => `tb_wx_${p.lat.toFixed(2)}_${p.lng.toFixed(2)}`;
    const asked = {};
    function weather(p, iso) {
        const off = dn(iso) - dn(H.now);
        if (!isFinite(p.lat) || !isFinite(p.lng) || off < 0 || off > 15) return null;
        let c = null;
        try { c = JSON.parse(localStorage.getItem(wxKey(p))); } catch (e) {}
        if ((!c || Date.now() - c.at > WX_TTL) && navigator.onLine && !(asked[wxKey(p)] > Date.now() - 6e5)) {
            asked[wxKey(p)] = Date.now();
            fetch(`https://api.open-meteo.com/v1/forecast?latitude=${p.lat.toFixed(2)}&longitude=${p.lng.toFixed(2)}&timezone=auto&forecast_days=16&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max`)
                .then(r => r.ok ? r.json() : null).then(j => {
                    if (!j || !j.daily || !Array.isArray(j.daily.time)) return;
                    try {
                        Object.keys(localStorage).filter(k => k.startsWith('tb_wx_')).forEach(k => { try { if (Date.now() - JSON.parse(localStorage.getItem(k)).at > 16 * 864e5) localStorage.removeItem(k); } catch (e) { localStorage.removeItem(k); } });
                        localStorage.setItem(wxKey(p), JSON.stringify({ at: Date.now(), d: j.daily }));
                    } catch (e) {}
                    paint();
                }).catch(() => {});
        }
        const i = c && c.d ? c.d.time.indexOf(iso) : -1;
        if (i < 0 || c.d.temperature_2m_max[i] == null) return null;
        const [icon, text] = WX(c.d.weather_code[i]);
        return { icon, text, max: Math.round(c.d.temperature_2m_max[i]), min: Math.round(c.d.temperature_2m_min[i]), rain: c.d.precipitation_probability_max[i] };
    }

    /* ---------- Bausteine ---------- */
    const copy = (t, lab) => t ? `<button type="button" class="td-code pl-copy" data-copy="${esc(t)}" title="${esc(lab)} kopieren" aria-label="${esc(lab)} ${esc(t)} kopieren"><span>${esc(t)}</span>${ic('copy')}${ic('check')}</button>` : '';
    const link = (href, icon, lab) => href ? `<a class="td-act" href="${esc(href)}" target="_blank" rel="noopener" title="${esc(lab)}" aria-label="${esc(lab)}">${ic(icon)}</a>` : '';
    /* Zeile: antippen öffnet den Eintrag; Aktionen rechts (Karte, Status) sind eigene Knöpfe */
    const row = (o) => `<li class="td-row${o.cls ? ' ' + o.cls : ''}"><button type="button" class="td-main" ${o.go}><span class="td-ic">${ic(o.icon)}</span><span class="td-t"><b>${o.time ? `<time>${esc(o.time)}</time>` : ''}${esc(o.title)}</b>${o.sub ? `<small>${o.sub}</small>` : ''}</span></button>${o.acts ? `<span class="td-acts">${o.acts}</span>` : ''}</li>`;
    const ent = (o, d) => `data-td="open" data-o="${o}" ${Object.entries(d || {}).map(([k, v]) => `data-${k}="${esc(v)}"`).join(' ')}`;
    const dots = who => who.length ? `<span class="td-who">${who.map(p => `<i style="--c:${esc(p.color)}" title="${esc(p.name)}">${esc(p.name.charAt(0).toUpperCase())}</i>`).join('')}</span>` : '';
    const strong = s => String(s || '').replace(/<[^>]*>/g, '');

    /* ---------- Unterwegs ---------- */
    function onTrip() {
        const m = H.meta(), a = dn(m.start), z = dn(m.end || m.start), T = dn(H.today);
        const d = day == null ? T : Math.max(a, Math.min(z, day)), iso = isoOf(d), F = PL().dayFacts(iso), off = d - T;
        const name = off === 0 ? 'Heute' : off === 1 ? 'Morgen' : off === -1 ? 'Gestern' : fmt(iso);
        /* eigene Etappe zuerst; Punkte der Personen nur, wenn die Gruppe getrennt unterwegs ist */
        const mine = g => !H.person || !g.who.length || g.who.some(p => p.key === H.person) ? 0 : 1;
        const here = F.night.slice().sort((x, y) => mine(x) - mine(y)), split = here.length > 1;
        const places = here.length ? here : F.leave.concat(F.stops).slice(-1);
        const place = (g, i) => {
            const w = i === 0 || split ? weather(g, iso) : null;
            const from = i === 0 && !split && g.night === 1 && F.leave.length && F.leave[0].name !== g.name ? `<small class="td-from">von ${esc(F.leave[0].name)}</small>` : '';
            return `<div class="td-place"><i class="td-dot" style="background:${esc(g.color || 'var(--p1)')}">${esc(g.num)}</i>
                <button type="button" class="td-pl" data-td="stop" data-k="${esc(g.k)}"><b>${esc(g.name)}${split ? dots(g.who) : ''}</b><small>${g.n ? `${g.night}. von ${n1(g.n, 'Nacht', 'Nächten')} · bis ${fmt(g.to)}` : 'Zwischenstopp'}</small>${from}</button>
                ${w ? `<span class="td-wx" title="${esc(w.text)}${w.rain != null ? `, Regen ${w.rain} %` : ''}">${ic(w.icon)}<span><b>${w.max}°</b><small>${w.rain != null && w.rain >= 20 ? `${w.rain} % Regen` : `nachts ${w.min}°`}</small></span></span>` : ''}</div>`;
        };
        const who = f => f.who.length && (split || new Set(F.trs.map(t => t.who.join())).size > 1) ? esc(f.who.join(', ')) : '';
        const tr = f => row({ icon: f.icon, time: f.arrives ? f.arr : f.dep, title: (f.arrives ? 'Ankunft ' : '') + (f.route || f.label || f.mode), cls: f.open ? 'warn' : '',
            sub: [f.open ? '<em>Noch offen</em>' : '', f.route && f.label ? esc(f.label) : '', !f.arrives && f.arr ? `an ${f.arr}${f.arrDate && f.arrDate !== f.depDate ? ' am ' + fmt(f.arrDate) : ''}` : '', esc(f.airline), esc(f.nos), who(f)].filter(Boolean).join(' · '),
            go: ent('tr', { i: f.i }), acts: copy(f.code, 'Buchungscode') + link(f.status, 'external', 'Flugstatus') });
        const out = F.out.filter(s => !F.stays.some(x => x.name === s.name && x.place === s.place));
        const st = s => row({ icon: 'bed', title: s.name, cls: s.status === 'booked' ? '' : 'warn', go: ent('stay', { g: s.g, i: s.i }),
            sub: [s.status !== 'booked' ? '<em>Noch offen</em>' : '', s.first ? 'Check-in heute' : '', `bis ${fmt(s.cout)}`, s.first && s.transfer ? esc(s.transfer) : ''].filter(Boolean).join(' · ').replace('heute', off === 0 ? 'heute' : 'an diesem Tag'),
            acts: copy(s.code && s.code.length > 3 && /\d/.test(s.code) ? s.code : '', 'Buchungscode') + link(s.maps, 'pin', 'In Google Maps öffnen') });
        const rows = [
            ...out.map(s => row({ icon: 'logout', title: `Check-out: ${s.name}`, sub: s.code && /\d/.test(s.code) ? `Code ${esc(s.code)}` : '', go: ent('stay', { g: s.g, i: s.i }), acts: link(s.maps, 'pin', 'In Google Maps öffnen') })),
            ...F.trs.map(tr),
            ...F.ots.map(o => row({ icon: o.icon, time: o.time, title: o.title, cls: o.open ? 'warn' : '', sub: [o.open ? '<em>Noch offen</em>' : '', o.dated ? '' : 'ohne Datum'].filter(Boolean).join(' · '), go: ent('ot', { i: o.i }), acts: copy(o.code, 'Code') + link(o.url, 'external', 'Link öffnen') })),
            ...F.ideas.map(x => row({ icon: window.TBIdeas && TBIdeas.kindIcon ? TBIdeas.kindIcon(x.kind) : 'bulb', title: x.title, cls: x.done ? 'done' : 'idea', sub: [x.area, x.duration, x.cost_info].filter(Boolean).map(esc).join(' · '), go: ent('idea', { name: x.location_name || '' }) })),
            ...F.stays.map(st),
            H.canSee && F.miss ? row({ icon: 'bed', cls: 'miss', title: 'Unterkunft fehlt', sub: `${esc(F.miss.name)}${F.can ? ' · antippen zum Eintragen' : ''}`, go: ent('miss', { k: F.miss.k }) }) : ''
        ].join('');
        const note = F.note ? `<div class="td-note">${ic('doc')}<div>${window.TB && TB.fmt ? TB.fmt(F.note) : esc(F.note)}</div></div>` : '';
        /* nächster Schritt: Transport; startet vorher eine Etappe ohne Transport, dann diese */
        const nx = F.next, ns = F.nextStop, inD = n => n === 1 ? 'morgen' : `in ${n} Tagen`, rel = n => off === 0 ? inD(n) : n === 1 ? 'am Tag danach' : `${n} Tage später`;
        const next = nx && (!ns || nx.days <= ns.days) ? row({ icon: nx.icon, title: nx.route || nx.label, cls: 'next', sub: `${rel(nx.days)} · ${fmt(nx.depDate)}${nx.dep ? `, ${nx.dep}` : ''}${nx.open ? ' · <em>noch offen</em>' : ''}`, go: ent('tr', { i: nx.i }) })
            : ns ? row({ icon: 'route', title: `Weiter nach ${ns.name}`, cls: 'next', sub: `${rel(ns.days)} · ${fmt(ns.from)}${H.canSee ? ' · kein Transport eingetragen' : ''}`, go: `data-td="stop" data-k="${esc(ns.k)}"` }) : '';
        const acts = H.canSee ? `<div class="td-btns">
            <button type="button" data-td="expense">${ic('wallet')}Ausgabe</button>
            ${F.can && F.plan && PL().cfgOn && PL().cfgOn() ? `<button type="button" data-td="plan" data-plan="${esc(F.plan)}" data-iso="${iso}">${ic('calendar')}Tag planen</button>` : ''}
            ${places[0] ? `<button type="button" data-td="ideas" data-k="${esc(places[0].k)}">${ic('bulb')}Ideen</button>` : ''}</div>` : '';
        return `<section class="td box" aria-label="Heute">
            <div class="td-head"><button type="button" class="td-nav" data-td="prev"${d <= a ? ' disabled' : ''} aria-label="Tag davor">${ic('chevronLeft')}</button>
                <div class="td-day"><h2>${esc(name)}</h2><small>Tag ${d - a + 1} von ${z - a + 1}${Math.abs(off) < 2 ? ' · ' + fmt(iso) : ''}</small></div>
                <button type="button" class="td-nav" data-td="next"${d >= z ? ' disabled' : ''} aria-label="Tag danach">${ic('chevronRight')}</button></div>
            ${off ? `<button type="button" class="td-back" data-td="today">${ic('calendar')}Zurück zu heute</button>` : ''}
            <i class="td-bar" aria-hidden="true"><i style="width:${Math.round((d - a + 1) / (z - a + 1) * 100)}%"></i></i>
            ${places.map(place).join('')}
            ${rows ? `<ul class="td-list">${rows}</ul>` : ''}${note}
            ${next ? `<h3 class="td-sub">Als Nächstes</h3><ul class="td-list">${next}</ul>` : ''}${acts}</section>`;
    }

    /* ---------- Vor der Reise ---------- */
    function before() {
        const m = H.meta(), P = PL(), days = dn(m.start) - dn(H.today), rows = [];
        const go = t => `data-td="tab" data-t="${t}"`;
        if (H.canSee) {
            const w = P.warnings(), td = H.todos(), open = td.filter(t => !t.done).length, s = P.openPoints();
            w.forEach(x => rows.push(row({ icon: 'alert', cls: x.days < 0 ? 'miss' : 'warn', title: x.name, sub: esc(x.text), go: go('acc') })));
            if (open) rows.push(row({ icon: 'checkCircle', title: n1(open, 'To-Do offen', 'To-Dos offen'), sub: `${td.length - open} von ${td.length} erledigt`, go: go('todos') }));
            const pk = window.TBPack && TBPack.progress ? TBPack.progress(H.person) : null;
            if (pk && pk.total && pk.n < pk.total) rows.push(row({ icon: 'backpack', title: `Packliste: noch ${pk.total - pk.n} offen`, sub: `${pk.name ? esc(pk.name) + ' · ' : ''}${pk.n} von ${pk.total} eingepackt${pk.buy ? ` · ${pk.buy} zu besorgen` : ''}`, go: go('pack') }));
            if (s.miss.length) rows.push(row({ icon: 'bed', cls: 'warn', title: n1(s.miss.length, 'Unterkunft fehlt', 'Unterkünfte fehlen'), sub: esc(s.miss.slice(0, 3).join(', ') + (s.miss.length > 3 ? ` und ${s.miss.length - 3} weitere` : '')), go: go('acc') }));
            if (s.stays.length) rows.push(row({ icon: 'bed', cls: 'warn', title: n1(s.stays.length, 'Unterkunft noch offen', 'Unterkünfte noch offen'), sub: esc(s.stays.slice(0, 3).join(', ')), go: go('acc') }));
            if (s.trs.length) rows.push(row({ icon: 'plane', cls: 'warn', title: n1(s.trs.length, 'Transport noch offen', 'Transporte noch offen'), sub: esc(s.trs.slice(0, 2).join(', ') + (s.trs.length > 2 ? ` und ${s.trs.length - 2} weitere` : '')), go: go('flights') }));
            if (s.ots.length) rows.push(row({ icon: 'ticket', cls: 'warn', title: n1(s.ots.length, 'Buchung noch offen', 'Buchungen noch offen'), sub: esc(s.ots.slice(0, 2).join(', ')), go: go('others') }));
        }
        const F = P.dayFacts(H.today), f = F.trs[0] || F.next;
        const first = f ? row({ icon: f.icon, title: strong(f.label) || f.route, cls: 'next', sub: `${fmt(f.depDate)}${f.dep ? ', ' + f.dep : ''}${f.label && f.route ? ' · ' + esc(f.route) : ''}`, go: ent('tr', { i: f.i }), acts: copy(f.code, 'Buchungscode') + link(f.status, 'external', 'Flugstatus') }) : '';
        if (!rows.length && !first) return '';
        return `<section class="td box" aria-label="Vorbereitung"><div class="td-head td-pre"><div class="td-day"><h2>${rows.length ? 'Noch zu erledigen' : 'Alles vorbereitet'}</h2><small>${days === 1 ? 'Morgen geht’s los' : `Noch ${days} Tage bis zum Start am ${fmt(m.start)}`}</small></div></div>
            ${rows.length ? `<ul class="td-list">${rows.join('')}</ul>` : ''}${first ? `<h3 class="td-sub">Erster Transport</h3><ul class="td-list">${first}</ul>` : ''}</section>`;
    }

    /* ---------- Nach der Reise ---------- */
    function after() {
        const B = window.TBBudget;
        if (!H.canSee || !B || !B.ready || !B.settle) return '';
        const l = B.settle(B.balances());
        if (!l.length) return '';
        const nm = k => (H.persons().find(p => p.key === k) || {}).name || k;
        return `<section class="td box" aria-label="Offener Ausgleich"><div class="td-head td-pre"><div class="td-day"><h2>Noch auszugleichen</h2><small>Aus den Ausgaben dieser Reise</small></div></div>
            <ul class="td-list">${l.slice(0, 5).map(x => row({ icon: 'scale', title: `${nm(x.from)} an ${nm(x.to)}`, sub: esc(x.amount.toLocaleString('de-DE', { style: 'currency', currency: 'EUR' })), go: 'data-td="tab" data-t="budget"' })).join('')}</ul></section>`;
    }

    let last = '';
    function paint() {
        const slots = document.querySelectorAll('[data-today]');
        if (!slots.length) return;
        const p = phase();
        let html = '';
        try { html = p === 'on' ? onTrip() : p === 'before' ? before() : p === 'after' ? after() : ''; } catch (e) { console.error('Heute', e); }
        slots.forEach(s => { if (s.innerHTML === '' || html !== last || !s.dataset.done) { s.innerHTML = html; s.dataset.done = '1'; } });
        document.body.classList.toggle('td-on', p === 'on' && !!html);
        last = html;
    }

    document.addEventListener('click', e => {
        const b = e.target.closest('[data-td]');
        if (!b || !H) return;
        const d = b.dataset, a = d.td, P = PL();
        if (a === 'prev' || a === 'next') {
            const cur = day == null ? dn(H.today) : day; day = cur + (a === 'next' ? 1 : -1); if (day === dn(H.today)) day = null;
            paint();
            /* Fokus bleibt auf dem Pfeil (Tastatur) */
            const f = [...document.querySelectorAll(`[data-td="${a}"]`)].find(x => x.offsetParent); if (f && !f.disabled) f.focus({ preventScroll: true });
        } else if (a === 'today') { day = null; paint(); }
        else if (a === 'tab') H.goto(d.t);
        else if (a === 'stop' && P) P.openStop(d.k);
        else if (a === 'open' && P) P.openEntry({ o: d.o, i: d.i, g: d.g, k: d.k, name: d.name });
        else if (a === 'plan' && P) P.planDay(d.plan, d.iso);
        else if (a === 'expense') { if (window.TBBudget && TBBudget.add) TBBudget.add(); }
        else if (a === 'ideas' && P) H.ideas(d.k, b);
    });

    window.TBToday = {
        init(h) { H = h; day = null; paint(); }, paint, phase,
        /* bestimmten Tag zeigen (Suche): Karte auf der Übersicht bzw. in der Route; außerhalb der Reise der mögliche Ablauf */
        show(iso) {
            if (phase() !== 'on') { const p = PL() && PL().dayFacts(iso); if (p && p.can && p.plan && PL().cfgOn()) PL().planDay(p.plan, iso); else H.goto(p && p.plan ? p.plan : 'route'); return; }
            day = iso === H.today ? null : dn(iso); H.goto('home'); paint(); window.scrollTo(0, 0);
        }
    };
})();
