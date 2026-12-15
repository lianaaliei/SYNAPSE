/* SYNAPSE — app: library model, concept linking, smart search, panel views. */
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const slug = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const debounce = (f, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => f(...a), ms); }; };
  const authorsShort = (a) => (!a || !a.length ? 'Unknown authors' : a.slice(0, 3).join(', ') + (a.length > 3 ? ' et al.' : ''));
  const when = (t) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(t._t); t._t = setTimeout(() => t.classList.remove('on'), 2600); }

  /* ---------- text processing ---------- */
  const STOP = new Set(('a an the and or of in on for to with by from at as is are was were be been being this that these those it its into we our ' +
    'using use used based via than then there their which who whom whose what when where how not no can may might also more most such between among ' +
    'within without over under about after before during per both each other study studies result results method methods data analysis paper approach ' +
    'new however two one three here show shows shown found have has had will would could should all any some only well high low').split(' '));
  const stem = (w) => (w.length > 4 && w.endsWith('ies') ? w.slice(0, -3) + 'y' : w.length > 4 && w.endsWith('s') && !w.endsWith('ss') && !w.endsWith('us') && !w.endsWith('is') ? w.slice(0, -1) : w);
  const toks = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}\s-]/gu, ' ').split(/[\s-]+/)
    .filter((w) => w.length > 2 && !STOP.has(w) && !/^\d+$/.test(w)).map(stem);
  const SYN = [['icu', 'intensive care'], ['rct', 'randomized controlled trial'], ['nn', 'neural network'], ['covid', 'sars-cov-2'], ['mri', 'magnetic resonance imaging'], ['ehr', 'electronic health record']];

  /* ---------- state ---------- */
  const S = {
    tab: 'dash', stack: [], savedSeg: 'papers', savedStatus: '', sort: 'added', resType: 'all',
    f: { paper: true, concept: true, note: true, cites: true, year: 0, tag: '', sim: 0.25 },
    res: { q: '', label: '', local: [], concepts: [], online: [], status: [], loading: false },
    pool: [], discover: { loading: false, groups: [] }, updates: { items: [], fresh: 0, loading: false }, sync: null, syncState: '',
  };
  let M = { papers: [], notes: [], concepts: new Map(), docs: [], byDoc: new Map(), links: new Map(), back: new Map(), tags: [], adj: new Map(), sim: [], edgeCount: 0 };
  const poolAdd = (p) => { S.pool.push(p); return S.pool.length - 1; };
  const isSaved = (p) => !!Store.get('papers', p.id) || M.papers.some((x) => x.key && x.key === p.key);
  const noteTags = (n) => [...String(n.body || '').matchAll(/(?:^|\s)#([A-Za-z][\w-]+)/g)].map((m) => m[1].toLowerCase());

  /* ---------- model: concepts, links, TF-IDF ---------- */
  function resolve(text, C) {
    const t = text.trim().toLowerCase();
    const n = M.notes.find((x) => (x.title || '').toLowerCase() === t); if (n) return n.id;
    const p = M.papers.find((x) => x.title.toLowerCase() === t || x.doi === t || (t.length > 7 && x.title.toLowerCase().startsWith(t))); if (p) return p.id;
    const id = 'c:' + slug(text);
    if (C && !C.has(id)) C.set(id, { id, name: text.trim(), oaId: '', items: new Set() });
    return id;
  }
  function rebuild() {
    M.papers = Store.all('papers'); M.notes = Store.all('notes');
    const C = new Map();
    const addC = (name, oaId, item) => {
      const id = 'c:' + slug(name); if (id === 'c:') return null;
      let c = C.get(id);
      if (!c) C.set(id, (c = { id, name, oaId: oaId || '', items: new Set() }));
      if (oaId && !c.oaId) c.oaId = oaId;
      if (item) c.items.add(item);
      return id;
    };
    M.papers.forEach((p) => p.concepts.forEach((c) => addC(c.name, c.oaId, p.id)));
    Store.all('concepts').forEach((c) => addC(c.name, c.oaId));
    const named = [...C.values()].filter((c) => c.name.length >= 4).map((c) => ({ id: c.id, re: new RegExp('\\b' + escRe(c.name.toLowerCase()) + '\\b') }));
    M.links = new Map(); M.back = new Map();
    const tags = new Set();
    M.papers.forEach((p) => (p.tags || []).forEach((t) => tags.add(t)));
    M.notes.forEach((n) => {
      n.tagsAll = noteTags(n); n.tagsAll.forEach((t) => tags.add(t));
      const out = new Set(), txt = ((n.title || '') + ' ' + (n.body || '')).toLowerCase();
      for (const m of String(n.body || '').matchAll(/\[\[([^\]]+)\]\]/g)) {
        const id = resolve(m[1], C); if (id === n.id) continue;
        out.add(id); if (C.has(id)) C.get(id).items.add(n.id);
      }
      named.forEach((c) => { if (c.re.test(txt)) { out.add(c.id); C.get(c.id).items.add(n.id); } });
      if (n.paperId && Store.get('papers', n.paperId)) out.add(n.paperId);
      M.links.set(n.id, out);
      out.forEach((t) => { if (!M.back.has(t)) M.back.set(t, new Set()); M.back.get(t).add(n.id); });
    });
    M.concepts = C; M.tags = [...tags].sort();
    const docs = [];
    M.papers.forEach((p) => docs.push({ id: p.id, type: 'paper', ref: p, text: [p.title, p.title, p.abstract, p.concepts.map((c) => c.name).join(' '), (p.tags || []).join(' ')].join(' ') }));
    M.notes.forEach((n) => docs.push({ id: n.id, type: 'note', ref: n, text: `${n.title} ${n.title} ${n.body}` }));
    M.papers.forEach((p) => (p.highlights || []).forEach((h, i) => docs.push({ id: `h:${p.id}#${i}`, type: 'highlight', ref: p, h, text: `${h.text} ${h.note || ''}` })));
    const df = new Map();
    docs.forEach((d) => {
      const t = toks(d.text); d.len = t.length; d.tf = new Map();
      t.forEach((w) => d.tf.set(w, (d.tf.get(w) || 0) + 1));
      d.tf.forEach((_, w) => df.set(w, (df.get(w) || 0) + 1));
    });
    const Nd = docs.length || 1;
    M.idf = (w) => { const f = df.get(w) || 0; return Math.log(1 + (Nd - f + 0.5) / (f + 0.5)); };
    M.avgdl = docs.reduce((s, d) => s + d.len, 0) / Nd || 1;
    docs.forEach((d) => {
      const v = [];
      d.tf.forEach((c, w) => v.push([w, (1 + Math.log(c)) * M.idf(w)]));
      v.sort((a, b) => b[1] - a[1]);
      const top = v.slice(0, 40), norm = Math.sqrt(top.reduce((s, x) => s + x[1] * x[1], 0)) || 1;
      d.vec = new Map(top.map(([w, x]) => [w, x / norm]));
      d.kw = top.filter(([w]) => (df.get(w) || 0) < Nd || Nd < 3).slice(0, 6).map((x) => x[0]);
    });
    M.docs = docs; M.byDoc = new Map(docs.map((d) => [d.id, d]));
    M.sim = simEdges(S.f.sim);
    fillFilters(); drawGraph(); render();
    $('#nSaved').textContent = M.papers.length;
  }
  function simEdges(th) {
    const ds = M.docs.filter((d) => d.type !== 'highlight'), post = new Map(), out = [];
    ds.forEach((d, i) => d.vec.forEach((x, w) => { if (!post.has(w)) post.set(w, []); post.get(w).push([i, x]); }));
    ds.forEach((d, i) => {
      const acc = new Map();
      d.vec.forEach((x, w) => { const pl = post.get(w); if (pl.length > Math.max(8, ds.length * 0.4)) return; pl.forEach(([j, y]) => { if (j > i) acc.set(j, (acc.get(j) || 0) + x * y); }); });
      [...acc].filter(([, s]) => s >= th).sort((a, b) => b[1] - a[1]).slice(0, 5).forEach(([j, s]) => out.push({ s: d.id, t: ds[j].id, k: 'sim', w: 0.5 + s }));
    });
    return out;
  }
  function similar(id) {
    const d = M.byDoc.get(id); if (!d) return [];
    const mine = conceptsOf(id);
    return M.docs.filter((o) => o.id !== id && o.type !== 'highlight').map((o) => {
      let s = 0; d.vec.forEach((x, w) => { const y = o.vec.get(w); if (y) s += x * y; });
      s += 0.08 * conceptsOf(o.id).filter((c) => mine.includes(c)).length;
      return { d: o, s };
    }).filter((r) => r.s > 0.05).sort((a, b) => b.s - a.s).slice(0, 20);
  }
  const conceptsOf = (id) => [...M.concepts.values()].filter((c) => c.items.has(id)).map((c) => c.id);

  /* ---------- smart search: BM25 + concept-name expansion ---------- */
  function smartSearch(q) {
    const qt = toks(q); if (!qt.length) return { docs: [], concepts: [] };
    const ql = q.toLowerCase().trim(), w = new Map(qt.map((t) => [t, 1]));
    SYN.forEach(([a, b]) => { if (ql.includes(a) || ql.includes(b)) toks(a + ' ' + b).forEach((t) => w.has(t) || w.set(t, 0.6)); });
    const hitC = [...M.concepts.values()].filter((c) => { const n = c.name.toLowerCase(); return n.includes(ql) || toks(n).some((t) => qt.includes(t)); })
      .sort((a, b) => b.items.size - a.items.size).slice(0, 8);
    hitC.forEach((c) => toks(c.name).forEach((t) => w.has(t) || w.set(t, 0.35)));
    const boost = new Set(hitC.flatMap((c) => [...c.items]));
    const k1 = 1.4, b = 0.75;
    const docs = M.docs.map((d) => {
      let s = 0;
      w.forEach((wt, t) => { const f = d.tf.get(t); if (f) s += wt * M.idf(t) * (f * (k1 + 1)) / (f + k1 * (1 - b + (b * d.len) / M.avgdl)); });
      if (s > 0 && boost.has(d.id)) s += 1.2;
      const title = (d.type === 'highlight' ? d.h.text : d.ref.title || '').toLowerCase();
      if (title.includes(ql)) s += 2;
      return { d, s };
    }).filter((r) => r.s > 0.2).sort((a, b) => b.s - a.s).slice(0, 60);
    return { docs, concepts: hitC };
  }
  function bfs(a, b) {
    if (!M.adj.has(a) || !M.adj.has(b)) return [];
    const prev = new Map([[a, null]]), q = [a];
    while (q.length) {
      const x = q.shift(); if (x === b) break;
      for (const y of M.adj.get(x) || []) if (!prev.has(y)) { prev.set(y, x); q.push(y); }
    }
    if (!prev.has(b)) return [];
    const p = []; for (let x = b; x; x = prev.get(x)) p.unshift(x);
    return p;
  }
  const nodeOf = (d) => (d.type === 'highlight' ? d.ref.id : d.id);
  function highlightResults() {
    const r = S.res;
    if (!r.q) { Graph.highlight(null); return; }
    const ids = [...new Set(r.local.slice(0, 12).map((x) => nodeOf(x.d)))];
    const set = new Set([...ids, ...r.concepts.map((c) => c.id)]);
    const path = ids.length > 1 ? bfs(ids[0], ids[1]) : [];
    path.forEach((id) => set.add(id));
    Graph.highlight(set, path);
  }

  /* ---------- graph data with filters ---------- */
  function drawGraph() {
    const f = S.f, vis = new Set(), nodes = [], edges = [];
    if (f.paper) M.papers.forEach((p) => {
      if (f.year && (p.year || 0) < f.year) return;
      if (f.tag && !(p.tags || []).includes(f.tag)) return;
      nodes.push({ id: p.id, type: 'paper', label: p.title }); vis.add(p.id);
    });
    if (f.note) M.notes.forEach((n) => {
      if (f.tag && !n.tagsAll.includes(f.tag)) return;
      nodes.push({ id: n.id, type: 'note', label: n.title || 'Untitled note' }); vis.add(n.id);
    });
    if (f.concept) {
      const min = M.papers.length > 300 ? 2 : 1;
      M.concepts.forEach((c) => {
        const its = [...c.items].filter((i) => vis.has(i));
        if (its.length < min) return;
        nodes.push({ id: c.id, type: 'concept', label: c.name });
        its.forEach((i) => edges.push({ s: c.id, t: i, k: 'concept' }));
      });
    }
    if (f.cites) {
      const byOa = new Map(M.papers.filter((p) => p.oaId && vis.has(p.id)).map((p) => [p.oaId, p.id]));
      M.papers.forEach((p) => vis.has(p.id) && (p.refs || []).forEach((r) => byOa.has(r) && edges.push({ s: p.id, t: byOa.get(r), k: 'cite' })));
    }
    M.links.forEach((out, nid) => vis.has(nid) && out.forEach((t) => !t.startsWith('c:') && vis.has(t) && edges.push({ s: nid, t, k: 'link' })));
    M.sim.forEach((e) => vis.has(e.s) && vis.has(e.t) && edges.push(e));
    M.adj = new Map(nodes.map((n) => [n.id, new Set()]));
    edges.forEach((e) => { if (M.adj.has(e.s) && M.adj.has(e.t)) { M.adj.get(e.s).add(e.t); M.adj.get(e.t).add(e.s); } });
    Graph.setData(nodes, edges);
    M.edgeCount = edges.length;
    const np = nodes.filter((n) => n.type === 'paper').length, nc = nodes.filter((n) => n.type === 'concept').length, nn = nodes.filter((n) => n.type === 'note').length;
    $('#gfoot').textContent = `${np} papers, ${edges.length} connections · ${nc} concepts · ${nn} notes`;
    $('#empty').hidden = M.papers.length + M.notes.length > 0;
    highlightResults();
  }
  function fillFilters() {
    const years = [...new Set(M.papers.map((p) => p.year).filter(Boolean))].sort((a, b) => a - b);
    $('#fYear').innerHTML = '<option value="">Any</option>' + years.map((y) => `<option${S.f.year === y ? ' selected' : ''}>${y}</option>`).join('');
    $('#fTag').innerHTML = '<option value="">All</option>' + M.tags.map((t) => `<option value="${esc(t)}"${S.f.tag === t ? ' selected' : ''}>#${esc(t)}</option>`).join('');
  }

  /* ===== VIEWS ===== */
  function inline(s) {
    const keep = [];
    const hold = (h) => `\u0000${keep.push(h) - 1}\u0000`;
    s = s.replace(/`([^`]+)`/g, (_, c) => hold(`<code>${esc(c)}</code>`))
      .replace(/\$([^$\n]+)\$/g, (_, c) => hold(`<span class="math">${esc(c)}</span>`))
      .replace(/\[\[([^\]]+)\]\]/g, (_, t) => {
        const id = resolve(t), k = id[0] === 'c' ? ' wl--c' : id[0] === 'p' ? ' wl--p' : '';
        return hold(`<span class="wl${k}" role="link" tabindex="0" data-act="open" data-id="${esc(id)}" data-name="${esc(t)}">${esc(t)}</span>`);
      })
      .replace(/https?:\/\/[^\s<)]+/g, (u) => hold(`<a href="${esc(u)}" target="_blank" rel="noopener">${esc(u)}</a>`));
    s = esc(s).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<i>$2</i>')
      .replace(/(^|\s)#([A-Za-z][\w-]+)/g, '$1<span class="ht">#$2</span>');
    return s.replace(/\u0000(\d+)\u0000/g, (_, i) => keep[i]);
  }
  function md(src) {
    return String(src || '').split(/```/).map((part, i) => {
      if (i % 2) return `<pre><code>${esc(part.replace(/^\w*\n/, ''))}</code></pre>`;
      let html = '', list = null, para = [];
      const flush = () => { if (para.length) html += `<p>${para.map(inline).join('<br>')}</p>`; para = []; if (list) html += `</${list}>`; list = null; };
      part.split('\n').forEach((ln) => {
        let m;
        if ((m = ln.match(/^(#{1,3})\s+(.*)/))) { flush(); html += `<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`; }
        else if ((m = ln.match(/^\s*([-*]|\d+\.)\s+(.*)/))) {
          const t = /\d/.test(m[1]) ? 'ol' : 'ul';
          if (para.length) { const l = list; list = null; flush(); list = l; }
          if (list !== t) { if (list) html += `</${list}>`; html += `<${t}>`; list = t; }
          html += `<li>${inline(m[2])}</li>`;
        } else if (!ln.trim()) flush();
        else { if (list) { html += `</${list}>`; list = null; } para.push(ln); }
      });
      flush();
      return html;
    }).join('');
  }

  function paperCard(p, i) {
    const saved = isSaved(p), sp = saved ? Store.get('papers', p.id) || M.papers.find((x) => x.key === p.key) : null;
    const open = saved ? `data-act="open" data-id="${esc(sp.id)}"` : `data-act="openres" data-i="${i}"`;
    return `<article class="card">
      <button class="card__t" ${open}>${esc(p.title)}</button>
      <p class="card__m">${esc(authorsShort(p.authors))} · ${p.year || 'n.d.'}${p.venue ? ' · ' + esc(p.venue) : ''}${p.cited ? ` · ${p.cited} citations` : ''}</p>
      ${p.abstract ? `<p class="card__x">${esc(p.abstract)}</p>` : ''}
      <div class="row">${saved ? `<span class="st st--${sp.status || 'toread'}">${{ toread: 'To read', reading: 'Reading', done: 'Done' }[sp.status || 'toread']}</span>
        <button class="btn btn--sm" ${open}>Open</button><button class="btn btn--sm btn--red" data-act="del" data-id="${esc(sp.id)}">Delete</button>`
        : `<span class="src">${esc(p.source)}</span><button class="btn btn--sm btn--blue" data-act="save" data-i="${i}">Save</button>`}</div>
    </article>`;
  }
  const docRow = (d, s) => {
    const kind = d.type === 'highlight' ? 'highlight' : d.type;
    const title = d.type === 'highlight' ? '“' + d.h.text.slice(0, 90) + '”' : d.ref.title || 'Untitled note';
    const sub = d.type === 'paper' ? `${authorsShort(d.ref.authors)} · ${d.ref.year || 'n.d.'}` : d.type === 'highlight' ? 'in ' + d.ref.title : when(d.ref.updated);
    return `<li><button data-act="open" data-id="${esc(nodeOf(d))}"><span class="kind kind--${kind}">${kind}</span>${s != null ? ` <span class="muted small">· ${s.toFixed(2)}</span>` : ''}<br>${esc(title)}<br><span class="muted small">${esc(sub)}</span></button></li>`;
  };

  function viewDash() {
    const P = M.papers, st = { toread: 0, reading: 0, done: 0 };
    P.forEach((p) => st[p.status || 'toread']++);
    const yrs = P.map((p) => p.year).filter(Boolean);
    let bars = '<p class="muted small">Years appear once papers are saved.</p>';
    if (yrs.length) {
      const lo = Math.max(Math.min(...yrs), Math.max(...yrs) - 24), hi = Math.max(...yrs), cnt = {};
      yrs.forEach((y) => (cnt[Math.max(y, lo)] = (cnt[Math.max(y, lo)] || 0) + 1));
      const mx = Math.max(...Object.values(cnt));
      let b = ''; for (let y = lo; y <= hi; y++) b += `<div style="height:${((cnt[y] || 0) / mx) * 100}%" title="${y}: ${cnt[y] || 0}"></div>`;
      bars = `<div class="bars">${b}</div><div class="bars__x"><span>${lo}</span><span>${hi}</span></div>`;
    }
    const topC = [...M.concepts.values()].filter((c) => c.items.size).sort((a, b) => b.items.size - a.items.size).slice(0, 14);
    const tot = P.length || 1;
    const learn = Store.all('concepts').filter((c) => c.status === 'learning');
    const D = S.discover;
    return `
      <div class="grid2">
        <div class="stat"><b>${P.length}</b><span>Papers</span></div><div class="stat"><b>${M.notes.length}</b><span>Notes</span></div>
        <div class="stat"><b>${[...M.concepts.values()].filter((c) => c.items.size).length}</b><span>Concepts</span></div><div class="stat"><b>${M.edgeCount}</b><span>Connections</span></div>
      </div>
      <p class="h">Add to your library</p>
      <div class="qa"><button class="btn" data-act="newnote">New note</button><button class="btn" data-act="adddoi">Add by DOI</button>
        <button class="btn" data-act="import">Import file</button><button class="btn" data-act="manual">Manual entry</button></div>
      ${P.length ? '' : '<p style="margin-top:8px"><button class="btn btn--blue" data-act="demo" style="width:100%;min-height:44px">Load demo library</button></p>'}
      <p class="h">Reading status</p>
      <div class="stack"><i style="width:${(st.done / tot) * 100}%;background:var(--green)"></i><i style="width:${(st.reading / tot) * 100}%;background:var(--amber)"></i></div>
      <div class="seg2">${['toread', 'reading', 'done'].map((k) => `<button data-act="statusview" data-s="${k}">${{ toread: 'To read', reading: 'Reading', done: 'Done' }[k]} ${st[k]}</button>`).join('')}</div>
      <p class="h">Papers per year</p>${bars}
      <p class="h">Top concepts</p>
      <div>${topC.map((c) => `<button class="tag" data-act="open" data-id="${esc(c.id)}">${esc(c.name)} · ${c.items.size}</button>`).join('') || '<p class="muted small">Concepts are linked automatically as you save papers and write notes.</p>'}</div>
      ${learn.length ? `<p class="h">Study path</p>${studyPath(learn)}` : ''}
      <p class="h">Recent notes <button class="btn btn--sm btn--ghost" data-act="newnote">+ Note</button></p>
      <ul class="list">${M.notes.sort((a, b) => b.updated - a.updated).slice(0, 5).map((n) => `<li><button data-act="open" data-id="${n.id}">${esc(n.title || 'Untitled note')}<br><span class="muted small">${when(n.updated)}</span></button></li>`).join('') || '<li class="muted small" style="padding:8px 0">No notes yet.</li>'}</ul>
      <p class="h">Discover · newest in your concepts <button class="btn btn--sm btn--ghost" data-act="discover">${D.loading ? '<span class="spin"></span>' : 'Refresh'}</button></p>
      ${D.groups.map((g) => `<p class="small" style="margin:10px 0 6px"><button class="tag" data-act="open" data-id="${esc(g.cid)}">${esc(g.name)}</button></p>${g.items.slice(0, 3).map((p) => paperCard(p, poolAdd(p))).join('')}`).join('') ||
        `<p class="muted small">${D.loading ? 'Fetching the newest works…' : D.err ? 'Discover is unavailable offline.' : 'Save papers with concepts to get a live feed of new work.'}</p>`}`;
  }
  function studyPath(learn) {
    const known = new Set(Store.all('concepts').filter((c) => c.status === 'known').map((c) => c.id));
    const steps = new Map();
    learn.forEach((c) => {
      (c.info?.ancestors || []).forEach((a) => { const id = 'c:' + slug(a.name); if (!known.has(id) && !steps.has(id)) steps.set(id, { id, name: a.name, level: a.level ?? 0 }); });
      steps.set(c.id, { id: c.id, name: c.name, level: (c.info?.level ?? 5) + 0.5 });
    });
    return `<ol class="pathlist">${[...steps.values()].sort((a, b) => a.level - b.level).map((s) => `<li><button data-act="open" data-id="${esc(s.id)}" data-name="${esc(s.name)}">${esc(s.name)}</button></li>`).join('')}</ol>`;
  }

  function viewSaved() {
    let P = M.papers.slice();
    if (S.savedStatus) P = P.filter((p) => (p.status || 'toread') === S.savedStatus);
    P.sort(S.sort === 'year' ? (a, b) => (b.year || 0) - (a.year || 0) : S.sort === 'cited' ? (a, b) => b.cited - a.cited : (a, b) => b.added - a.added);
    const seg = (k, l) => `<button data-act="sstatus" data-s="${k}" class="${S.savedStatus === k ? 'on' : ''}">${l}</button>`;
    return `<div class="seg2">${seg('', 'All')}${seg('toread', 'To read')}${seg('reading', 'Reading')}${seg('done', 'Done')}</div>
      <div class="row" style="margin-bottom:10px"><select class="sel" id="sortSel" aria-label="Sort" style="flex:1">
        ${[['added', 'Recently added'], ['year', 'Newest first'], ['cited', 'Most cited']].map(([v, l]) => `<option value="${v}"${S.sort === v ? ' selected' : ''}>${l}</option>`).join('')}</select>
        <button class="btn" data-act="adddoi">+ DOI</button></div>
      ${P.map((p) => paperCard(p)).join('') || '<p class="muted">No saved papers here yet. Search above and tap Save.</p>'}`;
  }

  function viewResults() {
    const r = S.res;
    if (!r.q && !r.online.length) return '<p class="muted">Type in the search bar for Smart search across your papers, notes and highlights. Press Enter to also search OpenAlex, Europe PMC and Crossref.</p>';
    const seg = (k, l) => `<button data-act="rseg" data-s="${k}" class="${S.resType === k ? 'on' : ''}">${l}</button>`;
    let h = `<p class="small muted" style="margin:0 0 8px">${esc(r.label)}</p><div class="seg2">${seg('all', 'All')}${seg('library', `Library ${r.local.length}`)}${seg('online', `Online ${r.online.length}`)}</div>`;
    if (S.resType !== 'online' && r.q) {
      if (r.concepts.length) h += `<p class="h">Concepts</p><div>${r.concepts.map((c) => `<button class="tag" data-act="open" data-id="${esc(c.id)}">${esc(c.name)}</button>`).join('')}</div>`;
      h += `<p class="h">Smart search · your library</p><ul class="list">${r.local.slice(0, 30).map((x) => docRow(x.d)).join('') || '<li class="muted small" style="padding:8px 0">No matches in your library.</li>'}</ul>`;
    }
    if (S.resType !== 'library') {
      h += `<p class="h">Online sources ${r.loading ? '<span class="spin"></span>' : r.q ? `<button class="btn btn--sm btn--ghost" data-act="online">${r.online.length ? 'Search again' : 'Search online'}</button>` : ''}</p>`;
      if (r.status.length) h += `<p class="small muted">${esc(r.status.join(' · '))}</p>`;
      h += r.online.map((p) => paperCard(p, poolAdd(p))).join('');
    }
    return h;
  }

  function prereqTree(name, info) {
    const anc = (info.ancestors || []).slice(-6), rel = (info.related || []).slice(0, 4);
    const rows = [...anc.map((a) => ({ ...a, k: 'a' })), { name, k: 'me' }];
    const W = 320, bh = 30, gap = 16, H = rows.length * (bh + gap);
    let s = '';
    rows.forEach((r, i) => {
      const y = i * (bh + gap), x = 8 + Math.min(i, 4) * 10, w = 200;
      if (i) s += `<line x1="${x + 10}" y1="${y - gap}" x2="${x + 10}" y2="${y}" stroke="#8a9bb5" stroke-width="1.5" marker-end="url(#ar)"/>`;
      const me = r.k === 'me';
      s += `<g data-act="open" data-id="c:${esc(slug(r.name))}" data-name="${esc(r.name)}" style="cursor:pointer"><rect x="${x}" y="${y}" width="${w}" height="${bh}" rx="8" fill="${me ? 'rgba(34,197,94,.2)' : '#1b2a44'}" stroke="${me ? '#22c55e' : '#24344f'}"/>
        <text x="${x + 10}" y="${y + 19}" fill="#dfe7f3" font-size="12">${esc(r.name.length > 30 ? r.name.slice(0, 29) + '…' : r.name)}</text></g>`;
    });
    const my = (rows.length - 1) * (bh + gap);
    rel.forEach((r, i) => {
      const y = Math.max(0, my - (rel.length - 1 - i) * (bh / 1.4 + 6)), x = 232;
      s += `<g data-act="open" data-id="c:${esc(slug(r.name))}" data-name="${esc(r.name)}" style="cursor:pointer"><line x1="${8 + Math.min(rows.length - 1, 4) * 10 + 200}" y1="${my + bh / 2}" x2="${x}" y2="${y + 10}" stroke="#22c55e" stroke-opacity=".4"/>
        <rect x="${x}" y="${y}" width="86" height="21" rx="6" fill="#16233a" stroke="#24344f"/><text x="${x + 6}" y="${y + 14}" fill="#8a9bb5" font-size="12">${esc(r.name.length > 11 ? r.name.slice(0, 10) + '…' : r.name)}</text></g>`;
    });
    return `<div class="tree"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Prerequisites of ${esc(name)}"><defs><marker id="ar" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L10 5L0 10z" fill="#8a9bb5"/></marker></defs>${s}</svg></div>`;
  }
  /* ===== DETAIL ===== */
  const backBtn = () => '<button class="back" data-act="back">‹ Back</button>';
  const backlinks = (id) => {
    const b = [...(M.back.get(id) || [])].map((n) => Store.get('notes', n)).filter(Boolean);
    return `<p class="h">Backlinks · ${b.length}</p><ul class="list">${b.map((n) => `<li><button data-act="open" data-id="${n.id}"><span class="kind kind--note">note</span><br>${esc(n.title || 'Untitled note')}</button></li>`).join('') || '<li class="muted small" style="padding:8px 0">Nothing links here yet. Write [[' + 'name' + ']] in a note.</li>'}</ul>`;
  };
  function viewPaper(p, poolI) {
    const saved = poolI == null;
    const cs = p.concepts.map((c) => `<button class="tag" data-act="open" data-id="c:${esc(slug(c.name))}" data-name="${esc(c.name)}">${esc(c.name)}</button>`).join('');
    let h = `${backBtn()}<p class="kind kind--paper">Paper</p><h2 class="dtitle">${esc(p.title)}</h2>
      <p class="card__m">${esc((p.authors || []).slice(0, 12).join(', ') || 'Unknown authors')}</p>
      <p class="card__m">${p.year || 'n.d.'}${p.venue ? ' · ' + esc(p.venue) : ''}${p.cited ? ` · ${p.cited} citations` : ''}${p.doi ? ' · DOI ' + esc(p.doi) : ''}</p>
      <div class="row">${p.url ? `<a class="btn btn--sm" href="${esc(p.url)}" target="_blank" rel="noopener">Open source ↗</a>` : ''}
      ${saved ? `<button class="btn btn--sm" data-act="similar" data-id="${esc(p.id)}">Find similar</button><button class="btn btn--sm btn--red" data-act="del" data-id="${esc(p.id)}">Delete</button>`
        : `<button class="btn btn--sm btn--blue" data-act="save" data-i="${poolI}">Save to library</button>`}</div>`;
    if (saved) h += `<p class="h">Reading status</p><select class="sel" data-act="pstatus" data-id="${esc(p.id)}">${[['toread', 'To read'], ['reading', 'Reading'], ['done', 'Done']].map(([v, l]) => `<option value="${v}"${(p.status || 'toread') === v ? ' selected' : ''}>${l}</option>`).join('')}</select>
      <p class="h">Tags</p><input class="inp" data-act="ptags" data-id="${esc(p.id)}" value="${esc((p.tags || []).join(', '))}" placeholder="e.g. methods, to-cite" aria-label="Tags, comma separated" />`;
    h += `<p class="h">Concepts</p><div>${cs || '<span class="muted small">None from the source.</span>'}</div>`;
    const d = saved && M.byDoc.get(p.id);
    if (d && d.kw.length) h += `<p class="h">Key terms (TF-IDF)</p><div>${d.kw.map((k) => `<button class="tag tag--blue" data-act="q" data-q="${esc(k)}">${esc(k)}</button>`).join('')}</div>`;
    h += `<p class="h">Abstract</p><p class="abs">${esc(p.abstract || 'No abstract available.')}</p>`;
    if (!saved) return h;
    const byOa = new Map(M.papers.filter((x) => x.oaId).map((x) => [x.oaId, x]));
    const cites = (p.refs || []).map((r) => byOa.get(r)).filter(Boolean), citedBy = M.papers.filter((x) => p.oaId && (x.refs || []).includes(p.oaId));
    if (cites.length + citedBy.length) h += `<p class="h">Citations in your library</p><ul class="list">${cites.map((x) => `<li><button data-act="open" data-id="${esc(x.id)}">→ cites: ${esc(x.title)}</button></li>`).join('')}${citedBy.map((x) => `<li><button data-act="open" data-id="${esc(x.id)}">← cited by: ${esc(x.title)}</button></li>`).join('')}</ul>`;
    h += `<p class="h">Highlights · ${(p.highlights || []).length}</p>${(p.highlights || []).map((x, i) => `<div class="hl">${esc(x.text)}${x.note ? `<br><span class="muted small">${esc(x.note)}</span>` : ''}<br><button class="btn btn--sm btn--ghost" data-act="delhl" data-id="${esc(p.id)}" data-i="${i}">Remove</button></div>`).join('')}
      <textarea class="inp" id="hlText" rows="2" placeholder="Paste a passage to highlight"></textarea>
      <input class="inp" id="hlNote" placeholder="Your comment (optional)" style="margin-top:6px" />
      <p><button class="btn btn--sm" data-act="addhl" data-id="${esc(p.id)}">Add highlight</button></p>`;
    const pn = M.notes.filter((n) => n.paperId === p.id);
    h += `<p class="h">Paper notes <button class="btn btn--sm btn--ghost" data-act="newnote" data-paper="${esc(p.id)}">+ Note</button></p><ul class="list">${pn.map((n) => `<li><button data-act="open" data-id="${n.id}">${esc(n.title || 'Untitled note')}</button></li>`).join('') || '<li class="muted small" style="padding:8px 0">No notes on this paper.</li>'}</ul>`;
    return h + backlinks(p.id);
  }
  function viewNote(n) {
    const out = [...(M.links.get(n.id) || [])];
    const lbl = (id) => (id[0] === 'c' ? M.concepts.get(id)?.name : Store.get(id[0] === 'p' ? 'papers' : 'notes', id)?.title) || id;
    return `${backBtn()}<p class="kind kind--note">Note${n.paperId ? ' · on a paper' : ''}</p><h2 class="dtitle">${esc(n.title || 'Untitled note')}</h2>
      <p class="card__m">Updated ${when(n.updated)}</p>
      <div class="row" style="margin-bottom:12px"><button class="btn btn--sm btn--blue" data-act="editnote" data-id="${n.id}">Edit</button><button class="btn btn--sm" data-act="similar" data-id="${n.id}">Find similar</button><button class="btn btn--sm btn--red" data-act="delnote" data-id="${n.id}">Delete</button></div>
      <div class="md">${md(n.body)}</div>
      ${n.tagsAll.length ? `<p class="h">Tags</p><div>${n.tagsAll.map((t) => `<button class="tag tag--amber" data-act="tag" data-t="${esc(t)}">#${esc(t)}</button>`).join('')}</div>` : ''}
      <p class="h">Links & concepts · ${out.length}</p><div>${out.map((id) => `<button class="tag${id[0] === 'p' ? ' tag--blue' : id[0] === 'n' ? ' tag--amber' : ''}" data-act="open" data-id="${esc(id)}">${esc(lbl(id))}</button>`).join('') || '<span class="muted small">None yet.</span>'}</div>
      ${backlinks(n.id)}`;
  }
  function viewConcept(id, name) {
    const c = M.concepts.get(id), rec = Store.get('concepts', id) || {};
    name = c?.name || rec.name || name || id.slice(2).replace(/-/g, ' ');
    const items = c ? [...c.items].map((i) => M.byDoc.get(i)).filter(Boolean) : [];
    const info = rec.info, w = rec.wiki;
    if (!rec.loaded && !rec.loading && !rec.err) loadConcept(id, name, c?.oaId || rec.oaId);
    const stBtn = (k, l) => `<button data-act="cstatus" data-id="${esc(id)}" data-name="${esc(name)}" data-s="${k}" class="${(rec.status || '') === k ? 'on' : ''}">${l}</button>`;
    return `${backBtn()}<p class="kind kind--concept">Concept</p><h2 class="dtitle">${esc(name)}</h2>
      <div class="seg2">${stBtn('', 'Not set')}${stBtn('learning', 'Learning')}${stBtn('known', 'Known')}</div>
      ${w && w.extract ? `<div class="wiki">${w.thumb ? `<img src="${esc(w.thumb)}" alt="" loading="lazy">` : ''}<div>${esc(w.extract)} ${w.url ? `<a href="${esc(w.url)}" target="_blank" rel="noopener">Wikipedia ↗</a>` : ''}</div></div>` : info?.description ? `<p class="abs">${esc(info.description)}</p>` : ''}
      <p class="h">Learn first</p>
      ${info ? (info.ancestors.length || info.related.length ? prereqTree(name, info) : '<p class="muted small">This is a root concept: nothing to learn first.</p>') : rec.err ? '<p class="muted small">Prerequisites are unavailable offline.</p>' : '<p class="muted small"><span class="spin"></span> Loading prerequisites…</p>'}
      ${info && info.ancestors.length ? `<ol class="pathlist">${info.ancestors.map((a) => { const k = Store.get('concepts', 'c:' + slug(a.name))?.status === 'known'; return `<li class="${k ? 'known' : ''}"><button data-act="open" data-id="c:${esc(slug(a.name))}" data-name="${esc(a.name)}">${esc(a.name)}</button></li>`; }).join('')}<li><b>${esc(name)}</b></li></ol>` : ''}
      <p class="h">In your library · ${items.length}</p><ul class="list">${items.map((d) => docRow(d)).join('') || '<li class="muted small" style="padding:8px 0">Nothing yet.</li>'}</ul>
      ${c?.oaId || rec.oaId ? `<p><button class="btn btn--sm" data-act="cnew" data-id="${esc(id)}">Newest works on this concept</button></p>` : ''}`;
  }
  async function loadConcept(id, name, oaId) {
    const rec = { id, name, ...(Store.get('concepts', id) || {}) };
    rec.loading = true; Store.put('concepts', rec);
    const [i, w] = await Promise.allSettled([Sources.conceptInfo(name, oaId), Sources.wiki(name)]);
    const r = { ...Store.get('concepts', id), loading: false, loaded: true };
    if (i.status === 'fulfilled') { r.info = i.value; r.oaId = r.oaId || i.value.oaId; } else r.err = true;
    if (w.status === 'fulfilled') r.wiki = w.value;
    if (i.status !== 'fulfilled') r.loaded = false;
    Store.put('concepts', r);
  }
  function viewList(title, sub, rows) { return `${backBtn()}<h2 class="dtitle">${esc(title)}</h2><p class="card__m">${esc(sub)}</p>${rows}`; }

  function render() {
    const top = S.stack[S.stack.length - 1], body = $('#pbody');
    S.pool = [];
    let h;
    if (top) {
      if (top.k === 'paper') { const p = Store.get('papers', top.id); h = p ? viewPaper(p) : null; }
      else if (top.k === 'res') h = isSaved(top.p) ? viewPaper(Store.get('papers', top.p.id) || top.p) : viewPaper(top.p, poolAdd(top.p));
      else if (top.k === 'note') { const n = M.notes.find((x) => x.id === top.id); h = n ? viewNote(n) : null; }
      else if (top.k === 'concept') h = viewConcept(top.id, top.name);
      else if (top.k === 'similar') {
        const d = M.byDoc.get(top.id);
        h = viewList('Similar items', d ? 'Like: ' + (d.ref.title || 'Untitled') : '', `<ul class="list">${similar(top.id).map((r) => docRow(r.d, r.s)).join('') || '<li class="muted">Nothing similar yet.</li>'}</ul>`);
      } else if (top.k === 'list') h = viewList(top.title, top.sub, top.items.length ? top.items.map((p) => paperCard(p, poolAdd(p))).join('') : `<p class="muted">${top.loading ? '<span class="spin"></span> Loading…' : top.err || 'Nothing new.'}</p>`);
      if (h == null) { S.stack.pop(); return render(); }
    } else h = S.tab === 'dash' ? viewDash() : S.tab === 'saved' ? viewSaved() : viewResults();
    const keep = body.dataset.view === JSON.stringify([S.tab, S.stack.length, top && (top.id || top.title)]) ? body.scrollTop : 0;
    body.innerHTML = h; body.scrollTop = keep;
    body.dataset.view = JSON.stringify([S.tab, S.stack.length, top && (top.id || top.title)]);
    document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === S.tab && !top));
    $('#nRes').textContent = S.res.local.length + S.res.online.length;
    const sel = top && (top.id || top.p?.id);
    Graph.select(sel && M.adj.has(sel) ? sel : null);
  }
  /* ===== CONTROLLER ===== */
  const panel = $('#panel');
  function push(v) { S.stack.push(v); panel.classList.add('open'); render(); $('#pbody').scrollTop = 0; }
  function openId(id, name) {
    if (!id) return;
    if (id.startsWith('p:')) push({ k: 'paper', id });
    else if (id.startsWith('n:')) push({ k: 'note', id });
    else if (id.startsWith('c:')) push({ k: 'concept', id, name });
    if (M.adj.has(id)) Graph.focus(id);
  }
  function savePaper(p, extra) {
    if (isSaved(p)) return false;
    Store.put('papers', { ...p, status: 'toread', tags: [], highlights: [], added: Date.now(), ...extra });
    return true;
  }
  function saveMany(list, extra) {
    const fresh = list.filter((p) => !isSaved(p)).map((p, i) => ({ ...p, status: 'toread', tags: [], highlights: [], added: Date.now() + i, ...extra }));
    Store.putMany('papers', fresh);
    return fresh.length;
  }
  function delPaper(btn, id) {
    if (btn.dataset.armed !== '1') { btn.dataset.armed = '1'; btn.textContent = 'Tap to confirm'; setTimeout(() => { if (btn.isConnected) { btn.dataset.armed = ''; btn.textContent = 'Delete'; } }, 3000); return; }
    const p = Store.get('papers', id); if (!p) return;
    Store.del('papers', id);
    toast('Deleted “' + p.title.slice(0, 50) + '”');
  }

  /* search */
  const localSearch = (q) => {
    const r = smartSearch(q);
    S.res.q = q; S.res.local = r.docs; S.res.concepts = r.concepts;
    S.res.label = q ? `Results for “${q}”` : '';
    if (!q) { S.res.online = []; S.res.status = []; }
  };
  $('#q').addEventListener('input', debounce((e) => {
    const q = e.target.value.trim();
    localSearch(q); S.stack = []; if (q) S.tab = 'results';
    render(); highlightResults();
  }, 160));
  async function online(q) {
    q = q || $('#q').value.trim();
    if (!q) { $('#q').focus(); toast('Type a topic, title or author to search'); return; }
    localSearch(q); S.stack = []; S.tab = 'results'; S.res.loading = true; S.res.online = []; S.res.status = [];
    panel.classList.add('open'); render(); highlightResults();
    try { const r = await Sources.search(q); if (S.res.q === q) { S.res.online = r.items; S.res.status = r.status; } }
    catch (e) { S.res.status = ['Online search unavailable']; }
    S.res.loading = false; render();
  }
  $('#q').addEventListener('keydown', (e) => { if (e.key === 'Enter') online(); });
  $('#qGo').addEventListener('click', () => online());

  /* tabs, filters, graph controls */
  document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => { S.tab = b.dataset.tab; S.stack = []; panel.classList.add('open'); render(); }));
  $('#grab').addEventListener('click', () => panel.classList.toggle('open'));
  $('#fltToggle').addEventListener('click', (e) => { const f = $('#filters'); f.classList.toggle('open'); e.target.setAttribute('aria-expanded', f.classList.contains('open')); });
  document.querySelectorAll('#filters [data-f]').forEach((c) => c.addEventListener('change', () => { S.f[c.dataset.f] = c.checked; drawGraph(); }));
  $('#fYear').addEventListener('change', (e) => { S.f.year = +e.target.value || 0; drawGraph(); });
  $('#fTag').addEventListener('change', (e) => { S.f.tag = e.target.value; drawGraph(); });
  $('#fSim').addEventListener('input', (e) => { $('#simVal').textContent = (+e.target.value).toFixed(2); });
  $('#fSim').addEventListener('change', (e) => { S.f.sim = +e.target.value; M.sim = simEdges(S.f.sim); drawGraph(); render(); });
  document.querySelectorAll('[data-dim]').forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll('[data-dim]').forEach((x) => x.classList.toggle('on', x === b));
    document.querySelectorAll('[data-dim]').forEach((x) => x.setAttribute('aria-pressed', x === b));
    Graph.set3D(b.dataset.dim === '3');
    toast(b.dataset.dim === '3' ? '3D view · drag to rotate, Shift-drag to pan' : '2D view · drag to pan, scroll to zoom');
  }));
  document.querySelectorAll('[data-z]').forEach((b) => b.addEventListener('click', () => {
    if (!M.adj.size) { toast('The graph is empty · save papers or load the demo library'); return; }
    if (b.dataset.z === 'fit') { Graph.fit(); toast('Graph fitted to view'); }
    else { Graph.zoom(b.dataset.z === 'in' ? 1.3 : 1 / 1.3); toast(b.dataset.z === 'in' ? 'Zoomed in' : 'Zoomed out'); }
  }));

  /* modal */
  const modal = $('#modal'), sheet = $('#sheet');
  function openModal(html) { sheet.innerHTML = html; modal.hidden = false; const f = sheet.querySelector('input,textarea'); f && f.focus(); }
  const closeModal = () => { modal.hidden = true; sheet.innerHTML = ''; };
  modal.addEventListener('click', (e) => { if (e.target === modal) closeModal(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !modal.hidden) closeModal(); });

  function noteEditor(n) {
    openModal(`<h2>${n.created === n.updated && !n.body ? 'New note' : 'Edit note'}</h2>
      <label for="nTitle">Title</label><input class="inp" id="nTitle" value="${esc(n.title)}" placeholder="Note title" />
      <div class="tb" role="toolbar" aria-label="Formatting">${[['**', '**', 'B'], ['# ', '', 'H'], ['- ', '', '•'], ['`', '`', '</>'], ['$', '$', '∑'], ['[[', ']]', '[[ ]]'], ['#', '', '#tag']].map(([a, b, l], i) => `<button data-wrap="${i}" title="Insert ${esc(l)}">${esc(l)}</button>`).join('')}</div>
      <div class="ed"><textarea class="inp" id="nBody" placeholder="Write in markdown. **bold**, # heading, - list, \`code\`, $E = mc^2$, [[Concept or paper]], #tag">${esc(n.body)}</textarea><div class="md" id="nPrev"></div></div>
      <div class="foot"><button class="btn" data-act="close">Cancel</button><button class="btn btn--blue" data-act="savenote" data-id="${n.id}">Save note</button></div>`);
    const ta = $('#nBody'), pv = $('#nPrev'), W = [['**', '**'], ['# ', ''], ['- ', ''], ['`', '`'], ['$', '$'], ['[[', ']]'], ['#', '']];
    const upd = () => (pv.innerHTML = md(ta.value) || '<p class="muted">Preview</p>');
    ta.addEventListener('input', upd); upd();
    sheet.querySelectorAll('[data-wrap]').forEach((b) => b.addEventListener('click', () => {
      const [a, z] = W[b.dataset.wrap], s = ta.selectionStart, e = ta.selectionEnd, mid = ta.value.slice(s, e);
      ta.setRangeText(a + mid + z, s, e, 'end'); if (!mid) ta.selectionStart = ta.selectionEnd = s + a.length;
      ta.focus(); upd();
    }));
    S.draft = n;
  }
  function newNote(paperId) {
    const p = paperId && Store.get('papers', paperId), t = Date.now();
    noteEditor({ id: 'n:' + t.toString(36), title: p ? 'Notes on ' + p.title.slice(0, 60) : '', body: p ? `[[${p.title}]]\n\n` : '', paperId: paperId || '', created: t, updated: t });
  }
  function addDoiModal() {
    openModal(`<h2>Add by DOI</h2><label for="doiIn">DOI or doi.org link</label><input class="inp" id="doiIn" placeholder="10.1001/jama.2016.0287" />
      <div class="foot"><button class="btn" data-act="close">Cancel</button><button class="btn btn--blue" data-act="doigo">Add paper</button></div>`);
    $('#doiIn').addEventListener('keydown', (e) => e.key === 'Enter' && $('[data-act=doigo]').click());
  }
  function manualModal() {
    const f = (id, l, ph) => `<label for="${id}">${l}</label><input class="inp" id="${id}" placeholder="${ph}" />`;
    openModal(`<h2>Manual entry</h2>${f('mT', 'Title', 'Paper title')}${f('mA', 'Authors (comma separated)', 'Ada Lovelace, Alan Turing')}
      <div class="grid2"><div>${f('mY', 'Year', '2024')}</div><div>${f('mD', 'DOI', 'optional')}</div></div>${f('mV', 'Venue', 'Journal or conference')}${f('mU', 'Link', 'https://…')}
      ${f('mK', 'Concepts (comma separated)', 'Sepsis, Intensive care')}<label for="mB">Abstract</label><textarea class="inp" id="mB" rows="4"></textarea>
      <div class="foot"><button class="btn" data-act="close">Cancel</button><button class="btn btn--blue" data-act="manualgo">Save paper</button></div>`);
  }
  function settingsModal() {
    const fs = 'showDirectoryPicker' in window;
    openModal(`<h2>Settings & data</h2>
      <p class="muted small">Everything lives in this browser's local storage (IndexedDB). No accounts, no tracking. Back up regularly.</p>
      <p class="h">Backup</p><div class="row"><button class="btn" data-act="export">Export full backup (JSON)</button><button class="btn" data-act="importbk">Import backup</button><button class="btn" data-act="exportbib">Export BibTeX</button></div>
      <p class="h">Sync folder</p>${fs ? `<p class="small muted">Writes synapse-library.json to a folder you choose (e.g. a cloud-synced folder) after every change. ${esc(S.syncState)}</p>
        <div class="row"><button class="btn" data-act="sync">${S.sync ? 'Change folder' : Store.meta('syncDir') ? 'Reconnect folder' : 'Choose sync folder'}</button>${S.sync ? '<button class="btn" data-act="syncoff">Stop syncing</button>' : ''}</div>`
        : '<p class="small muted">This browser does not support folder access. Use Export instead.</p>'}
      <p class="h">Import references</p><button class="btn" data-act="import">Import BibTeX / RIS / JSON</button>
      <p class="h">Danger zone</p><button class="btn btn--red" data-act="wipe">Delete entire library</button>
      <div class="foot"><button class="btn btn--blue" data-act="close">Done</button></div>`);
  }
  const download = (name, text, type) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); };
  function toBib() {
    return M.papers.map((p) => {
      const k = (slug((p.authors[0] || 'anon').split(' ').pop()) || 'anon') + (p.year || '') + slug(p.title.split(' ')[0] || '');
      const f = { title: p.title, author: p.authors.join(' and '), year: p.year, journal: p.venue, doi: p.doi, url: p.url, keywords: p.concepts.map((c) => c.name).join(', '), abstract: p.abstract };
      return `@article{${k},\n${Object.entries(f).filter(([, v]) => v).map(([n, v]) => `  ${n} = {${String(v).replace(/[{}]/g, '')}}`).join(',\n')}\n}`;
    }).join('\n\n');
  }
  let fileMode = 'refs';
  $('#fileIn').addEventListener('change', async (e) => {
    const file = e.target.files[0]; e.target.value = ''; if (!file) return;
    const text = await file.text();
    try {
      let list = [];
      if (/^\s*[[{]/.test(text)) {
        const j = JSON.parse(text);
        if (!Array.isArray(j) && (j.papers || j.notes)) { closeModal(); toast(`Restored ${Store.restore(j)} items from backup`); return; }
        list = Sources.parseJSONList(Array.isArray(j) ? j : j.items || j.message?.items || []);
      } else if (/^\s*TY\s+-/m.test(text)) list = Sources.parseRIS(text);
      else list = Sources.parseBib(text);
      closeModal();
      toast(list.length ? `Imported ${saveMany(list)} of ${list.length} references` : 'No references found in that file');
    } catch (err) { toast('Could not read that file'); }
    fileMode = 'refs';
  });

  /* sync folder */
  const syncWrite = debounce(async () => {
    if (!S.sync) return;
    try {
      const fh = await S.sync.getFileHandle('synapse-library.json', { create: true }), w = await fh.createWritable();
      await w.write(JSON.stringify(Store.backup())); await w.close();
      S.syncState = 'Last synced ' + new Date().toLocaleTimeString();
    } catch (e) { S.syncState = 'Sync paused: ' + e.message; }
  }, 1500);
  async function chooseSync() {
    try {
      const old = Store.meta('syncDir');
      let h = old && (await old.requestPermission?.({ mode: 'readwrite' })) === 'granted' && !S.sync ? old : await window.showDirectoryPicker({ mode: 'readwrite' });
      S.sync = h; Store.meta('syncDir', h); syncWrite(); toast('Syncing to folder “' + h.name + '”'); settingsModal();
    } catch (e) { if (e.name !== 'AbortError') toast('Folder access was not granted'); }
  }

  /* live feeds */
  async function discover() {
    const top = [...M.concepts.values()].filter((c) => c.oaId && c.items.size).sort((a, b) => b.items.size - a.items.size).slice(0, 4);
    if (!top.length) return;
    S.discover.loading = true; S.discover.err = false; render();
    const got = await Promise.allSettled(top.map((c) => Sources.discover(c.oaId)));
    S.discover.groups = got.map((g, i) => ({ cid: top[i].id, name: top[i].name, items: g.status === 'fulfilled' ? g.value.filter((p) => !isSaved(p)) : [] })).filter((g) => g.items.length);
    S.discover.err = got.every((g) => g.status !== 'fulfilled');
    S.discover.loading = false; render();
  }
  async function checkUpdates() {
    const ids = M.papers.map((p) => p.oaId).filter((x) => /^W\d+$/.test(x)).slice(0, 50);
    if (!ids.length) return;
    S.updates.loading = true;
    try {
      const items = (await Sources.citing(ids)).filter((p) => !isSaved(p));
      const seen = new Set(Store.meta('seenUpd') || []);
      S.updates.items = items; S.updates.fresh = items.filter((p) => !seen.has(p.id)).length;
      const b = $('#updBadge'); b.hidden = !S.updates.fresh; b.textContent = S.updates.fresh;
    } catch (e) { S.updates.err = true; }
    S.updates.loading = false;
  }
  function showUpdates() {
    Store.meta('seenUpd', S.updates.items.map((p) => p.id)); $('#updBadge').hidden = true;
    push({ k: 'list', title: 'Updates', sub: 'Newest papers citing your saved papers (OpenAlex)', items: S.updates.items, loading: S.updates.loading, err: S.updates.err ? 'Updates are unavailable offline.' : 'No new citing papers yet.' });
  }
  async function loadDemo(btn) {
    if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spin"></span> Loading demo…'; }
    try {
      const r = await Sources.search('sepsis prediction ICU');
      const list = r.items.sort((a, b) => (b.source === 'OpenAlex') - (a.source === 'OpenAlex') || b.concepts.length - a.concepts.length).slice(0, 15);
      if (!list.length) throw new Error('none');
      const n = saveMany(list, { demo: true });
      const t = Date.now();
      Store.put('notes', { id: 'n:demo', title: 'Sepsis early warning — reading notes', created: t, updated: t, demo: true,
        body: `# Early warning for sepsis in the ICU\nKey question: can routine vitals predict **septic shock** hours earlier?\n\n- Compare scores like qSOFA and SOFA against data-driven scores\n- Check calibration, not only AUROC: $AUROC = P(s_+ > s_-)$\n- Start with [[${list[0].title}]]\n\nRelated: [[Sepsis]] · [[Intensive care medicine]] #sepsis #reading-list` });
      toast(`Demo library loaded: ${n} papers`); setTimeout(() => discover().then(checkUpdates), 1500);
      setTimeout(() => Graph.fit(), 2500);
    } catch (e) { toast('Demo needs an internet connection'); if (btn) { btn.disabled = false; btn.textContent = 'Load demo library'; } }
  }

  /* click delegation */
  document.addEventListener('click', async (e) => {
    const el = e.target.closest('[data-act]'); if (!el || el.tagName === 'SELECT' || el.tagName === 'INPUT') return;
    const a = el.dataset.act, id = el.dataset.id;
    if (a === 'open') openId(id, el.dataset.name);
    else if (a === 'openres') push({ k: 'res', p: S.pool[+el.dataset.i] });
    else if (a === 'back') { S.stack.pop(); render(); }
    else if (a === 'save') { const p = S.pool[+el.dataset.i]; if (p && savePaper(p)) toast('Saved to library'); }
    else if (a === 'del') delPaper(el, id);
    else if (a === 'similar') push({ k: 'similar', id });
    else if (a === 'q') { $('#q').value = el.dataset.q; localSearch(el.dataset.q); S.stack = []; S.tab = 'results'; render(); highlightResults(); }
    else if (a === 'tag') { S.f.tag = el.dataset.t; fillFilters(); drawGraph(); toast('Graph filtered by #' + el.dataset.t); }
    else if (a === 'statusview') { S.tab = 'saved'; S.savedStatus = el.dataset.s; S.stack = []; render(); }
    else if (a === 'sstatus') { S.savedStatus = el.dataset.s; render(); }
    else if (a === 'rseg') { S.resType = el.dataset.s; render(); }
    else if (a === 'online') online();
    else if (a === 'newnote') newNote(el.dataset.paper);
    else if (a === 'editnote') noteEditor({ ...Store.get('notes', id) });
    else if (a === 'savenote') {
      const n = { ...S.draft, title: $('#nTitle').value.trim() || 'Untitled note', body: $('#nBody').value, updated: Date.now() };
      Store.put('notes', n); closeModal(); toast('Note saved');
      if (!S.stack.some((v) => v.id === n.id)) openId(n.id);
    } else if (a === 'delnote') {
      if (el.dataset.armed !== '1') { el.dataset.armed = '1'; el.textContent = 'Tap to confirm'; return; }
      Store.del('notes', id); S.stack.pop(); toast('Note deleted');
    } else if (a === 'addhl') {
      const t = $('#hlText').value.trim(); if (!t) return toast('Paste a passage first');
      const p = Store.get('papers', id);
      Store.put('papers', { ...p, highlights: [...(p.highlights || []), { text: t, note: $('#hlNote').value.trim(), at: Date.now() }] });
    } else if (a === 'delhl') { const p = Store.get('papers', id); Store.put('papers', { ...p, highlights: p.highlights.filter((_, i) => i !== +el.dataset.i) }); }
    else if (a === 'cstatus') {
      const rec = Store.get('concepts', id) || { id, name: el.dataset.name };
      Store.put('concepts', { ...rec, name: rec.name || el.dataset.name, status: el.dataset.s });
      toast(el.dataset.s === 'learning' ? 'Added to your study path' : el.dataset.s === 'known' ? 'Marked as known' : 'Status cleared');
    } else if (a === 'cnew') {
      const c = M.concepts.get(id) || Store.get('concepts', id), v = { k: 'list', title: 'Newest: ' + c.name, sub: 'Live from OpenAlex, newest first', items: [], loading: true };
      push(v);
      try { v.items = await Sources.discover(c.oaId); } catch (err) { v.err = 'Unavailable offline.'; }
      v.loading = false; render();
    } else if (a === 'demo') loadDemo(el);
    else if (a === 'adddoi') addDoiModal();
    else if (a === 'doigo') {
      const d = $('#doiIn').value.trim(); if (!d) return;
      el.disabled = true; el.innerHTML = '<span class="spin"></span> Looking up…';
      try { const p = await Sources.byDoi(d); closeModal(); toast(savePaper(p) ? 'Added: ' + p.title.slice(0, 60) : 'Already in your library'); openId(Store.get('papers', p.id) ? p.id : M.papers.find((x) => x.key === p.key)?.id); }
      catch (err) { el.disabled = false; el.textContent = 'Add paper'; toast('DOI not found'); }
    } else if (a === 'manual') manualModal();
    else if (a === 'manualgo') {
      const v = (i) => $('#' + i).value.trim(); if (!v('mT')) return toast('A title is needed');
      const p = Sources.finish({ title: v('mT'), authors: v('mA').split(',').map((s) => s.trim()), year: v('mY'), doi: v('mD'), venue: v('mV'), url: v('mU'), abstract: v('mB'), concepts: v('mK').split(',').map((s) => s.trim()).filter(Boolean).map((name) => ({ name, score: 1 })), source: 'Manual' });
      closeModal(); toast(savePaper(p) ? 'Paper saved' : 'Already in your library');
    } else if (a === 'import' || a === 'importbk') { fileMode = a; $('#fileIn').click(); }
    else if (a === 'export') download(`synapse-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(Store.backup(), null, 1), 'application/json');
    else if (a === 'exportbib') download('synapse-library.bib', toBib(), 'application/x-bibtex');
    else if (a === 'sync') chooseSync();
    else if (a === 'syncoff') { S.sync = null; Store.meta('syncDir', null); S.syncState = ''; settingsModal(); }
    else if (a === 'wipe') {
      if (el.dataset.armed !== '1') { el.dataset.armed = '1'; el.textContent = 'Tap again to delete everything'; return; }
      ['papers', 'notes', 'concepts'].forEach((s) => Store.clear(s)); S.stack = []; S.discover.groups = []; closeModal(); toast('Library deleted');
    } else if (a === 'discover') discover();
    else if (a === 'close') closeModal();
  });
  document.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.wl')) { e.preventDefault(); e.target.click(); } });
  document.addEventListener('change', (e) => {
    const el = e.target;
    if (el.id === 'sortSel') { S.sort = el.value; render(); }
    else if (el.dataset.act === 'pstatus') { const p = Store.get('papers', el.dataset.id); Store.put('papers', { ...p, status: el.value }); }
    else if (el.dataset.act === 'ptags') { const p = Store.get('papers', el.dataset.id); Store.put('papers', { ...p, tags: [...new Set(el.value.split(',').map((t) => t.trim().toLowerCase().replace(/^#/, '')).filter(Boolean))] }); }
  });
  $('#setBtn').addEventListener('click', settingsModal);
  $('#updBtn').addEventListener('click', showUpdates);

  /* boot */
  Graph.init($('#graph'), { select: (id) => { if (id) openId(id); } });
  Store.on(() => { rebuild(); syncWrite(); });
  Store.init().then(async (ok) => {
    const st = $('#storeState');
    if (!ok) { st.textContent = '● Memory only'; st.className = 'warn'; }
    Store.all('concepts').forEach((c) => { if (c.loading || c.err) Store.put('concepts', { ...c, loading: false, err: false }); });
    rebuild();
    const h = Store.meta('syncDir');
    if (h && h.queryPermission && (await h.queryPermission({ mode: 'readwrite' })) === 'granted') S.sync = h;
    await discover(); await checkUpdates();
  });
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloaded && navigator.serviceWorker.controller) { reloaded = true; toast('SYNAPSE updated'); } });
  }
})();
