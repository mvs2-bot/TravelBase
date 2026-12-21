/* TravelBase – Live-Planung: Inhalte der Admins/Mitreisenden (Ergänzung zu shared/planner.js)
   Infos & Hinweise, Links & Quick Tools, To-Do-Kategorien, Klima & Wetter, Arbeitstage bis zur Reise.
   Wird von trip.js nur für admin/member nachgeladen (ensureBudget), Gäste brauchen es nicht.
   Nutzt die Helfer aus planner.js über TBPlanner._k und hängt seine Funktionen an TBPlanner und an die
   Klick-Delegation (TBPlanner._k.act). */
(function () {
    'use strict';
    if (!window.TBPlanner || !TBPlanner._k) return;
    const K = TBPlanner._k;
    const { ISO, PALETTE, area, canEdit, clone, color, commit, editable, esc, field, fmt, fmtY, ic, inp, label, legs, personRanges, persons, pkey, raw, rich, sel, sheet, url, val } = K;

    /* ---------- Infos & Hinweise (infos: [{ title, text }]) – Admins: „+“, Wischen zum Bearbeiten/Löschen ---------- */
    function renderInfos(ul) {
        if (!ul) return;
        const L = raw().infos || [], admin = K.H.role === 'admin' && canEdit();
        const box = ul.closest('.box');
        if (box) {
            box.hidden = !L.length && !admin;
            const h = box.querySelector('h2');
            if (h && admin && !h.querySelector('.add-plus')) h.insertAdjacentHTML('beforeend', `<button type="button" class="add-plus" data-pl="info-add" aria-label="Hinweis hinzufügen" title="Hinweis hinzufügen">${ic('plus')}</button>`);
        }
        ul.innerHTML = L.map((x, i) => `<li class="${admin ? 'sw-row info-row' : ''}"><span class="info-txt"><strong>${esc(x.title || '')}${x.title ? ':' : ''}</strong> ${window.TB && TB.fmt ? TB.fmt(x.text) : rich(x.text)}</span>${admin ? `<span class="sw-acts"><button type="button" class="sw-edit" data-pl="info-edit" data-i="${i}" aria-label="Bearbeiten" title="Bearbeiten">${ic('pencil')}</button><button type="button" class="sw-del" data-pl="info-del" data-i="${i}" aria-label="Löschen" title="Löschen">${ic('trash')}</button></span>` : ''}</li>`).join('')
            || (admin ? '<li class="note">Noch keine Hinweise – über „+“ hinzufügen.</li>' : '');
    }
    function editInfo(i) {
        if (!editable()) return;
        const isNew = i == null, x = isNew ? {} : (raw().infos || [])[i];
        if (!x) return;
        sheet({
            title: isNew ? 'Neuer Hinweis' : 'Hinweis bearbeiten',
            body: field('Titel', inp('title', x.title, 'maxlength="120" placeholder="z. B. Visum"')) + field('Text', area('text', x.text, 'rows="4" maxlength="2000" required data-fmt')),
            done: f => {
                const t = val(f, 'text');
                if (!t) { alert('Bitte einen Text eingeben.'); return false; }
                commit(['infos'], () => { const L = raw().infos = raw().infos || []; const o = isNew ? {} : L[i]; o.title = val(f, 'title'); o.text = t; if (isNew) L.push(o); });
            }
        });
    }
    /* ---------- Links & Quick Tools (links: [{ label, url }]) – Admins: „+“ in der Überschrift, Stift je Link ----------
       Ohne gespeicherte Liste zeigt die Seite ihre Vorgabe (defs); die erste Änderung übernimmt sie in die Daten. */
    const QT = /\/QuickTools\//i;
    let LINK_DEFS = [];
    const linkList = () => Array.isArray(raw().links) ? raw().links : LINK_DEFS;
    function renderLinks(row, defs) {
        if (!row) return;
        if (defs) LINK_DEFS = defs;
        const L = linkList(), admin = K.H.role === 'admin' && canEdit();
        const box = row.closest('.box');
        if (box) {
            box.hidden = !L.length && !admin;
            const h = box.querySelector('h2');
            if (h && admin && !h.querySelector('.add-plus')) h.insertAdjacentHTML('beforeend', `<button type="button" class="add-plus" data-pl="link-add" aria-label="Link hinzufügen" title="Link hinzufügen">${ic('plus')}</button>`);
            const n = box.querySelector('.ql-note');
            if (n) n.hidden = !L.some(l => l && QT.test(l.url || ''));
        }
        row.innerHTML = L.map((l, i) => {
            const u = l && TB.safeUrl(l.url);
            if (!u) return '';
            const qt = QT.test(u), lab = l.label || '';
            const a = `<a class="btn ql" href="${esc(u)}" target="_blank" rel="noopener">${ic(qt ? 'toolbox' : 'link')}<span class="ql-t">${qt ? `<span class="ql-pre">Link zu den </span>Quick Tools${lab ? ` · ${esc(lab)}` : ''}` : esc(lab || u.replace(/^https?:\/\/(www\.)?/i, '').split('/')[0])}</span><span class="ql-arr" aria-hidden="true">↗</span></a>`;
            return admin ? `<span class="ql-item">${a}<button type="button" class="ql-edit" data-pl="link-edit" data-i="${i}" aria-label="Link bearbeiten" title="Link bearbeiten">${ic('pencil')}</button></span>` : a;
        }).join('') || (admin ? '<p class="note">Noch keine Links – über „+“ hinzufügen, z. B. die Quick Tools des Reiselands.</p>' : '');
    }
    function editLink(i) {
        if (!editable() || K.H.role !== 'admin') return;
        const isNew = i == null, x = isNew ? {} : linkList()[i];
        if (!x) return;
        /* Vorgabe der Seite erst beim Speichern in die Daten übernehmen */
        const own = () => { if (!Array.isArray(raw().links)) raw().links = clone(LINK_DEFS); return raw().links; };
        sheet({
            title: isNew ? 'Neuer Link' : 'Link bearbeiten',
            body: field('Bezeichnung', inp('label', x.label, 'maxlength="80" placeholder="z. B. 🇵🇪 Peru oder Wetter"'))
                + field('Adresse', inp('url', x.url, 'type="url" inputmode="url" maxlength="500" required placeholder="https://mvs2-bot.github.io/QuickTools/…"'))
                + '<p class="note">Links auf die Quick Tools erscheinen als „Link zu den Quick Tools · Bezeichnung“.</p>',
            extra: isNew ? '' : `<button type="button" class="btn-action danger pl-del">${ic('trash')}Löschen</button>`,
            onOpen: f => {
                const del = f.querySelector('.pl-del');
                if (del) del.onclick = () => { if (confirm(`„${x.label || x.url}“ löschen?`)) { K.dlg.close(); commit(['links'], () => own().splice(i, 1)); } };
            },
            done: f => {
                const u = TB.safeUrl(val(f, 'url'));
                if (!u) { alert('Bitte eine Adresse mit https:// eingeben.'); return false; }
                commit(['links'], () => { const L = own(), o = isNew ? {} : L[i]; o.label = val(f, 'label'); o.url = u; if (isNew) L.push(o); });
            }
        });
    }
    /* ---------- To-Do-Kategorien (todos.tags: [{ label, color }]) – Admins: Knopf in der Überschrift ----------
       Ohne gespeicherte Liste gilt die Vorgabe der Seite (defs); Umbenennen zieht die To-Dos mit dieser Kategorie mit. */
    let TAG_DEFS = [{ label: 'Allgemein' }];
    const todoTags = () => { const t = (raw().todos || {}).tags; return Array.isArray(t) && t.length ? t : TAG_DEFS; };
    function mountTodoTags(box, defs) {
        if (defs) TAG_DEFS = defs;
        const h = box && box.querySelector('h2');
        if (!h || K.H.role !== 'admin' || !canEdit() || h.querySelector('[data-pl="todo-tags"]')) return;
        h.insertAdjacentHTML('beforeend', `<button type="button" class="ql-edit pl-tags-btn" data-pl="todo-tags" aria-label="Kategorien bearbeiten" title="Kategorien bearbeiten">${ic('tag')}</button>`);
    }
    function editTodoTags() {
        if (!editable() || K.H.role !== 'admin') return;
        const rowHtml = (x, i) => `<div class="pl-person" data-old="${esc(x.label || '')}">
                <input type="color" name="tc" value="${esc(/^#[0-9a-f]{6}$/i.test(x.color || '') ? x.color : PALETTE[i % PALETTE.length])}" aria-label="Farbe">
                <input name="tn" value="${esc(x.label || '')}" maxlength="40" placeholder="Kategorie" aria-label="Kategorie">
                <button type="button" class="pl-person-x" aria-label="Entfernen">${ic('trash')}</button></div>`;
        sheet({
            title: 'To-Do-Kategorien',
            body: `<p class="note">Kategorien für die To-Dos dieser Reise. Umbenennen ändert auch die To-Dos mit dieser Kategorie; entfernte Kategorien bleiben an bestehenden To-Dos stehen.</p>
                <div class="pl-people-list">${todoTags().map(rowHtml).join('')}</div>
                <button type="button" class="btn-action pl-person-add">${ic('plus')}Kategorie</button>`,
            onOpen: f => {
                const L = f.querySelector('.pl-people-list');
                L.addEventListener('click', e => { const x = e.target.closest('.pl-person-x'); if (x) x.parentElement.remove(); });
                f.querySelector('.pl-person-add').onclick = () => { L.insertAdjacentHTML('beforeend', rowHtml({}, L.children.length)); L.lastElementChild.querySelector('[name=tn]').focus(); };
            },
            done: f => {
                const rows = [...f.querySelectorAll('.pl-person')].map(r => ({ old: r.dataset.old, label: r.querySelector('[name=tn]').value.trim(), color: r.querySelector('[name=tc]').value }));
                const tags = rows.filter(r => r.label).filter((r, i, a) => a.findIndex(x => x.label === r.label) === i);
                if (!tags.length) { alert('Bitte mindestens eine Kategorie angeben.'); return false; }
                const ren = tags.filter(r => r.old && r.old !== r.label && !tags.some(x => x.label === r.old));
                commit(['todos'], () => { raw().todos = Object.assign({}, raw().todos || {}, { tags: tags.map(({ label, color }) => ({ label, color })) }); }).then(async ok => {
                    if (ok === false || !ren.length) return;
                    try { for (const r of ren) { const { error } = await TB.withTimeout(TB.sb.from('travelbase_todos').update({ tag: r.label }).eq('trip_id', K.H.tripId).eq('tag', r.old), 12000); if (error) throw error; } }
                    catch (e) { alert('To-Dos konnten nicht umbenannt werden: ' + TB.errorText(e)); }
                    if (K.H.reloadTodos) K.H.reloadTodos();
                });
            }
        });
    }

    /* ---------- Klima & Wetter (climate: { title, note, rows: [[Ort, Zeitraum, Tag/Nacht, Sonne, Niederschlag, Wasser, Wetter]] }) ----------
       Ältere Reisen speichern nur das Array der Zeilen; beim ersten Ändern wird daraus ein Objekt. Bearbeiten nur Admins. */
    const CLIM = [['Region / Ort', 'z. B. Cusco'], ['Zeitraum', 'z. B. April'], ['Tag / Nacht', 'z. B. 20°C / 4°C'], ['Sonnenstunden', 'z. B. 7 Std. / Tag'],
        ['Niederschlag', 'z. B. 5 Tage (ca. 40 mm)'], ['Wassertemperatur', 'z. B. – (Binnenland)'], ['Wetter / Bedingungen', '']];
    const climObj = () => { const c = raw().climate; return Array.isArray(c) ? { rows: c } : c && typeof c === 'object' ? c : { rows: [] }; };
    const climAdmin = () => K.H.role === 'admin' && canEdit();
    let CLIM_EL = null;
    function renderClimate(el) {
        if (el) CLIM_EL = el;
        const E = CLIM_EL;
        if (!E) return;
        const c = climObj(), rows = Array.isArray(c.rows) ? c.rows : [], admin = climAdmin();
        const s = v => esc(v ?? '');
        if (E.title) {
            if (E.title.dataset.def == null) E.title.dataset.def = E.title.textContent.trim();
            E.title.innerHTML = ic('cloudSun') + s(c.title || E.title.dataset.def)
                + (admin ? `<button type="button" class="ql-edit" data-pl="clim-head" aria-label="Überschrift bearbeiten" title="Überschrift bearbeiten">${ic('pencil')}</button><button type="button" class="add-plus" data-pl="clim-add" aria-label="Ort hinzufügen" title="Ort hinzufügen">${ic('plus')}</button>` : '');
        }
        if (E.note) { if (E.note.dataset.def == null) E.note.dataset.def = E.note.textContent.trim(); E.note.textContent = c.note || E.note.dataset.def; }
        const edit = i => admin ? `<button type="button" class="ql-edit" data-pl="clim-edit" data-i="${i}" aria-label="Bearbeiten" title="Bearbeiten">${ic('pencil')}</button>` : '';
        if (E.body) E.body.innerHTML = rows.map((r, i) => `<tr><td><strong>${s(r[0])}</strong>${edit(i)}</td>${r.slice(1, 7).map(v => `<td>${s(v)}</td>`).join('')}</tr>`).join('')
            || (admin ? `<tr><td colspan="7" class="note">Noch keine Orte – über „+“ hinzufügen.</td></tr>` : '');
        if (E.cards) E.cards.innerHTML = rows.map((r, i) => `
                <div class="climate-card">
                    <div class="climate-card-title">${s(r[0])} <span>· ${s(r[1])}</span>${edit(i)}</div>
                    <div class="climate-card-grid">
                        <div class="climate-card-item"><b>Temperatur</b>${s(r[2])}</div>
                        <div class="climate-card-item"><b>Sonnenstunden</b>${s(r[3])}</div>
                        <div class="climate-card-item"><b>Niederschlag</b>${s(r[4])}</div>
                        <div class="climate-card-item"><b>Wassertemperatur</b>${s(r[5])}</div>
                    </div>
                    <div class="climate-card-desc">${s(r[6])}</div>
                </div>`).join('') || (admin ? '<p class="note">Noch keine Orte – über „+“ hinzufügen.</p>' : '');
    }
    /* schreibt climate immer als Objekt (Titel/Hinweis bleiben, falls gesetzt) */
    const saveClim = mutate => commit(['climate'], () => { const c = clone(climObj()); c.rows = Array.isArray(c.rows) ? c.rows : []; mutate(c); raw().climate = c; });
    function editClimate(i) {
        if (!editable() || !climAdmin()) return;
        const isNew = i == null, r = isNew ? [] : (climObj().rows || [])[i];
        if (!r) return;
        sheet({
            title: isNew ? 'Ort hinzufügen' : 'Klima bearbeiten',
            body: `${field(CLIM[0][0], inp('c0', r[0], `maxlength="80" required placeholder="${CLIM[0][1]}"`))}
                <div class="pl-row">${[1, 2].map(k => field(CLIM[k][0], inp('c' + k, r[k], `maxlength="60" placeholder="${CLIM[k][1]}"`))).join('')}</div>
                <div class="pl-row">${[3, 4, 5].map(k => field(CLIM[k][0], inp('c' + k, r[k], `maxlength="60" placeholder="${CLIM[k][1]}"`))).join('')}</div>
                ${field(CLIM[6][0], area('c6', r[6], 'rows="3" maxlength="600"'))}`,
            extra: isNew ? '' : `<button type="button" class="btn-action danger pl-del">${ic('trash')}Löschen</button>`,
            onOpen: f => {
                const del = f.querySelector('.pl-del');
                if (del) del.onclick = () => { if (confirm(`„${r[0] || 'Ort'}“ löschen?`)) { K.dlg.close(); saveClim(c => c.rows.splice(i, 1)); } };
            },
            done: f => {
                const row = CLIM.map((x, k) => val(f, 'c' + k));
                if (!row[0]) { alert('Bitte einen Ort angeben.'); return false; }
                saveClim(c => { if (isNew) c.rows.push(row); else c.rows[i] = row; });
            }
        });
    }
    function editClimateHead() {
        if (!editable() || !climAdmin()) return;
        const c = climObj(), E = CLIM_EL || {};
        sheet({
            title: 'Klima & Wetter',
            body: field('Überschrift', inp('title', c.title || '', `maxlength="120" placeholder="${esc((E.title && E.title.dataset.def) || 'Klima & Wetter')}"`))
                + field('Hinweis', area('note', c.note || '', `rows="3" maxlength="600" placeholder="${esc((E.note && E.note.dataset.def) || '')}"`))
                + '<p class="note">Leer lassen = Standardtext.</p>',
            done: f => saveClim(o => { const t = val(f, 'title'), n = val(f, 'note'); if (t) o.title = t; else delete o.title; if (n) o.note = n; else delete o.note; })
        });
    }

    /* ---------- Arbeitstage bis zur Reise ----------
       workdays.list = [{ person: <Schlüssel>, region: 'bayern' | 'wien' | '', vacation: n }]: Werktage (Mo–Fr) ab heute bis zum Tag vor dem
       eigenen Reisebeginn (Etappen bzw. persons.start), minus gesetzliche Feiertage (aus dem Jahr berechnet) und Urlaubstage.
       Ältere Form: { people: { region: person }, vacation: { region: n } } und
       { until, regions: [{ label, color, holidays }] } (feste Liste, wird nur angezeigt, bis ein Admin die Arbeitstage neu einrichtet). */
    const WD_REG = [['bayern', 'Bayern'], ['wien', 'Wien / Österreich'], ['', 'nur Wochenenden']];
    const WD_HOL = {
        bayern: [['01-01', 'Neujahr'], ['01-06', 'Hl. Drei Könige'], [-2, 'Karfreitag'], [1, 'Ostermontag'], ['05-01', 'Tag der Arbeit'], [39, 'Christi Himmelfahrt'], [50, 'Pfingstmontag'], [60, 'Fronleichnam'],
            ['08-15', 'Mariä Himmelfahrt'], ['10-03', 'Tag der Dt. Einheit'], ['11-01', 'Allerheiligen'], ['12-25', '1. Weihnachtsfeiertag'], ['12-26', '2. Weihnachtsfeiertag']],
        wien: [['01-01', 'Neujahr'], ['01-06', 'Hl. Drei Könige'], [1, 'Ostermontag'], ['05-01', 'Staatsfeiertag'], [39, 'Christi Himmelfahrt'], [50, 'Pfingstmontag'], [60, 'Fronleichnam'],
            ['08-15', 'Mariä Himmelfahrt'], ['10-26', 'Nationalfeiertag'], ['11-01', 'Allerheiligen'], ['12-08', 'Mariä Empfängnis'], ['12-25', 'Christtag'], ['12-26', 'Stefanitag']]
    };
    function easter(y) {
        const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
        const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
        const mo = Math.floor((h + l - 7 * m + 114) / 31), da = ((h + l - 7 * m + 114) % 31) + 1;
        return Date.UTC(y, mo - 1, da);
    }
    /* ISO-Datum → Name der gesetzlichen Feiertage einer Region für die Jahre y0–y1 */
    function holidayMap(reg, y0, y1) {
        const out = new Map(), def = WD_HOL[reg];
        if (!def) return out;
        for (let y = y0; y <= y1; y++) {
            const e = easter(y);
            def.forEach(([when, name]) => out.set(typeof when === 'number' ? new Date(e + when * 864e5).toISOString().slice(0, 10) : `${y}-${when}`, name));
        }
        return out;
    }
    const wdData = () => raw().workdays && typeof raw().workdays === 'object' ? raw().workdays : null;
    const wdLegacy = wd => !!wd && !Array.isArray(wd.list) && Array.isArray(wd.regions);
    /* Zeilen im neuen Format (auch aus der älteren Form gelesen) */
    function wdRows() {
        const wd = wdData();
        if (!wd || wdLegacy(wd)) return [];
        if (Array.isArray(wd.list)) return wd.list.filter(r => r && r.person);
        const vac = wd.vacation || {}, people = wd.people && typeof wd.people === 'object' ? Object.entries(wd.people) : [];
        return people.map(([region, person]) => ({ person: String(person).toLowerCase(), region, vacation: +vac[region] || 0 }));
    }
    const isoLocal = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    /* Reisebeginn einer Person: Etappen (Anwesenheit), sonst persons.start, sonst Reisebeginn */
    function personStart(x) {
        const r = personRanges().get(pkey(x));
        return (r && r.start) || (ISO.test(x.start || '') ? x.start : '') || legs().start || (K.H.meta() || {}).start || '';
    }
    let WD_EL = null;
    function renderWorkdays(el) {
        if (el) WD_EL = el;
        const E = WD_EL, wd = wdData();
        if (!E || !E.stats) return false;
        const admin = K.H.role === 'admin' && canEdit(), today = K.H.today || isoLocal(new Date());
        const btn = admin ? `<button type="button" class="ql-edit" data-pl="wd-edit" aria-label="Arbeitstage einrichten" title="Arbeitstage einrichten">${ic('pencil')}</button>` : '';
        const h = E.box && E.box.querySelector('h2');
        if (h) { const b = h.querySelector('[data-pl="wd-edit"]'); if (b) b.remove(); if (btn) h.insertAdjacentHTML('beforeend', btn); }
        /* alte feste Liste: wie bisher anzeigen */
        if (wdLegacy(wd)) {
            const on = !!wd.until && today < wd.until;
            if (E.box) E.box.hidden = !on && !admin;
            if (E.note) E.note.textContent = on ? `Verbleibende Werktage (Mo–Fr) ab heute bis zum Abflug am ${fmtY(wd.until)}. Feiertage und Urlaubstage stehen fest in den Daten${admin ? ' – über den Stift neu einrichten, dann rechnet die Seite die Feiertage selbst.' : '.'}` : '';
            const end = new Date(wd.until + 'T12:00:00');
            E.stats.innerHTML = on ? wd.regions.map(r => {
                let n = 0;
                for (const cur = new Date(today + 'T12:00:00'); cur < end; cur.setDate(cur.getDate() + 1)) { const d = cur.getDay(); if (d && d !== 6 && !(r.holidays || []).includes(isoLocal(cur))) n++; }
                return `<div class="stat"><span style="color:${esc(color(r.color, '#64748b'))}">●</span> ${esc(r.label)}<b>${n} ${n === 1 ? 'Tag' : 'Tage'}</b>bis Abflug ${fmt(wd.until)}</div>`;
            }).join('') : '';
            if (E.holidays) E.holidays.textContent = on ? wd.note || '' : '';
            return true;
        }
        const rows = wdRows(), ps = persons(), used = new Map();
        const stats = rows.map(r => {
            const x = ps.find(p => String(pkey(p)).toLowerCase() === String(r.person).toLowerCase() || String(p.name || '').toLowerCase() === String(r.person).toLowerCase())
                || { key: r.person, name: String(r.person).charAt(0).toUpperCase() + String(r.person).slice(1) };
            const start = personStart(x), v = Math.max(0, parseInt(r.vacation, 10) || 0);
            let n = 0;
            if (ISO.test(start) && start > today) {
                const hol = holidayMap(r.region, +today.slice(0, 4), +start.slice(0, 4)), end = new Date(start + 'T12:00:00');
                for (const cur = new Date(today + 'T12:00:00'); cur < end; cur.setDate(cur.getDate() + 1)) {
                    const d = cur.getDay(), iso = isoLocal(cur);
                    if (!d || d === 6) continue;
                    if (hol.has(iso)) { const u = used.get(iso) || { names: new Set(), who: [] }; u.names.add(hol.get(iso)); u.who.push(x.name); used.set(iso, u); } else n++;
                }
            }
            const past = ISO.test(start) && start <= today;
            return `<div class="stat"><span style="color:${esc(color(x.color, '#64748b'))}">●</span> Arbeitstage ${esc(x.name || r.person)}
                <b>${ISO.test(start) ? (x => `${x} ${x === 1 ? 'Tag' : 'Tage'}`)(Math.max(0, n - v)) : '– Tage'}</b>${!ISO.test(start) ? 'Noch kein Reisebeginn' : past ? 'Reise hat begonnen' : `bis ${fmt(start)}`}${v ? `<small>abzgl. ${v} Urlaubstag${v === 1 ? '' : 'e'}</small>` : ''}</div>`;
        });
        if (E.box) E.box.hidden = !rows.length && !admin;
        if (E.note) E.note.textContent = rows.length ? 'Werktage (Mo–Fr) ab heute bis zum Tag vor dem eigenen Reisebeginn laut Etappen. Der heutige Tag zählt mit. Gesetzliche Feiertage (automatisch berechnet) und die eingetragenen Urlaubstage sind abgezogen.'
            : 'Noch nicht eingerichtet – über den Stift wählst du, für wen die Arbeitstage bis zur Reise gezählt werden.';
        E.stats.innerHTML = stats.join('');
        if (E.holidays) E.holidays.textContent = used.size ? '* Abgezogene Feiertage (Mo–Fr): ' + [...used].sort((a, b) => a[0].localeCompare(b[0]))
            .map(([d, u]) => `${[...u.names].join(' / ')} ${fmt(d)}${u.who.length < rows.length ? ` (nur ${u.who.join(', ')})` : ''}`).join(', ') : '';
        return true;
    }
    function editWorkdays() {
        if (!editable() || K.H.role !== 'admin') return;
        const ps = persons(), rows = wdRows();
        if (!ps.length) { alert('Bitte zuerst bei den Etappen unter „Reisende“ die Personen anlegen.'); return; }
        const rowOf = x => rows.find(r => String(r.person).toLowerCase() === String(pkey(x)).toLowerCase() || String(r.person).toLowerCase() === String(x.name || '').toLowerCase());
        sheet({
            title: 'Arbeitstage bis zur Reise',
            body: `<p class="note">Für wen sollen die Arbeitstage bis zum eigenen Reisebeginn gezählt werden? Die gesetzlichen Feiertage rechnet die Seite je Region selbst aus.</p>
                ${ps.map((x, i) => { const r = rowOf(x); return `<fieldset class="pl-who pl-wd" data-k="${esc(pkey(x))}"><legend><label class="pl-check"><input type="checkbox" name="wdOn${i}"${r ? ' checked' : ''}><span>${esc(x.name || pkey(x))}</span></label></legend>
                    <div class="pl-row">${field('Feiertage', sel('wdReg' + i, r ? r.region : 'bayern', WD_REG))}${field('Urlaubstage bis dahin', inp('wdVac' + i, r && r.vacation ? r.vacation : '', 'type="number" min="0" max="99" inputmode="numeric" class="pl-short" placeholder="0"'))}</div></fieldset>`; }).join('')}
                ${wdLegacy(wdData()) ? '<p class="note">Die bisherige feste Liste (Feiertage und Urlaub als Datumsliste) wird beim Speichern ersetzt.</p>' : ''}`,
            done: f => {
                const list = ps.map((x, i) => f.elements['wdOn' + i].checked ? { person: pkey(x), region: val(f, 'wdReg' + i), vacation: Math.max(0, Math.min(99, parseInt(val(f, 'wdVac' + i), 10) || 0)) } : null).filter(Boolean);
                list.forEach(r => { if (!r.vacation) delete r.vacation; });
                commit(['workdays'], () => { if (list.length) raw().workdays = { list }; else delete raw().workdays; });
            }
        });
    }

    Object.assign(K.act, {
        'info-add': () => editInfo(null), 'info-edit': i => editInfo(i),
        'link-add': () => editLink(null), 'link-edit': i => editLink(i),
        'todo-tags': () => editTodoTags(),
        'clim-add': () => editClimate(null), 'clim-edit': i => editClimate(i), 'clim-head': () => editClimateHead(),
        'wd-edit': () => editWorkdays()
    });
    Object.assign(TBPlanner, { renderInfos, renderLinks, renderClimate, renderWorkdays, mountTodoTags, todoTags: () => todoTags() });
})();
