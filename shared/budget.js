/* TravelBase – Budget & Kostensplit (Bereich #budget)
   TBBudget.init(host) baut den Bereich in <div id="budget" class="pane"> und lädt die Ausgaben (Tabelle travelbase_expenses,
   nur admin/member – Gäste sehen den Bereich nicht, RLS sperrt sie zusätzlich).
   host = {
     tripId, slug, role, offline,
     persons()  → [{ key, name, color }]   Reisende (aus den Etappen); Schlüssel landen in paid_by / split_with
     stations() → [Unterkunft, …]          flach; genutzt: price, currency, hotel|name|title, checkin|from, status
     flights()  → [Transport, …]            genutzt: price_value, currency, label, from/to (code, city, date), mode, planned, info
     others()   → [Sonstige Buchung, …]     genutzt: price, currency, title, kind, date, status (optional)
     main() → [Schlüssel] | undefined, setMain(list)   Hauptpersonen (Daten budgetMain, fehlt = alle; nur Admins ändern):
              nur sie bekommen eine große Karte mit Kategorien, alle anderen stehen eingeklappt unter „Weitere Personen“
   }
   Ausgabe: amount in currency, exchange_rate_eur = Wert von 1 Einheit in EUR (EUR = 1), is_planned (geplant/bezahlt),
   split_with = Beteiligte: [] = noch niemand ausgewählt (Vorgabe, orange markiert) | [{ person, amount: null }] (gleich) |
   [{ person, amount: 12.5 }] (individuell, leere Beträge teilen sich den Rest); optional je Eintrag paid: true/false.
   Bezahlung (mode): „offen“ (is_planned, kein paid_by) · „ausgelegt“ (paid_by = eine Person hat alles bezahlt, die anderen
   schulden ihr ihren Anteil, bis sie zurückgezahlt haben: paid: true) · „jeder selbst“ (paid-Flags je Beteiligtem, is_planned bis alle bezahlt haben, keine Schulden).
   linked_ref = "st:…" / "fl:…" / "ot:…" für übernommene Unterkünfte/Transporte/Sonstige Buchungen (je Reise eindeutig).
   Ausgleichs-Bilanz: nur ausgelegte Ausgaben mit Beteiligten. TBBudget.refresh() nach Änderungen an Reisenden/Unterkünften. */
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
    /* Hauptpersonen (host.main() → Schlüssel, fehlt = alle); andere werden nur verkleinert angezeigt, gerechnet wird gleich */
    const mainKeys = () => { const m = H && H.main && H.main(); return Array.isArray(m) && m.length ? m.map(String) : null; };
    const isMain = k => { const m = mainKeys(); return !m || m.includes(String(k)); };
    const pColor = k => { const p = persons().find(x => x.key === k); return col(p && p.color, 'var(--p1)'); };
    const eur = r => (+r.amount || 0) * (+r.exchange_rate_eur || 1);
    const r2 = v => Math.round(v * 100) / 100;
    const money = (v, cur = 'EUR') => { try { return new Intl.NumberFormat('de-DE', { style: 'currency', currency: cur }).format(v || 0); } catch (e) { return `${(+v || 0).toFixed(2)} ${cur}`; } };
    /* Zahl aus deutscher oder englischer Eingabe: „1.234,50“, „1234,5“, „0.026“ */
    const num = s => { let v = String(s ?? '').trim().replace(/[\s\u00a0]/g, ''); if (v.includes(',')) v = v.replace(/\./g, '').replace(',', '.'); return v === '' ? null : isFinite(+v) ? +v : NaN; };
    const WD = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
    const fmtD = iso => ISO.test(iso || '') ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(2, 4)} (${WD[new Date(iso + 'T12:00:00Z').getUTCDay()]})` : '';
    const curCode = c => { const s = String(c || '').trim().toUpperCase(); return /^[A-Z]{3}$/.test(s) ? s : SYM[s] || 'EUR'; };
    /* Anteil je Person in EUR */
    function shares(r) {
        const tot = eur(r), rate = +r.exchange_rate_eur || 1;
        const sw = parts(r);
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
    /* Beteiligte (leer = noch niemand ausgewählt) und Art der Bezahlung */
    const parts = r => Array.isArray(r.split_with) ? r.split_with.filter(x => x && x.person) : [];
    const mode = r => r.paid_by ? 'one' : parts(r).some(x => typeof x.paid === 'boolean') ? 'each' : !r.is_planned ? 'one' : 'open';
    /* hat die Person ihren Teil erledigt? (jeder selbst: bezahlt; ausgelegt: ist die Zahlende oder hat zurückgezahlt) */
    const settled = (r, x) => mode(r) === 'each' ? !!x.paid : mode(r) === 'one' && !r.is_planned && (x.person === r.paid_by || !!x.paid);
    /* bereits bezahlter Teil in EUR */
    function paidEur(r) {
        const m = mode(r);
        if (m === 'one') return r.is_planned ? 0 : eur(r);
        if (m === 'each') { const sh = shares(r); return parts(r).filter(x => x.paid).reduce((n, x) => n + (sh[x.person] || 0), 0); }
        return 0;
    }
    /* Saldo je Person aus ausgelegten Ausgaben: + bekommt Geld, − schuldet */
    function balances() {
        const net = {};
        rows.filter(r => mode(r) === 'one' && !r.is_planned && r.paid_by && parts(r).length).forEach(r => {
            const sh = shares(r);
            parts(r).filter(x => !settled(r, x)).forEach(x => { const v = sh[x.person] || 0; net[r.paid_by] = (net[r.paid_by] || 0) + v; net[x.person] = (net[x.person] || 0) - v; });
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
        const st = r => !parts(r).length ? 'none' : paidEur(r) >= eur(r) - 0.004 && mode(r) !== 'open' ? 'paid' : 'planned';
        return rows.filter(r => (!filt.cat || r.category === filt.cat) && (!filt.status || (filt.status === 'none' ? !parts(r).length : st(r) === filt.status))
            && (!filt.person || r.paid_by === filt.person || (shares(r)[filt.person] || 0) > 0.004));
    }
    function sorted(list) {
        const v = { date: r => r.expense_date || '9999', title: r => strip(r.title).toLowerCase(), cat: r => (CAT[r.category] || {}).l || '', eur, paid: r => pName(r.paid_by || ''), status: r => paidEur(r) / (eur(r) || 1) }[sort.k] || (r => r.expense_date || '');
        return list.slice().sort((a, b) => { const x = v(a), y = v(b); return (x < y ? -1 : x > y ? 1 : 0) * sort.dir; });
    }
    const dot = k => `<i class="bd-dot" style="background:${esc(pColor(k))}"></i>`;
    const settleList = (list, cls = '') => list.length
        ? `<ul class="bd-settle ${cls}">${list.map(s => `<li>${dot(s.from)}<b>${esc(pName(s.from))}</b><span>schuldet</span>${dot(s.to)}<b>${esc(pName(s.to))}</b><em>${esc(money(s.amount))}</em></li>`).join('')}</ul>`
        : `<p class="note bd-even ${cls}">${ic('checkCircle')}Alles ausgeglichen.</p>`;

    function render() {
        root = document.getElementById('budget');
        if (!root || !H) return;
        const tot = rows.reduce((n, r) => n + eur(r), 0), paid = rows.reduce((n, r) => n + paidEur(r), 0), nobody = rows.filter(r => !parts(r).length).length;
        const ps = persons(), net = balances(), st = settle(net), canW = state === 'ok';
        tile(tot);
        if (state === 'error') { root.innerHTML = `<div class="box"><h2>${ic('wallet')}Budget &amp; Kostensplit</h2><p class="note">${esc(errMsg)}</p></div>`; return; }
        if (state === 'load') { root.innerHTML = `<div class="box"><h2>${ic('wallet')}Budget &amp; Kostensplit</h2><p class="note">Lade Ausgaben …</p></div>`; return; }
        /* Kategorien */
        const byCat = CATS.map(([k]) => { const l = rows.filter(r => r.category === k); const pd = l.reduce((n, r) => n + paidEur(r), 0); return { k, paid: pd, plan: l.reduce((n, r) => n + eur(r), 0) - pd, n: l.length }; }).filter(c => c.n);
        const maxCat = Math.max(1, ...byCat.map(c => c.paid + c.plan));
        const catHtml = byCat.length ? byCat.map(c => `<button type="button" class="bd-cat${filt.cat === c.k ? ' on' : ''}" data-bd="cat" data-k="${c.k}">
                <span class="bd-cat-ic">${ic(CAT[c.k].i)}</span>
                <span class="bd-cat-main"><span class="bd-cat-top"><b>${esc(CAT[c.k].l)}</b><em>${esc(money(c.paid + c.plan))}</em></span>
                <span class="bd-bar" role="img" aria-label="${esc(`${money(c.paid)} bezahlt, ${money(c.plan)} geplant`)}"><i class="bd-bar-paid" style="width:${(c.paid / maxCat * 100).toFixed(1)}%"></i><i class="bd-bar-plan" style="width:${(c.plan / maxCat * 100).toFixed(1)}%"></i></span>
                <small>${c.n} ${c.n === 1 ? 'Eintrag' : 'Einträge'}${c.plan ? ` · ${esc(money(c.plan))} geplant` : ''}</small></span></button>`).join('')
            : '<p class="note">Noch keine Ausgaben.</p>';
        /* je Person: Anteil (geplant + bezahlt) gesamt und je Kategorie; Ausgelegt/Saldo nur im eingeklappten Ausgleich */
        const shareAll = {}, sharePaid = {}, shareCat = {}, cntCat = {};
        rows.forEach(r => {
            const t = eur(r), f = t > 0.004 ? Math.min(1, paidEur(r) / t) : 0, c = CAT[r.category] ? r.category : 'visa_other';
            Object.entries(shares(r)).forEach(([p, v]) => {
                shareAll[p] = (shareAll[p] || 0) + v; sharePaid[p] = (sharePaid[p] || 0) + v * f;
                (shareCat[p] = shareCat[p] || {})[c] = (shareCat[p][c] || 0) + v;
                if (v > 0.004) (cntCat[p] = cntCat[p] || {})[c] = (cntCat[p][c] || 0) + 1;
            });
        });
        /* ausgelegt = für andere vorgestreckt (ausgelegte Ausgabe ohne den eigenen Anteil); „jeder selbst“ zählt nicht */
        const outlay = {};
        rows.forEach(r => {
            if (mode(r) === 'one' && !r.is_planned && r.paid_by) { const v = eur(r) - (shares(r)[r.paid_by] || 0); if (v > 0.004) outlay[r.paid_by] = (outlay[r.paid_by] || 0) + v; }
        });
        const keys = [...new Set([...ps.map(p => p.key), ...Object.keys(shareAll), ...Object.keys(outlay)])];
        const mains = keys.filter(isMain), others = keys.filter(k => !isMain(k));
        const pct = (v, m) => (m > 0 ? Math.max(0, Math.min(100, v / m * 100)) : 0).toFixed(1);
        const personCard = k => {
            const all = shareAll[k] || 0, pd = Math.min(all, sharePaid[k] || 0);
            const cats = CATS.map(([c]) => [c, (shareCat[k] || {})[c] || 0]).filter(([, v]) => v > 0.004).sort((x, y) => y[1] - x[1]);
            const maxC = Math.max(0.01, ...cats.map(([, v]) => v));
            return `<div class="bd-person" role="button" tabindex="0" data-bd="person" data-k="${esc(k)}" aria-label="${esc(`Details für ${pName(k)}`)}">
                <div class="bd-p-top"><span class="bd-p-name">${dot(k)}<b>${esc(pName(k))}</b>${ic('chevronRight')}</span><em>${esc(money(all))}</em></div>
                ${all > 0.004 ? `<span class="bd-bar" role="img" aria-label="${esc(`${money(pd)} bezahlt, ${money(all - pd)} geplant`)}"><i class="bd-bar-paid" style="width:${pct(pd, all)}%"></i><i class="bd-bar-plan" style="width:${pct(all - pd, all)}%"></i></span>
                <small class="bd-p-sub">${esc(money(pd))} bezahlt${all - pd > 0.004 ? ` · ${esc(money(all - pd))} geplant` : ''}</small>` : '<small class="bd-p-sub">Noch keine Ausgaben.</small>'}
                ${cats.length ? `<ul class="bd-pc">${cats.map(([c, v]) => `<li><span class="bd-pc-ic">${ic(CAT[c].i)}</span><span class="bd-pc-l">${esc(CAT[c].l)}${(cntCat[k] || {})[c] ? ` <small>${(cntCat[k] || {})[c]}</small>` : ''}</span><span class="bd-pc-bar"><i style="width:${pct(v, maxC)}%"></i></span><em>${esc(money(v))}</em></li>`).join('')}</ul>` : ''}
            </div>`;
        };
        const othersHtml = others.length ? `<details class="bd-fold bd-others"${filt.person && others.includes(filt.person) ? ' open' : ''}><summary>${ic('chevronRight')}<span>Weitere Personen <small>(${others.length})</small></span><em>${esc(money(others.reduce((n, k) => n + (shareAll[k] || 0), 0)))}</em></summary>
                <ul class="bd-mini">${others.map(k => `<li class="bd-mini-btn" role="button" tabindex="0" data-bd="person" data-k="${esc(k)}">${dot(k)}<span>${esc(pName(k))}</span><em>${esc(money(shareAll[k] || 0))}</em></li>`).join('')}</ul>
                <p class="note">Kosten dieser Personen werden hier nicht vollständig erfasst. ${H.role === 'admin' && H.setMain ? 'Auswahl über das Personen-Symbol oben.' : ''}</p></details>` : '';
        const openSettle = st.length;
        const settleHtml = keys.length > 1 ? `<details class="bd-fold bd-settle-box"><summary>${ic('chevronRight')}<span>Ausgelegt &amp; Ausgleich</span><small class="bd-fold-st${openSettle ? ' warn' : ''}">${openSettle ? `${openSettle} offen` : 'ausgeglichen'}</small></summary>
                <ul class="bd-mini">${keys.map(k => { const b = r2(net[k] || 0); return `<li>${dot(k)}<span>${esc(pName(k))}</span><small>für andere ausgelegt ${esc(money(outlay[k] || 0))}</small><em class="${b > 0.004 ? 'pos' : b < -0.004 ? 'neg' : ''}">${b > 0.004 ? '+' : ''}${esc(money(b))}</em></li>`; }).join('')}</ul>
                <h3>Wer schuldet wem?</h3>${settleList(st)}<p class="note">„Ausgelegt“ = was jemand für andere vorgestreckt hat (ohne den eigenen Anteil). Offene Ausgaben und „jeder selbst“ zählen nicht. Saldo: + bekommt Geld, − schuldet.</p></details>` : '';
        const mainBtn = H.role === 'admin' && H.setMain && ps.length > 1 ? `<button type="button" class="ql-edit" data-bd="main" aria-label="Hauptpersonen wählen" title="Wer steht im Budget im Vordergrund?">${ic('users')}</button>` : '';
        const personHtml = keys.length ? `${mains.length ? `<div class="bd-people">${mains.map(personCard).join('')}</div>` : ''}${othersHtml}${settleHtml}`
            : `<p class="note">Lege in den Etappen unter „Reisende“ Personen an, um Kosten aufzuteilen.</p>`;
        /* Liste */
        const list = sorted(visible());
        const th = (k, l, cls = '') => `<th class="${cls}"><button type="button" class="bd-sort${sort.k === k ? ' on' : ''}" data-bd="sort" data-k="${k}">${esc(l)}${sort.k === k ? ic(sort.dir > 0 ? 'chevronUp' : 'chevronDown') : ''}</button></th>`;
        const stOf = r => { const p = paidEur(r), t = eur(r); return p >= t - 0.004 && !(mode(r) === 'open') ? ['paid', 'Bezahlt'] : p > 0.004 ? ['part', 'Teilweise'] : ['plan', 'Geplant']; };
        const stPill = r => { const [c, l] = stOf(r); return `<span class="bd-st ${c}">${l}</span>`; };
        /* Beteiligte als farbige Punkte (gefüllt = hat bezahlt bzw. Auslage, Ring = noch offen); niemand = orange Markierung */
        const dots = r => {
            const ps0 = parts(r), m = mode(r);
            if (!ps0.length) return `<span class="bd-none">${ic('alert')}Niemand ausgewählt</span>`;
            return `<span class="bd-dots">${ps0.map(x => { const done = settled(r, x), t = m === 'one' && !r.is_planned ? (x.person === r.paid_by ? ' · hat ausgelegt' : done ? ' · zurückgezahlt' : ' · schuldet noch') : done ? ' · bezahlt' : ' · offen'; return `<i class="bd-pdot${done ? '' : ' open'}" style="--c:${esc(pColor(x.person))}" title="${esc(pName(x.person) + t)}"></i>`; }).join('')}</span>`;
        };
        const payTxt = r => { const m = mode(r); return m === 'each' ? `jeder selbst · ${parts(r).filter(x => x.paid).length}/${parts(r).length}` : m === 'one' ? (r.paid_by ? pName(r.paid_by) + (parts(r).length && parts(r).every(x => settled(r, x)) ? ' · beglichen' : '') : 'wer?') : 'offen'; };
        const orig = r => r.currency !== 'EUR' ? `<small class="bd-orig">${esc(money(r.amount, r.currency))}</small>` : '';
        const acts = r => `<button class="icon-act sw-edit" type="button" data-bd="edit" data-id="${esc(r.id)}" aria-label="Bearbeiten" title="Bearbeiten"${canW ? '' : ' disabled'}>${ic('pencil')}</button><button class="icon-act del sw-del" type="button" data-bd="del" data-id="${esc(r.id)}" aria-label="Löschen" title="Löschen"${canW ? '' : ' disabled'}>${ic('trash')}</button>`;
        const tableHtml = `<div class="tw bd-table"><table><thead><tr>${th('date', 'Datum')}${th('title', 'Ausgabe')}${th('cat', 'Kategorie')}${th('eur', 'Betrag', 'num')}<th>Beteiligt</th>${th('paid', 'Bezahlt von')}${th('status', 'Status')}<th></th></tr></thead><tbody>${list.map(r => `<tr class="bd-row is-${stOf(r)[0]}${parts(r).length ? '' : ' is-none'}" data-bd="edit" data-id="${esc(r.id)}">
                <td>${esc(fmtD(r.expense_date)) || '–'}</td>
                <td><b>${esc(strip(r.title))}</b>${r.linked_ref ? `<span class="bd-link" title="Aus ${r.linked_ref.startsWith('st:') ? 'Unterkünften' : r.linked_ref.startsWith('ot:') ? 'Sonstigen Buchungen' : 'Transporten'} übernommen">${ic('link')}</span>` : ''}${r.note ? `<small class="bd-note">${esc(r.note)}</small>` : ''}</td>
                <td><span class="bd-catpill">${ic((CAT[r.category] || CAT.visa_other).i)}${esc((CAT[r.category] || CAT.visa_other).l)}</span></td>
                <td class="num"><b>${esc(money(eur(r)))}</b>${orig(r)}</td>
                <td>${dots(r)}</td>
                <td>${mode(r) === 'one' && r.paid_by ? dot(r.paid_by) : ''}${esc(payTxt(r))}</td><td>${stPill(r)}</td><td class="bd-acts-td">${acts(r)}</td></tr>`).join('')}</tbody></table></div>`;
        const cardsHtml = `<ul class="bd-cards">${list.map(r => `<li class="bd-card sw-row is-${stOf(r)[0]}${parts(r).length ? '' : ' is-none'}">
                <button type="button" class="bd-card-main" data-bd="edit" data-id="${esc(r.id)}">
                    <span class="bd-card-ic">${ic((CAT[r.category] || CAT.visa_other).i)}</span>
                    <span class="bd-card-txt"><b>${esc(strip(r.title))}</b><small>${esc([fmtD(r.expense_date), mode(r) === 'each' ? `${parts(r).filter(x => x.paid).length}/${parts(r).length} bezahlt` : mode(r) === 'one' ? 'ausgelegt: ' + payTxt(r) : ''].filter(Boolean).join(' · '))}</small>${dots(r)}</span>
                    <span class="bd-card-amt"><b>${esc(money(eur(r)))}</b>${orig(r)}${stPill(r)}</span>
                </button><div class="sw-acts">${acts(r)}</div></li>`).join('')}</ul>`;
        const opts = (cur, list0, all) => `<option value="">${all}</option>` + list0.map(([k, l]) => `<option value="${esc(k)}"${cur === k ? ' selected' : ''}>${esc(l)}</option>`).join('');
        const seg = [['', 'Alle'], ['planned', 'Offen'], ['paid', 'Bezahlt'], ...(nobody ? [['none', `Ohne Beteiligte (${nobody})`]] : [])].map(([k, l]) => `<button type="button" class="f${filt.status === k ? ' on' : ''}" data-bd="status" data-k="${k}">${l}</button>`).join('');
        const filtered = filt.cat || filt.person || filt.status;
        root.innerHTML = `
            <div class="box bd-head">
                <div class="mh"><h2>${ic('wallet')}Budget &amp; Kostensplit</h2>
                    <div class="bd-head-acts"><button type="button" data-bd="sync"${canW ? '' : ' disabled'}>${ic('download')}<span>Kosten aus Buchungen übernehmen</span></button></div></div>
                ${state === 'offline' ? `<div class="tb-banner">${ic('wifiOff')}<span>Offline – du siehst den letzten Stand. Bearbeiten ist erst wieder mit Internet möglich.</span></div>` : ''}
                <div class="bd-kpis">
                    <div class="bd-kpi main"><small>Gesamt</small><b>${esc(money(tot))}</b></div>
                    <div class="bd-kpi ok"><small>Bezahlt</small><b>${esc(money(paid))}</b></div>
                    <div class="bd-kpi warn"><small>Geplant</small><b>${esc(money(tot - paid))}</b></div>
                </div>
                ${nobody ? `<button type="button" class="tb-banner bd-nobody" data-bd="status" data-k="none">${ic('alert')}<span><b>${nobody} ${nobody === 1 ? 'Ausgabe' : 'Ausgaben'} ohne Beteiligte</b> – zählen noch bei niemandem. Antippen zum Anzeigen.</span></button>` : ''}
                ${tot ? `<div class="bd-bar bd-bar-lg" role="img" aria-label="${esc(`${Math.round(paid / tot * 100)} % bezahlt`)}"><i class="bd-bar-paid" style="width:${(paid / tot * 100).toFixed(1)}%"></i><i class="bd-bar-plan" style="width:${((tot - paid) / tot * 100).toFixed(1)}%"></i></div>` : ''}
            </div>
            <div class="box bd-pers"><div class="mh"><h2>${ic('users')}Ausgaben je Person</h2>${mainBtn}</div>${personHtml}</div>
            <div class="box bd-cats"><h2>${ic('pie')}Nach Kategorie</h2><div class="bd-cat-list">${catHtml}</div></div>
            <div class="box bd-list">
                <div class="mh"><h2>${ic('list')}Ausgaben <span class="bd-count">${list.length}${filtered ? ` von ${rows.length}` : ''}</span></h2>
                    <button type="button" class="bd-add" data-bd="add"${canW ? '' : ' disabled'} aria-label="Ausgabe hinzufügen">${ic('plus')}<span>Ausgabe</span></button></div>
                <div class="bd-filters">
                    <div class="bd-seg">${seg}</div>
                    <select data-bd="fcat" aria-label="Kategorie filtern">${opts(filt.cat, CATS.map(([k, l]) => [k, l]), 'Alle Kategorien')}</select>
                    ${ps.length ? `<select data-bd="fperson" aria-label="Person filtern">${opts(filt.person, [...ps.filter(p => isMain(p.key)), ...ps.filter(p => !isMain(p.key))].map(p => [p.key, p.name || p.key]), 'Alle Personen')}</select>` : ''}
                    ${filtered ? `<button type="button" class="link-inline" data-bd="reset">Filter zurücksetzen</button>` : ''}
                </div>
                ${list.length ? tableHtml + cardsHtml : `<p class="note">${rows.length ? 'Keine Ausgaben für diesen Filter.' : 'Noch keine Ausgaben. Lege die erste mit „+ Ausgabe“ an oder übernimm die Preise aus Unterkünften, Transporten und Sonstigen Buchungen.'}</p>`}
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
        const sw = parts(x), pm = isNew ? 'open' : mode(x), sm = sw.some(y => y.amount != null) ? 'custom' : 'eq';
        const inSw = k => sw.some(y => y.person === k), paidOf = k => sw.some(y => y.person === k && y.paid);
        const amtOf = k => { const y = sw.find(z => z.person === k); return y && y.amount != null ? String(y.amount).replace('.', ',') : ''; };
        const curList = [...new Set([...CURS, ...rows.map(y => y.currency)])];
        const radio = (name, cur, list) => `<div class="bd-seg bd-mode">${list.map(([k, l]) => `<label><input type="radio" name="${name}" value="${k}"${cur === k ? ' checked' : ''}><span>${l}</span></label>`).join('')}</div>`;
        const payers = [['', '– unbekannt –'], ...ps.map(p => [p.key, p.name || p.key]), ...(x.paid_by && !ps.some(p => p.key === x.paid_by) ? [[x.paid_by, x.paid_by]] : [])];
        /* Beteiligte (Vorgabe: niemand) + Bezahlung: offen · eine Person hat ausgelegt · jeder zahlt seinen Anteil selbst */
        const split = ps.length ? `<div class="bd-share s-${sm} p-${pm}">
                <fieldset class="pl-who bd-split"><legend>Wer ist beteiligt?<button type="button" class="link-inline bd-all">Alle</button></legend>
                ${ps.map((p, i) => `<div class="bd-sp"><label class="pl-check"><input type="checkbox" name="sp${i}"${inSw(p.key) ? ' checked' : ''}><span><i style="background:${esc(col(p.color, 'var(--p1)'))}"></i>${esc(p.name || p.key)}</span></label>
                    <input name="amt${i}" class="bd-amt" value="${esc(amtOf(p.key))}" inputmode="decimal" placeholder="Rest" aria-label="Anteil ${esc(p.name || p.key)}">
                    <label class="bd-pd"><input type="checkbox" name="pd${i}"${paidOf(p.key) ? ' checked' : ''}><span>${ic('check')}<b class="t-each">bezahlt</b><b class="t-one">zurückgezahlt</b></span></label></div>`).join('')}
                <p class="bd-none-hint">${ic('alert')}Noch niemand ausgewählt – die Ausgabe zählt dann bei niemandem.</p>
                ${radio('smode', sm, [['eq', 'Gleich aufteilen'], ['custom', 'Individuell']])}
                <small class="bd-split-hint">Beträge in der Währung der Ausgabe; leere Felder teilen sich den Rest.</small></fieldset>
                <fieldset class="pl-who bd-pay"><legend>Bezahlung</legend>
                ${radio('pmode', pm, [['open', 'Noch offen'], ['one', 'Eine Person hat ausgelegt'], ['each', 'Jeder zahlt selbst']])}
                <div class="bd-payer">${u.field('Ausgelegt von', u.sel('paid_by', x.paid_by || '', payers))}<small>Die anderen Beteiligten schulden ihr ihren Anteil. Wer schon zurückgezahlt hat (z. B. per PayPal), oben „zurückgezahlt“ antippen.</small></div>
                <small class="bd-each-hint">Hake oben bei den Beteiligten an, wer seinen Anteil schon bezahlt hat.</small></fieldset></div>`
            : u.field('Status', u.sel('planned', x.is_planned ? '1' : '0', [['0', 'Bezahlt'], ['1', 'Geplant']]));
        PL.sheet({
            title: isNew ? 'Neue Ausgabe' : 'Ausgabe bearbeiten',
            submit: isNew ? 'Hinzufügen' : 'Speichern',
            extra: isNew ? '' : `<button type="button" class="btn-action bd-del-btn">${ic('trash')}Löschen</button>`,
            body: u.field('Titel', u.inp('title', strip(x.title), 'required maxlength="200" placeholder="z. B. Tuk-Tuk Bangkok"'))
                + `<div class="pl-row">${u.field('Kategorie', u.sel('category', x.category, CATS.map(([k, l]) => [k, l])))}${u.field('Datum', u.inp('date', x.expense_date || '', 'type="date"'))}</div>`
                + `<div class="pl-row">${u.field('Betrag', u.inp('amount', x.amount != null ? String(x.amount).replace('.', ',') : '', 'inputmode="decimal" placeholder="0,00" required'))}
                   ${u.field('Währung', `<input name="currency" value="${esc(x.currency || 'EUR')}" list="bdCurList" maxlength="3" autocapitalize="characters" class="pl-short"><datalist id="bdCurList">${curList.map(c => `<option value="${esc(c)}">`).join('')}</datalist>`)}</div>`
                + `<div class="pl-row bd-rate-row">${u.field('Kurs: 1 <span class="bd-cur">' + esc(x.currency || 'EUR') + '</span> = … EUR', u.inp('rate', String(x.exchange_rate_eur ?? 1).replace('.', ','), 'inputmode="decimal"'))}<output class="bd-conv"></output></div>`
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
                const box = f.querySelector('.bd-share');
                if (box) {
                    const sync = () => {
                        const sv = (f.querySelector('input[name=smode]:checked') || {}).value || 'eq', pv = (f.querySelector('input[name=pmode]:checked') || {}).value || 'open';
                        const on = ps.map((p, i) => f.elements['sp' + i].checked);
                        box.className = `bd-share s-${sv} p-${pv}${on.some(Boolean) ? '' : ' is-none'}`;
                        const payer = pv === 'one' ? f.elements.paid_by.value : null;
                        ps.forEach((p, i) => { f.elements['pd' + i].disabled = !on[i]; f.elements['amt' + i].disabled = !on[i]; f.elements['pd' + i].closest('.bd-pd').hidden = pv === 'one' && (!payer || payer === p.key); });
                    };
                    box.addEventListener('change', sync);
                    box.querySelector('.bd-all').onclick = () => { const all = ps.every((p, i) => f.elements['sp' + i].checked); ps.forEach((p, i) => { f.elements['sp' + i].checked = !all; }); sync(); };
                    sync();
                }
                const del = f.closest('dialog').querySelector('.bd-del-btn');
                if (del) del.onclick = () => { f.closest('dialog').close(); removeExpense(r); };
            },
            done: async f => {
                const title = u.val(f, 'title'), amount = num(u.val(f, 'amount')), currency = curCode(u.val(f, 'currency') || 'EUR');
                const rate = currency === 'EUR' ? 1 : num(u.val(f, 'rate')), date = u.val(f, 'date');
                if (!title) { alert('Bitte einen Titel eingeben.'); return false; }
                if (amount == null || !(amount >= 0)) { alert('Bitte den Betrag als Zahl eingeben.'); return false; }
                if (!(rate > 0)) { alert(`Bitte den Wechselkurs eingeben: Wie viel EUR ist 1 ${currency}?`); return false; }
                let split_with = [], is_planned = u.val(f, 'planned') === '1', paid_by = x.paid_by || null;
                if (ps.length) {
                    const sv = (f.querySelector('input[name=smode]:checked') || {}).value || 'eq', pv = (f.querySelector('input[name=pmode]:checked') || {}).value || 'open';
                    const on = ps.map((p, i) => ({ p, i })).filter(({ i }) => f.elements['sp' + i].checked);
                    split_with = on.map(({ p, i }) => ({ person: p.key, amount: sv === 'custom' ? num(f.elements['amt' + i].value) : null, ...(pv === 'each' || (pv === 'one' && u.val(f, 'paid_by') && u.val(f, 'paid_by') !== p.key) ? { paid: f.elements['pd' + i].checked } : {}) }));
                    if (split_with.some(y => Number.isNaN(y.amount) || (y.amount != null && y.amount < 0))) { alert('Bitte die Anteile als Zahlen eingeben.'); return false; }
                    const sum = split_with.reduce((n, y) => n + (y.amount || 0), 0);
                    if (sum > amount + 0.005) { alert(`Die Anteile (${money(sum, currency)}) sind größer als der Betrag (${money(amount, currency)}).`); return false; }
                    if (sv === 'custom' && split_with.length && split_with.every(y => y.amount != null) && Math.abs(sum - amount) > 0.01) { alert(`Die Anteile ergeben ${money(sum, currency)}, der Betrag ist ${money(amount, currency)}. Lass ein Feld leer, damit es den Rest übernimmt.`); return false; }
                    if (pv === 'each' && !split_with.length) { alert('„Jeder zahlt selbst“ braucht Beteiligte. Bitte oben auswählen.'); return false; }
                    paid_by = pv === 'one' ? (u.val(f, 'paid_by') || null) : null;
                    is_planned = pv === 'open' || (pv === 'each' && !split_with.every(y => y.paid));
                }
                const payload = {
                    title, category: u.val(f, 'category'), amount: r2(amount), currency, exchange_rate_eur: +rate.toFixed(6),
                    expense_date: ISO.test(date) ? date : null, is_planned, paid_by, split_with: ps.length ? split_with : (x.split_with || []), note: u.val(f, 'note') || null
                };
                if (!editable()) return false;
                return write(async () => {
                    if (isNew) rows.push(await q(TB.sb.from('travelbase_expenses').insert({ ...payload, trip_id: H.tripId }).select(FIELDS).single()));
                    else Object.assign(r, await q(TB.sb.from('travelbase_expenses').update(payload).eq('id', r.id).select(FIELDS).single()));
                });
            }
        });
    }
    /* ---------- Detailansicht einer Person (Personenkarte antippen) ----------
       nur die Ausgaben, an denen die Person beteiligt ist oder die sie ausgelegt hat, je Kategorie; Betrag = ihr Anteil;
       Status aus ihrer Sicht; Zeile antippen = Ausgabe bearbeiten */
    function personSheet(k) {
        const PL = window.TBPlanner && TBPlanner.sheet ? TBPlanner : null;
        if (!PL) { filt.person = k; render(); return; }
        const mine = rows.filter(r => r.paid_by === k || (shares(r)[k] || 0) > 0.004);
        const shareOf = r => shares(r)[k] || 0;
        const myState = r => {
            const m = mode(r), x = parts(r).find(y => y.person === k);
            if (m === 'open' || (m === 'one' && r.is_planned)) return ['plan', 'Offen'];
            if (m === 'each') return x && x.paid ? ['paid', 'Bezahlt'] : ['plan', 'Offen'];
            if (r.paid_by === k) return ['paid', x ? 'Ausgelegt' : 'Für andere ausgelegt'];
            return x && x.paid ? ['paid', 'Zurückgezahlt'] : ['owe', `Schuldet ${pName(r.paid_by)}`];
        };
        const tot = mine.reduce((n, r) => n + shareOf(r), 0);
        const done = mine.filter(r => myState(r)[0] === 'paid').reduce((n, r) => n + shareOf(r), 0);
        const st = settle(balances()).filter(x => x.from === k || x.to === k);
        const kpi = (l, v, cls = '') => `<div class="bd-kpi ${cls}"><small>${l}</small><b>${esc(money(v))}</b></div>`;
        const groups = CATS.map(([c]) => [c, mine.filter(r => (CAT[r.category] ? r.category : 'visa_other') === c)]).filter(([, l]) => l.length);
        const row = r => { const [c, l] = myState(r), sh = shareOf(r); return `<li><button type="button" class="bd-ps-row" data-id="${esc(r.id)}">
                <span class="bd-ps-txt"><b>${esc(strip(r.title))}</b><small>${esc([fmtD(r.expense_date), Math.abs(sh - eur(r)) > 0.004 ? `Anteil von ${money(eur(r))}` : ''].filter(Boolean).join(' · '))}</small></span>
                <span class="bd-ps-amt"><b>${esc(money(sh))}</b><span class="bd-st ${c}">${esc(l)}</span></span></button></li>`; };
        PL.sheet({
            title: pName(k),
            submit: 'Fertig',
            body: `<div class="bd-ps">
                <div class="bd-kpis">${kpi('Anteil gesamt', tot, 'main')}${kpi('Erledigt', done, 'ok')}${kpi('Noch offen', tot - done, 'warn')}</div>
                ${st.length ? `<div class="bd-ps-settle"><h3>Ausgleich (verrechnet)</h3>${settleList(st)}</div>` : ''}
                ${groups.length ? groups.map(([c, l]) => `<section class="bd-ps-grp"><h3>${ic(CAT[c].i)}${esc(CAT[c].l)} <small>${l.length}</small><em>${esc(money(l.reduce((n, r) => n + shareOf(r), 0)))}</em></h3>
                    <ul>${sorted(l).map(row).join('')}</ul></section>`).join('') : '<p class="note">Noch keine Ausgaben für diese Person.</p>'}
                </div>`,
            onOpen: f => {
                const c = f.querySelector('.pl-cancel'); if (c) c.hidden = true;
                f.querySelectorAll('.bd-ps-row').forEach(btn => btn.addEventListener('click', () => {
                    const r = rows.find(x => String(x.id) === btn.dataset.id);
                    f.closest('dialog').close();
                    if (r && state === 'ok') setTimeout(() => editExpense(r), 0); else editable();
                }));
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
        /* Sonstige Buchungen: Art → Budget-Kategorie */
        const OCAT = { activity: 'activities', ticket: 'activities', tour: 'activities', food: 'food', car: 'transport' };
        ((H.others && H.others()) || []).forEach(o => {
            const price = num(o && o.price); if (!o || !(price > 0)) return;
            const title = strip(o.title) || 'Buchung', d = ISO.test(o.date || '') ? o.date : '';
            out.push({ linked_ref: 'ot:' + refKey(`${title}|${d}`), title, category: OCAT[o.kind] || 'visa_other', amount: r2(price), currency: curCode(o.currency), expense_date: d || null, is_planned: o.status === 'open' });
        });
        const have = new Set(rows.map(r => r.linked_ref).filter(Boolean)), seen = new Set();
        const all = out.filter(c => !seen.has(c.linked_ref) && seen.add(c.linked_ref));
        return { fresh: all.filter(c => !have.has(c.linked_ref)), known: all.filter(c => have.has(c.linked_ref)).length };
    }
    function syncDialog() {
        const PL = window.TBPlanner && TBPlanner.sheet ? TBPlanner : null;
        if (!PL || !editable()) return;
        const { fresh, known } = candidates();
        if (!fresh.length) { alert(known ? `Alle ${known} Preise aus Unterkünften, Transporten und Sonstigen Buchungen sind schon im Budget.` : 'Bei den Unterkünften, Transporten und Sonstigen Buchungen sind noch keine Preise eingetragen (Feld „Preis“).'); return; }
        const curs = [...new Set(fresh.map(c => c.currency).filter(c => c !== 'EUR'))];
        PL.sheet({
            title: 'Kosten übernehmen', submit: `${fresh.length} übernehmen`,
            body: `<p class="note">Diese Preise stehen bei Unterkünften, Transporten und Sonstigen Buchungen und sind noch nicht im Budget${known ? ` (${known} schon übernommen)` : ''}. Danach sind noch keine Beteiligten ausgewählt; das trägst du je Ausgabe nach (orange markiert).</p>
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

    /* ---------- Hauptpersonen wählen (nur Admins, Daten budgetMain) ---------- */
    function editMain() {
        const PL = window.TBPlanner && TBPlanner.sheet ? TBPlanner : null, all = persons().filter(p => p && p.key);
        if (!PL || !H.setMain || H.role !== 'admin' || !all.length) return;
        if (!editable()) return;
        PL.sheet({
            title: 'Wer steht im Budget im Vordergrund?',
            body: `<p class="note">Die gewählten Personen bekommen eine eigene Karte mit ihren Ausgaben je Kategorie. Alle anderen stehen verkleinert unter „Weitere Personen“ – gut für Mitreisende, deren Kosten hier nicht erfasst werden. Gerechnet wird für alle gleich.</p>
                <fieldset class="pl-who">${all.map((x, i) => `<label class="pl-check"><input type="checkbox" name="bm${i}"${isMain(x.key) ? ' checked' : ''}><span>${esc(x.name || x.key)}</span></label>`).join('')}</fieldset>`,
            done: f => {
                const list = all.filter((x, i) => f.elements['bm' + i].checked).map(x => x.key);
                if (!list.length) { alert('Bitte mindestens eine Person wählen.'); return false; }
                Promise.resolve(H.setMain(list.length === all.length ? null : list)).then(() => render());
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
        else if (a === 'main') editMain();
        else if (a === 'person') personSheet(b.dataset.k);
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
        if (!el.dataset.bdBound) {
            el.dataset.bdBound = '1'; el.addEventListener('click', onClick); el.addEventListener('change', onChange);
            el.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[role=button][data-bd]')) { e.preventDefault(); onClick(e); } });
        }
        window.TBBudget.ready = true;
        render();
        load();
    }
    window.TBBudget = { init, ready: false, refresh: () => render(), reload: () => H && load(), shares, settle, balances };
})();
