/* TravelBase – Reise-Vorlage
   Baut die komplette Reiseseite aus den Daten in Supabase (trip_sections) auf.
   Welche Bereiche erscheinen, hängt nur davon ab, welche Daten die eigene Rolle sehen darf:
     meta, places, routes, routeStyles, legend, bounds          → Karte & Zeitraum (alle)
     plans, regions, persons, calendar, flights, infos, links,
     todos, workdays, climate, stations                         → je nach min_role des Abschnitts
   Live-Planung (shared/planner.js): Mitreisende und Admins bearbeiten Stopps, Ablauf, Unterkünfte und Transporte.
   Bearbeitet wird RAW (die Daten wie in der Datenbank); DATA ist die daraus abgeleitete Anzeige
   (z. B. mit verschobenen Daten bei Vielleicht-Reisen) und wird nach jeder Änderung neu erzeugt. */
(function () {
    'use strict';
    const $ = s => document.querySelector(s);
    const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const pad = n => String(n).padStart(2, '0');
    const localISO = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const dayNum = iso => Math.round(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 864e5);
    const fmtDM = iso => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.`;
    /* Anzeige immer mit Wochentag in Klammern: „14.04. (So)“ bzw. „14.04.2027 (So)“ */
    const WDS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
    const wdOf = iso => WDS[new Date(iso + 'T12:00:00Z').getUTCDay()];
    const fmtD = iso => `${fmtDM(iso)} (${wdOf(iso)})`;
    const fmtDY = iso => `${fmtDM(iso)}${iso.slice(0, 4)} (${wdOf(iso)})`;
    /* Linien-Symbol aus shared/icons.js (ältere Seite aus dem Cache ohne icons.js → leer) */
    const ic = n => window.tbIcon ? tbIcon(n) : '';
    /* Inhalte, die Mitreisende schreiben: HTML säubern, Farben prüfen (ältere travelbase.js aus dem Cache → escapen) */
    const rich = s => window.TB && TB.safeHtml ? TB.safeHtml(s) : esc(s);
    const note = s => window.TB && TB.fmt ? TB.fmt(s) : rich(s);
    const col = (c, f = '#15803d') => window.TB && TB.safeColor ? TB.safeColor(c, f) : f;
    /* "Heute" – zum Testen per URL überschreibbar: ?heute=2027-04-10 */
    const TODAY = (() => { const q = new URLSearchParams(location.search).get('heute'); return /^\d{4}-\d{2}-\d{2}$/.test(q || '') ? q : localISO(new Date()); })();
    /* Kennung: generische Seite reise/?r=<slug>, sonst (alte Ordner) der letzte Pfadteil */
    const TRIP_SLUG = (() => {
        const q = new URLSearchParams(location.search).get('r');
        if (q) return q.trim().toLowerCase();
        const p = location.pathname.replace(/index\.html$/, '').split('/').filter(Boolean); return p[p.length - 1];
    })();
    if (TRIP_SLUG === 'reise') location.replace('../');   /* reise/ ohne ?r= → Übersicht */

    let DATA = null, RAW = null, RES = null, ROLE = null, TRIP_ID = null, TRIP_FLAGS = [], TRIP_MAYBE = false, map = null;
    let markers = {};
    const canEdit = () => ROLE === 'admin' || ROLE === 'member';
    /* Mitreisend (traveler): sieht die Bereiche der Mitreisenden, plant aber nicht (Etappen/Ablauf nur Anzeige) */
    const canSee = () => canEdit() || ROLE === 'traveler';
    const clone = v => JSON.parse(JSON.stringify(v));
    const planState = {}, planGap = {};
    /* Möglicher Ablauf als Konfigurator (nur der erste Ablauf einer Reise mit Etappen-Nächten) */
    /* Konfigurator auch für Mitreisende (bearbeiten nur Tage ihrer Etappen, TBPlanner.canDay) */
    const cfgFor = p => canSee() && !!(window.TBPlanner && TBPlanner.ready && TBPlanner.cfgOn && TBPlanner.cfgOn() && p === (DATA.plans || [])[0]);

    /* ---------- Laden ---------- */
    function gate(html) { const g = $('#tbGate'); g.innerHTML = html; g.hidden = !html; }
    async function load() {
        if (!window.TB || !TB.configured) { gate(`<h2>${ic('gear')}Noch nicht eingerichtet</h2><p class="note">Supabase ist noch nicht verbunden (shared/config.js).</p>`); return false; }
        let res;
        try { res = await TB.loadTrip(TRIP_SLUG); }
        catch (e) { gate(`<h2>${ic('alert')}Fehler beim Laden</h2><p class="note">${esc(TB.errorText(e))}</p><a href="../">← Zur Übersicht</a>`); return false; }
        if (!res) { location.replace('../?next=' + encodeURIComponent(TRIP_SLUG)); return false; }
        if (res.denied) { gate(`<h2>${ic('lock')}Kein Zugriff</h2><p class="note">Du bist für diese Reise nicht freigeschaltet.</p><a href="../">← Zur Übersicht</a>`); return false; }
        RES = res; RAW = res.data; ROLE = res.role; TRIP_ID = res.trip.id; TRIP_FLAGS = res.trip.flags || []; TRIP_MAYBE = !!res.trip.tentative;
        /* Gäste: nur Anzeige, ohne Buchungsstatus (trip.css body.tb-guest) */
        document.body.classList.toggle('tb-guest', !canSee());
        /* Ablauf-IDs werden als HTML-id benutzt: nur sichere Zeichen */
        (RAW.plans || []).forEach((p, i) => { if (!/^[A-Za-z][\w-]{0,40}$/.test(p.id || '')) p.id = 'plan' + (i + 1); p.rows = Array.isArray(p.rows) ? p.rows : []; });
        /* Neue Reise ohne Ablauf: leeren Ablauf zum Befüllen anbieten (gespeichert wird erst mit dem ersten Tag) */
        if (canEdit() && Array.isArray(RAW.plans) && !RAW.plans.length) newPlan();
        derive();
        $('#tbWho').innerHTML = ic('person') + esc(res.user.name || res.user.email);
        $('#tbOffline').hidden = !res.offline;
        return true;
    }

    /* Name des Tagesplan-Bereichs: für alle Reisen gleich (plans[].title/tabLabel werden nicht angezeigt) */
    const ABLAUF = 'Möglicher Ablauf';
    function newPlan() {
        RAW.plans = RAW.plans || [];
        const p = { id: 'ablauf', title: ABLAUF, tabLabel: ABLAUF, rows: [] };
        RAW.plans.push(p);
        return p;
    }
    /* Anzeige-Daten aus RAW ableiten */
    let LEG_END = false, LEGS_ON = false;
    function derive() {
        DATA = clone(RAW);
        /* Jede Reise hat für Admins/Mitreisende alle Bereiche: To-Dos und mögliche Aktivitäten auch ohne Eintrag in den Daten */
        if (canSee()) {
            if (!DATA.todos) DATA.todos = { tags: [{ label: 'Allgemein' }], defaults: [] };
            if (DATA.activities == null) DATA.activities = true;
        }
        applyChosenStart(RES.trip);
        applyLegs();
        /* Gäste: Startansicht des Ablaufs aus den Etappen (Tage + Orte, ohne Ideen, Buchungen und Notizen –
           die Datenbank liefert Gästen ohnehin nur Etappen, Strecken und Zeitraum, travelbase_load_trip) */
        const m = DATA.meta || {};
        if (!canEdit() && !(DATA.plans || []).length && m.start && window.TBPlanner && TBPlanner.legs && TBPlanner.legs(DATA.places || {}, m.start).on)
            DATA.plans = [{ id: 'ablauf', title: ABLAUF, rows: [], guest: true }];
    }
    /* Etappen (Nächte je Stopp, shared/planner.js): Daten der Stopps für Karte/Popups; ohne festes Ende ergibt
       die Summe der Nächte das Reiseende */
    function applyLegs() {
        LEG_END = LEGS_ON = false;
        if (!window.TBPlanner || !TBPlanner.legs || !DATA.places) return;
        const m = DATA.meta = DATA.meta || {};
        const P = DATA.places;
        /* erneute Besuche („same“) tragen die Nummer des ersten Besuchs */
        if (TBPlanner.labels) TBPlanner.labels(P).forEach((n, k) => { P[k].label = n; });
        const L = TBPlanner.legs(P, m.start || null);
        LEGS_ON = L.on;
        if (!L.on) return;
        L.list.forEach(g => { if (P[g.k]) P[g.k].date = TBPlanner.legText(g); });
        /* Punkt auf der Karte = erster Besuch: zeigt alle Zeiträume */
        Object.values(P).forEach(p => { const o = p && p.same && P[p.same]; if (o && p.date && o !== p) o.date = [o.date, p.date].filter(Boolean).join(' · '); });
        if (L.end && (!m.end || m.end === m.start) && L.total > 0) {
            m.end = L.end; LEG_END = true;
            m.period = `${fmtD(m.start)} – ${fmtDY(m.end)}`;
        }
    }

    /* ---------- Vielleicht-Reise mit gewähltem Startdatum ----------
       Tagespläne ohne Datum („Tag 1, Tag 2 …“) bekommen echte Tage, sobald die Reise ein Startdatum hat
       (auf der Übersicht wählbar). Zeitraum im Kopf, Countdown und Karten-Popups ziehen mit. */
    function applyChosenStart(trip) {
        if (!trip || !trip.start_date) return;
        const m0 = DATA.meta || {};
        if (m0.start && m0.start !== trip.start_date) return shiftTrip(m0.start, trip.start_date);
        const s0 = trip.start_date, WD = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
        const add = n => { const d = new Date(Date.UTC(+s0.slice(0, 4), +s0.slice(5, 7) - 1, +s0.slice(8, 10) + n)); return d.toISOString().slice(0, 10); };
        const label = iso => `${fmtDM(iso)} (${WD[new Date(iso + 'T12:00:00Z').getUTCDay()]})`;
        const tagN = n => /^Tag (\d+)$/.exec(n || '');
        (DATA.plans || []).forEach(p => (p.rows || []).forEach((r, i) => {
            if (r.from) return;
            const m = tagN(r.date), off = m ? +m[1] - 1 : i;
            r.from = add(off); r.date = label(r.from);
        }));
        Object.values(DATA.places || {}).forEach(pl => {
            if (pl.date) pl.date = pl.date.replace(/Tag (\d+)/g, (_, n) => label(add(+n - 1)));
        });
        const m = DATA.meta = DATA.meta || {};
        if (!m.start) {
            m.start = s0; m.end = trip.end_date || s0;
            const range = `${fmtD(m.start)} – ${fmtDY(m.end)}`;
            m.period = m.period ? m.period.replace(/^Zeitraum offen/, range) : range;
        }
    }

    /* Reise mit fertigem, datiertem Plan wurde auf der Übersicht verschoben (date_flexible):
       alle Daten rücken um dieselbe Zahl Tage – ISO-Daten in den Daten und „25.03. (Do)“ / „Do 25.03.“ in Texten.
       Feiertage (workdays.*.holidays) bleiben, wo sie sind. In der Datenbank bleibt der Plan unverändert. */
    function shiftTrip(base, start) {
        const off = dayNum(start) - dayNum(base);
        if (!off) return;
        const WD = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
        const by = +base.slice(0, 4), bm = +base.slice(5, 7);
        const shiftISO = iso => new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10) + off)).toISOString().slice(0, 10);
        const wd = iso => WD[new Date(iso + 'T12:00:00Z').getUTCDay()];
        const RX = /(?:\b(Mo|Di|Mi|Do|Fr|Sa|So),? )?\b(\d{2})\.(\d{2})\.(\d{4})?( \((?:Mo|Di|Mi|Do|Fr|Sa|So)\))?/g;
        const shiftText = t => t.replace(RX, (all, pre, d, mo, y, post) => {
            if (+mo < 1 || +mo > 12 || +d < 1 || +d > 31) return all;
            const yy = y ? +y : by + (+mo < bm - 6 ? 1 : +mo > bm + 6 ? -1 : 0);
            const iso = shiftISO(`${yy}-${mo}-${d}`), w = wd(iso);
            return (pre ? w + ' ' : '') + `${iso.slice(8, 10)}.${iso.slice(5, 7)}.` + (y ? iso.slice(0, 4) : '') + (post ? ` (${w})` : '');
        });
        const walk = (v, key) => {
            if (key === 'holidays') return v;
            if (typeof v === 'string') {
                if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return shiftISO(v);
                if (/^\d{4}-\d{2}-\d{2}T/.test(v)) return shiftISO(v.slice(0, 10)) + v.slice(10);
                return shiftText(v);
            }
            if (Array.isArray(v)) return v.map(x => walk(x, key));
            if (v && typeof v === 'object') { for (const k of Object.keys(v)) v[k] = walk(v[k], k); return v; }
            return v;
        };
        walk(DATA);
    }

    /* ---------- Kopf ---------- */
    function renderHeader() {
        const m = DATA.meta || {};
        document.title = (m.title || 'Reise') + ' · TravelBase';
        $('#tripTitle').textContent = (m.icon || '🌍') + ' ' + (m.title || '');
        /* Zeitraum aus meta.start/end mit Wochentagen; Zusatz nach „·“ (z. B. „14 Tage“) aus dem gespeicherten Text */
        const isoRx = /^\d{4}-\d{2}-\d{2}$/, extra = String(m.period || '').split(' · ').slice(1);
        $('#tripPeriod').textContent = isoRx.test(m.start || '') ? [`${fmtD(m.start)}${isoRx.test(m.end || '') && m.end !== m.start ? ` – ${fmtDY(m.end)}` : ''}`, ...extra].join(' · ') : m.period || '';
        updateCountdown();
        if (!renderHeader.timer) renderHeader.timer = setInterval(updateCountdown, 30000);
    }
    function updateCountdown() {
        const m = DATA.meta || {}, el = $('#countdown');
        if (!m.start) { el.hidden = true; return; }
        const end = m.end || m.start, now = dayNum(TODAY);
        if (now > dayNum(end)) { el.innerHTML = ic('checkCircle') + 'Reise abgeschlossen'; return; }
        if (now >= dayNum(m.start)) { el.innerHTML = ic('sparkles') + `Unterwegs · Tag ${now - dayNum(m.start) + 1} von ${dayNum(end) - dayNum(m.start) + 1}`; return; }
        const target = m.departureUTC ? new Date(m.departureUTC).getTime() : Date.UTC(+m.start.slice(0, 4), +m.start.slice(5, 7) - 1, +m.start.slice(8, 10));
        const t = Math.max(0, Math.floor((target - Date.now()) / 1000));
        el.innerHTML = ic('clock') + `Noch <b>${Math.floor(t / 86400)}</b> T., <b>${Math.floor(t / 3600) % 24}</b> Std., <b>${Math.floor(t / 60) % 60}</b> Min.`;
    }

    /* ---------- Navigation (Tabs & Menü werden aus den vorhandenen Daten gebaut) ---------- */
    function sections() {
        const s = [];
        /* Etappen ganz oben: dort wird die Reise geplant (Inhalt aus shared/planner.js) */
        /* Gäste sehen den Etappenplaner nicht (nur Route, Karte und Ablauf) */
        if (canSee() && DATA.places && window.TBPlanner && TBPlanner.mountStops) s.push({ id: 'stops', icon: ic('route'), label: 'Etappen', tab: true });
        if (DATA.places) s.push({ id: 'mapview', icon: ic('map'), label: 'Karte', tab: true });
        (DATA.plans || []).forEach(p => s.push({ id: p.id, icon: ic('calendar'), label: ABLAUF, tab: true }));
        /* Unterkünfte (eigener Bereich): wenn Daten da sind (Array oder Gruppen wie { th: [], sl: [] })
           oder man sie anlegen darf und die Reise einen Ablauf oder Etappen hat (Gäste bekommen keine) */
        const st = DATA.stations, stN = Array.isArray(st) ? st.length : st && typeof st === 'object' ? Object.values(st).reduce((n, a) => n + (Array.isArray(a) ? a.length : 0), 0) : 0;
        /* abgeschlossene Reisen: leere Bereiche zum Anlegen (Unterkünfte, Transporte) nicht mehr anbieten */
        const m = DATA.meta || {}, endIso = m.end || m.start || (RES && RES.trip && (RES.trip.end_date || RES.trip.start_date)), past = !!endIso && endIso < TODAY;
        if (stN || (canSee() && !past && (DATA.plans || (DATA.places && window.TBPlanner && TBPlanner.mountStops)))) s.push({ id: 'acc', icon: ic('bed'), label: 'Unterkünfte', tab: true });
        /* Anwesenheit: alte Reisen mit calendar; sonst automatisch, sobald Etappen Nächte und Reisende haben */
        const legsOn = Object.values(DATA.places || {}).some(p => p && p.num != null && p.nights != null);
        if ((DATA.calendar || legsOn) && (DATA.persons || []).length) s.push({ id: 'cal', icon: ic('users'), label: 'Anwesenheit', tab: true });
        /* Ideenspeicher je Ort (shared/ideas.js, enthält auch die früheren „Möglichen Aktivitäten“): eingeschaltet über
           "activities": true (Vorgabe in derive()), nur Admins und Mitreisende, Gäste nie */
        if (DATA.activities && canSee()) s.push({ id: 'ideas', icon: ic('bulb'), label: 'Ideenspeicher' });
        // To-Dos als eigener Bereich; eine ältere Seite aus dem Cache ohne #todos zeigt sie weiter unter „Infos & mehr“
        const todoPane = DATA.todos && !!$('#todos');
        if (todoPane) s.push({ id: 'todos', icon: ic('checkCircle'), label: 'To-Dos' });
        /* Ausgaben & Kosten (shared/budget.js): nur Admins und Mitreisende, Gäste nie */
        if (canSee() && window.TBPack) s.push({ id: 'pack', icon: ic('backpack'), label: 'Packliste & Gewicht' });
        if (canSee() && window.TBBudget) s.push({ id: 'budget', icon: ic('wallet'), label: 'Ausgaben & Kosten' });
        /* Infos & mehr nur für Admins/Mitreisende (Gäste bekommen Reisende nur für Farben und Anwesenheit) */
        if (canSee() && ((DATA.persons || []).some(p => p.start) || (legsOn && (DATA.persons || []).length) || DATA.workdays || (ROLE === 'admin' && canEdit()) || (DATA.todos && !todoPane) || DATA.infos || DATA.links || (ROLE === 'admin' && DATA.plans))) s.push({ id: 'misc', icon: ic('info'), label: 'Infos & mehr' });
        if ((DATA.flights || []).length || (canSee() && !past && DATA.plans)) s.push({ id: 'flights', icon: ic('plane'), label: (DATA.flights || []).some(f => f.mode && f.mode !== 'flight') || canSee() ? 'Flüge & Transporte' : 'Flüge' });
        /* Sonstige Buchungen (Aktivitäten, Tickets …, shared/planner.js): nur Admins und Mitreisende, Daten im Abschnitt member */
        if (canSee() && window.TBPlanner && TBPlanner.renderOthers) s.push({ id: 'others', icon: ic('ticket'), label: 'Sonstige Buchungen' });
        if (DATA.climate || (ROLE === 'admin' && PLR())) s.push({ id: 'climate', icon: ic('cloudSun'), label: 'Klima & Wetter' });
        return s;
    }
    let SECTIONS = [];
    function renderNav() {
        SECTIONS = sections();
        if (SECTIONS.some(x => x.id === 'ideas') && !$('#ideas')) $('#planPanes').insertAdjacentHTML('afterend', '<div id="ideas" class="pane"></div>');
        if (SECTIONS.some(x => x.id === 'acc') && !$('#acc')) $('#planPanes').insertAdjacentHTML('afterend', '<div id="acc" class="pane"></div>');
        if (SECTIONS.some(x => x.id === 'pack') && !$('#pack')) $('#planPanes').insertAdjacentHTML('afterend', '<div id="pack" class="pane"></div>');
        if (SECTIONS.some(x => x.id === 'budget') && !$('#budget')) $('#planPanes').insertAdjacentHTML('afterend', '<div id="budget" class="pane"></div>');
        if (SECTIONS.some(x => x.id === 'others') && !$('#others')) $('#flights').insertAdjacentHTML('afterend', '<div id="others" class="pane"></div>');
        if (SECTIONS.some(x => x.id === 'stops') && !$('#stops')) $('#mapview').insertAdjacentHTML('afterend', '<div id="stops" class="pane"></div>');
        const tabs = SECTIONS.filter(s => s.tab);
        $('#tabs').style.setProperty('--tab-count', tabs.length + 1);
        /* Schnellauswahl einzeilig: „Tagesplan Peru“ / „Möglicher Ablauf Peru“ → „Peru“ (voller Name als Tooltip) */
        $('#tabs').innerHTML = tabs.map(s => `<button class="tab${s.id === 'stops' ? ' tab-main' : ''}" data-t="${esc(s.id)}" title="${esc(s.label)}"><span>${s.icon}</span>${esc(s.label.replace(/^(Tagesplan|Möglicher Ablauf) (?=\S)/, ''))}</button>`).join('')
            + '<button class="tab tab-menu" id="menuTab" type="button" aria-label="Menü öffnen"><span>' + ic('list') + '</span>Menü</button>';
        $('#popLinks').innerHTML = SECTIONS.map(s => `<button data-t="${esc(s.id)}" class="pop-btn${s.id === 'stops' ? ' pop-main' : ''}"><span>${s.icon}</span>${esc(s.label)}</button>`).join('');
        document.querySelectorAll('.tabs .tab[data-t]').forEach(b => b.onclick = () => switchTab(b.dataset.t));
        $('#menuTab').onclick = () => $('#navPopover').classList.add('open');
        document.querySelectorAll('.pop-btn').forEach(b => b.onclick = () => { switchTab(b.dataset.t); $('#navPopover').classList.remove('open'); });
    }
    let CURRENT = null, IDEAS_CAT = '';
    function switchTab(id) {
        /* alter Link #bookings (Buchungen) öffnet die Unterkünfte */
        if (id === 'bookings') id = SECTIONS.some(s => s.id === 'acc') ? 'acc' : 'flights';
        /* alte Thailand-Links (#thailand / #srilanka) öffnen den Ablauf */
        if ((id === 'thailand' || id === 'srilanka') && !SECTIONS.some(s => s.id === id)) id = 'ablauf';
        /* alter Link #activities (Mögliche Aktivitäten) öffnet den Ideenspeicher, gefiltert auf „Aktivität“ */
        if (id === 'activities') { id = 'ideas'; IDEAS_CAT = 'activity'; if (window.TBIdeas && TBIdeas.ready) TBIdeas.setFilter('activity'); }
        /* #route (Neuladen in der Route): darunter bleibt der bisherige Bereich bzw. die Karte, die Route liegt darüber */
        if (id === 'route' && window.TBTripMobile && TBTripMobile.showRoute) {
            if (!CURRENT) switchTab(SECTIONS.some(s => s.id === 'mapview') ? 'mapview' : SECTIONS[0].id);
            TBTripMobile.showRoute();
            if (location.hash !== '#route') history.replaceState(history.state, '', location.pathname + location.search + '#route');
            return;
        }
        if (!SECTIONS.some(s => s.id === id)) id = SECTIONS[0].id;
        CURRENT = id;
        document.querySelectorAll('.tabs .tab').forEach(x => x.classList.toggle('on', x.dataset.t === id));
        document.querySelectorAll('.pane').forEach(x => x.classList.toggle('on', x.id === id));
        document.querySelectorAll('.pop-btn').forEach(x => x.classList.toggle('on', x.dataset.t === id));
        if (location.hash !== '#' + id) history.replaceState(null, '', location.pathname + location.search + '#' + id);
        window.scrollTo(0, 0);
        /* Möglicher Ablauf: den heutigen Tag in Sicht holen (sichtbare Tabelle bzw. Karten) */
        if ((DATA.plans || []).some(p => p.id === id)) requestAnimationFrame(() => {
            const t = [...document.querySelectorAll(`#${CSS.escape(id)} tr.today-row, #${CSS.escape(id)} .card.today-card`)].find(x => x.offsetParent);
            if (t) t.scrollIntoView({ block: 'center' });
        });
        if (window.TBTripMobile && TBTripMobile.mark) TBTripMobile.mark(id);
        if (id === 'mapview' && sizeMap) requestAnimationFrame(sizeMap);
    }
    /* ohne Hash startet die Seite ab Tablet in der Route (gibt es keine Stationen, bleibt darunter die Karte, siehe desktopNav);
       am Handy steuert trip-mobile.js die Start-Übersicht, dort weiter die Karte */
    function tabFromHash() {
        const h = location.hash.replace('#', '');
        if (!h && window.TBTripMobile && TBTripMobile.showRoute && matchMedia('(min-width: 768px)').matches) return switchTab('route');
        switchTab(h || (SECTIONS.some(s => s.id === 'mapview') ? 'mapview' : SECTIONS[0].id));
    }

    /* ---------- Karte ---------- */
    const DEFAULT_STYLES = {
        road: { color: '#0d9488', weight: 3.5, opacity: .9 },
        flight: { color: '#059669', weight: 2.5, opacity: .85, dashArray: '6, 6' },
        transfer: { color: '#64748b', weight: 2, opacity: .6, dashArray: '3, 3' }
    };
    /* Kartenfarben nach anwesenden Personen ("mapColors": "persons"): Orte und Strecken in den Farben der Personen,
       die laut Ablauf dort sind (mehrere = Tortenstück-Punkt bzw. gestreifte Linie). Ohne Personen (Gäste) bleiben die Ortsfarben. */
    /* Neue Reisen (ohne "mapColors"): Reisende aus der Live-Planung färben immer; Stopps ohne "who" = alle */
    const autoPersons = () => !DATA.mapColors && (DATA.persons || []).length > 0;
    const byPersons = () => (DATA.mapColors === 'persons' || autoPersons()) && (DATA.persons || []).length;
    const whoColors = who => byPersons() ? (DATA.persons || []).filter(p => (who || []).includes(p.key)).map(p => col(p.color)) : [];
    function placeWho(k) {
        const p = (DATA.places || {})[k] || {};
        if (Array.isArray(p.who)) return p.who;
        const who = new Set();
        (DATA.plans || []).forEach(p => (p.rows || []).forEach(r => { if ((r.focus || []).includes(k)) (r.who || []).forEach(x => who.add(x)); }));
        if (!who.size && (autoPersons() || LEGS_ON) && p.num != null) return (DATA.persons || []).map(x => x.key);
        return [...who];
    }
    function placeColorFor(keys) {
        if (keys.every(nobody)) return NOBODY;
        const who = new Set(); keys.forEach(k => placeWho(k).forEach(x => who.add(x)));
        return whoColors([...who]).length ? placeColor(keys[0], [...who]) : placeColor(keys[0]);
    }
    /* Stopp, bei dem bewusst niemand angehakt ist ("who": []): gelb */
    const NOBODY = '#eab308';
    const nobody = k => { const p = (DATA.places || {})[k]; return !!p && Array.isArray(p.who) && !p.who.length && byPersons(); };
    function placeColor(k, whoList) {
        if (!whoList && nobody(k)) return NOBODY;
        const cs = whoColors(whoList || placeWho(k));
        /* neue Reisen: Farbe kommt nur von den Reisenden; noch keine eingetragen = Farbe der ersten Person (Blau) */
        /* alte Reisen ohne Reisende: Farbe des Orts (passt zur Legende, z. B. Regionen), sonst Blau */
        if (!cs.length) return DATA.mapColors ? col((DATA.places[k] || {}).color) : (DATA.persons || []).length ? col(DATA.persons[0].color) : (DATA.places[k] || {}).color ? col(DATA.places[k].color) : '#2563eb';
        return cs.length === 1 ? cs[0] : `conic-gradient(${cs.map((c, i) => `${c} ${i / cs.length * 360}deg ${(i + 1) / cs.length * 360}deg`).join(', ')})`;
    }
    const legend = () => [...(byPersons() ? DATA.persons.map(p => [p.color, '●', p.name]) : []), ...(DATA.legend || [])].map(([c, sym, t]) => [col(c, 'var(--mute)'), esc(sym), t]);
    /* gespeicherte Strecken (routes: path oder via) in eine Karte bzw. Ebene zeichnen; false, wenn es keine gibt */
    function drawStored(target) {
        const P = DATA.places || {}, styles = { ...DEFAULT_STYLES, ...(DATA.routeStyles || {}) };
        let n = 0;
        (DATA.routes || []).forEach(r => {
            const pts = r.path || (r.via || []).map(k => P[k] && [P[k].lat, P[k].lng]).filter(Boolean);
            if (pts.length < 2) return;
            n++;
            const st = styles[r.style] || DEFAULT_STYLES.road, cs = whoColors(r.who);
            if (!cs.length) return L.polyline(pts, st).addTo(target);
            /* mehrere Personen: Linie in Streifen ihrer Farben (Flüge behalten eine Lücke) */
            const seg = 10, gap = st.dashArray ? 8 : 0, period = seg * cs.length + gap;
            cs.forEach((color, i) => L.polyline(pts, { ...st, color, dashArray: period > seg ? `${seg} ${period - seg}` : null, dashOffset: String(-i * seg) }).addTo(target));
        });
        return n > 0;
    }
    /* Karte: Leaflet fehlt (CDN nicht erreichbar) → von jsDelivr nachladen; Etappen-Liste erscheint auch ohne Karte.
       Größe/Start-Ausschnitt regelt TB.mapSize (ResizeObserver) – egal ob die Karte im Bereich Karte, in der Route
       (PC, umgehängt) oder im Vollbild sichtbar wird. */
    let sizeMap = null;
    function startMap() {
        const load = window.TB && TB.leaflet ? TB.leaflet() : Promise.resolve(false);
        if (window.L && window.L.map) { initMap(); load.then(() => sizeMap && sizeMap()); return; }  /* Normalfall; fehlt nur das CSS, lädt TB.leaflet es nach */
        renderStopPanel();
        mapNote(ic('clock') + 'Karte wird geladen …');
        load.then(ok => {
            if (!ok) { mapNote(`${ic('wifiOff')}Karte konnte nicht geladen werden. <button type="button" class="link-inline" id="mapRetry">Erneut versuchen</button>`); const b = $('#mapRetry'); if (b) b.onclick = () => safe(startMap); return; }
            if (!map) safe(initMap);
        });
    }
    function mapNote(html) {
        const el = $('#map');
        if (!el || map) return;
        el.innerHTML = html ? `<div class="map-note">${html}</div>` : '';
    }
    function initMap() {
        const tiles = (window.TB && TB.mapTiles) || ((url, o) => L.tileLayer(url, o));
        const layer = (url, attr, maxZoom = 15) => tiles(url, { maxZoom, attribution: attr });
        const baseLayers = {
            '🇩🇪 OSM Deutsch (Deutsch / Landessprache)': layer('https://tile.openstreetmap.de/{z}/{x}/{y}.png', '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> (Deutscher Stil)'),
            '🌏 OSM Standard (NUR Landessprache)': layer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', '&copy; OpenStreetMap', 18),
            '🗺️ Esri Street (Englisch)': layer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}', 'Tiles &copy; Esri'),
            '⛰️ Topografisch (CyclOSM)': layer('https://{s}.tile-cyclosm.openstreetmap.fr/cyclosm/{z}/{x}/{y}.png', '&copy; OpenStreetMap / CyclOSM', 18),
            '⛰ OpenTopoMap (Gelände)': layer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', '&copy; OpenTopoMap', 17)
        };
        const first = DATA.mapLayer && baseLayers[DATA.mapLayer] ? DATA.mapLayer : Object.keys(baseLayers)[0];
        mapNote('');
        map = L.map('map', { layers: [baseLayers[first]] });
        sizeMap = window.TB && TB.mapSize ? TB.mapSize(map, fitStartView) : null;
        L.control.layers(baseLayers, null, { collapsed: true, position: 'topright' }).addTo(map);
        if (window.TBGlobe) TBGlobe.init({ box: $('#map'), points: () => GLOBE.points, lines: () => GLOBE.lines, tour: () => window.TBLines && TBLines.tour && window.TBPlanner && TBPlanner.ready ? TBLines.tour() : null, onView: () => map.closePopup() });
        drawMap();
        fitStartView();
    }
    /* Inhalt der Karte (Linien, Punkte, Legende): wird nach Änderungen allein neu gezeichnet, Kacheln und Ausschnitt bleiben */
    let content = null, legendCtl = null;
    /* dieselben Punkte und Linien für Globus und Equal Earth (globe.js) */
    const GLOBE = { points: [], lines: [] };
    function drawMap() {
        if (content) content.remove();
        if (legendCtl) { legendCtl.remove(); legendCtl = null; }
        content = L.layerGroup().addTo(map); markers = {};
        const TL = window.TBLines && window.TBPlanner && TBPlanner.ready ? TBLines : null, editing = !!TL && TL.editing();
        if (TL) TL.reset();
        const P = DATA.places || {};
        /* Linien: aus den Etappen (Reihenfolge + eingetragene Transporte), sonst die gespeicherten Strecken */
        const PLm = window.TBPlanner && TBPlanner.ready && TBPlanner.drawRoute ? TBPlanner : null;
        const byLegs = !!(PLm && PLm.drawRoute(content, RAW.places || {}, { main: true }));
        if (!byLegs) drawStored(content);
        /* Ohne eigene Strecken: automatische Linie durch die Stopps in Reihenfolge */
        const PL = window.TBPlanner;
        if (!byLegs && !(DATA.routes || []).length && PL) {
            const pts = PL.routeStops(P).map(x => [+x.p.lat, +x.p.lng]);
            if (pts.length > 1) L.polyline(pts, { ...DEFAULT_STYLES.road, dashArray: '8, 6' }).addTo(content);
        }
        const all = [];
        GLOBE.points = [];
        GLOBE.lines = byLegs ? TL.shapes(RAW.places || {}) : [];
        if (!byLegs) content.eachLayer(l => { const o = l.options || {}; if (l instanceof L.Polyline) GLOBE.lines.push({ pts: l.getLatLngs().map(q => [q.lat, q.lng]), stroke: o.color, weight: Math.min(+o.weight || 3, 3), dash: o.dashArray, offset: o.dashOffset, alpha: o.opacity }); });
        Object.entries(P).forEach(([key, p]) => {
            if (!isFinite(+p.lat) || !isFinite(+p.lng)) return;
            /* erneuter Besuch: kein eigener Punkt, der Punkt des ersten Besuchs gilt */
            if (p.same && P[p.same]) return;
            /* Punkt mit erneuten Besuchen: Farben aller Reisenden, die bei einem der Besuche dort sind */
            const again = Object.keys(P).filter(x => P[x] && P[x].same === key);
            const color = again.length ? placeColorFor([key, ...again]) : placeColor(key), solid = whoColors(placeWho(key))[0] || (DATA.mapColors ? col(p.color) : placeColor(key));
            const popup = `<b style="color:${solid}">${ic('pin')} ${esc(p.name)}</b>${p.date ? `<br><small>${ic('calendar')} ${esc(p.date)}</small>` : ''}${p.desc ? `<br>${note(p.desc)}` : ''}`;
            /* ohne Nummer (noNum): kleiner Punkt in denselben Farben, die Etappe behält ihren Platz im Plan */
            const no = p.num == null ? null : PL && PL.mapNo ? PL.mapNo(key, P) : p.label ?? p.num;
            const m = no === '' ? L.marker([p.lat, p.lng], { icon: L.divIcon({ className: 'nm-s', html: `<span style="background:${color}"></span>`, iconSize: [26, 26], iconAnchor: [13, 13] }), zIndexOffset: -500 })
                : no != null
                ? L.marker([p.lat, p.lng], { icon: L.divIcon({ className: 'nm', html: `<span style="display:flex;align-items:center;justify-content:center;width:100%;height:100%;border-radius:50%;background:${color}">${esc(no)}</span>`, iconSize: [24, 24], iconAnchor: [12, 12] }) })
                : L.circleMarker([p.lat, p.lng], { color: solid, fillColor: solid, fillOpacity: .9, radius: +p.size || 6 });
            /* Linien bearbeiten (lines.js): Punkte antippen verbindet zwei Orte, sonst Infos zum Ort */
            if (editing) m.on('click', () => TL.point(key)); else m.bindPopup(popup);
            m.addTo(content);
            markers[key] = m;
            all.push([p.lat, p.lng]);
            GLOBE.points.push({ lat: +p.lat, lng: +p.lng, no, color: no == null ? solid : color, popup });
        });
        /* Zwischenstopps der Flüge (auf der flachen Karte zeichnet sie lines.js) */
        if (byLegs && TL.hopPoints) TL.hopPoints(RAW.places || {}).forEach(h => GLOBE.points.push({ lat: h.lat, lng: h.lng, no: null, color: 'var(--ml-in, #ffffff)', popup: h.popup, hop: true }));
        /* Legende: gespeicherte Linien-Einträge gelten nur ohne Etappen-Linien, sonst die tatsächlich gezeichneten Arten */
        const LG = byLegs ? [...legend().filter(x => x[1] === '●'), ...((TL && TL.legend(RAW.places || {})) || [])] : legend();
        if (LG.length) {
            const lg = legendCtl = L.control({ position: 'bottomright' });
            lg.onAdd = () => {
                const d = L.DomUtil.create('div', 'legend');
                d.innerHTML = `<div class="lh" style="cursor:pointer">${ic('info')}Legende <span>▼</span></div><div class="lb${byLegs ? ' wide' : ''}" style="display:none;margin-top:4px">${LG.map(([c, sym, t]) => `<div><span style="color:${c}">${sym}</span>${esc(t)}</div>`).join('')}</div>`;
                L.DomEvent.disableClickPropagation(d);
                d.querySelector('.lh').onclick = () => {
                    const b = d.querySelector('.lb'), open = b.style.display === 'none';
                    b.style.display = open ? 'block' : 'none';
                    d.querySelector('span').textContent = open ? '▲' : '▼';
                };
                return d;
            };
            lg.addTo(map);
        }
        ALL_POINTS = all;
        renderStopPanel();
        if (TL) TL.mountUi();
        markPlace(TL && TL.picked());
        if (window.TBGlobe) TBGlobe.refresh();
    }
    function markPlace(k) { Object.entries(markers).forEach(([x, m]) => { const el = m.getElement && m.getElement(); if (el) el.classList.toggle('ml-from', x === k); }); }
    /* Karte nach Änderungen neu aufbauen, Ausschnitt bleibt */
    function rebuildMap() {
        if (!map) return window.L && window.L.map ? initMap() : renderStopPanel();
        drawMap();
        if (!fitted) fitStartView();
    }
    /* Stopp-Liste neben der Karte (Desktop: Split-View) + Distanz im Kopf */
    function renderStopPanel() {
        if (canSee() && window.TBPlanner && TBPlanner.mountStops && DATA.places) TBPlanner.mountStops(RAW.places || {});
    }
    /* Start-Ausschnitt erst setzen, wenn die Karte sichtbar ist – sonst rechnet Leaflet
       mit 0 Pixeln Größe und zoomt viel zu weit hinein.
       Eigener Ausschnitt pro Reise möglich über "bounds" oder "view": { center: [lat, lng], zoom } */
    let ALL_POINTS = [], fitted = false;
    function fitStartView() {
        if (!map || fitted || !$('#map').offsetWidth) return;
        map.invalidateSize();
        if (DATA.view) map.setView(DATA.view.center, DATA.view.zoom);
        /* Flüge von/nach zu Hause (Heimat-Flughäfen aus den Etappen-Transporten): Ausschnitt reicht bis dorthin */
        else if (DATA.bounds) { const b = L.latLngBounds(DATA.bounds); homePts().forEach(q => b.extend(q)); map.fitBounds(b, { padding: [20, 20] }); }
        else if (ALL_POINTS.length) map.fitBounds([...ALL_POINTS, ...homePts()], { padding: [30, 30] });
        else map.setView([20, 0], 2);
        fitted = true;
    }
    const homePts = () => window.TBPlanner && TBPlanner.ready && TBPlanner.homePoints ? TBPlanner.homePoints(RAW.places || {}) : [];
    function focusPlaces(keys) {
        const P = DATA.places || {};
        const ms = (keys || []).map(k => markers[k] || (P[k] && markers[P[k].same])).filter(Boolean);
        if (!ms.length || !map) return;
        if (window.TBGlobe) TBGlobe.show('map');
        /* am Handy liegt die Start-Übersicht bzw. Route darüber: Bereich über die Handy-Navigation öffnen */
        if (!(window.TBTripMobile && TBTripMobile.go && TBTripMobile.go('mapview'))) switchTab('mapview');
        setTimeout(() => {
            map.invalidateSize();
            fitStartView();   /* war die Karte noch nie offen, hat sie keinen Ausschnitt und flyTo bricht ab */
            if (!fitted) map.setView(ms[0].getLatLng(), 9, { animate: false });
            fitted = true;
            if (ms.length === 1) { map.flyTo(ms[0].getLatLng(), 9, { duration: 1 }); ms[0].openPopup(); }
            else map.flyToBounds(L.latLngBounds(ms.map(m => m.getLatLng())), { padding: [40, 40], duration: 1 });
            $('#mapBox').scrollIntoView({ behavior: 'smooth' });
        }, 100);
    }

    /* ---------- Tagespläne ---------- */
    const REG = () => DATA.regions || {};
    const personOf = k => (DATA.persons || []).find(p => p.key === k);
    const homeOf = p => p.home || p.end;
    function regionBadge(k) {
        const r = REG()[k] || { label: k, color: '#64748b' };
        return `<span class="rg rc" style="--c:${col(r.color, '#64748b')}">${esc(r.label)}</span>`;
    }
    function whoBadge(row) {
        if (row.who && row.who.length) {
            const ps = row.who.map(personOf).filter(Boolean);
            return `<span class="who">${ps.map(p => `<i style="background:${col(p.color)}"></i>`).join('')}${esc(ps.map(p => p.name).join(', '))}</span>`;
        }
        if (row.group) return `<span class="who"><i style="background:${col(row.group.color, '#64748b')}"></i>${esc(row.group.label)}</span>`;
        return '';
    }
    const isToday = r => r.from && TODAY >= r.from && TODAY <= (r.to || r.from);
    /* Untertitel: gespeicherte Notiz, sonst Zeitraum (+ Farbhinweis) */
    const planNote = p => p.note || (window.TBPlanner && TBPlanner.ready && TBPlanner.ablaufNote ? TBPlanner.ablaufNote([...(p.rows || []).map(r => r.from), ...(p === (DATA.plans || [])[0] ? TBPlanner.legDays().map(v => v.iso) : [])]) : '');
    function renderPlanPanes() {
        const PL = window.TBPlanner;
        $('#planPanes').innerHTML = (DATA.plans || []).map(p => `
            <div id="${esc(p.id)}" class="pane">
                <div class="box">
                    <div class="mh plan-head">
                        <h2>${PL && PL.ablaufTitle ? PL.ablaufTitle(ABLAUF) : esc(ABLAUF)}</h2>
                        ${planNote(p) ? `<p class="note" style="margin-bottom:0">${esc(planNote(p))}</p>` : ''}
                    </div>
                    ${PL && PL.ready ? PL.planToolbar(p.id) : ''}
                    <div class="controls">
                        <input type="search" class="q-input" data-plan="${esc(p.id)}" placeholder="Nach Ort, Aktivität oder Transport suchen …">
                        <span class="plan-filters" data-plan="${esc(p.id)}" style="display:contents"></span>
                    </div>
                    <div class="tw tw-route">
                        <table>
                            <thead><tr><th>Tag / Datum</th><th>Region</th><th>Ort &amp; Aktivität</th><th>Details &amp; Programm</th><th>Transport</th><th>${esc(p.hotelHeader || 'Unterkunft')}</th><th class="ab-go-td" aria-label="Tagesübersicht"></th></tr></thead>
                            <tbody data-plan="${esc(p.id)}"></tbody>
                        </table>
                    </div>
                    <div class="cards" data-plan="${esc(p.id)}"></div>
                </div>
            </div>`).join('');
        (DATA.plans || []).forEach(p => {
            if (!planState[p.id] || !(RGN() ? RGN().regionList() : [...new Set((p.rows || []).flatMap(r => r.regions || []))]).includes(planState[p.id])) planState[p.id] = 'all';
            $(`.q-input[data-plan="${p.id}"]`).oninput = () => renderPlan(p);
            renderPlanFilters(p);
            renderPlan(p);
        });
    }
    /* Regionen aus den Etappen (places[k].region, shared/planner.js), sobald eine Etappe eine hat; sonst alte rows[].regions */
    const RGN = () => window.TBPlanner && TBPlanner.ready && TBPlanner.regionsOn && TBPlanner.regionsOn() ? TBPlanner : null;
    const rowRegions = r => RGN() ? RGN().dayRegions(r.focus, r.from) : (r.regions || []);
    const regLabel = k => RGN() ? k : (REG()[k] || { label: k }).label;
    function renderPlanFilters(p) {
        const regs = RGN() ? RGN().regionList() : [...new Set(p.rows.flatMap(r => r.regions || []))];
        const el = $(`.plan-filters[data-plan="${p.id}"]`);
        /* Konfigurator: Filter „Lücken“ (Unterkunft fehlt/offen, offene Buchung oder Transport, nichts geplant), Anzahl setzt renderPlan */
        const gap = cfgFor(p) ? `<button class="f f-gap${planGap[p.id] ? ' on' : ''}" data-gap aria-pressed="${!!planGap[p.id]}">${ic('alert')}Lücken <small data-gap-n></small></button>` : '';
        el.innerHTML = (regs.length < 2 ? '' : ['all', ...regs].map(k => `<button class="f ${planState[p.id] === k ? 'on' : ''}" data-r="${esc(k)}">${k === 'all' ? 'Alle' : esc(regLabel(k))}</button>`).join('')) + gap;
        el.querySelectorAll('[data-r]').forEach(b => b.onclick = () => { planState[p.id] = b.dataset.r; renderPlanFilters(p); renderPlan(p); });
        const g = el.querySelector('[data-gap]');
        if (g) g.onclick = () => { planGap[p.id] = !planGap[p.id]; renderPlanFilters(p); renderPlan(p); };
    }
    function renderPlan(p) {
        const q = ($(`.q-input[data-plan="${p.id}"]`).value || '').toLowerCase();
        const sel = planState[p.id];
        const rows = p.rows.filter(r => (sel === 'all' || rowRegions(r).includes(sel)) &&
            (!q || [r.day, r.date, r.title, r.details, r.transport, r.hotel, ...(r.extra || []), ...rowRegions(r).map(regLabel)].join(' ').toLowerCase().includes(q)));
        const dnCls = p.color ? ' alt' : '', dnStyle = p.color ? ` style="--c:${col(p.color)}"` : '';
        const PL = window.TBPlanner, edit = i => PL && PL.ready ? PL.rowEditBtn(p.id, i) : '';
        const tbody = $(`tbody[data-plan="${p.id}"]`), cards = $(`.cards[data-plan="${p.id}"]`);
        /* Tage aus den Etappen, die noch keinen Eintrag haben (nur im ersten Ablauf), dazu die Ideen aus „Mögliche Aktivitäten“ */
        const virt = [];
        if (PL && PL.ready && PL.legDays && p === (DATA.plans || [])[0] && (sel === 'all' || RGN())) {
            const seen = new Set();
            p.rows.forEach(r => { if (!r.from) return; for (let d = dayNum(r.from); d <= dayNum(r.to || r.from) && d - dayNum(r.from) < 400; d++) seen.add(new Date(d * 864e5).toISOString().slice(0, 10)); });
            const P = DATA.places || {};
            PL.legDays().forEach(v => { if (seen.has(v.iso)) return; const name = v.keys.map(k => (P[k] || {}).name || k).filter((x, i, a) => a.indexOf(x) === i).join(' → '); const rg = RGN() ? RGN().dayRegions(v.keys, v.iso) : []; if (sel !== 'all' && !rg.includes(sel)) return; if (!q || [name, ...rg].join(' ').toLowerCase().includes(q)) virt.push({ v, name, rg }); });
        }
        /* gespeicherte und Etappen-Tage nach Datum mischen */
        const items = [];
        let vi = 0;
        rows.forEach(r => { while (vi < virt.length && r.from && virt[vi].v.iso < r.from) items.push(virt[vi++]); items.push({ r }); });
        while (vi < virt.length) items.push(virt[vi++]);
        const canAdd = PL && PL.ready && PL.canEdit();
        /* Konfigurator (Reisen mit Etappen-Nächten, erster Ablauf): je Tag Auswahl aus Aktivitäten/Ideen + Buchungen statt Ideen-Zeile */
        const CFG = cfgFor(p);
        /* Markup aus TBPlanner.ablaufHtml; im Konfigurator je Tag dayInfo (Pillen, Knopf, Lücke) */
        const shown = new Set(), names = keys => (keys || []).map(k => (DATA.places[k] || {}).name);
        if (CFG) items.forEach(x => { const iso = x.v ? x.v.iso : x.r.from; x.c = /^\d{4}-\d\d-\d\d$/.test(iso || '') ? PL.dayInfo(p.id, iso, x.v ? null : x.r) : null; });
        const gapN = $(`.plan-filters[data-plan="${p.id}"] [data-gap-n]`);
        if (gapN) gapN.textContent = CFG ? items.filter(x => x.c && x.c.gap).length || '' : '';
        const list = CFG && planGap[p.id] ? items.filter(x => x.c && x.c.gap) : items;
        const html = list.map(x => PL.ablaufHtml(x.v ? {
            virt: true, attrs: `data-v="${esc(x.v.keys.join(','))}"`, today: x.v.iso === TODAY, dn: `Tag ${x.v.day}`, dnCls, dnStyle,
            date: fmtD(x.v.iso), title: x.name, regions: RGN() ? RGN().regionBadges(x.rg) : '', ideas: CFG || !canEdit() ? '' : PL.ablaufIdeas(names(x.v.keys), shown), add: canAdd ? p.id : '', ro: !canSee(), iso: x.v.iso, cfg: x.c || null
        } : {
            attrs: `data-i="${p.rows.indexOf(x.r)}"`, today: isToday(x.r), dn: x.r.day, dnCls, dnStyle, date: /^\d{4}-\d{2}-\d{2}$/.test(x.r.from || '') ? fmtD(x.r.from) : x.r.date, who: whoBadge(x.r),
            regions: RGN() ? RGN().regionBadges(rowRegions(x.r)) : (x.r.regions || []).map(regionBadge).join(' '), title: x.r.title, details: x.r.details, ideas: CFG ? '' : PL.ablaufIdeas(names(x.r.focus), shown), cfg: x.c || null,
            transport: [x.r.transport, ...(Array.isArray(x.r.extra) ? x.r.extra : [])], hotel: x.r.hotel, edit: edit(p.rows.indexOf(x.r))
        }));
        /* Region-Spalte nur, wenn es überhaupt Regionen gibt */
        /* Gäste: nur Tag, Datum, Region und Ort (keine Spalten für Programm, Transport, Unterkunft) */
        tbody.closest('table').classList.toggle('ab-ro', !canSee());
        tbody.closest('table').classList.toggle('has-go', CFG && canSee());
        tbody.closest('table').classList.toggle('no-reg', !(RGN() ? RGN().regionList().length : p.rows.some(r => (r.regions || []).length)));
        const none = CFG && planGap[p.id] && items.length ? 'Keine Lücken – alles geplant und gebucht.' : p.rows.length ? 'Keine Treffer.' : 'Noch keine Tage im Ablauf.';
        tbody.innerHTML = html.map(h => h.row).join('') || `<tr><td colspan="7">${none}</td></tr>`;
        cards.innerHTML = html.map(h => h.card).join('') || (CFG && planGap[p.id] && items.length ? `<p class="note">${none}</p>` : '');
        /* Antippen = Hinweis auf Bearbeiten (Stift blinkt bzw. am Handy der Wisch-Rand), kein Sprung zur Karte mehr */
        const pick = e => PL && PL.hintEdit && PL.hintEdit(e);
        tbody.onclick = pick; cards.onclick = pick;
    }

    /* ---------- Anwesenheitskalender ---------- */
    function renderCal() {
        /* aus den Etappen (inkl. Anreise/Abreise), sobald diese Nächte haben; sonst wie bisher aus persons.start/end/home */
        const PLc = window.TBPlanner && TBPlanner.ready && TBPlanner.renderPresence ? TBPlanner : null;
        if (PLc && PLc.legs(RAW.places || {}).on && PLc.renderPresence({ title: $('#calTitle'), note: $('#cal .note'), body: $('#calBody'), month: $('#calMonth') })) return;
        const ps = DATA.persons || [], m = DATA.meta || {};
        if (!DATA.calendar || !ps.length || !m.start) return;
        /* "home" = Ankunft zu Hause; Rückflüge nach Europa gehen über Nacht und belegen zwei Flugtage */
        const last = ps.reduce((x, p) => p.home && p.home > x ? p.home : x, m.end || m.start);
        const d0 = dayNum(m.start), n = dayNum(last) - d0 + 1;
        $('#calTitle').innerHTML = ic('users') + `Anwesenheit · ${n} Tage`;
        $('#calBody').style.setProperty('--pc', ps.length);
        let h = `<div class="cr hd"><div>Tag</div>${ps.map(p => `<div style="color:${p.color}">${esc(p.name)}</div>`).join('')}</div>`;
        for (let d = 0; d < n; d++) {
            const dt = new Date((d0 + d) * 864e5), iso = dt.toISOString().slice(0, 10);
            const we = [0, 6].includes(dt.getUTCDay());
            const lab = fmtD(iso);
            h += `<div class="cr${we ? ' we' : ''}${iso === TODAY ? ' today' : ''}"><div class="cd">Tag ${d + 1}<small>${lab}</small></div>`;
            ps.forEach(p => {
                const a = dayNum(p.start) - d0, b = dayNum(p.end) - d0, back = dayNum(homeOf(p)) - d0;
                let c = '';
                if (d >= a && d <= back) {
                    const fl = d === a || d >= b;
                    c = `<div class="bar${fl ? ' fl' : ''}" style="${fl ? `color:${p.color}` : `background:${p.color}`}" title="${esc(p.name)}: Tag ${d - a + 1}">${fl ? ic('plane') : ''}${d - a + 1}</div>`;
                }
                h += `<div class="cc">${c}</div>`;
            });
            h += '</div>';
        }
        $('#calBody').innerHTML = h;
        renderMonth(ps, m.start, last);
    }

    /* Höhe des Sticky-Headers als --hh, damit die Kopfzeile der Anwesenheitstabelle darunter klebt */
    const sh = $('.sticky-header');
    if (sh && window.ResizeObserver) new ResizeObserver(() => document.documentElement.style.setProperty('--hh', sh.offsetHeight + 'px')).observe(sh);

    /* Monatsansicht über der Tabelle: ein Punkt je anwesender Person (Ring = An-/Abreisetag); alle Reisemonate; nur wo #calMonth im HTML steht */
    function renderMonth(ps, start, last) {
        const box = $('#calMonth');
        if (!box) return;
        const months = [];
        for (let y = +start.slice(0, 4), mo = +start.slice(5, 7); y * 12 + mo <= +last.slice(0, 4) * 12 + +last.slice(5, 7); mo === 12 ? (y++, mo = 1) : mo++) months.push([y, mo]);
        const one = ([y, mo]) => {
            const first = Date.UTC(y, mo - 1, 1) / 864e5, len = new Date(Date.UTC(y, mo, 0)).getUTCDate();
            let g = '<div></div>'.repeat((new Date(first * 864e5).getUTCDay() + 6) % 7);
            for (let d = 0; d < len; d++) {
                const dn = first + d, iso = new Date(dn * 864e5).toISOString().slice(0, 10);
                const dots = ps.map(p => dn >= dayNum(p.start) && dn <= dayNum(homeOf(p))
                    ? `<i class="${dn === dayNum(p.start) || dn >= dayNum(p.end) ? 'fl' : ''}" style="color:${p.color}" title="${esc(p.name)}"></i>` : '').join('');
                g += `<div class="md${dots ? ' on' : ''}${iso === TODAY ? ' now' : ''}">${d + 1}<span>${dots}</span></div>`;
            }
            return `<div><div class="mn"><b>${'Januar Februar März April Mai Juni Juli August September Oktober November Dezember'.split(' ')[mo - 1]} ${y}</b></div>`
                + `<div class="mg">${'Mo Di Mi Do Fr Sa So'.split(' ').map(w => `<div class="wd">${w}</div>`).join('')}${g}</div></div>`;
        };
        /* alle Monate auf einmal: Handy untereinander, Rechner nebeneinander (siehe .mw in trip.css) */
        box.innerHTML = `<div class="mw" style="--n:${months.length}">${months.map(one).join('')}</div>`
            + `<div class="ml">${ps.map(p => `<span><i style="color:${p.color}"></i>${esc(p.name)}</span>`).join('')}</div>`;
    }

    /* ---------- Infos & mehr ---------- */
    function renderMisc() {
        /* Reisezeiträume: aus den Etappen wie der Anwesenheitskalender (TBPlanner.personRanges), sobald diese Nächte haben;
           sonst (alte Reisen) aus persons.start/home */
        const PLr = window.TBPlanner && TBPlanner.ready && TBPlanner.personRanges && TBPlanner.legs(RAW.places || {}).on ? TBPlanner.personRanges() : null;
        const ps = (DATA.persons || []).map(p => { const r = PLr ? PLr.get(p.key) : p.start && homeOf(p) ? { start: p.start, end: homeOf(p) } : null; return r && r.start && r.end ? { p, r } : null; }).filter(Boolean);
        $('#statsBox').hidden = !ps.length;
        if (ps.length) {
            $('#stats').innerHTML = ps.map(({ p, r }) => `<div class="stat"><span style="color:${p.color}">●</span> ${esc(p.name)}<b>${(x => `${x} ${x === 1 ? 'Tag' : 'Tage'}`)(dayNum(r.end) - dayNum(r.start) + 1)}</b>${fmtD(r.start)} – ${fmtD(r.end)}</div>`).join('');
        }
        /* Arbeitstage (shared/planner.js: Feiertage je Region, Urlaubstage, Admins richten ein); ohne Planer die alte feste Liste */
        const w = DATA.workdays;
        if (window.TBPlanner && TBPlanner.ready && TBPlanner.renderWorkdays) TBPlanner.renderWorkdays({ box: $('#workBox'), note: $('#workNote'), stats: $('#workStats'), holidays: $('#workHolidays') });
        else if (w && Array.isArray(w.regions) && TODAY < w.until) {
            $('#workBox').hidden = false;
            const [y, mo, d] = w.until.split('-').map(Number), end = new Date(y, mo - 1, d);
            $('#workStats').innerHTML = w.regions.map(r => {
                let n = 0;
                for (let cur = new Date(); cur.setHours(0, 0, 0, 0), cur < end; cur.setDate(cur.getDate() + 1)) {
                    const wd = cur.getDay();
                    if (wd && wd !== 6 && !r.holidays.includes(localISO(cur))) n++;
                }
                return `<div class="stat"><span style="color:${esc(col(r.color))}">●</span> ${esc(r.label)}<b>${n} ${n === 1 ? 'Tag' : 'Tage'}</b>bis Abflug ${fmtD(w.until)}</div>`;
            }).join('');
            $('#workHolidays').textContent = w.note || '';
        }
        if (window.TBPlanner && TBPlanner.ready && TBPlanner.renderInfos) TBPlanner.renderInfos($('#infoList'));
        else if ((DATA.infos || []).length) {
            $('#infoBox').hidden = false;
            $('#infoList').innerHTML = DATA.infos.map(i => `<li><strong>${esc(i.title)}:</strong> ${note(i.text)}</li>`).join('');
        }
        /* Links & Quick Tools: Admins legen sie je Reise fest („+“, Stift), sonst nur Anzeige */
        if (window.TBPlanner && TBPlanner.ready && TBPlanner.renderLinks) TBPlanner.renderLinks($('#linkRow'));
        else if ((DATA.links || []).length) {
            $('#linkBox').hidden = false;
            $('#linkRow').innerHTML = DATA.links.filter(l => l && TB.safeUrl(l.url)).map(l => `<a class="btn ql" href="${esc(TB.safeUrl(l.url))}" target="_blank" rel="noopener">${ic('toolbox')}Link zu den Quick Tools${l.label ? ` · ${esc(l.label)}` : ''} ↗</a>`).join('');
        }
        if (window.TBPlanner && TBPlanner.ready && SECTIONS.some(x => x.id === 'flights')) {
            const h = $('#flights h2');
            if (h) h.innerHTML = ic('plane') + esc(SECTIONS.find(x => x.id === 'flights').label);
            TBPlanner.renderTransports($('#flightList'));
        } else if ((DATA.flights || []).length) {
            const fc = window.tbFlights;
            $('#flightList').innerHTML = DATA.flights.map(f => fc && fc.isCard(f) ? fc.card(f) : `
                <li>
                    <div class="fl-date">${esc(f.date)}</div>
                    <div class="fl-route">${esc(f.route)}</div>
                    ${f.duration ? `<div class="fl-dur">${ic('clock')}${esc(f.duration)}</div>` : ''}
                    ${f.details ? `<div class="fl-details">${note(f.details)}</div>` : ''}
                    ${f.price ? `<div class="fl-price">${esc(f.price)}</div>` : ''}
                </li>`).join('');
        }
        if (PLR() && (DATA.climate || ROLE === 'admin')) PLR().renderClimate({ title: $('#climateTitle'), note: $('#climateNote'), body: $('#climateBody'), cards: $('#climateCards') });
        else if (DATA.climate) {
            /* Gäste (ohne planner-content.js): Objekt { title, note, rows } oder alte Form als Array */
            const c = DATA.climate, rows = (Array.isArray(c) ? c : c.rows || []).filter(Array.isArray);
            if (c.title) $('#climateTitle').textContent = c.title;
            if (c.note) $('#climateNote').textContent = c.note;
            $('#climateBody').innerHTML = rows.map(r => `<tr><td><strong>${esc(r[0])}</strong></td>${r.slice(1).map(v => `<td>${esc(v)}</td>`).join('')}</tr>`).join('');
            $('#climateCards').innerHTML = rows.map(r => `
                <div class="climate-card">
                    <div class="climate-card-title">${esc(r[0])} <span style="font-weight:normal;color:var(--mute);font-size:.75rem">· ${esc(r[1])}</span></div>
                    <div class="climate-card-grid">
                        <div class="climate-card-item"><b>Temperatur</b>${esc(r[2])}</div>
                        <div class="climate-card-item"><b>Sonnenstunden</b>${esc(r[3])}</div>
                        <div class="climate-card-item"><b>Niederschlag</b>${esc(r[4])}</div>
                        <div class="climate-card-item"><b>Wassertemperatur</b>${esc(r[5])}</div>
                    </div>
                    <div class="climate-card-desc">${esc(r[6])}</div>
                </div>`).join('');
        }
    }

    /* Live-Planung bereit (Bearbeiten von Klima, Kategorien …) */
    const PLR = () => canSee() && window.TBPlanner && TBPlanner.ready && TBPlanner.renderClimate ? TBPlanner : null;

    /* ---------- Gemeinsame To-Dos (Supabase) ---------- */
    let todoList = [], LISTS_ONLINE = false;
    const LIST_CACHE = `lists_${TRIP_SLUG}_todos`;
    const q = async p => { const { data, error } = await p; if (error) throw error; return data; };
    const todoTags = () => (DATA.todos && Array.isArray(DATA.todos.tags) && DATA.todos.tags.length ? DATA.todos.tags : [{ label: 'Allgemein' }]);
    const tagColor = t => (todoTags().find(x => x.label === t) || {}).color;
    /* Auswahl der Kategorien neu füllen (auch nach dem Bearbeiten der Kategorien), Admins bekommen den Knopf in der Überschrift */
    function fillTodoTags() {
        const el = $('#newTodoTag');
        if (!el || !DATA.todos) return;
        const prev = el.value;
        el.innerHTML = todoTags().map(t => `<option>${esc(t.label)}</option>`).join('');
        if (todoTags().some(t => t.label === prev)) el.value = prev;
        if (PLR() && PLR().mountTodoTags) PLR().mountTodoTags($('#todoBox'), [{ label: 'Allgemein' }]);
    }
    /* Ausgang für Einträge ohne Netz (outbox.js) */
    const OB = () => window.TBOutbox && TBOutbox.can() ? TBOutbox : null, TT = 'travelbase_todos';
    const todoUpdate = (id, patch) => OB() ? OB().update(TT, id, patch) : q(TB.sb.from(TT).update(patch).eq('id', id));
    function editable() {
        if ((LISTS_ONLINE && navigator.onLine) || OB()) return true;
        alert('📴 Offline – Änderungen an den To-Dos sind gerade nicht möglich. Bitte später erneut versuchen.');
        return false;
    }
    async function dbWrite(fn) {
        try { await fn(); TB.cacheSet(LIST_CACHE, todoList); } catch (e) { alert('⚠️ Speichern fehlgeschlagen: ' + TB.errorText(e)); await loadTodos(); }
    }
    function localTodoSeed() {
        const t = DATA.todos;
        let list = null;
        try { if (t.legacyKey) list = JSON.parse(localStorage.getItem(t.legacyKey) || 'null'); } catch (e) {}
        return (list || t.defaults || []).map(({ text, tag, done }) => ({ text, tag, done: !!done }));
    }
    async function loadTodos() {
        const fetchAll = () => q(TB.sb.from('travelbase_todos').select(TODO_COLS).eq('trip_id', TRIP_ID).order('sort_order').order('created_at'));
        try {
            let rows = await fetchAll();
            if (!rows.length && canEdit() && await q(TB.sb.rpc('travelbase_seed_todos', { p_trip: TRIP_ID, p_items: localTodoSeed() }))) rows = await fetchAll();
            todoList = OB() ? OB().apply(TT, TRIP_ID, rows) : rows;
            TB.cacheSet(LIST_CACHE, todoList);
            LISTS_ONLINE = true;
        } catch (e) {
            todoList = TB.cacheGet(LIST_CACHE) || [];
            if (OB()) todoList = OB().apply(TT, TRIP_ID, todoList);
            LISTS_ONLINE = false;
            if (!TB.isNetErr(e)) console.error('To-Dos laden', e);
        }
        document.querySelectorAll('.lists-offline').forEach(el => el.hidden = LISTS_ONLINE);
        renderTodos();
    }
    /* Priorität (1 hoch · 2 mittel · 3 niedrig, leer = keine) und Frist „zu erledigen bis“ (due_date), beides freiwillig */
    const TODO_COLS = 'id, text, tag, done, sort_order, priority, due_date, created_by, created_at, updated_by, updated_at', TODO_WARN = 7;
    const PRIO = { 1: 'Hoch', 2: 'Mittel', 3: 'Niedrig' };
    const todoDays = t => t.due_date ? dayNum(t.due_date) - dayNum(TODAY) : null;
    /* over = überfällig · soon = in den nächsten 7 Tagen (wie Storno-Fristen) · '' = später, erledigt oder ohne Frist */
    const dueState = t => { const d = todoDays(t); return d === null || t.done ? '' : d < 0 ? 'over' : d <= TODO_WARN ? 'soon' : ''; };
    const dueText = t => { const d = todoDays(t); return d < 0 ? `überfällig seit ${fmtD(t.due_date)}` : d === 0 ? 'heute fällig' : `bis ${fmtD(t.due_date)}${d <= TODO_WARN ? ` · noch ${d} ${d === 1 ? 'Tag' : 'Tage'}` : ''}`; };
    /* Hinweise: offene To-Dos mit naher oder abgelaufener Frist, dringendste zuerst; nach der Reise zählen Fristen von davor nicht mehr */
    const todosDue = () => { const m = DATA.meta || {}, end = m.end || m.start || ''; return todoList.filter(t => dueState(t) && !(end && TODAY > end && t.due_date <= end)).sort((a, b) => a.due_date.localeCompare(b.due_date) || (a.priority || 9) - (b.priority || 9)); };

    /* Filter und Sortierung je Reise und Gerät */
    const TODO_VIEW = `tb_todo_view_${TRIP_SLUG}`, TV0 = { st: '', prio: [], due: [], tag: [], sort: '' };
    const TODO_ST = { '': 'Alle', open: 'Offen', done: 'Erledigt' };
    const TODO_SORT = { '': 'Wie angelegt', prio: 'Priorität', due: 'Frist', tag: 'Kategorie', az: 'A–Z' };
    const TODO_F = {
        prio: ['Priorität', () => [['1', 'Hoch'], ['2', 'Mittel'], ['3', 'Niedrig'], ['0', 'Ohne']], (t, v) => String(t.priority || 0) === v],
        due: ['Frist', () => [['over', 'Überfällig'], ['soon', 'Nächste 7 Tage'], ['has', 'Mit Frist'], ['none', 'Ohne Frist']], (t, v) => v === 'has' ? !!t.due_date : v === 'none' ? !t.due_date : dueState(t) === v],
        tag: ['Kategorie', () => [...new Set(todoTags().map(x => x.label).concat(todoList.map(t => t.tag)))].filter(Boolean).map(l => [l, l]), (t, v) => t.tag === v]
    };
    let TV = (() => {
        let v = null; try { v = JSON.parse(localStorage.getItem(TODO_VIEW)); } catch (e) {}
        v = Object.assign({}, TV0, v && typeof v === 'object' ? v : {});
        ['prio', 'due', 'tag'].forEach(k => { if (!Array.isArray(v[k])) v[k] = []; });
        if (!(v.st in TODO_ST)) v.st = ''; if (!(v.sort in TODO_SORT)) v.sort = '';
        return v;
    })(), todoPanel = false;
    const setTV = patch => { TV = Object.assign({}, TV, patch); try { localStorage.setItem(TODO_VIEW, JSON.stringify(TV)); } catch (e) {} renderTodos(); };
    const todoStOk = (t, st) => !st || (st === 'done') === !!t.done;
    const todoOk = t => todoStOk(t, TV.st) && Object.entries(TODO_F).every(([k, f]) => !TV[k].length || TV[k].some(v => f[2](t, v)));
    /* sortiert stehen Erledigte unten; bei Gleichstand Frist, Priorität, dann wie angelegt */
    function todoSorted(list) {
        if (!TV.sort) return list;
        const tags = todoTags().map(x => x.label), ti = t => { const i = tags.indexOf(t.tag); return i < 0 ? 999 : i; };
        const by = { prio: (a, b) => (a.priority || 9) - (b.priority || 9), due: (a, b) => (a.due_date || '9999').localeCompare(b.due_date || '9999'), tag: (a, b) => ti(a) - ti(b) || String(a.tag).localeCompare(String(b.tag), 'de'), az: (a, b) => a.text.replace(/[*_]/g, '').localeCompare(b.text.replace(/[*_]/g, ''), 'de', { numeric: true }) };
        return list.slice().sort((x, y) => { const a = x.item, b = y.item; return !!a.done - !!b.done || by[TV.sort](a, b) || by.due(a, b) || by.prio(a, b) || x.idx - y.idx; });
    }
    /* Leiste unter der Suche: Status · Filter (aufklappbar) · Sortieren; Aussehen wie die Packliste (.pk-…) */
    function renderTodoFilter(shown) {
        let box = $('#todoFilter');
        if (!box) {
            $('#todoList').insertAdjacentHTML('beforebegin', '<div id="todoFilter" class="pk-filter"></div>');
            box = $('#todoFilter');
            box.onclick = e => {
                const b = e.target.closest('[data-tf]');
                if (!b) return;
                const { tf, v } = b.dataset;
                if (tf === 'panel') { todoPanel = !todoPanel; renderTodos(); }
                else if (tf === 'reset') { $('#todoSearch').value = ''; setTV({ st: '', prio: [], due: [], tag: [] }); }
                else if (tf === 'st') setTV({ st: v });
                else setTV({ [tf]: TV[tf].includes(v) ? TV[tf].filter(x => x !== v) : TV[tf].concat(v) });
            };
            box.onchange = e => { if (e.target.id === 'todoSort') setTV({ sort: e.target.value }); };
        }
        box.hidden = !todoList.length;
        const a = document.activeElement, had = a && box.contains(a) ? (a.id ? '#' + a.id : `[data-tf="${a.dataset.tf}"]${a.dataset.v != null ? `[data-v="${CSS.escape(a.dataset.v)}"]` : ''}`) : '';
        const n = f => todoList.filter(f).length, chip = (k, v, l, on, c) => `<button type="button" class="pk-chip${on ? ' on' : ''}" aria-pressed="${on}" data-tf="${k}" data-v="${esc(v)}">${esc(l)}<small>${c}</small></button>`;
        const act = Object.keys(TODO_F).flatMap(k => TV[k].map(v => [k, v, ((TODO_F[k][1]().find(x => x[0] === v)) || [v, v])[1]]));
        const name = (k, l) => k === 'prio' ? `Priorität: ${l}` : l;
        const panel = () => `<div class="pk-fpanel" id="todoPanel">${Object.entries(TODO_F).map(([k, [lab, opts, ok]]) => {
            const c = opts().map(([v, l]) => [v, l, n(t => todoStOk(t, TV.st) && ok(t, v))]).filter(x => x[2] || TV[k].includes(x[0]));
            return c.length ? `<div class="pk-frow"><span class="pk-flab">${lab}</span><div class="pk-chips">${c.map(([v, l, m]) => chip(k, v, l, TV[k].includes(v), m)).join('')}</div></div>` : '';
        }).join('')}</div>`;
        put(box, `<div class="pk-chips">${Object.entries(TODO_ST).map(([v, l]) => chip('st', v, l, TV.st === v, n(t => todoStOk(t, v)))).join('')}
                <button type="button" class="pk-chip pk-fbtn${todoPanel ? ' open' : ''}" data-tf="panel" aria-expanded="${todoPanel}" aria-controls="todoPanel">${ic('filter')}Filter${act.length ? `<b>${act.length}</b>` : ''}${ic(todoPanel ? 'chevronUp' : 'chevronDown')}</button>
                <label class="pk-chip todo-sort${TV.sort ? ' set' : ''}">${ic('arrowDown')}<span>${TV.sort ? TODO_SORT[TV.sort] : 'Sortieren'}</span><select id="todoSort" aria-label="To-Dos sortieren">${Object.entries(TODO_SORT).map(([v, l]) => `<option value="${v}"${TV.sort === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label></div>
            ${todoPanel ? panel() : act.length ? `<div class="pk-chips pk-active">${act.map(([k, v, l]) => `<button type="button" class="pk-chip on pk-x" data-tf="${k}" data-v="${esc(v)}" aria-label="Filter ${esc(name(k, l))} entfernen">${esc(name(k, l))}${ic('x')}</button>`).join('')}</div>` : ''}
            ${shown < todoList.length ? `<p class="pk-fnote"><span>${shown} von ${todoList.length} To-Dos</span><button type="button" class="pk-reset" data-tf="reset">Filter zurücksetzen</button></p>` : ''}`);
        if (had) { const f = box.querySelector(had) || box.querySelector('.pk-fbtn'); if (f) f.focus({ preventScroll: true }); }
    }
    /* Fristen-Hinweise stehen direkt unter der Kopfzeile, auch über Handy-Start und Route (die trip-mobile.js dort einfügt) */
    const topBanner = () => $('.sticky-header') || $('#tbLimited');
    /* Hinweis oben in der Reise wie bei den Storno-Fristen; Antippen eines To-Dos springt dorthin */
    function renderTodoBanner() {
        let el = $('#tbTodoWarn');
        if (!el) { ($('#tbCancelWarn') || topBanner()).insertAdjacentHTML('afterend', '<div id="tbTodoWarn" class="tb-banner pl-warn" hidden></div>'); el = $('#tbTodoWarn'); el.onclick = e => { const b = e.target.closest('[data-todo]'); if (b) openTodo(b.dataset.todo); else if (document.body.classList.contains('m-home')) openTodo(''); }; }
        const w = canSee() ? todosDue() : [], plain = s => { const d = document.createElement('div'); d.innerHTML = TB.fmtInline ? TB.fmtInline(s) : esc(s); return d.textContent; };
        el.hidden = !w.length;
        el.innerHTML = w.length ? `${ic('alert')}<span><b>To-Do-Frist${w.length > 1 ? 'en' : ''}:</b> ${w.slice(0, 2).map(t => `<button type="button" class="link-inline" data-todo="${esc(t.id)}">${esc(plain(t.text))}</button> – ${esc(dueText(t))}`).join(' · ')}${w.length > 2 ? ` · <button type="button" class="link-inline" data-todo="">+ ${w.length - 2} weitere</button>` : ''}</span>` : '';
    }
    /* zu einem To-Do springen (Suche, Hinweis); ohne id nur in den Bereich, nach Frist sortiert */
    function openTodo(id) {
        const go = t => { if (!(window.TBTripMobile && TBTripMobile.go && TBTripMobile.go(t))) switchTab(t); };
        $('#todoSearch').value = '';
        if (!id) { setTV({ st: 'open', prio: [], due: [], tag: [], sort: 'due' }); go('todos'); return; }
        const item = todoList.find(t => String(t.id) === String(id));
        if (item && !todoOk(item)) setTV({ st: '', prio: [], due: [], tag: [] }); else renderTodos();
        go('todos');
        const li = document.querySelector(`#todoList [data-id="${CSS.escape(String(id))}"]`);
        if (li) { li.scrollIntoView({ block: 'center' }); li.classList.add('pl-saved'); setTimeout(() => li.classList.remove('pl-saved'), 1600); }
    }
    const todoMeta = t => { const s = dueState(t); return (t.priority ? `<span class="todo-p" data-p="${+t.priority}">${ic('flag')}${PRIO[t.priority]}</span>` : '') + (t.due_date ? `<span class="todo-d${s ? ' ' + s : ''}">${ic(s ? 'alert' : 'calendar')}${esc(t.done ? `bis ${fmtD(t.due_date)}` : dueText(t))}</span>` : '') + (TB.byline ? TB.byline(t) : ''); };
    /* Neu zeichnen, ohne dass die Seite springt (TB.patch/TB.hold) */
    const put = (el, html) => { if (TB.patch) TB.patch(el, html); else el.innerHTML = html; };
    function renderTodos() { if (window.TB && TB.hold) TB.hold(drawTodos); else drawTodos(); }
    function drawTodos() {
        const ul = $('#todoList');
        const done = todoList.filter(t => t.done).length;
        const term = $('#todoSearch').value.trim().toLowerCase();
        const rows = todoSorted(todoList.map((item, idx) => ({ item, idx })).filter(({ item }) => todoOk(item) && (!term || `${item.text} ${item.tag}`.toLowerCase().includes(term))));
        put(ul, rows.map(({ item }) => {
            const c = tagColor(item.tag), meta = todoMeta(item);
            return `<li data-id="${esc(item.id)}" class="todo-item sw-row${item.done ? ' done' : ''}"><label><input type="checkbox" ${item.done ? 'checked' : ''}><span class="todo-main"><span class="todo-txt">${TB.fmtInline ? TB.fmtInline(item.text) : esc(item.text)}</span>${meta ? `<span class="todo-meta">${meta}</span>` : ''}</span></label>
                <span class="todo-tag${c ? ' rc' : ''}" ${c ? `style="--c:${c}"` : ''}>${esc(item.tag)}</span>
                <span class="sw-acts"><button type="button" class="sw-edit" aria-label="Bearbeiten" title="Bearbeiten">${ic('pencil')}</button><button type="button" class="sw-del" aria-label="Löschen" title="Löschen">${ic('trash')}</button></span></li>`;
        }).join(''));
        [...ul.children].forEach((li, i) => {
            const { idx } = rows[i];
            li.querySelector('input').onchange = () => toggleTodo(idx);
            li.querySelector('.sw-edit').onclick = () => editTodo(idx);
            li.querySelector('.sw-del').onclick = () => deleteTodo(idx);
        });
        $('#todoEmpty').textContent = 'Keine passenden To-Dos gefunden.';
        $('#todoEmpty').hidden = !(todoList.length && !rows.length);
        safe(() => renderTodoFilter(rows.length));
        safe(renderTodoBanner);
        const pct = todoList.length ? Math.round(done / todoList.length * 100) : 0, due = canSee() ? todosDue().length : 0;
        $('#todoProgress').textContent = `${done}/${todoList.length} erledigt (${pct}%)`;
        /* Fortschritt auch auf der Kachel der Handy-Übersicht, nahe Fristen gehen vor (wie Storno-Fristen) */
        if (window.TBTripMobile && TBTripMobile.setTile && todoList.length) TBTripMobile.setTile('todos', { text: due ? `${due}× Frist!` : `${done} / ${todoList.length}`, pct });
    }
    function toggleTodo(idx) {
        const item = todoList[idx];
        if (!editable()) { renderTodos(); return; }
        item.done = !item.done;
        if (TB.touched) TB.touched(item);
        renderTodos();
        dbWrite(() => todoUpdate(item.id, { done: item.done }));
    }
    function addTodo() {
        const text = $('#newTodoText').value.trim();
        if (!text) return alert('Bitte Text eingeben!');
        if (!editable()) return;
        const tag = $('#newTodoTag').value, pEl = $('#newTodoPrio'), dEl = $('#newTodoDue');
        const priority = pEl && +pEl.value || null, due_date = dEl && dEl.value || null;
        const sort_order = todoList.reduce((m, x) => Math.max(m, x.sort_order || 0), -1) + 1;
        $('#newTodoText').value = '';
        if (pEl) pEl.value = '';
        if (dEl) dEl.value = '';
        dbWrite(async () => {
            const neu = { trip_id: TRIP_ID, text, tag, done: false, sort_order, priority, due_date };
            const row = OB() ? (await OB().insert(TT, [neu], TODO_COLS))[0] : await q(TB.sb.from(TT).insert(neu).select(TODO_COLS).single());
            todoList.push(row);
            TB.cacheSet(LIST_CACHE, todoList);
            renderTodos();
            if (!todoOk(row) && TB.hint) TB.hint('Gespeichert – durch den Filter gerade ausgeblendet', 'filter');
        });
    }
    /* To-Do bearbeiten (Text, Kategorie, Priorität, Frist); auf dem Handy per Wischen nach links */
    function editTodo(idx) {
        const item = todoList[idx];
        if (!item || !editable()) return;
        const save = (text, tag, priority = item.priority || null, due_date = item.due_date || null) => {
            text = String(text || '').trim();
            if (!text) return;
            Object.assign(item, { text, tag, priority, due_date });
            if (TB.touched) TB.touched(item);
            renderTodos();
            dbWrite(() => todoUpdate(item.id, { text, tag, priority, due_date }));
        };
        const PL = window.TBPlanner && TBPlanner.ready && TBPlanner.sheet ? TBPlanner : null;
        if (!PL) { const t = prompt('To-Do:', item.text); if (t !== null) save(t, item.tag); return; }
        const tags = todoTags().map(t => [t.label, t.label]);
        if (item.tag && !tags.some(t => t[0] === item.tag)) tags.push([item.tag, item.tag]);
        const u = PL.ui;
        PL.sheet({
            title: 'To-Do bearbeiten',
            body: u.field('Aufgabe', u.area('text', item.text, 'rows="2" maxlength="500" required data-fmt')) + u.field('Kategorie', u.sel('tag', item.tag, tags))
                + u.field('Priorität', u.sel('priority', item.priority || '', [['', 'Keine'], ...Object.entries(PRIO)]), 'half') + u.field('Zu erledigen bis', `<input type="date" name="due_date" value="${esc(item.due_date || '')}">`, 'half') + (TB.bylineFull ? TB.bylineFull(item) : ''),
            done: f => { const t = u.val(f, 'text'); if (!t) { alert('Bitte einen Text eingeben.'); return false; } save(t, u.val(f, 'tag'), +u.val(f, 'priority') || null, u.val(f, 'due_date') || null); }
        });
    }
    function deleteTodo(idx) {
        const item = todoList[idx];
        if (!editable()) return;
        if (!confirm(`„${item.text}“ löschen?`)) return;
        todoList.splice(idx, 1);
        renderTodos();
        dbWrite(() => OB() ? OB().remove(TT, item.id) : q(TB.sb.from(TT).delete().eq('id', item.id)));
    }
    function initTodos() {
        if (!DATA.todos) return;
        $('#todoBox').hidden = false;
        fillTodoTags();
        $('#addTodoBtn').onclick = addTodo;
        $('#newTodoText').onkeydown = e => { if (e.key === 'Enter') addTodo(); };
        $('#todoSearch').oninput = renderTodos;
        if (window.TBOutbox) TBOutbox.onSent(loadTodos);
        document.addEventListener('tb:authors', renderTodos);
        loadTodos();
    }

    /* ---------- Handy-Übersicht der Reise (shared/trip-mobile.js): Heute, Route, Zusatzinfos der Kacheln ---------- */
    function mobileData() {
        if (!window.TBTripMobile) return;
        const m = DATA.meta || {}, plans = DATA.plans || [], P = DATA.places || {};
        const rows = plans.flatMap(p => p.rows || []);
        const now = dayNum(TODAY), s = m.start ? dayNum(m.start) : null, e = m.end ? dayNum(m.end) : s;
        const past = s != null && now > e;
        /* Heute (unterwegs) bzw. der erste Tag (vor der Reise) */
        let today = null;
        const tr = rows.find(isToday);
        if (tr) today = { ...tr, label: 'Heute' };
        else if (s != null && now < s && rows[0]) today = { ...rows[0], label: 'Los geht’s' };
        /* Route: Tagesplan-Zeilen nach Ort zusammenfassen; ohne Tagesplan (Gäste) die Orte nach Nummer */
        let route = [];
        const fmt = iso => iso ? fmtD(iso) : '';
        const placeStops = Object.entries(P).filter(([, p]) => p && p.num != null).sort((a, b) => a[1].num - b[1].num).map(([k, p]) => ({ k, num: p.label ?? p.num, name: p.name, color: placeColor(k), when: p.date || '' }));
        if (rows.length) {
            rows.forEach(r => (r.focus || []).forEach((k, i, all) => {
                const last = route[route.length - 1], p = P[k] || {};
                const from = r.from, to = all.length > 1 ? null : (r.to || r.from);
                if (last && last.k === k) { if (to) last.to = to; last.rows.push(r); return; }
                route.push({ k, num: p.label ?? p.num, name: p.name || k, color: placeColor(k), from: i === 0 ? from : null, to, rows: [r] });
            }));
            route.forEach(x => {
                const n = x.from && x.to ? dayNum(x.to) - dayNum(x.from) + 1 : 0;
                x.when = x.from ? fmt(x.from) + (x.to && x.to !== x.from ? ' – ' + fmt(x.to) : '') + (n ? ` · ${n} ${n > 1 ? 'Tage' : 'Tag'}` : '') : (x.rows[0].date || '');
                x.now = x.rows.some(isToday);
            });
        }
        /* Etappen mit Nächten: Route = Etappen (gleiche Nummern, Farben und Zeiträume wie im Bereich Etappen) */
        const PLr = window.TBPlanner && TBPlanner.ready && TBPlanner.legs ? TBPlanner : null, LG = PLr ? PLr.legs(RAW.places || {}, m.start || null) : null;
        if (LG && LG.on && LG.list.length) route = LG.list.map(g => ({
            k: g.k, num: (P[g.k] || {}).label ?? g.p.num, name: g.p.name || g.k, color: placeColor(g.k),
            when: [g.from ? (g.n ? `${fmt(g.from)} – ${fmt(g.to)}` : fmt(g.from)) : '', g.n ? `${g.n} ${g.n === 1 ? 'Nacht' : 'Nächte'}` : 'Zwischenstopp'].filter(Boolean).join(' · '),
            now: !!(g.from && TODAY >= g.from && TODAY < (g.n ? g.to : g.from + 'z')), past: PLr.legPast ? PLr.legPast(g) : false, nights: g.n
        }));
        /* „Jetzt“: Zwischenstopps des Tages treten hinter den Ort zurück, an dem übernachtet wird */
        if (LG && LG.on && route.some(x => x.now && x.nights)) route.forEach(x => { if (!x.nights) x.now = false; });
        /* ohne Tagesplan (Gäste) oder ohne Ortszuordnung in den Zeilen: die Orte nach Nummer */
        if (!route.length) route = placeStops;
        /* Etappen-Häkchen: places[k].noRoute blendet in der Route aus, noIdeas im Ideenspeicher (altes noActs der früheren
           „Möglichen Aktivitäten“ zählt mit; erneute Besuche: der erste Besuch zählt) */
        const flagOf = (x, f) => { const p0 = x.k && P[x.k]; if (!p0) return false; const p = f === 'noIdeas' && p0.same && P[p0.same] ? P[p0.same] : p0; return f === 'noIdeas' ? !!(p.noIdeas || p.noActs) : !!p[f]; };
        const ideaRoute = route.concat(placeStops).map(x => flagOf(x, 'noIdeas') ? { ...x, hide: true } : x);
        route = route.filter(x => !flagOf(x, 'noRoute'));
        /* kurze Zusatzinfos unter den Kacheln */
        const tiles = {};
        if (DATA.places) tiles.mapview = { text: (n => `${n} ${n === 1 ? 'Ort' : 'Orte'}`)(Object.values(P).filter(p => !(p && p.same && P[p.same])).length) };
        /* Zeilen können mehrere Tage umfassen („Tag 33–38“) */
        /* erster Ablauf: dazu die Etappen-Tage ohne Eintrag (wie in der Liste) */
        const PLd = window.TBPlanner && TBPlanner.ready && TBPlanner.legDays ? TBPlanner : null;
        plans.forEach((p, i) => {
            let n = p.rows.reduce((n, r) => n + (r.from && r.to ? dayNum(r.to) - dayNum(r.from) + 1 : 1), 0);
            if (i === 0 && PLd) {
                const seen = new Set();
                p.rows.forEach(r => { if (!r.from) return; for (let d = dayNum(r.from); d <= dayNum(r.to || r.from) && d - dayNum(r.from) < 400; d++) seen.add(new Date(d * 864e5).toISOString().slice(0, 10)); });
                n += PLd.legDays().filter(v => !seen.has(v.iso)).length;
            }
            tiles[p.id] = { text: `${n} ${n === 1 ? 'Tag' : 'Tage'}` };
        });
        if ((DATA.persons || []).length) tiles.cal = { text: `${DATA.persons.length} ${DATA.persons.length === 1 ? 'Person' : 'Personen'}` };
        if ((DATA.flights || []).length) tiles.flights = { text: `${DATA.flights.length} ${DATA.flights.some(f => f.mode && f.mode !== 'flight') ? (DATA.flights.length === 1 ? 'Eintrag' : 'Einträge') : DATA.flights.length === 1 ? 'Flug' : 'Flüge'}` };
        if (window.TBPlanner && TBPlanner.ready && TBPlanner.otherStats && SECTIONS.some(x => x.id === 'others')) {
            const o = TBPlanner.otherStats();
            tiles.others = { text: o.total ? `${o.booked}/${o.total} gebucht` : 'Noch leer' };
        }
        if (window.TBPlanner && TBPlanner.ready && SECTIONS.some(x => x.id === 'acc')) {
            const st = TBPlanner.stationStats(), w = TBPlanner.warnings().length;
            tiles.acc = { text: w ? `${w}× Storno-Frist!` : st.total ? `${st.booked}/${st.total} gebucht` : 'Noch leer' };
        }
        if (window.TBPlanner && TBPlanner.ready && TBPlanner.legs) {
            /* alte Reisen ohne Nummern: alle Orte zählen */
            const g = TBPlanner.legs(RAW.places || {}), n = Object.values(P).filter(p => TBPlanner._k.hasNo(p, P)).length || Object.values(P).filter(p => p && !(p.same && P[p.same])).length;
            tiles.stops = { text: g.on ? `${n} ${n === 1 ? 'Stopp' : 'Stopps'} · ${g.total} ${g.total === 1 ? 'Nacht' : 'Nächte'}` : n ? `${n} ${n === 1 ? 'Stopp' : 'Stopps'}` : 'Noch leer' };
        }
        if (DATA.climate) tiles.climate = { text: (n => `${n} ${n === 1 ? 'Ort' : 'Orte'}`)((Array.isArray(DATA.climate) ? DATA.climate : DATA.climate.rows || []).length) };
        if ((DATA.infos || []).length) tiles.misc = { text: `${DATA.infos.length} ${DATA.infos.length === 1 ? 'Hinweis' : 'Hinweise'}` };
        const people = (DATA.persons || []).map(p => p.name).join(', ');
        TBTripMobile.setData({ flags: TRIP_FLAGS, past, maybe: TRIP_MAYBE, today, route, tiles, people });
        if (DATA.activities && canSee()) {
            /* Ideenspeicher: Orte der Route, dazu alle nummerierten Stopps, die (noch) in keiner Zeile stehen (shared/ideas.js, bei Bedarf nachgeladen) */
            const stops = ideaRoute;
            const go = () => TBIdeas.init({ tripId: TRIP_ID, slug: TRIP_SLUG, role: ROLE, uid: RES.userId, stops, cat: IDEAS_CAT });
            if (window.TBIdeas && TBIdeas.ready) TBIdeas.setStops(stops);
            else if (window.TBIdeas) go();
            else if (!document.querySelector('script[src$="shared/ideas.js"]')) { const sc = document.createElement('script'); sc.src = '../shared/ideas.js'; sc.onload = go; document.head.appendChild(sc); }
        }
    }

    /* ---------- Live-Planung (shared/planner.js) ---------- */
    function initPlanner() {
        if (!window.TBPlanner || !RES) return;
        TBPlanner.init({
            tripId: TRIP_ID, slug: TRIP_SLUG, role: ROLE, person: RES.person || null, offline: !!RES.offline, today: TODAY,
            get raw() { return RAW; },
            sections: RES.sections || [],
            meta: () => DATA.meta || {},
            plans: () => RAW.plans || [],
            planKey: 'plans', rowFormat: 'template',
            /* Unterkünfte: Array oder Gruppen aus Arrays ({ "Peru": [...], "Bolivien": [...] }) */
            stationGroups: () => Array.isArray(RAW.stations) ? [{ id: 'all', label: '', list: RAW.stations }]
                : RAW.stations && typeof RAW.stations === 'object' ? Object.entries(RAW.stations).filter(([, l]) => Array.isArray(l)).map(([id, list]) => ({ id, label: id, list })) : [],
            ensureStations: () => { RAW.stations = []; return { id: 'all', label: '', list: RAW.stations }; },
            newPlan,
            legEnd: () => LEG_END,
            /* Reisebeginn: der Planer speichert meta.start (die Datenbank zieht travelbase_trips.start_date mit);
               hier nur das geladene Reise-Datum angleichen, damit applyChosenStart nicht zurückschiebt */
            setStart: async (start, end) => {
                if (RES.trip && RES.trip.start_date) { RES.trip.start_date = start; RES.trip.end_date = end || start; }
                return false;
            },
            placeColor: k => placeColor(k),
            placeWho: k => placeWho(k),
            suggestPeople: async () => {
                const me = RES.user && RES.user.name, ms = await TB.tripMembers();
                return [me, ...ms.filter(x => x.trip_id === TRIP_ID && x.role !== 'guest').map(x => x.name)].filter(Boolean);
            },
            refresh: rerender,
            reloadTodos: () => loadTodos(),
            drawStored: target => window.L ? drawStored(target) : false,
            map: () => map, redrawMap: () => { if (map) safe(drawMap); }, markPlace,
            focusPlace: k => focusPlaces([k])
        });
    }
    /* Ausgaben & Kosten: Reisende, Unterkünfte und Transporte kommen live aus RAW */
    function initBudget() {
        if (!window.TBBudget || !canSee() || !RES) return;
        const stations = () => Array.isArray(RAW.stations) ? RAW.stations : RAW.stations && typeof RAW.stations === 'object' ? Object.values(RAW.stations).filter(Array.isArray).flat() : [];
        /* Land der heutigen Etappe (eigene zuerst) für die vorbelegte Währung */
        const region = () => { if (!window.TBPlanner || !TBPlanner.ready || !TBPlanner.dayFacts) return ''; const F = TBPlanner.dayFacts(TODAY), n = F.night.concat(F.stops); return (n.find(g => RES.person && g.region && g.who.some(p => p.key === RES.person)) || n.find(g => g.region) || {}).region || ''; };
        TBBudget.init({ today: TODAY, region, tripId: TRIP_ID, slug: TRIP_SLUG, role: ROLE, person: RES.person || null, uid: RES.userId, offline: !!RES.offline, persons: () => DATA.persons || [], stations, flights: () => RAW.flights || [], others: () => RAW.others || [],
            /* Hauptpersonen im Budget (budgetMain, fehlt = alle) */
            main: () => RAW.budgetMain, setMain: list => TBPlanner.saveKeys(['budgetMain'], () => { RAW.budgetMain = list; }),
            /* Reisezeitraum und eigene Kategorie-Farben (budgetColors, Mitreisende dürfen sie ändern) */
            range: () => ({ start: (DATA.meta || {}).start, end: (DATA.meta || {}).end }),
            colors: () => RAW.budgetColors, setColors: obj => TBPlanner.saveKeys(['budgetColors'], () => { RAW.budgetColors = obj; }) });
    }
    /* Karte „Heute“ (today.js) und Suche über die ganze Reise (search.js) */
    function initToday() {
        const goto = t => { if (window.TBTripMobile && TBTripMobile.go && TBTripMobile.go(t)) return; switchTab(t); };
        const num = name => { const e = Object.entries(DATA.places || {}).find(([, p]) => p && !p.same && p.name === name); return e ? e[1].label ?? e[1].num ?? '' : ''; };
        const host = {
            today: TODAY, now: localISO(new Date()), maybe: TRIP_MAYBE, canSee: canSee(), person: RES.person || null, meta: () => DATA.meta || {}, persons: () => DATA.persons || [],
            todos: () => DATA.todos ? todoList : [], infos: () => DATA.infos || [], links: () => DATA.links || [], goto, num,
            ideas: (k, el) => { const p = (DATA.places || {})[k]; if (p && window.TBIdeas && TBIdeas.ready) TBIdeas.open(p.name, num(p.name), el); },
            openTodo, todosDue: () => todosDue().length, dueText: t => t.due_date ? (t.done ? '' : dueText(t)) : '', prio: t => t.priority ? `Priorität ${PRIO[t.priority].toLowerCase()}` : ''
        };
        if (window.TBToday) TBToday.init(host);
        if (window.TBSearch) TBSearch.init(host);
    }
    /* Reise als A4-Seite (trip-export.js, erst bei Bedarf geladen): Knöpfe [data-export], Link aus der Übersicht #export */
    function openExport(b) {
        const go = () => window.TBTripExport && TBTripExport.open({ title: (DATA.meta || {}).title || (RES.trip || {}).title || 'Reise', slug: TRIP_SLUG, lines: () => GLOBE.lines, hint: (t, i) => TB.hint && TB.hint(t, i) });
        if (window.TBTripExport) return go();
        const sc = document.createElement('script');
        if (b) b.disabled = true;
        sc.src = '../shared/trip-export.js';
        sc.onload = () => { if (b) b.disabled = false; go(); };
        sc.onerror = () => { if (b) b.disabled = false; sc.remove(); if (TB.hint) TB.hint('Konnte nicht geladen werden – offline?', 'alert'); };
        document.head.appendChild(sc);
    }
    document.addEventListener('click', e => { const b = e.target.closest('[data-export]'); if (b && DATA) openExport(b); });
    function initPack() {
        if (window.TBPack && canSee() && RES) TBPack.mount({ tripId: TRIP_ID, slug: TRIP_SLUG, title: () => (DATA.meta || {}).title || (RES.trip || {}).title || '', role: ROLE, person: RES.person || null, persons: () => DATA.persons || [],
            /* Admins wählen, wer eine Packliste hat (packPeople, fehlt = alle Reisenden) */
            shown: () => RAW.packPeople, setShown: list => TBPlanner.saveKeys(['packPeople'], () => { RAW.packPeople = list; }) });
    }
    /* budget.js / packlist.js / planner-content.js nur für Admins und Mitreisende nachladen (die Seite bindet sie nicht fest ein) */
    function ensureBudget() {
        if (!canSee()) return Promise.resolve();
        const add = (have, src) => have ? Promise.resolve() : new Promise(res => {
            const sc = document.createElement('script');
            sc.src = src; sc.onload = sc.onerror = () => res();
            document.head.appendChild(sc);
        });
        return Promise.all([add(window.TBBudget, '../shared/budget.js'), add(window.TBPack, '../shared/packlist.js'),
            add(window.TBPlanner && TBPlanner.renderInfos, '../shared/planner-content.js')]);
    }
    function renderAcc() {
        const pane = $('#acc');
        if (pane && window.TBPlanner && TBPlanner.ready && SECTIONS.some(x => x.id === 'acc')) TBPlanner.renderAcc(pane);
        if ($('#others') && window.TBPlanner && TBPlanner.ready && TBPlanner.renderOthers && SECTIONS.some(x => x.id === 'others')) TBPlanner.renderOthers($('#others'));
        renderCancelBanner();
    }
    /* Hinweis oben in der Reise: Storno-Fristen in den nächsten 7 Tagen (abgelaufene stehen nur noch bei den Unterkünften, dort steht auch der eigene Hinweis) */
    function renderCancelBanner() {
        if (!window.TBPlanner || !TBPlanner.ready) return;
        let el = $('#tbCancelWarn');
        if (!el) { topBanner().insertAdjacentHTML('afterend', '<div id="tbCancelWarn" class="tb-banner pl-warn" hidden></div>'); el = $('#tbCancelWarn'); }
        const w = TBPlanner.warnings().filter(x => x.days >= 0);
        el.hidden = !w.length;
        el.innerHTML = w.length ? `${ic('alert')}<span><b>Storno-Frist${w.length > 1 ? 'en' : ''}:</b> ${w.map(x => `${esc(x.name)} – ${esc(x.text)}`).join(' · ')} <button type="button" class="link-inline" data-goto="acc">Zu den Unterkünften</button></span>` : '';
        const b = el.querySelector('[data-goto]');
        if (b) b.onclick = () => { const x = document.querySelector('.pop-btn[data-t="acc"]'); if (x) x.click(); document.body.classList.remove('m-home'); };
        el.onclick = e => { if (b && e.target !== b && document.body.classList.contains('m-home')) b.click(); };
    }
    /* Nach jeder Änderung: Anzeige aus RAW neu ableiten und alles neu zeichnen, aktiver Bereich bleibt */
    /* Ideen aus dem Ideenspeicher erscheinen im Ablauf */
    let actTimer = 0;
    ['tb:ideas'].forEach(ev => document.addEventListener(ev, () => { clearTimeout(actTimer); actTimer = setTimeout(() => { if (DATA) (DATA.plans || []).forEach(p => { if ($(`tbody[data-plan="${p.id}"]`)) safe(() => renderPlan(p)); }); }, 50); }));
    function rerender() {
        const keep = CURRENT, y = window.scrollY;
        derive();
        safe(renderHeader);
        safe(renderNav);
        safe(renderPlanPanes);
        safe(rebuildMap);
        safe(renderCal);
        safe(renderMisc);
        safe(renderAcc);
        safe(fillTodoTags);
        safe(() => { if (DATA.todos) renderTodos(); });
        safe(mobileData);
        safe(() => { if (window.TBBudget && TBBudget.ready) TBBudget.refresh(); });
        safe(() => { if (window.TBPack && TBPack.ready) TBPack.refresh(); });
        if (keep) {
            document.querySelectorAll('.tabs .tab').forEach(x => x.classList.toggle('on', x.dataset.t === keep));
            document.querySelectorAll('.pane').forEach(x => x.classList.toggle('on', x.id === keep));
            document.querySelectorAll('.pop-btn').forEach(x => x.classList.toggle('on', x.dataset.t === keep));
            CURRENT = keep;
        }
        window.scrollTo(0, y);
    }

    /* ---------- Hell/Dunkel ---------- */
    function applyTheme(dark, save) {
        document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
        const m = document.querySelector('meta[name="theme-color"]'); if (m) m.content = dark ? '#000000' : '#f2f2f7';
        document.querySelectorAll('.theme-toggle').forEach(b => { b.innerHTML = ic(dark ? 'sun' : 'moon'); b.setAttribute('aria-label', dark ? 'Zum hellen Modus wechseln' : 'Zum dunklen Modus wechseln'); });
        if (save) { try { localStorage.setItem('overall-theme', dark ? 'dark' : 'light'); } catch (e) {} }
    }

    /* Ältere Reise-Seite aus dem Cache ohne planner.js bzw. lines.js: bei Bedarf nachladen */
    async function ensurePlanner() {
        const add = (have, src) => have ? Promise.resolve() : new Promise(res => {
            const sc = document.createElement('script');
            sc.src = src; sc.onload = sc.onerror = () => res();
            document.head.appendChild(sc);
        });
        await add(window.TBPlanner, '../shared/planner.js');
        await add(window.TBLines, '../shared/lines.js');
    }

    /* ---------- Start ---------- */
    const safe = fn => { try { fn(); } catch (err) { console.error('Startfehler in', fn.name || 'Schritt', err); } };
    window.addEventListener('DOMContentLoaded', async () => {
        applyTheme(document.documentElement.getAttribute('data-theme') === 'dark', false);
        document.querySelectorAll('.theme-toggle').forEach(b => b.onclick = e => { e.stopPropagation(); applyTheme(document.documentElement.getAttribute('data-theme') !== 'dark', true); });
        $('#closePopover').onclick = () => $('#navPopover').classList.remove('open');
        $('#navPopover').onclick = e => { if (e.target === $('#navPopover')) $('#navPopover').classList.remove('open'); };
        $('#fs').onclick = () => { const f = $('#mapBox').classList.toggle('full'); $('#fs').innerHTML = f ? ic('shrink') + '<span>Verkleinern</span>' : ic('expand') + '<span>Vollbild</span>'; $('#fs').setAttribute('aria-label', f ? 'Karte verkleinern' : 'Karte im Vollbild'); if (sizeMap) setTimeout(sizeMap, 200); };
        document.addEventListener('keydown', e => {
            if (e.key !== 'Escape') return;
            if ($('#mapBox').classList.contains('full')) $('#fs').click();
            $('#navPopover').classList.remove('open');
        });
        $('#tbLogout').onclick = async () => { if (window.TBOutbox && !TBOutbox.confirmLeave()) return; await TB.signOut(); location.href = '../'; };

        if (!await load()) return;
        document.body.classList.remove('tb-loading');
        gate('');
        /* Server-Stand im Hintergrund prüfen (Start aus dem Speicher, Rückkehr in die App) → Hinweis „Neu laden“ */
        if (TB.watchTrip) TB.watchTrip(TRIP_SLUG, () => (RES && RES.sections) || []);
        const m = DATA.meta || {};
        if (!DATA.plans && m.detailsFor) {
            $('#tbLimited').hidden = false;
            $('#tbLimited').innerHTML = ic('eye') + `<span>Du siehst die Route und den Zeitraum. Weitere Details sind nur für ${m.detailsFor === 'admin' ? 'den Admin' : 'Mitreisende'} sichtbar.</span>`;
        }
        /* offline gemachte Einträge übertragen (outbox.js) */
        if (window.TBOutbox && canSee()) TBOutbox.init({ uid: RES.userId });
        if (TB.loadAuthors && canSee()) TB.loadAuthors(TRIP_ID, RES.userId);
        await ensurePlanner();
        await ensureBudget();
        safe(initPlanner);
        safe(renderHeader);
        safe(renderNav);
        safe(renderPlanPanes);
        safe(startMap);
        safe(renderCal);
        safe(renderMisc);
        safe(renderAcc);
        safe(initTodos);
        safe(initBudget);
        safe(initPack);
        safe(initToday);
        const wantExport = location.hash === '#export';
        if (wantExport) history.replaceState(history.state, '', location.pathname + location.search);
        tabFromHash();
        /* Hash-Wechsel (Link auf #bereich, Zurück/Vor im Browser): aus der Route heraus muss die Route-Ansicht weg,
           sonst bleibt sie über dem neuen Bereich liegen */
        window.addEventListener('hashchange', () => {
            const h = location.hash.slice(1);
            if (h && h !== 'route') document.body.classList.remove('m-route');
            tabFromHash();
        });
        safe(mobileData);
        if (wantExport) safe(openExport);
    });
    if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('../sw.js').catch(() => {}));
})();
