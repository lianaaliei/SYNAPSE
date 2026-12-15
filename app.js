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
