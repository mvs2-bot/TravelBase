/* TravelBase – Ideenspeicher pro Ort (Supabase-Tabelle travelbase_ideas)
   Wie die möglichen Aktivitäten (shared/activities.js), aber für alles Mögliche: Unterkunft, Transport, Aktivität, Essen, Sonstiges.
   - Unterseite #ideas: eine Card pro Ort in Routen-Reihenfolge (Orte = Etappen, erneute Besuche teilen sich die Ideen)
   - Im Aktivitäten-Fenster der Route (TBActivities.open) als zweiter Abschnitt: jedes Element mit data-iloc="<Ort>" wird befüllt
   - Verknüpfung über trip_id + location_name; nur admin/member (Gäste sehen den Bereich nicht, RLS sichert ab)
   Aufruf: TBIdeas.init({ tripId, slug, role, stops: [{ num, name, color, hide }] }), danach setStops(stops) / renameLocation(alt, neu). */
(function () {
    'use strict';
    const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const ic = n => window.tbIcon ? tbIcon(n) : '';
    const FIELDS = 'id, location_name, kind, title, note, url, done, sort_order';
    /* Arten (Schlüssel werden gespeichert, Texte nur angezeigt); Farbe über data-tag wie bei den Aktivitäten */
    const KINDS = [['accommodation', 'Unterkunft', 'bed', 'food'], ['transport', 'Transport', 'bus', 'rain'], ['activity', 'Aktivität', 'sparkles', 'outdoor'], ['food', 'Essen', 'utensils', 'culture'], ['other', 'Sonstiges', 'bulb', 'half']];
    const kind = k => KINDS.find(x => x[0] === k) || KINDS[4];
    let tripId = null, cacheKey = '', list = [], online = false, editing = null, filter = '', stopsIn = [], places = [];

    const q = async p => { const { data, error } = await p; if (error) throw error; return data; };
    const forLoc = name => list.filter(a => a.location_name === name);
    const safeUrl = u => window.TB && TB.safeUrl ? TB.safeUrl(u) : (/^https?:\/\//i.test(u || '') ? u : '');

    async function load() {
        try {
            list = await q(TB.withTimeout(TB.sb.from('travelbase_ideas').select(FIELDS).eq('trip_id', tripId).order('sort_order').order('created_at'), 15000));
            TB.cacheSet(cacheKey, list);
            online = true;
        } catch (e) {
            list = TB.cacheGet(cacheKey) || [];
            online = false;
            if (!TB.isNetErr(e)) console.error('Ideenspeicher laden', e);
        }
        render();
    }
    function editable() {
        if (online && navigator.onLine) return true;
        alert('📴 Offline – der Ideenspeicher kann gerade nicht bearbeitet werden. Bitte später erneut versuchen.');
        return false;
    }
    async function write(fn) {
        try { await fn(); TB.cacheSet(cacheKey, list); render(); }
        catch (e) { alert('⚠️ Speichern fehlgeschlagen: ' + TB.errorText(e)); await load(); }
    }

    /* Inhalt eines Orts: Liste + Formular (neu oder bearbeiten) */
    function body(name) {
        const items = forLoc(name).filter(a => !filter || a.kind === filter);
        const form = a => `<form class="pack-add-form idea-form" data-id="${a ? esc(a.id) : ''}">
                <input type="text" name="title" placeholder="Idee *" required maxlength="200" value="${esc(a && a.title)}">
                <select name="kind" aria-label="Art">${KINDS.map(([k, l]) => `<option value="${k}"${(a ? a.kind : 'other') === k ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>
                <input type="text" inputmode="url" name="url" placeholder="Link (optional)" maxlength="1000" value="${esc(a && a.url)}">
                <textarea name="note" rows="2" placeholder="Notiz (optional)" maxlength="2000">${esc(a && a.note)}</textarea>
                <button class="f on" type="submit">${ic('check')}Speichern</button>
                <button class="f" type="button" data-idea="cancel">Abbrechen</button>
            </form>`;
        /* im möglichen Ablauf ausgewählt (Konfigurator, shared/planner.js) */
        const day = a => window.TBPlanner && TBPlanner.ready && TBPlanner.pickedDay ? TBPlanner.pickedDay('ideas', a.id) || '' : '';
        const row = a => {
            if (editing && editing.id === a.id) return `<li class="act-edit">${form(a)}</li>`;
            const [, l, i, t] = kind(a.kind), u = safeUrl(a.url);
            return `<li class="todo-item act-item sw-row${a.done ? ' done' : ''}">
                <label class="act-done" title="Erledigt"><input type="checkbox" data-idea="done" data-id="${esc(a.id)}"${a.done ? ' checked' : ''} aria-label="Erledigt: ${esc(a.title)}"><span></span></label>
                <div class="act-main">
                    <b>${esc(a.title)}</b>
                    <div class="act-meta"><span class="pill act-tag" data-tag="${t}">${ic(i)}${esc(l)}</span>${day(a) ? `<span class="pill act-day">${ic('calendar')}Im Ablauf: ${esc(day(a))}</span>` : ''}</div>
                    ${a.note ? `<p>${esc(a.note)}</p>` : ''}
                </div>
                ${u ? `<a class="idea-link" href="${esc(u)}" target="_blank" rel="noopener noreferrer" aria-label="Link öffnen" title="Link öffnen">${ic('external')}</a>` : ''}
                <span class="sw-acts"><button type="button" class="sw-edit" data-idea="edit" data-id="${esc(a.id)}" aria-label="Bearbeiten" title="Bearbeiten">${ic('pencil')}</button><button type="button" class="sw-del" data-idea="del" data-id="${esc(a.id)}" aria-label="Löschen" title="Löschen">${ic('trash')}</button></span>
            </li>`;
        };
        const adding = editing && editing.loc === name && !editing.id;
        return (items.length ? `<ul class="todo-list act-list">${items.map(row).join('')}</ul>` : (adding ? '' : `<p class="note act-empty">${forLoc(name).length ? 'Keine Ideen dieser Art.' : 'Noch keine Ideen gespeichert.'}</p>`))
            + (adding ? form(null) : `<button class="btn-action act-add" type="button" data-idea="add">${ic('plus')}Idee hinzufügen</button>`);
    }
    const head = p => `<span class="act-num" style="--c:${esc(p.color || 'var(--p1)')}">${esc(p.num ?? '')}</span>${esc(p.name)}`;

    /* Orte = Etappen; Orte mit gespeicherten Ideen, die nicht (mehr) dazugehören, bleiben darunter sichtbar */
    function buildPlaces() {
        const seen = new Set();
        /* hide: Etappe mit „nicht im Ideenspeicher“ (places[k].noIdeas) – bleibt sichtbar, sobald sie Ideen hat (Einträge haben Vorrang vor dem Häkchen) */
        places = stopsIn.filter(s => s.name && !seen.has(s.name) && seen.add(s.name) && (!s.hide || forLoc(s.name).length));
        list.forEach(a => { if (a.location_name && !seen.has(a.location_name)) { seen.add(a.location_name); places.push({ name: a.location_name }); } });
    }
    function render() {
        if (!tripId) return;
        buildPlaces();
        const pane = document.getElementById('ideas');
        if (pane) pane.innerHTML = `<div class="box">
                <h2>${ic('bulb')}Ideenspeicher</h2>
                <p class="note">Alles, was euch je Ort einfällt: Unterkünfte, Transporte, Aktivitäten, Essen oder Sonstiges. Orte, die mehrfach in der Route vorkommen, teilen sich ihre Ideen.</p>
                ${online ? '' : `<div class="tb-banner">${ic('wifiOff')}<span>Offline – du siehst den letzten Stand. Bearbeiten ist erst wieder mit Internet möglich.</span></div>`}
                ${list.length ? `<div class="controls act-filter">${[['', 'Alle'], ...KINDS].map(([k, l, i, t]) => `<button type="button" class="act-fchip${filter === k ? ' on' : ''}" data-idea-filter="${k}"${t ? ` data-tag="${t}"` : ''}>${i ? ic(i) : ''}${esc(l)}</button>`).join('')}
                    <span class="act-count">${list.length} ${list.length === 1 ? 'Idee' : 'Ideen'}</span></div>` : ''}
            </div>` + places.map(p => `<div class="box act-card">
                <div class="mh"><h2>${head(p)}</h2><small class="act-count">${forLoc(p.name).length || ''}</small></div>
                <div data-iloc="${esc(p.name)}">${body(p.name)}</div>
            </div>`).join('');
        /* Abschnitt im Aktivitäten-Fenster der Route */
        const hidden = new Set(stopsIn.filter(x => x.hide && !forLoc(x.name).length).map(x => x.name));
        document.querySelectorAll('.act-modal [data-iloc]').forEach(b => { b.innerHTML = hidden.has(b.dataset.iloc) && !b.closest('.act-modal').dataset.all ? '' : `<h3 class="idea-sub">${ic('bulb')}Ideenspeicher</h3>` + body(b.dataset.iloc); });
        if (pane) pane.querySelectorAll('[data-idea-filter]').forEach(b => b.onclick = () => { filter = b.dataset.ideaFilter; render(); });
        /* der Ablauf zeigt die Zahl der Ideen je Tag */
        document.dispatchEvent(new CustomEvent('tb:ideas'));
        if (window.TBTripMobile && TBTripMobile.setTile) TBTripMobile.setTile('ideas', { text: list.length ? `${list.length} ${list.length === 1 ? 'Idee' : 'Ideen'}` : 'Noch leer' });
    }

    /* Klicks und Formulare überall (Seite + Fenster) über Delegation */
    function onClick(e) {
        const b = e.target.closest('[data-idea]'), box = e.target.closest('[data-iloc]');
        if (!b || !box) return;
        const loc = box.dataset.iloc, act = b.dataset.idea, a = list.find(x => x.id === b.dataset.id);
        if (act === 'cancel') { editing = null; render(); return; }
        if (!editable()) { if (act === 'done') b.checked = !b.checked; return; }
        if (act === 'done' && a) {
            a.done = b.checked;
            write(() => q(TB.sb.from('travelbase_ideas').update({ done: a.done }).eq('id', a.id)));
        } else if (act === 'add') { editing = { loc }; render(); focusForm(box); }
        else if (act === 'edit' && a) { editing = { loc, id: a.id }; render(); focusForm(box); }
        else if (act === 'del' && a && confirm(`„${a.title}“ löschen?`)) {
            list = list.filter(x => x !== a);
            write(() => q(TB.sb.from('travelbase_ideas').delete().eq('id', a.id)));
        }
    }
    /* Seite und Fenster zeigen das Formular beide; Fokus dorthin, wo geklickt wurde */
    function focusForm(box) {
        const modal = box.closest('.act-modal'), scope = modal || document.getElementById('ideas');
        const i = scope && scope.querySelector(`[data-iloc="${CSS.escape(box.dataset.iloc)}"] .idea-form input`);
        if (i) i.focus();
    }
    function onSubmit(e) {
        const f = e.target.closest('.idea-form');
        if (!f) return;
        e.preventDefault();
        if (!editable()) return;
        const loc = f.closest('[data-iloc]').dataset.iloc, val = n => f.elements[n].value.trim() || null;
        let url = val('url');
        if (url && !/^https?:\/\//i.test(url)) url = 'https://' + url;
        const fields = { title: val('title'), kind: f.elements.kind.value, note: val('note'), url };
        if (!fields.title) return alert('Bitte einen Titel eingeben!');
        const id = f.dataset.id;
        editing = null;
        if (id) {
            Object.assign(list.find(x => x.id === id), fields);
            write(() => q(TB.sb.from('travelbase_ideas').update(fields).eq('id', id)));
        } else {
            const sort_order = forLoc(loc).reduce((m, x) => Math.max(m, x.sort_order || 0), -1) + 1;
            write(async () => list.push(await q(TB.sb.from('travelbase_ideas').insert({ trip_id: tripId, location_name: loc, sort_order, ...fields }).select(FIELDS).single())));
        }
    }

    /* Ort umbenannt (Etappen): Ideen hängen am Ortsnamen und ziehen mit */
    async function renameLocation(from, to) {
        if (!tripId || !from || !to || from === to || !list.some(a => a.location_name === from)) return;
        list.forEach(a => { if (a.location_name === from) a.location_name = to; });
        render();
        try { await q(TB.sb.from('travelbase_ideas').update({ location_name: to }).eq('trip_id', tripId).eq('location_name', from)); TB.cacheSet(cacheKey, list); }
        catch (e) { alert('⚠️ Ideen konnten nicht mit umbenannt werden: ' + TB.errorText(e)); load(); }
    }
    function setStops(stops) {
        stopsIn = stops || [];
        render();
    }
    function init(o) {
        if (tripId || !o || !o.tripId || !window.TB || !TB.sb) return;
        if (o.role !== 'admin' && o.role !== 'member') {
            /* Gäste: kein Ideenspeicher (Menüpunkt entfernen) */
            document.querySelectorAll('.pop-btn[data-t="ideas"], #ideas').forEach(x => x.remove());
            return;
        }
        tripId = o.tripId;
        cacheKey = `lists_${o.slug}_ideas`;
        stopsIn = o.stops || [];
        document.addEventListener('click', onClick);
        document.addEventListener('submit', onSubmit);
        window.TBIdeas.ready = true;
        render();
        load();
    }

    /* neue Idee anlegen (Konfigurator im Ablauf); gibt den Eintrag zurück oder null */
    async function create(loc, fields) {
        if (!tripId || !loc || !fields || !fields.title || !editable()) return null;
        const sort_order = forLoc(loc).reduce((m, x) => Math.max(m, x.sort_order || 0), -1) + 1;
        try {
            const a = await q(TB.sb.from('travelbase_ideas').insert({ trip_id: tripId, location_name: loc, sort_order, kind: 'other', ...fields }).select(FIELDS).single());
            list.push(a); TB.cacheSet(cacheKey, list); render();
            return a;
        } catch (e) { alert('⚠️ Speichern fehlgeschlagen: ' + TB.errorText(e)); return null; }
    }

    window.TBIdeas = {
        init, setStops, renameLocation, create, refresh: () => render(), forLocation: name => forLoc(name), byId: id => list.find(a => a.id === id),
        kinds: KINDS.map(k => [k[0], k[1]]), kindIcon: k => kind(k)[2], ready: false
    };
})();
