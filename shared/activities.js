/* TravelBase – Mögliche Aktivitäten pro Ort (Supabase-Tabelle travelbase_activities)
   - Unterseite #activities: eine Card pro Ort in Routen-Reihenfolge, Orte mehrfach in der Route nur einmal
   - Modal (aus der Route am Handy): dieselben Aktivitäten eines Orts
   - Verknüpfung über trip_id + location_name, damit doppelte Routen-Stopps (z. B. 2× Antigua) dieselben Aktivitäten teilen
   Seite und Modal zeichnen aus derselben Liste, Änderungen erscheinen sofort in beiden.
   Aufruf: TBActivities.init({ tripId, slug, stops: [{ num, name, color }] }), danach TBActivities.open(name, num, punktElement).
   Im Modal steht darunter der Ideenspeicher des Orts (shared/ideas.js, Element [data-iloc]), sobald TBIdeas geladen ist.
   Ideen-Board (Live-Planung): Kategorien (tags), Abhaken (done) und „In Ablauf übernehmen“ (planned_day = "<planId>:<Zeilen-ID>",
   der Titel landet als Pille im Tag; braucht shared/planner.js). Ohne die neuen Spalten (SQL noch nicht eingespielt)
   läuft die Liste wie bisher, nur ohne diese Extras. TBActivities.setStops(stops) aktualisiert die Orte nach Änderungen.
   Gegend/Stadtteil (Spalte area, optional), Ziehgriffe und Notiz-Formatierung wie im Ideenspeicher (Schalter gemeinsam, TB.listDragOn/listAreaOn). */
(function () {
    'use strict';
    const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const ic = n => window.tbIcon ? tbIcon(n) : '';
    const FIELDS = 'id, location_name, title, description, duration, cost_info, sort_order';
    const FIELDS_X = FIELDS + ', tags, done, planned_day';
    /* Kategorien des Ideen-Boards (Schlüssel werden gespeichert, Texte nur angezeigt) */
    const TAGS = [['outdoor', 'Outdoor/Sport'], ['rain', 'Schlechtwetter'], ['food', 'Kulinarik'], ['culture', 'Kultur'], ['half', 'Halbtags'], ['full', 'Ganztags']];
    const tagLabel = k => (TAGS.find(t => t[0] === k) || [k, k])[1];
    const TAG_IC = { outdoor: 'compass', rain: 'cloudSun', food: 'star', culture: 'building', half: 'hourglass', full: 'sun' };
    const tagIc = k => ic(TAG_IC[k] || 'tag');
    let tripId = null, cacheKey = '', places = [], list = [], online = false, editing = null, modal = null, ext = true, hasArea = true;
    const areaFilter = {};
    const note = s => window.TB && TB.fmt ? TB.fmt(s) : esc(s);
    let filter = { tag: '', hideDone: false };
    const planner = () => window.TBPlanner && TBPlanner.ready ? TBPlanner : null;
    const sel = () => (ext ? FIELDS_X : FIELDS) + (hasArea ? ', area' : '');

    const q = async p => { const { data, error } = await p; if (error) throw error; return data; };
    const forLoc = name => list.filter(a => a.location_name === name);
    const visible = a => (!filter.tag || (a.tags || []).includes(filter.tag)) && !(filter.hideDone && a.done);

    async function load() {
        try {
            const get = () => q(TB.sb.from('travelbase_activities').select(sel()).eq('trip_id', tripId).order('sort_order').order('created_at'));
            try { list = await get(); }
            catch (e) {
                const m = String(e && (e.message || e.code));
                /* fehlende Spalten (SQL noch nicht eingespielt): erst ohne Gegend, dann ohne die Ideen-Board-Spalten */
                if (hasArea && /area/i.test(m)) { hasArea = false; try { list = await get(); } catch (e2) { if (!ext || !/column|tags|planned_day|42703/i.test(String(e2 && (e2.message || e2.code)))) throw e2; ext = false; list = await get(); } }
                else if (ext && /column|tags|planned_day|42703/i.test(m)) { ext = false; try { list = await get(); } catch (e2) { if (!hasArea || !/area|42703/i.test(String(e2 && (e2.message || e2.code)))) throw e2; hasArea = false; list = await get(); } }
                else throw e;
            }
            TB.cacheSet(cacheKey, list);
            online = true;
        } catch (e) {
            list = TB.cacheGet(cacheKey) || [];
            online = false;
            if (!TB.isNetErr(e)) console.error('Aktivitäten laden', e);
        }
        renderAll();
        reattach();
    }
    function editable() {
        if (online && navigator.onLine) return true;
        alert('📴 Offline – Aktivitäten können gerade nicht bearbeitet werden. Bitte später erneut versuchen.');
        return false;
    }
    async function write(fn) {
        try { await fn(); TB.cacheSet(cacheKey, list); renderAll(); }
        catch (e) { alert('⚠️ Speichern fehlgeschlagen: ' + TB.errorText(e)); await load(); }
    }

    /* Inhalt eines Orts: Liste + Formular (neu oder bearbeiten); gleiche Optik wie die To-Do-Liste */
    function body(name) {
        const all = forLoc(name), af = areaFilter[name] || '';
        const items = all.filter(a => visible(a) && (!af || (af === '-' ? !a.area : a.area === af)));
        const areas = [...new Set(all.map(a => (a.area || '').trim()).filter(Boolean))];
        const grouped = hasArea && TB.listAreaOn && TB.listAreaOn() && areas.length > 0;
        const form = a => `<form class="pack-add-form act-form" data-id="${a ? esc(a.id) : ''}">
                <input type="text" name="title" placeholder="Aktivität *" required maxlength="200" value="${esc(a && a.title)}">
                <input type="text" name="duration" placeholder="Dauer (optional)" maxlength="80" value="${esc(a && a.duration)}">
                <input type="text" name="cost_info" placeholder="Kosten (optional)" maxlength="80" value="${esc(a && a.cost_info)}">
                ${hasArea ? `<input type="text" name="area" placeholder="Gegend / Stadtteil (optional)" maxlength="80" value="${esc(a && a.area)}" list="act-areas-${esc(name.replace(/\W+/g, '-'))}" aria-label="Gegend / Stadtteil">
                <datalist id="act-areas-${esc(name.replace(/\W+/g, '-'))}">${areasFor(name).map(x => `<option value="${esc(x)}">`).join('')}</datalist>` : ''}
                <textarea name="description" rows="3" placeholder="Notiz (optional)" maxlength="2000" data-fmt>${esc(a && a.description)}</textarea>
                ${ext ? `<fieldset class="act-tags"><legend>Kategorien</legend>${TAGS.map(([k, l]) => `<label class="pl-chip act-tchip" data-tag="${k}"><input type="checkbox" name="tags" value="${k}"${a && (a.tags || []).includes(k) ? ' checked' : ''}><span>${tagIc(k)}${esc(l)}</span></label>`).join('')}</fieldset>` : ''}
                <button class="f on" type="submit">${ic('check')}Speichern</button>
                <button class="f" type="button" data-act="cancel">Abbrechen</button>
            </form>`;
        const pl = planner();
        /* Konfigurator im Ablauf: dort ausgewählt (pickedDay), sonst das alte planned_day */
        const day = a => { const x = pl && pl.pickedDay ? pl.pickedDay('acts', a.id) : null; return x !== null ? x : a.planned_day && pl ? pl.dayLabel(a.planned_day) : ''; };
        const row = a => editing && editing.id === a.id ? `<li class="act-edit">${form(a)}</li>` : `
            <li class="todo-item act-item sw-row${a.done ? ' done' : ''}" data-id="${esc(a.id)}">
                <button type="button" class="tb-handle" data-list="activities" aria-label="Verschieben: ${esc(a.title)} (Pfeiltasten oder ziehen)" title="Ziehen zum Verschieben">${ic('grip')}</button>
                ${ext ? `<label class="act-done" title="Erledigt"><input type="checkbox" data-act="done" data-id="${esc(a.id)}"${a.done ? ' checked' : ''} aria-label="Erledigt: ${esc(a.title)}"><span></span></label>` : ''}
                <div class="act-main">
                    <b>${esc(a.title)}</b>
                    ${a.duration || a.cost_info || (a.tags || []).length || day(a) || (a.area && !grouped) ? `<div class="act-meta">${(a.tags || []).map(t => `<span class="pill act-tag" data-tag="${esc(t)}">${tagIc(t)}${esc(tagLabel(t))}</span>`).join('')}${a.area && !grouped ? `<span class="pill act-area">${ic('pin')}${esc(a.area)}</span>` : ''}${a.duration ? `<span class="pill">${ic('clock')}${esc(a.duration)}</span>` : ''}${a.cost_info ? `<span class="pill">${esc(a.cost_info)}</span>` : ''}${day(a) ? `<span class="pill act-day">${ic('calendar')}Im Ablauf: ${esc(day(a))}</span>` : ''}</div>` : ''}
                    ${a.description ? `<div class="act-note">${note(a.description)}</div>` : ''}
                    ${editing && editing.pick === a.id ? `<form class="act-pick" data-id="${esc(a.id)}"><select name="day" required><option value="">Tag wählen …</option>${pl.dayOptions().map(o => `<option value="${esc(o.ref)}"${o.ref === a.planned_day ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select><button class="f on" type="submit">${ic('check')}Übernehmen</button><button class="f" type="button" data-act="cancel">Abbrechen</button></form>` : ''}
                </div>
                ${ext && pl && pl.canEdit() && pl.dayOptions().length ? `<button type="button" data-act="plan" data-id="${esc(a.id)}" aria-label="In Ablauf übernehmen" title="In Ablauf übernehmen">${ic('calendarPlus')}</button>` : ''}
                <span class="sw-acts"><button type="button" class="sw-edit" data-act="edit" data-id="${esc(a.id)}" aria-label="Bearbeiten" title="Bearbeiten">${ic('pencil')}</button><button type="button" class="sw-del" data-act="del" data-id="${esc(a.id)}" aria-label="Löschen" title="Löschen">${ic('trash')}</button></span>
            </li>`;
        const adding = editing && editing.loc === name && !editing.id && !editing.pick;
        const chips = areas.length ? `<div class="act-areas" role="group" aria-label="Nach Gegend filtern">${[['', 'Alle'], ...areas.map(x => [x, x]), ...(all.some(a => !a.area) ? [['-', 'Ohne Gegend']] : [])].map(([k, l]) => `<button type="button" class="act-fchip${af === k ? ' on' : ''}" data-act-area="${esc(k)}">${k && k !== '-' ? ic('pin') : ''}${esc(l)}</button>`).join('')}</div>` : '';
        const lists = grouped
            ? TB.areaGroups(items).map(g => `<div class="area-h">${g.area ? ic('pin') : ''}${esc(g.area || 'Ohne Gegend')}<small>· ${g.items.length}</small></div><ul class="todo-list act-list">${g.items.map(row).join('')}</ul>`).join('')
            : `<ul class="todo-list act-list">${items.map(row).join('')}</ul>`;
        return chips + (items.length ? lists : (adding ? '' : `<p class="note act-empty">${all.length ? 'Keine Aktivitäten mit diesem Filter.' : 'Noch keine Aktivitäten gespeichert.'}</p>`))
            + (adding ? form(null) : `<button class="btn-action act-add" type="button" data-act="add">${ic('plus')}Aktivität hinzufügen</button>`);
    }
    const head = p => `<span class="act-num" style="--c:${esc(p.color || 'var(--p1)')}">${esc(p.num ?? '')}</span>${esc(p.name)}`;

    /* Gegenden eines Orts aus Aktivitäten und Ideenspeicher (Vorschläge im Formular) */
    function areasFor(name) {
        const other = window.TBIdeas && TBIdeas.areas ? TBIdeas.areas(name) : [];
        return [...new Set([...forLoc(name).map(a => a.area), ...other].map(x => (x || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'de'));
    }
    /* Schalter oben rechts: Ziehgriffe und Gruppierung nach Gegend (gemeinsam mit dem Ideenspeicher) */
    const toggles = () => {
        const d = TB.listDragOn && TB.listDragOn(), g = TB.listAreaOn && TB.listAreaOn();
        return `<button type="button" class="tb-tg${d ? ' on' : ''}" data-list-tg="drag" aria-pressed="${!!d}" title="Griffe zum Verschieben ein- oder ausblenden">${ic('grip')}</button>`
            + (hasArea && list.some(a => a.area) ? `<button type="button" class="tb-tg${g ? ' on' : ''}" data-list-tg="area" aria-pressed="${!!g}" title="Nach Gegend / Stadtteil gruppieren">${ic('pin')}</button>` : '');
    };
    function renderAll() {
        buildPlaces();
        document.body.classList.toggle('tb-nolistdrag', !(TB.listDragOn && TB.listDragOn()));
        const pane = document.getElementById('activities');
        if (pane) pane.innerHTML = `<div class="box">
                <div class="mh"><h2>${ic('sparkles')}Mögliche Aktivitäten</h2>${list.length ? `<span class="pl-head-acts">${toggles()}</span>` : ''}</div>
                <p class="note">Ideen pro Ort für alle Mitreisenden. Orte, die mehrfach in der Route vorkommen, teilen sich ihre Aktivitäten.${ext ? ' Mit dem Kalender-Knopf landet eine Idee direkt in einem Tag des Ablaufs.' : ''}</p>
                ${online ? '' : `<div class="tb-banner">${ic('wifiOff')}<span>Offline – du siehst den letzten Stand. Bearbeiten ist erst wieder mit Internet möglich.</span></div>`}
                ${ext && list.length ? `<div class="controls act-filter">${[['', 'Alle'], ...TAGS].map(([k, l]) => `<button type="button" class="act-fchip${filter.tag === k ? ' on' : ''}" data-act-filter="${k}" data-tag="${k}">${k ? tagIc(k) : ''}${esc(l)}</button>`).join('')}
                    <label class="act-hide"><input type="checkbox" data-act-hide${filter.hideDone ? ' checked' : ''}> Erledigte ausblenden</label>
                    <span class="act-count">${list.filter(a => a.done).length}/${list.length} erledigt</span></div>` : ''}
            </div>` + places.map(p => `<div class="box act-card">
                <div class="mh"><h2>${head(p)}</h2><small class="act-count">${forLoc(p.name).length ? `${forLoc(p.name).filter(a => a.done).length ? forLoc(p.name).filter(a => a.done).length + '/' : ''}${forLoc(p.name).length}` : ''}</small></div>
                <div data-loc="${esc(p.name)}">${body(p.name)}</div>
            </div>`).join('');
        if (modal && modal.classList.contains('open')) {
            const box = modal.querySelector('[data-loc]');
            box.innerHTML = (ideasOn() ? `<h3 class="act-sub">${ic('sparkles')}Mögliche Aktivitäten</h3>` : '') + body(box.dataset.loc);
        }
        if (window.TBTripMobile && TBTripMobile.setTile) TBTripMobile.setTile('activities', { text: `${list.length} ${list.length === 1 ? 'Aktivität' : 'Aktivitäten'}` });
        if (pane) {
            pane.querySelectorAll('[data-act-filter]').forEach(b => b.onclick = () => { filter.tag = b.dataset.actFilter; renderAll(); });
            const h = pane.querySelector('[data-act-hide]');
            if (h) h.onchange = () => { filter.hideDone = h.checked; renderAll(); };
        }
        /* Ablauf zeigt die Ideen je Ort mit an */
        document.dispatchEvent(new CustomEvent('tb:activities'));
    }
    /* Ort umbenannt (Etappen): Aktivitäten hängen am Ortsnamen und ziehen mit */
    async function renameLocation(from, to) {
        if (!tripId || !from || !to || from === to || !list.some(a => a.location_name === from)) return;
        list.forEach(a => { if (a.location_name === from) a.location_name = to; });
        renderAll();
        try { await q(TB.sb.from('travelbase_activities').update({ location_name: to }).eq('trip_id', tripId).eq('location_name', from)); TB.cacheSet(cacheKey, list); }
        catch (e) { alert('⚠️ Aktivitäten konnten nicht mit umbenannt werden: ' + TB.errorText(e)); load(); }
    }
    /* Ideen eines Orts (nicht erledigt, noch keinem Tag zugeordnet) für den Ablauf */
    const ideas = name => list.filter(a => a.location_name === name && !a.done && !a.planned_day);

    /* Klicks und Formulare überall (Seite + Modal) über Delegation */
    function onClick(e) {
        const fa = e.target.closest('[data-act-area]');
        if (fa) { const box = fa.closest('[data-loc]'); if (box) { areaFilter[box.dataset.loc] = fa.dataset.actArea; renderAll(); } return; }
        const b = e.target.closest('[data-act]'), box = e.target.closest('[data-loc]');
        if (!b || !box) return;
        const loc = box.dataset.loc, act = b.dataset.act, a = list.find(x => x.id === b.dataset.id);
        if (act === 'cancel') { editing = null; renderAll(); return; }
        if (!editable()) { if (act === 'done') b.checked = !b.checked; return; }
        if (act === 'done' && a) {
            a.done = b.checked;
            write(() => q(TB.sb.from('travelbase_activities').update({ done: a.done }).eq('id', a.id)));
            return;
        }
        if (act === 'plan' && a) { editing = { loc, pick: a.id }; renderAll(); return; }
        if (act === 'add') { editing = { loc }; renderAll(); focusForm(box); }
        else if (act === 'edit' && a) { editing = { loc, id: a.id }; renderAll(); focusForm(box); }
        else if (act === 'del' && a && confirm(`„${a.title}“ löschen?`)) {
            list = list.filter(x => x !== a);
            write(() => q(TB.sb.from('travelbase_activities').delete().eq('id', a.id)));
        }
    }
    /* Seite und Modal zeigen das Formular beide; Fokus dorthin, wo geklickt wurde */
    function focusForm(box) {
        const scope = modal && modal.contains(box) ? modal : document.getElementById('activities');
        const i = scope && scope.querySelector(`[data-loc="${CSS.escape(box.dataset.loc)}"] .act-form input`);
        if (i) i.focus();
    }
    /* „In Ablauf übernehmen“: Tag wählen → Titel als Pille in den Tag (Planner speichert den Ablauf) und planned_day merken */
    async function onPick(f) {
        const a = list.find(x => x.id === f.dataset.id), ref = f.elements.day.value, pl = planner();
        if (!a || !ref || !pl || !editable()) return;
        editing = null;
        /* Konfigurator: Aktivität im Tag auswählen (ID), planned_day bleibt unberührt */
        const cfg = pl.cfgOn && pl.cfgOn();
        const got = await pl.addToDay(ref, cfg ? { act: a.id } : a.title);
        if (!got || cfg) { renderAll(); return; }
        /* Etappen-Tag ohne Eintrag: der Planer legt ihn an und gibt die echte Referenz zurück */
        const real = typeof got === 'string' ? got : ref;
        a.planned_day = real;
        write(() => q(TB.sb.from('travelbase_activities').update({ planned_day: real }).eq('id', a.id)));
    }
    function onSubmit(e) {
        const pick = e.target.closest('.act-pick');
        if (pick) { e.preventDefault(); onPick(pick); return; }
        const f = e.target.closest('.act-form');
        if (!f) return;
        e.preventDefault();
        if (!editable()) return;
        const loc = f.closest('[data-loc]').dataset.loc, val = n => f.elements[n].value.trim() || null;
        const fields = { title: val('title'), description: val('description'), duration: val('duration'), cost_info: val('cost_info') };
        if (ext) fields.tags = [...f.querySelectorAll('[name=tags]:checked')].map(x => x.value);
        if (hasArea && f.elements.area) fields.area = val('area') ? val('area').slice(0, 80) : null;
        if (!fields.title) return alert('Bitte einen Titel eingeben!');
        const id = f.dataset.id;
        editing = null;
        if (id) {
            const a = list.find(x => x.id === id);
            Object.assign(a, fields);
            write(() => q(TB.sb.from('travelbase_activities').update(fields).eq('id', id)));
        } else {
            const sort_order = forLoc(loc).reduce((m, x) => Math.max(m, x.sort_order || 0), -1) + 1;
            write(async () => list.push(await q(TB.sb.from('travelbase_activities').insert({ trip_id: tripId, location_name: loc, sort_order, ...fields }).select(sel()).single())));
        }
    }

    /* Reihenfolge per Griff (wie im Ideenspeicher): items = Zeilen der Gruppe in Bildschirm-Reihenfolge */
    async function move(loc, items, from, to) {
        const ids = items.map(li => li.dataset.id), [x] = ids.splice(from, 1);
        ids.splice(to, 0, x);
        const next = TB.reorderIds(forLoc(loc).map(a => a.id), ids), changed = [];
        next.forEach((id, i) => { const a = list.find(y => y.id === id); if (a && a.sort_order !== i) { a.sort_order = i; changed.push([id, i]); } });
        list = [...list.filter(a => a.location_name !== loc), ...next.map(id => list.find(a => a.id === id))];
        renderAll();
        if (!changed.length) return;
        try { await TB.saveOrder('activities', tripId, next, changed); TB.cacheSet(cacheKey, list); }
        catch (e) { alert('⚠️ Reihenfolge nicht gespeichert: ' + TB.errorText(e)); load(); }
    }
    const rowsOf = g => [...g.closest('ul').children].filter(li => li.querySelector(':scope > .tb-handle'));
    function onPointer(e) {
        const g = e.target.closest && e.target.closest('.tb-handle[data-list="activities"]');
        if (!g || e.button > 0 || !TB.listDragOn() || g.closest('.act-modal')) return;
        if (!editable()) { e.preventDefault(); return; }
        const loc = g.closest('[data-loc]').dataset.loc, items = rowsOf(g);
        TB.dragSort(e, g, items, (from, to) => move(loc, items, from, to));
    }
    function onKey(e) {
        const g = e.target.closest && e.target.closest('.tb-handle[data-list="activities"]');
        if (!g || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || !TB.listDragOn()) return;
        e.preventDefault();
        if (!editable()) return;
        const items = rowsOf(g), from = items.indexOf(g.closest('li')), to = Math.max(0, Math.min(items.length - 1, from + (e.key === 'ArrowUp' ? -1 : 1)));
        if (to !== from) move(g.closest('[data-loc]').dataset.loc, items, from, to).then(() => { const h = document.querySelector(`#activities li[data-id="${CSS.escape(items[from].dataset.id)}"] .tb-handle`); if (h) h.focus(); });
    }

    /* Expanding Modal: wächst aus dem angetippten Routen-Punkt heraus und fällt beim Schließen dorthin zurück.
       Derselbe Punkt sitzt im Modal immer auf gleicher Höhe direkt unter der Kopfleiste, in der Spalte der Routen-Punkte,
       und schließt es wieder (ebenso ESC und Klick daneben). Ohne Ursprungs-Punkt öffnet es mittig. */
    const ideasOn = () => !!(window.TBIdeas && TBIdeas.ready);
    const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
    let origin = null, from0 = null, closing = false;
    /* o.all: alle Abschnitte zeigen, unabhängig von „Anzeigen bei“ der Etappe (Glühbirne im Etappenplaner) */
    function open(name, num, from, o) {
        if (!modal) {
            modal = document.createElement('div');
            modal.className = 'act-modal';
            modal.innerHTML = `<div class="act-panel" role="dialog" aria-modal="true" aria-labelledby="actModalTitle">
                <div class="act-head"><button type="button" class="act-dot" aria-label="Schließen"></button><h2 id="actModalTitle"></h2></div>
                <div data-loc=""></div><div data-iloc=""></div></div>`;
            modal.onclick = e => { if (e.target === modal || e.target.closest('.act-dot')) close(); };
            /* seitlich wischen (links oder rechts) schließt; senkrechtes Scrollen in der Liste bleibt unberührt */
            let t0 = null;
            modal.addEventListener('touchstart', e => { const t = e.touches[0]; t0 = e.touches.length === 1 ? { x: t.clientX, y: t.clientY } : null; }, { passive: true });
            modal.addEventListener('touchend', e => {
                const t = e.changedTouches[0];
                if (t0 && Math.abs(t.clientX - t0.x) > 70 && Math.abs(t.clientX - t0.x) > 2 * Math.abs(t.clientY - t0.y)) close();
                t0 = null;
            }, { passive: true });
            document.body.appendChild(modal);
        }
        const p = places.find(x => x.name === name) || { name, num };
        const panel = modal.querySelector('.act-panel'), dot = modal.querySelector('.act-dot');
        dot.textContent = num ?? '';
        dot.style.setProperty('--c', p.color || 'var(--p1)');
        modal.querySelector('h2').textContent = name;
        modal.querySelector('[data-loc]').dataset.loc = p.name;
        /* Ideenspeicher (shared/ideas.js) als zweiter Abschnitt darunter */
        const il = modal.querySelector('[data-iloc]');
        modal.dataset.all = o && o.all ? '1' : '';
        il.dataset.iloc = p.name; il.innerHTML = '';
        if (ideasOn()) TBIdeas.refresh();
        editing = null;
        /* Ursprung nur, wenn sichtbar (z. B. nicht im gerade geschlossenen Etappen-Sheet) */
        origin = from && from.getBoundingClientRect().width ? from : null;
        panel.removeAttribute('style');
        from0 = null;
        if (origin) {
            const r = origin.getBoundingClientRect(), hd = document.querySelector('.sticky-header');
            from0 = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
            panel.style.top = ((hd ? hd.getBoundingClientRect().bottom : 0) + 8) + 'px';
            panel.style.setProperty('--dx', (r.left - 8) + 'px');
        }
        /* eigener Verlaufseintrag: Zurück (Geste/Taste) schließt nur das Fenster und bleibt in der Route (tbView bleibt erhalten) */
        if (!(history.state && history.state.tbActModal)) history.pushState({ ...(history.state || {}), tbActModal: true }, '', location.href);
        modal.classList.add('open');
        renderAll();
        animate(false);
        dot.focus({ preventScroll: true });
    }
    /* Kreis um den Punkt öffnet sich bzw. schließt sich wieder */
    function animate(back) {
        const panel = modal.querySelector('.act-panel'), dot = modal.querySelector('.act-dot');
        const pr = panel.getBoundingClientRect(), dr = dot.getBoundingClientRect();
        /* Kreis-Mitte: angetippter Routen-Punkt, sonst der Punkt im Modal */
        const c = from0 || { x: dr.left + dr.width / 2, y: dr.top + dr.height / 2 }, cx = c.x - pr.left, cy = c.y - pr.top;
        const R = Math.hypot(Math.max(cx, pr.width - cx), Math.max(cy, pr.height - cy));
        const frames = [{ clipPath: `circle(${dr.width / 2}px at ${cx}px ${cy}px)` }, { clipPath: `circle(${R}px at ${cx}px ${cy}px)` }];
        const opt = { duration: reduced() ? 0 : back ? 260 : 380, easing: back ? 'cubic-bezier(.4,0,1,1)' : 'cubic-bezier(.2,.8,.2,1)', fill: 'both' };
        modal.animate([{ backgroundColor: 'rgba(0,0,0,0)' }, { backgroundColor: 'rgba(0,0,0,.32)' }], { ...opt, direction: back ? 'reverse' : 'normal' });
        return panel.animate(back ? frames.reverse() : frames, opt).finished;
    }
    async function close(fromPop) {
        if (!modal || !modal.classList.contains('open') || closing) return;
        /* Schließen per Punkt/ESC/Wischen: den eigenen Verlaufseintrag zurücknehmen, popstate schließt dann */
        if (fromPop !== true && history.state && history.state.tbActModal) { history.back(); return; }
        closing = true;
        try { await animate(true); } catch (e) {}
        modal.classList.remove('open');
        modal.getAnimations({ subtree: true }).forEach(x => x.cancel());
        closing = false;
        editing = null;
        renderAll();
        /* Route wurde inzwischen neu gezeichnet: den Punkt desselben Orts wieder fokussieren */
        const back = origin && document.querySelector(`#tripRoute .m-num[data-num="${CSS.escape(origin.dataset.num || '')}"][data-loc="${CSS.escape(origin.dataset.loc || '')}"]`);
        if (back) back.focus({ preventScroll: true });
    }

    let stopsIn = [];
    /* Orte = Etappen; Orte mit gespeicherten Aktivitäten, die nicht (mehr) dazugehören, bleiben darunter sichtbar.
       Wird bei jedem Rendern neu berechnet, weil die Aktivitäten erst nach den Etappen geladen werden. */
    function buildPlaces() {
        const seen = new Set();
        /* hide: Etappe mit „nicht bei den möglichen Aktivitäten“ – bleibt sichtbar, sobald sie Aktivitäten hat (Einträge haben Vorrang vor dem Häkchen) */
        places = stopsIn.filter(s => s.name && !seen.has(s.name) && seen.add(s.name) && (!s.hide || forLoc(s.name).length));
        list.forEach(a => { if (a.location_name && !seen.has(a.location_name)) { seen.add(a.location_name); places.push({ name: a.location_name }); } });
    }
    /* Alte Ortsnamen (z. B. „3. Udon Thani“, „Bangkok Stadtzentrum“, „Chiang Mai (Altstadt)“) eindeutig einer Etappe zuordnen und dort eintragen */
    const norm = x => String(x || '').toLowerCase().replace(/^\s*\d+\.\s*/, '').replace(/\(.*?\)/g, ' ').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
    function stopFor(loc) {
        const n = norm(loc);
        if (!n) return null;
        const hits = stopsIn.filter(s => s.name && s.name !== loc).map(s => ({ s, m: norm(s.name) }))
            .filter(({ m }) => m && (m === n || n.startsWith(m + ' ') || m.startsWith(n + ' ')));
        if (!hits.length) return null;
        hits.sort((a, b) => b.m.length - a.m.length);
        const best = hits.filter(h => h.m === hits[0].m).map(h => h.s.name);
        return new Set(best).size === 1 ? best[0] : null;
    }
    let fixing = false;
    const tried = new Set();
    async function reattach() {
        if (fixing || !online || !navigator.onLine || !tripId || !stopsIn.length) return;
        const names = new Set(stopsIn.map(s => s.name));
        const moves = [...new Set(list.map(a => a.location_name).filter(l => l && !names.has(l) && !tried.has(l)))].map(l => [l, stopFor(l)]).filter(([, t]) => t);
        if (!moves.length) return;
        fixing = true;
        try {
            for (const [from, to] of moves) {
                tried.add(from);
                /* still: ohne Schreibrecht (z. B. Gäste) bleibt der alte Name einfach als eigener Ort sichtbar */
                try { const r = await q(TB.withTimeout(TB.sb.from('travelbase_activities').update({ location_name: to }).eq('trip_id', tripId).eq('location_name', from).select('id'), 10000)); if (!r || !r.length) continue; }
                catch (e) { continue; }
                list.forEach(a => { if (a.location_name === from) a.location_name = to; });
            }
            TB.cacheSet(cacheKey, list);
        } finally { fixing = false; }
        renderAll();
    }
    function setStops(stops) {
        stopsIn = stops || [];
        if (tripId) { renderAll(); reattach(); }
    }
    function init(o) {
        if (tripId || !o || !o.tripId || !window.TB || !TB.sb) return;
        tripId = o.tripId;
        cacheKey = `lists_${o.slug}_activities`;
        setStops(o.stops);
        document.addEventListener('click', onClick);
        document.addEventListener('submit', onSubmit);
        document.addEventListener('pointerdown', onPointer);
        document.addEventListener('keydown', onKey);
        document.addEventListener('keydown', e => { if (e.key === 'Escape' && modal && modal.classList.contains('open')) { e.stopPropagation(); close(); } }, true);
        /* Zurück-Geste/-Taste (Android, Browser) schließt das Modal mit */
        window.addEventListener('popstate', () => close(true));
        window.TBActivities.ready = true;
        renderAll();
        load();
    }

    /* neue Aktivität anlegen (Konfigurator im Ablauf); gibt den Eintrag zurück oder null */
    async function create(loc, fields) {
        if (!tripId || !loc || !fields || !fields.title || !editable()) return null;
        const sort_order = forLoc(loc).reduce((m, x) => Math.max(m, x.sort_order || 0), -1) + 1;
        try {
            const a = await q(TB.sb.from('travelbase_activities').insert({ trip_id: tripId, location_name: loc, sort_order, ...fields }).select(sel()).single());
            list.push(a); TB.cacheSet(cacheKey, list); renderAll();
            return a;
        } catch (e) { alert('⚠️ Speichern fehlgeschlagen: ' + TB.errorText(e)); return null; }
    }

    window.TBActivities = { init, open, close, setStops, renameLocation, ideas, create, refresh: () => { if (tripId) renderAll(); }, byId: id => list.find(a => a.id === id), forLocation: name => forLoc(name), areas: name => forLoc(name).map(a => a.area).filter(Boolean), ready: false };
})();
