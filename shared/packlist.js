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
   Knopf „Filter“ (.pk-fbtn) klappt .pk-fpanel auf: Vorbereitung · Gewicht · Packort · Kategorie (· Person); aktive Filter als Chips (.pk-x),
   Gruppierung Nach Kategorie / Nach Packort (.pk-seg). Suche in Name + Kategorie, Treffer markiert. Filter + Gruppierung je Gerät in
   localStorage['tb_pack_filter'], die Suche nicht. Kategorien und Einträge alphabetisch (Packorte in fester Reihenfolge LOCS).
   „Gewicht je Kategorie“: Umschalter Nach Gewicht / A–Z, je Gerät in localStorage['tb_pack_catsort']. Tippen zeichnet nur .pk-filter/.pk-list neu (Fokus bleibt).
   Spalten aus Migration travelbase_packlist_status: weight_rough (Gewicht nur geschätzt → „≈“), prep have|buy|bought (Vorbereitung,
   Pille .pk-pp schaltet weiter), maybe (Unsicher: zählt extra, nicht im Gewicht; Einpacken macht es sicher, „Alle einpacken“ lässt es aus).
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
        const all = allPeople(), sk = shownKeys(), ps = sk ? all.filter(p => sk.includes(String(p.key))) : all;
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
    /* Rolle „Mitreisend“: alle Packlisten sehen, nur die eigene (host.person) ändern – RLS prüft dasselbe */
    const mayEdit = () => !H || H.role !== 'traveler' || (!!H.person && cur === H.person);
    function editable() {
        if (!mayEdit()) { if (TB.hint) TB.hint('Du kannst nur deine eigene Packliste ändern.', 'lock'); else alert('Du kannst nur deine eigene Packliste ändern.'); return false; }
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
    const F = { st: '', prep: '', w: '', loc: '', cat: '', who: '', grp: 'cat', q: '', open: false, fo: false };
    let AV = 'sum', CS = 'w';                          /* CS: „Gewicht je Kategorie“ nach Gewicht (w) oder A–Z (abc), localStorage['tb_pack_catsort'] */
    try {
        const o = JSON.parse(localStorage.getItem(FK)) || {};
        if (o.st === 'open' || o.st === 'packed') F.st = o.st;
        ['prep', 'w', 'loc', 'cat'].forEach(k => { F[k] = String(o[k] || ''); });
        if (o.grp === 'loc') F.grp = 'loc';
        const a = localStorage.getItem(AK); if (a === 'list' || a === 'buy') AV = a;
        if (localStorage.getItem('tb_pack_catsort') === 'abc') CS = 'abc';
    } catch (e) { /* ohne Speicher */ }
    const saveF = () => { try { localStorage.setItem(FK, JSON.stringify({ st: F.st, prep: F.prep, w: F.w, loc: F.loc, cat: F.cat, grp: F.grp })); } catch (e) { /* Speicher voll/gesperrt */ } };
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
    const keyOn = k => !!F[k] && (k !== 'who' || cur === ALL) && (k === 'loc' || k === 'cat' || k === 'st' || k === 'who' || v3);
    /* pass(i, ohne) – alle Filter außer dem genannten (für die Anzahl an den Chips) */
    const pass = (i, skip) => qOk(i) && Object.keys(M).every(k => k === skip || !keyOn(k) || M[k](i, F[k]));
    const panelN = () => PANEL.filter(keyOn).length;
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
    const rowHtml = (i, all) => `<tr class="sw-row${i.packed ? ' is-packed' : ''}${maybe(i) ? ' pk-maybe' : ''}">
            <td class="c"><input type="checkbox" class="pack-check" data-pk="pack" data-id="${esc(i.id)}"${i.packed ? ' checked' : ''} aria-label="Eingepackt"></td>
            <td><strong>${hl(i.name)}</strong>${all ? pDot(i.person) : ''}${i.shared ? `<span class="pk-badge">${ic('users')}Gemeinsam</span>` : ''}${maybe(i) ? `<span class="pk-may">? Unsicher</span>` : ''}${v3 && prepOf(i) !== 'have' ? `<span class="pk-tags">${prepBtn(i)}</span>` : ''}</td>
            <td>${v3 ? prepBtn(i) : `<select class="table-select" data-pk="type" data-id="${esc(i.id)}" aria-label="Gewichtstyp">${TYPES.map(t => `<option${t === i.type ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>`}</td>
            <td><select class="table-select" data-pk="loc" data-id="${esc(i.id)}" aria-label="Packort">${[...new Set([...LOCS, i.loc])].map(t => `<option${t === i.loc ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></td>
            <td class="c"><button class="qty-btn" type="button" data-pk="qty" data-d="-1" data-id="${esc(i.id)}" aria-label="Weniger">−</button><span>${+i.qty || 1}</span><button class="qty-btn" type="button" data-pk="qty" data-d="1" data-id="${esc(i.id)}" aria-label="Mehr">+</button></td>
            <td class="r">${gram(i, +i.weight || 0)}</td><td class="r pk-tot">${gram(i, wt(i))}</td>
            <td class="sw-acts"><button class="icon-act sw-edit" type="button" data-pk="edit" data-id="${esc(i.id)}" aria-label="Bearbeiten" title="Bearbeiten">${ic('pencil')}</button><button class="icon-act del sw-del" type="button" data-pk="del" data-id="${esc(i.id)}" aria-label="Löschen" title="Löschen">${ic('trash')}</button></td></tr>`;
    const otherHtml = i => `<tr class="pk-other"><td class="c">${ic('users')}</td><td><strong>${hl(i.name)}</strong><span class="pk-badge">trägt ${esc(pName(i.person))}</span></td><td colspan="3" class="pk-mute">nicht einpacken</td><td class="r">${gram(i, +i.weight || 0)}</td><td class="r pk-mute">–</td><td></td></tr>`;
    /* alphabetisch (deutsch, ohne Groß/Klein), damit alle Personen dieselbe Reihenfolge sehen */
    const abc = (a, b) => String(a || '').localeCompare(String(b || ''), 'de', { sensitivity: 'base', numeric: true });
    const byName = (a, b) => abc(a.name, b.name);
    function listHtml(mine, others, all) {
        const vis = mine.filter(i => pass(i)).sort(byName), g = F.grp === 'loc' ? 'loc' : 'cat';
        const groups = g === 'loc' ? [...new Set([...LOCS, ...vis.map(i => i.loc)])].filter(l => vis.some(i => i.loc === l)) : [...new Set(vis.map(i => i.cat))].sort(abc);
        /* Gemeinsames der anderen wird nicht eingepackt: nur ohne Status-/Packort-/Vorbereitungs-Filter, Suche und Kategorie gelten */
        const oth = !F.st && !F.loc && !keyOn('prep') && !keyOn('w') ? others.filter(i => qOk(i) && (!F.cat || i.cat === F.cat)) : [];
        if (!vis.length && !oth.length) return `<p class="note pk-none">Keine Gegenstände passen zur Suche bzw. zum Filter.</p>`;
        const tbody = groups.map(c => `<tr><td colspan="8" class="pack-table-cat">${esc(c)}</td></tr>` + vis.filter(i => i[g] === c).map(i => rowHtml(i, all)).join('')).join('')
            + (oth.length ? `<tr><td colspan="8" class="pack-table-cat">Gemeinsam – tragen andere</td></tr>` + oth.sort(byName).map(otherHtml).join('') : '');
        return `<div class="tw pk-table"><table><thead><tr><th class="c">Packen</th><th>Gegenstand</th><th>${v3 ? 'Vorbereitung' : 'Gewichtstyp'}</th><th>Packort</th><th class="c">Anzahl</th><th class="r">Stk (g)</th><th class="r">Gesamt (g)</th><th class="c">Aktionen</th></tr></thead><tbody>${tbody}</tbody></table></div>`;
    }
    function panelHtml(list) {
        const vals = {
            prep: v3 ? ['have', 'buy', 'bought', 'maybe'] : [],
            w: v3 ? ['exact', 'rough', 'none'] : [],
            loc: [...new Set([...LOCS, ...list.map(i => i.loc)])],
            cat: [...new Set(list.map(i => i.cat))],
            who: cur === ALL ? people().map(p => p.key) : []
        };
        const NAME = { prep: 'Vorbereitung', w: 'Gewicht', loc: 'Packort', cat: 'Kategorie', who: 'Person' };
        return `<div class="pk-fpanel" id="pkFilter">${PANEL.map(k => {
            const chips = vals[k].map(v => ({ v, n: list.filter(i => pass(i, k) && M[k](i, v)).length })).filter(x => x.n || F[k] === x.v);
            return chips.length ? `<div class="pk-frow"><span class="pk-flab">${NAME[k]}</span><div class="pk-chips">${chips.map(x => `<button type="button" class="pk-chip${F[k] === x.v ? ' on' : ''}" aria-pressed="${F[k] === x.v}" data-pk="f" data-k="${k}" data-v="${esc(x.v)}">${esc(vLabel(k, x.v))}<small>${x.n}</small></button>`).join('')}</div></div>` : '';
        }).join('')}</div>`;
    }
    function filterHtml(list) {
        const n = st => list.filter(i => pass(i, 'st') && (!st || M.st(i, st))).length;
        const chip = (st, label) => `<button type="button" class="pk-chip${F.st === st ? ' on' : ''}" aria-pressed="${F.st === st}" data-pk="f-st" data-v="${st}">${label}<small>${n(st)}</small></button>`;
        const shown = list.filter(i => pass(i)).length, nF = panelN();
        const active = F.fo ? '' : PANEL.filter(keyOn).map(k => `<button type="button" class="pk-chip on pk-x" data-pk="f" data-k="${k}" data-v="" aria-label="Filter entfernen">${esc(vLabel(k, F[k]))}${ic('x')}</button>`).join('');
        return `<label class="pk-q"${F.open || needle() || cur === ALL ? '' : ' data-closed'}>${ic('search')}<input type="search" class="pk-q-in" value="${esc(F.q)}" placeholder="Packliste durchsuchen …" aria-label="Packliste durchsuchen" enterkeyhint="search"></label>
            <div class="pk-chips">${chip('', 'Alle')}${chip('open', 'Offen')}${chip('packed', 'Eingepackt')}
                <button type="button" class="pk-chip pk-fbtn${F.fo ? ' open' : ''}" data-pk="f-panel" aria-expanded="${F.fo}" aria-controls="pkFilter">${ic('filter')}Filter${nF ? `<b>${nF}</b>` : ''}${ic(F.fo ? 'chevronUp' : 'chevronDown')}</button>
                <span class="pk-seg" role="group" aria-label="Gruppieren"><button type="button" class="${F.grp !== 'loc' ? 'on' : ''}" aria-pressed="${F.grp !== 'loc'}" data-pk="f-grp" data-v="cat">Nach Kategorie</button><button type="button" class="${F.grp === 'loc' ? 'on' : ''}" aria-pressed="${F.grp === 'loc'}" data-pk="f-grp" data-v="loc">Nach Packort</button></span></div>
            ${F.fo ? panelHtml(list) : ''}${active ? `<div class="pk-chips pk-active">${active}</div>` : ''}
            ${isFiltered() ? `<p class="pk-fnote"><span>${shown} von ${list.length} Gegenständen</span><button type="button" class="pk-reset" data-pk="f-reset">Filter zurücksetzen</button></p>` : ''}`;
    }
    /* Liste im aktuellen Reiter: Person (eigene + Gemeinsames der anderen) oder „Alle Personen“ */
    function ctx() {
        const ps = people();
        if (cur === ALL) return { mine: items.filter(i => ps.some(p => p.key === i.person)), others: [], all: true };
        return { mine: items.filter(i => i.person === cur), others: items.filter(i => i.person !== cur && i.shared && ps.some(p => p.key === i.person)), all: false };
    }
    /* nur Filterzeile + Liste neu (beim Tippen), Suchfeld bleibt erhalten */
    function paintList() {
        const root = document.getElementById('pack'), fl = root && root.querySelector('.pk-filter'), li = root && root.querySelector('.pk-list');
        if (!fl || !li) return render();
        const c = ctx();
        const qi = fl.querySelector('.pk-q-in'), keep = qi && document.activeElement === qi ? [qi.selectionStart, qi.selectionEnd] : null;
        const tmp = document.createElement('div'); tmp.innerHTML = filterHtml(c.mine);
        [...fl.children].forEach(x => { if (!x.classList.contains('pk-q')) x.remove(); });
        [...tmp.children].forEach(x => { if (!x.classList.contains('pk-q')) fl.appendChild(x); });
        li.innerHTML = listHtml(c.mine, c.others, c.all);
        if (keep && qi) { qi.focus(); try { qi.setSelectionRange(keep[0], keep[1]); } catch (e) { /* type=search ohne Auswahl */ } }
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

    /* ---------- Reiter „Alle Personen“: Überblick · Gesamtliste · Besorgen ---------- */
    function renderAll(root, ps) {
        const c = ctx(), list = c.mine, s = stats(list), can = online;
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
                    ${limitBars(t.used, limits[p.key])}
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
        root.style.setProperty('--pc', 'var(--p1)'); root.classList.remove('pk-c');
        root.innerHTML = `<div class="box pk-box">${tabsHtml(ps)}
                <div class="mh"><h2 id="packlistTitle">${ic('backpack')}Packliste – Alle Personen</h2>
                    <span class="pk-head-acts">${H.role === 'admin' && H.setShown && allPeople().length ? `<button type="button" class="ql-edit" data-pk="people" aria-label="Personen wählen" title="Wer hat eine Packliste?">${ic('users')}</button>` : ''}<button class="btn-action" type="button" data-pk="csv"${list.length ? '' : ' disabled'}>${ic('table')}CSV</button></span></div>
                ${online || !loaded ? '' : `<div class="tb-banner">${ic('wifiOff')}<span>Offline – du siehst den letzten Stand. Bearbeiten ist erst wieder mit Internet möglich.</span></div>`}
                <div class="pk-avbar">${seg}</div>
                <div class="pack-summary">${stat(kg(s.plan), `Geplant gesamt (${ps.length} Personen)`)}${v2 ? stat(kg(s.shared), 'Gemeinsame Ausrüstung') : ''}${stat(`${s.n} / ${s.total}`, 'eingepackt')}${v3 ? stat(String(s.buy), 'noch besorgen', 'pk-s-buy') + stat(s.mayN ? `${s.mayN} · + ${kg(s.may)}` : '0', 'unsicher', 'pk-s-may') : ''}</div>
                ${list.length ? '' : `<p class="note">${loaded ? 'Noch keine Gegenstände.' : 'Lade Packliste …'}</p>`}
            </div>${list.length ? body : ''}`;
    }

    function render() {
        const root = document.getElementById('pack');
        if (!root || !H) return;
        const ps = people();
        if (cur === ALL && ps.length < 2) cur = '';
        if (cur !== ALL && !ps.some(p => p.key === cur)) cur = H.role === 'traveler' && ps.some(p => p.key === H.person) ? H.person : ps[0].key;
        const c = ctx(), s = stats(c.mine);
        if (window.TBTripMobile && TBTripMobile.setTile) TBTripMobile.setTile('pack', { text: items.length ? `${s.n}/${s.total} · ${kg(s.bag + s.body)}` : 'Noch leer' });
        root.classList.toggle('pk-ro', !mayEdit());
        if (cur === ALL) return renderAll(root, ps);
        const mine = c.mine, others = c.others;
        const p = ps.find(x => x.key === cur) || {}, pc = col(p.color, '');
        root.style.setProperty('--pc', pc || 'var(--p1)');
        root.classList.toggle('pk-c', !!pc);
        const can = online && mayEdit();
        root.innerHTML = `<div class="box pk-box">
                ${tabsHtml(ps)}
                <div class="mh"><h2 id="packlistTitle">${ic('backpack')}Packliste${ps.length > 1 || ps[0].key !== 'gemeinsam' ? ` (${esc(pName(cur))})` : ''}</h2>
                    <span class="pk-head-acts">${mine.length ? `<button type="button" class="ql-edit pk-search-tg${F.open || needle() ? ' on' : ''}" data-pk="f-search" aria-label="Packliste durchsuchen" aria-expanded="${F.open || !!needle()}" title="Suchen">${ic('search')}</button>` : ''}${H.role === 'admin' && H.setShown && allPeople().length ? `<button type="button" class="ql-edit" data-pk="people" aria-label="Personen wählen" title="Wer hat eine Packliste?">${ic('users')}</button>` : ''}<button type="button" class="pk-add" data-pk="add"${can ? '' : ' disabled'}>${ic('plus')}<span>Gegenstand</span></button></span></div>
                <div class="pk-acts">
                    <button class="btn-action ok" type="button" data-pk="all" data-v="1"${can ? '' : ' disabled'}>${ic('checkCircle')}Alle einpacken</button>
                    <button class="btn-action danger" type="button" data-pk="all" data-v="0"${can ? '' : ' disabled'}>${ic('xCircle')}Alle auspacken</button>
                    ${H.role === 'traveler' ? '' : `<button class="btn-action" type="button" data-pk="import"${can ? '' : ' disabled'}>${ic('download')}Aus anderer Reise importieren</button>`}
                    ${H.limitsOn ? `<button class="btn-action" type="button" data-pk="limits"${can ? '' : ' disabled'}>${ic('scale')}Gepäcklimit</button>` : ''}
                    <button class="btn-action" type="button" data-pk="csv"${mine.length ? '' : ' disabled'}>${ic('table')}CSV Export</button>
                </div>
                ${mayEdit() ? '' : `<div class="tb-banner">${ic('eye')}<span>Nur Ansicht – ändern kannst du nur deine eigene Packliste.</span></div>`}
                ${online || !loaded ? '' : `<div class="tb-banner">${ic('wifiOff')}<span>Offline – du siehst den letzten Stand. Bearbeiten ist erst wieder mit Internet möglich.</span></div>`}
                <div class="pack-summary">
                    ${stat(kg(s.bag), 'Gepäck (Rucksack/Taschen)')}${stat(kg(s.body), 'Am Körper getragen')}
                    ${stat(kg(s.bag + s.body), `Gesamtgewicht${s.rough ? ` · <span class="pk-est">davon ≈ ${kg(s.rough)} geschätzt</span>` : ''}`)}
                    ${s.mayN ? stat(`+ ${kg(s.may)}`, `falls „Unsicher“ mitkommt (${s.mayN})`, 'pk-s-may') : ''}
                    ${stat(`${s.n} / ${s.total}`, `Gegenstände eingepackt${s.buy ? ` · <b class="pk-s-buy">${s.buy} besorgen</b>` : ''}`)}
                </div>
                <div class="pk-limits">${limitBars(s.used, limits[cur])}</div>
                ${mine.length || others.length ? `<div class="pk-filter">${filterHtml(mine)}</div><div class="pk-list">${listHtml(mine, others, false)}</div>`
                    : `<div class="pk-empty"><p class="note">${loaded ? 'Die Packliste ist noch leer. Lege Gegenstände an oder übernimm eine Liste aus einer früheren Reise.' : 'Lade Packliste …'}</p>${loaded && H.role !== 'traveler' ? `<button class="btn-action" type="button" data-pk="import"${can ? '' : ' disabled'}>${ic('download')}Aus anderer Reise importieren</button>` : ''}</div>`}
            </div>
            ${catBox(mine, 'Gewicht je Kategorie', 'Nur eingepackte Gegenstände.', false)}`;
    }

    function editItem(it) {
        const P = PL(); if (!P || !editable()) return;
        const u = P.ui, ps = people(), isNew = !it, x = it || { cat: (items.filter(i => i.person === cur).slice(-1)[0] || {}).cat || CATS[0], type: 'Basis', loc: 'Aufgabegepäck', qty: 1, weight: '', shared: false, person: cur, weight_rough: false, prep: 'have', maybe: false };
        /* Vorschläge: in der Reise benutzte Kategorien; nur bei leerer Packliste die Vorgabe CATS */
        const used = [...new Set(items.map(i => i.cat).filter(Boolean))], catList = (used.length ? used : CATS).slice().sort(abc);
        P.sheet({
            title: isNew ? 'Neuer Gegenstand' : 'Gegenstand bearbeiten', submit: isNew ? 'Hinzufügen' : 'Speichern',
            body: u.field('Name', u.inp('name', x.name, 'required maxlength="120" placeholder="z. B. Regenjacke"'))
                + u.field('Kategorie', `<input name="cat" value="${esc(x.cat)}" list="pkCatList" maxlength="80" required><datalist id="pkCatList">${catList.map(c => `<option value="${esc(c)}">`).join('')}</datalist>`)
                + `<div class="pl-row">${u.field('Gewicht (g/Stück)', u.inp('weight', x.weight, 'type="number" min="0" inputmode="numeric"'))}${u.field('Anzahl', u.inp('qty', x.qty || 1, 'type="number" min="1" inputmode="numeric"'))}${v3 ? u.field('Gewicht ist', u.sel('rough', x.weight_rough ? '1' : '0', [['0', 'gewogen'], ['1', '≈ geschätzt / grob']])) : ''}</div>`
                + (v3 ? `<div class="pl-row">${u.field('Vorbereitung', u.sel('prep', prepOf(x), Object.entries(PREP)))}<label class="pl-check"><input type="checkbox" name="maybe"${x.maybe ? ' checked' : ''}><span>Unsicher, ob nötig <small class="pk-mute">(zählt extra, nicht im Gesamtgewicht)</small></span></label></div>` : '')
                + `<div class="pl-row">${u.field('Typ', u.sel('type', x.type, TYPES.map(t => [t, t])))}${u.field('Packort', u.sel('loc', x.loc, [...new Set([...LOCS, x.loc])].map(t => [t, t])))}</div>`
                + (v2 && ps.length > 1 ? `<fieldset class="pl-who"><legend>Geteilte Ausrüstung</legend><label class="pl-check"><input type="checkbox" name="shared"${x.shared ? ' checked' : ''}><span>Gemeinsam (z. B. Kamera, Erste Hilfe) – wird nur einmal eingepackt</span></label>
                    ${u.field('Trägt', u.sel('carrier', x.person, ps.map(p => [p.key, p.name || p.key])))}</fieldset>` : ''),
            done: async f => {
                const name = u.val(f, 'name'), cat = u.val(f, 'cat');
                if (!name || !cat) { alert('Bitte Name und Kategorie eingeben.'); return false; }
                const patch = { name, cat, weight: Math.max(0, parseInt(u.val(f, 'weight'), 10) || 0), qty: Math.max(1, parseInt(u.val(f, 'qty'), 10) || 1), type: u.val(f, 'type'), loc: u.val(f, 'loc') };
                if (v3) {
                    patch.weight_rough = u.val(f, 'rough') === '1';
                    patch.prep = PREP[u.val(f, 'prep')] ? u.val(f, 'prep') : 'have';
                    patch.maybe = !!(f.elements.maybe && f.elements.maybe.checked);
                    if (patch.maybe && it && it.packed) patch.packed = false;   /* „Unsicher“ heißt: noch nicht eingepackt */
                }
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
        const all = cur === ALL, list = ctx().mine, c = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
        let out = (all ? 'Person;' : '') + 'Kategorie;Gegenstand;Anzahl;Gewicht / Stk. (g);Gesamtgewicht (g);' + (v3 ? 'Gewicht geschätzt;Vorbereitung;Unsicher;' : '') + 'Gewichtstyp;Packort;Gemeinsam;Gepackt\n';
        list.forEach(i => { out += [...(all ? [c(pName(i.person))] : []), c(i.cat), c(i.name), +i.qty || 1, +i.weight || 0, wt(i),
            ...(v3 ? [rough(i) ? 'Ja' : 'Nein', PREP[prepOf(i)], i.maybe ? 'Ja' : 'Nein'] : []), c(i.type), c(i.loc), i.shared ? 'Ja' : 'Nein', i.packed ? 'Ja' : 'Nein'].join(';') + '\n'; });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob(['﻿' + out], { type: 'text/csv;charset=utf-8' }));
        a.download = `packliste_${all ? 'alle' : cur}_${H.slug}.csv`; a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }
    function onClick(e) {
        const b = e.target.closest('[data-pk]');
        if (!b || b.tagName === 'SELECT') return;
        const a = b.dataset.pk, it = items.find(i => String(i.id) === b.dataset.id);
        if (a === 'pack') { if (it) update(it, b.checked && maybe(it) ? { packed: true, maybe: false } : { packed: b.checked }); }
        else if (a === 'bought') { if (it) update(it, { prep: b.checked ? 'bought' : 'buy' }); }
        else if (a === 'prep') { if (it) update(it, { prep: PNEXT[prepOf(it)] }); }
        else if (a === 'person') { cur = b.dataset.k; render(); }
        else if (a === 'goloc') { cur = b.dataset.k; F.loc = b.dataset.v; saveF(); render(); }
        else if (a === 'catsort') { CS = b.dataset.v === 'abc' ? 'abc' : 'w'; try { localStorage.setItem('tb_pack_catsort', CS); } catch (x) { /* Speicher gesperrt */ } render(); }
        else if (a === 'av') { AV = b.dataset.v; try { localStorage.setItem(AK, AV); } catch (x) { /* Speicher gesperrt */ } render(); }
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
        else if (a === 'f') { const k = b.dataset.k, v = b.dataset.v; F[k] = !v || F[k] === v ? '' : v; saveF(); paintList(); }
        else if (a === 'f-panel') { F.fo = !F.fo; paintList(); }
        else if (a === 'f-grp') { F.grp = b.dataset.v === 'loc' ? 'loc' : 'cat'; saveF(); paintList(); }
        else if (a === 'f-reset') { ['st', 'prep', 'w', 'loc', 'cat', 'who', 'q'].forEach(k => { F[k] = ''; }); saveF(); const qi = document.querySelector('#pack .pk-q-in'); if (qi) qi.value = ''; paintList(); }
        else if (a === 'add') editItem(null);
        else if (a === 'people') editShown();
        else if (a === 'all') {
            if (!editable()) return;
            /* „Unsicher“ bleibt beim Einpacken aller draußen */
            const v = b.dataset.v === '1'; items.filter(i => i.person === cur && !(v && maybe(i))).forEach(i => { i.packed = v; });
            let qu = TB.sb.from('travelbase_packlist_items').update({ packed: v }).eq('trip_id', H.tripId).eq('person', cur);
            if (v && v3) qu = qu.eq('maybe', false);
            write(() => q(qu));
        }
        else if (a === 'import') { if (H.role !== 'traveler' && editable()) importDialog({ tripId: H.tripId, person: cur, label: pName(cur), onDone: load }); }
        else if (a === 'limits') { if (editable()) limitsSheet({ tripId: H.tripId, person: cur, label: pName(cur), limits: limits[cur], onDone: l => { limits[cur] = l; TB.cacheSet('packlimits_' + H.tripId, limits); render(); } }); }
        else if (a === 'csv') csv();
    }
    function onInput(e) {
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
        if (!el.dataset.pkBound) { el.dataset.pkBound = '1'; el.addEventListener('click', onClick); el.addEventListener('change', onChange); el.addEventListener('input', onInput); }
        window.TBPack.ready = true;
        render(); load();
    }
    window.TBPack = { mount, ready: false, refresh: () => render(), loadLimits, limitBars, limitsSheet, importDialog, worn, LIMIT_LOCS };
})();
