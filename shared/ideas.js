/* TravelBase – Ideenspeicher pro Ort (Supabase-Tabelle travelbase_ideas; enthält seit Dezember 2026 auch die früheren „Möglichen Aktivitäten“)
   - Unterseite #ideas: eine Card pro Ort in Routen-Reihenfolge (Orte = Etappen, erneute Besuche teilen sich die Einträge)
   - Fenster aus der Route (Nummer am Handy, Glühbirne im Etappenplaner): dieselbe Liste eines Orts (open(name, num, el, { all }))
   - Kategorie (kind, genau eine) + Unterkategorien (tags, beliebig viele, nur die der Kategorie, CATS unten),
     Filter in zwei Stufen (Kategorie, darunter ihre Unterkategorien) mit Anzahl, „Erledigte ausblenden“
   - Felder: Titel (Pflicht), Notiz (Formatierung über TB.fmt / textarea[data-fmt]), Gegend (area), Dauer, Kosten, Link, erledigt
   - Gegend als Pille, sortiert (Schalter Stecknadel, tb_list_area) bzw. filtert je Ort, Ziehgriffe (tb_list_drag), TB.saveOrder('ideas', …),
     Schalter Etikett sortiert je Ort nach Kategorie und darin nach erster Unterkategorie (tb_list_cat, nur Anzeige, Vorgabe aus, keine Überschriften)
   - Zeile: Farbstreifen der Kategorie, Pillen Kategorie + Unterkategorien + Gegend (breit neben dem Titel, schmal darunter), Dauer/Kosten dezent, Notiz ganz
   - Zu Etappe springen: Leiste oben (bis 1099 px, Fenster mit allen Etappen) bzw. Etappen-Liste links (ab 1100 px); Orte einklappbar, „Leere ausblenden“ (tb_list_empty)
   - „In Ablauf übernehmen“ (Kalender-Knopf, braucht shared/planner.js): im Konfigurator Auswahl am Tag ({ idea: ID }),
     sonst Titel als Pille im Tag und planned_day = "<planId>:<Zeilen-ID>"
   - Kopieren/Verschieben zu einer anderen Etappe (Knopf in den Aktionen, Formular .act-move, onMove)
   - Verknüpfung über trip_id + location_name; nur admin/member (Gäste sehen den Bereich nicht, RLS sichert ab)
   Aufruf: TBIdeas.init({ tripId, slug, role, stops: [{ num, name, color, hide }] }), danach setStops(stops) / renameLocation(alt, neu). */
(function () {
    'use strict';
    const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const ic = n => window.tbIcon ? tbIcon(n) : '';
    const BASE = 'id, location_name, kind, title, note, url, done, sort_order, area, created_by, created_at, updated_by, updated_at';
    const EXT = ', duration, cost_info, planned_day, tags';
    /* Kategorien mit Unterkategorien (Schlüssel werden gespeichert, Texte nur angezeigt); neue Unterkategorie = Eintrag ergänzen */
    const CATS = [
        ['activity', 'Aktivität', 'sparkles', [['outdoor', 'Outdoor/Natur'], ['sport', 'Sport'], ['water', 'Wasser'], ['tour', 'Tour/Ausflug'], ['course', 'Kurs/Workshop'], ['wellness', 'Wellness'], ['rain', 'Schlechtwetter'], ['half', 'Halbtags'], ['full', 'Ganztags'], ['spontan', 'Spontan'], ['stroll', 'Bummeln']]],
        ['sight', 'Sehenswürdigkeit', 'building', [['temple', 'Tempel/Religiös'], ['museum', 'Museum'], ['viewpoint', 'Aussichtspunkt'], ['oldtown', 'Altstadt/Architektur'], ['park', 'Park/Natur'], ['market', 'Markt'], ['rain', 'Schlechtwetter']]],
        ['food', 'Kulinarik', 'utensils', [['breakfast', 'Frühstück'], ['brunch', 'Brunch'], ['lunch', 'Lunch'], ['dinner', 'Dinner'], ['veggie', 'Veggie'], ['vegan', 'Vegan'], ['restaurant', 'Restaurant'], ['streetfood', 'Streetfood'], ['cafe', 'Café'], ['bar', 'Bar/Rooftop'], ['local', 'Spezialität']]],
        ['accommodation', 'Unterkunft', 'bed', [['hotel', 'Hotel'], ['hostel', 'Hostel'], ['apartment', 'Ferienwohnung'], ['resort', 'Resort'], ['special', 'Besonders']]],
        ['transport', 'Transport', 'bus', [['flight', 'Flug'], ['train', 'Zug'], ['bus', 'Bus'], ['ferry', 'Fähre'], ['car', 'Mietwagen'], ['transfer', 'Transfer']]],
        ['other', 'Sonstiges', 'bulb', [['shopping', 'Einkaufen'], ['nightlife', 'Nachtleben'], ['practical', 'Praktisches']]]
    ];
    const cat = k => CATS.find(x => x[0] === k) || CATS[5];
    const subsOf = k => cat(k)[3];
    const subLabel = (k, t) => (subsOf(k).find(s => s[0] === t) || [t, t])[1];
    /* nur Unterkategorien, die zur Kategorie passen */
    const fitTags = (k, tags) => (tags || []).filter(t => subsOf(k).some(s => s[0] === t));
    /* Schalter „Nach Kategorie sortieren“ (tb_list_cat): CATS-Reihenfolge, darin nach erster Unterkategorie (Reihenfolge wie im Formular, ohne zuletzt), sonst gespeicherte Reihenfolge */
    const catOn = () => TB.pref ? TB.pref('tb_list_cat', false) : false;
    const emptyOff = () => TB.pref ? TB.pref('tb_list_empty', false) : false;
    const subIdx = (k, t) => { const i = subsOf(k).findIndex(s => s[0] === t); return i < 0 ? 1e6 : i; };
    const firstTag = (k, tags) => fitTags(k, tags).sort((x, y) => subIdx(k, x) - subIdx(k, y))[0] || '';
    const catRank = k => { const i = CATS.findIndex(x => x[0] === k); return i < 0 ? CATS.length : i; };
    const sortKey = a => { const k = cat(a.kind)[0], t = firstTag(k, a.tags); return catRank(k) * 2e6 + (t ? subIdx(k, t) : 1e6); };
    const byCat = xs => catOn() ? xs.map((a, i) => [a, i, sortKey(a)]).sort((x, y) => x[2] - y[2] || x[1] - y[1]).map(x => x[0]) : xs;
    /* eingeklappte Orte (nur für diese Sitzung) */
    const foldLoc = new Set();

    let tripId = null, cacheKey = '', list = [], online = false, editing = null, stopsIn = [], places = [], ext = true, modal = null;
    let filter = { cat: '', sub: '', hideDone: false };
    /* Rolle „Mitreisend“: alle Ideen sehen und neue anlegen, ändern/löschen/verschieben nur eigene (created_by, RLS) */
    let trav = false, uid = null;
    const own = a => !trav || (!!a && a.created_by === uid);
    const areaFilter = {};
    const sel = () => BASE + (ext ? EXT : '');
    const note = s => window.TB && TB.fmt ? TB.fmt(s) : esc(s);
    const planner = () => window.TBPlanner && TBPlanner.ready ? TBPlanner : null;
    const q = async p => { const { data, error } = await p; if (error) throw error; return data; };
    const forLoc = name => list.filter(a => a.location_name === name);
    const safeUrl = u => window.TB && TB.safeUrl ? TB.safeUrl(u) : (/^https?:\/\//i.test(u || '') ? u : '');
    const touch = a => TB.touched ? TB.touched(a) : a;
    const visible = a => (!filter.cat || a.kind === filter.cat) && (!filter.sub || (a.tags || []).includes(filter.sub)) && !(filter.hideDone && a.done);
    const nIdeas = n => `${n} ${n === 1 ? 'Idee' : 'Ideen'}`;

    async function load() {
        try {
            const get = () => q(TB.withTimeout(TB.sb.from('travelbase_ideas').select(sel()).eq('trip_id', tripId).order('sort_order').order('created_at'), 15000));
            /* neue Spalten fehlen (Migration travelbase_ideas_merge noch nicht eingespielt) → ohne Dauer/Kosten/Unterkategorien weiter */
            try { list = await get(); }
            catch (e) { if (!ext || !/duration|cost_info|planned_day|tags|42703/i.test(String(e && (e.message || e.code)))) throw e; ext = false; list = await get(); }
            if (OB()) list = OB().apply(IT, tripId, list);
            TB.cacheSet(cacheKey, list);
            online = true;
        } catch (e) {
            list = TB.cacheGet(cacheKey) || [];
            if (OB()) list = OB().apply(IT, tripId, list);
            online = false;
            if (!TB.isNetErr(e)) console.error('Ideenspeicher laden', e);
        }
        render();
        reattach();
    }
    /* Ausgang für Einträge ohne Netz (outbox.js); strict = nur mit Netz (Reihenfolge, Ablauf) */
    const OB = () => window.TBOutbox && TBOutbox.can() ? TBOutbox : null, IT = 'travelbase_ideas';
    const dbUpdate = (id, patch) => OB() ? OB().update(IT, id, patch) : q(TB.sb.from(IT).update(patch).eq('id', id));
    const dbInsert = async row => OB() ? (await OB().insert(IT, [row], sel()))[0] : q(TB.sb.from(IT).insert(row).select(sel()).single());
    function editable(strict) {
        if ((online && navigator.onLine) || (!strict && OB())) return true;
        alert('📴 Offline – der Ideenspeicher kann gerade nicht bearbeitet werden. Bitte später erneut versuchen.');
        return false;
    }
    async function write(fn) {
        try { await fn(); TB.cacheSet(cacheKey, list); render(); }
        catch (e) { alert('⚠️ Speichern fehlgeschlagen: ' + TB.errorText(e)); await load(); }
    }

    /* Formular: Eigenschaften als Pillen-Zeile; Antippen öffnet ein kleines Menü darunter (<details>, Felder bleiben im Formular) */
    const subChecks = (k, on) => subsOf(k).map(([t, l]) => `<label class="idea-ck"><input type="checkbox" name="tags" value="${t}"${(on || []).includes(t) ? ' checked' : ''}><span>${esc(l)}</span></label>`).join('');
    const PILL = { tags: ['tag', 'Unterkategorie'], area: ['pin', 'Gegend'], duration: ['clock', 'Dauer'], cost_info: ['wallet', 'Kosten'] };
    const pillText = (key, v) => v ? `${ic(PILL[key][0])}<span>${esc(v)}</span>` : `${ic('plus')}<span>${PILL[key][1]}</span>`;
    const pop = (key, v, inner, k) => `<details class="idea-pop" data-pop="${key}"${k ? ` data-cat="${esc(k)}"` : ''}><summary class="idea-pill${v ? ' on' : ''}" aria-label="${PILL[key][1]}">${pillText(key, v)}</summary><div class="idea-pop-box">${inner}</div></details>`;
    const tagsText = (k, on) => fitTags(k, on).map(t => subLabel(k, t)).join(', ');
    /* Text der Pille nach Änderung im Menü */
    function syncPill(d) {
        const key = d.dataset.pop, f = d.closest('form'), sm = d.querySelector('summary');
        const v = key === 'tags' ? tagsText(f.elements.kind.value, [...f.querySelectorAll('[name=tags]:checked')].map(x => x.value)) : (f.elements[key].value || '').trim();
        sm.innerHTML = pillText(key, v);
        sm.classList.toggle('on', !!v);
    }
    /* Gegenden eines Orts (Vorschläge im Formular) */
    const areasFor = name => [...new Set(forLoc(name).map(a => (a.area || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'de'));
    const dlId = name => 'idea-areas-' + esc(String(name).replace(/\W+/g, '-'));

    /* Kopieren/Verschieben: Ziel = jede andere Etappe (auch „nicht im Ideenspeicher“; mit Eintrag erscheint sie wieder) bzw. jeder andere Ideen-Ort */
    function targets(from) {
        const seen = new Set([from]), out = [];
        [...stopsIn, ...places].forEach(p => { if (p.name && !seen.has(p.name)) { seen.add(p.name); out.push(p); } });
        return out;
    }
    const moveForm = a => {
        const xs = targets(a.location_name);
        if (!xs.length) return `<p class="note act-move">Es gibt keine andere Etappe. <button class="f" type="button" data-idea="cancel">Schließen</button></p>`;
        return `<form class="act-pick act-move" data-id="${esc(a.id)}"><select name="to" required aria-label="Ziel-Etappe"><option value="">Etappe wählen …</option>${xs.map(p => `<option value="${esc(p.name)}">${p.num != null && p.num !== '' ? esc(p.num) + '. ' : ''}${esc(p.name)}</option>`).join('')}</select>
            <button class="f on" type="submit" name="op" value="move">${ic('route')}Verschieben</button><button class="f" type="submit" name="op" value="copy">${ic('copy')}Kopieren</button><button class="f" type="button" data-idea="cancel">Abbrechen</button></form>`;
    };

    /* Inhalt eines Orts: Liste + Formular (neu oder bearbeiten) */
    function body(name) {
        const all = forLoc(name), af = areaFilter[name] || '';
        const items = byCat(all.filter(a => visible(a) && (!af || (af === '-' ? !a.area : a.area === af))));
        const areas = [...new Set(all.map(a => (a.area || '').trim()).filter(Boolean))];
        /* Stecknadel: nach Gegend sortieren (alphabetisch, ohne Gegend zuletzt), darin wie bisher (Kategorie bzw. gespeicherte Reihenfolge) */
        if (TB.listAreaOn && TB.listAreaOn() && areas.length) {
            const ak = a => (a.area || '').trim();
            items.splice(0, items.length, ...items.map((a, i) => [a, i]).sort((x, y) => { const p = ak(x[0]), q = ak(y[0]); return (!p - !q) || (p && q ? p.localeCompare(q, 'de') : 0) || x[1] - y[1]; }).map(x => x[0]));
        }
        const pl = planner();
        const form = a => {
            const k = a ? a.kind : (filter.cat || 'activity');
            return `<form class="pack-add-form idea-form" data-id="${a ? esc(a.id) : ''}">
                <input type="text" name="title" placeholder="Titel *" required maxlength="200" value="${esc(a && a.title)}" aria-label="Titel">
                <div class="idea-pills">
                    <label class="idea-pill idea-kind on" data-cat="${esc(k)}">${ic(cat(k)[2])}<select name="kind" aria-label="Kategorie">${CATS.map(([c, l]) => `<option value="${c}"${k === c ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
                    ${ext ? pop('tags', tagsText(k, a && a.tags), `<fieldset class="act-tags"><legend>Unterkategorien</legend>${subChecks(k, a && a.tags)}</fieldset>`, k) : ''}
                    ${pop('area', a && a.area, `<input type="text" name="area" placeholder="Gegend / Stadtteil" maxlength="80" value="${esc(a && a.area)}" list="${dlId(name)}" aria-label="Gegend / Stadtteil"><datalist id="${dlId(name)}">${areasFor(name).map(x => `<option value="${esc(x)}">`).join('')}</datalist>`)}
                    ${ext ? pop('duration', a && a.duration, `<input type="text" name="duration" placeholder="Dauer, z. B. 2 Std." maxlength="80" value="${esc(a && a.duration)}" aria-label="Dauer">`) : ''}
                    ${ext ? pop('cost_info', a && a.cost_info, `<input type="text" name="cost_info" placeholder="Kosten, z. B. 30 THB" maxlength="80" value="${esc(a && a.cost_info)}" aria-label="Kosten">`) : ''}
                </div>
                ${ext ? '<small class="note idea-drop" hidden></small>' : ''}
                <div class="idea-note-row"><textarea name="note" rows="8" placeholder="Notiz (optional)" maxlength="2000" data-fmt aria-label="Notiz">${esc(a && a.note)}</textarea></div>
                <input type="text" inputmode="url" name="url" placeholder="Link (optional)" maxlength="1000" value="${esc(a && a.url)}" aria-label="Link">
                ${a && TB.bylineFull ? TB.bylineFull(a) : ''}
                <div class="idea-btns"><button class="f on" type="submit">${ic('check')}Speichern</button>
                <button class="f" type="button" data-idea="cancel">Abbrechen</button></div>
            </form>`;
        };
        /* Konfigurator im Ablauf: dort ausgewählt (pickedDay), sonst das alte planned_day */
        const day = a => { const x = pl && pl.pickedDay ? pl.pickedDay('ideas', a.id) : null; return x !== null ? x : a.planned_day && pl ? pl.dayLabel(a.planned_day) : ''; };
        /* Pillen: Kategorie (gefüllt, mit Symbol) + Unterkategorien (umrandet) + Gegend (grau); Dauer/Kosten/Ablauf dezent als Text darunter */
        const row = a => {
            if (editing && editing.id === a.id) return `<li class="act-edit">${form(a)}</li>`;
            const [k, l, i] = cat(a.kind), u = safeUrl(a.url), d = day(a);
            const tags = fitTags(k, a.tags).sort((x, y) => subIdx(k, x) - subIdx(k, y));
            const pills = `<span class="act-pills"><span class="act-pill act-kind" data-cat="${esc(k)}">${ic(i)}${esc(l)}</span>${tags.map(t => `<span class="act-pill act-st" data-cat="${esc(k)}">${esc(subLabel(k, t))}</span>`).join('')}${a.area ? `<span class="act-pill act-ar">${ic('pin')}${esc(a.area)}</span>` : ''}</span>`;
            const meta = [
                a.duration ? `<span class="act-m">${ic('clock')}${esc(a.duration)}</span>` : '',
                a.cost_info ? `<span class="act-m">${ic('wallet')}${esc(a.cost_info)}</span>` : '',
                d ? `<span class="act-m act-day">${ic('calendar')}Im Ablauf: ${esc(d)}</span>` : '',
                TB.byline ? TB.byline(a) : ''
            ].filter(Boolean).join('');
            return `<li class="todo-item act-item${own(a) ? " sw-row" : ""}${a.done ? ' done' : ''}" data-id="${esc(a.id)}" data-cat="${esc(k)}">
                ${trav ? '' : `<button type="button" class="tb-handle" data-list="ideas" aria-label="Verschieben: ${esc(a.title)} (Pfeiltasten oder ziehen)" title="Ziehen zum Verschieben">${ic('grip')}</button>`}
                <label class="act-done" title="Erledigt"><input type="checkbox" data-idea="done" data-id="${esc(a.id)}"${a.done ? ' checked' : ''} aria-label="Erledigt: ${esc(a.title)}"${own(a) ? '' : ' disabled'}><span></span></label>
                <div class="act-main">
                    <div class="act-top"><b>${esc(a.title)}</b>${pills}</div>
                    ${meta ? `<div class="act-meta">${meta}</div>` : ''}
                    ${a.note ? `<div class="act-note">${note(a.note)}</div>` : ''}
                    ${editing && editing.move === a.id ? moveForm(a) : ''}
                    ${editing && editing.pick === a.id ? `<form class="act-pick" data-id="${esc(a.id)}"><select name="day" required aria-label="Tag"><option value="">Tag wählen …</option>${pl.dayOptions().map(o => `<option value="${esc(o.ref)}"${o.ref === a.planned_day ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select><button class="f on" type="submit">${ic('check')}Übernehmen</button><button class="f" type="button" data-idea="cancel">Abbrechen</button></form>` : ''}
                </div>
                ${u ? `<a class="idea-link" href="${esc(u)}" target="_blank" rel="noopener noreferrer" aria-label="Link öffnen" title="Link öffnen">${ic('external')}</a>` : ''}
                ${pl && pl.canEdit() && pl.dayOptions().length ? `<button type="button" data-idea="plan" data-id="${esc(a.id)}" aria-label="In Ablauf übernehmen" title="In Ablauf übernehmen">${ic('calendarPlus')}</button>` : ''}
                <span class="sw-acts"${own(a) ? '' : ' hidden'}><button type="button" class="sw-move" data-idea="move" data-id="${esc(a.id)}" aria-label="Zu anderer Etappe kopieren oder verschieben" title="Zu anderer Etappe kopieren oder verschieben">${ic('copy')}</button><button type="button" class="sw-edit" data-idea="edit" data-id="${esc(a.id)}" aria-label="Bearbeiten" title="Bearbeiten">${ic('pencil')}</button><button type="button" class="sw-del" data-idea="del" data-id="${esc(a.id)}" aria-label="Löschen" title="Löschen">${ic('trash')}</button></span>
            </li>`;
        };
        const adding = editing && editing.loc === name && !editing.id && !editing.pick;
        const chips = areas.length ? `<div class="act-areas" role="group" aria-label="Nach Gegend filtern">${[['', 'Alle'], ...areas.map(x => [x, x]), ...(all.some(a => !a.area) ? [['-', 'Ohne Gegend']] : [])].map(([k, l]) => `<button type="button" class="act-fchip${af === k ? ' on' : ''}" data-idea-area="${esc(k)}">${k && k !== '-' ? ic('pin') : ''}${esc(l)}</button>`).join('')}</div>` : '';
        const ul = xs => `<ul class="todo-list act-list">${xs.map(row).join('')}</ul>`;
        const lists = ul(items);
        return chips + (items.length ? lists : (adding ? '' : `<p class="note act-empty">${all.length ? 'Keine Ideen mit diesem Filter.' : 'Noch keine Ideen gespeichert.'}</p>`))
            + (adding ? form(null) : `<button class="btn-action act-add" type="button" data-idea="add">${ic('plus')}Idee hinzufügen</button>`);
    }
    const head = p => `<span class="act-num" style="--c:${esc(p.color || 'var(--p1)')}">${esc(p.num ?? '')}</span>${esc(p.name)}`;

    /* Orte = Etappen; Orte mit gespeicherten Ideen, die nicht (mehr) dazugehören, bleiben darunter sichtbar */
    function buildPlaces() {
        const seen = new Set();
        /* hide: Etappe mit „nicht im Ideenspeicher“ – bleibt sichtbar, sobald sie Einträge hat (Einträge haben Vorrang vor dem Häkchen) */
        places = stopsIn.filter(s => s.name && !seen.has(s.name) && seen.add(s.name) && (!s.hide || forLoc(s.name).length));
        list.forEach(a => { if (a.location_name && !seen.has(a.location_name)) { seen.add(a.location_name); places.push({ name: a.location_name }); } });
    }
    /* Schalter oben rechts: Sortieren nach Kategorie, Ziehgriffe und Gruppierung nach Gegend */
    const toggles = () => {
        const d = TB.listDragOn && TB.listDragOn(), g = TB.listAreaOn && TB.listAreaOn(), c = catOn();
        return `<button type="button" class="tb-tg${c ? ' on' : ''}" data-list-tg="cat" aria-pressed="${c}" title="Nach Kategorie und Unterkategorie sortieren">${ic('tag')}</button>`
            + `<button type="button" class="tb-tg${d ? ' on' : ''}" data-list-tg="drag" aria-pressed="${!!d}" title="Griffe zum Verschieben ein- oder ausblenden">${ic('grip')}</button>`
            + (list.some(a => a.area) ? `<button type="button" class="tb-tg${g ? ' on' : ''}" data-list-tg="area" aria-pressed="${!!g}" title="Nach Gegend / Stadtteil sortieren">${ic('pin')}</button>` : '');
    };
    /* Filter in zwei Stufen: Kategorien mit Anzahl, darunter die Unterkategorien der gewählten Kategorie */
    function filters() {
        const n = k => list.filter(a => a.kind === k && !(filter.hideDone && a.done)).length;
        const top = [['', 'Alle', '', list.filter(a => !(filter.hideDone && a.done)).length], ...CATS.map(([k, l, i]) => [k, l, i, n(k)]).filter(x => x[3] || x[0] === filter.cat)]
            .map(([k, l, i, c]) => `<button type="button" class="act-fchip${filter.cat === k ? ' on' : ''}" data-idea-filter="${k}"${k ? ` data-cat="${k}"` : ''} aria-pressed="${filter.cat === k}">${i ? ic(i) : ''}${esc(l)}<small>${c}</small></button>`).join('');
        let subs = '';
        if (filter.cat && ext) {
            const inCat = list.filter(a => a.kind === filter.cat && !(filter.hideDone && a.done));
            const xs = subsOf(filter.cat).map(([t, l]) => [t, l, inCat.filter(a => (a.tags || []).includes(t)).length]).filter(x => x[2] || x[0] === filter.sub);
            if (xs.length) subs = `<div class="controls act-filter act-subfilter" role="group" aria-label="Unterkategorien">${[['', 'Alle', inCat.length], ...xs].map(([t, l, c]) => `<button type="button" class="act-fchip${filter.sub === t ? ' on' : ''}" data-idea-sub="${t}" data-cat="${esc(filter.cat)}" aria-pressed="${filter.sub === t}">${esc(l)}<small>${c}</small></button>`).join('')}</div>`;
        }
        return `<div class="controls act-filter" role="group" aria-label="Kategorien">${top}
                <label class="act-hide"><input type="checkbox" data-idea-hide${filter.hideDone ? ' checked' : ''}> Erledigte ausblenden</label>
                <span class="act-count">${list.filter(a => a.done).length}/${list.length} erledigt</span></div>${subs}`;
    }
    /* ---------- Zu Etappe springen ---------- */
    let jumpDlg = null, cur = '';
    const jumpLabel = p => p ? `<span class="idea-jump-k">Etappe</span><span class="idea-jump-n">${head(p)}<small>· ${nIdeas(forLoc(p.name).length)}</small></span><span class="idea-jump-go">Wechseln${ic('chevronDown')}</span>` : '';
    const jumpItems = xs => xs.map(p => `<button type="button" class="idea-go${p.name === cur ? ' cur' : ''}${forLoc(p.name).length ? '' : ' zero'}" data-idea-go="${esc(p.name)}">${head(p)}<small>${forLoc(p.name).length}</small></button>`).join('');
    const jumpTools = () => `<button type="button" class="idea-tool" data-idea-foldall>${places.length && places.every(p => foldLoc.has(p.name)) ? 'Alle aufklappen' : 'Alle einklappen'}</button><button type="button" class="idea-tool${emptyOff() ? ' on' : ''}" data-idea-empty aria-pressed="${emptyOff()}">Leere ausblenden</button>`;
    const jumpSheet = () => `<div class="idea-go-grid">${jumpItems(emptyOff() ? places.filter(p => forLoc(p.name).length) : places)}</div><div class="idea-jump-ft">${jumpTools()}</div>`;
    function openJump() {
        if (!jumpDlg) {
            jumpDlg = document.createElement('dialog');
            jumpDlg.className = 'pl-sheet idea-jump-dlg';
            jumpDlg.setAttribute('aria-label', 'Zu Etappe springen');
            jumpDlg.innerHTML = `<div class="idea-jump-in"><div class="idea-jump-hd"><h3>Zu Etappe springen</h3><button type="button" class="idea-jump-x" data-idea-jumpx aria-label="Schließen">${ic('x')}</button></div><div class="idea-jump-body"></div></div>`;
            /* Klick auf den Hintergrund schließt */
            jumpDlg.addEventListener('click', e => { if (e.target === jumpDlg) jumpDlg.close(); });
            document.body.appendChild(jumpDlg);
        }
        jumpDlg.querySelector('.idea-jump-body').innerHTML = jumpSheet();
        jumpDlg.showModal();
        const c = jumpDlg.querySelector('.idea-go.cur') || jumpDlg.querySelector('.idea-go');
        if (c) c.focus();
    }
    /* Fenster schließen, damit die Wirkung (einklappen, springen) sichtbar ist */
    const closeJump = () => { if (jumpDlg && jumpDlg.open) jumpDlg.close(); };
    function goTo(name) {
        closeJump();
        if (foldLoc.delete(name)) render();
        const el = document.querySelector(`#ideas [data-icard="${CSS.escape(name)}"]`);
        if (!el) return;
        el.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' });
        cur = name;
        markCurrent(name);
    }
    /* aktuelle Etappe = letzte Karte, deren Oberkante unter der Kopfzeile + Sprungleiste liegt */
    function markCurrent(force) {
        const pane = document.getElementById('ideas');
        if (!pane || !pane.offsetParent) return;
        const hd = document.querySelector('.sticky-header'), top = (hd ? hd.getBoundingClientRect().bottom : 0);
        document.documentElement.style.setProperty('--hdr-h', (hd ? hd.offsetHeight : 0) + 'px');
        const cards = [...pane.querySelectorAll('[data-icard]')];
        if (!cards.length) return;
        let name = force || cards[0].dataset.icard;
        const jb = pane.querySelector('.idea-jump'), jr = jb && jb.offsetParent ? jb.getBoundingClientRect() : null;
        const line = Math.max(top, jr ? jr.bottom : 0) + 40;
        if (!force) for (const c of cards) { if (c.getBoundingClientRect().top <= line) name = c.dataset.icard; else break; }
        cur = name;
        const p = places.find(x => x.name === name), j = jb;
        if (j && j.dataset.cur !== name) { j.dataset.cur = name; j.innerHTML = jumpLabel(p); }
        pane.querySelectorAll('.idea-toc .idea-go').forEach(b => b.classList.toggle('cur', b.dataset.ideaGo === name));
    }
    let raf = 0;
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; markCurrent(); }); };

    function render() {
        if (!tripId) return;
        if (TB.hold) TB.hold(draw); else draw();
    }
    function draw() {
        buildPlaces();
        document.body.classList.toggle('tb-nolistdrag', !(TB.listDragOn && TB.listDragOn()));
        const pane = document.getElementById('ideas');
        const shown = emptyOff() ? places.filter(p => forLoc(p.name).length) : places;
        const put = (el, html) => { if (TB.patch) TB.patch(el, html); else el.innerHTML = html; };
        if (pane) put(pane, `<div class="idea-layout">${shown.length > 1 ? `<nav class="idea-toc" aria-label="Etappen"><h3>Etappen</h3>${jumpItems(shown)}<div class="idea-toc-ft">${jumpTools()}</div></nav>` : ''}<div class="idea-main"><div class="box">
                <div class="mh"><h2>${ic('bulb')}Ideenspeicher</h2>${list.length ? `<span class="pl-head-acts">${toggles()}</span>` : ''}</div>
                <p class="note">Alles, was ihr an einem Ort machen, besichtigen, essen, buchen oder ausprobieren könntet. Orte, die mehrfach in der Route vorkommen, teilen sich ihre Ideen. Mit dem Kalender-Knopf landet eine Idee direkt in einem Tag des Ablaufs.</p>
                ${online ? '' : `<div class="tb-banner">${ic('wifiOff')}<span>Offline – du siehst den letzten Stand.${OB() ? ' Änderungen werden gemerkt und mit Internet übertragen.' : ' Bearbeiten ist erst wieder mit Internet möglich.'}</span></div>`}
                ${list.length ? filters() : ''}
            </div>${shown.length > 1 ? `<button type="button" class="idea-jump" data-idea-jump aria-haspopup="dialog">${jumpLabel(shown[0])}</button>` : ''}` + shown.map(p => {
                const xs = forLoc(p.name), dn = xs.filter(a => a.done).length, shut = foldLoc.has(p.name);
                return `<div class="box act-card${shut ? ' folded' : ''}" data-icard="${esc(p.name)}">
                <div class="mh"><h2>${head(p)}</h2><small class="act-count">${xs.length ? (dn ? dn + '/' : '') + xs.length : ''}</small><button type="button" class="idea-fold-loc" data-idea-foldloc="${esc(p.name)}" aria-expanded="${!shut}" aria-label="${shut ? 'Aufklappen' : 'Einklappen'}: ${esc(p.name)}" title="${shut ? 'Aufklappen' : 'Einklappen'}">${ic('chevronDown')}</button></div>
                ${shut ? '' : `<div data-iloc="${esc(p.name)}">${body(p.name)}</div>`}
            </div>`;
            }).join('') + `</div></div>`);
        if (pane) markCurrent();
        if (jumpDlg && jumpDlg.open) jumpDlg.querySelector('.idea-jump-body').innerHTML = jumpSheet();
        if (modal && modal.classList.contains('open')) { const box = modal.querySelector('[data-iloc]'); put(box, body(box.dataset.iloc)); }
        /* Ablauf und Etappen zeichnen Zähler/Glühbirnen neu */
        document.dispatchEvent(new CustomEvent('tb:ideas'));
        if (window.TBTripMobile && TBTripMobile.setTile) TBTripMobile.setTile('ideas', { text: list.length ? nIdeas(list.length) : 'Noch leer' });
    }

    /* Klicks und Formulare überall (Seite + Fenster) über Delegation */
    function onClick(e) {
        const jx = e.target.closest('[data-idea-jump], [data-idea-jumpx], [data-idea-go], [data-idea-foldall], [data-idea-empty], [data-idea-foldloc]');
        if (jx) {
            const ds = jx.dataset;
            if ('ideaJump' in ds) openJump();
            else if ('ideaJumpx' in ds) jumpDlg.close();
            else if (ds.ideaGo) goTo(ds.ideaGo);
            else if ('ideaFoldall' in ds) { const all = places.every(p => foldLoc.has(p.name)); places.forEach(p => all ? foldLoc.delete(p.name) : foldLoc.add(p.name)); closeJump(); render(); }
            else if ('ideaEmpty' in ds) { const off = !emptyOff(); TB.setPref('tb_list_empty', off); closeJump(); render(); if (TB.hint) TB.hint(off ? 'Etappen ohne Ideen ausgeblendet' : 'Alle Etappen sichtbar', 'eye'); }
            else if (ds.ideaFoldloc) { foldLoc.has(ds.ideaFoldloc) ? foldLoc.delete(ds.ideaFoldloc) : foldLoc.add(ds.ideaFoldloc); render(); }
            return;
        }
        const ff = e.target.closest('[data-idea-filter]');
        if (ff) { filter.cat = ff.dataset.ideaFilter; filter.sub = ''; render(); return; }
        const fs = e.target.closest('[data-idea-sub]');
        if (fs) { filter.sub = fs.dataset.ideaSub; render(); return; }
        const fa = e.target.closest('[data-idea-area]');
        if (fa) { const box = fa.closest('[data-iloc]'); if (box) { areaFilter[box.dataset.iloc] = fa.dataset.ideaArea; render(); } return; }
        const b = e.target.closest('[data-idea]'), box = e.target.closest('[data-iloc]');
        if (!b || !box) return;
        const loc = box.dataset.iloc, act = b.dataset.idea, a = list.find(x => x.id === b.dataset.id);
        if (act === 'cancel') { editing = null; render(); return; }
        if (!editable()) { if (act === 'done') b.checked = !b.checked; return; }
        if (a && act !== 'plan' && !own(a)) { if (act === 'done') b.checked = !b.checked; return; }
        if (act === 'done' && a) {
            a.done = b.checked;
            touch(a);
            write(() => dbUpdate(a.id, { done: a.done }));
        } else if (act === 'plan' && a) { editing = { loc, pick: a.id }; render(); }
        else if (act === 'move' && a) { editing = { loc, move: a.id }; render(); const s = box.querySelector('.act-move select'); if (s) s.focus(); }
        else if (act === 'add') { editing = { loc }; render(); focusForm(box); }
        else if (act === 'edit' && a) { editing = { loc, id: a.id }; render(); focusForm(box); }
        else if (act === 'del' && a && confirm(`„${a.title}“ löschen?`)) {
            list = list.filter(x => x !== a);
            write(() => OB() ? OB().remove(IT, a.id) : q(TB.sb.from(IT).delete().eq('id', a.id)));
        }
    }
    function onInput(e) {
        const t = e.target.closest && e.target.closest('.idea-form textarea[name=note]');
        if (t) grow(t);
        const d = e.target.closest && e.target.closest('.idea-pop');
        if (d) syncPill(d);
    }
    function onChange(e) {
        const h = e.target.closest('[data-idea-hide]');
        if (h) { filter.hideDone = h.checked; render(); return; }
        const d = e.target.closest('.idea-pop');
        if (d) { syncPill(d); return; }
        /* Kategorie gewechselt: passende Unterkategorien zeigen, nicht passende fallen beim Speichern weg */
        const k = e.target.closest('.idea-form select[name=kind]');
        if (!k) return;
        const f = k.form, kp = k.closest('.idea-kind');
        kp.dataset.cat = k.value;
        kp.querySelector('svg')?.remove();
        kp.insertAdjacentHTML('afterbegin', ic(cat(k.value)[2]));
        const tp = f.querySelector('.idea-pop[data-pop=tags]');
        if (!tp) return;
        const on = [...f.querySelectorAll('[name=tags]:checked')].map(x => x.value), keep = fitTags(k.value, on), lost = on.length - keep.length;
        tp.dataset.cat = k.value;
        tp.querySelector('.act-tags').innerHTML = `<legend>Unterkategorien</legend>${subChecks(k.value, keep)}`;
        syncPill(tp);
        const hint = f.querySelector('.idea-drop');
        if (hint) { hint.hidden = !lost; hint.textContent = lost ? `${lost === 1 ? '1 Unterkategorie passt' : lost + ' Unterkategorien passen'} nicht zur neuen Kategorie und ${lost === 1 ? 'fällt' : 'fallen'} beim Speichern weg.` : ''; }
    }
    /* Pillen-Menüs: immer nur eins offen, Feld darin fokussieren, Tippen daneben/Escape/Enter schließt */
    function onToggle(e) {
        const d = e.target;
        if (!d.classList || !d.classList.contains('idea-pop') || !d.open) return;
        d.closest('form').querySelectorAll('.idea-pop[open]').forEach(x => { if (x !== d) x.open = false; });
        const inp = d.querySelector('input[type=text]');
        if (inp) inp.focus();
    }
    function closePops(except) {
        document.querySelectorAll('.idea-pop[open]').forEach(x => { if (x !== except) x.open = false; });
    }
    /* Seite und Fenster zeigen das Formular beide; Fokus dorthin, wo geklickt wurde */
    function focusForm(box) {
        const m = box.closest('.act-modal'), scope = m || document.getElementById('ideas');
        const f = scope && scope.querySelector(`[data-iloc="${CSS.escape(box.dataset.iloc)}"] .idea-form`);
        if (!f) return;
        grow(f.elements.note);
        f.elements.title.focus();
    }
    /* Notizfeld wächst mit dem Text (mindestens die Höhe aus dem CSS) */
    function grow(t) {
        if (!t) return;
        t.style.height = 'auto';
        t.style.height = Math.min(t.scrollHeight + 2, window.innerHeight * 0.7) + 'px';
    }
    /* „In Ablauf übernehmen“: im Konfigurator am Tag auswählen, sonst Titel als Pille in den Tag und planned_day merken */
    async function onPick(f) {
        const a = list.find(x => x.id === f.dataset.id), ref = f.elements.day.value, pl = planner();
        if (!a || !ref || !pl || !editable(true)) return;
        editing = null;
        const cfg = pl.cfgOn && pl.cfgOn();
        const got = await pl.addToDay(ref, cfg ? { idea: a.id } : a.title);
        if (!got || cfg || !ext) { render(); return; }
        /* Etappen-Tag ohne Eintrag: der Planer legt ihn an und gibt die echte Referenz zurück */
        const real = typeof got === 'string' ? got : ref;
        a.planned_day = real;
        touch(a);
        write(() => dbUpdate(a.id, { planned_day: real }));
    }
    /* Idee zu einer anderen Etappe: verschieben (location_name ändern) oder kopieren (neuer Eintrag ohne erledigt/Ablauf-Tag), jeweils ans Ende */
    function onMove(f, op) {
        const a = list.find(x => x.id === f.dataset.id), to = f.elements.to.value;
        if (!a || !to || !editable()) return;
        editing = null;
        const sort_order = forLoc(to).reduce((m, x) => Math.max(m, x.sort_order || 0), -1) + 1;
        if (op === 'copy') {
            const { id, done, planned_day, created_by, created_at, updated_by, updated_at, ...rest } = a;
            write(async () => list.push(await dbInsert({ ...rest, trip_id: tripId, location_name: to, sort_order })));
        } else {
            Object.assign(a, { location_name: to, sort_order });
            write(() => dbUpdate(a.id, { location_name: to, sort_order }));
        }
    }
    function onSubmit(e) {
        const mv = e.target.closest('.act-move');
        if (mv && mv.closest('[data-iloc]')) { e.preventDefault(); onMove(mv, e.submitter && e.submitter.value === 'copy' ? 'copy' : 'move'); return; }
        const pick = e.target.closest('.act-pick');
        if (pick && pick.closest('[data-iloc]')) { e.preventDefault(); onPick(pick); return; }
        const f = e.target.closest('.idea-form');
        if (!f) return;
        e.preventDefault();
        if (!editable()) return;
        const loc = f.closest('[data-iloc]').dataset.iloc, val = n => (f.elements[n] ? f.elements[n].value.trim() : '') || null;
        let url = val('url');
        if (url && !/^https?:\/\//i.test(url)) url = 'https://' + url;
        const kind = f.elements.kind.value;
        const fields = { title: val('title'), kind, note: val('note'), url, area: val('area') ? val('area').slice(0, 80) : null };
        if (ext) Object.assign(fields, { duration: val('duration'), cost_info: val('cost_info'), tags: fitTags(kind, [...f.querySelectorAll('[name=tags]:checked')].map(x => x.value)) });
        if (!fields.title) return alert('Bitte einen Titel eingeben!');
        const id = f.dataset.id;
        editing = null;
        if (id) {
            touch(Object.assign(list.find(x => x.id === id), fields));
            write(() => dbUpdate(id, fields));
        } else {
            const sort_order = forLoc(loc).reduce((m, x) => Math.max(m, x.sort_order || 0), -1) + 1;
            write(async () => list.push(await dbInsert({ trip_id: tripId, location_name: loc, sort_order, ...fields })));
        }
    }

    /* Reihenfolge per Griff: items = Zeilen der Gruppe in Bildschirm-Reihenfolge */
    async function move(loc, items, from, to) {
        const ids = items.map(li => li.dataset.id), [x] = ids.splice(from, 1);
        ids.splice(to, 0, x);
        const next = TB.reorderIds(forLoc(loc).map(a => a.id), ids), changed = [];
        next.forEach((id, i) => { const a = list.find(y => y.id === id); if (a && a.sort_order !== i) { a.sort_order = i; changed.push([id, i]); } });
        list = [...list.filter(a => a.location_name !== loc), ...next.map(id => list.find(a => a.id === id))];
        render();
        if (!changed.length) return;
        try { await TB.saveOrder('ideas', tripId, next, changed); TB.cacheSet(cacheKey, list); }
        catch (e) { alert('⚠️ Reihenfolge nicht gespeichert: ' + TB.errorText(e)); load(); }
    }
    const rowsOf = g => [...g.closest('ul').children].filter(li => li.querySelector(':scope > .tb-handle'));
    function onPointer(e) {
        closePops(e.target.closest && e.target.closest('.idea-pop'));
        const g = e.target.closest && e.target.closest('.tb-handle[data-list="ideas"]');
        if (!g || e.button > 0 || !TB.listDragOn() || g.closest('.act-modal')) return;
        if (!editable(true)) { e.preventDefault(); return; }
        const loc = g.closest('[data-iloc]').dataset.iloc, items = rowsOf(g);
        TB.dragSort(e, g, items, (from, to) => move(loc, items, from, to));
    }
    function onKey(e) {
        const d = e.target.closest && e.target.closest('.idea-pop[open]');
        if (d && (e.key === 'Escape' || (e.key === 'Enter' && e.target.matches('input[type=text]')))) {
            e.preventDefault(); e.stopPropagation(); d.open = false; d.querySelector('summary').focus(); return;
        }
        if (e.key === 'Escape' && modal && modal.classList.contains('open')) { e.stopPropagation(); close(); return; }
        const g = e.target.closest && e.target.closest('.tb-handle[data-list="ideas"]');
        if (!g || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || !TB.listDragOn()) return;
        e.preventDefault();
        if (!editable()) return;
        const items = rowsOf(g), from = items.indexOf(g.closest('li')), to = Math.max(0, Math.min(items.length - 1, from + (e.key === 'ArrowUp' ? -1 : 1)));
        if (to !== from) move(g.closest('[data-iloc]').dataset.iloc, items, from, to).then(() => { const h = document.querySelector(`#ideas li[data-id="${CSS.escape(items[from].dataset.id)}"] .tb-handle`); if (h) h.focus(); });
    }

    /* Fenster eines Orts (Route am Handy, Glühbirne im Etappenplaner): wächst aus dem angetippten Punkt heraus und fällt beim
       Schließen dorthin zurück. Der Punkt sitzt im Fenster direkt unter der Kopfleiste und schließt es wieder (ebenso ESC,
       Klick daneben, seitliches Wischen, Zurück). Ohne Ursprungs-Punkt öffnet es mittig. */
    const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
    let origin = null, from0 = null, closing = false;
    function open(name, num, from) {
        if (!tripId) return;
        if (!modal) {
            modal = document.createElement('div');
            modal.className = 'act-modal';
            modal.innerHTML = `<div class="act-panel" role="dialog" aria-modal="true" aria-labelledby="ideaModalTitle">
                <div class="act-head"><button type="button" class="act-dot" aria-label="Schließen"></button><h2 id="ideaModalTitle"></h2></div>
                <div data-iloc=""></div></div>`;
            modal.onclick = e => { if (e.target === modal || e.target.closest('.act-dot')) close(); };
            let t0 = null;
            /* Wischen schließt nicht, wenn es auf einer Zeile (zeigt dort Bearbeiten/Löschen) oder in einem Eingabefeld beginnt */
            modal.addEventListener('touchstart', e => { const t = e.touches[0]; t0 = e.touches.length === 1 && !e.target.closest('.sw-row, input, textarea, select') ? { x: t.clientX, y: t.clientY } : null; }, { passive: true });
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
        modal.querySelector('[data-iloc]').dataset.iloc = p.name;
        editing = null;
        /* Ursprung nur, wenn sichtbar (z. B. nicht im gerade geschlossenen Etappen-Sheet) */
        origin = from && from.getBoundingClientRect().width ? from : null;
        panel.removeAttribute('style');
        from0 = null;
        if (origin) {
            const r = origin.getBoundingClientRect(), hd = document.querySelector('.sticky-header');
            from0 = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
            /* am Handy sitzt der Punkt des Fensters unter dem Punkt der Route, sonst mittig */
            if (!matchMedia('(min-width: 768px)').matches) {
                panel.style.setProperty('--top', ((hd ? hd.getBoundingClientRect().bottom : 0) + 8) + 'px');
                if (r.left < 80) panel.style.setProperty('--dx', (r.left - 8) + 'px'); /* Glühbirne weiter rechts: Titel bleibt links */
            }
        }
        /* eigener Verlaufseintrag: Zurück (Geste/Taste) schließt nur das Fenster */
        if (!(history.state && history.state.tbActModal)) history.pushState({ ...(history.state || {}), tbActModal: true }, '', location.href);
        modal.classList.add('open');
        render();
        animate(false);
        dot.focus({ preventScroll: true });
    }
    function animate(back) {
        const panel = modal.querySelector('.act-panel'), dot = modal.querySelector('.act-dot');
        const pr = panel.getBoundingClientRect(), dr = dot.getBoundingClientRect();
        const c = from0 || { x: dr.left + dr.width / 2, y: dr.top + dr.height / 2 }, cx = c.x - pr.left, cy = c.y - pr.top;
        const R = Math.hypot(Math.max(cx, pr.width - cx), Math.max(cy, pr.height - cy));
        const frames = [{ clipPath: `circle(${dr.width / 2}px at ${cx}px ${cy}px)` }, { clipPath: `circle(${R}px at ${cx}px ${cy}px)` }];
        const opt = { duration: reduced() ? 0 : back ? 260 : 380, easing: back ? 'cubic-bezier(.4,0,1,1)' : 'cubic-bezier(.2,.8,.2,1)', fill: back ? 'both' : 'backwards' }; /* offen kein clip-path: das Fenster wächst mit dem Formular */
        [modal, panel].forEach(el => el.getAnimations().forEach(x => x.cancel()));
        modal.animate([{ backgroundColor: 'rgba(0,0,0,0)' }, { backgroundColor: 'rgba(0,0,0,.32)' }], { ...opt, direction: back ? 'reverse' : 'normal' });
        return panel.animate(back ? frames.reverse() : frames, opt).finished;
    }
    async function close(fromPop) {
        if (!modal || !modal.classList.contains('open') || closing) return;
        if (fromPop !== true && history.state && history.state.tbActModal) { history.back(); return; }
        closing = true;
        try { await animate(true); } catch (e) {}
        modal.classList.remove('open');
        modal.getAnimations({ subtree: true }).forEach(x => x.cancel());
        closing = false;
        editing = null;
        render();
        /* Route wurde inzwischen neu gezeichnet: den Punkt desselben Orts wieder fokussieren */
        const back = origin && document.querySelector(`#tripRoute .m-num[data-num="${CSS.escape(origin.dataset.num || '')}"][data-loc="${CSS.escape(origin.dataset.loc || '')}"]`);
        if (back) back.focus({ preventScroll: true });
    }

    /* Alte Ortsnamen (z. B. „3. Udon Thani“, „Bangkok Stadtzentrum“, „Chiang Mai (Altstadt)“) eindeutig einer Etappe zuordnen und dort eintragen */
    const norm = x => String(x || '').toLowerCase().replace(/^\s*\d+\.\s*/, '').replace(/\(.*?\)/g, ' ').normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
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
        if (trav || fixing || !online || !navigator.onLine || !tripId || !stopsIn.length) return;
        const names = new Set(stopsIn.map(s => s.name));
        const moves = [...new Set(list.map(a => a.location_name).filter(l => l && !names.has(l) && !tried.has(l)))].map(l => [l, stopFor(l)]).filter(([, t]) => t);
        if (!moves.length) return;
        fixing = true;
        try {
            for (const [from, to] of moves) {
                tried.add(from);
                try { const r = await q(TB.withTimeout(TB.sb.from('travelbase_ideas').update({ location_name: to }).eq('trip_id', tripId).eq('location_name', from).select('id'), 10000)); if (!r || !r.length) continue; }
                catch (e) { continue; }
                list.forEach(a => { if (a.location_name === from) a.location_name = to; });
            }
            TB.cacheSet(cacheKey, list);
        } finally { fixing = false; }
        render();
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
        if (tripId) { render(); reattach(); }
    }
    /* Kategorie-Filter von außen (alter Link #activities → „Aktivität“) */
    function setFilter(c) {
        filter = { ...filter, cat: CATS.some(x => x[0] === c) ? c : '', sub: '' };
        render();
    }
    function init(o) {
        if (tripId || !o || !o.tripId || !window.TB || !TB.sb) return;
        if (o.role !== 'admin' && o.role !== 'member' && o.role !== 'traveler') {
            /* Gäste: kein Ideenspeicher (Menüpunkt entfernen) */
            document.querySelectorAll('.pop-btn[data-t="ideas"], #ideas').forEach(x => x.remove());
            return;
        }
        tripId = o.tripId;
        trav = o.role === 'traveler'; uid = o.uid || null;
        if (trav) document.body.classList.add('tb-nolistdrag');
        cacheKey = `lists_${o.slug}_ideas`;
        stopsIn = o.stops || [];
        if (o.cat) filter.cat = o.cat;
        document.addEventListener('click', onClick);
        document.addEventListener('change', onChange);
        document.addEventListener('input', onInput);
        document.addEventListener('toggle', onToggle, true);
        document.addEventListener('submit', onSubmit);
        document.addEventListener('pointerdown', onPointer);
        document.addEventListener('keydown', onKey, true);
        /* Zurück-Geste/-Taste (Android, Browser) schließt das Fenster mit */
        window.addEventListener('popstate', () => close(true));
        window.addEventListener('scroll', onScroll, { passive: true });
        window.addEventListener('resize', onScroll, { passive: true });
        window.TBIdeas.ready = true;
        render();
        load();
        if (window.TBOutbox) TBOutbox.onSent(() => { if (!editing) load(); });
        document.addEventListener('tb:authors', () => { if (!editing) render(); });
    }

    /* neue Idee anlegen (Konfigurator im Ablauf); gibt den Eintrag zurück oder null */
    async function create(loc, fields) {
        if (!tripId || !loc || !fields || !fields.title || !editable()) return null;
        const sort_order = forLoc(loc).reduce((m, x) => Math.max(m, x.sort_order || 0), -1) + 1;
        try {
            const a = await dbInsert({ trip_id: tripId, location_name: loc, sort_order, kind: 'activity', ...fields });
            list.push(a); TB.cacheSet(cacheKey, list); render();
            return a;
        } catch (e) { alert('⚠️ Speichern fehlgeschlagen: ' + TB.errorText(e)); return null; }
    }

    window.TBIdeas = {
        init, open, close, setStops, setFilter, renameLocation, create, refresh: () => render(),
        forLocation: name => forLoc(name), all: () => list, byId: id => list.find(a => a.id === id),
        /* offene Ideen eines Orts, noch keinem Tag zugeordnet (Ablauf ohne Konfigurator) */
        ideas: name => list.filter(a => a.location_name === name && !a.done && !a.planned_day),
        cats: CATS.map(c => [c[0], c[1], c[2]]), kinds: CATS.map(c => [c[0], c[1]]), kindIcon: k => cat(k)[2], kindLabel: k => cat(k)[1],
        ready: false
    };
})();
