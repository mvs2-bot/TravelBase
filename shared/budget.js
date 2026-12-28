/* TravelBase – Ausgaben & Kosten (Bereich #budget, früher „Budget & Kostensplit“)
   TBBudget.init(host) baut den Bereich in <div id="budget" class="pane"> und lädt die Ausgaben (Tabelle travelbase_expenses,
   nur admin/member – Gäste sehen den Bereich nicht, RLS sperrt sie zusätzlich).
   host = {
     tripId, slug, role, offline,
     persons()  → [{ key, name, color }]   Reisende (aus den Etappen); Schlüssel landen in paid_by / split_with
     stations() → [Unterkunft, …]          flach; genutzt: price, currency, hotel|name|title, checkin|from, status
     flights()  → [Transport, …]            genutzt: price_value, currency, label, from/to (code, city, date), mode, planned, info
     others()   → [Sonstige Buchung, …]     genutzt: price, currency, title, kind, date, status (optional)
     range() → { start, end }              Reisezeitraum (ISO) für „Tag n“, Ø pro Reisetag und die Tagesbalken
     colors() → { kategorie: '#rrggbb' } | undefined, setColors(obj|null)   eigene Kategorie-Farben (budgetColors, admin/member)
     main() → [Schlüssel] | undefined, setMain(list)   Hauptpersonen (Daten budgetMain, fehlt = alle; nur Admins ändern):
              nur sie bekommen eine große Karte mit Kategorien, alle anderen stehen eingeklappt unter „Weitere Personen“
   }
   Ausgabe: amount in currency, exchange_rate_eur = Wert von 1 Einheit in EUR (EUR = 1), is_planned (geplant/bezahlt),
   split_with = Beteiligte: [] = noch niemand ausgewählt (Vorgabe, orange markiert) | [{ person, amount: null }] (gleich) |
   [{ person, amount: 12.5 }] (individuell, leere Beträge teilen sich den Rest); optional je Eintrag paid: true/false.
   Bezahlung (mode): „offen“ (is_planned, kein paid_by) · „ausgelegt“ (paid_by = eine Person hat alles bezahlt, die anderen
   schulden ihr ihren Anteil, bis sie zurückgezahlt haben: paid: true) · „jeder selbst“ (paid-Flags je Beteiligtem, is_planned bis alle bezahlt haben, keine Schulden).
   linked_ref = "st:…" / "fl:…" / "ot:…" für übernommene Unterkünfte/Transporte/Sonstige Buchungen (je Reise eindeutig).
   Ausgleichs-Bilanz: nur ausgelegte Ausgaben mit Beteiligten; darunter Liste „Noch nicht ausgeglichen“ (nicht zurückgezahlte Anteile). TBBudget.refresh() nach Änderungen an Reisenden/Unterkünften. */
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
    /* Vorgabefarben der Kategorien (überschreibbar je Reise über budgetColors) */
    const DEF_COL = { flights: '#5856d6', accommodation: '#c2410c', transport: '#0e7490', activities: '#d97706', food: '#db2777', visa_other: '#6b7280' };
    const CURS = ['EUR', 'USD', 'THB', 'LKR', 'PEN', 'CLP', 'BOB', 'ARS', 'COP', 'MXN', 'GTQ', 'CRC', 'GBP', 'CHF', 'NOK', 'SEK', 'DKK', 'ISK', 'CZK', 'HUF', 'JPY', 'VND', 'IDR', 'AUD', 'NZD'];
    const SYM = { '€': 'EUR', 'EURO': 'EUR', '$': 'USD', 'US$': 'USD', '฿': 'THB', '£': 'GBP', 'S/': 'PEN', 'S/.': 'PEN', 'RS': 'LKR', 'LKR': 'LKR', 'FR.': 'CHF' };
    const FIELDS = 'id, title, category, amount, currency, exchange_rate_eur, paid_by, split_with, expense_date, is_planned, linked_ref, note, created_at, created_by, updated_at, updated_by';
    const q = async p => { const { data, error } = await TB.withTimeout(p, 12000); if (error) throw error; return data; };

    let H = null, rows = [], online = false, state = 'load', errMsg = '', root = null;
    const filt = { cats: [], person: '', status: '', day: '' }, sort = { k: 'date', dir: -1 };
    /* Rolle „Mitreisend“: sieht nur Ausgaben, an denen sie beteiligt ist (RLS), ändert nur selbst angelegte */
    const trav = () => !!H && H.role === 'traveler';
    /* Mitreisend: Ausgaben ändern, an denen die eigene Person beteiligt ist (bezahlt oder aufgeteilt; wie RLS travelbase_tv_expense_mine) */
    const ownRow = r => !trav() || (!!r && !!H.person && (r.paid_by === H.person || (Array.isArray(r.split_with) && r.split_with.some(x => x && x.person === H.person))));
    const onlyOwn = () => { const m = 'Du kannst nur Ausgaben ändern, an denen du beteiligt bist.'; if (TB.hint) TB.hint(m, 'lock'); else alert(m); };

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

    /* ---------- Unterwegs schnell eintragen: Landeswährung und Tageskurs ---------- */
    /* Land der heutigen Etappe (host.region(), Text wie „Thailand“) → Währung */
    const COUNTRY = { thailand: 'THB', 'sri lanka': 'LKR', peru: 'PEN', chile: 'CLP', bolivien: 'BOB', argentinien: 'ARS', kolumbien: 'COP', mexiko: 'MXN', guatemala: 'GTQ', 'costa rica': 'CRC', usa: 'USD', 'vereinigte staaten': 'USD', ecuador: 'USD', panama: 'USD',
        'vereinigtes königreich': 'GBP', england: 'GBP', schottland: 'GBP', schweiz: 'CHF', norwegen: 'NOK', schweden: 'SEK', dänemark: 'DKK', island: 'ISK', tschechien: 'CZK', ungarn: 'HUF', japan: 'JPY', vietnam: 'VND', indonesien: 'IDR', australien: 'AUD', neuseeland: 'NZD' };
    const localCur = () => { const r = String((H.region && H.region()) || '').toLowerCase(), k = Object.keys(COUNTRY).find(c => r.includes(c)); return k ? COUNTRY[k] : 'EUR'; };
    const onTrip = () => { const { start, end } = span(); return !!(H.today && start && H.today >= start && H.today <= end); };
    /* Tageskurse von open.er-api.com (kostenlos, ohne Schlüssel, täglich neu; Quellenangabe Pflicht), für offline in localStorage „tb_fx“ */
    const FXK = 'tb_fx';
    const fxGet = () => { try { const v = JSON.parse(localStorage.getItem(FXK)); return v && v.rates ? v : null; } catch (e) { return null; } };
    async function fxLoad() {
        const c = fxGet();
        if (c && Date.now() - c.got < 12 * 3600e3) return c;
        if (!navigator.onLine) return c;
        try {
            const r = await TB.withTimeout(fetch('https://open.er-api.com/v6/latest/EUR'), 8000), j = r.ok ? await r.json() : null;
            if (!j || j.result !== 'success' || !j.rates) return c;
            const v = { got: Date.now(), at: (j.time_last_update_unix || Date.now() / 1000) * 1000, rates: j.rates };
            localStorage.setItem(FXK, JSON.stringify(v));
            return v;
        } catch (e) { return c; }
    }
    /* Tageskurs (höchstens 14 Tage alt) als „1 Währung = … EUR“, auf 4 gültige Stellen */
    const fxRate = cur => { const c = fxGet(), r = c && +c.rates[cur]; return r > 0 && Date.now() - c.at < 14 * 864e5 ? { rate: +(1 / r).toPrecision(4), at: new Date(c.at) } : null; };

    /* ---------- Laden & Schreiben ---------- */
    const CK = () => `budget_${H.slug}`;
    const missingTable = e => /PGRST205|42P01|travelbase_expenses|schema cache|does not exist/i.test(String(e && (e.code || '') + ' ' + (e.message || e)));
    /* Ausgang für Einträge ohne Netz (outbox.js) */
    const OB = () => window.TBOutbox && TBOutbox.can() ? TBOutbox : null, XT = 'travelbase_expenses';
    async function load() {
        try {
            rows = await q(TB.sb.from('travelbase_expenses').select(FIELDS).eq('trip_id', H.tripId).order('expense_date', { ascending: true, nullsFirst: false }).order('created_at'));
            if (OB()) rows = OB().apply(XT, H.tripId, rows);
            TB.cacheSet(CK(), rows); online = true; state = 'ok';
        } catch (e) {
            online = false;
            const c = TB.cacheGet(CK());
            if (TB.isNetErr(e) && c) { rows = c; state = 'offline'; }
            else if (TB.isNetErr(e)) { rows = []; state = 'offline'; }
            else { rows = []; state = 'error'; errMsg = missingTable(e) ? 'Die Ausgaben-Tabelle ist in der Datenbank noch nicht eingerichtet (SQL-Update travelbase_budget in supabase-core fehlt).' : TB.errorText(e); console.error('Budget laden', e); }
            if (state === 'offline' && OB()) rows = OB().apply(XT, H.tripId, rows);
        }
        render();
    }
    function editable() {
        if ((online && navigator.onLine) || (state !== 'error' && state !== 'load' && OB())) return true;
        alert('📴 Offline – Änderungen an den Ausgaben sind gerade nicht möglich. Bitte später erneut versuchen.');
        return false;
    }
    async function write(fn) {
        try { await fn(); TB.cacheSet(CK(), rows); render(); return true; }
        catch (e) {
            alert('⚠️ Speichern fehlgeschlagen: ' + (e && e.code === '23505' ? 'Diese Kosten wurden bereits übernommen.' : TB.errorText(e)));
            await load(); return false;
        }
    }

    /* ---------- Anzeige ----------
       Kopf: Titel, Filter (aufklappbar: Person · Kategorie · Status · Tag), Reiter Überblick · Tag für Tag · Kategorien · Ausgaben · Ausgleich.
       Person gewählt = Ansicht dieser Person: Beträge sind ihr Anteil, „bezahlt“ aus ihrer Sicht (wie früher das Personen-Sheet).
       Diagramme sind SVG in echter Pixelbreite (drawCharts nach jedem render und bei Größenänderung), nie breiter als der Platz. */
    const TABS = [['over', 'Überblick', 'Überblick', 'pie'], ['days', 'Tag für Tag', 'Tage', 'calendar'], ['cats', 'Kategorien', 'Kategorien', 'tag'], ['list', 'Ausgaben', 'Ausgaben', 'list'], ['settle', 'Ausgleich', 'Ausgleich', 'scale']];
    const TAB_KEY = 'tb_budget_tab';
    let tab = (() => { try { const t = localStorage.getItem(TAB_KEY); return TABS.some(x => x[0] === t) ? t : 'over'; } catch (e) { return 'over'; } })();
    let fOpen = false, openId = null, fsKind = null, lastW = 0;
    const catOf = r => CAT[r.category] ? r.category : 'visa_other';
    const catCol = k => { const c = H && H.colors && H.colors(); return col(c && c[k], DEF_COL[k] || DEF_COL.visa_other); };
    /* Sicht einer Person auf eine Ausgabe: [Klasse, Text] */
    function pState(r, k) {
        const m = mode(r), x = parts(r).find(y => y.person === k);
        if (m === 'open' || (m === 'one' && r.is_planned)) return ['plan', 'Offen'];
        if (m === 'each') return x && x.paid ? ['paid', 'Bezahlt'] : ['plan', 'Offen'];
        if (r.paid_by === k) return ['paid', x ? 'Ausgelegt' : 'Für andere ausgelegt'];
        return x && x.paid ? ['paid', 'Zurückgezahlt'] : ['owe', `Schuldet ${pName(r.paid_by)}`];
    }
    /* Betrag und bezahlter Teil in der aktuellen Ansicht (gesamt oder Anteil der gewählten Person) */
    const val = r => filt.person ? shares(r)[filt.person] || 0 : eur(r);
    const valPaid = r => filt.person ? (pState(r, filt.person)[0] === 'paid' ? val(r) : 0) : paidEur(r);
    const stOf = r => { if (filt.person) { const s = pState(r, filt.person); return [s[0] === 'paid' ? 'paid' : s[0], s[1]]; } const p = paidEur(r), t = eur(r); return p >= t - 0.004 && mode(r) !== 'open' ? ['paid', 'Bezahlt'] : p > 0.004 ? ['part', 'Teilweise'] : ['plan', 'Geplant']; };
    function visible(skip = '') {
        const st = r => !parts(r).length ? 'none' : paidEur(r) >= eur(r) - 0.004 && mode(r) !== 'open' ? 'paid' : 'planned';
        return rows.filter(r => (skip === 'cat' || !filt.cats.length || filt.cats.includes(catOf(r)))
            && (!filt.status || (filt.status === 'none' ? !parts(r).length : st(r) === filt.status))
            && (skip === 'day' || !filt.day || (filt.day === '-' ? !r.expense_date : r.expense_date === filt.day))
            && (!filt.person || r.paid_by === filt.person || (shares(r)[filt.person] || 0) > 0.004));
    }
    function sorted(list) {
        const v = { date: r => r.expense_date || '9999', title: r => strip(r.title).toLowerCase(), cat: r => CAT[catOf(r)].l, eur: val, paid: r => pName(r.paid_by || ''), status: r => paidEur(r) / (eur(r) || 1) }[sort.k] || (r => r.expense_date || '');
        return list.slice().sort((a, b) => { const x = v(a), y = v(b); return (x < y ? -1 : x > y ? 1 : 0) * sort.dir; });
    }
    const sum = l => l.reduce((n, r) => n + val(r), 0);
    const dot = k => `<i class="bd-dot" style="background:${esc(pColor(k))}"></i>`;
    const cdot = k => `<i class="bd-dot" style="background:${esc(catCol(k))}"></i>`;
    const settleList = (list, cls = '') => list.length
        ? `<ul class="bd-settle ${cls}">${list.map(s => `<li>${dot(s.from)}<b>${esc(pName(s.from))}</b><span>schuldet</span>${dot(s.to)}<b>${esc(pName(s.to))}</b><em>${esc(money(s.amount))}</em></li>`).join('')}</ul>`
        : `<p class="note bd-even ${cls}">${ic('checkCircle')}Alles ausgeglichen.</p>`;
    const short = v => new Intl.NumberFormat('de-DE', { maximumFractionDigits: 0 }).format(v) + ' €';
    /* Reisezeitraum (host.range → { start, end }), sonst aus den Daten */
    function span() {
        const g = H && H.range ? H.range() || {} : {};
        const start = ISO.test(g.start || '') ? g.start : '', end = ISO.test(g.end || '') ? g.end : start;
        return { start, end: end && end >= start ? end : start };
    }
    const addD = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
    const nDays = (a, b) => Math.round((new Date(b + 'T12:00:00Z') - new Date(a + 'T12:00:00Z')) / 864e5) + 1;
    const dayTag = iso => { const { start, end } = span(); if (!iso) return 'ohne Datum'; if (!start) return ''; if (iso < start) return 'vor der Reise'; if (iso > end) return 'nach der Reise'; return `Tag ${nDays(start, iso)}`; };
    /* Balken des Tagesdiagramms: mit Reisezeitraum „vorher“ · jeder Reisetag · „nachher“, sonst die Tage mit Ausgaben */
    function dayBuckets(list) {
        const { start, end } = span(), dated = list.filter(r => ISO.test(r.expense_date || ''));
        const b = [];
        if (start) {
            const pre = dated.filter(r => r.expense_date < start), post = dated.filter(r => r.expense_date > end);
            if (pre.length) b.push({ key: 'pre', label: 'vorher', rows: pre });
            for (let d = start; d <= end && b.length < 400; d = addD(d, 1)) b.push({ key: d, label: `${d.slice(8, 10)}.${d.slice(5, 7)}.`, rows: dated.filter(r => r.expense_date === d) });
            if (post.length) b.push({ key: 'post', label: 'nachher', rows: post });
        } else {
            const ds = [...new Set(dated.map(r => r.expense_date))].sort();
            if (ds.length && nDays(ds[0], ds[ds.length - 1]) <= 120) for (let d = ds[0]; d <= ds[ds.length - 1]; d = addD(d, 1)) b.push({ key: d, label: `${d.slice(8, 10)}.${d.slice(5, 7)}.`, rows: dated.filter(r => r.expense_date === d) });
            else ds.forEach(d => b.push({ key: d, label: `${d.slice(8, 10)}.${d.slice(5, 7)}.`, rows: dated.filter(r => r.expense_date === d) }));
        }
        return b;
    }
    const isDayKey = k => ISO.test(k);
    /* ---------- Diagramme ---------- */
    function donutSvg(list, size) {
        const g = CATS.map(([k]) => [k, sum(list.filter(r => catOf(r) === k))]).filter(x => x[1] > 0.004).sort((a, b) => b[1] - a[1]);
        const tot = g.reduce((n, x) => n + x[1], 0), c = size / 2, R = size / 2 - 2, rr = R * .64;
        let a = -Math.PI / 2;
        const p = (r0, an) => `${(c + r0 * Math.cos(an)).toFixed(2)} ${(c + r0 * Math.sin(an)).toFixed(2)}`;
        const arcs = g.length === 1 ? `<circle cx="${c}" cy="${c}" r="${(R + rr) / 2}" fill="none" stroke="${esc(catCol(g[0][0]))}" stroke-width="${R - rr}" class="bd-hit" data-bd="cat" data-k="${g[0][0]}"/>`
            : g.map(([k, v]) => {
                const a2 = a + v / tot * Math.PI * 2, big = a2 - a > Math.PI ? 1 : 0, on = !filt.cats.length || filt.cats.includes(k);
                const d = `M${p(R, a)}A${R} ${R} 0 ${big} 1 ${p(R, a2)}L${p(rr, a2)}A${rr} ${rr} 0 ${big} 0 ${p(rr, a)}Z`; a = a2;
                return `<path d="${d}" fill="${esc(catCol(k))}" class="bd-hit${on ? '' : ' dim'}" data-bd="cat" data-k="${k}"><title>${esc(CAT[k].l)}: ${esc(money(v))}</title></path>`;
            }).join('');
        const shown = filt.cats.length ? list.filter(r => filt.cats.includes(catOf(r))) : list;
        return { g, tot, svg: `<svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img" aria-label="Anteile nach Kategorie">${arcs}
            <text x="${c}" y="${(c - size * .03).toFixed(1)}" text-anchor="middle" class="bd-ax" style="font-size:${Math.max(11, size * .05).toFixed(1)}px">${filt.cats.length ? 'Auswahl' : filt.person ? 'Anteil' : 'Gesamt'}</text>
            <text x="${c}" y="${(c + Math.max(15, size * .09)).toFixed(1)}" text-anchor="middle" class="bd-big" style="font-size:${Math.max(16, size * .1).toFixed(1)}px">${esc(short(sum(shown)))}</text></svg>` };
    }
    function drawDonut(el, big) {
        const wide = el.clientWidth >= 640, list = visible('cat');
        const { g, tot, svg } = donutSvg(list, big ? Math.round(Math.max(180, Math.min(440, wide ? el.clientWidth * .5 : el.clientWidth - 8, el.clientHeight ? el.clientHeight - (wide ? 16 : 230) : 320))) : 156);
        el.innerHTML = g.length ? `<div class="bd-donut">${svg}<ul class="bd-legend">${g.map(([k, v]) => `<li><button type="button" class="${filt.cats.includes(k) ? 'on' : ''}" data-bd="cat" data-k="${k}">${cdot(k)}<span>${esc(CAT[k].l)}</span><em>${esc(short(v))}</em><small>${Math.round(v / (tot || 1) * 100)} %</small></button></li>`).join('')}</ul></div>`
            : '<p class="note">Keine Ausgaben für diesen Filter.</p>';
    }
    function drawDays(el, big, fitH) {
        const list = visible('day'), b = dayBuckets(list);
        if (!b.length) { el.innerHTML = '<p class="note">Noch keine Ausgaben mit Datum.</p>'; return; }
        const W = Math.max(240, el.clientWidth), h = big ? (fitH || (W < 600 ? Math.max(260, Math.round(window.innerHeight * .55)) : Math.max(240, (el.clientHeight || 420) - 52))) : W < 500 ? 190 : 230;
        const vals = b.map(x => sum(x.rows)), max = Math.max(4, ...vals); /* mind. 4 €, sonst stünde an der Achse mehrfach „1 €“ */
        const nice = [1, 2, 2.5, 5, 10].map(m => m * 10 ** Math.floor(Math.log10(max / 4))).find(s => max / s <= 4.5) || max / 4;
        const top = Math.ceil(max / nice) * nice, ticks = []; for (let v = 0; v <= top + .001; v += nice) ticks.push(v);
        const P = { l: Math.max(...ticks.map(v => short(v).length)) * 6.4 + 10, r: 6, t: big ? 20 : 8, b: 22 }, iw = W - P.l - P.r, ih = h - P.t - P.b, bw = iw / b.length;
        const y = v => P.t + ih * (1 - v / top);
        const every = Math.max(1, Math.ceil(46 / bw));
        let run = 0; const cum = vals.map(v => (run += v)), yc = v => P.t + ih * (1 - v / (run || 1));
        const grid = ticks.map(v => `<line class="bd-gl" x1="${P.l}" x2="${W - P.r}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}"/><text class="bd-ax" x="${P.l - 6}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${esc(short(v))}</text>`).join('');
        const bars = b.map((x, i) => {
            const x0 = P.l + i * bw, w = Math.max(1, Math.min(bw * .7, 28)), xb = x0 + (bw - w) / 2, on = !filt.day || filt.day === x.key, click = isDayKey(x.key);
            let yy = y(0);
            const segs = CATS.map(([k]) => [k, sum(x.rows.filter(r => catOf(r) === k))]).filter(z => z[1] > 0.004).map(([k, v]) => { const hh = y(0) - y(v); yy -= hh; return `<rect x="${xb.toFixed(1)}" y="${yy.toFixed(1)}" width="${w.toFixed(1)}" height="${Math.max(0, hh - .5).toFixed(1)}" rx="1.5" fill="${esc(catCol(k))}"/>`; }).join('');
            const val0 = big && bw >= 40 && vals[i] > 0.004 ? `<text class="bd-ax bd-val" x="${(x0 + bw / 2).toFixed(1)}" y="${(y(vals[i]) - 5).toFixed(1)}" text-anchor="middle">${esc(short(vals[i]))}</text>` : '';
            const lab = i % every === 0 || !click ? `<text class="bd-ax" x="${(x0 + bw / 2).toFixed(1)}" y="${h - 6}" text-anchor="middle">${esc(x.label)}</text>` : '';
            return `<g class="${click ? 'bd-hit' : ''}${on ? '' : ' dim'}"${click ? ` data-bd="day" data-k="${x.key}"` : ''}><rect x="${x0.toFixed(1)}" y="${P.t}" width="${bw.toFixed(1)}" height="${ih}" fill="transparent"/>${segs}<title>${esc(isDayKey(x.key) ? fmtD(x.key) : x.label)}: ${esc(money(vals[i]))}</title></g>${val0}${lab}`;
        }).join('');
        const line = b.length > 1 ? `<polyline class="bd-cum" points="${cum.map((v, i) => `${(P.l + i * bw + bw / 2).toFixed(1)},${yc(v).toFixed(1)}`).join(' ')}"/>` : '';
        el.innerHTML = `<svg viewBox="0 0 ${W} ${h}" width="${W}" height="${h}" role="img" aria-label="Ausgaben je Tag">${grid}${bars}${line}</svg>
            <div class="bd-legend-row">${CATS.filter(([k]) => list.some(r => catOf(r) === k)).map(([k, l]) => `<span>${cdot(k)}${esc(l)}</span>`).join('')}${line ? `<span><i class="bd-cum-key"></i>Summe bis zum Tag · ${esc(money(run))}</span>` : ''}</div>`;
        /* Vollbild am Desktop: Höhe so anpassen, dass Diagramm + Legende genau den Platz füllen */
        if (big && !fitH && W >= 600 && el.clientHeight) { const lg = el.querySelector('.bd-legend-row'), fit = el.clientHeight - (lg ? lg.offsetHeight + 8 : 0); if (fit >= 240 && Math.abs(fit - h) > 2) drawDays(el, big, fit); }
    }
    const CHARTS = { donut: ['Nach Kategorie', drawDonut], days: ['Verlauf pro Tag', drawDays] };
    function drawCharts() {
        if (!root) return;
        root.querySelectorAll('[data-chart]').forEach(el => { const c = CHARTS[el.dataset.chart]; if (c) c[1](el, false); });
        if (fsKind) drawFull();
        lastW = root.clientWidth;
    }
    const chartBox = (kind, extra = '') => `<div class="box bd-chart-box"><div class="mh"><h2>${ic(kind === 'days' ? 'calendar' : 'pie')}${CHARTS[kind][0]}</h2>
        <button type="button" class="bd-fs-btn" data-bd="fs" data-k="${kind}" aria-label="${CHARTS[kind][0]} im Vollbild" title="Vollbild">${ic('maximize')}</button></div>
        <div class="bd-chart" data-chart="${kind}"></div>${extra}</div>`;
    /* Vollbild: eigenes <dialog> über die ganze Fläche. Kopf: Umschalter Kategorien/Verlauf + Schließen;
       Diagramm füllt den Platz (Höhe aus dem Container), daneben (Handy: darunter) die Auswahl mit Summe, Kategorien und den größten Ausgaben.
       Antippen filtert wie auf der Seite; Escape oder „Schließen“ beendet. */
    function openFull(kind) {
        let d = document.querySelector('dialog.bd-full');
        if (!d) {
            d = document.createElement('dialog'); d.className = 'bd-full';
            d.setAttribute('aria-label', 'Diagramm im Vollbild');
            const rs = () => { if (fsKind) drawFull(); };
            d.addEventListener('close', () => { fsKind = null; window.removeEventListener('resize', rs); d.remove(); });
            d.addEventListener('click', onClick);
            window.addEventListener('resize', rs);
            document.body.appendChild(d);
        }
        fsKind = kind;
        d.innerHTML = `<div class="bd-full-head">
                <div class="bd-full-seg" role="tablist" aria-label="Diagramm">${Object.entries(CHARTS).map(([k, [l]]) => `<button type="button" role="tab" aria-selected="${k === kind}" class="${k === kind ? 'on' : ''}" data-bd="fs" data-k="${k}">${ic(k === 'days' ? 'calendar' : 'pie')}<span>${l}</span></button>`).join('')}</div>
                <button type="button" class="bd-full-close" data-bd="fsclose" aria-label="Vollbild schließen">${ic('x')}<span>Schließen</span></button></div>
            <div class="bd-full-chips"></div>
            <div class="bd-full-main"><section class="bd-full-chart"><div class="bd-full-plot"></div></section><aside class="bd-full-side" aria-live="polite"></aside></div>`;
        if (!d.open) { d.showModal(); d.tabIndex = -1; d.focus(); }
        drawFull();
    }
    function drawFull() {
        const d = document.querySelector('dialog.bd-full');
        if (!d || !fsKind) return;
        const c = d.querySelector('.bd-full-chips'), nF = (filt.person ? 1 : 0) + filt.cats.length + (filt.status ? 1 : 0) + (filt.day ? 1 : 0);
        if (c) c.innerHTML = activeChips() + (nF ? `<button type="button" class="link-inline" data-bd="reset">Zurücksetzen</button>` : '');
        const plot = d.querySelector('.bd-full-plot');
        if (plot) CHARTS[fsKind][1](plot, true);
        const side = d.querySelector('.bd-full-side');
        if (side) side.innerHTML = fullSide();
    }
    /* Auswahl im Vollbild: Summe, Aufteilung nach Kategorie, größte Ausgaben */
    function fullSide() {
        const list = visible(), tot = sum(list);
        const title = filt.day ? (filt.day === '-' ? 'Ohne Datum' : `${fmtD(filt.day)}${dayTag(filt.day) ? ' · ' + dayTag(filt.day) : ''}`)
            : filt.cats.length ? filt.cats.map(k => CAT[k].l).join(', ') : 'Alle Ausgaben';
        const cats = CATS.map(([k]) => [k, sum(list.filter(r => catOf(r) === k))]).filter(x => x[1] > 0.004).sort((a, b) => b[1] - a[1]);
        const top = list.slice().sort((a, b) => val(b) - val(a)).slice(0, 8);
        return `<h3>${esc(title)}</h3>
            <p class="bd-full-sum"><b>${esc(money(tot))}</b><span>${list.length} ${list.length === 1 ? 'Ausgabe' : 'Ausgaben'}${filt.person ? ` · Anteil ${esc(pName(filt.person))}` : ''}</span></p>
            ${cats.length > 1 ? `<ul class="bd-full-cats">${cats.map(([k, v]) => `<li><span>${cdot(k)}${esc(CAT[k].l)}</span><em>${esc(money(v))}</em><span class="bd-bar"><i style="width:${(v / (tot || 1) * 100).toFixed(1)}%;background:${esc(catCol(k))}"></i></span></li>`).join('')}</ul>` : ''}
            ${top.length ? `<h4>Größte Ausgaben</h4><ul class="bd-full-top">${top.map(r => `<li><span><b>${esc(strip(r.title))}</b><small>${esc([fmtD(r.expense_date), CAT[catOf(r)].l].filter(Boolean).join(' · '))}</small></span><em>${esc(money(val(r)))}</em></li>`).join('')}</ul>
                ${list.length > top.length ? `<button type="button" class="link-inline" data-bd="fsgo">Alle ${list.length} in der Liste ansehen</button>` : ''}` : '<p class="note">Keine Ausgaben für diesen Filter.</p>'}`;
    }
    /* aktive Filter als Chips (Antippen entfernt den Filter) */
    function activeChips() {
        const a = [];
        if (filt.person) a.push(['person', '', `${dot(filt.person)}Ansicht ${esc(pName(filt.person))}`]);
        filt.cats.forEach(k => a.push(['cat', k, `${cdot(k)}${esc(CAT[k].l)}`]));
        if (filt.status) a.push(['status', '', { planned: 'Offen', paid: 'Bezahlt', none: 'Ohne Beteiligte' }[filt.status]]);
        if (filt.day) a.push(['day', filt.day, filt.day === '-' ? 'Ohne Datum' : esc(fmtD(filt.day))]);
        return a.map(([t, k, l]) => `<button type="button" class="bd-chip on" data-bd="unset" data-t="${t}" data-k="${esc(k)}" aria-label="Filter entfernen">${l}${ic('x')}</button>`).join('');
    }

    /* Neu zeichnen, ohne dass die Seite springt (TB.patch/TB.hold) */
    const put = (el, html) => { if (TB.patch) TB.patch(el, html); else el.innerHTML = html; };
    function render() { if (TB.hold) TB.hold(draw); else draw(); }
    function draw() {
        root = document.getElementById('budget');
        if (!root || !H) return;
        const canW = state === 'ok', ps = persons();
        tile(rows.reduce((n, r) => n + eur(r), 0));
        const head = `<h2>${ic('wallet')}Ausgaben &amp; Kosten</h2>`;
        if (state === 'error') { root.innerHTML = `<div class="box">${head}<p class="note">${esc(errMsg)}</p></div>`; return; }
        if (state === 'load') { root.innerHTML = `<div class="box">${head}<p class="note">Lade Ausgaben …</p></div>`; return; }
        if (filt.person && !ps.some(p => p.key === filt.person) && !rows.some(r => r.paid_by === filt.person || shares(r)[filt.person])) filt.person = '';
        const list = visible(), all = sorted(list), nobody = rows.filter(r => !parts(r).length).length;
        const tot = sum(list), paid = list.reduce((n, r) => n + valPaid(r), 0);
        /* je Person: Anteil gesamt und je Kategorie (im aktuellen Filter, ohne Personenfilter) */
        const base = filt.person ? (() => { const p = filt.person; filt.person = ''; const l = visible(); filt.person = p; return l; })() : list;
        const shareAll = {}, sharePaid = {}, shareCat = {};
        base.forEach(r => {
            const t = eur(r), f = t > 0.004 ? Math.min(1, paidEur(r) / t) : 0, c = catOf(r);
            Object.entries(shares(r)).forEach(([p, v]) => { shareAll[p] = (shareAll[p] || 0) + v; sharePaid[p] = (sharePaid[p] || 0) + v * f; (shareCat[p] = shareCat[p] || {})[c] = (shareCat[p][c] || 0) + v; });
        });
        const outlay = {};
        rows.forEach(r => { if (mode(r) === 'one' && !r.is_planned && r.paid_by) { const v = eur(r) - (shares(r)[r.paid_by] || 0); if (v > 0.004) outlay[r.paid_by] = (outlay[r.paid_by] || 0) + v; } });
        const net = balances(), st = settle(net);
        const keys = [...new Set([...ps.map(p => p.key), ...Object.keys(shareAll), ...Object.keys(outlay)])];
        const mains = keys.filter(isMain), others = keys.filter(k => !isMain(k));
        const pct = (v, m) => (m > 0 ? Math.max(0, Math.min(100, v / m * 100)) : 0).toFixed(1);
        const personCard = k => {
            const a = shareAll[k] || 0, pd = Math.min(a, sharePaid[k] || 0);
            const cats = CATS.map(([c]) => [c, (shareCat[k] || {})[c] || 0]).filter(([, v]) => v > 0.004).sort((x, y) => y[1] - x[1]);
            return `<button type="button" class="bd-person${filt.person === k ? ' on' : ''}" data-bd="person" data-k="${esc(k)}" aria-pressed="${filt.person === k}" title="Ansicht für ${esc(pName(k))}">
                <span class="bd-p-top"><span class="bd-p-name">${dot(k)}<b>${esc(pName(k))}</b></span><em>${esc(money(a))}</em></span>
                ${a > 0.004 ? `<span class="bd-stack" role="img" aria-label="Anteile nach Kategorie">${cats.map(([c, v]) => `<i style="width:${pct(v, a)}%;background:${esc(catCol(c))}" title="${esc(CAT[c].l)}: ${esc(money(v))}"></i>`).join('')}</span>
                <small class="bd-p-sub">${esc(money(pd))} bezahlt${a - pd > 0.004 ? ` · ${esc(money(a - pd))} offen` : ''}</small>` : '<small class="bd-p-sub">Noch keine Ausgaben.</small>'}</button>`;
        };
        const othersHtml = others.length ? `<details class="bd-fold bd-others"${filt.person && others.includes(filt.person) ? ' open' : ''}><summary>${ic('chevronRight')}<span>Weitere Personen <small>(${others.length})</small></span><em>${esc(money(others.reduce((n, k) => n + (shareAll[k] || 0), 0)))}</em></summary>
                <ul class="bd-mini">${others.map(k => `<li class="bd-mini-btn" role="button" tabindex="0" data-bd="person" data-k="${esc(k)}">${dot(k)}<span>${esc(pName(k))}</span><em>${esc(money(shareAll[k] || 0))}</em></li>`).join('')}</ul>
                <p class="note">Kosten dieser Personen werden hier nicht vollständig erfasst.${H.role === 'admin' && H.setMain ? ' Auswahl über das Personen-Symbol.' : ''}</p></details>` : '';
        const mainBtn = H.role === 'admin' && H.setMain && ps.length > 1 ? `<button type="button" class="ql-edit" data-bd="main" aria-label="Hauptpersonen wählen" title="Wer steht im Vordergrund?">${ic('users')}</button>` : '';
        const peopleBox = keys.length ? `<div class="box bd-pers"><div class="mh"><h2>${ic('users')}Ausgaben je Person</h2>${mainBtn}</div>
                ${mains.length ? `<div class="bd-people">${mains.map(personCard).join('')}</div>` : ''}${othersHtml}<p class="note">Person antippen = Ansicht dieser Person (ihr Anteil, ihr Status).</p></div>`
            : `<div class="box"><p class="note">Lege in den Etappen unter „Reisende“ Personen an, um Kosten aufzuteilen.</p></div>`;
        /* Liste: Tabelle (ab 768 px) / Karten (Handy); Antippen klappt die Details auf */
        const pill = r => { const [c, l] = stOf(r); return `<span class="bd-st ${c}">${esc(l)}</span>`; };
        /* short: Tabelle (schmale Spalte „Beteiligt“) zeigt nur „Fehlt“, voller Text als Tooltip */
        const dots = (r, short) => {
            const ps0 = parts(r), m = mode(r);
            if (!ps0.length) return short ? `<span class="bd-none" title="Niemand ausgewählt">${ic('alert')}Fehlt</span>` : `<span class="bd-none">${ic('alert')}Niemand ausgewählt</span>`;
            return `<span class="bd-dots">${ps0.map(x => { const done = settled(r, x), t = m === 'one' && !r.is_planned ? (x.person === r.paid_by ? ' · hat ausgelegt' : done ? ' · zurückgezahlt' : ' · schuldet noch') : done ? ' · bezahlt' : ' · offen'; return `<i class="bd-pdot${done ? '' : ' open'}" style="--c:${esc(pColor(x.person))}" title="${esc(pName(x.person) + t)}"></i>`; }).join('')}</span>`;
        };
        const payTxt = r => { const m = mode(r); return m === 'each' ? `jeder selbst · ${parts(r).filter(x => x.paid).length}/${parts(r).length}` : m === 'one' ? (r.paid_by ? pName(r.paid_by) + (parts(r).length && parts(r).every(x => settled(r, x)) ? ' · beglichen' : '') : 'wer?') : 'offen'; };
        const amt = r => `<b>${esc(money(val(r)))}</b>${filt.person && Math.abs(val(r) - eur(r)) > 0.004 ? `<small class="bd-orig">von ${esc(money(eur(r)))}</small>` : r.currency !== 'EUR' ? `<small class="bd-orig">${esc(money(r.amount, r.currency))}</small>` : ''}`;
        const catPill = r => `<span class="bd-catpill"><i class="bd-cat-sw" style="background:${esc(catCol(catOf(r)))}"></i>${ic(CAT[catOf(r)].i)}${esc(CAT[catOf(r)].l)}</span>`;
        const acts = r => `<button class="icon-act sw-edit" type="button" data-bd="edit" data-id="${esc(r.id)}" aria-label="Bearbeiten" title="Bearbeiten"${canW && ownRow(r) ? '' : ' disabled'}>${ic('pencil')}</button><button class="icon-act del sw-del" type="button" data-bd="del" data-id="${esc(r.id)}" aria-label="Löschen" title="Löschen"${canW && ownRow(r) ? '' : ' disabled'}>${ic('trash')}</button>`;
        const detail = r => {
            const sh = shares(r), src = r.linked_ref ? (r.linked_ref.startsWith('st:') ? 'Unterkünften' : r.linked_ref.startsWith('ot:') ? 'Sonstigen Buchungen' : 'Transporten') : '';
            return `<div class="bd-det">
                <dl><dt>Betrag</dt><dd><b>${esc(money(eur(r)))}</b>${r.currency !== 'EUR' ? ` · ${esc(money(r.amount, r.currency))} zu ${esc(String(+r.exchange_rate_eur || 1).replace('.', ','))}` : ''}</dd></dl>
                <dl><dt>Datum</dt><dd>${esc(fmtD(r.expense_date) || 'ohne Datum')}${r.expense_date && dayTag(r.expense_date) ? ` · ${esc(dayTag(r.expense_date))}` : ''}</dd></dl>
                <dl><dt>Bezahlung</dt><dd>${mode(r) === 'one' && r.paid_by ? dot(r.paid_by) : ''}${esc(mode(r) === 'one' && r.paid_by ? 'ausgelegt von ' + payTxt(r) : payTxt(r))}</dd></dl>
                ${parts(r).length ? `<dl class="bd-det-wide"><dt>Anteile</dt><dd class="bd-det-sh">${parts(r).map(x => `<span>${dot(x.person)}${esc(pName(x.person))} ${esc(money(sh[x.person] || 0))} <small>${esc(pState(r, x.person)[1])}</small></span>`).join('')}</dd></dl>` : ''}
                ${r.note ? `<dl class="bd-det-wide"><dt>Notiz</dt><dd class="bd-det-note">${esc(r.note)}</dd></dl>` : ''}
                ${src ? `<dl class="bd-det-wide"><dt>Herkunft</dt><dd>${ic('link')}Aus ${src} übernommen</dd></dl>` : ''}
                <div class="bd-det-acts"><button type="button" class="pl-d-editbtn" data-bd="edit" data-id="${esc(r.id)}"${canW && ownRow(r) ? '' : ' disabled'}>${ic('pencil')}Bearbeiten</button><button type="button" class="btn-action bd-del-btn" data-bd="del" data-id="${esc(r.id)}"${canW && ownRow(r) ? '' : ' disabled'}>${ic('trash')}Löschen</button></div></div>`;
        };
        const isOpen = r => String(openId) === String(r.id);
        const trow = (r, withDate) => `<tr class="bd-row is-${stOf(r)[0]}${parts(r).length ? '' : ' is-none'}${isOpen(r) ? ' sel' : ''}" data-bd="open" data-id="${esc(r.id)}" aria-expanded="${isOpen(r)}">
                ${withDate ? `<td class="bd-td-date">${esc(fmtD(r.expense_date)) || '–'}</td>` : ''}
                <td class="bd-td-title"><b>${esc(strip(r.title))}</b>${r.linked_ref ? `<span class="bd-link" title="Übernommen">${ic('link')}</span>` : ''}${r.note ? `<small class="bd-note">${esc(r.note)}</small>` : ''}</td>
                <td>${catPill(r)}</td><td class="num">${amt(r)}</td><td>${dots(r, true)}</td>
                <td>${pill(r)}<small class="bd-pay">${mode(r) === 'one' && r.paid_by ? dot(r.paid_by) : ''}${esc(payTxt(r))}</small></td><td class="bd-acts-td">${acts(r)}</td></tr>
                ${isOpen(r) ? `<tr class="bd-detrow"><td colspan="${withDate ? 7 : 6}">${detail(r)}</td></tr>` : ''}`;
        const thead = withDate => {
            const th = (k, l, cls = '') => `<th class="${cls}"><button type="button" class="bd-sort${sort.k === k ? ' on' : ''}" data-bd="sort" data-k="${k}">${esc(l)}${sort.k === k ? ic(sort.dir > 0 ? 'chevronUp' : 'chevronDown') : ''}</button></th>`;
            return `<thead><tr>${withDate ? th('date', 'Datum', 'c-date') : ''}${th('title', 'Ausgabe')}${th('cat', 'Kategorie', 'c-cat')}${th('eur', 'Betrag', 'num c-amt')}<th class="c-dots">Beteiligt</th>${th('status', 'Status · bezahlt von', 'c-st')}<th class="c-acts"></th></tr></thead>`;
        };
        const card = r => `<li data-id="${esc(r.id)}" class="bd-card sw-row is-${stOf(r)[0]}${parts(r).length ? '' : ' is-none'}${isOpen(r) ? ' sel' : ''}">
                <button type="button" class="bd-card-main" data-bd="open" data-id="${esc(r.id)}" aria-expanded="${isOpen(r)}">
                    <span class="bd-card-ic" style="--cc:${esc(catCol(catOf(r)))}">${ic(CAT[catOf(r)].i)}</span>
                    <span class="bd-card-txt"><b>${esc(strip(r.title))}</b><small>${esc([fmtD(r.expense_date), mode(r) === 'each' ? `${parts(r).filter(x => x.paid).length}/${parts(r).length} bezahlt` : mode(r) === 'one' ? 'ausgelegt: ' + payTxt(r) : ''].filter(Boolean).join(' · '))}</small>${dots(r)}</span>
                    <span class="bd-card-amt">${amt(r)}${pill(r)}</span>
                </button><div class="sw-acts">${acts(r)}</div>${isOpen(r) ? detail(r) : ''}</li>`;
        const listHtml = l => `<div class="tw bd-table"><table>${thead(true)}<tbody>${l.map(r => trow(r, true)).join('')}</tbody></table></div><ul class="bd-cards">${l.map(card).join('')}</ul>`;
        const empty = `<p class="note">${rows.length ? 'Keine Ausgaben für diesen Filter.' : 'Noch keine Ausgaben. Lege die erste mit „+ Ausgabe“ an oder übernimm die Preise aus Unterkünften, Transporten und Sonstigen Buchungen.'}</p>`;
        /* Kennzahlen */
        const { start, end } = span(), inTrip = start ? list.filter(r => r.expense_date && r.expense_date >= start && r.expense_date <= end) : [];
        const byDay = {}; list.forEach(r => { if (r.expense_date) byDay[r.expense_date] = (byDay[r.expense_date] || 0) + val(r); });
        const topDay = Object.entries(byDay).sort((a, b) => b[1] - a[1])[0];
        const kpi = (l, v, sub, cls = '') => `<div class="bd-kpi ${cls}"><small>${l}</small><b>${v}</b>${sub ? `<em>${sub}</em>` : ''}</div>`;
        const kpis = `<div class="bd-kpis">
                ${kpi(filt.person ? `Anteil ${esc(pName(filt.person))}` : 'Gesamt', esc(money(tot)), `${list.length} ${list.length === 1 ? 'Ausgabe' : 'Ausgaben'}`, 'main')}
                ${kpi(filt.person ? 'Erledigt' : 'Bezahlt', esc(money(paid)), '', 'ok')}
                ${kpi(filt.person ? 'Noch offen' : 'Geplant', esc(money(tot - paid)), '', 'warn')}
                ${start ? kpi('Ø pro Reisetag', esc(money(sum(inTrip) / nDays(start, end))), `${nDays(start, end)} ${nDays(start, end) === 1 ? 'Tag' : 'Tage'}`) : ''}
                ${topDay ? kpi('Teuerster Tag', esc(money(topDay[1])), esc(fmtD(topDay[0]))) : ''}
            </div>${tot ? `<div class="bd-bar bd-bar-lg" role="img" aria-label="${esc(`${Math.round(paid / tot * 100)} % bezahlt`)}"><i class="bd-bar-paid" style="width:${pct(paid, tot)}%"></i><i class="bd-bar-plan" style="width:${pct(tot - paid, tot)}%"></i></div>` : ''}`;
        const pSettle = filt.person ? st.filter(x => x.from === filt.person || x.to === filt.person) : [];
        /* noch nicht ausgeglichene Ausgaben: ausgelegt, mit mindestens einem Anteil, der nicht zurückgezahlt ist (bei Personenfilter: nur ihre) */
        const owed = r => { const sh = shares(r); return parts(r).filter(x => !settled(r, x)).reduce((n, x) => n + (sh[x.person] || 0), 0); };
        const unsettled = sorted(rows.filter(r => mode(r) === 'one' && !r.is_planned && r.paid_by && owed(r) > 0.004
            && (!filt.person || r.paid_by === filt.person || parts(r).some(x => x.person === filt.person && !settled(r, x)))));
        const openBox = `<div class="box bd-list bd-unsettled"><div class="mh"><h2>${ic('alert')}Noch nicht ausgeglichen <span class="bd-count">${unsettled.length}</span></h2>${unsettled.length ? `<em class="bd-owed">${esc(money(unsettled.reduce((n, r) => n + owed(r), 0)))} offen</em>` : ''}</div>
                ${unsettled.length ? `${listHtml(unsettled)}<p class="note">Ausgelegte Ausgaben, bei denen noch jemand seinen Anteil zurückzahlen muss (Punkte mit Rand = schuldet noch). Antippen → „Bearbeiten“ → Rückzahlung abhaken.</p>` : '<p class="note">Alles ausgeglichen – niemand schuldet noch etwas.</p>'}</div>`;
        /* Reiter */
        const byDate = {}; all.forEach(r => (byDate[r.expense_date || ''] = byDate[r.expense_date || ''] || []).push(r));
        const dayKeys = Object.keys(byDate).sort((a, b) => !a ? 1 : !b ? -1 : sort.k === 'date' && sort.dir > 0 ? a.localeCompare(b) : b.localeCompare(a));
        const dayStack = l => { const t = sum(l) || 1; return `<span class="bd-stack thin">${CATS.map(([k]) => [k, sum(l.filter(r => catOf(r) === k))]).filter(z => z[1] > 0.004).map(([k, v]) => `<i style="width:${pct(v, t)}%;background:${esc(catCol(k))}"></i>`).join('')}</span>`; };
        const dayHead = d => `<span class="bd-dh"><b>${esc(d ? fmtD(d) : 'Ohne Datum')}</b>${d && dayTag(d) ? `<small>${esc(dayTag(d))}</small>` : ''}<em>${esc(money(sum(byDate[d])))}</em>${dayStack(byDate[d])}</span>`;
        const byCat = CATS.map(([k]) => { const l = list.filter(r => catOf(r) === k), pd = l.reduce((n, r) => n + valPaid(r), 0); return { k, paid: pd, plan: sum(l) - pd, n: l.length }; }).filter(c => c.n);
        const maxCat = Math.max(1, ...byCat.map(c => c.paid + c.plan));
        const body = {
            over: `<div class="box bd-kpi-box">${filt.person ? `<p class="bd-pview">${dot(filt.person)}Ansicht für <b>${esc(pName(filt.person))}</b>: Beträge sind ihr Anteil, der Status zeigt ihre Sicht.</p>` : ''}${kpis}
                    ${filt.person && keys.length > 1 ? `<h3 class="bd-h3">Ausgleich</h3>${settleList(pSettle)}` : ''}</div>
                <div class="bd-grid2">${chartBox('donut')}${chartBox('days', '<p class="note">Balken antippen = nur diesen Tag zeigen.</p>')}</div>
                ${peopleBox}
                <div class="box bd-list"><div class="mh"><h2>${ic('list')}Letzte Ausgaben</h2>${list.length > 5 ? `<button type="button" class="link-inline" data-bd="tab" data-k="list">Alle ${list.length} anzeigen</button>` : ''}</div>
                    ${list.length ? listHtml(sorted(list).slice(0, 5)) : empty}</div>`,
            days: `${chartBox('days')}
                <div class="box bd-list bd-days">${dayKeys.length ? `<div class="tw bd-table"><table>${thead(false)}<tbody>${dayKeys.map(d => `<tr class="bd-dayrow"><td colspan="6">${dayHead(d)}</td></tr>${byDate[d].map(r => trow(r, false)).join('')}`).join('')}</tbody></table></div>
                    <div class="bd-cards">${dayKeys.map(d => `<div class="bd-dayc">${dayHead(d)}</div><ul class="bd-cards">${byDate[d].map(card).join('')}</ul>`).join('')}</div>` : empty}</div>`,
            cats: `<div class="bd-grid2">${chartBox('donut')}
                <div class="box bd-cats"><div class="mh"><h2>${ic('tag')}Kategorien</h2>${canW && H.setColors && !trav() ? `<button type="button" class="ql-edit" data-bd="colors" aria-label="Farben der Kategorien anpassen" title="Farben anpassen">${ic('pencil')}</button>` : ''}</div>
                <div class="bd-cat-list">${byCat.length ? byCat.map(c => `<button type="button" class="bd-cat${filt.cats.includes(c.k) ? ' on' : ''}" data-bd="cat" data-k="${c.k}">
                    <span class="bd-cat-ic" style="--cc:${esc(catCol(c.k))}">${ic(CAT[c.k].i)}</span>
                    <span class="bd-cat-main"><span class="bd-cat-top"><b>${esc(CAT[c.k].l)}</b><em>${esc(money(c.paid + c.plan))}</em></span>
                    <span class="bd-bar" role="img" aria-label="${esc(`${money(c.paid)} bezahlt, ${money(c.plan)} offen (heller Teil)`)}"><i style="width:${pct(c.paid, maxCat)}%;background:${esc(catCol(c.k))}"></i><i class="bd-bar-plan" style="width:${pct(c.plan, maxCat)}%"></i></span>
                    <small>${c.n} ${c.n === 1 ? 'Eintrag' : 'Einträge'}${c.plan > 0.004 ? ` · ${esc(money(c.plan))} offen` : ''}</small></span></button>`).join('') : '<p class="note">Keine Ausgaben für diesen Filter.</p>'}</div>
                <p class="note">Kategorie antippen = filtern (mehrere möglich).</p></div></div>`,
            list: `<div class="box bd-list"><div class="mh"><h2>${ic('list')}Ausgaben <span class="bd-count">${list.length}${list.length !== rows.length ? ` von ${rows.length}` : ''}</span></h2></div>${list.length ? listHtml(all) : empty}</div>`,
            settle: keys.length > 1 ? `<div class="box bd-settle-box"><h2>${ic('scale')}Ausgelegt &amp; Ausgleich</h2>
                <ul class="bd-mini">${keys.map(k => { const b = r2(net[k] || 0); return `<li>${dot(k)}<span>${esc(pName(k))}</span><small>für andere ausgelegt ${esc(money(outlay[k] || 0))}</small><em class="${b > 0.004 ? 'pos' : b < -0.004 ? 'neg' : ''}">${b > 0.004 ? '+' : ''}${esc(money(b))}</em></li>`; }).join('')}</ul>
                <h3 class="bd-h3">Wer schuldet wem?</h3>${settleList(st)}<p class="note">„Ausgelegt“ = was jemand für andere vorgestreckt hat (ohne den eigenen Anteil). Offene Ausgaben und „jeder selbst“ zählen nicht. Saldo: + bekommt Geld, − schuldet. Gilt immer für die ganze Reise, unabhängig vom Filter.</p></div>${openBox}`
                : `<div class="box"><h2>${ic('scale')}Ausgelegt &amp; Ausgleich</h2><p class="note">Der Ausgleich braucht mindestens zwei Reisende (Etappen → „Reisende“).</p></div>`
        }[tab];
        /* Filter (aufklappbar) */
        const nF = (filt.person ? 1 : 0) + filt.cats.length + (filt.status ? 1 : 0) + (filt.day ? 1 : 0);
        const gCat = {}; visible('cat').forEach(r => { gCat[catOf(r)] = (gCat[catOf(r)] || 0) + val(r); });
        const chip = (a, k, on, l, extra = '') => `<button type="button" class="bd-chip${on ? ' on' : ''}" data-bd="${a}" data-k="${esc(k)}" aria-pressed="${on}"${extra}>${l}</button>`;
        const days0 = [...new Set(rows.map(r => r.expense_date || '-'))].sort((a, b) => a === '-' ? 1 : b === '-' ? -1 : a.localeCompare(b));
        const panel = `<div class="bd-fpanel" id="bdFilter"${fOpen ? '' : ' hidden'}>
                ${ps.length ? `<div class="bd-fg"><span class="bd-fl">Person</span><div class="bd-chips">${chip('person', '', !filt.person, 'Alle')}${[...ps.filter(p => isMain(p.key)), ...ps.filter(p => !isMain(p.key))].map(p => chip('person', p.key, filt.person === p.key, `${dot(p.key)}${esc(p.name || p.key)}`)).join('')}</div></div>` : ''}
                <div class="bd-fg"><span class="bd-fl">Kategorie</span><div class="bd-chips">${chip('catall', '', !filt.cats.length, 'Alle')}${CATS.map(([k, l]) => chip('cat', k, filt.cats.includes(k), `${cdot(k)}${esc(l)}${gCat[k] ? ` <small>${esc(short(gCat[k]))}</small>` : ''}`)).join('')}</div></div>
                <div class="bd-fg"><span class="bd-fl">Status</span><div class="bd-chips">${[['', 'Alle'], ['planned', 'Offen'], ['paid', 'Bezahlt'], ...(nobody ? [['none', `Ohne Beteiligte (${nobody})`]] : [])].map(([k, l]) => chip('status', k, filt.status === k, esc(l))).join('')}</div></div>
                <div class="bd-fg"><span class="bd-fl">Tag</span><select data-bd="fday" aria-label="Tag filtern"><option value="">Alle Tage</option>${days0.map(d => `<option value="${esc(d)}"${filt.day === d ? ' selected' : ''}>${esc(d === '-' ? 'Ohne Datum' : `${fmtD(d)}${dayTag(d) ? ' · ' + dayTag(d) : ''}`)}</option>`).join('')}</select></div>
            </div>`;
        put(root, `
            <div class="box bd-head">
                <div class="mh">${head}
                    <div class="bd-head-acts"><button type="button" data-bd="sync"${canW && !trav() ? '' : ' disabled'}${trav() ? ' hidden' : ''} title="Kosten aus Buchungen übernehmen" aria-label="Kosten aus Buchungen übernehmen">${ic('download')}<span>Aus Buchungen übernehmen</span></button>
                    <button type="button" class="bd-add" data-bd="add"${canW ? '' : ' disabled'}>${ic('plus')}<span>Ausgabe</span></button></div></div>
                ${state === 'offline' ? `<div class="tb-banner">${ic('wifiOff')}<span>Offline – du siehst den letzten Stand.${OB() ? ' Änderungen werden gemerkt und mit Internet übertragen.' : ' Bearbeiten ist erst wieder mit Internet möglich.'}</span></div>` : ''}
                <div class="bd-fbar"><button type="button" class="bd-fbtn${fOpen ? ' on' : ''}" data-bd="ftoggle" aria-expanded="${fOpen}" aria-controls="bdFilter">${ic('filter')}<span>Filter</span>${nF ? `<b>${nF}</b>` : ''}${ic(fOpen ? 'chevronUp' : 'chevronDown')}</button>
                    ${activeChips()}${nF ? `<button type="button" class="link-inline" data-bd="reset">Zurücksetzen</button>` : ''}</div>
                ${panel}
                ${nobody && filt.status !== 'none' ? `<button type="button" class="tb-banner bd-nobody" data-bd="status" data-k="none">${ic('alert')}<span><b>${nobody} ${nobody === 1 ? 'Ausgabe' : 'Ausgaben'} ohne Beteiligte</b> – zählen noch bei niemandem. Antippen zum Anzeigen.</span></button>` : ''}
                <div class="bd-tabs" role="tablist">${TABS.map(([k, l, s, i]) => `<button type="button" role="tab" class="${tab === k ? 'on' : ''}" aria-selected="${tab === k}" data-bd="tab" data-k="${k}">${ic(i)}<span class="bd-l-long">${l}</span><span class="bd-l-short">${s}</span>${k === 'list' ? `<small>${list.length}</small>` : ''}</button>`).join('')}</div>
            </div>${body}`);
        drawCharts();
    }
    function tile(tot) {
        if (window.TBTripMobile && TBTripMobile.setTile) TBTripMobile.setTile('budget', { text: rows.length ? money(tot).replace(/,\d\d(?=\s?€)/, '') : 'Noch leer' });
    }

    /* ---------- Farben der Kategorien (admin/member, Daten budgetColors { kategorie: '#rrggbb' }, fehlt = Vorgabe) ---------- */
    function editColors() {
        const PL = window.TBPlanner && TBPlanner.sheet ? TBPlanner : null;
        if (!PL || !H.setColors || !editable()) return;
        const hex = c => /^#[0-9a-f]{6}$/i.test(c) ? c : DEF_COL.visa_other;
        PL.sheet({
            title: 'Farben der Kategorien',
            body: `<p class="note">Gilt für alle Mitreisenden dieser Reise: Diagramme, Personenkarten, Liste.</p>
                <div class="bd-colors">${CATS.map(([k, l, i]) => `<label class="bd-color-row"><span class="bd-cat-ic" style="--cc:${esc(catCol(k))}">${ic(i)}</span><span>${esc(l)}</span>
                    <input type="color" name="c_${k}" value="${esc(hex(catCol(k)))}" aria-label="Farbe ${esc(l)}"></label>`).join('')}</div>
                <button type="button" class="link-inline bd-col-reset">Standardfarben</button>`,
            onOpen: f => {
                f.querySelector('.bd-col-reset').onclick = () => CATS.forEach(([k]) => { f.elements['c_' + k].value = DEF_COL[k]; f.elements['c_' + k].dispatchEvent(new Event('input')); });
                f.addEventListener('input', e => { const m = e.target.name && e.target.name.match(/^c_(\w+)$/); if (m) e.target.closest('.bd-color-row').querySelector('.bd-cat-ic').style.setProperty('--cc', e.target.value); });
            },
            done: f => {
                const out = {};
                CATS.forEach(([k]) => { const v = String(f.elements['c_' + k].value || '').toLowerCase(); if (/^#[0-9a-f]{6}$/.test(v) && v !== DEF_COL[k]) out[k] = v; });
                Promise.resolve(H.setColors(Object.keys(out).length ? out : null)).then(() => render());
            }
        });
    }

    /* ---------- Ausgabe bearbeiten ---------- */
    function editExpense(r) {
        const PL = window.TBPlanner && TBPlanner.sheet ? TBPlanner : null;
        if (!PL || !editable()) { if (!PL) alert('Der Editor konnte nicht geladen werden. Bitte die Seite neu laden.'); return; }
        const isNew = !r, u = PL.ui, ps = persons(), trip = isNew && onTrip(), cur0 = trip ? localCur() : 'EUR',
            x = r || { category: 'visa_other', currency: cur0, exchange_rate_eur: cur0 === 'EUR' ? 1 : (fxRate(cur0) || {}).rate || lastRate(cur0) || '', is_planned: false, split_with: trav() && ps.some(p => p.key === H.person) ? [{ person: H.person, amount: null }] : [], expense_date: trip ? H.today : '' };
        /* „Wie zuletzt“: Beteiligte und Bezahlung der letzten eigenen Eingabe mit Beteiligten */
        const prev = isNew ? rows.filter(y => !y.linked_ref && parts(y).length && parts(y).every(z => z.amount == null && ps.some(p => p.key === z.person))).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0] : null;
        const sw = parts(x), pm = isNew ? 'open' : mode(x), sm = sw.some(y => y.amount != null) ? 'custom' : 'eq';
        const inSw = k => sw.some(y => y.person === k), paidOf = k => sw.some(y => y.person === k && y.paid);
        const amtOf = k => { const y = sw.find(z => z.person === k); return y && y.amount != null ? String(y.amount).replace('.', ',') : ''; };
        const curList = [...new Set([...CURS, ...rows.map(y => y.currency)])];
        const radio = (name, cur, list) => `<div class="bd-seg bd-mode">${list.map(([k, l]) => `<label><input type="radio" name="${name}" value="${k}"${cur === k ? ' checked' : ''}><span>${l}</span></label>`).join('')}</div>`;
        const payers = [['', '– unbekannt –'], ...ps.map(p => [p.key, p.name || p.key]), ...(x.paid_by && !ps.some(p => p.key === x.paid_by) ? [[x.paid_by, x.paid_by]] : [])];
        /* Beteiligte (Vorgabe: niemand, Mitreisend: sie selbst – andere Ausgaben darf sie nicht speichern) + Bezahlung: offen · eine Person hat ausgelegt · jeder zahlt seinen Anteil selbst */
        const split = ps.length ? `<div class="bd-share s-${sm} p-${pm}">
                <fieldset class="pl-who bd-split"><legend>Wer ist beteiligt?<button type="button" class="link-inline bd-all">Alle</button></legend>
                ${prev ? `<button type="button" class="bd-again">${ic('refresh')}<span>Wie zuletzt: ${esc(parts(prev).map(z => pName(z.person)).join(', '))}${prev.paid_by ? ` · ${esc(pName(prev.paid_by))} hat ausgelegt` : mode(prev) === 'each' ? ' · jeder selbst' : ' · noch offen'}</span></button>` : ''}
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
                + `<div class="pl-row bd-rate-row">${u.field('Kurs: 1 <span class="bd-cur">' + esc(x.currency || 'EUR') + '</span> = … EUR', u.inp('rate', String(x.exchange_rate_eur ?? 1).replace('.', ','), 'inputmode="decimal"'))}<output class="bd-conv"></output><small class="bd-fx"></small></div>`
                + split
                + u.field('Notiz', u.area('note', x.note || '', 'maxlength="2000"')) + (isNew || !TB.bylineFull ? '' : TB.bylineFull(r)),
            onOpen: f => {
                const conv = () => {
                    const cur = curCode(f.elements.currency.value || 'EUR'), a = num(f.elements.amount.value), rate = num(f.elements.rate.value);
                    f.querySelector('.bd-cur').textContent = cur;
                    f.querySelector('.bd-rate-row').hidden = cur === 'EUR';
                    f.querySelector('.bd-conv').textContent = cur !== 'EUR' && a > 0 && rate > 0 ? '= ' + money(a * rate) : '';
                };
                /* Kurs vorbelegen: Tageskurs, sonst der zuletzt benutzte; ein selbst eingetragener Kurs bleibt */
                const de = v => String(v).replace('.', ',');
                let own = !isNew;
                const fxInfo = () => {
                    const cur = curCode(f.elements.currency.value || 'EUR'), fx = cur === 'EUR' ? null : fxRate(cur), lr = cur === 'EUR' ? null : lastRate(cur), v = num(f.elements.rate.value);
                    const alt = [fx && v !== fx.rate ? ['Tageskurs', fx.rate] : null, lr && v !== lr && !(fx && fx.rate === lr) ? ['zuletzt benutzt', lr] : null].filter(Boolean);
                    f.querySelector('.bd-fx').innerHTML = [fx && v === fx.rate ? `Tageskurs vom ${fmtD(fx.at.toISOString().slice(0, 10))}` : '', ...alt.map(([l, r]) => `<button type="button" class="link-inline" data-rate="${r}">${l}: ${de(r)}</button>`),
                        fx ? '<a href="https://www.exchangerate-api.com" target="_blank" rel="noopener">Rates By Exchange Rate API</a>' : ''].filter(Boolean).join(' · ');
                };
                const setRate = () => {
                    const cur = curCode(f.elements.currency.value || 'EUR');
                    if (cur === 'EUR') f.elements.rate.value = '1';
                    else if (!own) { const v = (fxRate(cur) || {}).rate || lastRate(cur); f.elements.rate.value = v ? de(v) : ''; }
                    conv(); fxInfo();
                };
                f.elements.currency.addEventListener('change', () => { f.elements.currency.value = curCode(f.elements.currency.value); own = false; setRate(); fxLoad().then(() => { if (f.isConnected) setRate(); }); });
                f.elements.rate.addEventListener('input', () => { own = true; fxInfo(); });
                f.querySelector('.bd-fx').addEventListener('click', e => { const b = e.target.closest('[data-rate]'); if (!b) return; f.elements.rate.value = de(b.dataset.rate); own = true; conv(); fxInfo(); });
                fxInfo();
                if (x.currency !== 'EUR') fxLoad().then(() => { if (f.isConnected) { if (own) fxInfo(); else setRate(); } });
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
                    const ag = box.querySelector('.bd-again');
                    if (ag) ag.onclick = () => {
                        ps.forEach((p, i) => { f.elements['sp' + i].checked = parts(prev).some(z => z.person === p.key); f.elements['pd' + i].checked = false; });
                        const m = f.querySelector(`input[name=pmode][value="${mode(prev) === 'one' && !prev.paid_by ? 'open' : mode(prev)}"]`); if (m) m.checked = true;
                        if (prev.paid_by) f.elements.paid_by.value = prev.paid_by;
                        ag.classList.add('on'); sync();
                    };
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
                    if (trav() && paid_by !== H.person && !split_with.some(y => y.person === H.person)) { alert('Du kannst nur Ausgaben eintragen, an denen du beteiligt bist. Bitte hake dich oben mit an.'); return false; }
                    is_planned = pv === 'open' || (pv === 'each' && !split_with.every(y => y.paid));
                }
                const payload = {
                    title, category: u.val(f, 'category'), amount: r2(amount), currency, exchange_rate_eur: +rate.toFixed(6),
                    expense_date: ISO.test(date) ? date : null, is_planned, paid_by, split_with: ps.length ? split_with : (x.split_with || []), note: u.val(f, 'note') || null
                };
                if (!editable()) return false;
                return write(async () => {
                    if (isNew) rows.push(...(OB() ? await OB().insert(XT, [{ ...payload, trip_id: H.tripId }], FIELDS) : await q(TB.sb.from(XT).insert({ ...payload, trip_id: H.tripId }).select(FIELDS))));
                    else if (OB()) { await OB().update(XT, r.id, payload); Object.assign(r, payload); if (TB.touched) TB.touched(r); }
                    else Object.assign(r, await q(TB.sb.from(XT).update(payload).eq('id', r.id).select(FIELDS).single()));
                });
            }
        });
    }
    function removeExpense(r) {
        if (!r || !editable() || !confirm(`„${strip(r.title)}“ löschen?`)) return;
        write(async () => { await (OB() ? OB().remove(XT, r.id) : q(TB.sb.from(XT).delete().eq('id', r.id))); rows = rows.filter(x => x !== r); });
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
        if (!fresh.length) { alert(known ? `Alle ${known} Preise aus Unterkünften, Transporten und Sonstigen Buchungen sind schon bei den Ausgaben.` : 'Bei den Unterkünften, Transporten und Sonstigen Buchungen sind noch keine Preise eingetragen (Feld „Preis“).'); return; }
        const curs = [...new Set(fresh.map(c => c.currency).filter(c => c !== 'EUR'))];
        PL.sheet({
            title: 'Kosten übernehmen', submit: `${fresh.length} übernehmen`,
            body: `<p class="note">Diese Preise stehen bei Unterkünften, Transporten und Sonstigen Buchungen und sind noch nicht bei den Ausgaben${known ? ` (${known} schon übernommen)` : ''}. Danach sind noch keine Beteiligten ausgewählt; das trägst du je Ausgabe nach (orange markiert).</p>
                <fieldset class="pl-who bd-sync"><legend>Übernehmen</legend>${fresh.map((c, i) => `<label class="pl-check bd-sync-row"><input type="checkbox" name="c${i}" checked><span>${ic(CAT[c.category].i)}<b>${esc(c.title)}</b><small>${esc([fmtD(c.expense_date), c.is_planned ? 'geplant' : 'bezahlt'].filter(Boolean).join(' · '))}</small><em>${esc(money(c.amount, c.currency))}</em></span></label>`).join('')}</fieldset>
                ${curs.map(c => `<div class="bd-sync-rate" data-cur="${esc(c)}">${PL.ui.field(`Kurs: 1 ${esc(c)} = … EUR`, PL.ui.inp('rate_' + c, lastRate(c) ? String(lastRate(c)).replace('.', ',') : '', 'inputmode="decimal"'))}</div>`).join('')}`,
            /* Zähler im Knopf und Kurs-Felder folgen der Auswahl: Kurs nur für Währungen, die angehakt sind */
            onOpen: f => {
                const upd = () => {
                    const sel = fresh.filter((c, i) => f.elements['c' + i].checked), used = new Set(sel.map(c => c.currency));
                    f.querySelectorAll('.bd-sync-rate').forEach(d => { d.hidden = !used.has(d.dataset.cur); });
                    const b = f.querySelector('.pl-save'); if (b) { b.innerHTML = ic('check') + esc(`${sel.length} übernehmen`); b.disabled = !sel.length; }
                };
                f.querySelector('.bd-sync').addEventListener('change', upd); upd();
            },
            done: async f => {
                const sel = fresh.filter((c, i) => f.elements['c' + i].checked);
                if (!sel.length) return true;
                const rates = { EUR: 1 };
                for (const c of curs) {
                    if (!sel.some(x => x.currency === c)) continue;
                    const v = num(f.elements['rate_' + c].value); if (!(v > 0)) { alert(`Bitte den Wechselkurs für ${c} eingeben.`); return false; } rates[c] = v;
                }
                const pick = sel.map(c => ({ ...c, trip_id: H.tripId, exchange_rate_eur: rates[c.currency], split_with: [] }));
                if (!editable()) return false;
                return write(async () => { rows.push(...(OB() ? await OB().insert(XT, pick, FIELDS) : await q(TB.sb.from(XT).insert(pick).select(FIELDS)))); });
            }
        });
    }

    /* ---------- Hauptpersonen wählen (nur Admins, Daten budgetMain) ---------- */
    function editMain() {
        const PL = window.TBPlanner && TBPlanner.sheet ? TBPlanner : null, all = persons().filter(p => p && p.key);
        if (!PL || !H.setMain || H.role !== 'admin' || !all.length) return;
        if (!editable()) return;
        PL.sheet({
            title: 'Wer steht bei den Ausgaben im Vordergrund?',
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
        if (!b || b.tagName === 'SELECT' || !(root && root.contains(b)) && !b.closest('.bd-full')) return;
        const a = b.dataset.bd, k = b.dataset.k || '', byId = () => rows.find(r => String(r.id) === b.dataset.id);
        const refilter = () => { openId = null; render(); };
        if ((a === 'edit' || a === 'del') && !ownRow(byId())) { e.stopPropagation(); return onlyOwn(); }
        if (trav() && (a === 'sync' || a === 'colors' || a === 'main')) return;
        if (a === 'edit') { e.stopPropagation(); if (editable()) editExpense(byId()); }
        else if (a === 'del') { e.stopPropagation(); removeExpense(byId()); }
        else if (a === 'open') { if (e.target.closest('.sw-acts, .bd-acts-td')) return; openId = String(openId) === b.dataset.id ? null : b.dataset.id; render(); }
        else if (a === 'add') editExpense(null);
        else if (a === 'sync') syncDialog();
        else if (a === 'main') editMain();
        else if (a === 'colors') editColors();
        else if (a === 'tab') { tab = k; openId = null; try { localStorage.setItem(TAB_KEY, k); } catch (x) {} render(); }
        else if (a === 'ftoggle') { fOpen = !fOpen; render(); }
        else if (a === 'person') { filt.person = filt.person === k ? '' : k; refilter(); }
        else if (a === 'cat') { filt.cats = filt.cats.includes(k) ? filt.cats.filter(x => x !== k) : [...filt.cats, k]; refilter(); }
        else if (a === 'catall') { filt.cats = []; refilter(); }
        else if (a === 'status') { filt.status = filt.status === k && k ? '' : k; refilter(); }
        else if (a === 'day') { filt.day = filt.day === k ? '' : k; refilter(); }
        else if (a === 'unset') { const t = b.dataset.t; if (t === 'cat') filt.cats = filt.cats.filter(x => x !== k); else filt[t] = ''; refilter(); }
        else if (a === 'reset') { filt.cats = []; filt.person = filt.status = filt.day = ''; refilter(); }
        else if (a === 'fs') openFull(k);
        else if (a === 'fsclose') { const d = b.closest('dialog'); if (d) d.close(); }
        else if (a === 'fsgo') { const d = b.closest('dialog'); if (d) d.close(); tab = 'list'; try { localStorage.setItem(TAB_KEY, tab); } catch (x) {} render(); root.scrollIntoView({ block: 'start' }); }
        else if (a === 'sort') { if (sort.k === k) sort.dir *= -1; else { sort.k = k; sort.dir = k === 'eur' || k === 'date' ? -1 : 1; } render(); }
    }
    function onChange(e) {
        const s = e.target.closest('select[data-bd]');
        if (!s) return;
        if (s.dataset.bd === 'fday') { filt.day = s.value; openId = null; }
        render();
    }

    function init(host) {
        if (!host || !window.TB || !TB.sb || !host.tripId) return;
        if (host.role !== 'admin' && host.role !== 'member' && host.role !== 'traveler') return;   /* Gäste: kein Budget */
        H = host;
        if (trav() && H.person && !filt.person) filt.person = H.person;   /* Mitreisend: Ansicht aus ihrer Sicht */
        let el = document.getElementById('budget');
        if (!el) return;
        if (!el.dataset.bdBound) {
            el.dataset.bdBound = '1';
            /* ab 14 Tagen vor der Reise den Tageskurs holen, damit er unterwegs auch ohne Netz da ist */
            { const { start, end } = span(); if (H.today && start && addD(H.today, 14) >= start && H.today <= end) fxLoad(); }
            if (window.TBOutbox) TBOutbox.onSent(load); el.addEventListener('click', onClick); el.addEventListener('change', onChange);
            el.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[role=button][data-bd], tr[data-bd]')) { e.preventDefault(); onClick(e); } });
            /* Diagramme neu zeichnen, wenn sich die Breite ändert (Drehen, Seitenleiste, Bereich wird sichtbar) */
            if (window.ResizeObserver) new ResizeObserver(() => { if (root && root.clientWidth && Math.abs(root.clientWidth - lastW) > 4) drawCharts(); }).observe(el);
        }
        window.TBBudget.ready = true;
        render();
        load();
    }
    window.TBBudget = { init, ready: false, refresh: () => render(), reload: () => H && load(), shares, settle, balances,
        /* für „Heute“ und die Suche: neue Ausgabe, Liste, Eintrag zeigen */
        add: () => editExpense(null),
        list: () => rows.map(r => ({ id: r.id, title: r.title, note: r.note, sub: [money(+r.amount, r.currency), CAT[catOf(r)].l, fmtD(r.expense_date)].filter(Boolean).join(' · ') })),
        show: id => { filt.cats = []; filt.person = trav() ? filt.person : ''; filt.status = filt.day = ''; tab = 'list'; openId = id; render(); const el = root && [...root.querySelectorAll('[data-id]')].find(x => x.dataset.id === String(id) && x.offsetParent); if (el) el.scrollIntoView({ block: 'center' }); } };
})();
