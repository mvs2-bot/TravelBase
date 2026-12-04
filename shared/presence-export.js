/* TravelBase – Anwesenheit als Bild teilen (window.TBPresenceExport)
   Wird von shared/planner.js erst beim Antippen von „Als Bild teilen“ nachgeladen.
   TBPresenceExport.open({ title, slug, persons, hidden, stages, fmt, fmtY, sheet, hint })
     persons  = TBPlanner.presence() → [{ key, name, color, start, end, days: Map(iso → 'on'|'fl'), icon(iso) }]
     hidden   = Set der in der Tabelle ausgeblendeten Personen (Vorauswahl: nicht angehakt)
     stages   = [{ name, from, to }] Etappen mit Nächten (Band über der Zeitleiste)
   Ansichten: Zeitleiste (quer) · Monat (Kalenderblätter mit Punkten) · Tabelle (wie auf der Seite, hochkant).
   Das Bild entsteht nur im Browser: SVG → Canvas → PNG, nichts geht an einen Server.
   Teilen über das System-Teilen (navigator.share mit Datei), sonst Kopieren in die Zwischenablage, sonst Download.
   Farben stehen hier fest (hell/dunkel wählbar), weil das Bild unabhängig vom aktuellen Theme der Seite ist. */
(function () {
    'use strict';
    const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const ic = n => window.tbIcon ? tbIcon(n) : '';
    const dn = iso => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 864e5;
    const isoOf = d => new Date(d * 864e5).toISOString().slice(0, 10);
    const wd = d => new Date(d * 864e5).getUTCDay();
    const WD = 'So Mo Di Mi Do Fr Sa'.split(' ');
    const MONTHS = 'Januar Februar März April Mai Juni Juli August September Oktober November Dezember'.split(' ');
    const FONT = "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
    const PAL = {
        light: { bg: '#ffffff', ink: '#1c1c1e', mute: '#6c6c70', faint: '#a1a1a6', line: '#e5e5ea', cell: '#f2f2f7', we: '#fff4e5', weTxt: '#b25f00', band: '#e6f0f9', band2: '#eef4fa', bandTxt: '#1f6fb2', onBar: '#ffffff' },
        dark: { bg: '#1c1c1e', ink: '#f2f2f7', mute: '#a1a1a6', faint: '#6c6c70', line: '#38383a', cell: '#2c2c2e', we: '#2b2418', weTxt: '#ffb340', band: '#0d2436', band2: '#132c40', bandTxt: '#6cb4f0', onBar: '#ffffff' }
    };
    const PREF_KEY = 'tb_cal_export';
    const pref = () => { try { return JSON.parse(localStorage.getItem(PREF_KEY) || '{}') || {}; } catch (e) { return {}; } };
    const setPref = o => { try { localStorage.setItem(PREF_KEY, JSON.stringify(o)); } catch (e) { /* egal */ } };

    /* Personenfarbe kann eine CSS-Variable sein (Vorgabe var(--p1)) → echte Farbe für das Bild */
    function realColor(c) {
        if (!/^var\(/.test(String(c))) return c;
        const el = document.createElement('i');
        el.style.color = c; document.body.appendChild(el);
        const v = getComputedStyle(el).color; el.remove();
        return v || '#1f6fb2';
    }
    /* Symbole aus dem Sprite von shared/icons.js in das Bild übernehmen (eigene IDs, damit die Vorschau nichts überschreibt) */
    function defs(used) {
        return [...used].map(n => { const s = document.getElementById('i-' + n); return s ? `<symbol id="pe-${n}" viewBox="0 0 24 24">${s.innerHTML}</symbol>` : ''; }).join('');
    }
    const useIc = (n, x, y, s, c) => `<use href="#pe-${n}" x="${x}" y="${y}" width="${s}" height="${s}" fill="none" stroke="${c}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`;
    const txt = (x, y, s, c, t, a = '') => `<text x="${x}" y="${y}" font-size="${s}" fill="${c}" ${a}>${esc(t)}</text>`;
    const svgWrap = (W, H, C, used, inner) => `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="${esc(FONT)}"><defs>${defs(used)}</defs><rect width="${W}" height="${H}" fill="${C.bg}"/>${inner}</svg>`;

    /* Kopf für alle Ansichten: Reisename, Zeitraum · Tage · Personen */
    function head(o, C, ps, first, last, n, x) {
        return txt(x, 54, 30, C.ink, `${o.title} – Wer ist wann da?`, 'font-weight="700"')
            + txt(x, 86, 17, C.mute, `${o.fmtY(first)} – ${o.fmtY(last)} · ${n} Tage · ${ps.map(p => p.name).join(', ')}`);
    }

    /* ---------- Zeitleiste: eine Zeile je Person, Aufenthalte als Balken mit feinen Tagesstrichen, Reisetage gestrichelt mit Symbol.
       Lange Reisen (> 35 Tage) werden je Kalendermonat in eigene Blöcke untereinander geteilt, damit jeder Tag breit genug bleibt. ---------- */
    function timeline(o, ps, C, withStages) {
        const first = ps.reduce((m, p) => p.start < m ? p.start : m, ps[0].start), last = ps.reduce((m, p) => p.end > m ? p.end : m, ps[0].end);
        const d0 = dn(first), N = dn(last) - d0 + 1, used = new Set();
        /* Blöcke: [Starttag, Endtag] relativ zu d0 */
        const blocks = [];
        if (N <= 35) blocks.push([0, N - 1]);
        else for (let d = 0; d < N;) { const dt = new Date((d0 + d) * 864e5), len = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 0)).getUTCDate(); const e = Math.min(N - 1, d + len - dt.getUTCDate()); blocks.push([d, e]); d = e + 1; }
        const multi = blocks.length > 1, maxLen = Math.max(...blocks.map(([x, y]) => y - x + 1));
        const L = Math.min(260, Math.max(130, 40 + Math.max(...ps.map(p => p.name.length)) * 10));
        const cw = Math.max(30, Math.min(64, (1600 - L - 40) / maxLen)), W = Math.round(L + maxLen * cw + 40), RH = 50, gh = ps.length * RH;
        let y0 = 112, s = head(o, C, ps, first, last, N, 32);
        blocks.forEach(([ba, bb]) => {
            const X = d => L + (d - ba) * cw;
            if (multi) { const dt = new Date((d0 + ba) * 864e5); s += txt(32, y0 + 22, 20, C.ink, `${MONTHS[dt.getUTCMonth()]} ${dt.getUTCFullYear()}`, 'font-weight="700"'); y0 += 38; }
            if (withStages) {
                o.stages.forEach((g, i) => {
                    const a = Math.max(ba, dn(g.from) - d0), b = Math.min(bb + 1, dn(g.to) - d0);
                    if (b <= a) return;
                    const x = X(a) + 1, w = (b - a) * cw - 2;
                    if (w <= 4) return;
                    s += `<rect x="${x}" y="${y0}" width="${w}" height="28" rx="7" fill="${i % 2 ? C.band2 : C.band}"/>`;
                    const max = Math.floor((w - 8) / 7.3);
                    if (max >= 3) s += txt(x + w / 2, y0 + 19, 13, C.bandTxt, g.name.length > max ? g.name.slice(0, max - 1) + '…' : g.name, 'text-anchor="middle" font-weight="600"');
                });
                y0 += 40;
            }
            for (let d = ba; d <= bb; d++) {
                const w = wd(d0 + d), x = X(d), dt = new Date((d0 + d) * 864e5), dom = dt.getUTCDate();
                if (w === 0 || w === 6) s += `<rect x="${x}" y="${y0 - 4}" width="${cw}" height="${gh + 8}" fill="${C.we}"/>`;
                /* Wochenbeginn: feine Linie, hilft beim Zählen */
                if (w === 1 && d > ba) s += `<line x1="${x}" x2="${x}" y1="${y0 - 4}" y2="${y0 + gh + 4}" stroke="${C.line}" stroke-width="1"/>`;
                s += txt(x + cw / 2, y0 + gh + 24, 13, w === 0 || w === 6 ? C.weTxt : C.mute, dom + '.', 'text-anchor="middle"');
                if (cw >= 34) s += txt(x + cw / 2, y0 + gh + 41, 11, C.faint, WD[w], 'text-anchor="middle"');
                if (!multi && (d === 0 || dom === 1)) s += txt(x + 2, y0 + gh + 62, 13, C.ink, MONTHS[dt.getUTCMonth()], 'font-weight="600"');
            }
            ps.forEach((p, i) => {
                const y = y0 + i * RH, c = p.c;
                s += txt(32, y + 30, 17, c, p.name, 'font-weight="600"');
                let run = null;
                const flush = () => {
                    if (!run) return;
                    s += `<rect x="${X(run.a) + 2}" y="${y + 8}" width="${(run.b - run.a + 1) * cw - 4}" height="34" rx="8" fill="${c}"/>`;
                    /* feine Striche zwischen den Tagen, damit jeder Tag zählbar bleibt */
                    for (let d = run.a + 1; d <= run.b; d++) s += `<line x1="${X(d)}" x2="${X(d)}" y1="${y + 14}" y2="${y + 36}" stroke="${C.bg}" stroke-opacity=".45" stroke-width="1.5"/>`;
                    run = null;
                };
                for (let d = ba; d <= bb; d++) {
                    const iso = isoOf(d0 + d), v = p.days.get(iso);
                    if (v === 'on') { if (run && run.b === d - 1) run.b = d; else { flush(); run = { a: d, b: d }; } continue; }
                    flush();
                    if (v !== 'fl') continue;
                    const x = X(d) + 2, w = cw - 4, n = p.icon(iso);
                    s += `<rect x="${x + .75}" y="${y + 8.75}" width="${w - 1.5}" height="32.5" rx="8" fill="${C.bg}" stroke="${c}" stroke-width="1.5" stroke-dasharray="4 3"/>`;
                    used.add(n); const z = Math.min(18, w - 6); s += useIc(n, x + w / 2 - z / 2, y + 25 - z / 2, z, c);
                }
                flush();
            });
            y0 += gh + (cw >= 34 ? 52 : 36) + (multi ? 22 : 26);
        });
        const H = y0 + 40;
        s += txt(32, H - 22, 12, C.faint, 'Gestrichelt = Reisetag (Symbol = Verkehrsmittel)') + txt(W - 32, H - 22, 12, C.faint, 'TravelBase', 'text-anchor="end"');
        return { svg: svgWrap(W, H, C, used, s), W, H };
    }

    /* ---------- Monat: Kalenderblätter, je Tag ein Punkt pro anwesender Person (Ring = Reisetag) ---------- */
    function month(o, ps, C) {
        const first = ps.reduce((m, p) => p.start < m ? p.start : m, ps[0].start), last = ps.reduce((m, p) => p.end > m ? p.end : m, ps[0].end);
        const months = [];
        for (let y = +first.slice(0, 4), mo = +first.slice(5, 7); y * 12 + mo <= +last.slice(0, 4) * 12 + +last.slice(5, 7); mo === 12 ? (y++, mo = 1) : mo++) months.push([y, mo]);
        const cols = Math.min(3, months.length), CW = 64, CH = 62, MW = CW * 7, GAP = 44;
        const rows = Math.ceil(months.length / cols), BH = 40 + 28 + 6 * CH;
        const W = Math.max(760, 64 + cols * MW + (cols - 1) * GAP), x0 = (W - (cols * MW + (cols - 1) * GAP)) / 2;
        const r = ps.length > 6 ? 4 : 6, gap = r * 2 + 4;
        let s = head(o, C, ps, first, last, dn(last) - dn(first) + 1, 32), y0 = 124;
        months.forEach(([y, mo], i) => {
            const bx = x0 + (i % cols) * (MW + GAP), by = y0 + Math.floor(i / cols) * (BH + 24);
            s += txt(bx + MW / 2, by + 24, 20, C.ink, `${MONTHS[mo - 1]} ${y}`, 'text-anchor="middle" font-weight="700"');
            'Mo Di Mi Do Fr Sa So'.split(' ').forEach((w, j) => { s += txt(bx + j * CW + CW / 2, by + 56, 13, j > 4 ? C.weTxt : C.mute, w, 'text-anchor="middle" font-weight="500"'); });
            const f = Date.UTC(y, mo - 1, 1) / 864e5, len = new Date(Date.UTC(y, mo, 0)).getUTCDate(), off = (wd(f) + 6) % 7;
            for (let d = 0; d < len; d++) {
                const k = off + d, cx = bx + (k % 7) * CW, cy = by + 68 + Math.floor(k / 7) * CH, iso = isoOf(f + d);
                const here = ps.filter(p => p.days.has(iso));
                if (here.length) s += `<rect x="${cx + 2}" y="${cy + 2}" width="${CW - 4}" height="${CH - 4}" rx="10" fill="${C.cell}"/>`;
                s += txt(cx + CW / 2, cy + 24, 16, here.length ? C.ink : C.faint, d + 1, `text-anchor="middle"${here.length ? ' font-weight="600"' : ''}`);
                const per = Math.max(1, Math.floor((CW - 8) / gap)), lines = Math.ceil(here.length / per);
                here.forEach((p, j) => {
                    const line = Math.floor(j / per), inLine = Math.min(per, here.length - line * per), px = cx + CW / 2 - (inLine - 1) * gap / 2 + (j % per) * gap, py = cy + 38 + line * gap - (lines - 1) * gap / 2 + (lines > 1 ? 4 : 0);
                    s += p.days.get(iso) === 'fl' ? `<circle cx="${px}" cy="${py}" r="${r - .75}" fill="none" stroke="${p.c}" stroke-width="1.5"/>` : `<circle cx="${px}" cy="${py}" r="${r}" fill="${p.c}"/>`;
                });
            }
        });
        let ly = y0 + rows * (BH + 24) + 10, lx = 32;
        let leg = '';
        ps.forEach(p => { const w = 30 + p.name.length * 9; if (lx + w > W - 32) { lx = 32; ly += 28; } leg += `<circle cx="${lx + 7}" cy="${ly - 5}" r="7" fill="${p.c}"/>` + txt(lx + 20, ly, 15, C.ink, p.name); lx += w + 14; });
        const H = ly + 52;
        s += leg + txt(32, H - 18, 12, C.faint, 'Ring = Reisetag') + txt(W - 32, H - 18, 12, C.faint, 'TravelBase', 'text-anchor="end"');
        return { svg: svgWrap(W, H, C, new Set(), s), W, H };
    }

    /* ---------- Tabelle: wie auf der Seite (Tag · Datum, eine Spalte je Person, Zahl = Tag der eigenen Reise) ---------- */
    function table(o, ps, C) {
        const first = ps.reduce((m, p) => p.start < m ? p.start : m, ps[0].start), last = ps.reduce((m, p) => p.end > m ? p.end : m, ps[0].end);
        const d0 = dn(first), N = dn(last) - d0 + 1, used = new Set();
        const DC = 190, PC = Math.max(110, Math.min(170, 820 / ps.length)), W = Math.max(720, 64 + DC + ps.length * PC), RH = 40;
        const x0 = (W - DC - ps.length * PC) / 2;
        let s = head(o, C, ps, first, last, N, 32), y = 120;
        s += `<rect x="${x0}" y="${y}" width="${DC + ps.length * PC}" height="40" rx="10" fill="${C.cell}"/>` + txt(x0 + 14, y + 26, 14, C.mute, 'Tag', 'font-weight="600"');
        ps.forEach((p, i) => { const max = Math.floor(PC / 9); s += txt(x0 + DC + i * PC + PC / 2, y + 26, 14, p.c, p.name.length > max ? p.name.slice(0, max - 1) + '…' : p.name, 'text-anchor="middle" font-weight="600"'); });
        y += 44;
        for (let d = 0; d < N; d++) {
            const iso = isoOf(d0 + d), w = wd(d0 + d), we = w === 0 || w === 6;
            if (we) s += `<rect x="${x0}" y="${y}" width="${DC + ps.length * PC}" height="${RH}" fill="${C.we}"/>`;
            s += txt(x0 + 14, y + 26, 15, C.ink, `Tag ${d + 1}`, 'font-weight="600"') + txt(x0 + 80, y + 26, 14, we ? C.weTxt : C.mute, o.fmt(iso));
            ps.forEach((p, i) => {
                const v = p.days.get(iso);
                if (!v) return;
                const x = x0 + DC + i * PC + 4, bw = PC - 8, nr = String(dn(iso) - dn(p.start) + 1);
                if (v === 'fl') {
                    const n = p.icon(iso); used.add(n);
                    const tw = 16 + 6 + nr.length * 8.5, tx = x + bw / 2 - tw / 2;
                    s += `<rect x="${x + .75}" y="${y + 4.75}" width="${bw - 1.5}" height="${RH - 9.5}" rx="7" fill="none" stroke="${p.c}" stroke-width="1.5" stroke-dasharray="4 3"/>`
                        + useIc(n, tx, y + RH / 2 - 8, 16, p.c) + txt(tx + 22, y + 26, 14, p.c, nr, 'font-weight="600"');
                } else s += `<rect x="${x}" y="${y + 4}" width="${bw}" height="${RH - 8}" rx="7" fill="${p.c}"/>` + txt(x + bw / 2, y + 26, 14, C.onBar, nr, 'text-anchor="middle" font-weight="600"');
            });
            s += `<line x1="${x0}" x2="${x0 + DC + ps.length * PC}" y1="${y + RH + .5}" y2="${y + RH + .5}" stroke="${C.line}"/>`;
            y += RH;
        }
        const H = y + 50;
        s += txt(32, H - 18, 12, C.faint, 'Zahl = Tag der eigenen Reise · gestrichelt = Reisetag') + txt(W - 32, H - 18, 12, C.faint, 'TravelBase', 'text-anchor="end"');
        return { svg: svgWrap(W, H, C, used, s), W, H };
    }

    /* SVG → PNG (scharf: mind. ~2000 px breit, Canvas-Grenze von iOS ≈ 16 Mio. Pixel beachten) */
    function toPng(img) {
        return new Promise((res, rej) => {
            const im = new Image();
            im.onload = () => {
                let k = Math.max(1, Math.min(3, 2000 / img.W));
                while (img.W * img.H * k * k > 16e6 && k > .5) k -= .25;
                const c = document.createElement('canvas');
                c.width = Math.round(img.W * k); c.height = Math.round(img.H * k);
                const x = c.getContext('2d');
                x.drawImage(im, 0, 0, c.width, c.height);
                c.toBlob(b => b ? res(b) : rej(new Error('PNG')), 'image/png');
            };
            im.onerror = () => rej(new Error('SVG'));
            im.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(img.svg);
        });
    }
    /* Dateiname aus Reise und Einstellungen, z. B. „Thailand-2027_Anwesenheit_Zeitleiste_Etappen_Stefan-Anna_dunkel.png“
       (Umlaute umgeschrieben, nur Buchstaben/Ziffern/-/_; alle Personen = „alle“) */
    const slugPart = t => String(t || '').replace(/[äÄöÖüÜß]/g, c => ({ ä: 'ae', Ä: 'Ae', ö: 'oe', Ö: 'Oe', ü: 'ue', Ü: 'Ue', ß: 'ss' }[c])).normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
        .replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    function fileName(o, ps, v, stages, dark, everyone) {
        const view = { line: 'Zeitleiste', month: 'Monat', table: 'Tabelle' }[v] || 'Zeitleiste';
        const who = everyone || !ps.length ? 'alle' : ps.map(p => slugPart(p.name)).filter(Boolean).join('-');
        return [slugPart(o.title) || slugPart(o.slug) || 'Reise', 'Anwesenheit', view, stages ? 'Etappen' : '', who.slice(0, 80), dark ? 'dunkel' : ''].filter(Boolean).join('_') + '.png';
    }
    function download(blob, name) {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob); a.download = name;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    }

    function open(o) {
        const all = (o.persons || []).map(p => ({ ...p, c: realColor(p.color) }));
        if (!all.length) return;
        const pr = pref(), view = ['line', 'month', 'table'].includes(pr.v) ? pr.v : 'line';
        let name = fileName(o, all, 'line', false, false);
        const probe = typeof File === 'function' ? new File([''], name, { type: 'image/png' }) : null;
        const canShare = !!(probe && navigator.canShare && navigator.share && navigator.canShare({ files: [probe] }));
        const canCopy = !canShare && !!(navigator.clipboard && navigator.clipboard.write && window.ClipboardItem);
        const main = canShare ? 'Teilen' : canCopy ? 'Kopieren' : 'Speichern';
        let blob = null, token = 0;
        const body = `<div class="pe-sec">Personen</div>
            <div class="pe-people">${all.map(p => `<label><i style="background:${esc(p.c)}"></i><span>${esc(p.name)}</span><small>${esc(o.fmt(p.start))} – ${esc(o.fmt(p.end))}</small><input type="checkbox" name="pe-p" value="${esc(p.key)}"${o.hidden && o.hidden.has(p.key) ? '' : ' checked'}></label>`).join('')}</div>
            <div class="pe-sec">Ansicht</div>
            <div class="pe-seg" role="radiogroup" aria-label="Ansicht">${[['line', 'Zeitleiste'], ['month', 'Monat'], ['table', 'Tabelle']].map(([v, l]) => `<label><input type="radio" name="pe-v" value="${v}"${v === view ? ' checked' : ''}>${l}</label>`).join('')}</div>
            <div class="pe-opts"><label class="pe-st"><input type="checkbox" name="pe-st"${pr.stages === false ? '' : ' checked'}>Etappen anzeigen</label><label><input type="checkbox" name="pe-dark"${pr.dark ? ' checked' : ''}>Dunkel</label></div>
            <div class="pe-sec">Vorschau</div>
            <div class="pe-prev" aria-live="polite"></div>`;
        const extra = main !== 'Speichern' ? `<button type="button" class="btn-action pe-save">${ic('download')}Speichern</button>` : '';
        const f = o.sheet({
            title: 'Als Bild teilen', body, extra, submit: main,
            done: () => {
                if (!blob) return false;
                if (canShare) {
                    const file = new File([blob], name, { type: 'image/png' });
                    return navigator.share({ files: [file], title: `${o.title} – Anwesenheit` }).then(() => true, e => { if (e && e.name !== 'AbortError') { download(blob, name); return true; } return false; });
                }
                if (canCopy) return navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]).then(() => { o.hint('Bild kopiert', 'copy'); return true; }, () => { download(blob, name); o.hint('Bild gespeichert', 'download'); return true; });
                download(blob, name); o.hint('Bild gespeichert', 'download');
                return true;
            }
        });
        const prev = f.querySelector('.pe-prev'), save = f.querySelector('.pl-save'), save2 = f.querySelector('.pe-save');
        if (save) save.innerHTML = ic(canShare ? 'external' : canCopy ? 'copy' : 'download') + main;
        const busy = on => { [save, save2].forEach(b => { if (b) b.disabled = on; }); };
        if (save2) save2.onclick = () => { if (blob) { download(blob, name); o.hint('Bild gespeichert', 'download'); } };
        async function update() {
            const keys = [...f.querySelectorAll('[name="pe-p"]:checked')].map(x => x.value);
            const v = (f.querySelector('[name="pe-v"]:checked') || {}).value || 'line', st = f.querySelector('[name="pe-st"]').checked, dark = f.querySelector('[name="pe-dark"]').checked;
            setPref({ v, stages: st, dark });
            f.querySelector('.pe-st').hidden = v !== 'line' || !(o.stages || []).length;
            const ps = all.filter(p => keys.includes(p.key)), my = ++token;
            name = fileName(o, ps, v, v === 'line' && st && (o.stages || []).length, dark, ps.length === all.length);
            blob = null; busy(true);
            if (!ps.length) { prev.innerHTML = '<p class="note" style="padding:12px">Mindestens eine Person auswählen.</p>'; return; }
            const C = PAL[dark ? 'dark' : 'light'];
            const img = v === 'month' ? month(o, ps, C) : v === 'table' ? table(o, ps, C) : timeline(o, ps, C, st);
            prev.classList.toggle('tall', img.H > img.W);
            prev.innerHTML = img.svg;
            try { const b = await toPng(img); if (my === token) { blob = b; busy(false); } }
            catch (e) { if (my === token) prev.insertAdjacentHTML('beforeend', '<p class="note" style="padding:12px">Bild konnte nicht erzeugt werden.</p>'); }
        }
        f.querySelector('.pl-body').addEventListener('change', update);
        update();
    }
    window.TBPresenceExport = { open };
})();
