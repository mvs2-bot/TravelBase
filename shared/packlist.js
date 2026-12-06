/* TravelBase – Packliste & Gewicht (Bereich #pack der Reise-Vorlage)
   Tabelle travelbase_packlist_items (eine Zeile je Gegenstand und Person, nur admin/member).
   TBPack.mount(host) baut die ganze Packliste in <div id="pack" class="pane">:
     host = { tripId, slug, role, persons() → [{ key, name, color }],     (Reisende aus den Etappen; ohne Reisende eine Liste „gemeinsam“)
              shown() → [Schlüssel] | undefined, setShown(list) }      (Admins: Knopf „Personen“ – wer eine Packliste hat, Daten packPeople)
   Weitere Funktionen:
     TBPack.loadLimits(tripId)            → { person: { Packort: Gramm } } | null (Tabelle fehlt) – Cache für offline
     TBPack.limitsSheet({ tripId, person, label, limits, onDone(limits) })   Gepäcklimit je Packort einstellen (kg)
     TBPack.limitBars(used, limits)       → HTML: Fortschritt je Packort (grün, ab 90 % gelb, darüber rot + Warnung)
     TBPack.importDialog({ tripId, person, label, onDone(n) })  Packliste aus anderer eigener Reise übernehmen (RPC travelbase_copy_packlist)
   Suche & Filter: Lupe im Kopf (am Handy klappt sie das Suchfeld auf, ab 768 px steht es immer offen), Chips Alle · Offen · Eingepackt mit Anzahl,
   Menüs Packort/Kategorie (<details class="pk-dd">); Suche in Name + Kategorie, Treffer markiert. Status/Packort/Kategorie je Gerät in
   localStorage['tb_pack_filter'], die Suche nicht. Tippen zeichnet nur .pk-filter/.pk-list neu (Fokus bleibt).
   Gemeinsame Ausrüstung: shared = true, person = wer sie trägt (Gewicht zählt dort); bei den anderen nur als Hinweis „trägt X“.
   Ohne SQL-Update travelbase_budget (Spalte shared, Tabelle travelbase_pack_limits) läuft die Liste im alten Umfang. */
(function () {
    'use strict';
    const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const ic = n => window.tbIcon ? tbIcon(n) : '';
    const col = (c, f) => window.TB && TB.safeColor ? TB.safeColor(c, f) : f;
    const q = async p => { const { data, error } = await TB.withTimeout(p, 12000); if (error) throw error; return data; };
    const PL = () => window.TBPlanner && TBPlanner.sheet ? TBPlanner : null;
    const kg = g => `${((+g || 0) / 1000).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} kg`;
    const TYPES = ['Basis', 'Am Körper', 'Verbrauch'];
    const LOCS = ['Aufgabegepäck', 'Handgepäck', 'Umhängetasche', 'Am Körper'];
    const LIMIT_LOCS = ['Aufgabegepäck', 'Handgepäck', 'Umhängetasche'];
    const CATS = ['Dokumente & Wertsachen', 'Rucksäcke & Gepäck', 'Elektronik & Ladekabel', 'Kleidung', 'Schuhe', 'Hygiene & Pflege',
                  'Gesundheit & Apotheke', 'Komfort & Schlafzubehör', 'Accessoires & Alltagshelfer', 'Organisation & Utensilien'];
    const OLD = 'id, person, cat, name, qty, weight, type, loc, packed, sort_order';
    const worn = i => i.type === 'Am Körper' || i.loc === 'Am Körper';
    const wt = i => (+i.weight || 0) * (+i.qty || 1);

    /* ---------- Gepäcklimits ---------- */
    async function loadLimits(tripId) {
        const ck = 'packlimits_' + tripId;
        try {
            const rows = await q(TB.sb.from('travelbase_pack_limits').select('person, loc, limit_g').eq('trip_id', tripId));
            const out = {}; rows.forEach(r => { (out[r.person] = out[r.person] || {})[r.loc] = r.limit_g; });
            TB.cacheSet(ck, out); return out;
        } catch (e) { return TB.isNetErr(e) ? TB.cacheGet(ck) : null; }
    }
    function limitBars(used, limits) {
        const locs = LIMIT_LOCS.filter(l => limits && limits[l] > 0);
        if (!locs.length) return '';
        return locs.map(l => {
            const u = used[l] || 0, lim = limits[l], pct = u / lim * 100, cls = pct > 100 ? 'over' : pct >= 90 ? 'near' : 'ok';
            return `<div class="pk-limit ${cls}"><div class="pk-limit-top"><b>${esc(l)}</b><span>${kg(u)} / ${kg(lim)}</span></div>
                <div class="pk-limit-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(Math.min(pct, 100))}" aria-label="${esc(l)}"><i style="width:${Math.min(pct, 100).toFixed(1)}%"></i></div>
                ${pct > 100 ? `<small>${ic('alert')}${kg(u - lim)} zu schwer</small>` : pct >= 90 ? `<small>Noch ${kg(lim - u)} frei</small>` : ''}</div>`;
        }).join('');
    }
    function limitsSheet({ tripId, person, label, limits, onDone }) {
        const P = PL(); if (!P) return;
        const cur = limits || {};
        P.sheet({
            title: `Gepäcklimit${label ? ' · ' + label : ''}`,
            body: `<p class="note">Freigepäck laut Airline, z. B. Aufgabegepäck 20 kg, Handgepäck 7 kg. Leer = kein Limit. Gezählt werden eingepackte Gegenstände am jeweiligen Packort (ohne „Am Körper“).</p>
                <div class="pl-row">${LIMIT_LOCS.map((l, i) => P.ui.field(`${esc(l)} (kg)`, P.ui.inp('l' + i, cur[l] ? String(cur[l] / 1000).replace('.', ',') : '', 'inputmode="decimal" placeholder="–"'))).join('')}</div>`,
            done: async f => {
                const next = {}, up = [], del = [];
                for (let i = 0; i < LIMIT_LOCS.length; i++) {
                    const v = String(f.elements['l' + i].value || '').trim().replace(',', '.');
                    if (!v) { del.push(LIMIT_LOCS[i]); continue; }
                    if (!isFinite(+v) || +v <= 0 || +v > 100) { alert('Bitte das Limit in kg eingeben (z. B. 20 oder 7,5).'); return false; }
                    next[LIMIT_LOCS[i]] = Math.round(+v * 1000); up.push({ trip_id: tripId, person, loc: LIMIT_LOCS[i], limit_g: next[LIMIT_LOCS[i]] });
                }
                if (!navigator.onLine) { alert('📴 Offline – das Limit kann erst wieder mit Internet gespeichert werden.'); return false; }
                try {
                    if (up.length) await q(TB.sb.from('travelbase_pack_limits').upsert(up, { onConflict: 'trip_id,person,loc' }));
                    if (del.length) await q(TB.sb.from('travelbase_pack_limits').delete().eq('trip_id', tripId).eq('person', person).in('loc', del));
                } catch (e) { alert('⚠️ Speichern fehlgeschlagen: ' + TB.errorText(e)); return false; }
                if (onDone) onDone(next);
            }
        });
    }

    /* ---------- Import aus anderer Reise ---------- */
    async function importDialog({ tripId, person, label, onDone }) {
        const P = PL(); if (!P) return;
        if (!navigator.onLine) { alert('📴 Offline – Import ist erst wieder mit Internet möglich.'); return; }
        let opts = [];
        try {
            const mine = await TB.myTrips(), trips = ((mine && mine.list) || []).filter(t => t.id !== tripId && (t.role === 'admin' || t.role === 'member'));
            if (trips.length) {
                const rows = await q(TB.sb.from('travelbase_packlist_items').select('trip_id, person').in('trip_id', trips.map(t => t.id)).range(0, 9999));
                const n = {}; rows.forEach(r => { const k = r.trip_id + '|' + r.person; n[k] = (n[k] || 0) + 1; });
                opts = Object.entries(n).map(([k, c]) => { const [tid, p] = [k.slice(0, k.indexOf('|')), k.slice(k.indexOf('|') + 1)], t = trips.find(x => x.id === tid) || {};
                    return { k, tid, p, t, c, label: `${t.title || t.slug} · ${p.charAt(0).toUpperCase() + p.slice(1)} (${c} Gegenstände)` }; })
                    .sort((a, b) => String(b.t.start_date || '').localeCompare(String(a.t.start_date || '')) || a.label.localeCompare(b.label));
            }
        } catch (e) { alert('⚠️ Reisen konnten nicht geladen werden: ' + TB.errorText(e)); return; }
        if (!opts.length) { alert('Keine andere eigene Reise mit Packliste gefunden.'); return; }
        const pre = (opts.find(o => o.p === person) || opts[0]).k;
        P.sheet({
            title: 'Aus anderer Reise importieren', submit: 'Importieren',
            body: `<p class="note">Übernimmt Gegenstände mit Kategorie, Gewicht, Typ und Packort in die Packliste${label ? ` von <b>${esc(label)}</b>` : ''}. Alles ist danach noch nicht eingepackt; gleiche Gegenstände werden übersprungen.</p>`
                + P.ui.field('Packliste', P.ui.sel('src', pre, opts.map(o => [o.k, o.label]))),
            done: async f => {
                const o = opts.find(x => x.k === P.ui.val(f, 'src'));
                if (!o) return false;
                try {
                    const n = await q(TB.sb.rpc('travelbase_copy_packlist', { p_source_trip_id: o.tid, p_target_trip_id: tripId, p_person: o.p, p_target_person: person }));
                    if (onDone) await onDone(n);
                    alert(n ? `${n} Gegenstände übernommen.` : 'Alle Gegenstände sind schon in der Liste.');
                } catch (e) { alert('⚠️ Import fehlgeschlagen: ' + TB.errorText(e)); return false; }
            }
        });
    }

    /* ---------- Packliste der Vorlage ---------- */
    let H = null, items = [], limits = {}, cur = '', online = false, v2 = true, fields = OLD + ', shared', loaded = false;
    /* alle Reisende mit Schlüssel; angezeigt werden nur die vom Admin gewählten (host.shown() → Schlüssel, fehlt = alle).
       Ausgeblendete behalten ihre Gegenstände in der Datenbank. */
    const allPeople = () => ((H && H.persons && H.persons()) || []).filter(p => p && p.key);
    const shownKeys = () => { const s = H && H.shown && H.shown(); return Array.isArray(s) ? s.map(String) : null; };
    const people = () => {
        const all = allPeople(), sk = shownKeys(), ps = sk ? all.filter(p => sk.includes(String(p.key))) : all;
        return ps.length ? ps : all.length ? all : [{ key: 'gemeinsam', name: 'Gemeinsam' }];
    };
    function editShown() {
        const P = PL(), all = allPeople();
        if (!P || !H.setShown || H.role !== 'admin' || !all.length) return;
        const sk = shownKeys(), u = P.ui;
        P.sheet({
            title: 'Wer hat eine Packliste?',
            body: `<p class="note">Nur die gewählten Personen erscheinen in der Packliste. Ausgeblendete behalten ihre Gegenstände und lassen sich jederzeit wieder einblenden.</p>
                <fieldset class="pl-who">${all.map((x, i) => `<label class="pl-check"><input type="checkbox" name="pp${i}"${!sk || sk.includes(String(x.key)) ? ' checked' : ''}><span>${esc(x.name || x.key)}${items.some(it => it.person === x.key) ? ` <small class="pk-mute">(${items.filter(it => it.person === x.key).length} Gegenstände)</small>` : ''}</span></label>`).join('')}</fieldset>`,
            done: f => {
                const list = all.filter((x, i) => f.elements['pp' + i].checked).map(x => x.key);
                if (!list.length) { alert('Bitte mindestens eine Person wählen.'); return false; }
                Promise.resolve(H.setShown(list)).then(() => render());
            }
        });
    }
    const pName = k => { const p = people().find(x => x.key === k); return p ? p.name || k : k; };
    const CK = () => `pack_${H.slug}`;
    async function fetchAll() {
        try { return await q(TB.sb.from('travelbase_packlist_items').select(fields).eq('trip_id', H.tripId).order('sort_order').order('name')); }
        catch (e) { if (!v2 || TB.isNetErr(e) || !/shared|column/i.test(String(e && e.message))) throw e; v2 = false; fields = OLD; return fetchAll(); }
    }
    async function load() {
        try {
            const [rows, lim] = await Promise.all([fetchAll(), loadLimits(H.tripId)]);
            items = rows; limits = lim || {}; H.limitsOn = !!lim; online = true;
            TB.cacheSet(CK(), items);
        } catch (e) {
            online = false; items = TB.cacheGet(CK()) || []; limits = TB.cacheGet('packlimits_' + H.tripId) || {};
            if (!TB.isNetErr(e)) console.error('Packliste laden', e);
        }
        loaded = true; render();
    }
    function editable() {
        if (online && navigator.onLine) return true;
        alert('📴 Offline – Änderungen an der Packliste sind gerade nicht möglich. Bitte später erneut versuchen.');
        return false;
    }
    async function write(fn) {
        try { await fn(); TB.cacheSet(CK(), items); render(); }
        catch (e) { alert('⚠️ Speichern fehlgeschlagen: ' + TB.errorText(e)); await load(); }
    }
    function update(it, patch) {
        if (!editable()) return render();
        Object.assign(it, patch); render();
        write(() => q(TB.sb.from('travelbase_packlist_items').update(patch).eq('id', it.id)));
    }

    /* ---------- Suche & Filter ---------- */
    const FK = 'tb_pack_filter';
    const F = { st: 'all', loc: '', cat: '', q: '', open: false };
    try { const o = JSON.parse(localStorage.getItem(FK)) || {}; if (o.st === 'open' || o.st === 'packed') F.st = o.st; F.loc = String(o.loc || ''); F.cat = String(o.cat || ''); } catch (e) { /* ohne Speicher */ }
    const saveF = () => { try { localStorage.setItem(FK, JSON.stringify({ st: F.st, loc: F.loc, cat: F.cat })); } catch (e) { /* Speicher voll/gesperrt */ } };
    const needle = () => F.q.trim().toLowerCase();
    const qOk = i => { const t = needle(); return !t || String(i.name || '').toLowerCase().includes(t) || String(i.cat || '').toLowerCase().includes(t); };
    /* pass(i, ohne) – alle Filter außer dem genannten (für die Anzahl an Chips/Menüs) */
    const pass = (i, skip) => qOk(i) && (skip === 'st' || F.st === 'all' || (F.st === 'open' ? !i.packed : !!i.packed))
        && (skip === 'loc' || !F.loc || i.loc === F.loc) && (skip === 'cat' || !F.cat || i.cat === F.cat);
    const isFiltered = () => !!(needle() || F.st !== 'all' || F.loc || F.cat);
    /* Treffer markieren: Teile einzeln escapen, Fundstellen in <mark> */
    function hl(s) {
        const str = String(s ?? ''), t = needle();
        if (!t) return esc(str);
        const low = str.toLowerCase(); let out = '', i = 0, k;
        while ((k = low.indexOf(t, i)) > -1) { out += esc(str.slice(i, k)) + '<mark class="pk-hit">' + esc(str.slice(k, k + t.length)) + '</mark>'; i = k + t.length; }
        return out + esc(str.slice(i));
    }
    const rowHtml = i => `<tr class="sw-row${i.packed ? ' is-packed' : ''}">
            <td class="c"><input type="checkbox" class="pack-check" data-pk="pack" data-id="${esc(i.id)}"${i.packed ? ' checked' : ''} aria-label="Eingepackt"></td>
            <td><strong>${hl(i.name)}</strong>${i.shared ? `<span class="pk-badge">${ic('users')}Gemeinsam</span>` : ''}</td>
            <td><select class="table-select" data-pk="type" data-id="${esc(i.id)}" aria-label="Gewichtstyp">${TYPES.map(t => `<option${t === i.type ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></td>
            <td><select class="table-select" data-pk="loc" data-id="${esc(i.id)}" aria-label="Packort">${[...new Set([...LOCS, i.loc])].map(t => `<option${t === i.loc ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></td>
            <td class="c"><button class="qty-btn" type="button" data-pk="qty" data-d="-1" data-id="${esc(i.id)}" aria-label="Weniger">−</button><span>${+i.qty || 1}</span><button class="qty-btn" type="button" data-pk="qty" data-d="1" data-id="${esc(i.id)}" aria-label="Mehr">+</button></td>
            <td class="r">${+i.weight || 0} g</td><td class="r pk-tot">${wt(i)} g</td>
            <td class="sw-acts"><button class="icon-act sw-edit" type="button" data-pk="edit" data-id="${esc(i.id)}" aria-label="Bearbeiten" title="Bearbeiten">${ic('pencil')}</button><button class="icon-act del sw-del" type="button" data-pk="del" data-id="${esc(i.id)}" aria-label="Löschen" title="Löschen">${ic('trash')}</button></td></tr>`;
    const otherHtml = i => `<tr class="pk-other"><td class="c">${ic('users')}</td><td><strong>${hl(i.name)}</strong><span class="pk-badge">trägt ${esc(pName(i.person))}</span></td><td colspan="3" class="pk-mute">nicht einpacken</td><td class="r">${+i.weight || 0} g</td><td class="r pk-mute">–</td><td></td></tr>`;
    function listHtml(mine, others) {
        const vis = mine.filter(i => pass(i)), cats = [...new Set(vis.map(i => i.cat))];
        /* Gemeinsames der anderen wird nicht eingepackt: nur ohne Status-/Packort-Filter, Suche und Kategorie gelten */
        const oth = F.st === 'all' && !F.loc ? others.filter(i => qOk(i) && (!F.cat || i.cat === F.cat)) : [];
        if (!vis.length && !oth.length) return `<p class="note pk-none">Keine Gegenstände passen zur Suche bzw. zum Filter.</p>`;
        const tbody = cats.map(c => `<tr><td colspan="8" class="pack-table-cat">${esc(c)}</td></tr>` + vis.filter(i => i.cat === c).map(rowHtml).join('')).join('')
            + (oth.length ? `<tr><td colspan="8" class="pack-table-cat">Gemeinsam – tragen andere</td></tr>` + oth.map(otherHtml).join('') : '');
        return `<div class="tw pk-table"><table><thead><tr><th class="c">Packen</th><th>Gegenstand</th><th>Gewichtstyp</th><th>Packort</th><th class="c">Anzahl</th><th class="r">Stk (g)</th><th class="r">Gesamt (g)</th><th class="c">Aktionen</th></tr></thead><tbody>${tbody}</tbody></table></div>`;
    }
    function ddHtml(key, label, all, list) {
        const cnt = v => list.filter(i => pass(i, key) && (!v || i[key] === v)).length, on = F[key];
        return `<details class="pk-dd"><summary class="pk-chip dd${on ? ' on' : ''}">${esc(on || label)}${ic('chevronDown')}</summary><div class="pk-menu" role="menu">
            <button type="button" role="menuitemradio" aria-checked="${!on}" class="${on ? '' : 'on'}" data-pk="f-${key}" data-v="">${esc(all)}<small>${cnt('')}</small></button>
            ${[...new Set([...(key === 'loc' ? LOCS : []), ...list.map(i => i[key])].filter(v => v && list.some(i => i[key] === v)))].map(v => `<button type="button" role="menuitemradio" aria-checked="${v === on}" class="${v === on ? 'on' : ''}" data-pk="f-${key}" data-v="${esc(v)}">${esc(v)}<small>${cnt(v)}</small></button>`).join('')}</div></details>`;
    }
    function filterHtml(mine) {
        const n = st => mine.filter(i => pass(i, 'st') && (st === 'all' || (st === 'open' ? !i.packed : !!i.packed))).length;
        const chip = (st, label) => `<button type="button" class="pk-chip${F.st === st ? ' on' : ''}" aria-pressed="${F.st === st}" data-pk="f-st" data-v="${st}">${label}<small>${n(st)}</small></button>`;
        const shown = mine.filter(i => pass(i)).length;
        return `<label class="pk-q"${F.open || needle() ? '' : ' data-closed'}>${ic('search')}<input type="search" class="pk-q-in" value="${esc(F.q)}" placeholder="Packliste durchsuchen …" aria-label="Packliste durchsuchen" enterkeyhint="search"></label>
            <div class="pk-chips">${chip('all', 'Alle')}${chip('open', 'Offen')}${chip('packed', 'Eingepackt')}${ddHtml('loc', 'Packort', 'Alle Packorte', mine)}${ddHtml('cat', 'Kategorie', 'Alle Kategorien', mine)}</div>
            ${isFiltered() ? `<p class="pk-fnote"><span>${shown} von ${mine.length} Gegenständen</span><button type="button" class="pk-reset" data-pk="f-reset">Filter zurücksetzen</button></p>` : ''}`;
    }
    /* nur Filterzeile + Liste neu (beim Tippen), Suchfeld bleibt erhalten */
    function paintList() {
        const root = document.getElementById('pack'), fl = root && root.querySelector('.pk-filter'), li = root && root.querySelector('.pk-list');
        if (!fl || !li) return render();
        const mine = items.filter(i => i.person === cur), others = items.filter(i => i.person !== cur && i.shared && people().some(p => p.key === i.person));
        const qi = fl.querySelector('.pk-q-in'), keep = qi && document.activeElement === qi ? [qi.selectionStart, qi.selectionEnd] : null;
        const tmp = document.createElement('div'); tmp.innerHTML = filterHtml(mine);
        [...fl.children].forEach(c => { if (!c.classList.contains('pk-q')) c.remove(); });
        [...tmp.children].forEach(c => { if (!c.classList.contains('pk-q')) fl.appendChild(c); });
        li.innerHTML = listHtml(mine, others);
        if (keep && qi) { qi.focus(); try { qi.setSelectionRange(keep[0], keep[1]); } catch (e) { /* type=search ohne Auswahl */ } }
    }

    function render() {
        const root = document.getElementById('pack');
        if (!root || !H) return;
        const ps = people();
        if (!ps.some(p => p.key === cur)) cur = ps[0].key;
        const mine = items.filter(i => i.person === cur), others = items.filter(i => i.person !== cur && i.shared && ps.some(p => p.key === i.person));
        let bag = 0, body = 0, n = 0; const used = {};
        mine.forEach(i => { if (!i.packed) return; n++; if (worn(i)) body += wt(i); else { bag += wt(i); used[i.loc] = (used[i.loc] || 0) + wt(i); } });
        const p = ps.find(x => x.key === cur) || {}, pc = col(p.color, '');
        root.style.setProperty('--pc', pc || 'var(--p1)');
        root.classList.toggle('pk-c', !!pc);
        const cats = [...new Set(mine.map(i => i.cat))];
        const can = online;
        const catW = cats.map(c => ({ c, g: mine.filter(i => i.cat === c && i.packed).reduce((s, i) => s + wt(i), 0) })).filter(x => x.g).sort((a, b) => b.g - a.g), maxW = Math.max(1, ...catW.map(x => x.g));
        root.innerHTML = `<div class="box pk-box">
                ${ps.length > 1 ? `<div class="sub-tabs pk-people">${ps.map(x => `<button class="tab${x.key === cur ? ' on' : ''}" type="button" data-pk="person" data-k="${esc(x.key)}"><span>${ic('backpack')}</span>${esc(x.name || x.key)}</button>`).join('')}</div>` : ''}
                <div class="mh"><h2 id="packlistTitle">${ic('backpack')}Packliste${ps.length > 1 || ps[0].key !== 'gemeinsam' ? ` (${esc(pName(cur))})` : ''}</h2>
                    <span class="pk-head-acts">${mine.length ? `<button type="button" class="ql-edit pk-search-tg${F.open || needle() ? ' on' : ''}" data-pk="f-search" aria-label="Packliste durchsuchen" aria-expanded="${F.open || !!needle()}" title="Suchen">${ic('search')}</button>` : ''}${H.role === 'admin' && H.setShown && allPeople().length ? `<button type="button" class="ql-edit" data-pk="people" aria-label="Personen wählen" title="Wer hat eine Packliste?">${ic('users')}</button>` : ''}<button type="button" class="pk-add" data-pk="add"${can ? '' : ' disabled'}>${ic('plus')}<span>Gegenstand</span></button></span></div>
                <div class="pk-acts">
                    <button class="btn-action ok" type="button" data-pk="all" data-v="1"${can ? '' : ' disabled'}>${ic('checkCircle')}Alle einpacken</button>
                    <button class="btn-action danger" type="button" data-pk="all" data-v="0"${can ? '' : ' disabled'}>${ic('xCircle')}Alle auspacken</button>
                    <button class="btn-action" type="button" data-pk="import"${can ? '' : ' disabled'}>${ic('download')}Aus anderer Reise importieren</button>
                    ${H.limitsOn ? `<button class="btn-action" type="button" data-pk="limits"${can ? '' : ' disabled'}>${ic('scale')}Gepäcklimit</button>` : ''}
                    <button class="btn-action" type="button" data-pk="csv"${mine.length ? '' : ' disabled'}>${ic('table')}CSV Export</button>
                </div>
                ${online || !loaded ? '' : `<div class="tb-banner">${ic('wifiOff')}<span>Offline – du siehst den letzten Stand. Bearbeiten ist erst wieder mit Internet möglich.</span></div>`}
                <div class="pack-summary">
                    <div><span class="pack-stat-val">${kg(bag)}</span><div class="pack-stat-lbl">Gepäck (Rucksack/Taschen)</div></div>
                    <div><span class="pack-stat-val">${kg(body)}</span><div class="pack-stat-lbl">Am Körper getragen</div></div>
                    <div><span class="pack-stat-val">${kg(bag + body)}</span><div class="pack-stat-lbl">Gesamtgewicht</div></div>
                    <div><span class="pack-stat-val">${n} / ${mine.length}</span><div class="pack-stat-lbl">Gegenstände eingepackt</div></div>
                </div>
                <div class="pk-limits">${limitBars(used, limits[cur])}</div>
                ${mine.length || others.length ? `<div class="pk-filter">${filterHtml(mine)}</div><div class="pk-list">${listHtml(mine, others)}</div>`
                    : `<div class="pk-empty"><p class="note">${loaded ? 'Die Packliste ist noch leer. Lege Gegenstände an oder übernimm eine Liste aus einer früheren Reise.' : 'Lade Packliste …'}</p>${loaded ? `<button class="btn-action" type="button" data-pk="import"${can ? '' : ' disabled'}>${ic('download')}Aus anderer Reise importieren</button>` : ''}</div>`}
            </div>
            ${catW.length ? `<div class="box"><h2>${ic('pie')}Gewicht je Kategorie</h2><p class="note">Nur eingepackte Gegenstände.</p>${catW.map(x => `<div class="pk-cat"><div class="pk-limit-top"><b>${esc(x.c)}</b><span>${kg(x.g)} · ${Math.round(x.g / (bag + body || 1) * 100)} %</span></div><div class="pk-limit-bar"><i style="width:${(x.g / maxW * 100).toFixed(1)}%"></i></div></div>`).join('')}</div>` : ''}`;
        if (window.TBTripMobile && TBTripMobile.setTile) TBTripMobile.setTile('pack', { text: items.length ? `${n}/${mine.length} · ${kg(bag + body)}` : 'Noch leer' });
    }

    function editItem(it) {
        const P = PL(); if (!P || !editable()) return;
        const u = P.ui, ps = people(), isNew = !it, x = it || { cat: (items.filter(i => i.person === cur).slice(-1)[0] || {}).cat || CATS[0], type: 'Basis', loc: 'Aufgabegepäck', qty: 1, weight: '', shared: false, person: cur };
        const catList = [...new Set([...items.map(i => i.cat), ...CATS])];
        P.sheet({
            title: isNew ? 'Neuer Gegenstand' : 'Gegenstand bearbeiten', submit: isNew ? 'Hinzufügen' : 'Speichern',
            body: u.field('Name', u.inp('name', x.name, 'required maxlength="120" placeholder="z. B. Regenjacke"'))
                + u.field('Kategorie', `<input name="cat" value="${esc(x.cat)}" list="pkCatList" maxlength="80" required><datalist id="pkCatList">${catList.map(c => `<option value="${esc(c)}">`).join('')}</datalist>`)
                + `<div class="pl-row">${u.field('Gewicht (g/Stück)', u.inp('weight', x.weight, 'type="number" min="0" inputmode="numeric"'))}${u.field('Anzahl', u.inp('qty', x.qty || 1, 'type="number" min="1" inputmode="numeric"'))}</div>`
                + `<div class="pl-row">${u.field('Typ', u.sel('type', x.type, TYPES.map(t => [t, t])))}${u.field('Packort', u.sel('loc', x.loc, [...new Set([...LOCS, x.loc])].map(t => [t, t])))}</div>`
                + (v2 && ps.length > 1 ? `<fieldset class="pl-who"><legend>Geteilte Ausrüstung</legend><label class="pl-check"><input type="checkbox" name="shared"${x.shared ? ' checked' : ''}><span>Gemeinsam (z. B. Kamera, Erste Hilfe) – wird nur einmal eingepackt</span></label>
                    ${u.field('Trägt', u.sel('carrier', x.person, ps.map(p => [p.key, p.name || p.key])))}</fieldset>` : ''),
            done: async f => {
                const name = u.val(f, 'name'), cat = u.val(f, 'cat');
                if (!name || !cat) { alert('Bitte Name und Kategorie eingeben.'); return false; }
                const patch = { name, cat, weight: Math.max(0, parseInt(u.val(f, 'weight'), 10) || 0), qty: Math.max(1, parseInt(u.val(f, 'qty'), 10) || 1), type: u.val(f, 'type'), loc: u.val(f, 'loc') };
                if (v2 && f.elements.shared) { patch.shared = f.elements.shared.checked; patch.person = u.val(f, 'carrier') || x.person; }
                if (!editable()) return false;
                if (isNew) {
                    const person = patch.person || cur, so = items.filter(i => i.person === person).reduce((m, i) => Math.max(m, i.sort_order || 0), -1) + 1;
                    await write(async () => { items.push(await q(TB.sb.from('travelbase_packlist_items').insert({ ...patch, person, trip_id: H.tripId, packed: false, sort_order: so }).select(fields).single())); });
                } else update(it, patch);
            }
        });
    }
    function csv() {
        const mine = items.filter(i => i.person === cur), c = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
        let out = 'Kategorie;Gegenstand;Anzahl;Gewicht / Stk. (g);Gesamtgewicht (g);Gewichtstyp;Packort;Gemeinsam;Gepackt\n';
        mine.forEach(i => { out += [c(i.cat), c(i.name), +i.qty || 1, +i.weight || 0, wt(i), c(i.type), c(i.loc), i.shared ? 'Ja' : 'Nein', i.packed ? 'Ja' : 'Nein'].join(';') + '\n'; });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob(['﻿' + out], { type: 'text/csv;charset=utf-8' }));
        a.download = `packliste_${cur}_${H.slug}.csv`; a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }
    function onClick(e) {
        const b = e.target.closest('[data-pk]');
        if (!b || b.tagName === 'SELECT') return;
        const a = b.dataset.pk, it = items.find(i => String(i.id) === b.dataset.id);
        if (a === 'pack') { if (it) update(it, { packed: b.checked }); }
        else if (a === 'person') { cur = b.dataset.k; render(); }
        else if (a === 'qty') { if (it) update(it, { qty: Math.max(1, (+it.qty || 1) + +b.dataset.d) }); }
        else if (a === 'edit') { if (it) editItem(it); }
        else if (a === 'del') { if (it && editable() && confirm(`„${it.name}“ löschen?`)) { items = items.filter(i => i !== it); write(() => q(TB.sb.from('travelbase_packlist_items').delete().eq('id', it.id))); } }
        else if (a === 'f-search') {
            F.open = !(F.open || needle());
            if (!F.open) F.q = '';
            render();
            const qi = document.querySelector('#pack .pk-q-in'); if (F.open && qi) qi.focus();
        }
        else if (a === 'f-st') { F.st = b.dataset.v; saveF(); paintList(); }
        else if (a === 'f-loc' || a === 'f-cat') { F[a.slice(2)] = b.dataset.v; saveF(); const d = b.closest('details'); if (d) d.open = false; paintList(); }
        else if (a === 'f-reset') { F.st = 'all'; F.loc = ''; F.cat = ''; F.q = ''; saveF(); const qi = document.querySelector('#pack .pk-q-in'); if (qi) qi.value = ''; paintList(); }
        else if (a === 'add') editItem(null);
        else if (a === 'people') editShown();
        else if (a === 'all') {
            if (!editable()) return;
            const v = b.dataset.v === '1'; items.filter(i => i.person === cur).forEach(i => { i.packed = v; });
            write(() => q(TB.sb.from('travelbase_packlist_items').update({ packed: v }).eq('trip_id', H.tripId).eq('person', cur)));
        }
        else if (a === 'import') { if (editable()) importDialog({ tripId: H.tripId, person: cur, label: pName(cur), onDone: load }); }
        else if (a === 'limits') { if (editable()) limitsSheet({ tripId: H.tripId, person: cur, label: pName(cur), limits: limits[cur], onDone: l => { limits[cur] = l; TB.cacheSet('packlimits_' + H.tripId, limits); render(); } }); }
        else if (a === 'csv') csv();
    }
    function onInput(e) {
        if (!e.target.classList.contains('pk-q-in')) return;
        F.q = e.target.value; paintList();
    }
    /* offenes Packort-/Kategorie-Menü: nur eins zugleich, Klick daneben oder Escape schließt */
    function onDoc(e) {
        document.querySelectorAll('#pack details.pk-dd[open]').forEach(d => {
            if (e.type === 'keydown' ? e.key === 'Escape' : !d.contains(e.target)) d.open = false;
        });
    }
    function onChange(e) {
        const s = e.target.closest('select[data-pk]');
        if (!s) return;
        const it = items.find(i => String(i.id) === s.dataset.id);
        if (it) update(it, { [s.dataset.pk]: s.value });
    }
    function mount(host) {
        if (!host || !window.TB || !TB.sb || !host.tripId || (host.role !== 'admin' && host.role !== 'member')) return;
        H = host;
        const el = document.getElementById('pack');
        if (!el) return;
        if (!el.dataset.pkBound) { el.dataset.pkBound = '1'; el.addEventListener('click', onClick); el.addEventListener('change', onChange); el.addEventListener('input', onInput);
            document.addEventListener('click', onDoc); document.addEventListener('keydown', onDoc); }
        window.TBPack.ready = true;
        render(); load();
    }
    window.TBPack = { mount, ready: false, refresh: () => render(), loadLimits, limitBars, limitsSheet, importDialog, worn, LIMIT_LOCS };
})();
