/* TravelBase – Packliste & Gewicht (Bereich #pack der Reise-Vorlage)
   Tabelle travelbase_packlist_items (eine Zeile je Gegenstand und Person, nur admin/member).
   TBPack.mount(host) baut die ganze Packliste in <div id="pack" class="pane">:
     host = { tripId, slug, role, persons() → [{ key, name, color }],     (Reisende aus den Etappen; ohne Reisende eine Liste „gemeinsam“)
              shown() → [Schlüssel] | undefined, setShown(list) }      (Admins: Knopf „Personen“ – wer eine Packliste hat, Daten packPeople)
   Weitere Funktionen:
     TBPack.loadLimits(tripId)            → { person: { Packort: Gramm } } | null (Tabelle fehlt) – Cache für offline
     TBPack.limitsSheet({ tripId, person, label, limits, onDone(limits) })   Gepäcklimit je Packort einstellen (kg)
     TBPack.limitBars(used, limits, plan) → HTML: Fortschritt je Packort (grün, ab 90 % gelb, darüber rot + Warnung; plan = Gewicht mit allem, heller Balken)
     TBPack.importDialog({ tripId, person, label, onDone(n) })  Packliste aus anderer eigener Reise übernehmen (RPC travelbase_copy_packlist)
   Kopf: Fortschritt, Gewicht jetzt / am Ende, Schnellfilter (besorgen · unsicher · geschätzt · ohne Gewicht), Menü „⋯“ (.pk-menu) mit allem Seltenen.
   Liste: Gruppen .pk-g (Kopf bleibt stehen, Häkchen = ganze Gruppe, einklappbar je Gerät in localStorage['tb_pack_fold_<slug>'], „+“ = Schnelleingabe
   „3x Socken 40 g“, parseQuick), Zeilen .pk-r (antippen = bearbeiten; ab 860 px Behälterbreite alle Spalten als Raster, sonst Unterzeile).
   Kategorie-Auswahl catField()/catBind(): aufklappbare Liste mit Suche und „neu anlegen“; „Kategorien verwalten“ (editCats) benennt um bzw. legt zusammen.
   „Mehrere auswählen“: SEL (Set der Ids), Leiste .pk-bar mit Einpacken · Ändern · Kopieren (zu anderer Person) · Löschen.
   Änderungen laufen über change()/remove()/insert() → Warteschlange write(), mit „Rückgängig“ (undoToast). Nach > 30 s im Hintergrund lädt die Liste neu.
   Suche & Filter: Lupe im Kopf (am Handy klappt sie das Suchfeld auf, ab 768 px steht es immer offen), Chips Alle · Offen · Eingepackt mit Anzahl,
   Knopf „Filter“ (.pk-fbtn) klappt .pk-fpanel auf: Vorbereitung · Gewicht · Packort · Kategorie (· Person), je Zeile mehrere wählbar, dazu Sortieren;
   aktive Filter als Chips (.pk-x), Gruppierung Nach Kategorie / Nach Packort (.pk-seg, am Handy im Filter-Bereich). Suche in Name + Kategorie, Treffer markiert.
   Filter + Gruppierung + Sortierung je Gerät in localStorage['tb_pack_filter'], die Suche nicht. Kategorien immer alphabetisch (Packorte: LOCS).
   „Gewicht je Kategorie“: Umschalter Nach Gewicht / A–Z, je Gerät in localStorage['tb_pack_catsort']. Neuzeichnen erhält den Fokus (keepFocus).
   Spalten aus Migration travelbase_packlist_status: weight_rough (Gewicht nur geschätzt → „≈“), prep have|buy|bought (Vorbereitung,
   Pille .pk-pp schaltet weiter), maybe (Unsicher: zählt extra, nicht im Gewicht; Einpacken macht es sicher, „Alles einpacken“ lässt es aus).
   Reiter „Alle Personen“ (cur = '*', ab 2 Personen): Überblick (Karten je Person, Gewicht je Person & Packort, Kategorien) ·
   Gesamtliste (alle Personen, Filter „Person“) · Besorgen (Einkaufsliste, Abhaken = gekauft); Ansicht in localStorage['tb_pack_all'].
   Gemeinsame Ausrüstung: shared = true, person = wer sie trägt (Gewicht zählt dort); bei den anderen nur als Hinweis „trägt X“.
   Ohne SQL-Update travelbase_budget (Spalte shared, Tabelle travelbase_pack_limits) bzw. travelbase_packlist_status läuft die Liste im alten Umfang. */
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
    function limitBars(used, limits, plan) {
        const locs = LIMIT_LOCS.filter(l => limits && limits[l] > 0);
        if (!locs.length) return '';
        return locs.map(l => {
            /* plan = alles auf der Liste (heller Balken): warnt schon vor dem Einpacken, wenn es am Ende zu schwer wird */
            const u = used[l] || 0, lim = limits[l], end = Math.max(u, (plan && plan[l]) || 0), pct = u / lim * 100;
            const cls = pct > 100 ? 'over' : pct >= 90 || end > lim ? 'near' : 'ok';
            const msg = pct > 100 ? `${kg(u - lim)} zu schwer` : end > lim ? `Mit allem ${kg(end)}, also ${kg(end - lim)} zu schwer` : '';
            const sub = msg ? `<small>${ic('alert')}${msg}</small>` : pct >= 90 ? `<small>Noch ${kg(lim - u)} frei</small>` : end > u ? `<small class="pk-lim-n">Mit allem ${kg(end)}</small>` : '';
            return `<div class="pk-limit ${cls}"><div class="pk-limit-top"><b>${esc(l)}</b><span>${kg(u)} / ${kg(lim)}</span></div>
                <div class="pk-limit-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(Math.min(pct, 100))}" aria-label="${esc(l)}"><i style="width:${Math.min(pct, 100).toFixed(1)}%"></i>${end > u && pct < 100 ? `<i class="pk-lim-plan" style="width:${(Math.min(end / lim * 100, 100) - pct).toFixed(1)}%"></i>` : ''}</div>
                ${sub}</div>`;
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
                    return { k, tid, p, t, c, label: `${t.title || t.slug} · ${p.charAt(0).toUpperCase() + p.slice(1)} (${c} ${c === 1 ? 'Gegenstand' : 'Gegenstände'})` }; })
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
                    alert(n ? `${n} ${n === 1 ? 'Gegenstand' : 'Gegenstände'} übernommen.` : 'Alle Gegenstände sind schon in der Liste.');
                } catch (e) { alert('⚠️ Import fehlgeschlagen: ' + TB.errorText(e)); return false; }
            }
        });
    }

    /* ---------- Packliste der Vorlage ---------- */
    let H = null, items = [], limits = {}, cur = '', online = false, v2 = true, v3 = true, fields = OLD + ', shared, weight_rough, prep, maybe', loaded = false;
    const ALL = '*';                                   /* Reiter „Alle Personen“ (Gesamtanalyse) */
    const PREP = { have: 'Vorhanden', buy: 'Besorgen', bought: 'Gekauft' }, PNEXT = { have: 'buy', buy: 'bought', bought: 'have' };
    const prepOf = i => v3 && (i.prep === 'buy' || i.prep === 'bought') ? i.prep : 'have';
    const rough = i => v3 && !!i.weight_rough;
    const maybe = i => v3 && !!i.maybe && !i.packed;
    const gram = (i, g) => `<span class="${rough(i) ? 'pk-est' : ''}">${rough(i) ? '≈ ' : ''}${g} g</span>`;
    /* alle Reisende mit Schlüssel; angezeigt werden nur die vom Admin gewählten (host.shown() → Schlüssel, fehlt = alle).
       Ausgeblendete behalten ihre Gegenstände in der Datenbank. */
    const allPeople = () => ((H && H.persons && H.persons()) || []).filter(p => p && p.key);
    const shownKeys = () => { const s = H && H.shown && H.shown(); return Array.isArray(s) ? s.map(String) : null; };
    const people = () => {
        const all = allPeople(), sk = shownKeys(), own = p => H.role === 'traveler' && !!H.person && p.key === H.person,   /* Mitreisend: die eigene Liste gibt es immer */
            ps = sk ? all.filter(p => sk.includes(String(p.key)) || own(p)) : all;
        return ps.length ? ps : all.length ? all : [{ key: 'gemeinsam', name: 'Gemeinsam' }];
    };
    function editShown() {
        const P = PL(), all = allPeople();
        if (!P || !H.setShown || H.role !== 'admin' || !all.length) return;
        const sk = shownKeys();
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
    const pDot = k => { const p = people().find(x => x.key === k) || {}; return `<span class="pk-who" style="--wc:${col(p.color, 'var(--p1)')}">${esc(p.name || k)}</span>`; };
    const CK = () => `pack_${H.slug}`;
    /* ohne Migration travelbase_packlist_status (weight_rough, prep, maybe) bzw. travelbase_budget (shared): älterer Umfang */
    async function fetchAll() {
        try { return await q(TB.sb.from('travelbase_packlist_items').select(fields).eq('trip_id', H.tripId).order('sort_order').order('name')); }
        catch (e) {
            if (TB.isNetErr(e) || !/column|weight_rough|prep|maybe|shared/i.test(String(e && e.message))) throw e;
            if (v3) { v3 = false; fields = OLD + ', shared'; return fetchAll(); }
            if (v2) { v2 = false; fields = OLD; return fetchAll(); }
            throw e;
        }
    }
    /* Ausgang für Einträge ohne Netz (outbox.js) */
    const OB = () => window.TBOutbox && TBOutbox.can() ? TBOutbox : null, PT = 'travelbase_packlist_items';
    const writable = () => online || !!OB();
    async function load() {
        try {
            const [rows, lim] = await Promise.all([fetchAll(), loadLimits(H.tripId)]);
            items = OB() ? OB().apply('travelbase_packlist_items', H.tripId, rows) : rows; limits = lim || {}; H.limitsOn = !!lim; online = true;
            TB.cacheSet(CK(), items);
        } catch (e) {
            online = false; items = TB.cacheGet(CK()) || []; if (OB()) items = OB().apply('travelbase_packlist_items', H.tripId, items); limits = TB.cacheGet('packlimits_' + H.tripId) || {};
            if (!TB.isNetErr(e)) console.error('Packliste laden', e);
        }
        loaded = true; render();
    }
    /* Rolle „Mitreisend“: alle Packlisten sehen, nur die eigene (host.person) ändern – RLS prüft dasselbe */
    const mayEdit = () => !H || H.role !== 'traveler' || (!!H.person && cur === H.person);
    function editable() {
        if (!mayEdit()) { if (TB.hint) TB.hint('Du kannst nur deine eigene Packliste ändern.', 'lock'); else alert('Du kannst nur deine eigene Packliste ändern.'); return false; }
        if ((online && navigator.onLine) || (loaded && OB())) return true;
        alert('📴 Offline – Änderungen an der Packliste sind gerade nicht möglich. Bitte später erneut versuchen.');
        return false;
    }
    /* Schreiben nacheinander (Warteschlange): Rückgängig kommt so nie vor der Änderung an. Nach einem Fehler gilt wieder der Server-Stand. */
    let chain = Promise.resolve(), pending = 0, failed = false;
    function write(fn, again) {
        pending++;
        chain = chain.then(async () => {
            let ok = true;
            try { await fn(); TB.cacheSet(CK(), items); if (again) render(); }
            catch (e) { ok = false; failed = true; alert('⚠️ Speichern fehlgeschlagen: ' + TB.errorText(e)); }
            pending--;
            if (failed && !pending) { failed = false; hideUndo(); await load(); }
            return ok;
        });
        return chain;
    }
    const T = () => TB.sb.from('travelbase_packlist_items');
    const chunks = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
    /* Paare [Gegenstand, Änderung] anwenden: gleiche Änderungen gehen in einer Anfrage an den Server */
    function applyPairs(pairs) {
        const by = new Map();
        pairs.forEach(([it, patch]) => { Object.assign(it, patch); const k = JSON.stringify(patch); if (!by.has(k)) by.set(k, { patch, ids: [] }); by.get(k).ids.push(it.id); });
        render();
        return write(async () => { for (const g of by.values()) for (const ids of chunks(g.ids, 80)) await (OB() ? OB().update(PT, ids, g.patch) : q(T().update(g.patch).in('id', ids))); });
    }
    /* list ändern (patch = Objekt oder Funktion je Gegenstand, null = unverändert); msg → Meldung mit „Rückgängig“ */
    function change(list, patch, msg) {
        if (!editable()) return render();
        const pairs = [], back = [];
        list.forEach(i => {
            const p = typeof patch === 'function' ? patch(i) : patch;
            if (!p) return;
            const d = {}, o = {};
            Object.keys(p).forEach(k => { if (i[k] !== p[k]) { d[k] = p[k]; o[k] = i[k]; } });
            if (Object.keys(d).length) { pairs.push([i, d]); back.push([i.id, o]); }
        });
        if (!pairs.length) return render();
        applyPairs(pairs);
        if (msg) undoToast(typeof msg === 'function' ? msg(pairs.length) : msg, () => applyPairs(back.map(([id, o]) => [items.find(i => i.id === id), o]).filter(x => x[0])));
    }
    const update = (it, patch, msg) => change([it], patch, msg);
    function remove(list) {
        if (!list.length || !editable()) return;
        const ids = list.map(i => i.id), copy = list.map(i => ({ ...i }));
        items = items.filter(i => !ids.includes(i.id)); render();
        write(async () => { for (const c of chunks(ids, 80)) await (OB() ? OB().remove(PT, c) : q(T().delete().in('id', c))); });
        undoToast(copy.length === 1 ? `„${copy[0].name}“ gelöscht` : `${copy.length} Gegenstände gelöscht`, () => {
            items = items.concat(copy); render();
            const back = copy.map(({ created_by, created_at, ...i }) => ({ ...i, trip_id: H.tripId }));
            write(() => OB() ? OB().insert(PT, back) : q(T().insert(back)));
        });
    }
    /* Neue Zeilen anlegen; liefert die gespeicherten Gegenstände (oder null bei Fehler) */
    async function insert(rows) {
        let out = null;
        const base = {};
        rows = rows.map(r => {
            if (base[r.person] == null) base[r.person] = items.filter(i => i.person === r.person).reduce((m, i) => Math.max(m, i.sort_order || 0), -1);
            return { packed: false, ...r, trip_id: H.tripId, sort_order: ++base[r.person] };
        });
        await write(async () => { out = OB() ? await OB().insert(PT, rows, fields) : await q(T().insert(rows).select(fields)); items.push(...out); }, true);
        return out;
    }
    let undoEl = null, undoT = 0;
    function hideUndo() { clearTimeout(undoT); if (undoEl) { undoEl.classList.remove('show'); undoEl.inert = true; } }
    function undoToast(text, fn) {
        if (!undoEl) {
            undoEl = document.createElement('div'); undoEl.className = 'pl-toast pk-undo'; undoEl.setAttribute('role', 'status');
            document.body.appendChild(undoEl);
        }
        clearTimeout(undoT); undoEl.inert = false;
        undoEl.innerHTML = `<span>${esc(text)}</span><button type="button">Rückgängig</button>`;
        undoEl.querySelector('button').onclick = () => { hideUndo(); if ((online && navigator.onLine) || OB()) fn(); else alert('📴 Offline – Rückgängig geht erst wieder mit Internet.'); };
        void undoEl.offsetWidth; undoEl.classList.add('show');
        undoT = setTimeout(hideUndo, 7000);
    }

    /* ---------- Kennzahlen ----------
       Gewicht = eingepackte Gegenstände (wie bisher); plan = alles auf der Liste außer „Unsicher“ (für die Gesamtanalyse);
       rough = davon nur geschätzt; may = „Unsicher“ (zählt extra). */
    function stats(list) {
        const s = { bag: 0, body: 0, used: {}, n: 0, total: list.length, rough: 0, may: 0, mayN: 0, buy: 0, plan: 0, planRough: 0, planLoc: {}, shared: 0 };
        list.forEach(i => {
            const g = wt(i);
            if (maybe(i)) { s.may += g; s.mayN++; } else {
                s.plan += g; if (rough(i)) s.planRough += g; s.planLoc[i.loc] = (s.planLoc[i.loc] || 0) + g; if (i.shared) s.shared += g;
            }
            if (prepOf(i) === 'buy') s.buy++;
            if (!i.packed) return;
            s.n++; if (rough(i)) s.rough += g;
            if (worn(i)) s.body += g; else { s.bag += g; s.used[i.loc] = (s.used[i.loc] || 0) + g; }
        });
        return s;
    }

    /* ---------- Suche & Filter ----------
       Schnell-Chips Alle · Offen · Eingepackt, Knopf „Filter“ klappt die Zeilen Vorbereitung · Gewicht · Packort · Kategorie
       (· Person in „Alle Personen“) auf; aktive Filter als Chips (antippen entfernt). Gruppierung nach Kategorie oder Packort. */
    const FK = 'tb_pack_filter', AK = 'tb_pack_all';
    const F = { st: '', prep: [], w: [], loc: [], cat: [], who: [], grp: 'cat', sort: 'abc', q: '', open: false, fo: false };
    let AV = 'sum', CS = 'w';                          /* CS: „Gewicht je Kategorie“ nach Gewicht (w) oder A–Z (abc), localStorage['tb_pack_catsort'] */
    try {
        const o = JSON.parse(localStorage.getItem(FK)) || {};
        if (o.st === 'open' || o.st === 'packed') F.st = o.st;
        ['prep', 'w', 'loc', 'cat'].forEach(k => { F[k] = [].concat(o[k] || []).map(String); });   /* früher ein einzelner Wert */
        if (o.sort === 'w' || o.sort === 'open') F.sort = o.sort;
        if (o.grp === 'loc') F.grp = 'loc';
        const a = localStorage.getItem(AK); if (a === 'list' || a === 'buy') AV = a;
        if (localStorage.getItem('tb_pack_catsort') === 'abc') CS = 'abc';
    } catch (e) { /* ohne Speicher */ }
    const saveF = () => { try { localStorage.setItem(FK, JSON.stringify({ st: F.st, prep: F.prep, w: F.w, loc: F.loc, cat: F.cat, grp: F.grp, sort: F.sort })); } catch (e) { /* Speicher voll/gesperrt */ } };
    const needle = () => F.q.trim().toLowerCase();
    const qOk = i => { const t = needle(); return !t || String(i.name || '').toLowerCase().includes(t) || String(i.cat || '').toLowerCase().includes(t); };
    const M = {
        st: (i, v) => v === 'open' ? !i.packed : !!i.packed,
        prep: (i, v) => v === 'maybe' ? maybe(i) : prepOf(i) === v,
        w: (i, v) => v === 'none' ? !(+i.weight) : !!(+i.weight) && (v === 'rough') === rough(i),
        loc: (i, v) => i.loc === v,
        cat: (i, v) => i.cat === v,
        who: (i, v) => i.person === v
    };
    const PANEL = ['prep', 'w', 'loc', 'cat', 'who'];
    const keyOn = k => !!F[k].length && (k !== 'who' || cur === ALL) && (k === 'loc' || k === 'cat' || k === 'st' || k === 'who' || v3);
    /* pass(i, ohne) – alle Filter außer dem genannten (für die Anzahl an den Chips) */
    const pass = (i, skip) => qOk(i) && Object.keys(M).every(k => k === skip || !keyOn(k) || (k === 'st' ? M.st(i, F.st) : F[k].some(v => M[k](i, v))));
    const panelN = () => PANEL.filter(keyOn).reduce((n, k) => n + F[k].length, 0);
    const clearF = () => { F.st = ''; F.q = ''; PANEL.forEach(k => { F[k] = []; }); saveF(); };
    const isFiltered = () => !!(needle() || F.st || panelN());
    const LABEL = {
        prep: { have: 'Vorhanden', buy: 'Besorgen', bought: 'Gekauft', maybe: 'Unsicher' },
        w: { exact: 'Gewogen', rough: 'Geschätzt', none: 'Ohne Gewicht' }
    };
    const vLabel = (k, v) => k === 'who' ? pName(v) : (LABEL[k] && LABEL[k][v]) || v;
    /* Treffer markieren: Teile einzeln escapen, Fundstellen in <mark> */
    function hl(s) {
        const str = String(s ?? ''), t = needle();
        if (!t) return esc(str);
        const low = str.toLowerCase(); let out = '', i = 0, k;
        while ((k = low.indexOf(t, i)) > -1) { out += esc(str.slice(i, k)) + '<mark class="pk-hit">' + esc(str.slice(k, k + t.length)) + '</mark>'; i = k + t.length; }
        return out + esc(str.slice(i));
    }
    const prepBtn = (i, cls) => `<button type="button" class="pk-pp ${cls || ''}" data-p="${prepOf(i)}" data-pk="prep" data-id="${esc(i.id)}" title="Antippen: Vorhanden → Besorgen → Gekauft" aria-label="Vorbereitung: ${PREP[prepOf(i)]} (ändern)">${prepOf(i) === 'bought' ? ic('check') : ''}${PREP[prepOf(i)]}</button>`;
    /* Zeile: breit (Behälter ≥ 860 px) alle Spalten, sonst Name + Unterzeile. Antippen = bearbeiten, im Auswahl-Modus = auswählen.
       sub = was die Gruppierung nicht schon sagt (Packort bzw. Kategorie) */
    function rowHtml(i, all) {
        const id = esc(i.id), n = +i.qty || 1, g = +i.weight || 0, sel = SEL && SEL.has(i.id), sub = F.grp === 'loc' ? hl(i.cat) : esc(i.loc);
        const badges = (all ? pDot(i.person) : '') + (i.shared ? `<span class="pk-badge">${ic('users')}Gemeinsam</span>` : '') + (maybe(i) ? '<span class="pk-may">? Unsicher</span>' : '');
        return `<div class="pk-r${SEL ? '' : ' sw-row'}${i.packed ? ' is-packed' : ''}${maybe(i) ? ' pk-maybe' : ''}${sel ? ' pk-sel' : ''}" data-row="${id}">
            <label class="pk-ck"><input type="checkbox" class="pack-check${SEL ? ' sq' : ''}" data-pk="${SEL ? 'sel' : 'pack'}" data-id="${id}"${(SEL ? sel : i.packed) ? ' checked' : ''} aria-label="${esc(i.name)} ${SEL ? 'auswählen' : 'eingepackt'}"></label>
            <div class="pk-m"><button type="button" class="pk-n" data-pk="${SEL ? 'sel' : 'edit'}" data-id="${id}">${hl(i.name)}</button>${badges}
                <span class="pk-sub">${n > 1 ? `<b>${n}×</b>` : ''}<span>${sub}</span>${v3 && prepOf(i) !== 'have' ? prepBtn(i) : ''}</span>${F.grp === 'loc' ? `<span class="pk-sub-w">${hl(i.cat)}</span>` : ''}</div>
            <span class="pk-col">${v3 ? prepBtn(i) : esc(i.type)}</span>
            <span class="pk-col"><select class="table-select" data-pk="loc" data-id="${id}" aria-label="Packort">${[...new Set([...LOCS, i.loc])].map(t => `<option${t === i.loc ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></span>
            <span class="pk-col pk-qty"><button class="qty-btn" type="button" data-pk="qty" data-d="-1" data-id="${id}" aria-label="Weniger"${n < 2 ? ' disabled' : ''}>−</button><span>${n}</span><button class="qty-btn" type="button" data-pk="qty" data-d="1" data-id="${id}" aria-label="Mehr">+</button></span>
            <span class="pk-w">${g ? gram(i, wt(i)) : '<span class="pk-now">– g</span>'}${n > 1 && g ? `<small>${n} × ${g} g</small>` : ''}</span>
            <span class="sw-acts"><button class="icon-act sw-edit" type="button" data-pk="edit" data-id="${id}" aria-label="Bearbeiten" title="Bearbeiten">${ic('pencil')}</button><button class="icon-act del sw-del" type="button" data-pk="del" data-id="${id}" aria-label="Löschen" title="Löschen">${ic('trash')}</button></span></div>`;
    }
    const otherHtml = i => `<div class="pk-r pk-other"><span class="pk-ck">${ic('users')}</span><div class="pk-m"><span class="pk-n">${hl(i.name)}</span><span class="pk-badge">trägt ${esc(pName(i.person))}</span></div><span class="pk-w">${+i.weight ? gram(i, wt(i)) : ''}</span></div>`;
    /* alphabetisch (deutsch, ohne Groß/Klein), damit alle Personen dieselbe Reihenfolge sehen */
    const abc = (a, b) => String(a || '').localeCompare(String(b || ''), 'de', { sensitivity: 'base', numeric: true });
    const byName = (a, b) => abc(a.name, b.name);
    const SORTS = { abc: 'A–Z', w: 'Schwerste zuerst', open: 'Offene zuerst' };
    const sorter = () => F.sort === 'w' ? (a, b) => wt(b) - wt(a) || byName(a, b) : F.sort === 'open' ? (a, b) => !!a.packed - !!b.packed || byName(a, b) : byName;
    /* Eingeklappte Gruppen je Reise und Gerät; Suche und Filter zeigen immer alles */
    let FOLD = null;
    const foldKey = () => 'tb_pack_fold_' + H.slug;
    const folds = () => { if (!FOLD) { try { FOLD = new Set(JSON.parse(localStorage.getItem(foldKey())) || []); } catch (e) { FOLD = new Set(); } } return FOLD; };
    const saveFold = () => { try { localStorage.setItem(foldKey(), JSON.stringify([...folds()])); } catch (e) { /* Speicher gesperrt */ } };
    const fk = c => (F.grp === 'loc' ? 'loc:' : 'cat:') + c;
    const groupsOf = vis => F.grp === 'loc' ? [...new Set([...LOCS, ...vis.map(i => i.loc)])].filter(l => vis.some(i => i.loc === l)) : [...new Set(vis.map(i => i.cat))].sort(abc);
    const inGroup = c => ctx().mine.filter(i => pass(i) && i[F.grp === 'loc' ? 'loc' : 'cat'] === c);
    let SEL = null;                                    /* Auswahl-Modus: Set der Ids, sonst null */
    let QA = null;                                     /* Schnelleingabe unter einer Kategorie: { g, v } */
    function groupHtml(c, list, all) {
        const n = list.filter(i => i.packed).length, need = list.filter(i => !maybe(i)), g = need.reduce((s, i) => s + wt(i), 0), done = n === list.length;
        const shut = !SEL && !isFiltered() && folds().has(fk(c)), can = writable() && mayEdit() && !all, ck = SEL ? list.every(i => SEL.has(i.id)) : done, part = !ck && (SEL ? list.some(i => SEL.has(i.id)) : n > 0);
        return `<section data-g="${esc(c)}" class="pk-g${shut ? ' shut' : ''}${done ? ' done' : ''}">
            <div class="pk-gh">${can || SEL ? `<label class="pk-ck"><input type="checkbox" class="pack-check${SEL ? ' sq' : ''}${part ? ' part' : ''}" data-pk="g-check" data-g="${esc(c)}"${ck ? ' checked' : ''} aria-label="${esc(c)}: alle ${SEL ? 'auswählen' : 'einpacken'}"></label>` : ''}
                <button type="button" class="pk-gb" data-pk="fold" data-g="${esc(c)}" aria-expanded="${!shut}"><b>${esc(c)}</b><small>${n}/${list.length} · ${kg(g)}</small>${ic('chevronDown')}</button>
                ${can && !SEL && F.grp !== 'loc' ? `<button type="button" class="ql-edit pk-gadd" data-pk="qa" data-g="${esc(c)}" aria-label="Gegenstand in ${esc(c)} hinzufügen" title="Hier hinzufügen">${ic('plus')}</button>` : ''}</div>
            ${QA && QA.g === c && can && !SEL ? `<form class="pk-qa"><input class="pk-qa-in" value="${esc(QA.v)}" maxlength="140" placeholder="z. B. 3x Socken 40 g" aria-label="Neuer Gegenstand in ${esc(c)}" enterkeyhint="done" autocomplete="off"><button type="submit" class="btn-action" aria-label="Hinzufügen">${ic('check')}<span>Hinzufügen</span></button><button type="button" class="ql-edit" data-pk="qa-x" aria-label="Schließen">${ic('x')}</button></form>` : ''}
            ${shut ? '' : `<div class="pk-rows">${list.map(i => rowHtml(i, all)).join('')}</div>`}</section>`;
    }
    function listHtml(mine, others, all) {
        const vis = mine.filter(i => pass(i)).sort(sorter()), g = F.grp === 'loc' ? 'loc' : 'cat';
        /* Gemeinsames der anderen wird nicht eingepackt: nur ohne Status-/Packort-/Vorbereitungs-Filter, Suche und Kategorie gelten */
        const oth = !SEL && !F.st && !keyOn('loc') && !keyOn('prep') && !keyOn('w') ? others.filter(i => qOk(i) && (!keyOn('cat') || F.cat.includes(i.cat))) : [];
        if (!vis.length && !oth.length) return `<p class="note pk-none">${F.st === 'open' && !needle() && !panelN() ? 'Alles eingepackt. Gute Reise!' : 'Keine Gegenstände passen zur Suche bzw. zum Filter.'}</p>`;
        return `<div class="pk-cols" aria-hidden="true"><span></span><span>Gegenstand</span><span>${v3 ? 'Vorbereitung' : 'Gewichtstyp'}</span><span>Packort</span><span>Anzahl</span><span>Gewicht</span><span></span></div>`
            + groupsOf(vis).map(c => groupHtml(c, vis.filter(i => i[g] === c), all)).join('')
            + (oth.length ? `<section class="pk-g"><div class="pk-gh"><span class="pk-gb"><b>Gemeinsam, tragen andere</b><small>${oth.length}</small></span></div><div class="pk-rows">${oth.sort(byName).map(otherHtml).join('')}</div></section>` : '');
    }
    function panelHtml(list) {
        const vals = {
            prep: v3 ? ['have', 'buy', 'bought', 'maybe'] : [],
            w: v3 ? ['exact', 'rough', 'none'] : [],
            loc: [...new Set([...LOCS, ...list.map(i => i.loc), ...F.loc])],
            cat: [...new Set([...list.map(i => i.cat), ...F.cat])].sort(abc),
            who: cur === ALL ? people().map(p => p.key) : []
        };
        const NAME = { prep: 'Vorbereitung', w: 'Gewicht', loc: 'Packort', cat: 'Kategorie', who: 'Person' };
        return `<div class="pk-fpanel" id="pkFilter">${PANEL.map(k => {
            const chips = vals[k].map(v => ({ v, n: list.filter(i => pass(i, k) && M[k](i, v)).length })).filter(x => x.n || F[k].includes(x.v));
            return chips.length ? `<div class="pk-frow"><span class="pk-flab">${NAME[k]}</span><div class="pk-chips">${chips.map(x => `<button type="button" class="pk-chip${F[k].includes(x.v) ? ' on' : ''}" aria-pressed="${F[k].includes(x.v)}" data-pk="f" data-k="${k}" data-v="${esc(x.v)}">${esc(vLabel(k, x.v))}<small>${x.n}</small></button>`).join('')}</div></div>` : '';
        }).join('')}
            <div class="pk-frow"><span class="pk-flab">Sortieren</span><div class="pk-chips">${Object.entries(SORTS).map(([k, l]) => `<button type="button" class="pk-chip${F.sort === k ? ' on' : ''}" aria-pressed="${F.sort === k}" data-pk="f-sort" data-v="${k}">${l}</button>`).join('')}</div></div>
            <div class="pk-frow pk-only-s"><span class="pk-flab">Gruppieren</span>${grpSeg()}</div></div>`;
    }
    const grpSeg = () => `<span class="pk-seg" role="group" aria-label="Gruppieren">${[['cat', 'Nach Kategorie'], ['loc', 'Nach Packort']].map(([k, l]) => `<button type="button" class="${(F.grp === 'loc') === (k === 'loc') ? 'on' : ''}" aria-pressed="${(F.grp === 'loc') === (k === 'loc')}" data-pk="f-grp" data-v="${k}">${l}</button>`).join('')}</span>`;
    function filterHtml(list) {
        const n = st => list.filter(i => pass(i, 'st') && (!st || M.st(i, st))).length;
        const chip = (st, label) => `<button type="button" class="pk-chip${F.st === st ? ' on' : ''}" aria-pressed="${F.st === st}" data-pk="f-st" data-v="${st}">${label}<small>${n(st)}</small></button>`;
        const shown = list.filter(i => pass(i)).length, nF = panelN();
        const active = F.fo ? '' : PANEL.filter(keyOn).flatMap(k => F[k].map(v => `<button type="button" class="pk-chip on pk-x" data-pk="f" data-k="${k}" data-v="${esc(v)}" aria-label="Filter ${esc(vLabel(k, v))} entfernen">${esc(vLabel(k, v))}${ic('x')}</button>`)).join('');
        return `<label class="pk-q"${F.open || needle() || cur === ALL ? '' : ' data-closed'}>${ic('search')}<input type="search" class="pk-q-in" value="${esc(F.q)}" placeholder="Packliste durchsuchen …" aria-label="Packliste durchsuchen" enterkeyhint="search"></label>
            <div class="pk-chips">${chip('', 'Alle')}${chip('open', 'Offen')}${chip('packed', 'Eingepackt')}
                <button type="button" class="pk-chip pk-fbtn${F.fo ? ' open' : ''}" data-pk="f-panel" aria-expanded="${F.fo}" aria-controls="pkFilter">${ic('filter')}Filter${nF ? `<b>${nF}</b>` : ''}${ic(F.fo ? 'chevronUp' : 'chevronDown')}</button>
                ${grpSeg()}</div>
            ${F.fo ? panelHtml(list) : ''}${active ? `<div class="pk-chips pk-active">${active}</div>` : ''}
            ${isFiltered() ? `<p class="pk-fnote"><span>${shown} von ${list.length} Gegenständen</span><button type="button" class="pk-reset" data-pk="f-reset">Filter zurücksetzen</button></p>` : ''}`;
    }
    /* Liste im aktuellen Reiter: Person (eigene + Gemeinsames der anderen) oder „Alle Personen“ */
    function ctx() {
        const ps = people();
        if (cur === ALL) return { mine: items.filter(i => ps.some(p => p.key === i.person)), others: [], all: true };
        return { mine: items.filter(i => i.person === cur), others: items.filter(i => i.person !== cur && i.shared && ps.some(p => p.key === i.person)), all: false };
    }
    /* Neu zeichnen, ohne dass die Seite springt (TB.patch/TB.hold) */
    const put = (el, html) => { if (TB.patch) TB.patch(el, html); else el.innerHTML = html; };
    const hold = fn => TB.hold ? TB.hold(fn) : fn();
    /* nur Filterzeile + Liste neu (beim Tippen), Suchfeld bleibt erhalten */
    function paintList() {
        const root = document.getElementById('pack'), fl = root && root.querySelector('.pk-filter'), li = root && root.querySelector('.pk-list');
        if (!fl || !li) return render();
        const c = ctx();
        const back = keepFocus(root);
        hold(() => { put(fl, filterHtml(c.mine)); put(li, listHtml(c.mine, c.others, c.all)); });
        back();
    }
    /* Neu zeichnen ersetzt das HTML: Fokus (Tastatur, Suchfeld, Schnelleingabe) danach wieder an dieselbe Stelle setzen */
    function keepFocus(root) {
        const a = document.activeElement;
        if (!a || !root.contains(a)) return () => {};
        const cls = ['pk-q-in', 'pk-qa-in'].find(c => a.classList.contains(c)), pos = cls ? [a.selectionStart, a.selectionEnd] : null;
        const at = cls ? '.' + cls : a.dataset.pk ? ['pk', 'id', 'k', 'v', 'g', 'd'].filter(k => a.dataset[k] != null).map(k => `[data-${k}="${CSS.escape(a.dataset[k])}"]`).join('') : '';
        return () => {
            const el = at && root.querySelector((cls ? '' : a.tagName) + at);
            if (!el || el === document.activeElement) return;
            el.focus({ preventScroll: true });
            if (pos) try { el.setSelectionRange(pos[0], pos[1]); } catch (e) { /* type=search ohne Auswahl */ }
        };
    }

    const stat = (val, lbl, cls) => `<div${cls ? ` class="${cls}"` : ''}><span class="pack-stat-val">${val}</span><div class="pack-stat-lbl">${lbl}</div></div>`;
    const catBox = (list, title, note, useAll) => {
        const w = i => useAll ? !maybe(i) : i.packed && !maybe(i);
        const catW = [...new Set(list.map(i => i.cat))].map(c => ({ c, g: list.filter(i => i.cat === c && w(i)).reduce((s, i) => s + wt(i), 0) })).filter(x => x.g).sort((a, b) => CS === 'abc' ? abc(a.c, b.c) : b.g - a.g);
        const maxW = Math.max(1, ...catW.map(x => x.g)), sum = catW.reduce((s, x) => s + x.g, 0) || 1;
        const seg = `<span class="pk-seg" role="group" aria-label="Sortierung">${[['w', 'Nach Gewicht'], ['abc', 'A–Z']].map(([k, l]) => `<button type="button" class="${CS === k ? 'on' : ''}" aria-pressed="${CS === k}" data-pk="catsort" data-v="${k}">${l}</button>`).join('')}</span>`;
        /* „Alle Personen“: Balken je Person eingefärbt (Farbe der Reisenden), darunter kg je Person */
        const ps = useAll ? people() : [], pc = p => col(p.color, 'var(--p1)');
        const bar = x => {
            if (!useAll) return `<div class="pk-limit-bar"><i style="width:${(x.g / maxW * 100).toFixed(1)}%"></i></div>`;
            const per = ps.map(p => ({ p, g: list.filter(i => i.cat === x.c && i.person === p.key && w(i)).reduce((t, i) => t + wt(i), 0) })).filter(y => y.g);
            return `<div class="pk-limit-bar pk-cat-st">${per.map(y => `<i style="width:${(y.g / maxW * 100).toFixed(2)}%;background:${pc(y.p)}" title="${esc(y.p.name || y.p.key)}: ${kg(y.g)}"></i>`).join('')}</div>
                <div class="pk-cat-who">${per.map(y => `<span style="--wc:${pc(y.p)}">${esc(y.p.name || y.p.key)} ${kg(y.g)}</span>`).join('')}</div>`;
        };
        return catW.length ? `<div class="box"><div class="mh"><h2>${ic('pie')}${title}</h2>${seg}</div><p class="note">${note}</p>${catW.map(x => `<div class="pk-cat"><div class="pk-limit-top"><b>${esc(x.c)}</b><span>${kg(x.g)} · ${Math.round(x.g / sum * 100)} %</span></div>${bar(x)}</div>`).join('')}</div>` : '';
    };
    const tabsHtml = ps => ps.length > 1 ? `<div class="sub-tabs pk-people"><button class="tab pk-all${cur === ALL ? ' on' : ''}" type="button" data-pk="person" data-k="${ALL}"><span>${ic('grid')}</span>Alle</button>${ps.map(x => `<button class="tab${x.key === cur ? ' on' : ''}" type="button" data-pk="person" data-k="${esc(x.key)}"><span>${ic('backpack')}</span>${esc(x.name || x.key)}</button>`).join('')}</div>` : '';

    /* „⋯“-Menü im Kopf: alles, was man selten braucht */
    const menuHtml = (can, mine) => {
        const it = (pk, icon, label, on, v) => `<button type="button" data-pk="${pk}"${v != null ? ` data-v="${v}"` : ''}${on ? '' : ' disabled'}>${ic(icon)}<span>${label}</span></button>`;
        const adm = H.role === 'admin' && H.setShown && allPeople().length, all = cur === ALL, ed = can && mine.length > 0, listOn = !all || AV === 'list';
        const canCat = online && (H.role !== 'traveler' || (!all && mayEdit())) && mine.length > 0;
        return `<details class="pk-menu"><summary class="ql-edit" aria-label="Weitere Aktionen" title="Weitere Aktionen">${ic('more')}</summary><div class="pk-menu-b">
            ${all ? '' : it('sel-on', 'checkCircle', 'Mehrere auswählen', ed)}
            ${listOn ? it('fold-all', 'layers', groupsOf(mine).every(c => folds().has(fk(c))) ? 'Alle Gruppen ausklappen' : 'Alle Gruppen einklappen', mine.length > 0) : ''}
            ${H.role === 'traveler' && all ? '' : it('cats', 'tag', 'Kategorien verwalten', canCat)}
            ${all ? '' : '<hr>' + it('all', 'check', 'Alles einpacken', ed, 1) + it('all', 'x', 'Alles auspacken', ed, 0)}
            <hr>${all || H.role === 'traveler' ? '' : it('import', 'download', 'Aus anderer Reise importieren', can)}
            ${!all && H.limitsOn ? it('limits', 'scale', 'Gepäcklimit', can) : ''}
            ${adm ? it('people', 'users', 'Wer hat eine Packliste?', true) : ''}
            ${it('export', 'doc', 'Exportieren (PDF, Bild, CSV …)', items.length > 0)}</div></details>`;
    };
    const banners = () => (online || !loaded ? '' : `<div class="tb-banner">${ic('wifiOff')}<span>Offline – du siehst den letzten Stand.${OB() ? ' Änderungen werden gemerkt und mit Internet übertragen.' : ' Bearbeiten ist erst wieder mit Internet möglich.'}</span></div>`);

    /* ---------- Reiter „Alle Personen“: Überblick · Gesamtliste · Besorgen ---------- */
    function renderAll(root, ps) {
        const c = ctx(), list = c.mine, s = stats(list), can = writable();
        const buyList = list.filter(i => prepOf(i) !== 'have');
        const seg = `<span class="pk-seg pk-av" role="group" aria-label="Ansicht">${[['sum', 'Überblick'], ['list', 'Gesamtliste'], ['buy', `Besorgen${s.buy ? ` (${s.buy})` : ''}`]].filter(x => v3 || x[0] !== 'buy').map(([k, l]) => `<button type="button" class="${AV === k ? 'on' : ''}" aria-pressed="${AV === k}" data-pk="av" data-v="${k}">${l}</button>`).join('')}</span>`;
        const view = AV === 'buy' && !v3 ? 'sum' : AV;
        let body = '';
        if (view === 'sum') {
            const per = ps.map(p => ({ p, s: stats(items.filter(i => i.person === p.key)) }));
            const LC = { 'Aufgabegepäck': 'var(--p1)', 'Handgepäck': 'color-mix(in srgb, var(--p1) 55%, var(--card))', 'Umhängetasche': 'color-mix(in srgb, var(--p1) 28%, var(--card))', 'Am Körper': 'color-mix(in srgb, var(--mute) 45%, var(--card))' };
            const maxP = Math.max(1, ...per.map(x => x.s.plan));
            body = `<div class="pk-pcards">${per.map(({ p, s: t }) => `<button type="button" class="pk-pcard" style="--pc:${col(p.color, 'var(--p1)')}" data-pk="person" data-k="${esc(p.key)}">
                    <span class="pk-pc-h"><b>${esc(p.name || p.key)}</b><small>${t.n}/${t.total} gepackt</small></span>
                    <span class="pk-pc-kg">${kg(t.plan)}</span>
                    <span class="pk-pc-sub">${t.planRough ? `<span class="pk-est">≈ ${kg(t.planRough)} geschätzt</span>` : t.plan ? 'alles gewogen' : 'noch leer'} · eingepackt ${kg(t.bag + t.body)}</span>
                    ${limitBars(t.used, limits[p.key], t.planLoc)}
                    ${t.buy || t.mayN ? `<span class="pk-pc-tags">${t.buy ? `<span class="pk-pp" data-p="buy">${t.buy} besorgen</span>` : ''}${t.mayN ? `<span class="pk-may">${t.mayN} unsicher · + ${kg(t.may)}</span>` : ''}</span>` : ''}</button>`).join('')}</div>
                <div class="box"><h2>${ic('scale')}Gewicht je Person &amp; Packort</h2><p class="note">Alles auf der Liste außer „Unsicher“. Antippen öffnet die Packliste der Person mit diesem Packort.</p>
                    ${per.map(({ p, s: t }) => `<div class="pk-stack"><b>${esc(p.name || p.key)}</b><span class="pk-stack-bar" style="width:${(t.plan / maxP * 100).toFixed(1)}%">${LOCS.filter(l => t.planLoc[l]).map(l => `<button type="button" style="flex:${t.planLoc[l]};background:${LC[l]}" data-pk="goloc" data-k="${esc(p.key)}" data-v="${esc(l)}" title="${esc(l)}: ${kg(t.planLoc[l])}" aria-label="${esc(p.name || p.key)} · ${esc(l)}: ${kg(t.planLoc[l])}"></button>`).join('')}</span><span class="pk-stack-kg">${kg(t.plan)}</span></div>`).join('')}
                    <div class="pk-leg">${LOCS.map(l => `<span><i style="background:${LC[l]}"></i>${esc(l)}</span>`).join('')}</div></div>
                ${catBox(list, 'Gewicht je Kategorie – alle Personen', 'Alles auf der Liste außer „Unsicher“.', true)}`;
        } else if (view === 'list') {
            body = list.length ? `<div class="box"><div class="pk-filter">${filterHtml(list)}</div><div class="pk-list">${listHtml(list, [], true)}</div></div>` : '';
        } else {
            const cats = [...new Set(buyList.map(i => i.cat))].sort(abc), open = buyList.filter(i => prepOf(i) === 'buy').length;
            body = `<div class="box"><h2>${ic('wallet')}Einkaufsliste</h2><p class="note">${open} noch zu besorgen · ${buyList.length - open} gekauft. Abhaken = gekauft. Auf „Besorgen“ setzt du Gegenstände in der Packliste der Person.</p>
                ${buyList.length ? cats.map(ct => `<div class="pk-buy-cat">${esc(ct)}</div>` + buyList.filter(i => i.cat === ct).sort((a, b) => (prepOf(a) === 'bought') - (prepOf(b) === 'bought') || byName(a, b)).map(i => `<label class="pk-buy${prepOf(i) === 'bought' ? ' done' : ''}"><input type="checkbox" class="pack-check" data-pk="bought" data-id="${esc(i.id)}"${prepOf(i) === 'bought' ? ' checked' : ''}${can ? '' : ' disabled'}><span class="pk-buy-n">${esc(i.name)}${(+i.qty || 1) > 1 ? ` ×${+i.qty}` : ''}</span>${pDot(i.person)}</label>`).join('')).join('') : '<p class="note pk-none">Nichts zu besorgen.</p>'}</div>`;
        }
        root.style.setProperty('--pcr', 'var(--p1)'); root.classList.remove('pk-c');
        put(root, `<div class="box pk-box">${tabsHtml(ps)}
                <div class="mh"><h2 id="packlistTitle">${ic('backpack')}Packliste – Alle Personen</h2>
                    <span class="pk-head-acts">${menuHtml(false, list)}</span></div>
                ${banners()}
                <div class="pk-avbar">${seg}</div>
                <div class="pack-summary">${stat(kg(s.plan), `Geplant gesamt (${ps.length} Personen)`)}${v2 ? stat(kg(s.shared), 'Gemeinsame Ausrüstung') : ''}${stat(`${s.n} / ${s.total}`, 'eingepackt')}${v3 ? stat(String(s.buy), 'noch besorgen', 'pk-s-buy') + stat(s.mayN ? `${s.mayN} · + ${kg(s.may)}` : '0', 'unsicher', 'pk-s-may') : ''}</div>
                ${list.length ? '' : `<p class="note">${loaded ? 'Noch keine Gegenstände.' : 'Lade Packliste …'}</p>`}
            </div>${list.length ? body : ''}`);
    }

    /* Kopf der Person: Fortschritt, Gewicht jetzt und am Ende, dazu Schnellfilter (Besorgen, Unsicher …) */
    function headHtml(s, list) {
        const pct = s.total ? s.n / s.total * 100 : 0, chip = (k, v, n, label, cls) => n ? `<button type="button" class="pk-chip pk-qf ${cls}${F[k].includes(v) ? ' on' : ''}" aria-pressed="${F[k].includes(v)}" data-pk="f" data-k="${k}" data-v="${v}"><b>${n}</b> ${label}</button>` : '';
        const noW = list.filter(i => !(+i.weight)).length, est = list.filter(rough).length;
        const quick = v3 ? chip('prep', 'buy', s.buy, 'besorgen', 'is-buy') + chip('prep', 'maybe', s.mayN, `unsicher${s.may ? `<span class="pk-qf-w"> · + ${kg(s.may)}</span>` : ''}`, 'is-may') + chip('w', 'rough', est, 'nur geschätzt', 'pk-qf-est') + chip('w', 'none', noW, 'ohne Gewicht', '') : '';
        return `<div class="pk-hero"><div class="pk-prog"><div class="pk-prog-t"><b>${s.n} von ${s.total}</b><span>eingepackt</span></div>
                <div class="pk-limit-bar" role="progressbar" aria-valuemin="0" aria-valuemax="${s.total}" aria-valuenow="${s.n}" aria-label="Eingepackt"><i style="width:${pct.toFixed(1)}%"></i></div></div>
            <dl><div><dt>Jetzt eingepackt</dt><dd>${kg(s.bag + s.body)}</dd></div><div><dt>Am Ende</dt><dd>${s.planRough ? '≈ ' : ''}${kg(s.plan)}</dd></div>${s.body ? `<div><dt>Am Körper</dt><dd>${kg(s.body)}</dd></div>` : ''}</dl>
            ${quick ? `<div class="pk-chips">${quick}</div>` : ''}</div>`;
    }

    function render() {
        const root = document.getElementById('pack');
        if (!root || !H) return;
        const back = keepFocus(root), hd = document.querySelector('.sticky-header');
        if (hd && hd.offsetHeight) document.documentElement.style.setProperty('--hdr-h', hd.offsetHeight + 'px');   /* Gruppenköpfe bleiben darunter stehen */
        hold(() => paint(root));
        back();
    }
    function paint(root) {
        const ps = people();
        if (cur === ALL && ps.length < 2) cur = '';
        if (cur !== ALL && !ps.some(p => p.key === cur)) cur = ps.some(p => p.key === H.person) ? H.person : ps[0].key;
        const c = ctx(), s = stats(c.mine);
        if (window.TBTripMobile && TBTripMobile.setTile) TBTripMobile.setTile('pack', { text: items.length ? `${s.n}/${s.total} · ${kg(s.bag + s.body)}` : 'Noch leer' });
        root.classList.toggle('pk-ro', !mayEdit());
        if (SEL) { const ids = new Set(c.mine.map(i => i.id)); SEL.forEach(id => { if (!ids.has(id)) SEL.delete(id); }); }
        document.body.classList.toggle('pk-selecting', !!SEL);
        paintBar();
        if (cur === ALL) return renderAll(root, ps);
        const mine = c.mine, others = c.others;
        const p = ps.find(x => x.key === cur) || {}, pc = col(p.color, '');
        root.style.removeProperty('--pc'); root.style.setProperty('--pcr', pc || 'var(--p1)');
        root.classList.toggle('pk-c', !!pc);
        const can = writable() && mayEdit();
        put(root, `<div class="box pk-box">
                ${tabsHtml(ps)}
                <div class="mh"><h2 id="packlistTitle">${ic('backpack')}Packliste${ps.length > 1 || ps[0].key !== 'gemeinsam' ? ` (${esc(pName(cur))})` : ''}</h2>
                    <span class="pk-head-acts">${mine.length ? `<button type="button" class="ql-edit pk-search-tg${F.open || needle() ? ' on' : ''}" data-pk="f-search" aria-label="Packliste durchsuchen" aria-expanded="${F.open || !!needle()}" title="Suchen">${ic('search')}</button>` : ''}${menuHtml(can, mine)}<button type="button" class="pk-add" data-pk="add"${can ? '' : ' disabled'}>${ic('plus')}<span>Gegenstand</span></button></span></div>
                ${mayEdit() ? '' : `<div class="tb-banner">${ic('eye')}<span>Nur Ansicht – ändern kannst du nur deine eigene Packliste.</span></div>`}
                ${banners()}
                ${mine.length ? headHtml(s, mine) : ''}
                <div class="pk-limits">${limitBars(s.used, limits[cur], s.planLoc)}</div>
                ${mine.length || others.length ? `<div class="pk-filter">${filterHtml(mine)}</div><div class="pk-list">${listHtml(mine, others, false)}</div>`
                    : `<div class="pk-empty"><p class="note">${loaded ? (!mayEdit() ? 'Diese Packliste ist noch leer.' : H.role === 'traveler' ? 'Deine Packliste ist noch leer. Lege den ersten Gegenstand an.' : 'Die Packliste ist noch leer. Lege Gegenstände an oder übernimm eine Liste aus einer früheren Reise.') : 'Lade Packliste …'}</p>${loaded && H.role !== 'traveler' ? `<button class="btn-action" type="button" data-pk="import"${can ? '' : ' disabled'}>${ic('download')}Aus anderer Reise importieren</button>` : ''}</div>`}
            </div>
            ${catBox(mine, 'Gewicht je Kategorie', 'Nur eingepackte Gegenstände.', false)}`);
    }

    /* ---------- Kategorie-Auswahl (Formular + Mehrfachänderung) ----------
       Knopf mit der gewählten Kategorie klappt eine Liste auf: suchen, antippen, oder den getippten Namen neu anlegen.
       Angeboten werden die in der Reise benutzten Kategorien, nur bei leerer Packliste die Vorgabe CATS. none = Text für „keine Änderung“. */
    const catCount = () => { const m = new Map(); items.forEach(i => { if (i.cat) m.set(i.cat, (m.get(i.cat) || 0) + 1); }); return m; };
    const sameCat = t => { const l = String(t || '').trim().toLowerCase(); return [...catCount().keys(), ...CATS].find(c => c.toLowerCase() === l); };
    const catField = (v, none) => `<div class="pl-field pk-cp"${none ? ` data-none="${esc(none)}"` : ''}><span id="pkCpL">Kategorie</span><input type="hidden" name="cat" value="${esc(v)}">
        <button type="button" class="pk-cp-b" aria-expanded="false" aria-controls="pkCpP" aria-labelledby="pkCpL pkCpV"><span id="pkCpV">${esc(v || none || 'Bitte wählen')}</span>${ic('chevronDown')}</button>
        <div class="pk-cp-p" id="pkCpP" hidden><label class="pk-q">${ic('search')}<input type="text" class="pk-cp-q" maxlength="80" placeholder="Suchen oder neu anlegen …" aria-label="Kategorie suchen oder neu anlegen" autocomplete="off" enterkeyhint="done"></label><div class="pk-cp-l"></div></div></div>`;
    function catBind(f, onPick) {
        const box = f.querySelector('.pk-cp'), hid = box.querySelector('[name=cat]'), btn = box.querySelector('.pk-cp-b'), pan = box.querySelector('.pk-cp-p'), qi = box.querySelector('.pk-cp-q'), li = box.querySelector('.pk-cp-l');
        const none = box.dataset.none;
        const set = v => { hid.value = v; box.querySelector('#pkCpV').textContent = v || none || 'Bitte wählen'; };
        const draw = () => {
            const n = catCount(), t = qi.value.trim(), low = t.toLowerCase(), all = n.size ? [...n.keys()] : CATS.slice();
            if (hid.value && !all.includes(hid.value)) all.push(hid.value);
            const hit = all.filter(c => c.toLowerCase().includes(low)).sort(abc);
            const opt = (v, label, cls, right) => `<button type="button" class="pk-cp-o${cls}" data-v="${esc(v)}">${label}${right}</button>`;
            li.innerHTML = (none && !t ? opt('', `<span>${esc(none)}</span>`, hid.value ? '' : ' on', '') : '')
                + hit.map(c => opt(c, `<span>${esc(c)}</span>`, c === hid.value ? ' on' : '', c === hid.value ? ic('check') : `<small>${n.get(c) || ''}</small>`)).join('')
                + (t && !all.some(c => c.toLowerCase() === low) ? opt(sameCat(t) || t, `${ic('plus')}<span>„${esc(sameCat(t) || t)}“ neu anlegen</span>`, ' new', '') : '');
        };
        const toggle = on => {
            pan.hidden = !on; btn.setAttribute('aria-expanded', String(on));
            if (!on) return;
            qi.value = ''; draw();
            if (matchMedia('(pointer: fine)').matches) qi.focus();
            const o = li.querySelector('.on'); if (o) li.scrollTop = o.offsetTop - li.offsetTop - li.clientHeight / 2;
            pan.scrollIntoView({ block: 'nearest' });
        };
        const pick = v => { set(v); toggle(false); btn.focus(); if (onPick) onPick(v); };
        btn.onclick = () => toggle(pan.hidden);
        qi.oninput = draw;
        li.onclick = e => { const o = e.target.closest('.pk-cp-o'); if (o) pick(o.dataset.v); };
        pan.onkeydown = e => {
            const os = [...li.querySelectorAll('.pk-cp-o')], at = os.indexOf(document.activeElement);
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); toggle(false); btn.focus(); }
            else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const x = os[at + (e.key === 'ArrowDown' ? 1 : -1)]; (x || qi).focus(); }
            /* Enter im Suchfeld: genauer Treffer, sonst erster Treffer bzw. neu anlegen */
            else if (e.key === 'Enter' && e.target === qi) { e.preventDefault(); const t = qi.value.trim().toLowerCase(), x = t && (os.find(o => o.dataset.v.toLowerCase() === t && !o.matches('.new')) || os[0]); if (x) pick(x.dataset.v); else toggle(false); }
        };
        return { set };
    }
    /* Auswahl als Chips statt Dropdown: alles sichtbar, ein Antippen */
    const radios = (label, name, v, opts, cls) => `<fieldset class="pk-rad ${cls || ''}"><legend>${label}</legend>${opts.map(([k, l, c]) => `<label><input type="radio" name="${name}" value="${esc(k)}"${String(v) === String(k) ? ' checked' : ''}><span${c ? ` style="--wc:${c}" class="pk-dot"` : ''}>${esc(l)}</span></label>`).join('')}</fieldset>`;
    const pOpts = list => list.map(p => [p.key, p.name || p.key, col(p.color, 'var(--p1)')]);
    /* üblicher Packort in dieser Kategorie (häufigster der Person, sonst aller) */
    function usualLoc(cat, person) {
        const n = {}; let l = items.filter(i => i.cat === cat && i.person === person); if (!l.length) l = items.filter(i => i.cat === cat);
        l.forEach(i => { n[i.loc] = (n[i.loc] || 0) + 1; });
        return Object.keys(n).sort((a, b) => n[b] - n[a])[0] || 'Aufgabegepäck';
    }

    function editItem(it) {
        const P = PL(); if (!P || !editable()) return;
        const u = P.ui, ps = people(), isNew = !it, last = items.filter(i => i.person === cur).slice(-1)[0] || {};
        const cat0 = F.cat.length === 1 ? F.cat[0] : last.cat || CATS[0];
        const x = it || { cat: cat0, type: 'Basis', loc: usualLoc(cat0, cur), qty: 1, weight: '', shared: false, person: cur, weight_rough: false, prep: 'have', maybe: false };
        const f = P.sheet({
            title: isNew ? 'Neuer Gegenstand' : 'Gegenstand bearbeiten', submit: isNew ? 'Hinzufügen' : 'Speichern',
            extra: isNew ? '' : `<button type="button" class="btn-action danger pl-del">${ic('trash')}Löschen</button>`,
            body: u.field('Name', u.inp('name', x.name, 'required maxlength="120" placeholder="z. B. Regenjacke" autocomplete="off"'))
                + '<p class="note pk-known" hidden></p>' + catField(x.cat)
                + `<div class="pl-row pk-fw">${u.field('Gewicht pro Stück (g)', u.inp('weight', +x.weight || '', 'type="number" min="0" inputmode="numeric" placeholder="–"'))}${u.field('Anzahl', u.inp('qty', x.qty || 1, 'type="number" min="1" inputmode="numeric"'))}${v3 ? `<label class="pl-check"><input type="checkbox" name="rough"${x.weight_rough ? ' checked' : ''}><span>Nur geschätzt (≈)</span></label>` : ''}</div>`
                + radios('Packort', 'loc', x.loc, [...new Set([...LOCS, x.loc])].map(t => [t, t]))
                + (v3 ? radios('Vorbereitung', 'prep', prepOf(x), Object.entries(PREP)) + `<label class="pl-check"><input type="checkbox" name="maybe"${x.maybe ? ' checked' : ''}><span>Unsicher, ob nötig <small class="pk-mute">(zählt nicht ins Gewicht)</small></span></label>` : '')
                + (v2 && ps.length > 1 ? `<label class="pl-check"><input type="checkbox" name="shared"${x.shared ? ' checked' : ''}><span>Gemeinsame Ausrüstung <small class="pk-mute">(nur einmal eingepackt)</small></span></label>` : '')
                + (ps.length > 1 && H.role !== 'traveler' ? radios('Wer trägt es?', 'carrier', x.person, pOpts(ps)) : '')
                + radios('Gewichtstyp', 'type', x.type, [...new Set([...TYPES, x.type])].map(t => [t, t])),
            done: async f => {
                const name = u.val(f, 'name'), cat = u.val(f, 'cat');
                if (!name || !cat) { alert('Bitte Name und Kategorie eingeben.'); return false; }
                const patch = { name, cat, weight: Math.max(0, parseInt(u.val(f, 'weight'), 10) || 0), qty: Math.max(1, parseInt(u.val(f, 'qty'), 10) || 1), type: u.val(f, 'type') || x.type, loc: u.val(f, 'loc') || x.loc };
                if (v3) {
                    patch.weight_rough = f.elements.rough.checked;
                    patch.prep = PREP[u.val(f, 'prep')] ? u.val(f, 'prep') : 'have';
                    patch.maybe = f.elements.maybe.checked;
                    if (patch.maybe && it && it.packed) patch.packed = false;   /* „Unsicher“ heißt: noch nicht eingepackt */
                }
                if (v2 && f.elements.shared) patch.shared = f.elements.shared.checked;
                if (f.elements.carrier) patch.person = u.val(f, 'carrier') || x.person;
                if (!editable()) return false;
                if (isNew) { const out = await insert([{ person: cur, ...patch }]); if (!out) return false; reveal(out[0]); }
                else change([it], patch);
            }
        });
        let touched = !isNew;                          /* selbst Gewähltes nie überschreiben */
        const setLoc = l => { const r = [...f.querySelectorAll('[name=loc]')].find(o => o.value === l); if (r) r.checked = true; };
        const cp = catBind(f, c => { touched = true; if (isNew && !locSet) setLoc(usualLoc(c, cur)); });
        let locSet = false; f.querySelectorAll('[name=loc]').forEach(r => r.addEventListener('change', () => { locSet = true; }));
        const del = f.querySelector('.pl-del');
        if (del) del.onclick = () => { f.closest('dialog').close(); remove([it]); };
        /* Name schon in der Reise (z. B. bei einer anderen Person): Kategorie, Packort und Gewicht vorschlagen */
        if (isNew) f.elements.name.addEventListener('change', () => {
            const n = f.elements.name.value.trim().toLowerCase(), hit = n && (items.find(i => i.person === cur && i.name.toLowerCase() === n) || items.find(i => i.name.toLowerCase() === n)), note = f.querySelector('.pk-known');
            note.hidden = !hit;
            if (!hit) return;
            if (!touched) { cp.set(hit.cat); if (!locSet) setLoc(hit.loc); }
            if (!f.elements.weight.value && +hit.weight) { f.elements.weight.value = hit.weight; if (f.elements.rough) f.elements.rough.checked = rough(hit); }
            note.textContent = hit.person === cur ? `Steht schon in deiner Liste (${hit.cat}).` : `Angaben von ${pName(hit.person)} übernommen.`;
            if (hit.person === cur && cur !== H.person) note.textContent = `Steht schon in dieser Liste (${hit.cat}).`;
        });
    }
    /* Neuen Gegenstand zeigen: Filter lösen, die ihn verstecken würden, Gruppe aufklappen, kurz hervorheben */
    function reveal(i, stay) {
        if (i.person !== cur && cur !== ALL) return;
        if (!pass(i)) clearF();
        if (folds().delete(fk(i[F.grp === 'loc' ? 'loc' : 'cat']))) saveFold();
        render();
        const r = document.querySelector(`#pack [data-row="${CSS.escape(String(i.id))}"]`);
        if (r) { r.classList.add('pk-new'); if (!stay) r.scrollIntoView({ block: 'nearest' }); }
    }

    /* Schnelleingabe: „3x Socken 40 g“ → Anzahl 3, Name Socken, 40 g pro Stück („≈40 g“ = geschätzt) */
    function parseQuick(t) {
        const o = { qty: 1, weight: 0, rough: false };
        t = t.trim().replace(/^(\d{1,2})\s*[x×]\s*(?=\S)/i, (m, n) => { o.qty = Math.max(1, +n); return ''; })
            .replace(/\s+([~≈]?)\s*(\d{1,5}(?:[.,]\d+)?)\s*(kg|g)$/i, (m, r, n, e) => { o.weight = Math.round(+n.replace(',', '.') * (/k/i.test(e) ? 1000 : 1)); o.rough = !!r; return ''; });
        o.name = t.trim().slice(0, 120);
        return o;
    }
    let qaBusy = false;
    async function quickAdd() {
        if (!QA || qaBusy || !editable()) return;
        const g = QA.g, o = parseQuick(QA.v);
        if (!o.name) return;
        const dup = items.find(i => i.person === cur && i.name.toLowerCase() === o.name.toLowerCase());
        if (dup) { if (TB.hint) TB.hint(`„${dup.name}“ steht schon unter ${dup.cat}`, 'info'); return; }
        const loc = usualLoc(g, cur), row = { person: cur, cat: g, name: o.name, qty: o.qty, weight: o.weight, loc, type: loc === 'Am Körper' ? 'Am Körper' : 'Basis' };
        if (v3 && o.rough) row.weight_rough = true;
        qaBusy = true;
        const sent = QA.v; QA.v = ''; render();
        try {
            const out = await insert([row]);
            if (out) reveal(out[0], true); else if (QA) { QA.v = sent; render(); }
        } finally { qaBusy = false; }
    }

    /* ---------- Kategorien verwalten: umbenennen, gleicher Name = zusammenlegen ---------- */
    function editCats() {
        const P = PL(); if (!P || !online) return;
        const own = H.role === 'traveler', n = new Map();
        items.forEach(i => { if (!own || i.person === H.person) n.set(i.cat, (n.get(i.cat) || 0) + 1); });
        const cats = [...n.keys()].sort(abc);
        P.sheet({
            title: 'Kategorien verwalten',
            body: `<p class="note">Umbenennen gilt für ${own ? 'deine Packliste' : 'alle Packlisten dieser Reise'}. Gibst du zwei Kategorien denselben Namen, werden sie zusammengelegt.</p>
                <div class="pk-cats">${cats.map((c, i) => `<label><input name="c${i}" value="${esc(c)}" maxlength="80" aria-label="Kategorie ${esc(c)}" autocomplete="off"><small>${n.get(c)}</small></label>`).join('')}</div>`,
            done: f => {
                const to = {};
                for (let i = 0; i < cats.length; i++) {
                    const v = f.elements['c' + i].value.trim();
                    if (!v) { alert(`Bitte einen Namen für „${cats[i]}“ eingeben. Gegenstände löschst du über „Mehrere auswählen“.`); return false; }
                    to[cats[i]] = v;
                }
                /* gleicher Name in anderer Groß-/Kleinschreibung = dieselbe Kategorie */
                const first = {}; Object.keys(to).forEach(k => { const l = to[k].toLowerCase(); to[k] = first[l] = first[l] || to[k]; });
                if (!navigator.onLine) { alert('📴 Offline – Umbenennen geht erst wieder mit Internet.'); return false; }
                const list = items.filter(i => (!own || i.person === H.person) && to[i.cat] !== i.cat);
                if (!list.length) return;
                const names = cats.filter(c => to[c] !== c), old = list.map(i => [i, { cat: i.cat }]);
                const swap = m => arr => [...new Set(arr.map(c => m[c] || c))];
                F.cat = swap(to)(F.cat); saveF();
                applyPairs(list.map(i => [i, { cat: to[i.cat] }]));
                undoToast(names.length === 1 ? `„${names[0]}“ heißt jetzt „${to[names[0]]}“` : `${names.length} Kategorien geändert`, () => {
                    F.cat = []; saveF();
                    applyPairs(old.map(([i, o]) => [items.find(x => x.id === i.id), o]).filter(x => x[0]));
                });
            }
        });
    }

    /* ---------- Mehrere auswählen: Leiste unten ---------- */
    let barEl = null;
    const picked = () => SEL ? ctx().mine.filter(i => SEL.has(i.id)) : [];
    function toggleSel(list) {
        const all = list.every(i => SEL.has(i.id));
        list.forEach(i => { if (all) SEL.delete(i.id); else SEL.add(i.id); });
        paintList(); paintBar();
    }
    function paintBar() {
        if (!SEL) { if (barEl) barEl.hidden = true; return; }
        if (!barEl) {
            barEl = document.createElement('div'); barEl.className = 'pk-bar'; barEl.setAttribute('role', 'toolbar'); barEl.setAttribute('aria-label', 'Ausgewählte Gegenstände');
            document.getElementById('pack').after(barEl);
            barEl.addEventListener('click', onBar);
        }
        const l = picked(), on = l.length > 0, unpack = on && l.every(i => i.packed), g = l.reduce((s, i) => s + wt(i), 0);
        const others = people().length > 1 && H.role !== 'traveler', vis = ctx().mine.filter(i => pass(i)), allOn = vis.length > 0 && vis.every(i => SEL.has(i.id));
        const b = (k, icon, label, x) => `<button type="button" data-b="${k}"${on || x ? '' : ' disabled'}>${ic(icon)}<span>${label}</span></button>`;
        barEl.hidden = false;
        barEl.innerHTML = `<div class="pk-bar-t"><b>${on ? `${l.length} ausgewählt · ${kg(g)}` : 'Gegenstände antippen'}</b><button type="button" data-b="all">${allOn ? 'Keine' : 'Alle'}</button><button type="button" data-b="end">Fertig</button></div>
            <div class="pk-bar-b">${b('pack', unpack ? 'xCircle' : 'checkCircle', unpack ? 'Auspacken' : 'Einpacken')}${b('edit', 'pencil', 'Ändern')}${others ? b('copy', 'copy', 'Kopieren') : ''}${b('del', 'trash', 'Löschen')}</div>`;
    }
    function onBar(e) {
        const b = e.target.closest('[data-b]'); if (!b) return;
        const a = b.dataset.b, l = picked();
        if (a === 'end') { SEL = null; render(); }
        else if (a === 'all') toggleSel(ctx().mine.filter(i => pass(i)));
        else if (a === 'pack') { const v = !l.every(i => i.packed); SEL = null; change(l, i => ({ packed: v, ...(v && maybe(i) ? { maybe: false } : {}) }), n => `${n} ${v ? 'eingepackt' : 'ausgepackt'}`); }
        else if (a === 'del') { SEL = null; remove(l); }
        else if (a === 'edit') bulkEdit(l);
        else if (a === 'copy') bulkCopy(l);
    }
    function bulkEdit(l) {
        const P = PL(); if (!P || !l.length || !editable()) return;
        const ps = people(), keep = ['', 'Unverändert'], u = P.ui;
        const f = P.sheet({
            title: `${l.length} ${l.length === 1 ? 'Gegenstand' : 'Gegenstände'} ändern`, submit: 'Übernehmen',
            body: catField('', 'Unverändert') + radios('Packort', 'loc', '', [keep, ...LOCS.map(t => [t, t])])
                + (v3 ? radios('Vorbereitung', 'prep', '', [keep, ...Object.entries(PREP)]) + radios('Unsicher, ob nötig', 'maybe', '', [keep, ['1', 'Unsicher'], ['0', 'Kommt mit']]) : '')
                + (ps.length > 1 && H.role !== 'traveler' ? radios('Verschieben zu', 'person', '', [keep, ...pOpts(ps)]) : ''),
            done: f => {
                const p = {};
                ['cat', 'loc', 'prep', 'person'].forEach(k => { if (f.elements[k] && u.val(f, k)) p[k] = u.val(f, k); });
                const m = f.elements.maybe ? u.val(f, 'maybe') : '';
                if (m) { p.maybe = m === '1'; if (p.maybe) p.packed = false; }
                if (!Object.keys(p).length) { alert('Bitte mindestens eine Angabe ändern.'); return false; }
                if (!editable()) return false;
                SEL = null;
                change(l, p, n => `${n} ${n === 1 ? 'Gegenstand' : 'Gegenstände'} geändert`);
            }
        });
        catBind(f);
    }
    function bulkCopy(l) {
        const P = PL(), to = people().filter(p => p.key !== cur); if (!P || !l.length || !to.length || !editable()) return;
        P.sheet({
            title: `${l.length} ${l.length === 1 ? 'Gegenstand' : 'Gegenstände'} kopieren`, submit: 'Kopieren',
            body: '<p class="note">Die Kopien sind noch nicht eingepackt. Was dort schon auf der Liste steht, wird übersprungen.</p>' + radios('In die Packliste von', 'to', to[0].key, pOpts(to)),
            done: async f => {
                const k = P.ui.val(f, 'to'), has = new Set(items.filter(i => i.person === k).map(i => i.name.toLowerCase()));
                const rows = l.filter(i => !has.has(i.name.toLowerCase())).map(i => ({ person: k, cat: i.cat, name: i.name, qty: +i.qty || 1, weight: +i.weight || 0, type: i.type, loc: i.loc, ...(v3 ? { weight_rough: !!i.weight_rough, maybe: !!i.maybe } : {}) }));
                if (!rows.length) { alert(`${pName(k)} hat alle diese Gegenstände schon auf der Liste.`); return false; }
                if (!editable()) return false;
                const out = await insert(rows);
                if (!out) return false;
                SEL = null; render();
                undoToast(`${out.length} zu ${pName(k)} kopiert${out.length < l.length ? `, ${l.length - out.length} schon da` : ''}`, () => {
                    const ids = out.map(i => i.id); items = items.filter(i => !ids.includes(i.id)); render();
                    write(async () => { for (const c of chunks(ids, 80)) await (OB() ? OB().remove(PT, c) : q(T().delete().in('id', c))); });
                });
            }
        });
    }
    /* Export (PDF · Bild · CSV · Text mit Diagrammen): shared/pack-export.js, erst beim Antippen nachgeladen */
    const exportData = () => ({ title: (H.title && H.title()) || H.slug, slug: H.slug, cur, people: people(), items: items.filter(i => people().some(p => p.key === i.person)), limits, v3,
        fn: { prepOf, rough, maybe, worn, wt }, LOCS, PREP, hint: (t, i) => TB.hint && TB.hint(t, i) });
    function openExport() {
        if (window.TBPackExport) return TBPackExport.open(exportData());
        const sc = document.createElement('script'), me = document.querySelector('script[src*="shared/packlist.js"]');
        sc.src = new URL('pack-export.js', me ? me.src : location.href.replace(/reise\/.*$/, 'shared/')).href;
        sc.onload = () => TBPackExport.open(exportData());
        sc.onerror = () => { sc.remove(); if (TB.hint) TB.hint('Export konnte nicht geladen werden – offline?', 'alert'); };
        document.head.appendChild(sc);
    }
    let swOpen = false;
    function onClick(e) {
        const b = e.target.closest('[data-pk]');
        if (!b) {
            /* Zeile antippen = bearbeiten bzw. auswählen (nicht, wenn das Antippen nur die Wisch-Aktionen schließt) */
            const r = e.target.closest('[data-row]');
            if (!r || swOpen || e.target.closest('label, input, select, button, a')) return;
            const x = items.find(i => String(i.id) === r.dataset.row);
            if (x && SEL) toggleSel([x]); else if (x && mayEdit()) editItem(x);
            return;
        }
        if (b.tagName === 'SELECT') return;
        const m = b.closest('.pk-menu'); if (m) m.open = false;
        const a = b.dataset.pk, it = items.find(i => String(i.id) === b.dataset.id);
        if (a === 'pack') { if (it) update(it, b.checked && maybe(it) ? { packed: true, maybe: false } : { packed: b.checked }, F.st ? `„${it.name}“ ${b.checked ? 'eingepackt' : 'ausgepackt'}` : ''); }
        else if (a === 'bought') { if (it) update(it, { prep: b.checked ? 'bought' : 'buy' }); }
        else if (a === 'prep') { if (it) update(it, { prep: PNEXT[prepOf(it)] }); }
        else if (a === 'person') { cur = b.dataset.k; SEL = null; QA = null; render(); }
        else if (a === 'goloc') { cur = b.dataset.k; clearF(); F.loc = [b.dataset.v]; saveF(); SEL = null; render(); }
        else if (a === 'catsort') { CS = b.dataset.v === 'abc' ? 'abc' : 'w'; try { localStorage.setItem('tb_pack_catsort', CS); } catch (x) { /* Speicher gesperrt */ } render(); }
        else if (a === 'av') { AV = b.dataset.v; try { localStorage.setItem(AK, AV); } catch (x) { /* Speicher gesperrt */ } render(); }
        else if (a === 'qty') { if (it) update(it, { qty: Math.max(1, (+it.qty || 1) + +b.dataset.d) }); }
        else if (a === 'edit') { if (it && (!swOpen || b.closest('.sw-acts'))) editItem(it); }
        else if (a === 'del') { if (it) remove([it]); }
        else if (a === 'sel') { if (it) toggleSel([it]); }
        else if (a === 'sel-on') { if (editable()) { SEL = new Set(); QA = null; render(); } }
        else if (a === 'g-check') {
            const l = inGroup(b.dataset.g);
            if (SEL) toggleSel(l);
            else change(l, b.checked ? i => maybe(i) ? null : { packed: true } : { packed: false }, n => `${b.dataset.g}: ${n} ${b.checked ? 'eingepackt' : 'ausgepackt'}`);
        }
        else if (a === 'fold') { if (SEL || isFiltered()) return; const k = fk(b.dataset.g); if (!folds().delete(k)) folds().add(k); saveFold(); paintList(); }
        else if (a === 'fold-all') { const g = groupsOf(ctx().mine).map(fk), all = g.every(k => folds().has(k)); g.forEach(k => all ? folds().delete(k) : folds().add(k)); saveFold(); render(); }
        else if (a === 'qa') { QA = { g: b.dataset.g, v: '' }; folds().delete(fk(QA.g)); saveFold(); paintList(); const x = document.querySelector('#pack .pk-qa-in'); if (x) x.focus(); }
        else if (a === 'qa-x') { QA = null; paintList(); }
        else if (a === 'cats') editCats();
        else if (a === 'f-search') {
            F.open = !(F.open || needle());
            if (!F.open) F.q = '';
            render();
            const qi = document.querySelector('#pack .pk-q-in'); if (F.open && qi) qi.focus();
        }
        else if (a === 'f-st') { F.st = b.dataset.v; saveF(); paintList(); }
        else if (a === 'f') { const k = b.dataset.k, v = b.dataset.v; F[k] = F[k].includes(v) ? F[k].filter(x => x !== v) : [...F[k], v]; saveF(); render(); }
        else if (a === 'f-sort') { F.sort = SORTS[b.dataset.v] ? b.dataset.v : 'abc'; saveF(); paintList(); }
        else if (a === 'f-panel') { F.fo = !F.fo; paintList(); }
        else if (a === 'f-grp') { F.grp = b.dataset.v === 'loc' ? 'loc' : 'cat'; saveF(); paintList(); }
        else if (a === 'f-reset') { clearF(); render(); }
        else if (a === 'add') editItem(null);
        else if (a === 'people') editShown();
        else if (a === 'all') {
            /* „Unsicher“ bleibt beim Einpacken aller draußen */
            const v = b.dataset.v === '1';
            change(items.filter(i => i.person === cur), v ? i => maybe(i) ? null : { packed: true } : { packed: false }, n => `${n} ${v ? 'eingepackt' : 'ausgepackt'}`);
        }
        else if (a === 'import') { if (H.role !== 'traveler' && editable()) importDialog({ tripId: H.tripId, person: cur, label: pName(cur), onDone: load }); }
        else if (a === 'limits') { if (editable()) limitsSheet({ tripId: H.tripId, person: cur, label: pName(cur), limits: limits[cur], onDone: l => { limits[cur] = l; TB.cacheSet('packlimits_' + H.tripId, limits); render(); } }); }
        else if (a === 'export') openExport();
    }
    function onInput(e) {
        if (e.target.classList.contains('pk-qa-in')) { if (QA) QA.v = e.target.value; return; }
        if (!e.target.classList.contains('pk-q-in')) return;
        F.q = e.target.value; paintList();
    }
    function onChange(e) {
        const s = e.target.closest('select[data-pk]');
        if (!s) return;
        const it = items.find(i => String(i.id) === s.dataset.id);
        if (it) update(it, { [s.dataset.pk]: s.value });
    }
    function mount(host) {
        if (!host || !window.TB || !TB.sb || !host.tripId || (host.role !== 'admin' && host.role !== 'member' && host.role !== 'traveler')) return;
        H = host;
        const el = document.getElementById('pack');
        if (!el) return;
        if (!el.dataset.pkBound) { el.dataset.pkBound = '1'; el.addEventListener('click', onClick); el.addEventListener('change', onChange); el.addEventListener('input', onInput);
            el.addEventListener('submit', e => { e.preventDefault(); quickAdd(); });
            el.addEventListener('keydown', e => { if (e.key === 'Escape' && e.target.classList.contains('pk-qa-in')) { QA = null; paintList(); } });
            el.addEventListener('touchstart', () => { swOpen = !!el.querySelector('.sw-open'); }, { passive: true, capture: true });
            document.addEventListener('click', e => document.querySelectorAll('.pk-menu[open]').forEach(d => { if (!d.contains(e.target)) d.open = false; }));
            document.addEventListener('keydown', e => {
                if (e.key !== 'Escape' || document.querySelector('dialog[open]')) return;
                const d = document.querySelector('.pk-menu[open]');
                if (d) { d.open = false; d.querySelector('summary').focus(); } else if (SEL) { SEL = null; render(); }
            });
            /* gemeinsam packen: nach dem Zurückkommen in die App (> 30 s) bzw. wieder online den aktuellen Stand holen */
            let away = 0;
            const again = () => { if (!pending && !SEL && !QA && navigator.onLine && !document.querySelector('dialog[open]')) load(); };
            document.addEventListener('visibilitychange', () => { if (document.hidden) away = Date.now(); else if (away && Date.now() - away > 30000) again(); });
            window.addEventListener('online', again);
            if (window.TBOutbox) TBOutbox.onSent(again); }
        window.TBPack.ready = true;
        render(); load();
    }
    window.TBPack = { mount, ready: false, refresh: () => render(),
        /* für „Heute“ und die Suche: Fortschritt einer Person (ohne Angabe: erste), Liste, Gegenstand zeigen */
        progress: k => { const ps = people(), p = ps.find(x => x.key === k) || ps[0]; if (!p) return null; const s = stats(items.filter(i => i.person === p.key)); return { name: ps.length > 1 ? p.name || p.key : '', n: s.n, total: s.total - s.mayN, buy: s.buy }; },
        list: () => { const ks = people().map(p => p.key); return items.filter(i => ks.includes(i.person)).map(i => ({ id: i.id, name: i.name, sub: [pName(i.person), i.cat, i.packed ? 'eingepackt' : 'offen'].filter(Boolean).join(' · ') })); },
        show: id => { const i = items.find(x => x.id === id); if (!i) return; cur = i.person; F.st = ''; ['prep', 'w', 'loc', 'cat', 'who'].forEach(k => { F[k] = []; }); F.q = i.name; render(); },
        loadLimits, limitBars, limitsSheet, importDialog, worn, LIMIT_LOCS };
})();
