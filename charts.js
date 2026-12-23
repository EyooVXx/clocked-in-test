// Every chart is drawn from real sessions and tasks in the state. Each returns { svg, key, table }.
const Charts = (() => {
  const { HOUR, MIN, CATS, addDays, midnight, weekStart, overlap, total, fmt } = CI;
  const esc = v => String(v == null ? "" : v).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const COL = { work: "var(--c-work)", study: "var(--c-school)", meet: "var(--c-project)", health: "var(--c-lecture)", life: "var(--c-life)" };
  const wd = t => new Date(t).toLocaleDateString("en-GB", { weekday: "short" });
  const dm = t => new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  const hm = t => new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const svg = (w, h, body, label) => `<svg viewBox="0 0 ${w} ${h}" height="${h}" role="img" aria-label="${esc(label)}">${body}</svg>`;
  const key = l => `<div class="key">${l.map(([c, n]) => `<span><i style="background:${c}"></i>${esc(n)}</span>`).join("")}</div>`;
  const table = (head, rows) => `<details><summary>Show the numbers</summary><div class="scroll"><table><tr>${head.map(h => `<th>${esc(h)}</th>`).join("")}</tr>${rows.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</table></div></details>`;
  const step = max => [1, 2, 3, 4, 5, 6, 8, 10, 15, 20, 25, 30, 40, 50, 100].find(s => max / s <= 5) || 200;
  // column with a rounded top only
  const col = (x, y, w, h, r) => { r = Math.min(r, w / 2, h); return `M${x} ${y + h}V${y + r}Q${x} ${y} ${x + r} ${y}H${x + w - r}Q${x + w} ${y} ${x + w} ${y + r}V${y + h}Z`; };

  // series: [{ id, name, color, pick(session) }]
  function series(s, scope, u) {
    if (scope === "me") return Object.keys(CATS).map(c => ({ id: c, name: CATS[c], color: COL[c], pick: x => x.u === u && x.cat === c }));
    return s.groups.find(g => g.id === scope).members.map(m => ({ id: m.id, name: s.users[m.id].name, color: s.users[m.id].color, pick: x => x.u === m.id && x.g === scope }));
  }

  function columns(w, cols, sers, opts) {
    const H = 250, L = 34, B = 26, T = 22, max = Math.max(opts.goal || 0, 1, ...cols.map(c => c.v.reduce((a, b) => a + b, 0))), st = step(max), top = Math.ceil(max / st) * st, y = v => T + (H - T - B) * (1 - v / top), bw = (w - L) / cols.length, cw = Math.min(46, bw * .62);
    let b = ""; for (let v = 0; v <= top; v += st) b += `<line x1="${L}" x2="${w}" y1="${y(v)}" y2="${y(v)}" stroke="var(--grid)"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${v}${opts.unit}</text>`;
    cols.forEach((c, i) => {
      const x = L + bw * i + (bw - cw) / 2; let acc = 0; const last = c.v.reduce((a, v, k) => v > 0 ? k : a, -1), sum = c.v.reduce((a, v) => a + v, 0);
      c.v.forEach((v, k) => { if (!(v > 0)) return; const y1 = y(acc + v), h = Math.max(1, y(acc) - y1 - (acc ? 2 : 0)); b += `<path d="${col(x, y1, cw, h, k === last ? 4 : 0)}" fill="${sers[k].color}" data-tip="${esc(`${c.name}\n${sers[k].name}: ${opts.f(v)}`)}"/>`; acc += v; });
      if (sum > 0) b += `<text class="v" x="${x + cw / 2}" y="${y(sum) - 7}" text-anchor="middle">${opts.f(sum)}</text>`;
      b += `<text x="${x + cw / 2}" y="${H - 7}" text-anchor="middle"${c.now ? ' class="v"' : ""}>${esc(c.short)}</text>`;
    });
    if (opts.goal) b += `<line x1="${L}" x2="${w}" y1="${y(opts.goal)}" y2="${y(opts.goal)}" stroke="var(--ink)" stroke-width="1.5" stroke-dasharray="5 4"/>`;
    return svg(w, H, b, opts.label);
  }
  const short = h => h < 1 ? `${Math.round(h * 60)}m` : `${(Math.round(h * 10) / 10)}h`;

  return {
    esc, COL, wd, dm, hm,
    week(w, s, { scope, u, from, now }) {
      const sers = series(s, scope, u), days = [...Array(7)].map((_, i) => addDays(from, i));
      const cols = days.map(d => ({ name: `${wd(d)} ${dm(d)}`, short: wd(d), now: midnight(now) === d, v: sers.map(x => total(s, x.pick, d, addDays(d, 1), now) / HOUR) }));
      const goal = scope === "me" ? s.users[u].prefs.goal : 0;
      return { svg: columns(w, cols, sers, { unit: "h", f: short, goal, label: "Hours per day this week" }), key: key(sers.map(x => [x.color, x.name])) + (goal ? `<p class="sub" style="margin:6px 0 0">Dashed line: your ${goal}h daily goal.</p>` : ""), table: table(["Day", ...sers.map(x => x.name)], cols.map(c => [c.name, ...c.v.map(v => fmt(v * HOUR))])) };
    },
    // when the work happened: one lane per day (me) or per person today (group)
    lanes(w, s, { scope, u, from, now }) {
      const rows = scope === "me" ? [...Array(7)].map((_, i) => { const d = addDays(from, i); return { name: wd(d), d, pick: x => x.u === u }; })
        : s.groups.find(g => g.id === scope).members.map(m => ({ name: s.users[m.id].name, d: midnight(now), pick: x => x.u === m.id && x.g === scope }));
      const L = 58, R = 32, H = rows.length * R + 24, x = f => L + (w - L) * f; let b = "", seen = new Set(); const nums = [];
      for (let h = 0; h <= 24; h += w < 420 ? 6 : 4) b += `<line x1="${x(h / 24)}" x2="${x(h / 24)}" y1="0" y2="${H - 22}" stroke="var(--grid)"/>${h < 24 ? `<text x="${x(h / 24) + 3}" y="${H - 6}">${String(h).padStart(2, "0")}:00</text>` : ""}`;
      rows.forEach((r, i) => {
        const y = i * R + 5, e = addDays(r.d, 1); b += `<text class="v" x="0" y="${y + 15}">${esc(r.name)}</text><rect x="${L}" y="${y}" width="${w - L}" height="20" rx="6" fill="var(--surface-2)"/>`;
        s.sessions.filter(r.pick).forEach(z => { const o = overlap(z, r.d, e, now); if (!o) return; const a = Math.max(z.start, r.d); seen.add(z.cat); const en = Math.min(z.end || now, e); nums.push([r.name, z.title, `${hm(a)} to ${hm(en)}`, fmt(o)]); b += `<rect x="${x((a - r.d) / 864e5) + 1}" y="${y}" width="${Math.max(2, (w - L) * o / 864e5 - 2)}" height="20" rx="3" fill="${COL[z.cat]}" data-tip="${esc(`${z.title}\n${hm(a)} to ${z.end ? hm(en) : "now"}, ${fmt(o)}`)}"/>`; });
        if (midnight(now) === r.d) b += `<line x1="${x((now - r.d) / 864e5)}" x2="${x((now - r.d) / 864e5)}" y1="${y - 3}" y2="${y + 23}" stroke="var(--ink)" stroke-width="2"/>`;
      });
      return { svg: svg(w, H, b, "When the work happened"), key: key(Object.keys(CATS).filter(c => seen.has(c)).map(c => [COL[c], CATS[c]])), table: table(["Who or when", "What", "Time", "Length"], nums) };
    },
    // running total, this week against last week
    pace(w, s, { scope, u, from, now }) {
      const pick = scope === "me" ? x => x.u === u : x => x.g === scope, H = 230, L = 38, B = 26, T = 14, RR = 66, prev = addDays(from, -7);
      const run = (a, cut) => [...Array(8)].map((_, i) => { const t = addDays(a, i), stop = Math.min(t, cut); return i && addDays(a, i - 1) >= cut ? null : [Math.min(i, (stop - a) / 864e5), total(s, pick, a, stop, now) / HOUR]; }).filter(Boolean);
      const A = run(from, now), P = run(prev, Infinity), max = Math.max(1, ...A.map(p => p[1]), ...P.map(p => p[1])), st = step(max), top = Math.ceil(max / st) * st, x = d => L + (w - L - RR) * d / 7, y = v => T + (H - T - B) * (1 - v / top); let b = "";
      for (let v = 0; v <= top; v += st) b += `<line x1="${L}" x2="${w - RR}" y1="${y(v)}" y2="${y(v)}" stroke="var(--grid)"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${v}h</text>`;
      for (let i = 0; i < 7; i++) b += `<text x="${x(i + .5)}" y="${H - 7}" text-anchor="middle">${wd(addDays(from, i))}</text>`;
      const line = (p, c, d) => `<path d="M${p.map(q => `${x(q[0]).toFixed(1)} ${y(q[1]).toFixed(1)}`).join("L")}" fill="none" stroke="${c}" stroke-width="${d ? 2 : 3}" stroke-linejoin="round" ${d ? 'stroke-dasharray="5 4"' : ""}/>`, a = A[A.length - 1], p = P[7];
      b += line(P, "var(--muted)", 1) + line(A, "var(--chart)"); let ya = y(a[1]) + 4, yp = y(p[1]) + 4; if (a[0] > 5.5 && Math.abs(ya - yp) < 30) { if (ya <= yp) ya = yp - 30; else yp = ya - 30; }
      b += `<circle cx="${x(a[0])}" cy="${y(a[1])}" r="5" fill="var(--chart)" stroke="var(--surface)" stroke-width="2"/><text class="v" x="${x(a[0]) + 9}" y="${ya}">${short(a[1])}</text><text x="${w - RR + 9}" y="${yp}">Last week</text><text x="${w - RR + 9}" y="${yp + 14}">${short(p[1])}</text>`;
      const at = (l, i) => l[i] ? short(l[i][1]) : "not yet";
      for (let i = 0; i < 7; i++) b += `<rect x="${x(i)}" y="${T}" width="${(w - L - RR) / 7}" height="${H - T - B}" fill="#fff0" data-tip="${esc(`By the end of ${wd(addDays(from, i))}\nThis week: ${at(A, i + 1)}\nLast week: ${at(P, i + 1)}`)}"/>`;
      return { svg: svg(w, H, b, "Hours so far, this week against last week"), key: key([["var(--chart)", "This week"], ["var(--muted)", "Last week (dashed)"]]), table: table(["By the end of", "This week", "Last week"], [...Array(7)].map((_, i) => [wd(addDays(from, i)), at(A, i + 1), at(P, i + 1)])) };
    },
    top(w, s, { scope, u, from, now }) {
      const pick = scope === "me" ? x => x.u === u : x => x.g === scope, sum = {}, to = addDays(from, 7);
      s.sessions.filter(pick).forEach(x => { const o = overlap(x, from, to, now); if (o) { const k = x.title; (sum[k] = sum[k] || { v: 0, c: x.cat }).v += o; } });
      const l = Object.entries(sum).sort((a, b) => b[1].v - a[1].v), show = l.slice(0, 6), rest = l.slice(6).reduce((n, x) => n + x[1].v, 0); if (rest) show.push(["Everything else", { v: rest, c: null }]);
      if (!show.length) return { svg: "", key: `<p class="sub">Nothing yet this week. Clock in and it shows up here.</p>`, table: "" };
      const R = 42, max = show[0] && Math.max(...show.map(x => x[1].v)); let b = "";
      show.forEach(([n, x], i) => { const y = i * R, len = Math.max(3, (w - 74) * x.v / max); b += `<text class="v" x="0" y="${y + 13}">${esc(n.length > 40 ? n.slice(0, 39) + "…" : n)}</text><path d="M0 ${y + 20}H${len - 4}Q${len} ${y + 20} ${len} ${y + 24}V${y + 28}Q${len} ${y + 32} ${len - 4} ${y + 32}H0Z" fill="${x.c ? COL[x.c] : "var(--muted)"}" data-tip="${esc(`${n}\n${fmt(x.v)}`)}"/><text x="${len + 8}" y="${y + 31}">${fmt(x.v)}</text>`; });
      return { svg: svg(w, show.length * R, b, "Hours by activity"), key: key(Object.keys(CATS).filter(c => show.some(x => x[1].c === c)).map(c => [COL[c], CATS[c]])), table: table(["Activity", "Time"], l.map(([n, x]) => [n, fmt(x.v)])) };
    },
    // average minutes in each hour of the day, last 4 weeks
    hours(w, s, { scope, u, now }) {
      const pick = scope === "me" ? x => x.u === u : x => x.g === scope, end = midnight(now), a = addDays(end, -28), v = Array(24).fill(0), n = scope === "me" ? 1 : s.groups.find(g => g.id === scope).members.length;
      s.sessions.filter(x => pick(x) && (x.end || now) > a && x.start < end).forEach(x => { let t = Math.max(x.start, a); const e = Math.min(x.end || now, end); while (t < e) { const d = new Date(t); d.setMinutes(60, 0, 0); const q = Math.min(+d, e); v[new Date(t).getHours()] += (q - t) / MIN / 28 / n; t = q; } });
      const H = 200, B = 24, T = 20, max = Math.max(5, ...v), best = v.indexOf(Math.max(...v)), bw = w / 24; let b = `<line x1="0" x2="${w}" y1="${H - B}" y2="${H - B}" stroke="var(--grid)"/>`;
      v.forEach((m, h) => { const hh = (H - T - B) * m / max; if (hh > .5) b += `<path d="${col(h * bw + 1, H - B - hh, bw - 2, hh, 4)}" fill="var(--chart)" opacity="${h === best ? 1 : .5}"/>`; b += `<rect x="${h * bw}" y="${T}" width="${bw}" height="${H - T - B}" fill="#fff0" data-tip="${esc(`${String(h).padStart(2, "0")}:00 to ${String(h + 1).padStart(2, "0")}:00\n${Math.round(m)} min on an average day`)}"/>`; if (h % (w < 420 ? 6 : 4) === 0) b += `<text x="${h * bw}" y="${H - 6}">${String(h).padStart(2, "0")}:00</text>`; });
      if (v[best] > 0) b += `<text class="v" x="${Math.min(w - 40, Math.max(40, (best + .5) * bw))}" y="13" text-anchor="middle">${Math.round(v[best])} min</text>`;
      return { best, svg: svg(w, H, b, "Average minutes worked in each hour of the day"), key: "", table: table(["Hour", "Minutes a day"], v.map((m, h) => [`${String(h).padStart(2, "0")}:00`, Math.round(m)]).filter(r => r[1])) };
    },
    heat(w, s, { scope, u, now }) {
      const pick = scope === "me" ? x => x.u === u : x => x.g === scope, first = addDays(weekStart(now), -77), L = 34, gap = 3, c = Math.min(46, (w - L) / 12), h = Math.min(24, c), vals = []; let b = "";
      for (let i = 0; i < 84; i++) { const d = addDays(first, i); if (d <= now) vals.push([i, d, total(s, pick, d, addDays(d, 1), now)]); }
      const max = Math.max(HOUR, ...vals.map(v => v[2])), RAMP = ["var(--surface-2)", ...[30, 52, 76, 100].map(p => `color-mix(in srgb,var(--chart) ${p}%,var(--surface-2))`)];
      ["Mon", "Wed", "Fri", "Sun"].forEach((n, k) => b += `<text x="0" y="${k * 2 * (h + gap) + h / 2 + 4}">${n}</text>`);
      vals.forEach(([i, d, v]) => { const q = v < MIN ? 0 : Math.min(4, 1 + Math.floor(v / max * 3.999)); b += `<rect x="${L + Math.floor(i / 7) * c}" y="${i % 7 * (h + gap)}" width="${c - gap}" height="${h}" rx="3" fill="${RAMP[q]}" data-tip="${esc(`${wd(d)} ${dm(d)}\n${v < MIN ? "Nothing" : fmt(v)}`)}"/>`; });
      for (let k = 0; k < 12; k += w < 460 ? 4 : 3) b += `<text x="${L + k * c}" y="${7 * (h + gap) + 14}">${dm(addDays(first, k * 7))}</text>`;
      return { svg: svg(w, 7 * (h + gap) + 20, b, "Hours on each of the last 84 days"), key: `<div class="key"><span>Less</span>${RAMP.map(r => `<i style="background:${r};margin:4px -8px 0 0"></i>`).join("")}<span style="margin-left:8px">More, up to ${fmt(max)}</span></div>`, table: table(["Week of", "Hours"], [...Array(12)].map((_, k) => [dm(addDays(first, k * 7)), fmt(vals.filter(v => Math.floor(v[0] / 7) === k).reduce((n, v) => n + v[2], 0))])) };
    },
    tasks(w, s, { scope, u, now }) {
      const l = s.tasks.filter(t => t.done && (scope === "me" ? t.who === u : t.g === scope)), wk = [...Array(8)].map((_, i) => addDays(weekStart(now), (i - 7) * 7));
      const sers = [{ name: "On time", color: "var(--chart)" }, { name: "Late", color: "var(--c-fitness)" }], cols = wk.map((d, i) => { const x = l.filter(t => t.done >= d && t.done < addDays(d, 7)), late = x.filter(t => t.due && t.done > t.due).length; return { name: `Week of ${dm(d)}`, short: i === 7 ? "Now" : dm(d).replace(/ (\w{3}).*/, w < 460 ? "" : " $1"), now: i === 7, v: [x.length - late, late] }; });
      return { svg: columns(w, cols, sers, { unit: "", f: v => String(v), label: "Tasks finished each week" }), key: key(sers.map(x => [x.color, x.name])), table: table(["Week", "On time", "Late"], cols.map(c => [c.name, ...c.v])) };
    },
  };
})();
