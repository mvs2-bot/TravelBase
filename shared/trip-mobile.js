/* TravelBase – Reise-Seite am Handy (< 768 px)
   - Start ist eine Übersicht der Reise wie in den iPhone-Einstellungen: oben Status und „Heute“,
     darunter gruppierte Listen (Reise · Buchungen · Organisation · Infos) mit der wichtigsten Zahl rechts
   - jede Zeile öffnet den Bereich wie bisher; „Route“ öffnet den Zeitstrahl der Stationen,
     dort öffnet die Nummer eines Orts seinen Ideenspeicher (shared/ideas.js)
   - oben links führt „‹“ einen Schritt zurück (Bereich → Übersicht der Reise → Alle Reisen), ebenso Wischgeste/App-Leiste
   - unten eine schwebende Leiste: Start (diese Übersicht) · Karte · Etappen (falls vorhanden) · Route · Infos; aktive Seite als Pille.
     Bereiche, die man von Start aus öffnet, zählen zu „Start“
   Am Desktop ändert sich nichts (alles hängt an der Media Query in trip.css).
   Funktioniert mit jeder Reise-Seite, die .pop-btn[data-t] und .pane hat.
   „Heute“, Route und Zahlen liefert die Seite über TBTripMobile.setData()/setTile(). */
(function () {
    'use strict';
    const mq = matchMedia('(max-width: 767.98px)');
    const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const ic = n => window.tbIcon ? tbIcon(n) : '';
    const KEY = 'travelbase-trip-view:' + location.pathname + ((r => r ? '?r=' + r : '')(new URLSearchParams(location.search).get('r')));
    let data = {}, home = null, routeView = null, routeList = null, routeMap = null, bar = null, sideBuild = null;
    const ALL_TABS = [['home', 'Start', 'home'], ['stops', 'Etappen', 'route'], ['mapview', 'Karte', 'map'], ['route', 'Route', 'pin'], ['misc', 'Infos', 'info']];
    const MAIN_HINT = 'Hier planst du die Reise';
    /* Etappen nur, wenn die Seite den Bereich hat */
    const hasStops = () => !!document.querySelector('.pop-btn[data-t="stops"]');
    /* Transporte in der Route anzeigen (je Gerät, Vorgabe an) */
    const trOn = () => { try { return localStorage.getItem('tb_route_tr') !== '0'; } catch (e) { return true; } };
    let TABS = ALL_TABS.filter(t => t[0] !== 'stops');

    /* Gruppen und Farben der Zeilen; unbekannte Bereiche (z. B. Tagespläne) landen bei „Reise“ */
    /* Gruppen: Reise (Route · Karte · Ideenspeicher · Ablauf/Tagespläne) · Buchungen (Unterkünfte · Flüge & Transporte · Sonstige Buchungen)
       · Organisation (To-Dos · Packliste · Ausgaben & Kosten) · Infos (Anwesenheit · Infos & mehr · Klima & Wetter); unbekannte Ids (Tagespläne) = Reise */
    const GROUP = { mapview: 'trip', stops: 'trip', ideas: 'trip', route: 'trip', bookings: 'book', acc: 'book', flights: 'book', others: 'book', todos: 'org', pack: 'org', budget: 'org', cal: 'info', misc: 'info', climate: 'info' };
    /* Reihenfolge innerhalb der Gruppe (fehlt = 5, d. h. Tagespläne nach dem Ideenspeicher) */
    const RANK = { stops: 0, route: 1, mapview: 2, ideas: 3, bookings: 1, acc: 1, flights: 2, others: 3, todos: 1, pack: 2, budget: 3, cal: 1, misc: 2, climate: 3 };
    const COLOR = { mapview: '#15803d', stops: '#1f6fb2', bookings: '#b45309', route: '#0e7490', acc: '#b45309', ideas: '#af52de', flights: '#e11d48', others: '#7c3aed', cal: '#d97706', todos: '#248a3d', budget: '#0d9488', pack: '#5856d6', climate: '#0284c7', misc: '#8a5a00' };
    const GROUPS = [['trip', 'Reise'], ['book', 'Buchungen'], ['org', 'Organisation'], ['info', 'Infos']];
    const PLAN_COLORS = ['#1f6fb2', '#7c3aed', '#0d9488', '#be185d'];

    /* Offene Ansicht pro Reise merken: Neuladen bleibt dort, ein neuer Aufruf startet auf der Übersicht */
    const stored = () => { try { return sessionStorage.getItem(KEY); } catch (e) { return null; } };
    const store = v => { try { sessionStorage.setItem(KEY, v); } catch (e) {} };

    /* Route anzeigen (auch beim Neuladen mit #route, siehe switchTab in trip.js) */
    function showRoute() {
        document.body.classList.remove('m-home');
        document.body.classList.add('m-route');
        document.querySelectorAll('.tabs .tab, .pop-btn').forEach(x => x.classList.remove('on'));
        store('route'); current = 'route'; mark();
    }
    function setHome(on) {
        document.body.classList.toggle('m-home', on);
        if (on) document.body.classList.remove('m-route');
        store(on ? 'home' : (location.hash.slice(1) || 'section'));
        if (on) { render(); window.scrollTo(0, 0); }
        mark(on ? 'home' : null);
    }
    /* aktive Seite in der Leiste: Karte/Route/Infos oder sonst Start */
    let current = 'home';
    function mark(id) {
        if (id) current = id;
        if (!bar) return;
        const t = TABS.some(x => x[0] === current) ? current : 'home';
        bar.querySelectorAll('[data-tab]').forEach(b => b.dataset.tab === t ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
    }
    function open(id, viaBar) {
        /* Wechsel per Leiste zwischen Bereichen ersetzt den Verlaufseintrag, damit Zurück direkt zu Start führt */
        const replace = viaBar && !document.body.classList.contains('m-home') && history.state && history.state.tbView;
        if (id === 'route') {
            document.body.classList.remove('m-home');
            document.body.classList.add('m-route');
            store('route');
            window.scrollTo(0, 0);
        } else {
            const b = document.querySelector(`.pop-btn[data-t="${CSS.escape(id)}"]`);
            if (!b) return;
            b.click();
            document.body.classList.remove('m-route');
            setHome(false);
            store(id);
            window.scrollTo(0, 0);
        }
        current = id; mark();
        /* eigener Verlaufseintrag: Zurück (Knopf, Wischgeste, App-Leiste) führt einen Schritt zurück zur Übersicht der Reise */
        if (mq.matches) history[replace ? 'replaceState' : 'pushState']({ tbView: id }, '', location.pathname + location.search + '#' + id);
    }
    function tab(id) {
        if (id === 'home') { if (document.body.classList.contains('m-home')) window.scrollTo({ top: 0, behavior: 'smooth' }); else stepBack(); return; }
        if (id === current && !document.body.classList.contains('m-home')) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
        open(id, true);
    }
    /* einen Schritt zurück: Bereich → Übersicht der Reise → Alle Reisen */
    function stepBack() {
        if (document.body.classList.contains('m-home') || !mq.matches) {
            /* kam man von der Übersicht, dorthin zurück (statt einen neuen Eintrag anzulegen) */
            let fromOverview = false;
            try { fromOverview = new URL(document.referrer).pathname === new URL('../', location.href).pathname; } catch (e) {}
            if (fromOverview && history.length > 1) history.back(); else location.href = '../';
            return;
        }
        if (history.state && history.state.tbView) history.back();
        else setHome(true);
    }

    function rowsFor() {
        const btns = [...document.querySelectorAll('.pop-btn[data-t]')];
        const items = [];
        let plan = 0;
        btns.forEach(b => {
            const id = b.dataset.t, span = b.querySelector('span');
            const label = [...b.childNodes].filter(n => n !== span).map(n => n.textContent).join('').trim();
            const known = id in GROUP;
            const svg = span && span.querySelector('svg') ? span.innerHTML : ic('calendar');
            items.push({ id, label, group: known ? GROUP[id] : 'trip', color: COLOR[id] || PLAN_COLORS[plan++ % PLAN_COLORS.length], icon: svg, value: ((data.tiles || {})[id] || {}).text });
            /* Route (Reihenfolge danach über RANK) */
            if (id === 'mapview' && (data.route || []).length) items.push({ id: 'route', label: 'Route', group: 'trip', color: COLOR.route, icon: ic('pin'), value: `${data.route.length} ${data.route.length === 1 ? 'Station' : 'Stationen'}` });
        });
        if ((data.route || []).length && !items.some(i => i.id === 'route')) items.push({ id: 'route', label: 'Route', group: 'trip', color: COLOR.route, icon: ic('pin'), value: `${data.route.length} ${data.route.length === 1 ? 'Station' : 'Stationen'}` });
        /* feste Reihenfolge: Gruppe, dann RANK; gleiche Stufe (mehrere Tagespläne) behält die Seiten-Reihenfolge */
        const gi = g => GROUPS.findIndex(x => x[0] === g), rk = i => RANK[i.id] ?? 5;
        return items.map((it, n) => ({ it, n })).sort((a, b) => gi(a.it.group) - gi(b.it.group) || rk(a.it) - rk(b.it) || a.n - b.n).map(x => x.it);
    }

    function buildBar() {
        /* Etappen/Infos nur, wenn die Seite den Bereich hat (Gäste: Start · Karte · Route) */
        const want = ALL_TABS.filter(t => (t[0] !== 'stops' && t[0] !== 'misc') || !!document.querySelector(`.pop-btn[data-t="${t[0]}"]`));
        if (bar.dataset.n === String(want.length)) return;
        TABS = want;
        bar.dataset.n = String(want.length);
        bar.style.setProperty('--n', want.length);
        bar.innerHTML = TABS.map(([id, label, icon]) => `<button type="button" data-tab="${id}"${id === 'stops' ? ' class="m-tab-main"' : ''}>${ic(icon)}${label}</button>`).join('');
        bar.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => tab(b.dataset.tab));
        mark();
    }
    function render() {
        if (bar) buildBar();
        if (!home) return;
        const title = (document.getElementById('tripTitle') || {}).textContent || '';
        const cd = document.getElementById('countdown');
        const t = data.today;
        const items = rowsFor();
        /* Etappen als hervorgehobene Karte ganz oben: dort wird alles eingetragen */
        const main = items.find(i => i.id === 'stops');
        const list = (g, name) => {
            const rows = items.filter(i => i.group === g && i !== main);
            return rows.length ? `<div class="m-grp">${name}</div><div class="m-list">${rows.map(i => `
                <button type="button" class="m-li" data-open="${esc(i.id)}">
                    <span class="m-bx" style="background:${i.color}">${i.icon}</span>
                    <span class="m-lt">${esc(i.label)}</span>
                    ${i.value ? `<small>${esc(i.value)}</small>` : ''}${ic('chevronRight')}
                </button>`).join('')}</div>` : '';
        };
        const under = window.TBToday && TBToday.phase() === 'on';
        /* Kopf in einer Zeile: Flaggen · Countdown (ohne Minuten, solange noch Tage fehlen) · „n offen“ (TBToday) */
        const cdHtml = cd ? cd.innerHTML.trim().replace(/(<b>[1-9]\d*<\/b> T\., <b>\d+<\/b> Std\.), <b>\d+<\/b> Min\./, '$1') : '', before = /<b>\d+<\/b> T\./.test(cdHtml), st = t && t.plan ? 'button' : 'div';
        home.innerHTML = `
            <div class="m-top">
            ${under ? '' : `<${st} class="m-status"${t && t.plan ? ` type="button" data-open="${esc(t.plan)}"` : ''}>
                ${data.flags && data.flags.length ? `<span class="m-flags">${data.flags.map(f => `<span>${esc(f)}</span>`).join('')}</span>` : ''}
                <span class="m-st">
                    <span class="m-cd">${cdHtml || esc(title)}</span>
                    ${t && !before ? `<small>${esc(t.label)}: ${esc(t.title)}</small>` : ''}
                </span>
            </${st}>`}
            <div data-today></div></div>
            ${main ? `<button type="button" class="m-main" data-open="stops">
                <span class="m-bx">${main.icon}</span><b>${esc(main.label)}</b>${main.value ? `<small>${esc(main.value)}</small>` : ''}${ic('chevronRight')}
            </button>` : ''}
            ${GROUPS.map(([g, name]) => list(g, name)).join('')}
            <div class="m-list m-exp"><button type="button" class="m-li" data-export>
                <span class="m-bx" style="background:#8e8e93">${ic('printer')}</span><span class="m-lt">Als A4-Seite exportieren</span>${ic('chevronRight')}
            </button></div>`;
        home.querySelectorAll('[data-open]').forEach(b => b.onclick = () => open(b.dataset.open));
        const stops = data.route || [];
        /* „05.01.–08.01. · 3 Nächte“: Nächte als Chip direkt am Namen, Zeitraum darunter */
        const NRX = /^(\d+ N(ächte|acht)|Zwischenstopp)$/;
        const nightsOf = w => (String(w || '').split(' · ').find(x => NRX.test(x.trim())) || '').trim().replace(/ Nächte| Nacht/, ' N.');
        const datesOf = w => String(w || '').split(' · ').filter(x => !NRX.test(x.trim())).join(' · ');
        /* Nummern öffnen den Ideenspeicher des Orts (shared/ideas.js, nur admin/member), sobald geladen */
        const act = window.TBIdeas && TBIdeas.ready;
        /* eingetragene Transporte zwischen den Stationen (TBPlanner.routeTransports), ein-/ausblendbar über den Knopf oben rechts */
        const trAll = window.TBPlanner && TBPlanner.ready && TBPlanner.routeTransports ? TBPlanner.routeTransports() : [];
        const trAt = new Map(), idx = new Map(stops.map((s, i) => [s.k, i]));
        trAll.forEach(t => { const k = t.keys.find(x => idx.has(x)), i = k == null ? -1 : idx.get(k); if (!trAt.has(i)) trAt.set(i, []); trAt.get(i).push(t); });
        const trRows = i => trOn() ? (trAt.get(i) || []).map(t => `<div class="m-stop m-tr" data-past="${t.past ? 1 : 0}"><i>${ic(t.icon)}</i><div><b><span class="m-nm">${esc(t.title)}</span></b><small>${esc(t.when)}${t.status}</small></div></div>`).join('') : '';
        if (routeList) routeList.innerHTML = '<div data-today></div>' + (stops.length ? `<div class="box m-route">
                <div class="mh"><h2>${ic('pin')}Route · ${stops.length} ${stops.length === 1 ? 'Station' : 'Stationen'}</h2>${trAll.length ? `<button type="button" class="m-tr-tg${trOn() ? ' on' : ''}" data-m-tr aria-pressed="${trOn()}" title="Eingetragene Transporte ein- oder ausblenden">${ic('plane')}</button>` : ''}</div>
                ${hasStops() ? `<p class="note m-src">${ic('sparkles')}Aus den Etappen – Änderungen dort eintragen.</p>` : ''}
                <div class="m-tl">${trRows(-1)}${stops.map((s, si) => `<div class="m-stop${s.now ? ' now' : ''}" data-past="${s.past ? 1 : 0}" style="--c:${esc(s.color || 'var(--p1)')}">${act
                    ? `<button type="button" class="m-num" data-loc="${esc(s.name)}" data-num="${esc(s.num ?? '')}" aria-label="Ideenspeicher: ${esc(s.name)}" title="Ideenspeicher">${esc(s.num ?? '')}</button>`
                    : `<i>${esc(s.num ?? '')}</i>`}
                    <div><b><span class="m-nm">${esc(s.name)}</span>${nightsOf(s.when) ? `<span class="m-n">${esc(nightsOf(s.when))}</span>` : ''}${s.now ? ` <span class="m-now">${s.label || 'Jetzt'}</span>` : ''}</b>
                    ${datesOf(s.when) ? `<small>${esc(datesOf(s.when))}</small>` : ''}</div></div>${trRows(si)}`).join('')}</div>
            </div>` : `<div class="box m-route"><h2>${ic('pin')}Route</h2><p class="note">Für diese Reise sind noch keine Stationen hinterlegt.</p></div>`);
        /* unterwegs: vergangene Stationen einklappen */
        if (routeList && window.TBPlanner && TBPlanner.ready && TBPlanner.foldPast) TBPlanner.foldPast(routeList.querySelector('.m-tl'), 'route', ['vergangene Station', 'vergangene Stationen']);
        if (routeView) routeView.querySelectorAll('.m-num').forEach(b => b.onclick = () => TBIdeas.open(b.dataset.loc, b.dataset.num, b));
        const tg = routeList && routeList.querySelector('[data-m-tr]');
        if (tg) tg.onclick = () => {
            const on = !trOn();
            try { localStorage.setItem('tb_route_tr', on ? '1' : '0'); } catch (e) {}
            render();
            /* kurzer Hinweis, was der Schalter gemacht hat (TB.hint) */
            if (window.TB && TB.hint) TB.hint(on ? 'Transporte in der Route eingeblendet' : 'Transporte in der Route ausgeblendet', 'plane');
        };
        if (window.TBToday) TBToday.paint();
        if (sideBuild) sideBuild();
    }

    /* Ab Tablet (768 px): alle Bereiche als Seitenleiste links – ein Klick statt Reiter + Menü.
       768–1199 px schmale Symbol-Leiste (body.d-rail), Knopf .d-rail-tg klappt sie über den Inhalt auf (body.d-open);
       ab 1200 px volle Leiste. Die Leiste spiegelt die .pop-btn der Seite (Klick löst den Original-Knopf aus, aktiver Bereich wird mitgezogen). */
    function desktopNav() {
        const dq = matchMedia('(min-width: 768px)'), rq = matchMedia('(min-width: 768px) and (max-width: 1199.98px)');
        const src = () => [...document.querySelectorAll('.nav-popover .pop-btn[data-t]')].filter(b => !b.hidden && b.style.display !== 'none');
        const side = document.createElement('nav');
        side.className = 'd-side'; side.setAttribute('aria-label', 'Bereiche der Reise');
        document.body.appendChild(side);
        let sig = '';
        /* Route (Zeitstrahl der Stationen, wie am Handy) als eigener Eintrag direkt nach der Karte */
        const hasRoute = () => (data.route || []).length > 0;
        const routeBtn = () => `<button type="button" data-route="1" title="Route">${ic('pin')}<span>Route</span></button>`;
        const build = () => {
            const bs = src(), txt = b => [...b.childNodes].filter(n => n !== b.querySelector('span')).map(n => n.textContent).join('').trim();
            const now = bs.map(b => b.dataset.t + ':' + txt(b)).join('|') + (hasRoute() ? '|route' : '');
            if (now !== sig) {
                sig = now;
                const title = (document.getElementById('tripTitle') || {}).textContent || '';
                /* gleiche Gruppen und Reihenfolge wie die Übersicht am Handy (rowsFor): Etappen oben, dann Reise · Organisation · Infos */
                const btnOf = id => bs.find(b => b.dataset.t === id), items = rowsFor();
                const one = i => i.id === 'route' ? routeBtn() : `<button type="button" data-t="${esc(i.id)}" title="${esc(i.label)}">${(btnOf(i.id).querySelector('span') || {}).innerHTML || ''}<span>${esc(i.label)}</span></button>`;
                const main = btnOf('stops');
                side.innerHTML = `<div class="d-side-top"><a class="d-side-home" href="../" title="Alle Reisen">${ic('chevronLeft')}<span>Alle Reisen</span></a>`
                    + `<button type="button" class="d-rail-tg" aria-expanded="false" aria-label="Seitenleiste aufklappen" title="Seitenleiste aufklappen">${ic('list')}</button></div>`
                    + `${title ? `<div class="d-side-t">${esc(title)}</div>` : ''}`
                    + (main ? `<button type="button" class="d-main" data-t="stops" title="${esc(txt(main))}">${(main.querySelector('span') || {}).innerHTML || ''}<span><b>${esc(txt(main))}</b><small>${esc(MAIN_HINT)}</small></span></button>` : '')
                    + GROUPS.map(([g, name]) => { const L = items.filter(i => i.group === g && i.id !== 'stops' && (i.id === 'route' || btnOf(i.id))); return L.length ? `<div class="d-sec" data-g="${g}"><div class="d-grp">${name}</div>` + L.map(one).join('') + '</div>' : ''; }).join('');
            }
            const inRoute = document.body.classList.contains('m-route');
            /* erst nach dem Laden entscheiden: vorher gibt es noch keine Stationen (Neuladen auf #route) */
            if (inRoute && !hasRoute() && !document.body.classList.contains('tb-loading')) document.body.classList.remove('m-route');
            side.querySelectorAll('button[data-t]').forEach(x => { const o = bs.find(b => b.dataset.t === x.dataset.t); x.classList.toggle('on', !inRoute && !!(o && o.classList.contains('on'))); });
            const r = side.querySelector('[data-route]');
            if (r) r.classList.toggle('on', inRoute);
            const on = dq.matches && bs.length > 1;
            document.body.classList.toggle('d-sidebar', on);
            document.body.classList.toggle('d-rail', on && rq.matches);
            if (!(on && rq.matches)) openRail(false);
            decoratePop();
        };
        /* Menü (Handy bzw. ohne Seitenleiste): gleiche Gruppen per CSS-order, dazu „Route“ nach der Karte */
        const decoratePop = () => {
            const links = document.querySelector('.nav-popover .popover-links');
            if (!links) return;
            const items = rowsFor(), set = (el, v) => { if (el.style.order !== String(v)) el.style.order = String(v); };
            GROUPS.forEach(([g, name], gi) => {
                let h = links.querySelector(`.pop-grp[data-g="${g}"]`);
                const any = items.some(i => i.group === g && i.id !== 'stops');
                if (!h && any) { h = document.createElement('div'); h.className = 'pop-grp'; h.dataset.g = g; h.textContent = name; links.appendChild(h); }
                if (h) { set(h, gi * 100 + 1); if (h.hidden !== !any) h.hidden = !any; }
            });
            let r = links.querySelector('.pop-route');
            if (!r && hasRoute()) { links.insertAdjacentHTML('beforeend', `<button type="button" class="pop-route" data-route="1"><span>${ic('pin')}</span>Route</button>`); r = links.querySelector('.pop-route'); }
            if (r && r.hidden !== !hasRoute()) r.hidden = !hasRoute();
            items.forEach((i, k) => {
                const el = i.id === 'route' ? r : links.querySelector(`.pop-btn[data-t="${CSS.escape(i.id)}"]`);
                if (el) set(el, i.id === 'stops' ? 0 : GROUPS.findIndex(([g]) => g === i.group) * 100 + 2 + k);
            });
        };
        const goRoute = () => {
            showRoute();
            if (location.hash !== '#route') history.replaceState(history.state, '', location.pathname + location.search + '#route');
            window.scrollTo(0, 0);
        };
        document.addEventListener('click', e => {
            if (e.target.closest('.nav-popover [data-route]')) { goRoute(); const pop = document.getElementById('navPopover'); if (pop) pop.classList.remove('open'); later(); return; }
            /* anderer Bereich über Reiter oder Menü: Route verlassen */
            if (e.target.closest('.tabs .tab[data-t], .pop-btn[data-t]')) { document.body.classList.remove('m-route'); later(); }
        });
        /* schmale Leiste aufklappen (überlagert den Inhalt); schließt nach der Auswahl, per Escape oder Klick daneben */
        const openRail = v => {
            if (document.body.classList.contains('d-open') === v) return;
            document.body.classList.toggle('d-open', v);
            const tg = side.querySelector('.d-rail-tg');
            if (tg) { tg.setAttribute('aria-expanded', String(v)); tg.setAttribute('aria-label', v ? 'Seitenleiste einklappen' : 'Seitenleiste aufklappen'); tg.title = tg.getAttribute('aria-label'); }
        };
        document.addEventListener('keydown', e => { if (e.key === 'Escape' && document.body.classList.contains('d-open')) { openRail(false); const tg = side.querySelector('.d-rail-tg'); if (tg) tg.focus(); } });
        document.addEventListener('click', e => { if (document.body.classList.contains('d-open') && !side.contains(e.target)) openRail(false); });
        side.addEventListener('click', e => {
            if (e.target.closest('.d-rail-tg')) { openRail(!document.body.classList.contains('d-open')); return; }
            openRail(false);
            if (e.target.closest('[data-route]')) { goRoute(); build(); return; }
            const x = e.target.closest('button[data-t]');
            if (!x) return;
            document.body.classList.remove('m-route');
            const o = src().find(b => b.dataset.t === x.dataset.t);
            if (o) { o.click(); const pop = document.getElementById('navPopover'); if (pop) pop.classList.remove('open'); window.scrollTo(0, 0); }
            build();
        });
        let t = 0;
        const later = () => { if (!t) t = requestAnimationFrame(() => { t = 0; build(); }); };
        const pop = document.querySelector('.nav-popover');
        if (pop) new MutationObserver(later).observe(pop, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'hidden', 'style'] });
        const tt = document.getElementById('tripTitle');
        if (tt) new MutationObserver(() => { sig = ''; later(); }).observe(tt, { childList: true, characterData: true, subtree: true });
        dq.addEventListener('change', build);
        rq.addEventListener('change', build);
        sideBuild = later;
        build();
    }

    /* PC (ab 1100 px): in der Route steht die vorhandene Karte (#mapBox) rechts daneben. Die Karte wird nur umgehängt,
       beim Verlassen der Route kommt sie an ihren Platz zurück; Leaflet passt sich über das resize-Ereignis an. */
    function routeWithMap() {
        const wq = matchMedia('(min-width: 1100px)');
        let slot = null;
        const sync = () => {
            const box = document.getElementById('mapBox');
            if (!box || !routeMap) return;
            const want = wq.matches && document.body.classList.contains('m-route');
            const inside = box.parentElement === routeMap;
            if (want === inside) return;
            if (want) { slot = document.createComment('mapBox'); box.before(slot); routeMap.appendChild(box); }
            else if (slot && slot.parentNode) { slot.replaceWith(box); slot = null; }
            routeView.classList.toggle('with-map', want);
            requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
        };
        new MutationObserver(sync).observe(document.body, { attributes: true, attributeFilter: ['class'] });
        wq.addEventListener('change', sync);
        sync();
    }

    function init() {
        const header = document.querySelector('.sticky-header header');
        const sticky = document.querySelector('.sticky-header');
        if (!header || !sticky) return;
        /* Zurück-Knopf vor dem Titel (nur Handy sichtbar) */
        const back = document.createElement('button');
        back.type = 'button'; back.className = 'm-back'; back.setAttribute('aria-label', 'Zurück');
        back.innerHTML = ic('chevronLeft');
        back.onclick = stepBack;
        header.insertBefore(back, header.firstElementChild);
        /* Browser-Zurück aus einem Bereich: wieder die Übersicht der Reise */
        window.addEventListener('popstate', e => { if (document.querySelector('.act-modal.open')) return; /* Zurück schließt nur das Ideen-Fenster */ if (mq.matches && !(e.state && e.state.tbView)) setHome(true); });
        /* Übersicht und Route direkt unter der Kopfzeile */
        home = document.createElement('section');
        home.id = 'tripHome'; home.className = 'm-home-view';
        routeView = document.createElement('section');
        routeView.id = 'tripRoute'; routeView.className = 'm-route-view';
        /* Liste (wird neu gezeichnet) und Platz für die Karte daneben (PC, siehe routeWithMap) */
        routeList = document.createElement('div'); routeList.className = 'm-route-list';
        routeMap = document.createElement('div'); routeMap.className = 'm-route-map';
        routeView.append(routeList, routeMap);
        sticky.after(home, routeView);
        routeWithMap();
        /* Schwebende Leiste unten (nur Handy, siehe trip.css) */
        bar = document.createElement('nav');
        bar.className = 'm-tabbar'; bar.setAttribute('aria-label', 'Reise');
        buildBar();
        document.body.appendChild(bar);
        /* Start: Übersicht, außer beim Neuladen eines offenen Bereichs */
        /* Direktlink mit Bereich (z. B. …#budget vom Dashboard oder geteilt) öffnet diesen Bereich statt der Übersicht */
        const h = decodeURIComponent(location.hash.slice(1));
        let fresh = true;
        try { const n = performance.getEntriesByType('navigation')[0]; fresh = !n || n.type === 'navigate'; } catch (e) {}
        const s = (fresh && h && h !== 'home') ? h : stored();
        if (s === 'route') { setHome(false); document.body.classList.add('m-route'); store('route'); mark('route'); }
        else { setHome(!s || s === 'home'); if (s && s !== 'home') mark(s); }
        /* Seite fertig geladen (tb-loading weg) oder Countdown aktualisiert → Übersicht neu zeichnen */
        new MutationObserver(render).observe(document.body, { attributes: true, attributeFilter: ['class'] });
        const cd = document.getElementById('countdown');
        if (cd) new MutationObserver(() => { if (document.body.classList.contains('m-home')) render(); }).observe(cd, { childList: true, characterData: true, subtree: true });
        const links = document.getElementById('popLinks');
        if (links) new MutationObserver(render).observe(links, { childList: true });
        mq.addEventListener('change', e => { if (e.matches) render(); });
        desktopNav();
        /* Neuladen mit #bereich: der Browser springt sonst unter die Kopfzeile */
        window.addEventListener('load', () => { if (mq.matches) setTimeout(() => window.scrollTo(0, 0), 0); });
        /* Start hängt (schwaches Netz, Bibliothek fehlt): nach 8 s „Neu laden“ anbieten */
        setTimeout(() => {
            const g = document.getElementById('tbGate');
            if (document.body.classList.contains('tb-loading') && g && !g.hidden && !g.querySelector('.m-reload'))
                g.insertAdjacentHTML('beforeend', '<p class="note">Das dauert ungewöhnlich lange.</p><button class="btn m-reload" type="button" onclick="location.reload()">Neu laden</button>');
        }, 8000);
    }

    /* Nach links wischen (nur Handy): Zeilen mit .sw-row schieben rechts ihre Aktionen (.sw-acts, z. B. Bearbeiten / Löschen) herein.
       Auf dem Desktop stehen die Aktionen normal in der Zeile. */
    (function swipe() {
        const small = window.matchMedia('(max-width: 767.98px)');
        let row = null, x0 = 0, y0 = 0, base = 0, cur = 0, mode = 0, open = null;
        const width = r => { const a = r.querySelector('.sw-acts'); return a ? a.offsetWidth : 0; };
        const set = (r, v, anim) => { cur = v; r.classList.toggle('sw-anim', !!anim); r.style.setProperty('--sx', v + 'px'); };
        const close = r => { if (!r) return; set(r, 0, true); r.classList.remove('sw-open'); if (open === r) open = null; };
        document.addEventListener('touchstart', e => {
            const r = e.target.closest && e.target.closest('.sw-row');
            if (open && open !== r) close(open);
            row = null;
            if (!r || !small.matches || e.target.closest('.sw-acts') || e.target.closest('input, select, textarea')) return;
            row = r; mode = 0; x0 = e.touches[0].clientX; y0 = e.touches[0].clientY;
            base = r.classList.contains('sw-open') ? -width(r) : 0; cur = base;
        }, { passive: true });
        document.addEventListener('touchmove', e => {
            if (!row) return;
            const mx = e.touches[0].clientX - x0, my = e.touches[0].clientY - y0;
            if (!mode) { if (Math.abs(mx) > 8 && Math.abs(mx) > Math.abs(my) * 1.2) mode = 1; else if (Math.abs(my) > 8) { mode = 2; row = null; return; } else return; }
            if (e.cancelable) e.preventDefault();
            const w = width(row);
            set(row, Math.max(-w - 24, Math.min(0, base + mx)), false);
        }, { passive: false });
        document.addEventListener('touchend', () => {
            if (!row) return;
            const r = row; row = null;
            if (mode !== 1) { if (r.classList.contains('sw-open')) close(r); return; }
            const w = width(r);
            if (cur < -w / 2) { set(r, -w, true); r.classList.add('sw-open'); open = r; } else close(r);
        });
        /* nach einer Aktion wieder zu */
        document.addEventListener('click', e => { const a = e.target.closest && e.target.closest('.sw-acts button'); if (a) close(a.closest('.sw-row')); });
    })();

    /* Barrierefreiheit für Overlays, die per Klasse „open“ erscheinen (Navigation, Ideen-Fenster):
       als Dialog auszeichnen, Fokus hinein, Escape schließt, beim Schließen Fokus zurück zum Auslöser */
    function a11yOverlay(el, label, closeFn) {
        if (!el || el.dataset.a11y) return;
        el.dataset.a11y = '1';
        el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true');
        if (label && !el.getAttribute('aria-label')) el.setAttribute('aria-label', label);
        let back = null;
        const onKey = e => { if (e.key === 'Escape' && el.classList.contains('open')) { e.stopPropagation(); closeFn(); } };
        new MutationObserver(() => {
            const open = el.classList.contains('open');
            if (open && !back) {
                back = document.activeElement;
                document.addEventListener('keydown', onKey, true);
                if (!el.contains(document.activeElement)) {
                    const f = el.querySelector('button:not([disabled]), a[href], input, [tabindex]:not([tabindex="-1"])');
                    if (f) f.focus({ preventScroll: true });
                }
            } else if (!open && back) {
                document.removeEventListener('keydown', onKey, true);
                const b = back; back = null;
                if (b && b.isConnected && b.focus && !el.contains(b)) b.focus({ preventScroll: true });
            }
        }).observe(el, { attributes: true, attributeFilter: ['class'] });
    }
    function a11yInit() {
        const nav = document.getElementById('navPopover');
        a11yOverlay(nav, 'Navigation', () => nav.classList.remove('open'));
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', a11yInit); else a11yInit();

    window.TBTripMobile = {
        setData(d) { const tiles = Object.assign({}, data.tiles, d && d.tiles); data = Object.assign(data, d || {}, { tiles }); render(); },
        setTile(id, t) { data.tiles = Object.assign({}, data.tiles, { [id]: t }); render(); },
        /* die Seite hat selbst den Bereich gewechselt (z. B. Stopp → Karte) */
        mark(id) { if (document.body.classList.contains('m-home') || document.body.classList.contains('m-route')) return; mark(id); },
        showRoute,
        /* Bereich von überall öffnen (Heute-Karte, Suche); true = erledigt */
        go(id) {
            if (mq.matches) { if (id === 'home') { setHome(true); return true; } if (id !== 'route' && !document.querySelector(`.pop-btn[data-t="${CSS.escape(id)}"]`)) return false; open(id); return true; }
            if (id === 'route' || id === 'home') { showRoute(); if (sideBuild) sideBuild(); return true; }
            const b = document.querySelector(`.pop-btn[data-t="${CSS.escape(id)}"]`);
            if (!b) return false;
            b.click(); document.body.classList.remove('m-route'); if (sideBuild) sideBuild(); return true;
        },
        a11yOverlay
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
