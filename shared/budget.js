/* TravelBase – Budget & Kostensplit (Bereich #budget, Vorlage und Thailand)
   TBBudget.init(host) baut den Bereich in <div id="budget" class="pane"> und lädt die Ausgaben (Tabelle travelbase_expenses,
   nur admin/member – Gäste sehen den Bereich nicht, RLS sperrt sie zusätzlich).
   host = {
     tripId, slug, role, offline,
     persons()  → [{ key, name, color }]   Reisende (aus den Etappen); Schlüssel landen in paid_by / split_with
     stations() → [Unterkunft, …]          flach; genutzt: price, currency, hotel|name|title, checkin|from, status
     flights()  → [Transport, …]            genutzt: price_value, currency, label, from/to (code, city, date), mode, planned, info
   }
   Ausgabe: amount in currency, exchange_rate_eur = Wert von 1 Einheit in EUR (EUR = 1), is_planned (geplant/bezahlt),
   split_with = [] (alle Reisenden gleich) | [{ person, amount: null }] (diese gleich) | [{ person, amount: 12.5 }] (individuell,
   leere Beträge teilen sich den Rest). linked_ref = "st:…" / "fl:…" für übernommene Unterkünfte/Transporte (je Reise eindeutig).
   Ausgleichs-Bilanz: nur bezahlte Ausgaben mit „Bezahlt von“. TBBudget.refresh() nach Änderungen an Reisenden/Unterkünften. */
(function () {
    'use strict';
    const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const ic = n => window.tbIcon ? tbIcon(n) : '';
    const col = (c, f) => window.TB && TB.safeColor ? TB.safeColor(c, f) : f;
    const strip = s => String(s ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    const ISO = /^\d{4}-\d{2}-\d{2}$/;
    const CATS = [['flights', 'Flüge', 'plane'], ['accommodation', 'Unterkünfte', 'bed'], ['transport', 'Transport', 'bus'],
                  ['activities', 'Aktivitäten', 'ticket'], ['food', 'Essen & Trinken', 'utensils'], ['visa_other', 'Visa & Sonstiges', 'doc']];
    const CAT = Object.fromEntries(CATS.map(([k, l, i]) => [k, { l, i }]));
    const CURS = ['EUR', 'USD', 'THB', 'LKR', 'PEN', 'CLP', 'BOB', 'ARS', 'COP', 'MXN', 'GTQ', 'CRC', 'GBP', 'CHF', 'NOK', 'SEK', 'DKK', 'ISK', 'CZK', 'HUF', 'JPY', 'VND', 'IDR', 'AUD', 'NZD'];
    const SYM = { '€': 'EUR', 'EURO': 'EUR', '$': 'USD', 'US$': 'USD', '฿': 'THB', '£': 'GBP', 'S/': 'PEN', 'S/.': 'PEN', 'RS': 'LKR', 'LKR': 'LKR', 'FR.': 'CHF' };
    const FIELDS = 'id, title, category, amount, currency, exchange_rate_eur, paid_by, split_with, expense_date, is_planned, linked_ref, note, created_at';
    const q = async p => { const { data, error } = await TB.withTimeout(p, 12000); if (error) throw error; return data; };

    let H = null, rows = [], online = false, state = 'load', errMsg = '', root = null;
    const filt = { cat: '', person: '', status: '' }, sort = { k: 'date', dir: -1 };

    /* ---------- Rechnen ---------- */
    const persons = () => (H && H.persons ? H.persons() : []) || [];
    const pName = k => { const p = persons().find(x => x.key === k); return p ? p.name || k : k; };
    const pColor = k => { const p = persons().find(x => x.key === k); return col(p && p.color, 'var(--p1)'); };
    const eur = r => (+r.amount || 0) * (+r.exchange_rate_eur || 1);
    const r2 = v => Math.round(v * 100) / 100;
    const money = (v, cur = 'EUR') => { try { return new Intl.NumberFormat('de-DE', { style: 'currency', currency: cur }).format(v || 0); } catch (e) { return `${(+v || 0).toFixed(2)} ${cur}`; } };
    /* Zahl aus deutscher oder englischer Eingabe: „1.234,50“, „1234,5“, „0.026“ */
    const num = s => { let v = String(s ?? '').trim().replace(/[\s\u00a0]/g, ''); if (v.includes(',')) v = v.replace(/\./g, '').replace(',', '.'); return v === '' ? null : isFinite(+v) ? +v : NaN; };
    const fmtD = iso => ISO.test(iso || '') ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(2, 4)}` : '';
    const curCode = c => { const s = String(c || '').trim().toUpperCase(); return /^[A-Z]{3}$/.test(s) ? s : SYM[s] || 'EUR'; };
    /* Anteil je Person in EUR */
    function shares(r) {
        const tot = eur(r), rate = +r.exchange_rate_eur || 1;
        let sw = Array.isArray(r.split_with) ? r.split_with.filter(x => x && x.person) : [];
        if (!sw.length) sw = persons().map(p => ({ person: p.key, amount: null }));
        const out = {}, free = [];
        let fixed = 0;
        sw.forEach(x => {
            if (x.amount != null && isFinite(+x.amount)) { const v = +x.amount * rate; out[x.person] = (out[x.person] || 0) + v; fixed += v; }
            else free.push(x.person);
        });
        const rest = tot - fixed;
        if (free.length) free.forEach(p => { out[p] = (out[p] || 0) + rest / free.length; });
        else if (fixed > 0 && Math.abs(rest) > 0.005) Object.keys(out).forEach(p => { out[p] *= tot / fixed; });
        return out;
    }
    /* Saldo je Person aus bezahlten Ausgaben: + bekommt Geld, − schuldet */
    function balances() {
        const net = {};
        rows.filter(r => !r.is_planned && r.paid_by).forEach(r => {
            net[r.paid_by] = (net[r.paid_by] || 0) + eur(r);
            Object.entries(shares(r)).forEach(([p, v]) => { net[p] = (net[p] || 0) - v; });
        });
        return net;
    }
    /* möglichst wenige Überweisungen: größter Schuldner zahlt an größten Gläubiger */
    function settle(net) {
        const cr = [], db = [], out = [];
        Object.entries(net).forEach(([p, v]) => { v = r2(v); if (v > 0.004) cr.push([p, v]); else if (v < -0.004) db.push([p, -v]); });
        cr.sort((a, b) => b[1] - a[1]); db.sort((a, b) => b[1] - a[1]);
        let i = 0, j = 0;
        while (i < db.length && j < cr.length) {
            const x = r2(Math.min(db[i][1], cr[j][1]));
            if (x > 0.004) out.push({ from: db[i][0], to: cr[j][0], amount: x });
            db[i][1] = r2(db[i][1] - x); cr[j][1] = r2(cr[j][1] - x);
            if (db[i][1] <= 0.004) i++;
            if (cr[j][1] <= 0.004) j++;
        }
        return out;
    }
    const lastRate = cur => { const r = rows.filter(x => x.currency === cur).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0]; return r ? +r.exchange_rate_eur : null; };

    /* ---------- Laden & Schreiben ---------- */
    const CK = () => `budget_${H.slug}`;
    const missingTable = e => /PGRST205|42P01|travelbase_expenses|schema cache|does not exist/i.test(String(e && (e.code || '') + ' ' + (e.message || e)));
    async function load() {
        try {
            rows = await q(TB.sb.from('travelbase_expenses').select(FIELDS).eq('trip_id', H.tripId).order('expense_date', { ascending: true, nullsFirst: false }).order('created_at'));
            TB.cacheSet(CK(), rows); online = true; state = 'ok';
        } catch (e) {
            online = false;
            const c = TB.cacheGet(CK());
            if (TB.isNetErr(e) && c) { rows = c; state = 'offline'; }
            else if (TB.isNetErr(e)) { rows = []; state = 'offline'; }
            else { rows = []; state = 'error'; errMsg = missingTable(e) ? 'Die Budget-Tabelle ist in der Datenbank noch nicht eingerichtet (SQL-Update travelbase_budget in supabase-core fehlt).' : TB.errorText(e); console.error('Budget laden', e); }
        }
        render();
    }
    function editable() {
        if (online && navigator.onLine) return true;
        alert('📴 Offline – Budget-Änderungen sind gerade nicht möglich. Bitte später erneut versuchen.');
        return false;
    }
    async function write(fn) {
        try { await fn(); TB.cacheSet(CK(), rows); render(); return true; }
        catch (e) {
            alert('⚠️ Speichern fehlgeschlagen: ' + (e && e.code === '23505' ? 'Diese Kosten wurden bereits übernommen.' : TB.errorText(e)));
            await load(); return false;
        }
    }

    /* ---------- Anzeige ---------- */
    function visible() {
        return rows.filter(r => (!filt.cat || r.category === filt.cat) && (!filt.status || (filt.status === 'planned') === !!r.is_planned)
            && (!filt.person || r.paid_by === filt.person || (shares(r)[filt.person] || 0) > 0.004));
    }
    function sorted(list) {
        const v = { date: r => r.expense_date || '9999', title: r => strip(r.title).toLowerCase(), cat: r => (CAT[r.category] || {}).l || '', eur, paid: r => pName(r.paid_by || ''), status: r => r.is_planned ? 1 : 0 }[sort.k] || (r => r.expense_date || '');
        return list.slice().sort((a, b) => { const x = v(a), y = v(b); return (x < y ? -1 : x > y ? 1 : 0) * sort.dir; });
    }
    const dot = k => `<i class="bd-dot" style="background:${esc(pColor(k))}"></i>`;
    const settleList = (list, cls = '') => list.length
        ? `<ul class="bd-settle ${cls}">${list.map(s => `<li>${dot(s.from)}<b>${esc(pName(s.from))}</b><span>schuldet</span>${dot(s.to)}<b>${esc(pName(s.to))}</b><em>${esc(money(s.amount))}</em></li>`).join('')}</ul>`
        : `<p class="note bd-even ${cls}">${ic('checkCircle')}Alles ausgeglichen.</p>`;

    function render() {
        root = document.getElementById('budget');
        if (!root || !H) return;
        const tot = rows.reduce((n, r) => n + eur(r), 0), paid = rows.filter(r => !r.is_planned).reduce((n, r) => n + eur(r), 0);
        const ps = persons(), net = balances(), st = settle(net), canW = state === 'ok';
        tile(tot);
        if (state === 'error') { root.innerHTML = `<div class="box"><h2>${ic('wallet')}Budget &amp; Kostensplit</h2><p class="note">${esc(errMsg)}</p></div>`; return; }
        if (state === 'load') { root.innerHTML = `<div class="box"><h2>${ic('wallet')}Budget &amp; Kostensplit</h2><p class="note">Lade Ausgaben …</p></div>`; return; }
        /* Kategorien */
        const byCat = CATS.map(([k]) => { const l = rows.filter(r => r.category === k); return { k, paid: l.filter(r => !r.is_planned).reduce((n, r) => n + eur(r), 0), plan: l.filter(r => r.is_planned).reduce((n, r) => n + eur(r), 0), n: l.length }; }).filter(c => c.n);
        const maxCat = Math.max(1, ...byCat.map(c => c.paid + c.plan));
        const catHtml = byCat.length ? byCat.map(c => `<button type="button" class="bd-cat${filt.cat === c.k ? ' on' : ''}" data-bd="cat" data-k="${c.k}">
                <span class="bd-cat-ic">${ic(CAT[c.k].i)}</span>
                <span class="bd-cat-main"><span class="bd-cat-top"><b>${esc(CAT[c.k].l)}</b><em>${esc(money(c.paid + c.plan))}</em></span>
                <span class="bd-bar" role="img" aria-label="${esc(`${money(c.paid)} bezahlt, ${money(c.plan)} geplant`)}"><i class="bd-bar-paid" style="width:${(c.paid / maxCat * 100).toFixed(1)}%"></i><i class="bd-bar-plan" style="width:${(c.plan / maxCat * 100).toFixed(1)}%"></i></span>
                <small>${c.n} ${c.n === 1 ? 'Eintrag' : 'Einträge'}${c.plan ? ` · ${esc(money(c.plan))} geplant` : ''}</small></span></button>`).join('')
            : '<p class="note">Noch keine Ausgaben.</p>';
        /* pro Person: Anteil (geplant + bezahlt), ausgelegt (bezahlt), Saldo */
        const shareAll = {}; rows.forEach(r => Object.entries(shares(r)).forEach(([p, v]) => { shareAll[p] = (shareAll[p] || 0) + v; }));
        const outlay = {}; rows.filter(r => !r.is_planned && r.paid_by).forEach(r => { outlay[r.paid_by] = (outlay[r.paid_by] || 0) + eur(r); });
        const keys = [...new Set([...ps.map(p => p.key), ...Object.keys(shareAll), ...Object.keys(outlay)])];
        const personHtml = keys.length ? `<div class="bd-people">${keys.map(k => { const b = r2(net[k] || 0); return `<div class="bd-person">
                <div class="bd-p-name">${dot(k)}<b>${esc(pName(k))}</b></div>
                <div class="bd-p-vals"><span><small>Anteil</small>${esc(money(shareAll[k] || 0))}</span><span><small>Ausgelegt</small>${esc(money(outlay[k] || 0))}</span>
                <span class="${b > 0.004 ? 'pos' : b < -0.004 ? 'neg' : ''}"><small>Saldo</small>${b > 0.004 ? '+' : ''}${esc(money(b))}</span></div></div>`; }).join('')}</div>`
            : `<p class="note">Lege in den Etappen unter „Reisende“ Personen an, um Kosten aufzuteilen.</p>`;
        /* Liste */
        const list = sorted(visible());
        const th = (k, l, cls = '') => `<th class="${cls}"><button type="button" class="bd-sort${sort.k === k ? ' on' : ''}" data-bd="sort" data-k="${k}">${esc(l)}${sort.k === k ? ic(sort.dir > 0 ? 'chevronUp' : 'chevronDown') : ''}</button></th>`;
        const stPill = r => `<span class="bd-st ${r.is_planned ? 'plan' : 'paid'}">${r.is_planned ? 'Geplant' : 'Bezahlt'}</span>`;
        const orig = r => r.currency !== 'EUR' ? `<small class="bd-orig">${esc(money(r.amount, r.currency))}</small>` : '';
        const splitTxt = r => { const sw = Array.isArray(r.split_with) ? r.split_with : []; if (!sw.length) return ps.length ? 'alle' : ''; return sw.map(x => pName(x.person)).join(', '); };
        const acts = r => `<button class="icon-act sw-edit" type="button" data-bd="edit" data-id="${esc(r.id)}" aria-label="Bearbeiten" title="Bearbeiten"${canW ? '' : ' disabled'}>${ic('pencil')}</button><button class="icon-act del sw-del" type="button" data-bd="del" data-id="${esc(r.id)}" aria-label="Löschen" title="Löschen"${canW ? '' : ' disabled'}>${ic('trash')}</button>`;
        const tableHtml = `<div class="tw bd-table"><table><thead><tr>${th('date', 'Datum')}${th('title', 'Ausgabe')}${th('cat', 'Kategorie')}${th('eur', 'Betrag', 'num')}${th('paid', 'Bezahlt von')}<th>Aufgeteilt</th>${th('status', 'Status')}<th></th></tr></thead><tbody>${list.map(r => `<tr class="bd-row${r.is_planned ? ' is-plan' : ''}" data-bd="edit" data-id="${esc(r.id)}">
                <td>${esc(fmtD(r.expense_date)) || '–'}</td>
                <td><b>${esc(strip(r.title))}</b>${r.linked_ref ? `<span class="bd-link" title="Aus ${r.linked_ref.startsWith('st:') ? 'Unterkünften' : 'Transporten'} übernommen">${ic('link')}</span>` : ''}${r.note ? `<small class="bd-note">${esc(r.note)}</small>` : ''}</td>
                <td><span class="bd-catpill">${ic((CAT[r.category] || CAT.visa_other).i)}${esc((CAT[r.category] || CAT.visa_other).l)}</span></td>
                <td class="num"><b>${esc(money(eur(r)))}</b>${orig(r)}</td>
                <td>${r.paid_by ? `${dot(r.paid_by)}${esc(pName(r.paid_by))}` : '–'}</td>
                <td>${esc(splitTxt(r))}</td><td>${stPill(r)}</td><td class="bd-acts-td">${acts(r)}</td></tr>`).join('')}</tbody></table></div>`;
        const cardsHtml = `<ul class="bd-cards">${list.map(r => `<li class="bd-card sw-row${r.is_planned ? ' is-plan' : ''}">
                <button type="button" class="bd-card-main" data-bd="edit" data-id="${esc(r.id)}">
                    <span class="bd-card-ic">${ic((CAT[r.category] || CAT.visa_other).i)}</span>
                    <span class="bd-card-txt"><b>${esc(strip(r.title))}</b><small>${esc([fmtD(r.expense_date), r.paid_by ? pName(r.paid_by) : '', splitTxt(r) && `→ ${splitTxt(r)}`].filter(Boolean).join(' · '))}</small></span>
                    <span class="bd-card-amt"><b>${esc(money(eur(r)))}</b>${orig(r)}${stPill(r)}</span>
                </button><div class="sw-acts">${acts(r)}</div></li>`).join('')}</ul>`;
        const opts = (cur, list0, all) => `<option value="">${all}</option>` + list0.map(([k, l]) => `<option value="${esc(k)}"${cur === k ? ' selected' : ''}>${esc(l)}</option>`).join('');
        const seg = [['', 'Alle'], ['planned', 'Geplant'], ['paid', 'Bezahlt']].map(([k, l]) => `<button type="button" class="f${filt.status === k ? ' on' : ''}" data-bd="status" data-k="${k}">${l}</button>`).join('');
        const filtered = filt.cat || filt.person || filt.status;
        root.innerHTML = `
            <div class="box bd-head">
                <div class="mh"><h2>${ic('wallet')}Budget &amp; Kostensplit</h2>
                    <div class="bd-head-acts"><button type="button" data-bd="sync"${canW ? '' : ' disabled'}>${ic('download')}<span>Kosten aus Unterkünften &amp; Flügen übernehmen</span></button></div></div>
                ${state === 'offline' ? `<div class="tb-banner">${ic('wifiOff')}<span>Offline – du siehst den letzten Stand. Bearbeiten ist erst wieder mit Internet möglich.</span></div>` : ''}
                <div class="bd-kpis">
                    <div class="bd-kpi main"><small>Gesamt</small><b>${esc(money(tot))}</b></div>
                    <div class="bd-kpi ok"><small>Bezahlt</small><b>${esc(money(paid))}</b></div>
                    <div class="bd-kpi warn"><small>Geplant</small><b>${esc(money(tot - paid))}</b></div>
                    ${ps.length ? `<div class="bd-kpi"><small>Ø pro Person</small><b>${esc(money(tot / ps.length))}</b></div>` : ''}
                </div>
                ${tot ? `<div class="bd-bar bd-bar-lg" role="img" aria-label="${esc(`${Math.round(paid / tot * 100)} % bezahlt`)}"><i class="bd-bar-paid" style="width:${(paid / tot * 100).toFixed(1)}%"></i><i class="bd-bar-plan" style="width:${((tot - paid) / tot * 100).toFixed(1)}%"></i></div>` : ''}
                ${ps.length > 1 ? `<div class="bd-head-settle"><h3>${ic('users')}Ausgleich</h3>${settleList(st)}</div>` : ''}
            </div>
            <div class="bd-grid">
                <div class="box"><h2>${ic('pie')}Nach Kategorie</h2>${catHtml}</div>
                <div class="box"><h2>${ic('users')}Pro Person &amp; Ausgleich</h2>${personHtml}${ps.length > 1 ? `<div class="bd-grid-settle"><h3>Wer schuldet wem?</h3>${settleList(st)}<p class="note">Aus bezahlten Ausgaben mit „Bezahlt von“; geplante zählen noch nicht.</p></div>` : ''}</div>
            </div>
            <div class="box bd-list">
                <div class="mh"><h2>${ic('list')}Ausgaben <span class="bd-count">${list.length}${filtered ? ` von ${rows.length}` : ''}</span></h2>
                    <button type="button" class="bd-add" data-bd="add"${canW ? '' : ' disabled'} aria-label="Ausgabe hinzufügen">${ic('plus')}<span>Ausgabe</span></button></div>
                <div class="bd-filters">
                    <div class="bd-seg">${seg}</div>
                    <select data-bd="fcat" aria-label="Kategorie filtern">${opts(filt.cat, CATS.map(([k, l]) => [k, l]), 'Alle Kategorien')}</select>
                    ${ps.length ? `<select data-bd="fperson" aria-label="Person filtern">${opts(filt.person, ps.map(p => [p.key, p.name || p.key]), 'Alle Personen')}</select>` : ''}
                    ${filtered ? `<button type="button" class="link-inline" data-bd="reset">Filter zurücksetzen</button>` : ''}
                </div>
                ${list.length ? tableHtml + cardsHtml : `<p class="note">${rows.length ? 'Keine Ausgaben für diesen Filter.' : 'Noch keine Ausgaben. Lege die erste mit „+ Ausgabe“ an oder übernimm die Preise aus Unterkünften und Transporten.'}</p>`}
            </div>`;
    }
    function tile(tot) {
        if (window.TBTripMobile && TBTripMobile.setTile) TBTripMobile.setTile('budget', { text: rows.length ? money(tot).replace(/,\d\d(?=\s?€)/, '') : 'Noch leer' });
    }

    /* ---------- Ausgabe bearbeiten ---------- */
    function editExpense(r) {
        const PL = window.TBPlanner && TBPlanner.sheet ? TBPlanner : null;
        if (!PL || !editable()) { if (!PL) alert('Der Editor konnte nicht geladen werden. Bitte die Seite neu laden.'); return; }
        const isNew = !r, u = PL.ui, ps = persons(), x = r || { category: 'visa_other', currency: 'EUR', exchange_rate_eur: 1, is_planned: false, split_with: [] };
        const sw = Array.isArray(x.split_with) ? x.split_with : [];
        const mode = !sw.length ? 'all' : sw.some(s => s.amount != null) ? 'custom' : 'some';
        const inSw = k => !sw.length || sw.some(s => s.person === k), amtOf = k => { const s = sw.find(y => y.person === k); return s && s.amount != null ? String(s.amount).replace('.', ',') : ''; };
        const curList = [...new Set([...CURS, ...rows.map(y => y.currency)])];
        const split = ps.length ? `<fieldset class="pl-who bd-split m-${mode}"><legend>Aufgeteilt auf</legend>
                <div class="bd-seg bd-mode">${[['all', 'Alle gleich'], ['some', 'Einzelne'], ['custom', 'Individuell']].map(([k, l]) => `<label><input type="radio" name="mode" value="${k}"${mode === k ? ' checked' : ''}><span>${l}</span></label>`).join('')}</div>
                ${ps.map((p, i) => `<div class="bd-sp"><label class="pl-check"><input type="checkbox" name="sp${i}"${inSw(p.key) ? ' checked' : ''}><span><i style="background:${esc(col(p.color, 'var(--p1)'))}"></i>${esc(p.name || p.key)}</span></label>
                    <input name="amt${i}" value="${esc(amtOf(p.key))}" inputmode="decimal" placeholder="Rest" aria-label="Anteil ${esc(p.name || p.key)}"></div>`).join('')}
                <small class="bd-split-hint">Individuell: Beträge in der Währung der Ausgabe; leere Felder teilen sich den Rest.</small></fieldset>` : '';
        PL.sheet({
            title: isNew ? 'Neue Ausgabe' : 'Ausgabe bearbeiten',
            submit: isNew ? 'Hinzufügen' : 'Speichern',
            extra: isNew ? '' : `<button type="button" class="btn-action bd-del-btn">${ic('trash')}Löschen</button>`,
            body: u.field('Titel', u.inp('title', strip(x.title), 'required maxlength="200" placeholder="z. B. Tuk-Tuk Bangkok"'))
                + `<div class="pl-row">${u.field('Kategorie', u.sel('category', x.category, CATS.map(([k, l]) => [k, l])))}${u.field('Datum', u.inp('date', x.expense_date || '', 'type="date"'))}</div>`
                + `<div class="pl-row">${u.field('Betrag', u.inp('amount', x.amount != null ? String(x.amount).replace('.', ',') : '', 'inputmode="decimal" placeholder="0,00" required'))}
                   ${u.field('Währung', `<input name="currency" value="${esc(x.currency || 'EUR')}" list="bdCurList" maxlength="3" autocapitalize="characters" class="pl-short"><datalist id="bdCurList">${curList.map(c => `<option value="${esc(c)}">`).join('')}</datalist>`)}</div>`
                + `<div class="pl-row bd-rate-row">${u.field('Kurs: 1 <span class="bd-cur">' + esc(x.currency || 'EUR') + '</span> = … EUR', u.inp('rate', String(x.exchange_rate_eur ?? 1).replace('.', ','), 'inputmode="decimal"'))}<output class="bd-conv"></output></div>`
                + `<div class="pl-row">${u.field('Status', u.sel('planned', x.is_planned ? '1' : '0', [['0', 'Bezahlt'], ['1', 'Geplant']]))}
                   ${ps.length ? u.field('Bezahlt von', u.sel('paid_by', x.paid_by || '', [['', '– noch niemand –'], ...ps.map(p => [p.key, p.name || p.key]), ...(x.paid_by && !ps.some(p => p.key === x.paid_by) ? [[x.paid_by, x.paid_by]] : [])])) : ''}</div>`
                + split
                + u.field('Notiz', u.area('note', x.note || '', 'maxlength="2000"')),
            onOpen: f => {
                const conv = () => {
                    const cur = curCode(f.elements.currency.value || 'EUR'), a = num(f.elements.amount.value), rate = num(f.elements.rate.value);
                    f.querySelector('.bd-cur').textContent = cur;
                    f.querySelector('.bd-rate-row').hidden = cur === 'EUR';
                    f.querySelector('.bd-conv').textContent = cur !== 'EUR' && a > 0 && rate > 0 ? '= ' + money(a * rate) : '';
                };
                f.elements.currency.addEventListener('change', () => {
                    const cur = curCode(f.elements.currency.value); f.elements.currency.value = cur;
                    const lr = cur === 'EUR' ? 1 : lastRate(cur); if (lr) f.elements.rate.value = String(lr).replace('.', ',');
                    conv();
                });
                ['input', 'change'].forEach(ev => { f.elements.amount.addEventListener(ev, conv); f.elements.rate.addEventListener(ev, conv); });
                conv();
                const fs = f.querySelector('.bd-split');
                if (fs) f.querySelectorAll('input[name=mode]').forEach(rb => rb.addEventListener('change', () => { fs.className = `pl-who bd-split m-${rb.value}`; }));
                const del = f.closest('dialog').querySelector('.bd-del-btn');
                if (del) del.onclick = () => { f.closest('dialog').close(); removeExpense(r); };
            },
            done: async f => {
                const title = u.val(f, 'title'), amount = num(u.val(f, 'amount')), currency = curCode(u.val(f, 'currency') || 'EUR');
                const rate = currency === 'EUR' ? 1 : num(u.val(f, 'rate')), date = u.val(f, 'date');
                if (!title) { alert('Bitte einen Titel eingeben.'); return false; }
                if (amount == null || !(amount >= 0)) { alert('Bitte den Betrag als Zahl eingeben.'); return false; }
                if (!(rate > 0)) { alert(`Bitte den Wechselkurs eingeben: Wie viel EUR ist 1 ${currency}?`); return false; }
                let split_with = [];
                if (ps.length) {
                    const m = (f.querySelector('input[name=mode]:checked') || {}).value || 'all';
                    const on = ps.map((p, i) => ({ p, i })).filter(({ i }) => f.elements['sp' + i].checked);
                    if (m !== 'all') {
                        if (!on.length) { alert('Bitte mindestens eine Person für die Aufteilung auswählen.'); return false; }
                        split_with = on.map(({ p, i }) => ({ person: p.key, amount: m === 'custom' ? num(f.elements['amt' + i].value) : null }));
                        if (split_with.some(s => Number.isNaN(s.amount) || (s.amount != null && s.amount < 0))) { alert('Bitte die Anteile als Zahlen eingeben.'); return false; }
                        const sum = split_with.reduce((n, s) => n + (s.amount || 0), 0);
                        if (sum > amount + 0.005) { alert(`Die Anteile (${money(sum, currency)}) sind größer als der Betrag (${money(amount, currency)}).`); return false; }
                        if (m === 'custom' && split_with.every(s => s.amount != null) && Math.abs(sum - amount) > 0.01) { alert(`Die Anteile ergeben ${money(sum, currency)}, der Betrag ist ${money(amount, currency)}. Lass ein Feld leer, damit es den Rest übernimmt.`); return false; }
                        if (m === 'custom' && split_with.every(s => s.amount == null)) split_with = split_with.map(s => ({ person: s.person, amount: null }));
                    }
                }
                const payload = {
                    title, category: u.val(f, 'category'), amount: r2(amount), currency, exchange_rate_eur: +rate.toFixed(6),
                    expense_date: ISO.test(date) ? date : null, is_planned: u.val(f, 'planned') === '1',
                    paid_by: ps.length ? (u.val(f, 'paid_by') || null) : (x.paid_by || null), split_with: ps.length ? split_with : (x.split_with || []), note: u.val(f, 'note') || null
                };
                if (!editable()) return false;
                return write(async () => {
                    if (isNew) rows.push(await q(TB.sb.from('travelbase_expenses').insert({ ...payload, trip_id: H.tripId }).select(FIELDS).single()));
                    else Object.assign(r, await q(TB.sb.from('travelbase_expenses').update(payload).eq('id', r.id).select(FIELDS).single()));
                });
            }
        });
    }
    function removeExpense(r) {
        if (!r || !editable() || !confirm(`„${strip(r.title)}“ löschen?`)) return;
        write(async () => { await q(TB.sb.from('travelbase_expenses').delete().eq('id', r.id)); rows = rows.filter(x => x !== r); });
    }

    /* ---------- Kosten aus Unterkünften & Transporten übernehmen (einmalig, ohne Duplikate über linked_ref) ---------- */
    const refKey = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9|]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 280);
    function candidates() {
        const out = [];
        ((H.stations && H.stations()) || []).forEach(s => {
            const price = num(s && s.price); if (!s || !(price > 0)) return;
            const name = strip(s.hotel || s.name || s.title) || 'Unterkunft', d = [s.checkin, s.from].find(v => ISO.test(v || '')) || '';
            out.push({ linked_ref: 'st:' + refKey(`${name}|${d}`), title: name, category: 'accommodation', amount: r2(price), currency: curCode(s.currency), expense_date: d || null, is_planned: s.status !== 'booked' });
        });
        ((H.flights && H.flights()) || []).forEach(fl => {
            const price = num(fl && fl.price_value); if (!fl || fl.info || !(price > 0)) return;
            const a = fl.from || {}, b = fl.to || {}, d = ISO.test(a.date || '') ? a.date : '';
            const route = [a.code || a.city, b.code || b.city].filter(Boolean).map(strip).join(' → ');
            out.push({ linked_ref: 'fl:' + refKey(`${a.code || a.city}|${b.code || b.city}|${d}|${fl.label || ''}`), title: [strip(fl.label), route].filter(Boolean).join(' · ') || 'Transport',
                category: !fl.mode || fl.mode === 'flight' ? 'flights' : 'transport', amount: r2(price), currency: curCode(fl.currency), expense_date: d || null, is_planned: !!fl.planned });
        });
        const have = new Set(rows.map(r => r.linked_ref).filter(Boolean)), seen = new Set();
        const all = out.filter(c => !seen.has(c.linked_ref) && seen.add(c.linked_ref));
        return { fresh: all.filter(c => !have.has(c.linked_ref)), known: all.filter(c => have.has(c.linked_ref)).length };
    }
    function syncDialog() {
        const PL = window.TBPlanner && TBPlanner.sheet ? TBPlanner : null;
        if (!PL || !editable()) return;
        const { fresh, known } = candidates();
        if (!fresh.length) { alert(known ? `Alle ${known} Preise aus Unterkünften und Transporten sind schon im Budget.` : 'Bei den Unterkünften und Transporten sind noch keine Preise eingetragen (Feld „Preis“).'); return; }
        const curs = [...new Set(fresh.map(c => c.currency).filter(c => c !== 'EUR'))];
        PL.sheet({
            title: 'Kosten übernehmen', submit: `${fresh.length} übernehmen`,
            body: `<p class="note">Diese Preise stehen bei Unterkünften und Transporten und sind noch nicht im Budget${known ? ` (${known} schon übernommen)` : ''}. Sie werden auf alle Reisenden aufgeteilt; „Bezahlt von“ kannst du danach je Ausgabe setzen.</p>
                <fieldset class="pl-who bd-sync"><legend>Übernehmen</legend>${fresh.map((c, i) => `<label class="pl-check bd-sync-row"><input type="checkbox" name="c${i}" checked><span>${ic(CAT[c.category].i)}<b>${esc(c.title)}</b><small>${esc([fmtD(c.expense_date), c.is_planned ? 'geplant' : 'bezahlt'].filter(Boolean).join(' · '))}</small><em>${esc(money(c.amount, c.currency))}</em></span></label>`).join('')}</fieldset>
                ${curs.map(c => PL.ui.field(`Kurs: 1 ${esc(c)} = … EUR`, PL.ui.inp('rate_' + c, lastRate(c) ? String(lastRate(c)).replace('.', ',') : '', 'inputmode="decimal" required'))).join('')}`,
            done: async f => {
                const rates = { EUR: 1 };
                for (const c of curs) { const v = num(f.elements['rate_' + c].value); if (!(v > 0)) { alert(`Bitte den Wechselkurs für ${c} eingeben.`); return false; } rates[c] = v; }
                const pick = fresh.filter((c, i) => f.elements['c' + i].checked).map(c => ({ ...c, trip_id: H.tripId, exchange_rate_eur: rates[c.currency], split_with: [] }));
                if (!pick.length) return true;
                if (!editable()) return false;
                return write(async () => { rows.push(...await q(TB.sb.from('travelbase_expenses').insert(pick).select(FIELDS))); });
            }
        });
    }

    /* ---------- Ereignisse ---------- */
    function onClick(e) {
        const b = e.target.closest('[data-bd]');
        if (!b || !root.contains(b) || b.tagName === 'SELECT') return;
        const a = b.dataset.bd, byId = () => rows.find(r => String(r.id) === b.dataset.id);
        if (a === 'edit') { e.stopPropagation(); if (state === 'ok') editExpense(byId()); else editable(); }
        else if (a === 'del') { e.stopPropagation(); removeExpense(byId()); }
        else if (a === 'add') editExpense(null);
        else if (a === 'sync') syncDialog();
        else if (a === 'status') { filt.status = b.dataset.k; render(); }
        else if (a === 'cat') { filt.cat = filt.cat === b.dataset.k ? '' : b.dataset.k; render(); }
        else if (a === 'reset') { filt.cat = filt.person = filt.status = ''; render(); }
        else if (a === 'sort') { if (sort.k === b.dataset.k) sort.dir *= -1; else { sort.k = b.dataset.k; sort.dir = b.dataset.k === 'eur' || b.dataset.k === 'date' ? -1 : 1; } render(); }
    }
    function onChange(e) {
        const s = e.target.closest('select[data-bd]');
        if (!s) return;
        if (s.dataset.bd === 'fcat') filt.cat = s.value;
        if (s.dataset.bd === 'fperson') filt.person = s.value;
        render();
    }

    function init(host) {
        if (!host || !window.TB || !TB.sb || !host.tripId) return;
        if (host.role !== 'admin' && host.role !== 'member') return;   /* Gäste: kein Budget */
        H = host;
        let el = document.getElementById('budget');
        if (!el) return;
        if (!el.dataset.bdBound) { el.dataset.bdBound = '1'; el.addEventListener('click', onClick); el.addEventListener('change', onChange); }
        window.TBBudget.ready = true;
        render();
        load();
    }
    window.TBBudget = { init, ready: false, refresh: () => render(), reload: () => H && load(), shares, settle, balances };
})();
