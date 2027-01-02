/* TravelBase – gemeinsame Logik für Login, Datenzugriff & Offline-Zwischenspeicher
   Benötigt vorher: supabase-js (CDN) und shared/config.js */
(function () {
    const cfg = window.TB_CONFIG || {};
    const configured = !!(cfg.url && cfg.key && !/DEIN-PROJEKT|DEIN-PUBLISHABLE/.test(cfg.url + cfg.key));
    const sb = configured && window.supabase
        ? window.supabase.createClient(cfg.url, cfg.key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } })
        : null;

    /* Offline-Zwischenspeicher: zuletzt geladene Daten bleiben auf dem Gerät,
       damit die Seiten unterwegs ohne Netz funktionieren. Wird beim Abmelden gelöscht. */
    const CACHE = 'tb_cache_v1_';
    const cacheGet = k => { try { return JSON.parse(localStorage.getItem(CACHE + k)); } catch (e) { return null; } };
    let signedOut = false;   /* nach dem Abmelden schreibt keine noch laufende Anfrage mehr etwas auf das Gerät */
    const cacheSet = (k, v) => { if (signedOut) return; try { localStorage.setItem(CACHE + k, JSON.stringify(v)); } catch (e) {} };
    function clearCache() {
        try { Object.keys(localStorage).filter(k => k.startsWith(CACHE)).forEach(k => localStorage.removeItem(k)); } catch (e) {}
    }
    /* „JWT expired“ = Anmeldung ließ sich gerade nicht erneuern (siehe sitzungOhneNetz), zählt wie fehlendes Netz */
    const isNetErr = e => !navigator.onLine || /fetch|network|load failed|timeout|jwt expired/i.test(String(e && (e.message || e)));
    const check = ({ data, error }) => { if (error) throw error; return data; };
    /* Hängende Anfragen (schwaches Netz, App aus dem Hintergrund) nach ms abbrechen; „timeout“ gilt als Netzfehler */
    const withTimeout = (p, ms) => Promise.race([Promise.resolve(p), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

    /* Auf dem Gerät gespeicherte Anmeldung, auch wenn ihr Zugriffs-Token (1 Stunde gültig) abgelaufen ist */
    function storedSession() {
        try { const s = JSON.parse(localStorage.getItem(sb.auth.storageKey)); return s && s.access_token && s.refresh_token && s.user && s.user.id ? s : null; } catch (e) { return null; }
    }
    /* Anmeldung ohne Netz: supabase-js meldet bei abgelaufenem Token „nicht angemeldet“, wenn es ihn offline nicht erneuern kann
       (und versucht es vorher bis zu 30 s lang). Deshalb gilt ohne Netz bzw. nach REFRESH ms ohne Antwort die gespeicherte Anmeldung;
       auch jede Datenbank-Anfrage fragt hier nach und scheitert so sofort statt zu hängen. Lehnt der Server die Anmeldung ab oder
       meldet man sich ab, löscht supabase-js sie vom Gerät → Anmeldeseite. Angezeigt wird nur der Speicher des Geräts, Daten gibt der Server nie ohne gültigen Token. */
    const REFRESH = 4000;
    (function sitzungOhneNetz() {
        if (!sb) return;
        const ask = sb.auth.getSession.bind(sb.auth);
        let run = null, slow = false;
        sb.auth.getSession = async () => {
            const old = storedSession(), kept = { data: { session: old }, error: null };
            if (!old) return ask();
            if (!navigator.onLine) return kept;
            if (old.expires_at * 1000 > Date.now() + 95000) return ask();   /* ab 90 s vor Ablauf erneuert supabase-js */
            if (!run) { slow = false; run = ask().catch(e => ({ data: { session: null }, error: e })).finally(() => { run = null; }); }
            if (slow) return kept;
            const r = await Promise.race([run, new Promise(res => setTimeout(() => res(null), REFRESH))]);
            if (!r) { slow = true; return kept; }
            return r.data.session || !storedSession() ? r : kept;
        };
    })();

    async function getSession() {
        if (!sb) return null;
        try { return (await withTimeout(sb.auth.getSession(), 6000)).data.session; } catch (e) { return storedSession(); }
    }

    /* Anzeigename aus overall_profiles (display_name); ohne Eintrag oder offline → E-Mail */
    async function displayName(session) {
        if (!session) return '';
        const key = 'name_' + session.user.id;
        try {
            const row = check(await withTimeout(sb.from('overall_profiles').select('display_name').eq('id', session.user.id).maybeSingle(), 8000));
            const name = (row && row.display_name || '').trim();
            cacheSet(key, name);
            return name || session.user.email;
        } catch (e) {
            return cacheGet(key) || session.user.email;
        }
    }

    /* Reisen des angemeldeten Benutzers inkl. Rolle (Admins von TravelBase sehen alle Reisen als admin) */
    async function myTrips() {
        const session = await getSession();
        if (!session) return null;
        try {
            const list = check(await withTimeout(sb.rpc('travelbase_my_trips'), 12000));
            cacheSet('trips_' + session.user.id, list);
            TB.lastSync = new Date();
            return { list, offline: false };
        } catch (e) {
            const cached = cacheGet('trips_' + session.user.id);
            if (cached && isNetErr(e)) return { list: cached, offline: true };
            throw e;
        }
    }

    /* Nur für Admins: wer auf welchen Reisen welche Rolle hat (ohne einen selbst). Fehler → leere Liste */
    async function tripMembers() {
        const session = await getSession();
        if (!session) return [];
        const key = 'members_' + session.user.id;
        try {
            const list = check(await withTimeout(sb.rpc('travelbase_trip_members_overview'), 10000));
            cacheSet(key, list);
            return list;
        } catch (e) { return cacheGet(key) || []; }
    }

    /* Vielleicht-Reise: Startdatum setzen (null = wieder offen). Das Ende rechnet die Datenbank aus dem Tagesplan. */
    async function setTripStart(tripId, start) {
        const res = check(await withTimeout(sb.rpc('travelbase_set_trip_start', { p_trip: tripId, p_start: start || null }), 10000));
        clearCache();
        return res && res[0];
    }

    const SECTION_ORDER = { guest: 0, member: 1, admin: 2 };

    /* Reise vom Server holen: eine RPC (travelbase_load_trip, supabase-core); fehlt sie noch in der Datenbank,
       wie früher in drei Schritten (Reise → Rolle → Bereiche). null = keine Reise / kein Zugriff */
    let oneCall = true;
    async function fetchTrip(slug) {
        if (oneCall) {
            const { data, error } = await withTimeout(sb.rpc('travelbase_load_trip', { p_slug: slug }), 12000);
            if (!error) return data ? { trip: data.trip, role: data.role, person: data.person || null, secs: data.sections || [] } : null;
            if (!/PGRST202|could not find the function/i.test(String(error.code) + ' ' + error.message)) throw error;
            oneCall = false;
        }
        const trip = check(await withTimeout(sb.from('travelbase_trips').select('id, slug, title, flags, start_date, end_date, tentative').eq('slug', slug).maybeSingle(), 12000));
        if (!trip) return null;
        const [role, secsRes] = await withTimeout(Promise.all([sb.rpc('travelbase_trip_role', { p_trip: trip.id }), sb.from('travelbase_trip_sections').select('key, min_role, updated_at, data').eq('trip_id', trip.id)]), 12000);
        return { trip, role: check(role), secs: check(secsRes) };
    }
    async function freshTrip(slug, session) {
        const [r, name] = await Promise.all([fetchTrip(slug), displayName(session)]);
        if (!r) return { denied: true };
        const secs = r.secs.slice().sort((a, b) => (SECTION_ORDER[a.key] ?? 9) - (SECTION_ORDER[b.key] ?? 9));
        const result = {
            trip: r.trip, role: r.role || 'guest', person: r.person || null,
            data: Object.assign({}, ...secs.map(s => s.data)),
            /* Wo welcher Schlüssel liegt (für das Speichern einzelner Bereiche, siehe saveSection) */
            sections: secs.map(s => ({ key: s.key, min_role: s.min_role, updated_at: s.updated_at, keys: Object.keys(s.data || {}) })),
            user: { email: session.user.email, name }, userId: session.user.id, savedAt: Date.now()
        };
        cacheSet('trip_' + slug, result);
        TB.lastSync = new Date();
        return result;
    }
    /* Laufende Hintergrund-Aktualisierung je Reise (nach dem Start aus dem Speicher), siehe watchTrip */
    const pending = {};

    /* Inhalte einer Reise laden. Rückgabe:
       null            → nicht angemeldet
       { denied:true } → angemeldet, aber kein Mitglied dieser Reise
       { trip, role, data, user, offline, stale } → OK (data = alle Abschnitte, die die Rolle sehen darf)
       Gibt es einen gespeicherten Stand und antwortet der Server nicht binnen FAST ms, kommt sofort der
       gespeicherte Stand (stale: true); der Server-Stand landet im Hintergrund im Speicher und watchTrip
       meldet „Neue Änderungen“, falls er abweicht. */
    const FAST = 1500;
    async function loadTrip(slug) {
        const cached = cacheGet('trip_' + slug);
        const session = await getSession();
        if (!session) return (cached && !navigator.onLine) ? { ...cached, offline: true } : null;
        const mine = cached && cached.userId === session.user.id;
        if (cached && !mine) clearCache();
        const net = freshTrip(slug, session);
        if (mine) {
            const quick = await Promise.race([net.then(r => ({ r }), e => ({ e })), new Promise(r => setTimeout(() => r(null), navigator.onLine ? FAST : 0))]);
            if (!quick) {
                pending[slug] = net.catch(() => null);
                return { ...cached, offline: !navigator.onLine, stale: true };
            }
            if (quick.e) {
                if (isNetErr(quick.e)) return { ...cached, offline: true };
                throw quick.e;
            }
            return quick.r.denied ? quick.r : { ...quick.r, offline: false };
        }
        const r = await net;
        return r.denied ? r : { ...r, offline: false };
    }

    /* ---------- Kommende Reisen vorab für unterwegs speichern ----------
       Die Übersicht ruft das mit Internet im Hintergrund auf (trips = Reisen in der Reihenfolge ihrer Wichtigkeit): Reise, To-Dos, Ideen,
       Packliste, Ausgaben und Namen liegen danach unter denselben Schlüsseln im Speicher, die trip.js und die Module offline lesen.
       Eine nach der anderen, je Reise höchstens alle PRE_TTL ms; Schluss bei Netzfehler oder wenn der Speicher voll wird (localStorage fasst
       rund 5 Mio. Zeichen, der Rest bleibt für Einträge ohne Netz und die anderen Apps frei). Gäste haben nur die Reise selbst. */
    const PRE_TTL = 10 * 60000, PRE_MAX = 3.5e6;
    const PRE_LISTS = [['travelbase_todos', s => `lists_${s}_todos`, ['sort_order', 'created_at']], ['travelbase_ideas', s => `lists_${s}_ideas`, ['sort_order', 'created_at']],
        ['travelbase_packlist_items', s => `pack_${s}`, ['sort_order', 'name']], ['travelbase_expenses', s => `budget_${s}`, ['expense_date', 'created_at']]];
    const storageUsed = () => { try { return Object.keys(localStorage).reduce((n, k) => n + k.length + localStorage.getItem(k).length, 0); } catch (e) { return Infinity; } };
    let preBusy = false;
    async function preloadTrips(trips) {
        if (preBusy || !navigator.onLine) return 0;
        preBusy = true;
        let n = 0;
        try {
            const session = await getSession();
            if (!session) return 0;
            for (const t of trips) {
                const mark = 'pre_' + t.slug, last = cacheGet(mark), have = cacheGet('trip_' + t.slug);
                if (have && have.userId === session.user.id && last && Math.abs(Date.now() - last) < PRE_TTL) continue;
                if (signedOut || storageUsed() > PRE_MAX) break;
                const r = await freshTrip(t.slug, session);
                if (r.denied) continue;
                if (r.role !== 'guest') {
                    const id = r.trip.id, from = (tb, cols) => sb.from(tb).select(cols).eq('trip_id', id);
                    /* ein Fehler in einer Liste (z. B. Spalte oder Funktion fehlt noch) lässt nur diese aus, ohne Netz ist Schluss */
                    await Promise.all([
                        ...PRE_LISTS.map(async ([tb, key, order]) => {
                            const rows = check(await withTimeout(order.reduce((q, c) => q.order(c, { nullsFirst: false }), from(tb, '*')), 15000));
                            /* wartende Änderungen dieses Geräts (outbox.js) gehören zum Stand dazu */
                            cacheSet(key(t.slug), window.TBOutbox ? TBOutbox.apply(tb, id, rows) : rows);
                        }),
                        withTimeout(from('travelbase_pack_limits', 'person, loc, limit_g'), 15000).then(check).then(rows => {
                            const out = {}; rows.forEach(x => { (out[x.person] = out[x.person] || {})[x.loc] = x.limit_g; });
                            cacheSet('packlimits_' + id, out);
                        }),
                        withTimeout(sb.rpc('travelbase_entry_authors', { p_trip: id }), 10000).then(check).then(l => cacheSet(`authors_${session.user.id}_${id}`, Object.fromEntries(l.map(x => [x.id, x.name]))))
                    ].map(p => p.catch(e => { if (isNetErr(e)) throw e; console.warn('Reise vorab speichern', t.slug, e); })));
                }
                cacheSet(mark, Date.now()); n++;
                document.dispatchEvent(new CustomEvent('tb:preload', { detail: { slug: t.slug } }));
            }
        } catch (e) { if (!isNetErr(e)) console.warn('Reisen vorab speichern', e); }
        finally { preBusy = false; }
        return n;
    }

    /* Lässt sich die Reise auf diesem Gerät ohne Internet öffnen? Reise (und außer bei Gästen alle Listen) gespeichert, Seite über den Service Worker */
    function offlineReady(slug, uid) {
        const c = navigator.serviceWorker && navigator.serviceWorker.controller ? cacheGet('trip_' + slug) : null;
        return !!c && !c.denied && c.userId === uid && (c.role === 'guest' || PRE_LISTS.every(([, key]) => localStorage.getItem(CACHE + key(slug)) !== null));
    }

    /* Hat der Server einen neueren Stand als die angezeigten Bereiche? (eigene Speicherungen ziehen updated_at in
       sections mit; ein älterer Server-Stand, z. B. abgefragt vor dem eigenen Speichern, zählt nicht) */
    const newer = (srv, mine) => (srv || []).some(s => {
        const m = (mine || []).find(x => x.key === s.key);
        return !m || Date.parse(s.updated_at || 0) > Date.parse(m.updated_at || 0);
    });
    /* Reiseseite beobachten: nach dem Start aus dem Speicher und beim Zurückkommen in die App (nach > 30 s)
       den Server-Stand holen; weicht er von den angezeigten Bereichen ab, Hinweis „Neu laden“ zeigen.
       sections() liefert die aktuell angezeigten Bereiche (RES.sections, von planner.js beim Speichern aktualisiert). */
    function watchTrip(slug, sections) {
        let hiddenAt = 0, busy = false;
        const compare = r => { if (r && !r.denied && newer(r.sections, sections())) notifyUpdate('Reise wurde geändert', 'Neuen Stand laden'); };
        if (pending[slug]) pending[slug].then(compare);
        document.addEventListener('visibilitychange', async () => {
            if (document.hidden) { hiddenAt = Date.now(); return; }
            if (busy || !hiddenAt || Date.now() - hiddenAt < 30000 || !navigator.onLine) return;
            busy = true;
            try { const s = await getSession(); if (s) compare(await freshTrip(slug, s)); } catch (e) {} finally { busy = false; }
        });
    }

    /* Kleiner Hinweis unten mit „Neu laden“ (neue Daten bzw. neue App-Version); erscheint nur einmal */
    /* Hinweis unten als Karte: Symbol, Titel + Unterzeile, „Neu laden“, Schließen; volle Breite am Handy (über der Tabbar), max. 420 px */
    function notifyUpdate(text, sub) {
        if (document.getElementById('tbUpdate')) return;
        if (!document.getElementById('tbUpdateCss')) {
            const st = document.createElement('style'); st.id = 'tbUpdateCss';
            st.textContent = '.tb-update{position:fixed;left:10px;right:10px;margin:0 auto;max-width:420px;box-sizing:border-box;bottom:calc(24px + env(safe-area-inset-bottom,0px));z-index:10003;display:flex;align-items:center;gap:12px;padding:10px 6px 10px 12px;border-radius:var(--radius,18px);background:var(--card);color:var(--ink);border:1px solid var(--line);font:var(--fs-s,14px)/1.3 var(--font,system-ui);box-shadow:0 10px 30px rgba(0,0,0,.18),0 2px 6px rgba(0,0,0,.08);animation:tbUpdIn .25s ease-out}'
                + '@keyframes tbUpdIn{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}'
                + '.tb-update-ic{flex:0 0 36px;width:36px;height:36px;border-radius:50%;display:grid;place-items:center;background:var(--p1-soft);color:var(--p1)}.tb-update-ic .ic{width:18px;height:18px}'
                + '.tb-update-t{flex:1 1 auto;min-width:0;display:flex;flex-direction:column}.tb-update-t b{font-weight:600}.tb-update-t small{color:var(--mute);font-size:var(--fs-xs,12.5px)}'
                + '.tb-update button{border:0;font:inherit;cursor:pointer}.tb-update .tb-update-go{flex:0 0 auto;white-space:nowrap;border-radius:999px;padding:8px 14px;font-weight:600;background:var(--p1);color:var(--on-p1,#fff)}'
                + '.tb-update .tb-update-x{flex:0 0 auto;background:transparent;color:var(--mute);width:32px;height:32px;border-radius:50%;display:grid;place-items:center;padding:0}.tb-update .tb-update-x:hover{background:var(--hover)}.tb-update-x .ic{width:16px;height:16px}'
                + '@media (max-width:767px){.tb-update{bottom:calc(96px + env(safe-area-inset-bottom,0px))}}@media (prefers-reduced-motion:reduce){.tb-update{animation:none}}';
            document.head.appendChild(st);
        }
        const ic = n => window.tbIcon ? tbIcon(n) : '';
        const el = document.createElement('div');
        el.id = 'tbUpdate'; el.className = 'tb-update'; el.setAttribute('role', 'status');
        el.innerHTML = '<span class="tb-update-ic">' + ic('refresh') + '</span><span class="tb-update-t"><b></b><small></small></span><button type="button" class="tb-update-go">Neu laden</button><button type="button" class="tb-update-x" aria-label="Hinweis schließen">' + (ic('x') || '×') + '</button>';
        el.querySelector('b').textContent = text;
        if (sub) el.querySelector('small').textContent = sub; else el.querySelector('small').remove();
        el.querySelector('.tb-update-go').onclick = () => location.reload();
        el.querySelector('.tb-update-x').onclick = () => el.remove();
        document.body.appendChild(el);
    }
    /* Service Worker meldet eine neue Version der App-Dateien (sw.js lädt sie im Hintergrund) */
    if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', e => {
        if (e.data && e.data.type === 'tb-update') notifyUpdate('Neue Version verfügbar', 'Jetzt aktualisieren');
    });
    if ('serviceWorker' in navigator) window.addEventListener('load', () => setTimeout(() => {
        const c = navigator.serviceWorker.controller; if (c) c.postMessage({ type: 'tb-check' });
    }, 3000));

    /* ---------- Live-Planung: Reisen anlegen, Bereiche speichern ---------- */

    /* Eigene Rolle in der App TravelBase (admin/member/guest/null); offline aus dem Cache */
    async function appRole() {
        const session = await getSession();
        if (!session) return null;
        const key = 'approle_' + session.user.id;
        try {
            const r = check(await withTimeout(sb.rpc('overall_app_role', { p_app: 'travelbase' }), 8000));
            cacheSet(key, r || null);
            return r || null;
        } catch (e) { return cacheGet(key); }
    }

    /* Teil-Update eines Abschnitts: patch = { places: …, plans: … } ersetzt diese Schlüssel, null entfernt sie.
       expected = updated_at des geladenen Stands → Konflikt, falls jemand anderes inzwischen gespeichert hat. */
    async function saveSection(tripId, key, patch, minRole, expected) {
        const res = check(await withTimeout(sb.rpc('travelbase_save_trip_section', {
            p_trip_id: tripId, p_key: key, p_patch: patch, p_min_role: minRole || null, p_expected: expected || null
        }), 15000));
        TB.lastSync = new Date();
        return res;
    }
    /* Rolle „Mitreisend“: nur eigene Einträge einer Liste (flights/stations/others) speichern, fremde bleiben unverändert */
    async function saveOwn(tripId, key, value, expected) {
        const res = check(await withTimeout(sb.rpc('travelbase_save_own_items', {
            p_trip_id: tripId, p_key: key, p_value: value, p_expected: expected || null
        }), 15000));
        TB.lastSync = new Date();
        return res;
    }
    /* Zuletzt geladenen Stand einer Reise im Offline-Cache nachziehen (nach dem Speichern) */
    function updateTripCache(slug, fn) {
        const c = cacheGet('trip_' + slug);
        if (!c) return;
        try { fn(c); cacheSet('trip_' + slug, c); } catch (e) {}
    }

    const rpc = (name, args, ms) => withTimeout(sb.rpc(name, args), ms || 15000).then(check);
    async function createTrip(o) {
        const r = await rpc('travelbase_create_trip', { p_slug: o.slug, p_title: o.title, p_flags: o.flags || [],
            p_start_date: o.start || null, p_end_date: o.end || null, p_tentative: !!o.tentative });
        clearCacheKey('trips_');
        return r;
    }
    async function duplicateTrip(sourceId, slug, title, tentative = true) {
        const r = await rpc('travelbase_duplicate_trip', { p_source_trip_id: sourceId, p_new_slug: slug, p_new_title: title, p_tentative: tentative });
        clearCacheKey('trips_');
        return r;
    }
    /* Reise löschen (nur TravelBase-Admins), Bestätigung über die Kennung; Mitglieder, Abschnitte usw. löscht die DB mit */
    async function deleteTrip(tripId, confirmSlug) {
        const r = await rpc('travelbase_delete_trip', { p_trip_id: tripId, p_confirm_slug: confirmSlug });
        clearCacheKey('trips_');
        clearCacheKey('trip_' + r.slug);
        clearCacheKey('summaries_');
        return r;
    }
    /* Status (nur TravelBase-Admins): tentative = „Vielleicht“, archived = Archiv; null/undefined = unverändert */
    async function setTripStatus(tripId, o) {
        const r = await rpc('travelbase_admin_set_trip_status', { p_trip: tripId, p_tentative: o.tentative ?? null, p_archived: o.archived ?? null });
        clearCacheKey('trips_');
        return r;
    }
    /* Name bzw. Flaggen ändern (nur TravelBase-Admins); der Name zieht meta.title in den Abschnitten mit */
    async function renameTrip(tripId, title) {
        const r = await rpc('travelbase_admin_rename_trip', { p_trip: tripId, p_title: title });
        clearCacheKey('trips_'); clearCacheKey('trip_');
        return r;
    }
    async function setTripFlags(tripId, flags) {
        const r = await rpc('travelbase_admin_set_trip_flags', { p_trip: tripId, p_flags: flags || [] });
        clearCacheKey('trips_');
        return r;
    }
    /* Adresse einer Reise relativ zur Übersicht: alle Reisen laufen über die eine Seite reise/?r=<slug>
       (alte Ordner-Links /TravelBase/<slug>/ leitet 404.html weiter) */
    const tripUrl = (slug, hash = '') => 'reise/?r=' + encodeURIComponent(slug) + hash;
    const inviteMember = (tripId, email, role, person) => rpc('travelbase_invite_member', Object.assign({ p_trip: tripId, p_email: email, p_role: role }, person != null ? { p_person: person } : {}));
    /* Kennzahlen je Reise (Stopps, Unterkünfte, Storno-Fristen); ohne die RPC (SQL noch nicht eingespielt) → leer */
    async function tripSummaries() {
        const session = await getSession();
        if (!session) return [];
        const key = 'summaries_' + session.user.id;
        try { const l = await rpc('travelbase_trip_summaries', {}, 10000); cacheSet(key, l); return l; }
        catch (e) { return cacheGet(key) || []; }
    }
    /* offene To-Dos mit Frist bis in 7 Tagen oder überfällig, je Reise: { id: { n, next } } (Hinweis der Übersicht; RLS liefert nur eigene Reisen) */
    async function todoDeadlines(today) {
        const session = await getSession();
        if (!session) return {};
        const key = 'todo_due_' + session.user.id, lim = new Date(Date.parse(today + 'T00:00:00Z') + 7 * 864e5).toISOString().slice(0, 10);
        let rows;
        try {
            const { data, error } = await withTimeout(sb.from('travelbase_todos').select('trip_id, due_date').eq('done', false).lte('due_date', lim).order('due_date'), 10000);
            if (error) throw error;
            cacheSet(key, rows = data || []);
        } catch (e) { rows = cacheGet(key) || []; }
        const by = {};
        rows.forEach(r => { const x = by[r.trip_id] = by[r.trip_id] || { n: 0, next: r.due_date }; x.n++; });
        return by;
    }
    function clearCacheKey(prefix) {
        try { Object.keys(localStorage).filter(k => k.startsWith(CACHE + prefix)).forEach(k => localStorage.removeItem(k)); } catch (e) {}
    }

    /* ---------- Sicheres HTML für Inhalte, die Mitreisende schreiben ----------
       Erlaubt einfache Formatierung (b, i, br, a, Listen …) aus älteren Reisedaten, entfernt alles andere
       (Skripte, Event-Attribute, javascript:-Links). Reiner Text: Zeilenumbrüche werden <br>. */
    const OK_TAGS = new Set(['B', 'STRONG', 'I', 'EM', 'U', 'S', 'BR', 'SMALL', 'SPAN', 'A', 'UL', 'OL', 'LI', 'P', 'DIV', 'SUB', 'SUP', 'CODE', 'MARK', 'svg', 'use']);
    const DROP_TAGS = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'TEMPLATE', 'NOSCRIPT', 'TEXTAREA', 'FORM', 'INPUT', 'BUTTON', 'SELECT', 'LINK', 'META', 'BASE', 'IMG', 'VIDEO', 'AUDIO', 'math', 'script', 'style', 'foreignObject', 'iframe']);
    const SAFE_STYLE = /^\s*((color|background|background-color|font-weight|font-style|text-decoration|white-space)\s*:\s*[#\w\s.,%()-]+;?\s*)*$/i;
    function clean(node) {
        [...node.childNodes].forEach(n => {
            if (n.nodeType === 3) return;
            if (n.nodeType !== 1) { n.remove(); return; }
            if (DROP_TAGS.has(n.tagName)) { n.remove(); return; }
            clean(n);
            if (!OK_TAGS.has(n.tagName)) { n.replaceWith(...n.childNodes); return; }
            [...n.attributes].forEach(a => {
                const name = a.name.toLowerCase(), v = a.value;
                const ok = name === 'class' ? /^[\w\s-]*$/.test(v)
                    : name === 'style' ? SAFE_STYLE.test(v) && !/url|expression|image/i.test(v)
                    : name === 'href' ? (n.tagName === 'use' ? /^#i-[\w-]+$/.test(v) : /^(https?:|mailto:|tel:|#)/i.test(v.trim()))
                    : n.tagName === 'A' && (name === 'target' || name === 'rel') || name === 'aria-hidden';
                if (!ok) n.removeAttribute(a.name);
            });
            if (n.tagName === 'A') { n.setAttribute('rel', 'noopener noreferrer'); if (!/^#/.test(n.getAttribute('href') || '')) n.setAttribute('target', '_blank'); }
        });
    }
    function safeHtml(s) {
        if (s == null || s === '') return '';
        s = String(s);
        if (!/[<>]/.test(s)) return mdInline(s).replace(/\n/g, '<br>');
        const t = document.createElement('template');
        t.innerHTML = s;
        clean(t.content);
        return t.innerHTML;
    }
    /* ---------- Einfache Text-Formatierung (wie Markdown, gespeichert bleibt reiner Text) ----------
       **fett**, *kursiv*, __unterstrichen__; Zeilen mit „- “/„• “ bzw. „1. “ werden Listen.
       Erst escapen, dann nur eigene Tags einsetzen – so kann aus Nutzertext nie fremdes HTML entstehen. */
    const escT = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const mdInline = s => String(s)
        .replace(/\*\*(?=\S)([^\n]*?\S)\*\*/g, '<strong>$1</strong>')
        .replace(/(^|[^\w])__(?=\S)([^\n]*?\S)__(?!\w)/g, '$1<u>$2</u>')
        .replace(/(^|[^\w*])\*([^\s*](?:[^*\n]*?[^\s*])?)\*(?![\w*])/g, '$1<em>$2</em>');
    /* eine Zeile (To-Dos, Pillen): Zeilenumbruch = <br>, keine Listen */
    const fmtInline = s => s == null || s === '' ? '' : mdInline(escT(s)).replace(/\n/g, '<br>');
    /* Notizen: Listen + Zeilen; ältere Reisedaten mit HTML laufen weiter über safeHtml */
    function fmt(s) {
        if (s == null || s === '') return '';
        s = String(s);
        if (/<\/?[a-z][^>]*>/i.test(s)) return safeHtml(s);
        const out = [], close = l => `<${l.type} class="tb-fmt"${l.type === 'ol' && l.start !== 1 ? ` start="${l.start}"` : ''}>${l.items.join('')}</${l.type}>`;
        let list = null;
        for (const line of s.replace(/\r/g, '').split('\n')) {
            const m = line.match(/^\s*(?:([-•])|(\d{1,3})[.)])\s+(.*)$/);
            const type = m ? (m[1] ? 'ul' : 'ol') : null;
            if (list && list.type !== type) { out.push(close(list)); list = null; }
            if (type) { (list = list || { type, start: +m[2] || 1, items: [] }).items.push(`<li>${mdInline(escT(m[3]))}</li>`); continue; }
            out.push({ line: mdInline(escT(line)) });
        }
        if (list) out.push(close(list));
        /* Textzeilen mit <br> verbinden, aber nicht direkt vor/nach einer Liste */
        return out.map((x, i) => typeof x === 'string' ? x : x.line + (i < out.length - 1 && typeof out[i + 1] !== 'string' ? '<br>' : '')).join('');
    }

    /* Formatleiste über jedem <textarea data-fmt> (B · I · U · Liste) und Strg/⌘+B/I/U in [data-fmt]-Feldern.
       Setzt nur die Zeichen in den Text; Anzeige über fmt()/fmtInline(). */
    const FMT_MARK = { b: '**', i: '*', u: '__' };
    function fmtWrap(el, cmd) {
        const m = FMT_MARK[cmd], v = el.value;
        let a = el.selectionStart, e = el.selectionEnd;
        while (a < e && /\s/.test(v[a])) a++;
        while (e > a && /\s/.test(v[e - 1])) e--;
        const before = v.slice(a - m.length, a), after = v.slice(e, e + m.length);
        /* schon so formatiert → Zeichen wieder entfernen (bei kursiv nicht die Sterne von fett) */
        const wrapped = before === m && after === m && (cmd !== 'i' || (v[a - 2] !== '*' && v[e + 1] !== '*'));
        if (wrapped) { el.setRangeText(v.slice(a, e), a - m.length, e + m.length, 'select'); }
        else if (a === e) { el.setRangeText(m + m, a, a, 'end'); el.selectionStart = el.selectionEnd = a + m.length; }
        else { el.setRangeText(m + v.slice(a, e) + m, a, e, 'end'); el.setSelectionRange(a + m.length, e + m.length); }
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.focus();
    }
    function fmtList(el) {
        const v = el.value, a = v.lastIndexOf('\n', el.selectionStart - 1) + 1;
        let e = v.indexOf('\n', Math.max(el.selectionEnd - (el.selectionEnd > el.selectionStart && v[el.selectionEnd - 1] === '\n' ? 1 : 0), a));
        if (e < 0) e = v.length;
        const lines = v.slice(a, e).split('\n'), on = lines.every(l => /^\s*[-•]\s/.test(l) || !l.trim());
        const next = lines.map(l => on ? l.replace(/^\s*[-•]\s/, '') : (l.trim() ? '- ' + l : l || '- ')).join('\n');
        el.setRangeText(next, a, e, 'select');
        if (lines.length === 1) el.selectionStart = el.selectionEnd = a + next.length;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.focus();
    }
    let fmtSeq = 0;
    function fmtBar(t) {
        if (t.dataset.fmtOn || t.tagName !== 'TEXTAREA') return;
        t.dataset.fmtOn = '1';
        const i = n => window.tbIcon ? tbIcon(n) : '';
        const bar = document.createElement('div');
        bar.className = 'tb-fmt-bar';
        bar.setAttribute('role', 'toolbar');
        bar.setAttribute('aria-label', 'Text formatieren');
        bar.innerHTML = `<button type="button" data-fmt-cmd="b" title="Fett (Strg+B)" aria-label="Fett"><b>B</b></button><button type="button" data-fmt-cmd="i" title="Kursiv (Strg+I)" aria-label="Kursiv"><i>I</i></button><button type="button" data-fmt-cmd="u" title="Unterstrichen (Strg+U)" aria-label="Unterstrichen"><u>U</u></button><button type="button" data-fmt-cmd="list" title="Liste" aria-label="Liste">${i('list')}</button>`;
        t.before(bar);
        /* in <label> würde ein Klick auf den Text sonst den ersten Knopf auslösen */
        const lab = t.closest('label');
        if (lab) { if (!t.id) t.id = 'tbfmt' + (++fmtSeq); lab.htmlFor = t.id; }
    }
    function fmtInit() {
        if (fmtInit.done || typeof document === 'undefined') return;
        fmtInit.done = true;
        const scan = root => root.querySelectorAll && root.querySelectorAll('textarea[data-fmt]:not([data-fmt-on])').forEach(fmtBar);
        const start = () => {
            scan(document);
            new MutationObserver(ms => ms.forEach(m => m.addedNodes.forEach(n => n.nodeType === 1 && (n.matches('textarea[data-fmt]') ? fmtBar(n) : scan(n))))).observe(document.body, { childList: true, subtree: true });
        };
        if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
        /* Knopf drücken lässt Fokus und Markierung im Textfeld */
        document.addEventListener('mousedown', e => { if (e.target.closest('.tb-fmt-bar button')) e.preventDefault(); });
        document.addEventListener('click', e => {
            const b = e.target.closest('.tb-fmt-bar button');
            if (!b) return;
            const t = b.closest('.tb-fmt-bar').nextElementSibling;
            if (!t || t.tagName !== 'TEXTAREA') return;
            if (b.dataset.fmtCmd === 'list') fmtList(t); else fmtWrap(t, b.dataset.fmtCmd);
        });
        document.addEventListener('keydown', e => {
            const t = e.target;
            if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || !t.matches || !t.matches('textarea[data-fmt], input[data-fmt]')) return;
            const cmd = { b: 'b', i: 'i', u: 'u' }[e.key.toLowerCase()];
            if (cmd) { e.preventDefault(); fmtWrap(t, cmd); }
        });
    }
    fmtInit();
    /* Schalter des Ideenspeichers: Ziehgriffe / Sortieren nach Kategorie / Sortieren nach Gegend, die Liste zeichnet neu */
    if (typeof document !== 'undefined') document.addEventListener('click', e => {
        const b = e.target.closest('[data-list-tg]');
        if (!b) return;
        const t = b.dataset.listTg;
        if (t === 'drag') { const on = !listDragOn(); setPref('tb_list_drag', on); hint(on ? 'Ziehgriffe eingeblendet' : 'Ziehgriffe ausgeblendet', 'grip'); }
        else if (t === 'cat') { const on = !pref('tb_list_cat', false); setPref('tb_list_cat', on); hint(on ? 'Nach Kategorie sortiert' : 'Eigene Reihenfolge', 'tag'); }
        else { const on = !listAreaOn(); setPref('tb_list_area', on); hint(on ? 'Nach Gegend sortiert' : 'Gegend nicht mehr sortiert', 'pin'); }
        if (window.TBIdeas && TBIdeas.ready && TBIdeas.refresh) TBIdeas.refresh();
    });

    /* kurzer Hinweis unten (z. B. was ein Schalter oben rechts gemacht hat), verschwindet nach 1,8 s; Optik .pl-toast aus trip.css */
    let hintEl = null, hintT = 0;
    function hint(text, icon) {
        if (typeof document === 'undefined') return;
        if (!hintEl) { hintEl = document.createElement('div'); hintEl.className = 'pl-toast tb-hint'; hintEl.setAttribute('role', 'status'); document.body.appendChild(hintEl); }
        clearTimeout(hintT);
        hintEl.innerHTML = (icon && window.tbIcon ? tbIcon(icon) : '') + '<span></span>';
        hintEl.lastChild.textContent = text;
        void hintEl.offsetWidth; hintEl.classList.add('show');
        hintT = setTimeout(() => hintEl.classList.remove('show'), 1800);
    }

    /* ---------- Wer hat welchen Eintrag wann gemacht (To-Dos, Ideen, Ausgaben) ----------
       Die Datenbank setzt created_by/created_at und updated_by/updated_at selbst (Trigger travelbase_stamp_entry), hier nur Anzeige.
       Namen: RPC travelbase_entry_authors (nicht für Gäste); fehlt sie oder der Name, bleibt die Angabe leer (z. B. importierte Einträge). */
    const authors = { uid: null, names: {} };
    async function loadAuthors(tripId, uid) {
        const key = `authors_${uid}_${tripId}`, set = names => { authors.names = names; document.dispatchEvent(new CustomEvent('tb:authors')); };
        Object.assign(authors, { uid, names: cacheGet(key) || {} });
        try {
            const names = Object.fromEntries(check(await withTimeout(sb.rpc('travelbase_entry_authors', { p_trip: tripId }), 10000)).map(x => [x.id, x.name]));
            cacheSet(key, names);
            if (JSON.stringify(names) !== JSON.stringify(authors.names)) set(names);
        } catch (e) { if (!isNetErr(e)) console.warn('Namen zu den Einträgen', e); }
    }
    const byEsc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
    const byDate = (iso, full) => {
        const d = new Date(iso), p = n => String(n).padStart(2, '0');
        return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${full || d.getFullYear() !== new Date().getFullYear() ? d.getFullYear() : ''} (${['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'][d.getDay()]})${full ? `, ${p(d.getHours())}:${p(d.getMinutes())}\u00a0Uhr` : ''}`;
    };
    /* klein in der Liste: „Ines · 27.12. (So)“ */
    function byline(x) {
        const n = x && x.created_at && authors.names[x.created_by];
        return n ? `<span class="tb-by" title="Eingetragen von ${byEsc(n)} am ${byDate(x.created_at, true)}">${window.tbIcon ? tbIcon('person') : ''}<span>${byEsc(n)} · ${byDate(x.created_at)}</span></span>` : '';
    }
    /* ausführlich im Formular; „Zuletzt geändert“ nur bei anderer Person oder mehr als einer Minute Abstand */
    function bylineFull(x) {
        if (!x) return '';
        const n = authors.names[x.created_by], m = authors.names[x.updated_by];
        const line = (t, who, at) => `<span>${t} <b>${byEsc(who)}</b> am ${byDate(at, true)}</span>`;
        const out = (n && x.created_at ? line('Eingetragen von', n, x.created_at) : '')
            + (m && x.updated_at && (x.updated_by !== x.created_by || Date.parse(x.updated_at) - Date.parse(x.created_at) > 60000) ? line('Zuletzt geändert von', m, x.updated_at) : '');
        return out ? `<p class="tb-by-full">${out}</p>` : '';
    }
    /* eigene Änderung sofort in der Anzeige nachziehen (gespeichert wird der Stempel vom Server) */
    const touched = x => { if (x && authors.uid) Object.assign(x, { updated_by: authors.uid, updated_at: new Date().toISOString() }); return x; };

    /* ---------- Listen der Reiseseite (Ideenspeicher): Gegend, Schalter, Ziehen ---------- */
    /* Schalter je Gerät (localStorage '1'/'0'); def = Vorgabe, wenn nichts gespeichert ist */
    const pref = (key, def) => { try { const v = localStorage.getItem(key); if (v != null) return v === '1'; } catch (e) {} return def; };
    const setPref = (key, on) => { try { localStorage.setItem(key, on ? '1' : '0'); } catch (e) {} };
    /* Ziehgriffe: Vorgabe wie die Etappen – am Touch-Gerät aus, mit Maus an */
    const listDragOn = () => pref('tb_list_drag', !(window.matchMedia && matchMedia('(pointer: coarse)').matches));
    const listAreaOn = () => pref('tb_list_area', true);
    /* Neue Reihenfolge eines Orts: die gezogenen (sichtbaren) IDs nehmen in neuer Reihenfolge die Plätze ein, die sie vorher hatten */
    function reorderIds(all, moved) {
        const set = new Set(moved), out = all.slice();
        let k = 0;
        all.forEach((id, i) => { if (set.has(id)) out[i] = moved[k++]; });
        return out;
    }
    /* Speichern über RPC travelbase_reorder_items (ein Schritt); fehlt sie noch, einzeln die geänderten Zeilen */
    async function saveOrder(kind, tripId, ids, changed) {
        const { error } = await withTimeout(sb.rpc('travelbase_reorder_items', { p_kind: kind, p_trip_id: tripId, p_ids: ids }), 15000);
        if (!error) return;
        if (!/travelbase_reorder_items|PGRST202|42883/i.test(String(error.message || '') + (error.code || ''))) throw error;
        const table = 'travelbase_ideas';
        for (const [id, sort_order] of changed) {
            const r = await withTimeout(sb.from(table).update({ sort_order }).eq('id', id), 12000);
            if (r.error) throw r.error;
        }
    }
    /* Ziehen am Griff (Maus, Finger): items = sortierbare Zeilen der Gruppe, onDrop(from, to). Optik wie die Etappen (pl-dragging/pl-shift). */
    function dragSort(e, g, items, onDrop) {
        const item = g.closest('li'), from = items.indexOf(item);
        if (from < 0 || items.length < 2) return;
        e.preventDefault();
        const page = y => y + window.scrollY;
        const rects = items.map(x => { const r = x.getBoundingClientRect(); return { top: page(r.top), h: r.height, mid: page(r.top) + r.height / 2 }; });
        const step = from < items.length - 1 ? rects[from + 1].top - rects[from].top : rects[from].top - rects[from - 1].top + rects[from].h - rects[from - 1].h;
        const y0 = page(e.clientY);
        let to = from, lastY = e.clientY, raf = 0;
        item.classList.add('pl-dragging');
        items.forEach(x => { if (x !== item) x.classList.add('pl-shift'); });
        try { g.setPointerCapture(e.pointerId); } catch (err) {}
        const update = () => {
            const dy = page(lastY) - y0, mid = rects[from].mid + dy;
            to = from;
            for (let i = from + 1; i < items.length; i++) if (mid > rects[i].mid) to = i;
            for (let i = from - 1; i >= 0; i--) if (mid < rects[i].mid) to = i;
            item.style.transform = `translateY(${dy}px)`;
            items.forEach((x, i) => {
                if (x === item) return;
                const off = from < to && i > from && i <= to ? -step : from > to && i < from && i >= to ? step : 0;
                x.style.transform = off ? `translateY(${off}px)` : '';
            });
        };
        const edge = () => {
            const m = 70, v = lastY < m ? -(m - lastY) / 4 : lastY > innerHeight - m ? (lastY - innerHeight + m) / 4 : 0;
            if (v) { window.scrollBy(0, v); update(); }
            raf = requestAnimationFrame(edge);
        };
        raf = requestAnimationFrame(edge);
        const move = ev => { lastY = ev.clientY; update(); };
        const end = ev => {
            cancelAnimationFrame(raf);
            g.removeEventListener('pointermove', move);
            g.removeEventListener('pointerup', end);
            g.removeEventListener('pointercancel', end);
            item.classList.remove('pl-dragging');
            items.forEach(x => { x.style.transform = ''; x.classList.remove('pl-shift'); });
            if (ev.type === 'pointerup' && to !== from) onDrop(from, to);
        };
        g.addEventListener('pointermove', move);
        g.addEventListener('pointerup', end);
        g.addEventListener('pointercancel', end);
    }

    /* Farben aus Reisedaten nur als #rgb/#rrggbb(aa) oder var(--…) durchlassen */
    const safeColor = (c, fallback = 'var(--p1)') => /^#[0-9a-f]{3,8}$/i.test(String(c || '').trim()) || /^var\(--[\w-]+\)$/.test(String(c || '').trim()) ? String(c).trim() : fallback;
    const safeUrl = u => /^https?:\/\//i.test(String(u || '').trim()) ? String(u).trim() : '';

    /* In die Zwischenablage (Buchungscode, Befehle); gibt true/false zurück */
    async function copyText(text) {
        try { await navigator.clipboard.writeText(text); return true; }
        catch (e) {
            const ta = Object.assign(document.createElement('textarea'), { value: text });
            ta.style.cssText = 'position:fixed;opacity:0;top:0;left:0';
            document.body.appendChild(ta); ta.select();
            let ok = false; try { ok = document.execCommand('copy'); } catch (x) {}
            ta.remove();
            return ok;
        }
    }

    async function signIn(email, password) {
        if (!sb) throw new Error('Supabase ist noch nicht eingerichtet (shared/config.js).');
        const { error } = await sb.auth.signInWithPassword({ email, password });
        if (error) throw error;
        signedOut = false;
    }

    async function signOut() {
        signedOut = true;
        clearCache();
        if (!sb) return;
        let error = !navigator.onLine;
        if (!error) try { ({ error } = await withTimeout(sb.auth.signOut(), 8000)); } catch (e) { error = e; }
        /* Ohne Netz scheitert das Abmelden am Server: Sitzung auf diesem Gerät selbst entfernen */
        if (error) { try { localStorage.removeItem(sb.auth.storageKey); } catch (e) {} }
    }

    async function resetPassword(email) {
        if (!sb) throw new Error('Supabase ist noch nicht eingerichtet.');
        const redirectTo = location.origin + location.pathname.replace(/[^/]*$/, '');
        const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo });
        if (error) throw error;
    }

    async function updatePassword(password) {
        /* Aus Datenlecks bekannte Passwörter ablehnen (Prüfung im gemeinsamen Konto-Modul) */
        const leaks = window.OverallAccount ? await OverallAccount.pwnedCount(password) : 0;
        if (leaks) throw new Error(OverallAccount.pwnedText(leaks));
        const { error } = await sb.auth.updateUser({ password });
        if (error) throw error;
    }

    /* Backup (nur Admins): alle Tabellen der Reisen, in denen der Benutzer Admin ist, als ein JSON-Objekt.
       Läuft mit dem Login des Admins – die Zugriffsregeln der Datenbank gelten also wie sonst auch. */
    const BACKUP_TABLES = ['travelbase_trips', 'travelbase_trip_sections', 'travelbase_trip_members', 'travelbase_todos', 'travelbase_packlist_items', 'travelbase_expenses', 'travelbase_pack_limits', 'travelbase_ideas'];
    async function exportBackup() {
        const session = await getSession();
        if (!session) throw new Error('Bitte zuerst anmelden.');
        const mine = check(await sb.rpc('travelbase_my_trips'));
        const ids = mine.filter(r => r.role === 'admin').map(r => r.id);
        if (!ids.length) throw new Error('Du bist bei keiner Reise Admin.');
        const tables = {}, errors = {};
        for (const t of BACKUP_TABLES) {
            try {
                const rows = [];
                for (let from = 0; ; from += 1000) {
                    const page = check(await sb.from(t).select('*').in(t === 'travelbase_trips' ? 'id' : 'trip_id', ids).range(from, from + 999));
                    rows.push(...page);
                    if (page.length < 1000) break;
                }
                tables[t] = rows;
            } catch (e) { errors[t] = String(e && (e.message || e)); }
        }
        return { app: 'TravelBase', version: 2, exportedAt: new Date().toISOString(), exportedBy: session.user.email, tables, errors };
    }

    /* ---------- Karten (Leaflet): einheitlich für Reisekarte, Etappen-Karte und Ortsauswahl ----------
       leaflet():  fehlt Leaflet-JS oder -CSS (unpkg langsam/blockiert), dieselbe Datei von jsDelivr nachladen (gleicher SRI-Hash)
       mapSize():  Leaflet misst nur beim Start und bei window.resize. Ein ResizeObserver misst bei jeder Größenänderung
                   des Containers neu (Bereich wird sichtbar, Karte umgehängt, Vollbild) und ruft danach onShow (z. B. Start-Ausschnitt)
       mapTiles(): Kachel-Layer, fehlgeschlagene Kacheln werden bis zu 2× neu geladen statt grau zu bleiben */
    const LEAFLET = { base: 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/', js: 'sha384-cxOPjt7s7Iz04uaHJceBmS+qpjv2JkIHNVcuOrM+YHwZOmJGBXI00mdUXEq65HTH', css: 'sha384-sHL9NAb7lN7rfvG5lfHpm643Xkcjzp4jFvuavGOndn6pjVqS6ny56CAt3nsEVT4H' };
    const leafletCss = () => { const d = document.createElement('div'); d.className = 'leaflet-tile'; d.hidden = true; document.body.appendChild(d); const ok = getComputedStyle(d).position === 'absolute'; d.remove(); return ok; };
    let leafletP = null;
    function leaflet() {
        const jsOk = !!(window.L && window.L.map);
        if (jsOk && leafletCss()) return Promise.resolve(true);
        if (leafletP) return leafletP;
        const add = (tag, attrs, sri) => new Promise(res => {
            const el = Object.assign(document.createElement(tag), attrs);
            el.integrity = sri; el.crossOrigin = 'anonymous';
            el.onload = () => res(true); el.onerror = () => { el.remove(); res(false); };
            document.head.appendChild(el);
        });
        const css = leafletCss() ? Promise.resolve(true) : add('link', { rel: 'stylesheet', href: LEAFLET.base + 'leaflet.css' }, LEAFLET.css);
        const js = jsOk ? Promise.resolve(true) : add('script', { src: LEAFLET.base + 'leaflet.js' }, LEAFLET.js);
        leafletP = withTimeout(Promise.all([css, js]), 10000).catch(() => null).then(() => !!(window.L && window.L.map));
        leafletP.then(ok => { if (!ok) leafletP = null; });
        return leafletP;
    }
    function mapSize(map, onShow) {
        const el = map.getContainer();
        const run = () => {
            if (!el.isConnected || !el.offsetWidth || !el.offsetHeight || !map._mapPane) return;
            map.invalidateSize({ pan: false });
            if (onShow) onShow();
        };
        if (window.ResizeObserver) {
            const ro = new ResizeObserver(() => requestAnimationFrame(run));
            ro.observe(el);
            map.on('unload', () => ro.disconnect());
        }
        requestAnimationFrame(run);
        return run;
    }
    function mapTiles(url, opts) {
        const layer = window.L.tileLayer(url, opts);
        layer.on('tileerror', e => {
            const t = e.tile, n = +(t.dataset.retry || 0);
            if (n >= 2 || navigator.onLine === false) return;
            t.dataset.retry = n + 1;
            /* anderer Fragment-Teil = neuer Ladeversuch; Netz und Service Worker sehen dieselbe Adresse */
            const src = t.src.split('#')[0];
            setTimeout(() => { if (layer._map && t.isConnected) t.src = src + '#r' + (n + 1); }, 1500 * (n + 1));
        });
        return layer;
    }

    /* Deutsche Fehlermeldungen für die häufigsten Fälle */
    function errorText(e) {
        const m = String(e && (e.message || e));
        if (/invalid login credentials/i.test(m)) return 'E-Mail oder Passwort ist falsch.';
        if (/email not confirmed/i.test(m)) return 'Diese E-Mail ist noch nicht bestätigt.';
        if (/password should be at least|weak password/i.test(m)) return 'Das Passwort ist zu kurz oder zu einfach (mind. 8 Zeichen empfohlen).';
        if (/rate limit|too many/i.test(m)) return 'Zu viele Versuche – bitte kurz warten.';
        if ((e && e.code === '42501') || /row-level security|permission denied/i.test(m)) return 'Dafür fehlt dir die Berechtigung.';
        if (isNetErr(e)) return 'Keine Verbindung zum Server. Bist du online?';
        if (/could not find the function|PGRST202/i.test(m)) return 'Diese Funktion ist in der Datenbank noch nicht eingerichtet (SQL-Update für supabase-core fehlt).';
        return m;
    }

    /* ---------- Seite bleibt beim Antippen an ihrer Stelle ----------
       patch(el, html) statt el.innerHTML = html: nur Geändertes wird angefasst, Zeilen (data-row/-id/-icard/-iloc/-g, id) bleiben dieselben Elemente.
       hold(fn): Neuzeichnen; ändert sich darüber etwas an der Höhe, bleibt die angetippte Zeile (bzw. die darüber) genau dort, wo sie war.
       Dazu Absicherung: springt die Seite nach dem Antippen ohne Zutun ganz nach oben (Safari 27, Scroll-Anker), geht es sofort zurück. */
    const nodeKey = n => {
        if (n.nodeType !== 1) return '';
        const d = n.dataset || {}, k = n.id || ['row', 'id', 'icard', 'iloc', 'g'].map(x => d[x] != null ? x + d[x] : '').find(Boolean);
        return k ? [n.nodeName, k, d.pk || d.idea || d.bd || ''].join('|') : '';
    };
    function patchNode(a, b) {
        if (a.nodeType !== 1) { if (a.nodeValue !== b.nodeValue) a.nodeValue = b.nodeValue; return; }
        [...a.attributes].forEach(x => { if (!b.hasAttribute(x.name)) a.removeAttribute(x.name); });
        [...b.attributes].forEach(x => { if (a.getAttribute(x.name) !== x.value) a.setAttribute(x.name, x.value); });
        patchKids(a, b);
        if (a.nodeName === 'INPUT') { if (a.checked !== b.checked) a.checked = b.checked; if (!/^(checkbox|radio|file)$/.test(a.type) && a.value !== b.value) a.value = b.value; }
        else if (a.nodeName === 'SELECT') { if (a.selectedIndex !== b.selectedIndex) a.selectedIndex = b.selectedIndex; }
    }
    function patchKids(a, b) {
        const want = new Set(), keep = new Map();
        [...b.childNodes].forEach(n => { const k = nodeKey(n); if (k) want.add(k); });
        [...a.childNodes].forEach(n => { const k = nodeKey(n); if (k && !want.has(k)) n.remove(); else if (k && !keep.has(k)) keep.set(k, n); });
        let cur = a.firstChild;
        [...b.childNodes].forEach(n => {
            const k = nodeKey(n);
            let m = k ? keep.get(k) : cur && !nodeKey(cur) ? cur : null;
            keep.delete(k);
            /* Formulare mit Notizfeld (Formatleiste, wachsende Höhe) immer frisch */
            if (m && (m.nodeName !== n.nodeName || (m.nodeName === 'FORM' && m.querySelector('textarea')))) { if (m === cur) cur = m.nextSibling; m.remove(); m = null; }
            if (!m) { a.insertBefore(n, cur); return; }
            if (m === cur) cur = m.nextSibling; else a.insertBefore(m, cur);
            patchNode(m, n);
        });
        while (cur) { const n = cur.nextSibling; cur.remove(); cur = n; }
    }
    function patch(el, html) { const t = document.createElement('template'); t.innerHTML = html; patchKids(el, t.content); }

    let tap = null;                                    /* letztes Antippen: Bezugspunkte, Scroll-Stand, Bereich */
    const place = () => location.hash + (document.body.classList.contains('m-home') ? '~' : '');
    const ROW = '[data-row], li[data-id], tr[data-id]', rowBefore = r => { do r = r && r.previousElementSibling; while (r && !r.matches(ROW)); return r; };
    function hold(fn) {
        const on = tap && Date.now() - tap.t < 1500 ? tap : null, before = on && rowBefore(on.row);
        const refs = on ? [on.row, before, on.box].map(r => r && r.isConnected && r.offsetParent ? [r, r.getBoundingClientRect().top] : null) : [];
        const out = fn();
        /* die Zeile selbst, solange sie an ihrem Platz in der Reihenfolge bleibt; sonst (umsortiert, ausgefiltert) die darüber */
        const r = refs.find((x, i) => x && x[0].isConnected && x[0].offsetParent && (i || rowBefore(x[0]) === before));
        const d = r ? Math.round(r[0].getBoundingClientRect().top - r[1]) : 0;
        if (d) (r[0].closest('.act-panel') || window).scrollBy(0, d);
        return out;
    }
    document.addEventListener('click', e => {
        const x = e.target.closest && e.target.closest('.pane, .act-modal, .pl-sheet, .pk-bar, .pk-undo');
        tap = x ? { t: Date.now(), last: window.scrollY, at: place(), row: e.target.closest(ROW), box: e.target.closest('.pk-g, .act-card, #todoList') } : null;
    }, true);
    ['touchstart', 'wheel', 'keydown', 'mousedown'].forEach(ev => window.addEventListener(ev, () => { tap = null; }, { passive: true, capture: true }));
    window.addEventListener('scroll', () => {
        if (!tap) return;
        const y = window.scrollY, jump = y <= 2 && tap.last > 80 && Date.now() - tap.t < 1500 && tap.at === place();
        if (jump) window.scrollTo(0, tap.last); else tap.last = y;
    }, { passive: true });

    window.TB = { sb, configured, withTimeout, cacheGet, cacheSet, isNetErr, getSession, displayName, myTrips, tripMembers, setTripStart, loadTrip, preloadTrips, offlineReady, signIn, signOut, resetPassword, updatePassword, clearCache, errorText, exportBackup,
        hint, appRole, saveSection, saveOwn, watchTrip, notifyUpdate, updateTripCache, createTrip, duplicateTrip, deleteTrip, setTripStatus, renameTrip, setTripFlags, tripUrl, inviteMember, tripSummaries, todoDeadlines, safeHtml, fmt, fmtInline, pref, setPref, listDragOn, listAreaOn, reorderIds, saveOrder, dragSort, safeColor, safeUrl, copyText,
        patch, hold, leaflet, mapSize, mapTiles, loadAuthors, byline, bylineFull, touched,
        onAuth: cb => sb && sb.auth.onAuthStateChange((ev, session) => cb(ev, session)) };
})();
