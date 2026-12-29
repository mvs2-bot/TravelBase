/* TravelBase – Packliste exportieren (window.TBPackExport)
   Wird von shared/packlist.js erst beim Antippen von „Exportieren“ (Menü „⋯“) nachgeladen.
   TBPackExport.open(d)   d = TBPack.exportData(): { title, slug, cur, people, items, limits, fn: { prepOf, rough, maybe, worn, wt }, LOCS, PREP, v3, hint }
   Auswahl: Personen · Inhalt (Kennzahlen, Diagramme Kategorien/Packorte/Schwerste, Packliste, Einkaufsliste) · Einträge (alle/offen/eingepackt) ·
   Gruppieren (Kategorie/Packort/Person) · Kästchen/Gewichte · Farbe/Schwarz-Weiß · Datei PDF · Bild · CSV · Text; gemerkt in localStorage['tb_pack_export'].
   Aufbau: pages() verteilt Kennzahlen und Diagramme über die volle Breite, die Listen in zwei Spalten auf beliebig viele A4-Seiten (SVG in Punkt).
   PDF = je Seite ein JPEG (≈ 216 dpi) im selbst geschriebenen PDF, Bild = alle Seiten untereinander als PNG, Drucken = SVG (Vektor).
   Gewichte in Diagrammen wie im Überblick der Packliste: alles auf der Liste außer „Unsicher“. Alles entsteht nur im Browser. */
(function () {
    'use strict';
    const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const ic = n => window.tbIcon ? tbIcon(n) : '';
    const FONT = "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
    /* A4 hoch in Punkt */
    const W = 595.28, H = 841.89, M = 32, CW = W - 2 * M, GAP = 16, TOP = M + 40, BOTTOM = H - M - 14;
    const PAL = {
        color: { ink: '#1c1c1e', mute: '#5b5b60', line: '#dcdce1', accent: '#1f6fb2', well: '#f2f2f5', bar: '#1f6fb2', warn: '#b25f00', ok: '#1e7d3a' },
        bw: { ink: '#000000', mute: '#333333', line: '#b5b5b5', accent: '#000000', well: '#efefef', bar: '#3a3a3a', warn: '#000000', ok: '#000000' }
    };
    /* Kategorien: feste Reihenfolge (geprüfte Palette), ab der 9. Kategorie „Weitere“ */
    const SER = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'], OTHER = '#a3a3aa';
    /* Packorte: ein Farbton von dunkel nach hell, „Am Körper“ grau */
    const LOCC = { color: ['#1f6fb2', '#6ea5d3', '#b5d2ea', '#b8b8be'], bw: ['#222222', '#6a6a6a', '#a8a8a8', '#d6d6d6'] };
    const PARTS = [['sum', 'Kennzahlen'], ['cat', 'Diagramm Kategorien'], ['loc', 'Diagramm Packorte'], ['top', 'Schwerste Gegenstände'], ['list', 'Packliste'], ['buy', 'Einkaufsliste']];
    const OPTS = [['chk', 'Kästchen zum Abhaken'], ['wgt', 'Gewichte in der Liste']];
    const PREF_KEY = 'tb_pack_export';
    const pref = () => { try { return JSON.parse(localStorage.getItem(PREF_KEY) || '{}') || {}; } catch (e) { return {}; } };
    const setPref = o => { try { localStorage.setItem(PREF_KEY, JSON.stringify(o)); } catch (e) { /* egal */ } };
    const kg = g => `${((+g || 0) / 1000).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} kg`;
    const gw = g => g >= 1000 ? kg(g) : `${Math.round(g)} g`;
    const abc = (a, b) => String(a || '').localeCompare(String(b || ''), 'de', { sensitivity: 'base', numeric: true });
    const today = () => { const K = window.TBPlanner && TBPlanner._k, d = new Date(), iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; return K && K.fmtY ? K.fmtY(iso) : d.toLocaleDateString('de-DE'); };

    /* ---------- Text und Formen ---------- */
    const cx = document.createElement('canvas').getContext('2d');
    const width = (t, s, b) => { cx.font = `${b || 400} 100px ${FONT}`; return cx.measureText(t).width * s / 100; };
    const cut = (t, s, b, max) => {
        t = String(t ?? '');
        if (width(t, s, b) <= max) return t;
        let a = 0, z = t.length;
        while (a < z) { const m = Math.ceil((a + z) / 2); if (width(t.slice(0, m).trimEnd() + '…', s, b) <= max) a = m; else z = m - 1; }
        return a ? t.slice(0, a).trimEnd() + '…' : '';
    };
    const n1 = v => Math.round(v * 100) / 100;
    const txt = (x, y, s, c, t, b, a = '') => t !== '' && t != null ? `<text x="${n1(x)}" y="${n1(y)}" font-size="${n1(s)}" fill="${c}"${b ? ` font-weight="${b}"` : ''} ${a}>${esc(t)}</text>` : '';
    const rect = (x, y, w, h, c, r = 0, a = '') => w > 0 && h > 0 ? `<rect x="${n1(x)}" y="${n1(y)}" width="${n1(w)}" height="${n1(h)}" rx="${r}" fill="${c}" ${a}/>` : '';
    const line = (x1, y1, x2, y2, c, w = .5, a = '') => `<line x1="${n1(x1)}" y1="${n1(y1)}" x2="${n1(x2)}" y2="${n1(y2)}" stroke="${c}" stroke-width="${w}" ${a}/>`;
    const icon = (n, x, y, s, c) => `<use href="#pe-${n}" x="${n1(x)}" y="${n1(y)}" width="${n1(s)}" height="${n1(s)}" fill="none" stroke="${c}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`;
    const defs = used => [...used].map(n => { const s = document.getElementById('i-' + n); return s ? `<symbol id="pe-${n}" viewBox="0 0 24 24">${s.innerHTML}</symbol>` : ''; }).join('');
    const box = (x, y, s, C, on) => `<rect x="${n1(x)}" y="${n1(y)}" width="${n1(s)}" height="${n1(s)}" rx="1.6" fill="none" stroke="${C.mute}" stroke-width=".7"/>` + (on ? `<path d="M${n1(x + s * .2)} ${n1(y + s * .52)}l${n1(s * .22)} ${n1(s * .22)}l${n1(s * .4)} ${n1(-s * .5)}" fill="none" stroke="${C.ink}" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round"/>` : '');
    /* Personenfarbe aus CSS-Variablen in echte Farbe auflösen */
    function realColor(c) {
        if (!c || !/var\(/.test(String(c))) return c || '#1f6fb2';
        const el = document.createElement('i'); el.style.color = c; document.body.appendChild(el);
        const v = getComputedStyle(el).color; el.remove(); return v || '#1f6fb2';
    }

    /* ---------- Daten ---------- */
    function collect(d, sel, st) {
        const f = d.fn, ps = d.people.filter(p => sel.has(p.key)), all = d.items.filter(i => sel.has(i.person));
        const list = all.filter(i => st === 'open' ? !i.packed : st === 'packed' ? !!i.packed : true);
        const plan = all.filter(i => !f.maybe(i)), sum = l => l.reduce((s, i) => s + f.wt(i), 0);
        const stat = l => { const p = l.filter(i => !f.maybe(i)); return { n: l.length, packed: l.filter(i => i.packed).length, plan: sum(p), body: sum(p.filter(f.worn)), rough: sum(p.filter(f.rough)), buy: l.filter(i => f.prepOf(i) === 'buy').length, bought: l.filter(i => f.prepOf(i) === 'bought').length, mayN: l.filter(f.maybe).length, may: sum(l.filter(f.maybe)) }; };
        return { ps, all, list, plan, sum, stat, multi: ps.length > 1, pn: k => { const p = d.people.find(x => x.key === k); return p ? p.name || k : k; } };
    }
    const groupKey = (i, grp, D) => grp === 'loc' ? i.loc || 'Ohne Packort' : grp === 'who' ? D.pn(i.person) : i.cat || 'Ohne Kategorie';
    function groups(list, grp, D, d) {
        const m = new Map();
        list.forEach(i => { const k = groupKey(i, grp, D); if (!m.has(k)) m.set(k, []); m.get(k).push(i); });
        const order = grp === 'loc' ? d.LOCS : grp === 'who' ? D.ps.map(p => p.name || p.key) : null;
        return [...m.entries()].sort((a, b) => order ? (order.indexOf(a[0]) + 1 || 99) - (order.indexOf(b[0]) + 1 || 99) || abc(a[0], b[0]) : abc(a[0], b[0]))
            .map(([k, l]) => [k, l.sort((a, b) => abc(a.name, b.name))]);
    }
    /* Kennzeichen einer Zeile (Text), gleich für PDF und Text-Export */
    function marks(i, d, D, grp, buy) {
        const f = d.fn, m = [];
        if (D.multi && grp !== 'who') m.push(D.pn(i.person));
        if (grp !== 'loc' && i.loc) m.push(i.loc);
        if (i.shared) m.push('gemeinsam');
        if (f.maybe(i)) m.push('unsicher');
        if (!buy && f.prepOf(i) === 'buy') m.push('besorgen');
        return m;
    }

    /* ---------- Seiten ---------- */
    function pages(d, D, o, C, bw) {
        const f = d.fn, used = new Set(), out = [];
        let s = '', y = TOP;
        const newPage = () => { out.push(s); s = ''; y = TOP; };
        const head = (t, i, x, yy, w) => { used.add(i); return icon(i, x, yy - 1, 12, C.accent) + txt(x + 17, yy + 9, 10.5, C.accent, t, 700) + line(x, yy + 15, x + w, yy + 15, C.line, .6); };
        /* Block über die ganze Breite; passt er nicht mehr, neue Seite */
        const block = (h, title, i, draw) => { h += 24; if (y + h > BOTTOM && y > TOP) newPage(); s += head(title, i, M, y, CW) + draw(y + 24); y += h + GAP; };
        const legend = (items, x, yy) => { let lx = x; return items.map(([c, t]) => { const w = width(t, 7.5) + 18; if (lx + w > M + CW) { lx = x; yy += 12; } const r = rect(lx, yy - 6.5, 8, 8, c, 2) + txt(lx + 11, yy, 7.5, C.mute, t); lx += w; return r; }).join(''); };
        const locCol = l => LOCC[bw ? 'bw' : 'color'][d.LOCS.indexOf(l)] || OTHER;

        if (o.sum) {
            const T = D.stat(D.all), tiles = [
                ['Gegenstände', String(T.n), T.mayN ? `davon ${T.mayN} unsicher` : ''],
                ['Eingepackt', `${T.packed} / ${T.n}`, T.n ? `${Math.round(T.packed / T.n * 100)} %` : ''],
                ['Gewicht gesamt', kg(T.plan), T.rough ? `≈ ${kg(T.rough)} geschätzt` : 'alles gewogen'],
                ['Im Gepäck', kg(T.plan - T.body), `am Körper ${kg(T.body)}`],
                ['Zu besorgen', String(T.buy), T.bought ? `${T.bought} schon gekauft` : '']];
            const rows = D.multi ? D.ps.length : 0, th = 50, rh = 15;
            block(th + (rows ? 16 + rh * (rows + 1) : 0), 'Überblick', 'pie', yy => {
                const tw = (CW - 4 * 8) / 5;
                let r = tiles.map(([l, v, sub], k) => {
                    const x = M + k * (tw + 8);
                    return rect(x, yy, tw, th, C.well, 6) + txt(x + 8, yy + 13, 7.5, C.mute, l) + txt(x + 8, yy + 30, 14, C.ink, v, 700) + txt(x + 8, yy + 43, 7, C.mute, cut(sub, 7, 400, tw - 14))
                        + (k === 1 && T.n ? rect(x + tw - 40, yy + 24, 32, 4, C.line, 2) + rect(x + tw - 40, yy + 24, 32 * T.packed / T.n, 4, C.ok, 2) : '');
                }).join('');
                if (rows) {
                    /* Tabelle je Person */
                    const cols = [['Person', 0, 'start'], ['Gegenst.', 190, 'end'], ['Eingepackt', 260, 'end'], ['Gepäck', 340, 'end'], ['Am Körper', 410, 'end'], ['Gesamt', 480, 'end'], ['Besorgen', CW, 'end']];
                    let ty = yy + th + 16;
                    r += cols.map(([t, x, a]) => txt(M + x, ty + 9, 7.5, C.mute, t, 600, `text-anchor="${a}"`)).join('') + line(M, ty + 12.5, M + CW, ty + 12.5, C.line, .6);
                    D.ps.forEach(p => {
                        ty += rh; const t = D.stat(D.all.filter(i => i.person === p.key)), v = [null, String(t.n), `${t.packed} (${t.n ? Math.round(t.packed / t.n * 100) : 0} %)`, kg(t.plan - t.body), kg(t.body), kg(t.plan), String(t.buy)];
                        r += (bw ? '' : `<circle cx="${n1(M + 4)}" cy="${n1(ty + 6)}" r="3.5" fill="${esc(realColor(p.color))}"/>`) + txt(M + (bw ? 0 : 12), ty + 9, 8.5, C.ink, cut(p.name || p.key, 8.5, 600, 170), 600)
                            + cols.slice(1).map(([, x, a], k) => txt(M + x, ty + 9, 8.5, C.ink, v[k + 1], k === 4 ? 700 : 400, `text-anchor="${a}"`)).join('') + line(M, ty + 12.5, M + CW, ty + 12.5, C.line, .4);
                    });
                }
                return r;
            });
        }

        if (o.cat) {
            const cats = {}; D.plan.forEach(i => { const k = i.cat || 'Ohne Kategorie'; cats[k] = (cats[k] || 0) + f.wt(i); });
            let l = Object.entries(cats).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]);
            const total = l.reduce((s2, x) => s2 + x[1], 0);
            if (l.length) {
                if (!bw && l.length > SER.length) { const rest = l.slice(SER.length - 1); l = l.slice(0, SER.length - 1).concat([[`Weitere (${rest.length})`, rest.reduce((t, x) => t + x[1], 0)]]); }
                const rh = 15, R = 54, h = Math.max(bw ? 0 : 2 * R + 8, l.length * rh + 4);
                block(h, 'Gewicht je Kategorie', 'tag', yy => {
                    let r = '', a0 = -Math.PI / 2;
                    const lx = bw ? M : M + 2 * R + 30, lw = M + CW - lx, maxG = Math.max(...l.map(x => x[1])), bx = lx + 150, bwid = lw - 150 - 92;
                    if (!bw) {
                        const ccx = M + R + 4, ccy = yy + R + 2, ri = R * .58;
                        l.forEach(([, g], k) => {
                            const a1 = a0 + g / total * 2 * Math.PI, big = a1 - a0 > Math.PI ? 1 : 0, c = k >= SER.length - 1 && l[k][0].startsWith('Weitere') ? OTHER : SER[k];
                            const p = (rr, a) => `${n1(ccx + rr * Math.cos(a))} ${n1(ccy + rr * Math.sin(a))}`;
                            r += l.length === 1 ? `<circle cx="${n1(ccx)}" cy="${n1(ccy)}" r="${n1((R + ri) / 2)}" fill="none" stroke="${c}" stroke-width="${n1(R - ri)}"/>`
                                : `<path d="M${p(R, a0)}A${R} ${R} 0 ${big} 1 ${p(R, a1)}L${p(ri, a1)}A${n1(ri)} ${n1(ri)} 0 ${big} 0 ${p(ri, a0)}Z" fill="${c}" stroke="#fff" stroke-width="1.2"/>`;
                            a0 = a1;
                        });
                        r += txt(ccx, ccy + 1, 11, C.ink, kg(total), 700, 'text-anchor="middle"') + txt(ccx, ccy + 11, 7, C.mute, 'gesamt', 400, 'text-anchor="middle"');
                    }
                    l.forEach(([name, g], k) => {
                        const ty = yy + k * rh, c = bw ? C.bar : name.startsWith('Weitere') ? OTHER : SER[k];
                        r += (bw ? '' : rect(lx, ty + 2, 8, 8, c, 2)) + txt(lx + (bw ? 0 : 13), ty + 9, 8.5, C.ink, cut(name, 8.5, 400, 135 - (bw ? 0 : 13)))
                            + rect(bx, ty + 3, Math.max(1.5, bwid * g / maxG), 6, c, 2)
                            + txt(M + CW - 34, ty + 9, 8.5, C.ink, kg(g), 600, 'text-anchor="end"') + txt(M + CW, ty + 9, 8, C.mute, `${Math.round(g / total * 100)} %`, 400, 'text-anchor="end"');
                    });
                    return r;
                });
            }
        }

        if (o.loc && D.plan.length) {
            const per = D.ps.map(p => { const l = D.plan.filter(i => i.person === p.key), by = {}; l.forEach(i => { by[i.loc] = (by[i.loc] || 0) + f.wt(i); }); return { p, by, t: D.sum(l), lim: d.limits[p.key] || {} }; }).filter(x => x.t > 0);
            const locs = d.LOCS.filter(l => per.some(x => x.by[l])).concat([...new Set(D.plan.map(i => i.loc))].filter(l => l && !d.LOCS.includes(l)));
            if (per.length === 1) {
                /* eine Person: Balken je Packort mit Gepäcklimit */
                const x0 = per[0], rh = 18, mx = Math.max(...locs.map(l => Math.max(x0.by[l] || 0, x0.lim[l] || 0)), 1), bx = M + 110, bwid = CW - 110 - 120;
                const lims = locs.some(l => x0.lim[l] > 0);
                block(locs.length * rh + (lims ? 14 : 0), 'Gewicht je Packort', 'scale', yy => locs.map((l, k) => {
                    const ty = yy + k * rh, g = x0.by[l] || 0, lim = x0.lim[l] || 0, over = lim && g > lim, c = locCol(l);
                    return txt(M, ty + 10, 8.5, C.ink, cut(l, 8.5, 400, 104)) + rect(bx, ty + 3, bwid, 9, C.well, 2) + rect(bx, ty + 3, Math.max(1.5, bwid * g / mx), 9, c, 2)
                        + (lim ? line(bx + bwid * lim / mx, ty, bx + bwid * lim / mx, ty + 15, C.ink, 1.2) : '')
                        + txt(M + CW, ty + 10, 8.5, over ? C.warn : C.ink, lim ? `${kg(g)} / ${kg(lim)}${over ? ' – zu schwer' : ''}` : kg(g), 600, 'text-anchor="end"');
                }).join('') + (lims ? txt(bx, yy + locs.length * rh + 8, 7, C.mute, 'Senkrechter Strich = Gepäcklimit. Gezählt wird alles auf der Liste außer „Unsicher“.') : ''));
            } else if (per.length) {
                /* mehrere Personen: gestapelter Balken je Person */
                const rh = 22, mx = Math.max(...per.map(x => x.t)), bx = M + 110, bwid = CW - 110 - 62;
                const warn = per.map(x => locs.filter(l => x.lim[l] > 0 && (x.by[l] || 0) > x.lim[l]).map(l => `${x.p.name || x.p.key}: ${l} ${kg(x.by[l] - x.lim[l])} zu schwer`)).flat();
                block(per.length * rh + 14 + (warn.length ? 12 : 0), 'Gewicht je Person und Packort', 'scale', yy => {
                    let r = per.map((x, k) => {
                        const ty = yy + k * rh; let bxx = bx;
                        return txt(M, ty + 11, 8.5, C.ink, cut(x.p.name || x.p.key, 8.5, 600, 104), 600) + locs.map(l => { const w = bwid * (x.by[l] || 0) / mx; const q = rect(bxx, ty + 3, Math.max(0, w - 1), 11, locCol(l), 2); bxx += w; return q; }).join('')
                            + txt(M + CW, ty + 11, 8.5, C.ink, kg(x.t), 600, 'text-anchor="end"');
                    }).join('');
                    r += legend(locs.map(l => [locCol(l), `${l} ${kg(per.reduce((t, x) => t + (x.by[l] || 0), 0))}`]), bx, yy + per.length * rh + 8);
                    if (warn.length) r += txt(bx, yy + per.length * rh + 21, 7.5, C.warn, cut('Gepäcklimit: ' + warn.join(' · '), 7.5, 600, CW - 110), 600);
                    return r;
                });
            }
        }

        if (o.top && D.plan.length) {
            const l = D.plan.filter(i => f.wt(i) > 0).sort((a, b) => f.wt(b) - f.wt(a)).slice(0, 10), rh = 15;
            if (l.length) block(l.length * rh, 'Die schwersten Gegenstände', 'backpack', yy => {
                const mx = f.wt(l[0]), bx = M + 200, bwid = CW - 200 - 62;
                return l.map((i, k) => {
                    const ty = yy + k * rh, nm = `${(+i.qty || 1) > 1 ? (+i.qty) + '× ' : ''}${i.name}`, sub = D.multi ? D.pn(i.person) : i.cat || '';
                    return txt(M, ty + 9, 8.5, C.ink, cut(nm, 8.5, 400, 120)) + txt(M + 124, ty + 9, 7.5, C.mute, cut(sub, 7.5, 400, 72))
                        + rect(bx, ty + 3, Math.max(1.5, bwid * f.wt(i) / mx), 7, C.bar, 2) + txt(M + CW, ty + 9, 8.5, C.ink, (f.rough(i) ? '≈ ' : '') + gw(f.wt(i)), 600, 'text-anchor="end"');
                }).join('');
            });
        }

        /* Listen in zwei Spalten, Gruppenkopf wandert mit (in neuer Spalte „Forts.“) */
        const colW = (CW - GAP) / 2, RH = 13.4, HH = 19;
        function flow(title, i, rows) {
            if (!rows.length) return;
            if (y + 24 + HH + 3 * RH > BOTTOM && y > TOP) newPage();
            used.add(i); s += head(title, i, M, y, CW); y += 26;
            let col = 0, cy = y, top = y, low = y, grp = null;
            const next = () => { if (col === 0) { col = 1; cy = top; } else { newPage(); col = 0; top = cy = low = y; } };
            rows.forEach((r, k) => {
                const h = r.head ? HH : RH;
                if (r.head && cy + HH + RH > BOTTOM) next();
                else if (!r.head && cy + h > BOTTOM) { next(); if (grp) { s += rowSvg({ ...grp, cont: true }, M + col * (colW + GAP), cy); cy += HH; } }
                if (r.head) grp = r;
                s += rowSvg(r, M + col * (colW + GAP), cy); cy += h; low = Math.max(low, cy);
                if (k === rows.length - 1) y = (col ? Math.max(low, cy) : cy) + GAP;
            });
        }
        function rowSvg(r, x, yy) {
            if (r.head) return rect(x, yy + 3, colW, 14, C.well, 3) + txt(x + 6, yy + 13, 8.5, C.ink, cut(r.t + (r.cont ? ' (Forts.)' : ''), 8.5, 700, colW - 100), 700) + txt(x + colW - 6, yy + 13, 7.5, C.mute, r.r, 400, 'text-anchor="end"');
            const bx = o.chk ? 13 : 0, right = r.w ? width(r.w, 8, 600) + 6 : 0, it = r.i;
            const nm = `${(+it.qty || 1) > 1 ? (+it.qty) + '× ' : ''}${it.name}`, avail = colW - bx - right - 4;
            const nmT = cut(nm, 8.5, 400, avail), sub = r.m.join(' · '), subT = nmT === nm && sub ? cut(sub, 7, 400, avail - width(nm, 8.5) - 6) : '';
            const done = r.done && !o.chk;
            return (o.chk ? box(x + 2, yy + 2.5, 8, C, r.done) : '') + txt(x + bx + 2, yy + 9.5, 8.5, done ? C.mute : C.ink, nmT, 400, done ? 'text-decoration="line-through"' : '')
                + (subT ? txt(x + bx + 2 + width(nmT, 8.5) + 5, yy + 9.5, 7, C.mute, subT) : '')
                + (r.w ? txt(x + colW - 2, yy + 9.5, 8, C.ink, r.w, 600, 'text-anchor="end"') : '') + line(x + bx, yy + RH - .5, x + colW, yy + RH - .5, C.line, .3);
        }
        const rowsOf = (list, grp, packedDone) => groups(list, grp, D, d).flatMap(([k, l]) => {
            const g = D.sum(l.filter(i => !f.maybe(i)));
            return [{ head: true, t: k, r: `${l.length}${o.wgt && g ? ' · ' + kg(g) : ''}` }].concat(l.map(i => ({ i, m: marks(i, d, D, grp, !packedDone), w: o.wgt && f.wt(i) ? (f.rough(i) ? '≈ ' : '') + gw(f.wt(i)) : '', done: packedDone ? !!i.packed : f.prepOf(i) === 'bought' })));
        });
        if (o.list) flow(o.stLabel ? `Packliste – ${o.stLabel}` : 'Packliste', 'list', rowsOf(D.list, o.grp, true));
        if (o.buy) flow('Einkaufsliste', 'checkCircle', rowsOf(D.all.filter(i => f.prepOf(i) === 'buy'), D.multi ? 'who' : 'cat', false));
        if (s || !out.length) out.push(s);

        /* Kopf und Fuß auf jeder Seite */
        const who = D.ps.map(p => p.name || p.key).join(', ');
        used.add('backpack');
        return out.map((body, k) => `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="${esc(FONT)}"><defs>${defs(used)}</defs><rect width="${W}" height="${H}" fill="#fff"/>`
            + icon('backpack', M, M - 2, 17, C.accent) + txt(M + 23, M + 12, 15, C.ink, cut(`Packliste · ${o.title}`, 15, 700, CW - 200), 700)
            + txt(M + CW, M + 4, 8, C.mute, cut(who, 8, 400, 190), 400, 'text-anchor="end"') + txt(M + CW, M + 15, 8, C.mute, `Stand ${today()}`, 400, 'text-anchor="end"')
            + line(M, M + 22, M + CW, M + 22, C.ink, .8) + body
            + txt(M, H - M + 6, 7, C.mute, 'TravelBase') + txt(M + CW, H - M + 6, 7, C.mute, `Seite ${k + 1} von ${out.length}`, 400, 'text-anchor="end"') + '</svg>');
    }

    /* ---------- CSV und Text ---------- */
    function csv(d, D) {
        const f = d.fn, c = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
        let out = (D.multi ? 'Person;' : '') + 'Kategorie;Gegenstand;Anzahl;Gewicht / Stk. (g);Gesamtgewicht (g);' + (d.v3 ? 'Gewicht geschätzt;Vorbereitung;Unsicher;' : '') + 'Gewichtstyp;Packort;Gemeinsam;Gepackt\n';
        D.list.forEach(i => { out += [...(D.multi ? [c(D.pn(i.person))] : []), c(i.cat), c(i.name), +i.qty || 1, +i.weight || 0, f.wt(i),
            ...(d.v3 ? [f.rough(i) ? 'Ja' : 'Nein', d.PREP[f.prepOf(i)], i.maybe ? 'Ja' : 'Nein'] : []), c(i.type), c(i.loc), i.shared ? 'Ja' : 'Nein', i.packed ? 'Ja' : 'Nein'].join(';') + '\n'; });
        return out;
    }
    function text(d, D, o) {
        const f = d.fn, T = D.stat(D.all), mk = done => o.chk ? (done ? '☑ ' : '☐ ') : '- ';
        let out = `Packliste · ${o.title}${D.ps.length ? ' · ' + D.ps.map(p => p.name || p.key).join(', ') : ''}\nStand ${today()} · ${T.packed}/${T.n} eingepackt · ${kg(T.plan)}\n`;
        const part = (title, l, grp, packedDone) => {
            if (!l.length) return;
            out += `\n${title.toUpperCase()}\n`;
            groups(l, grp, D, d).forEach(([k, g]) => {
                const w = D.sum(g.filter(i => !f.maybe(i)));
                out += `\n${k} (${g.length}${o.wgt && w ? ' · ' + kg(w) : ''})\n`;
                g.forEach(i => { const m = marks(i, d, D, grp, !packedDone); out += `${mk(packedDone ? i.packed : f.prepOf(i) === 'bought')}${(+i.qty || 1) > 1 ? (+i.qty) + '× ' : ''}${i.name}${o.wgt && f.wt(i) ? ` – ${f.rough(i) ? '≈ ' : ''}${gw(f.wt(i))}` : ''}${m.length ? ` (${m.join(', ')})` : ''}\n`; });
            });
        };
        if (o.list) part(o.stLabel ? `Packliste – ${o.stLabel}` : 'Packliste', D.list, o.grp, true);
        if (o.buy) part('Einkaufsliste', D.all.filter(i => f.prepOf(i) === 'buy'), D.multi ? 'who' : 'cat', false);
        return out;
    }

    /* ---------- Ausgabe ---------- */
    const img = svg => new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error('SVG')); im.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); });
    const canvasBlob = (c, type) => new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('Bild')), type, .92));
    /* Bild: alle Seiten untereinander; höchstens ≈ 16 Mio. Bildpunkte (Grenze von iOS) */
    async function toPng(svgs) {
        const sc = Math.min(2.5, Math.sqrt(16e6 / (W * H * svgs.length))), w = Math.round(W * sc), h = Math.round(H * sc);
        const c = document.createElement('canvas'); c.width = w; c.height = h * svgs.length;
        const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
        for (let k = 0; k < svgs.length; k++) { x.drawImage(await img(svgs[k]), 0, k * h, w, h); if (k) { x.fillStyle = '#d0d0d5'; x.fillRect(0, k * h, w, Math.max(2, sc)); } }
        return canvasBlob(c, 'image/png');
    }
    /* PDF: je Seite ein JPEG (3 × Punkt ≈ 216 dpi) */
    async function toPdf(svgs, title) {
        const PW = Math.round(W * 3), PH = Math.round(H * 3), enc = new TextEncoder(), parts = [], at = [];
        const c = document.createElement('canvas'); c.width = PW; c.height = PH;
        const x = c.getContext('2d'), jpgs = [];
        for (const s of svgs) { x.fillStyle = '#fff'; x.fillRect(0, 0, PW, PH); x.drawImage(await img(s), 0, 0, PW, PH); jpgs.push(new Uint8Array(await (await canvasBlob(c, 'image/jpeg')).arrayBuffer())); }
        let len = 0;
        const add = dd => { const u = typeof dd === 'string' ? enc.encode(dd) : dd; parts.push(u); len += u.length; };
        const obj = (n, dd, stream) => { at[n] = len; add(`${n} 0 obj\n${dd}\n`); if (stream) { add('stream\n'); add(stream); add('\nendstream\n'); } add('endobj\n'); };
        const hex = 'FEFF' + [...Array(title.length).keys()].map(i => title.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0')).join('');
        const n = jpgs.length, kids = jpgs.map((_, k) => `${4 + k * 3} 0 R`).join(' '), draw = enc.encode(`q ${W} 0 0 ${H} 0 0 cm /I Do Q`);
        add('%PDF-1.4\n%\u00e2\u00e3\n');
        obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
        obj(2, `<< /Type /Pages /Kids [${kids}] /Count ${n} >>`);
        obj(3, `<< /Title <${hex}> /Producer (TravelBase) >>`);
        jpgs.forEach((j, k) => {
            const p = 4 + k * 3;
            obj(p, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /I ${p + 1} 0 R >> >> /Contents ${p + 2} 0 R >>`);
            obj(p + 1, `<< /Type /XObject /Subtype /Image /Width ${PW} /Height ${PH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${j.length} >>`, j);
            obj(p + 2, `<< /Length ${draw.length} >>`, draw);
        });
        const size = 4 + n * 3, xr = len;
        add(`xref\n0 ${size}\n0000000000 65535 f \n${at.slice(1).map(v => String(v).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${size} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xr}\n%%EOF\n`);
        return new Blob(parts, { type: 'application/pdf' });
    }
    /* Drucken: die Seiten liegen kurz allein auf der Seite (Vektor, scharf) */
    function print(svgs, title) {
        const el = document.createElement('div'), st = document.createElement('style');
        el.id = 'pePrint'; el.innerHTML = svgs.map((s, k) => s.replace(/(id="|href="#)pe-/g, `$1pp${k}-`)).join('');
        st.textContent = '#pePrint{display:none}@media print{@page{size:A4 portrait;margin:0}html,body{margin:0!important;padding:0!important;background:#fff!important;height:auto!important;min-height:0!important}body>*:not(#pePrint){display:none!important}#pePrint{display:block}#pePrint svg{display:block;width:210mm;height:296.5mm;break-after:page;page-break-after:always}#pePrint svg:last-child{break-after:auto;page-break-after:auto}}';
        document.head.appendChild(st); document.body.appendChild(el);
        const name = document.title, done = () => { el.remove(); st.remove(); document.title = name; removeEventListener('afterprint', done); };
        document.title = title; addEventListener('afterprint', done);
        window.print();
        return done;   /* iOS meldet „afterprint“ nicht immer: spätestens beim nächsten Öffnen aufräumen */
    }
    const slugPart = t => String(t || '').replace(/[äÄöÖüÜß]/g, c => ({ ä: 'ae', Ä: 'Ae', ö: 'oe', Ö: 'Oe', ü: 'ue', Ü: 'Ue', ß: 'ss' }[c])).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    function download(blob, name) {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob); a.download = name;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    }

    let clean = null;
    function open(d) {
        const P = window.TBPlanner;
        if (!P || !P.sheet) return;
        if (clean) { clean(); clean = null; }
        const pr = pref(), on0 = new Set(Array.isArray(pr.on) ? pr.on : ['sum', 'cat', 'loc', 'list', 'chk', 'wgt']);
        const ps = d.people, pre = new Set(d.cur && d.cur !== '*' ? [d.cur] : ps.map(p => p.key));
        const FILES = [['pdf', 'PDF'], ['png', 'Bild'], ['csv', 'CSV'], ['txt', 'Text']], file0 = FILES.some(x => x[0] === pr.file) ? pr.file : 'pdf';
        const seg = (n, l, opts, v) => `<div class="pe-seg" role="radiogroup" aria-label="${l}">${opts.map(([k, t]) => `<label><input type="radio" name="${n}" value="${k}"${k === v ? ' checked' : ''}>${t}</label>`).join('')}</div>`;
        /* Abschnitt nur für bestimmte Dateiarten: Überschrift und Inhalt tragen data-for */
        const sec = (fr, t, html) => `<div class="pe-sec" data-for="${fr}">${t}</div>` + html.replace('<div ', `<div data-for="${fr}" `);
        const chk = (n, list, isOn) => `<div class="pe-people te-parts">${list.map(([k, t]) => `<label><span>${esc(t)}</span><input type="checkbox" name="${n}" value="${k}"${isOn(k) ? ' checked' : ''}></label>`).join('')}</div>`;
        const body = `<div class="te-grid"><div class="te-prev" aria-live="polite"><div class="te-sheet pkx-prev"></div><small class="te-info"></small></div><div class="te-set">
            <div class="pe-sec">Datei</div>${seg('pk-f', 'Datei', FILES, file0)}
            ${ps.length > 1 ? `<div class="pe-sec">Personen</div><div class="pe-people">${ps.map(p => `<label><i style="background:${esc(p.color || 'var(--p1)')}"></i><span>${esc(p.name || p.key)}</span><small>${d.items.filter(i => i.person === p.key).length}</small><input type="checkbox" name="pk-p" value="${esc(p.key)}"${pre.has(p.key) ? ' checked' : ''}></label>`).join('')}</div>` : ''}
            <div class="pe-sec">Einträge</div>${seg('pk-st', 'Einträge', [['', 'Alle'], ['open', 'Offen'], ['packed', 'Eingepackt']], pr.st === 'open' || pr.st === 'packed' ? pr.st : '')}
            ${sec('pdf png txt', 'Gruppieren nach', seg('pk-g', 'Gruppieren nach', [['cat', 'Kategorie'], ['loc', 'Packort']].concat(ps.length > 1 ? [['who', 'Person']] : []), ['loc', 'who'].includes(pr.grp) && (pr.grp !== 'who' || ps.length > 1) ? pr.grp : 'cat'))}
            ${sec('pdf png', 'Inhalt', chk('pk-on', PARTS, k => on0.has(k)))}
            ${sec('txt', 'Inhalt', chk('pk-on2', PARTS.filter(x => x[0] === 'list' || x[0] === 'buy'), k => on0.has(k)))}
            ${sec('pdf png txt', 'Liste', chk('pk-o', OPTS, k => on0.has(k)))}
            ${sec('pdf png', 'Druck', seg('pk-c', 'Druck', [['color', 'Farbe'], ['bw', 'Schwarz-Weiß']], pr.bw ? 'bw' : 'color'))}
        </div></div>`;
        const canShare = () => { try { return !!(navigator.canShare && navigator.share && navigator.canShare({ files: [new File([''], 'a.pdf', { type: 'application/pdf' })] })); } catch (e) { return false; } };
        const share = canShare() && matchMedia('(pointer: coarse)').matches, main = share ? 'Teilen' : 'Speichern';
        let svgs = [], blob = null, name = '', plain = '', token = 0;
        const extra = `<button type="button" class="btn-action te-print">${ic('printer')}Drucken</button><button type="button" class="btn-action pkx-copy">${ic('copy')}Kopieren</button>${share ? `<button type="button" class="btn-action te-save">${ic('download')}Speichern</button>` : ''}`;
        const f = P.sheet({
            title: 'Packliste exportieren', body, extra, submit: main, wide: true,
            done: () => {
                if (!blob) return false;
                const msg = { pdf: 'PDF gespeichert', png: 'Bild gespeichert', csv: 'CSV gespeichert', txt: 'Text gespeichert' }[name.split('.').pop()];
                if (!share) { download(blob, name); d.hint(msg, 'download'); return true; }
                return navigator.share({ files: [new File([blob], name, { type: blob.type })], title: `Packliste · ${d.title}` }).then(() => true, e => { if (e && e.name !== 'AbortError') { download(blob, name); return true; } return false; });
            }
        });
        const q = s2 => f.querySelector(s2), prev = q('.te-sheet'), info = q('.te-info'), save = q('.pl-save'), save2 = q('.te-save'), pb = q('.te-print'), cp = q('.pkx-copy');
        save.innerHTML = ic(share ? 'external' : 'download') + main;
        if (save2) save2.onclick = () => { if (blob) { download(blob, name); d.hint('Gespeichert', 'download'); } };
        prev.onclick = () => { if (prev.querySelector('svg')) prev.classList.toggle('zoom'); };
        if (typeof window.print !== 'function') pb.hidden = true;
        pb.onclick = () => { if (svgs.length) { if (clean) clean(); clean = print(svgs, name.replace(/\.\w+$/, '')); } };
        cp.onclick = async () => { if (plain && window.TB && TB.copyText && await TB.copyText(plain)) d.hint('Kopiert', 'copy'); };
        const busy = v => [save, save2].forEach(b => { if (b) b.disabled = v; });
        async function update() {
            const vals = n => [...f.querySelectorAll(`[name="${n}"]:checked`)].map(x => x.value), my = ++token;
            const type = vals('pk-f')[0] || 'pdf', bw = vals('pk-c')[0] === 'bw', st = vals('pk-st')[0] || '', grp = vals('pk-g')[0] || 'cat';
            const sel = new Set(ps.length > 1 ? vals('pk-p') : ps.map(p => p.key)), opt = new Set(vals('pk-o'));
            /* Text kennt nur Packliste/Einkaufsliste: beide Häkchen-Gruppen spiegeln sich */
            const want = new Set(type === 'txt' ? vals('pk-on').filter(k => k !== 'list' && k !== 'buy').concat(vals('pk-on2')) : vals('pk-on'));
            f.querySelectorAll('[name="pk-on"],[name="pk-on2"]').forEach(x => { x.checked = want.has(x.value); });
            f.querySelectorAll('[data-for]').forEach(x => { x.hidden = !x.dataset.for.split(' ').includes(type); });
            setPref({ file: type, bw, st, grp, on: [...want, ...opt] });
            [pb, cp].forEach(b => { b.hidden = false; });
            pb.hidden = !(type === 'pdf' || type === 'png') || typeof window.print !== 'function'; cp.hidden = !(type === 'csv' || type === 'txt');
            blob = null; svgs = []; plain = ''; busy(true); pb.disabled = true;
            prev.classList.remove('zoom'); prev.classList.toggle('pkx-text', type === 'csv' || type === 'txt');
            if (!sel.size) { prev.innerHTML = ''; info.textContent = 'Mindestens eine Person auswählen.'; return; }
            const D = collect(d, sel, st), o = { title: d.title, grp: grp === 'who' && !D.multi ? 'cat' : grp, chk: opt.has('chk'), wgt: opt.has('wgt'), stLabel: { open: 'noch offen', packed: 'eingepackt' }[st] || '' };
            PARTS.forEach(([k]) => { o[k] = want.has(k); });
            const who = sel.size === ps.length && ps.length > 1 ? 'alle' : D.ps.map(p => slugPart(p.name || p.key)).join('-').slice(0, 60);
            name = ['Packliste', slugPart(d.title) || slugPart(d.slug), who, st ? { open: 'offen', packed: 'eingepackt' }[st] : '', bw && (type === 'pdf' || type === 'png') ? 'sw' : ''].filter(Boolean).join('_') + '.' + type;
            info.classList.remove('pkx-n');
            info.textContent = !D.all.length ? 'Die Packliste ist noch leer.' : !D.list.length && (o.list || type === 'csv') ? 'Keine Einträge mit dieser Auswahl.' : '';
            if (type === 'csv' || type === 'txt') {
                plain = type === 'csv' ? csv(d, D) : text(d, D, o);
                prev.innerHTML = `<pre class="pkx-txt">${esc(plain)}</pre>`;
                blob = new Blob([(type === 'csv' ? '\ufeff' : '') + plain], { type: type === 'csv' ? 'text/csv;charset=utf-8' : 'text/plain;charset=utf-8' });
                busy(false); return;
            }
            if (!PARTS.some(([k]) => o[k])) { prev.innerHTML = ''; info.textContent = 'Mindestens einen Inhalt auswählen.'; return; }
            svgs = pages(d, D, o, PAL[bw ? 'bw' : 'color'], bw);
            prev.innerHTML = svgs.join(''); pb.disabled = false;
            if (!info.textContent && svgs.length > 1) { info.textContent = `${svgs.length} Seiten`; info.classList.add('pkx-n'); }
            try { const b = type === 'png' ? await toPng(svgs) : await toPdf(svgs, `Packliste · ${d.title}`); if (my === token) { blob = b; busy(false); } }
            catch (e) { if (my === token) info.textContent = 'Datei konnte nicht erzeugt werden. Drucken geht trotzdem.'; }
        }
        q('.pl-body').addEventListener('change', update);
        update();
    }
    window.TBPackExport = { open, _t: { collect, pages, csv, text, PAL } };
})();
