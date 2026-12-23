/* TravelBase – Ausgang für Einträge ohne Netz (window.TBOutbox)
   To-Dos, Ausgaben, Packliste und Ideen lassen sich auch offline ändern: Mit Netz geht jede Änderung sofort an den Server,
   ohne Netz (oder wenn die Anfrage hängen bleibt) wartet sie hier und wird übertragen, sobald wieder Internet da ist.
   - Speicher: localStorage „tb_outbox_v1_<Benutzer-ID>“, getrennt je Konto, übersteht Neuladen, Abmelden und clearCache()
   - Neue Zeilen bekommen ihre ID schon hier; kommt eine Einfügung doppelt an, meldet die Datenbank „23505 … _pkey“ = erledigt
   - Etappen, Buchungen und Ablauf (Abschnitte mit Konfliktschutz) laufen NICHT hierüber, die gehen nur online
   - Lehnt der Server etwas ab, bleibt der Eintrag mit Grund stehen (Hinweis oben: „Erneut versuchen“ / „Verwerfen“), nichts verschwindet still
   Verwendung: TBOutbox.insert(tabelle, zeilen, felder) → gespeicherte Zeilen · update(tabelle, ids, änderung) · remove(tabelle, ids)
               TBOutbox.apply(tabelle, reiseId, zeilen) → geladene Zeilen + wartende Änderungen · can() → Schreiben ohne Netz möglich
   onSent(fn): etwas wurde übertragen → Module laden ihre Liste neu (Ereignis „tb:outbox“, detail.sent). */
(function () {
    'use strict';
    const PRE = 'tb_outbox_v1_', TIMEOUT = 12000;
    const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const ic = n => window.tbIcon ? tbIcon(n) : '';
    const TABLES = { travelbase_todos: 'To-Do', travelbase_expenses: 'Ausgabe', travelbase_packlist_items: 'Packliste', travelbase_ideas: 'Idee' };
    let uid = null, busy = null, shown = false, timer = 0, wait = 0;

    const key = () => PRE + uid;
    function read() { try { const v = JSON.parse(localStorage.getItem(key()) || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; } }
    function save(q) { try { if (q.length) localStorage.setItem(key(), JSON.stringify(q)); else localStorage.removeItem(key()); return true; } catch (e) { return false; } }
    const newId = () => crypto.randomUUID ? crypto.randomUUID() : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, c => (+c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> +c / 4).toString(16));
    const can = () => !!uid && (() => { try { localStorage.setItem(PRE + 't', '1'); localStorage.removeItem(PRE + 't'); return true; } catch (e) { return false; } })();
    const waiting = () => uid ? read().filter(o => !o.err).length : 0;
    const emit = detail => document.dispatchEvent(new CustomEvent('tb:outbox', { detail: detail || {} }));

    /* eine Änderung an den Server schicken; Netzfehler und Ablehnungen werfen */
    async function send(o, fields) {
        const T = TB.sb.from(o.t);
        const p = o.op === 'insert' ? (fields ? T.insert(o.rows).select(fields) : T.insert(o.rows))
            : o.op === 'update' ? T.update(o.patch).in('id', o.ids).select('id') : T.delete().in('id', o.ids);
        const { data, error } = await TB.withTimeout(p, TIMEOUT);
        if (error) {
            /* schon angekommen (Antwort ging unterwegs verloren) */
            if (o.op === 'insert' && error.code === '23505' && /_pkey/.test(error.message || '')) return null;
            throw error;
        }
        if (o.op === 'update' && Array.isArray(data) && !data.length) { const e = new Error('Der Eintrag wurde inzwischen gelöscht oder ist für dich gesperrt.'); e.gone = true; throw e; }
        return data;
    }
    function put(o) {
        const q = read(), last = q[q.length - 1];
        /* mehrere Änderungen an demselben wartenden Eintrag zusammenfassen (nur, solange noch nichts davon unterwegs war) */
        if (o.op === 'update' && o.ids.length === 1) {
            const ins = q.find(x => x.op === 'insert' && !x.tried && !x.err && x.t === o.t && x.rows.some(r => r.id === o.ids[0]));
            if (ins) { Object.assign(ins.rows.find(r => r.id === o.ids[0]), o.patch); return finish(q); }
            if (last && last.op === 'update' && !last.tried && !last.err && last.t === o.t && last.ids.length === 1 && last.ids[0] === o.ids[0]) { Object.assign(last.patch, o.patch); return finish(q); }
        }
        if (o.op === 'delete') {
            q.forEach(x => {
                if (x.t !== o.t || x.tried) return;
                if (x.op === 'insert') { const n = x.rows.filter(r => o.ids.includes(r.id)).map(r => r.id); x.rows = x.rows.filter(r => !n.includes(r.id)); o.ids = o.ids.filter(i => !n.includes(i)); }
                else if (x.op === 'update') x.ids = x.ids.filter(i => !o.ids.includes(i));
            });
            const left = q.filter(x => x.op === 'insert' ? x.rows.length : x.ids.length);
            if (o.ids.length) left.push(o);
            return finish(left);
        }
        q.push(o);
        return finish(q);
        function finish(list) {
            if (!save(list)) throw new Error('Der Speicher dieses Geräts ist voll. Die Änderung konnte nicht gemerkt werden.');
            paint(); emit(); return true;
        }
    }
    /* sofort senden, sonst vormerken; liefert die Zeilen vom Server oder null (vorgemerkt) */
    async function run(o, fields) {
        Object.assign(o, { id: newId(), at: new Date().toISOString() });
        if (navigator.onLine && !waiting()) {
            try { return await send(o, fields); }
            catch (e) { if (!TB.isNetErr(e) || !can()) throw e; if (navigator.onLine) o.tried = true; }
        } else if (!can()) throw new Error('Offline – bitte später erneut versuchen.');
        put(o);
        if (navigator.onLine) flush();
        return null;
    }
    async function insert(t, rows, fields) {
        rows = rows.map(r => ({ ...r, id: r.id || newId() }));
        const got = await run({ op: 'insert', t, rows }, fields);
        const now = new Date().toISOString();
        return Array.isArray(got) && got.length ? got : rows.map(r => ({ created_by: uid, created_at: now, ...r }));
    }
    const list = v => (Array.isArray(v) ? v : [v]).filter(Boolean);
    const update = (t, ids, patch) => list(ids).length ? run({ op: 'update', t, ids: list(ids), patch: { ...patch } }) : Promise.resolve(null);
    const remove = (t, ids) => list(ids).length ? run({ op: 'delete', t, ids: list(ids) }) : Promise.resolve(null);

    /* geladene Zeilen + wartende Änderungen (mehrfach anwendbar) */
    function apply(t, tripId, rows) {
        if (!uid) return rows;
        let out = rows.slice();
        read().forEach(o => {
            if (o.t !== t || o.err) return;
            if (o.op === 'insert') o.rows.forEach(r => { if (r.trip_id === tripId && !out.some(x => x.id === r.id)) out.push({ created_by: uid, created_at: o.at, ...r }); });
            else if (o.op === 'update') out = out.map(x => o.ids.includes(x.id) ? { ...x, ...o.patch } : x);
            else out = out.filter(x => !o.ids.includes(x.id));
        });
        return out;
    }

    /* Warteschlange der Reihe nach übertragen (nur ein Fenster gleichzeitig) */
    function flush() {
        if (busy || !uid || !navigator.onLine || !waiting()) return busy || Promise.resolve(0);
        const job = async () => {
            /* nur mit dem Konto, das die Einträge gemacht hat */
            const s = await TB.getSession();
            if (!s || !s.user || s.user.id !== uid) return 0;
            let sent = 0;
            for (;;) {
                const q = read(), o = q.find(x => !x.err);
                if (!o) break;
                if (!o.tried) { o.tried = true; save(q); }
                let err = null;
                try { await send(o); } catch (e) { if (TB.isNetErr(e)) break; err = e.gone ? e.message : TB.errorText(e); }
                const now = read(), i = now.findIndex(x => x.id === o.id);
                if (i >= 0) { if (err) now[i].err = err; else now.splice(i, 1); save(now); }
                if (!err) sent++;
            }
            return sent;
        };
        busy = (navigator.locks ? navigator.locks.request('tb-outbox', job) : job()).catch(e => { console.error('Ausgang', e); return 0; }).then(n => {
            busy = null; wait = n ? 0 : Math.min(300, (wait || 15) * 2);
            const was = shown; paint();
            if (n) { emit({ sent: n }); if (was && !waiting() && TB.hint) TB.hint(n === 1 ? 'Eintrag übertragen' : `${n} Einträge übertragen`, 'checkCircle'); }
            plan();
            return n;
        });
        paint();
        return busy;
    }
    /* erneut versuchen, solange etwas wartet (30 s, dann seltener bis 5 min) */
    function plan() { clearTimeout(timer); if (waiting()) timer = setTimeout(flush, (wait || 30) * 1000); }

    /* ---------- Hinweis unter der Kopfzeile ---------- */
    const what = o => { const r = o.op === 'insert' ? o.rows[0] : o.patch || {}; const t = r && (r.title || r.name || r.text); return `${TABLES[o.t] || 'Eintrag'}${t ? ` „${String(t).slice(0, 40)}“` : ''}${o.op === 'delete' ? ' löschen' : o.op === 'update' ? ' ändern' : ''}`; };
    function paint() {
        const q = uid ? read() : [], bad = q.filter(o => o.err), n = q.length - bad.length;
        let el = document.getElementById('tbOutbox');
        if (!el) {
            const at = document.getElementById('tbOffline') || document.getElementById('offlineHint');
            if (!at || (!n && !bad.length)) { shown = false; return; }
            at.insertAdjacentHTML('afterend', '<div id="tbOutbox" class="tb-banner banner tb-out" role="status" hidden></div>');
            el = document.getElementById('tbOutbox');
            el.addEventListener('click', e => {
                const b = e.target.closest('[data-out]'); if (!b) return;
                if (b.dataset.out === 'drop') { if (!confirm('Die nicht übertragenen Änderungen verwerfen?')) return; save(read().filter(o => !o.err)); paint(); emit({ sent: 1 }); return; }
                save(read().map(({ err, ...o }) => o)); wait = 0; paint(); emit(); flush();
            });
        }
        shown = n > 0 || bad.length > 0;
        el.hidden = !shown;
        el.classList.toggle('bad', bad.length > 0);
        if (!shown) return;
        el.innerHTML = bad.length
            ? `${ic('alert')}<span><b>Nicht übertragen:</b> ${esc(what(bad[0]))}${bad.length > 1 ? ` und ${bad.length - 1} weitere` : ''}. ${esc(bad[0].err)} <button type="button" class="link-inline" data-out="retry">Erneut versuchen</button> · <button type="button" class="link-inline" data-out="drop">Verwerfen</button></span>`
            : `${ic(busy ? 'refresh' : 'clock')}<span>${busy ? 'Übertrage' : `${n} ${n === 1 ? 'Eintrag wartet' : 'Einträge warten'} auf Internet`}${busy ? ` ${n} ${n === 1 ? 'Eintrag' : 'Einträge'} …` : navigator.onLine ? '. <button type="button" class="link-inline" data-out="retry">Jetzt übertragen</button>' : ' und ' + (n === 1 ? 'wird' : 'werden') + ' danach übertragen.'}</span>`;
    }

    function init(o) {
        if (!o || !o.uid || uid === o.uid) return;
        uid = o.uid;
        paint(); flush(); plan();
    }
    window.addEventListener('online', () => { wait = 0; paint(); flush(); });
    window.addEventListener('offline', () => paint());
    document.addEventListener('visibilitychange', () => { if (!document.hidden) flush(); });
    window.addEventListener('storage', e => { if (uid && e.key === key()) { paint(); emit(); } });

    /* Liste neu laden, wenn etwas übertragen wurde – nicht, solange ein Fenster offen ist (es hält noch den alten Eintrag) */
    function onSent(fn) {
        let t = 0;
        const go = () => { clearTimeout(t); if (document.querySelector('dialog[open]')) t = setTimeout(go, 2000); else fn(); };
        document.addEventListener('tb:outbox', e => { if (e.detail && e.detail.sent) go(); });
    }

    window.TBOutbox = {
        init, onSent, insert, update, remove, apply, flush, can, waiting,
        /* vor dem Abmelden: Wartendes bleibt auf dem Gerät und geht nach der nächsten Anmeldung raus */
        confirmLeave: () => { const n = waiting(); return !n || confirm(`${n} ${n === 1 ? 'Eintrag wartet' : 'Einträge warten'} noch auf Internet. ${n === 1 ? 'Er bleibt' : 'Sie bleiben'} auf diesem Gerät gespeichert und ${n === 1 ? 'wird' : 'werden'} erst übertragen, wenn du dich hier wieder anmeldest. Trotzdem abmelden?`); }
    };
})();
