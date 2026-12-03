/* TravelBase – Flug- und Transportkarten (Reiseseite)
   Ein Flug in den Reisedaten (Abschnitt "flights") kann strukturiert angelegt werden:
     {
       "label":   "Hinflug",                                         Art des Flugs
       "from":    { "code": "AAA", "city": "Abflugort", "date": "2030-01-01", "time": "15:30" },
       "to":      { "code": "BBB", "city": "Zielort",   "date": "2030-01-02", "time": "13:40" },
       "stops":   [{ "code": "CCC", "city": "Umstieg", "time": "15:45–17:15" }], Zwischenstopps (time optional)
       "dur":     "16 Std. 10 Min.",                                           Reisezeit (optional, auch "ca. 14–17 Std.")
       "airline": "Beispiel Air", "flightNos": ["XX101", "XX102"],
       "who":     ["Person A", "Person B"],
       "cost":    "300 € p.P.",
       "status":  "https://…",                                                 Link zur Flugstatus-Seite der Airline
       "planned": true,                                                        noch nicht gebucht → „Geplant“ (gelb), sonst „Gebucht“ (grün)
       "info":    true,                                                        nur zur Info (bucht jemand anderes) → „Info“ (grau)
       "note":    "Nachtflug, …"                                               freie Zusatzinfo
     }
   Live-Planung (shared/planner.js) ergänzt optional:
       "mode":    "flight" | "train" | "ferry" | "bus" | "car"                 Transportmittel (Standard: Flug)
       "booking": "ABC123",                                                    Buchungscode (mit Kopier-Knopf)
       "price_value": 89.5, "currency": "€"                                    Preis als Zahl
       "by":      "a"                                                          gebucht von (Schlüssel aus persons) → farbiger Punkt
   Fehlende Angaben werden einfach weggelassen (z. B. Uhrzeiten bei noch nicht gebuchten Flügen).
   Ältere Einträge (date/route/details/price als Text) zeigt die Seite weiter wie bisher an.
   Im JS: tbFlights.isCard(f) → strukturiert?  tbFlights.card(f) → <li>…</li> als Text */
(function () {
    'use strict';
    const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const ic = n => window.tbIcon ? tbIcon(n) : '';
    const DAYS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
    const ISO = /^\d{4}-\d{2}-\d{2}$/;
    const utc = iso => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
    const fmtDate = iso => ISO.test(iso || '') ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)} (${DAYS[new Date(utc(iso)).getUTCDay()]})` : esc(iso || '');
    const fmtShort = iso => ISO.test(iso || '') ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}. (${DAYS[new Date(utc(iso)).getUTCDay()]})` : esc(iso || '');
    const dayDiff = (a, b) => ISO.test(a || '') && ISO.test(b || '') ? Math.round((utc(b) - utc(a)) / 864e5) : 0;
    const list = v => Array.isArray(v) ? v : (v ? [v] : []);

    function end(p, side, other) {
        p = p || {};
        const code = p.code || p.city || '?';
        const long = code.length > 4;
        let when = '';
        if (p.time) {
            const plus = side === 'to' ? dayDiff(other && other.date, p.date) : 0;
            when = `<span class="flc-time">${esc(p.time)}${plus > 0 ? `<sup>+${plus}</sup>` : ''}</span>`;
        }
        const city = p.code && p.city ? `<span class="flc-city">${esc(p.city)}</span>` : '';
        /* ohne Uhrzeit (noch nicht gebucht) steht das Datum unter dem Ort, sofern es vom Abflugtag abweicht */
        const date = !p.time && side === 'to' && dayDiff(other && other.date, p.date) > 0 ? `<span class="flc-city">${fmtShort(p.date)}</span>` : '';
        return `<div class="flc-end flc-${side}">${when}<span class="flc-code${long ? ' is-long' : ''}">${esc(code)}</span>${city}${date}</div>`;
    }

    const MODE = { flight: ['Flug', 'plane'], train: ['Zug', 'train'], ferry: ['Fähre', 'ship'], bus: ['Bus', 'bus'], car: ['Mietwagen', 'car'] };
    const safeUrl = u => /^https?:\/\//i.test(String(u || '').trim()) ? String(u).trim() : '';
    const money = (v, cur) => v == null || v === '' || !isFinite(+v) ? '' : (+v).toLocaleString('de-DE', { minimumFractionDigits: +v % 1 ? 2 : 0, maximumFractionDigits: 2 }) + ' ' + (cur || '€');

    /* tail: optionale Knöpfe (Bearbeiten, Verschieben) rechts in der Fußzeile, nach dem Flugstatus;
       mark: optionaler Punkt „gebucht von“ (planner.js) vor dem Status oben rechts */
    function card(f, tail, mark) {
        const mode = MODE[f.mode] ? f.mode : 'flight', [modeLabel, modeIcon] = MODE[mode];
        const stops = list(f.stops);
        /* bei geplanten Flügen ohne bekannte Stopps nicht „Direkt“ behaupten */
        const stopText = stops.length ? `${stops.length} Stopp${stops.length > 1 ? 's' : ''} · ${stops.map(s => esc(s.code || s.city)).join(', ')}` : (f.planned || f.info ? '' : 'Direkt');
        const stopDetail = stops.filter(s => s.time).map(s => `Stopp ${esc(s.city || s.code)}: ${esc(s.time)}`).join(' · ');
        const nos = list(f.flightNos);
        const who = list(f.who);
        const head = [fmtDate(f.from && f.from.date), f.label ? esc(f.label) : ''].filter(Boolean).join(' · ');
        const st = safeUrl(f.status);
        const status = st ? `<a class="flc-status" href="${esc(st)}" target="_blank" rel="noopener">${ic('external')}${mode === 'flight' ? 'Flugstatus' : 'Ticket / Status'}</a>` : '';
        const cost = [money(f.price_value, f.currency), f.cost].filter(Boolean).map(esc).join(' · ');
        return `
            <li class="flc flc-${mode} ${f.info ? 'is-info' : f.planned ? 'is-planned' : 'is-booked'}">
                <div class="flc-head">
                    <span class="flc-day">${f.mode ? `<span class="flc-mode">${ic(modeIcon)}${modeLabel}</span>` : ic('calendar')}${head}</span>
                    ${mark || ''}${f.info ? '<span class="flc-tag mute">Info</span>' : f.planned ? '<span class="flc-tag">Geplant</span>' : '<span class="flc-tag ok">Gebucht</span>'}
                </div>
                <div class="flc-route">
                    ${end(f.from, 'from')}
                    <div class="flc-mid">
                        ${f.dur ? `<span class="flc-dur">${esc(f.dur)}</span>` : ''}
                        <span class="flc-line${stops.length ? ' has-stops' : ''}" aria-hidden="true">${stops.map(() => '<i></i>').join('')}${ic(modeIcon)}</span>
                        ${stopText ? `<span class="flc-stops${stops.length ? '' : ' is-direct'}">${stopText}</span>` : ''}
                    </div>
                    ${end(f.to, 'to', f.from)}
                </div>
                ${stopDetail ? `<div class="flc-note">${ic('clock')}${stopDetail}</div>` : ''}
                ${f.note ? `<div class="flc-note">${ic('info')}<div>${window.TB && TB.fmt ? TB.fmt(f.note) : esc(f.note)}</div></div>` : ''}
                ${f.airline || nos.length ? `<div class="flc-airline">${ic(modeIcon)}<span>${esc(f.airline || '')}</span>${nos.map(n => `<span class="flc-no">${esc(n)}</span>`).join('')}</div>` : ''}
                ${f.booking ? `<div class="flc-booking"><span>Buchung</span><code>${esc(f.booking)}</code><button type="button" class="pl-copy" data-copy="${esc(f.booking)}" aria-label="Buchungscode kopieren: ${esc(f.booking)}" title="Kopieren">${ic('copy')}</button></div>` : ''}
                ${who.length || cost || status || tail ? `<div class="flc-foot">
                    ${who.length ? `<span class="flc-who">${ic('users')}${who.map(esc).join(', ')}</span>` : ''}
                    ${cost ? `<span class="flc-cost">${cost}</span>` : ''}
                    ${status}${tail || ''}
                </div>` : ''}
            </li>`;
    }

    window.tbFlights = { isCard: f => !!(f && f.from && f.to), card };
})();
