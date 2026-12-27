/* TravelBase – Suche über die ganze Reise (window.TBSearch)
   Öffnen: Lupe in der Kopfzeile bzw. Suchfeld auf der Handy-Übersicht, am Desktop auch „/“ oder Strg/⌘+K.
   Sucht in Bereichen, Reisetagen, Etappen, Unterkünften, Transporten, Sonstigen Buchungen, Ideen, To-Dos, Infos, Links, Packliste und Ausgaben –
   nur in dem, was für diese Rolle ohnehin geladen ist (Gäste: Bereiche, Tage, Orte, gebuchte Transporte/Unterkünfte). Auswählen öffnet den Eintrag.
   Quellen: TBPlanner.searchItems()/legDays(), TBIdeas.all(), TBPack.list(), TBBudget.list(), Host (init aus trip.js). */
(function () {
    'use strict';
    const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const ic = n => window.tbIcon ? tbIcon(n) : '';
    const strip = s => String(s || '').replace(/<[^>]*>/g, ' ').replace(/[*_]{2}/g, '').replace(/\s+/g, ' ').trim();
    const norm = s => strip(s).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss');
    const WD = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
    const fmt = iso => `${iso.slice(8, 10)}.${iso.slice(5, 7)}. (${WD[new Date(iso + 'T12:00:00Z').getUTCDay()]})`;
    const GROUPS = [['area', 'Bereiche'], ['day', 'Reisetage'], ['stop', 'Etappen'], ['flights', 'Flüge & Transporte'], ['acc', 'Unterkünfte'], ['others', 'Sonstige Buchungen'],
        ['ideas', 'Ideen'], ['todos', 'To-Dos'], ['misc', 'Infos & Links'], ['budget', 'Ausgaben'], ['pack', 'Packliste']];
    const PER = 5;
    let H = null, dlg = null, items = [], shown = [], act = 0, open = new Set();

    function collect() {
        const out = [], P = window.TBPlanner && TBPlanner.ready ? TBPlanner : null;
        document.querySelectorAll('.nav-popover .pop-btn[data-t]').forEach(b => {
            if (b.hidden || b.style.display === 'none') return;
            const sp = b.querySelector('span'), title = [...b.childNodes].filter(n => n !== sp).map(n => n.textContent).join('').trim();
            out.push({ type: 'area', svg: sp ? sp.innerHTML : ic('list'), title, sub: '', go: () => H.goto(b.dataset.t) });
        });
        if (P && P.legDays && window.TBToday) P.legDays().forEach(d => {
            out.push({ type: 'day', icon: 'calendar', title: fmt(d.iso), sub: `Tag ${d.day}${d.names ? ' · ' + d.names : ''}`, text: `${+d.iso.slice(8, 10)}.${+d.iso.slice(5, 7)}. tag${d.day}`, strict: true, go: () => TBToday.show(d.iso) });
        });
        if (P && P.searchItems) out.push(...P.searchItems());
        if (window.TBIdeas && TBIdeas.ready && TBIdeas.all) TBIdeas.all().forEach(a => out.push({ type: 'ideas', icon: TBIdeas.kindIcon(a.kind), title: a.title, sub: [a.location_name, a.area, a.done ? 'erledigt' : ''].filter(Boolean).join(' · '), text: [a.note, TBIdeas.kindLabel(a.kind), a.cost_info].join(' '), go: () => TBIdeas.open(a.location_name, H.num(a.location_name)) }));
        H.todos().forEach(t => out.push({ type: 'todos', icon: t.done ? 'checkCircle' : 'check', title: strip(t.text), sub: [t.tag, H.prio ? H.prio(t) : '', H.dueText ? H.dueText(t) : '', t.done ? 'erledigt' : 'offen'].filter(Boolean).join(' · '), go: () => H.openTodo(t.id) }));
        H.infos().forEach(x => out.push({ type: 'misc', icon: 'info', title: strip(x.title || x.text).slice(0, 90), sub: x.title ? strip(x.text).slice(0, 90) : 'Info', text: [x.title, x.text].join(' '), go: () => H.goto('misc') }));
        H.links().forEach(l => { const u = window.TB && TB.safeUrl ? TB.safeUrl(l.url) : ''; if (u) out.push({ type: 'misc', icon: 'link', title: strip(l.label) || u, sub: 'Link', go: () => window.open(u, '_blank', 'noopener') }); });
        if (window.TBBudget && TBBudget.ready && TBBudget.list) TBBudget.list().forEach(r => out.push({ type: 'budget', icon: 'wallet', title: strip(r.title), sub: r.sub, text: r.note, go: () => { H.goto('budget'); TBBudget.show(r.id); } }));
        if (window.TBPack && TBPack.ready && TBPack.list) TBPack.list().forEach(i => out.push({ type: 'pack', icon: 'backpack', title: i.name, sub: i.sub, go: () => { H.goto('pack'); TBPack.show(i.id); } }));
        out.forEach(x => { x.t = norm(x.title); x.a = x.t + ' ' + norm(x.sub) + (x.strict ? ' ' + norm(x.text) : ''); x.b = norm(x.text); });
        return out;
    }
    /* alle Wörter müssen vorkommen; Titelanfang vor Wortanfang vor Titel vor Untertitel vor Notiz */
    function score(x, ws) {
        let s = 0;
        for (const w of ws) {
            const i = x.t.indexOf(w);
            const v = i === 0 ? 5 : i > 0 ? (/[\s(„"-]/.test(x.t[i - 1]) ? 4 : 3) : x.a.includes(w) ? 2 : !x.strict && w.length > 2 && x.b.includes(w) ? 1 : 0;
            if (!v) return 0;
            s += v;
        }
        return s / ws.length;
    }
    const mark = (t, ws) => {
        /* Fundstelle fett (nur, wenn die Umwandlung die Länge nicht ändert) */
        const n = String(t).toLowerCase().normalize('NFC'), hit = ws.map(w => [n.indexOf(w), w.length]).filter(x => x[0] >= 0).sort((a, b) => a[0] - b[0])[0];
        return hit && n.length === t.length ? esc(t.slice(0, hit[0])) + '<mark>' + esc(t.slice(hit[0], hit[0] + hit[1])) + '</mark>' + esc(t.slice(hit[0] + hit[1])) : esc(t);
    };
    function draw() {
        const q = dlg.querySelector('input').value, ws = norm(q).split(' ').filter(Boolean), box = dlg.querySelector('.ts-res');
        shown = [];
        const row = x => { const i = shown.push(x) - 1; return `<li><button type="button" role="option" id="ts${i}" class="ts-row" data-i="${i}" aria-selected="${i === act}"><span class="ts-ic">${x.svg || ic(x.icon)}</span><span class="ts-t"><b>${mark(x.title, ws)}</b>${x.sub ? `<small>${mark(x.sub, ws)}</small>` : ''}</span>${ic('chevronRight')}</button></li>`; };
        let html = '';
        if (!ws.length) html = `<h3>Bereiche</h3><ul>${items.filter(x => x.type === 'area').map(row).join('')}</ul>`;
        else {
            const hits = items.map((x, n) => ({ x, n, s: score(x, ws) })).filter(h => h.s > 0);
            /* Gruppen mit dem besten Treffer zuerst */
            const g = GROUPS.map(([k, l], n) => { const xs = hits.filter(h => h.x.type === k).sort((a, b) => b.s - a.s || a.n - b.n); return { k, l, n, xs, top: xs.length ? xs[0].s : 0 }; }).filter(x => x.xs.length).sort((a, b) => b.top - a.top || a.n - b.n);
            html = g.map(({ k, l, xs }) => { const all = open.has(k), v = all ? xs : xs.slice(0, PER); return `<h3>${esc(l)}<span>${xs.length}</span></h3><ul>${v.map(h => row(h.x)).join('')}</ul>${xs.length > v.length ? `<button type="button" class="ts-more" data-g="${k}">Alle ${xs.length} zeigen</button>` : ''}`; }).join('')
                || `<p class="ts-none">Nichts gefunden zu „${esc(q.trim())}“.</p>`;
        }
        box.innerHTML = html;
        focusRow(Math.min(act, Math.max(0, shown.length - 1)), false);
        dlg.querySelector('.ts-live').textContent = ws.length ? `${shown.length} Treffer` : '';
    }
    function focusRow(i, scroll) {
        act = i;
        dlg.querySelectorAll('.ts-row').forEach(r => r.setAttribute('aria-selected', String(+r.dataset.i === i)));
        const el = dlg.querySelector('#ts' + i), inp = dlg.querySelector('input');
        if (el) { inp.setAttribute('aria-activedescendant', el.id); if (scroll) el.scrollIntoView({ block: 'nearest' }); } else inp.removeAttribute('aria-activedescendant');
    }
    function pick(i) { const x = shown[i]; if (!x) return; dlg.close(); try { x.go(); } catch (e) { console.error('Suche', e); } }
    function show(q) {
        if (!H || (dlg && dlg.open) || document.querySelector('dialog[open]')) return;
        if (!dlg) {
            dlg = document.createElement('dialog');
            dlg.className = 'ts'; dlg.setAttribute('aria-label', 'Reise durchsuchen');
            dlg.innerHTML = `<div class="ts-head"><label>${ic('search')}<input type="search" placeholder="Reise durchsuchen" aria-label="Reise durchsuchen" role="combobox" aria-expanded="true" aria-controls="tsRes" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="go"></label><button type="button" class="ts-x">Fertig</button></div>
                <div class="ts-res" id="tsRes" role="listbox" aria-label="Treffer"></div><span class="ts-live" aria-live="polite"></span>`;
            document.body.appendChild(dlg);
            const inp = dlg.querySelector('input');
            inp.addEventListener('input', () => { act = 0; open.clear(); draw(); dlg.querySelector('.ts-res').scrollTop = 0; });
            dlg.addEventListener('keydown', e => {
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (shown.length) focusRow((act + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length, true); }
                else if (e.key === 'Enter' && e.target === inp) { e.preventDefault(); pick(act); }
            });
            dlg.addEventListener('click', e => {
                const r = e.target.closest('.ts-row'), m = e.target.closest('.ts-more');
                if (r) pick(+r.dataset.i);
                else if (m) { open.add(m.dataset.g); draw(); }
                else if (e.target === dlg || e.target.closest('.ts-x')) dlg.close();
            });
        }
        items = collect(); act = 0; open.clear();
        const inp = dlg.querySelector('input');
        inp.value = q || '';
        draw(); dlg.showModal(); inp.focus();
    }
    document.addEventListener('keydown', e => {
        const typing = e.target.closest && e.target.closest('input, textarea, select, [contenteditable]');
        if ((e.key === 'k' && (e.metaKey || e.ctrlKey)) || (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey && !e.altKey)) { if (!H) return; e.preventDefault(); show(); }
    });
    document.addEventListener('click', e => { if (e.target.closest('[data-search]')) show(); });

    window.TBSearch = {
        init(h) { H = h; document.body.classList.add('ts-on'); }, open: show
    };
})();
