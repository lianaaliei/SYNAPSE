/* SYNAPSE — live scholarly sources (OpenAlex, Europe PMC, Crossref, Wikipedia) and file imports. */
const Sources = (() => {
  const OA = 'https://api.openalex.org';
  const SEL = 'id,doi,title,publication_year,authorships,primary_location,cited_by_count,abstract_inverted_index,topics,concepts,referenced_works,related_works';
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const short = (id) => (id ? String(id).split('/').pop() : '');
  const strip = (s) => String(s || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const cleanDoi = (d) => (d ? String(d).trim().replace(/^https?:\/\/(dx\.)?doi\.org\//i, '').replace(/^doi:\s*/i, '').toLowerCase() : '');
  const normTitle = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }

  /* OpenAlex calls go one at a time with a gap, and repeat answers are reused for 10 minutes, to stay under its rate limit */
  let oaChain = Promise.resolve();
  const memo = new Map();
  function getJSON(url, retry429 = false, timeout = 15000) {
    const hit = memo.get(url);
    if (hit && Date.now() - hit.t < 600000) return hit.p;
    let p;
    if (url.startsWith(OA)) {
      p = oaChain.then(() => fetchJSON(url, retry429, timeout));
      oaChain = p.catch(() => {}).then(() => sleep(350));
    } else p = fetchJSON(url, retry429, timeout);
    memo.set(url, { t: Date.now(), p });
    p.catch(() => memo.delete(url));
    return p;
  }
  async function fetchJSON(url, retry429, timeout) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeout);
    try {
      let r = await fetch(url, { signal: ctl.signal });
      if (r.status === 429 && retry429) { await sleep(1500); r = await fetch(url, { signal: ctl.signal }); }
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    } finally { clearTimeout(t); }
  }

  function finish(p) {
    p.doi = cleanDoi(p.doi);
    p.title = strip(p.title) || 'Untitled';
    p.authors = (p.authors || []).filter(Boolean);
    p.year = p.year ? parseInt(p.year, 10) || null : null;
    p.concepts = (p.concepts || []).filter((c) => c && c.name);
    p.refs = p.refs || [];
    p.id = 'p:' + (p.doi ? 'doi:' + p.doi : p.oaId || 't:' + hash(normTitle(p.title)));
    p.key = p.doi || normTitle(p.title).slice(0, 90);
    return p;
  }
  function invAbs(inv) {
    if (!inv) return '';
    const w = [];
    for (const [k, ps] of Object.entries(inv)) ps.forEach((i) => (w[i] = k));
    return w.filter(Boolean).join(' ');
  }
  function fromOA(w) {
    const topic = (w.topics || [])[0];
    const concepts = (w.concepts || []).filter((c) => c.level >= 1 && c.score >= 0.3).slice(0, 6)
      .map((c) => ({ name: c.display_name, oaId: short(c.id), score: c.score }));
    if (topic) concepts.unshift({ name: topic.display_name, oaId: short(topic.id), score: topic.score });
    return finish({
      oaId: short(w.id), doi: w.doi, title: w.title || w.display_name, year: w.publication_year,
      authors: (w.authorships || []).map((a) => a.author && a.author.display_name),
      venue: (w.primary_location && w.primary_location.source && w.primary_location.source.display_name) || '',
      url: (w.primary_location && w.primary_location.landing_page_url) || w.doi || w.id,
      abstract: invAbs(w.abstract_inverted_index), cited: w.cited_by_count || 0, concepts,
      refs: (w.referenced_works || []).map(short), related: (w.related_works || []).slice(0, 10).map(short), source: 'OpenAlex',
    });
  }
  function fromEPMC(r) {
    const kw = (r.keywordList && r.keywordList.keyword) || [];
    const mesh = ((r.meshHeadingList && r.meshHeadingList.meshHeading) || []).slice(0, 5).map((m) => m.descriptorName);
    return finish({
      doi: r.doi, title: r.title, year: r.pubYear,
      authors: r.authorList && r.authorList.author ? r.authorList.author.map((a) => a.fullName || [a.firstName, a.lastName].join(' ')) : String(r.authorString || '').replace(/\.$/, '').split(', '),
      venue: (r.journalInfo && r.journalInfo.journal && r.journalInfo.journal.title) || r.bookOrReportDetails?.publisher || '',
      url: r.doi ? 'https://doi.org/' + r.doi : `https://europepmc.org/article/${r.source}/${r.id}`,
      abstract: strip(r.abstractText), cited: r.citedByCount || 0,
      concepts: [...new Set([...kw.slice(0, 5), ...mesh])].map((n) => ({ name: n, score: 0.5 })), source: 'Europe PMC',
    });
  }
  function fromCR(it) {
    const y = (it.issued && it.issued['date-parts'] && it.issued['date-parts'][0][0]) || (it.published && it.published['date-parts'][0][0]);
    return finish({
      doi: it.DOI, title: (it.title || [])[0], year: y,
      authors: (it.author || []).map((a) => a.name || [a.given, a.family].filter(Boolean).join(' ')),
      venue: (it['container-title'] || [])[0] || it.publisher || '', url: it.URL || (it.DOI ? 'https://doi.org/' + it.DOI : ''),
      abstract: strip(it.abstract).replace(/^Abstract\s*/i, ''), cited: it['is-referenced-by-count'] || 0,
      concepts: (it.subject || []).slice(0, 5).map((n) => ({ name: n, score: 0.4 })), source: 'Crossref',
    });
  }
  function merge(list) {
    const out = new Map();
    for (const p of list) {
      if (!p.title || p.title === 'Untitled') continue;
      const k = p.doi || normTitle(p.title).slice(0, 90);
      const tk = normTitle(p.title).slice(0, 90);
      const hit = out.get(k) || out.get(tk);
      if (!hit) { out.set(k, p); out.set(tk, p); continue; }
      for (const f of ['abstract', 'venue', 'year', 'doi', 'oaId', 'url']) if (!hit[f] && p[f]) hit[f] = p[f];
      if (!hit.concepts.length) hit.concepts = p.concepts;
      if (!hit.authors.length) hit.authors = p.authors;
      if (!hit.also) hit.also = [];
      hit.also.push(p.source);
    }
    return [...new Set(out.values())].map(finish);
  }

  async function search(q) {
    const e = encodeURIComponent(q);
    const jobs = [
      getJSON(`${OA}/works?search=${e}&per_page=25&select=${SEL}`, true).then((j) => j.results.map(fromOA)),
      getJSON(`https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=${e}&format=json&pageSize=25&resultType=core`).then((j) => (j.resultList?.result || []).map(fromEPMC)),
      getJSON(`https://api.crossref.org/works?query=${e}&rows=20`).then((j) => (j.message?.items || []).map(fromCR)),
    ];
    const names = ['OpenAlex', 'Europe PMC', 'Crossref'];
    const got = await Promise.allSettled(jobs);
    const status = got.map((g, i) => `${names[i]} ${g.status === 'fulfilled' ? g.value.length : 'unavailable'}`);
    return { items: merge(got.flatMap((g) => (g.status === 'fulfilled' ? g.value : []))), status };
  }
  async function byDoi(doi) {
    doi = cleanDoi(doi);
    try { return fromOA(await getJSON(`${OA}/works/doi:${encodeURIComponent(doi)}`, true)); }
    catch (e) { return fromCR((await getJSON(`https://api.crossref.org/works/${encodeURIComponent(doi)}`)).message); }
  }
  async function works(filter, n = 10) {
    const j = await getJSON(`${OA}/works?filter=${filter}&sort=publication_date:desc&per_page=${n}&select=${SEL}`, true);
    return j.results.map(fromOA);
  }
  const discover = (oaId) => works((oaId[0] === 'T' ? 'topics.id:' : 'concepts.id:') + oaId, 6);
  const citing = (ids) => works('cites:' + ids.join('|'), 25);

  /* concept prerequisites: OpenAlex ancestors (concepts) or domain → field → subfield (topics) */
  async function conceptInfo(name, oaId) {
    if (!oaId || !/^[CT]\d+/.test(oaId)) {
      const j = await getJSON(`${OA}/concepts?search=${encodeURIComponent(name)}&per_page=1`, true);
      if (!j.results.length) return { ancestors: [], related: [] };
      oaId = short(j.results[0].id);
    }
    if (oaId[0] === 'T') {
      const t = await getJSON(`${OA}/topics/${oaId}`, true);
      const anc = [t.domain, t.field, t.subfield].filter(Boolean).map((a, i) => ({ name: a.display_name, level: i }));
      return { oaId, level: 3, ancestors: anc, related: (t.siblings || []).slice(0, 6).map((s) => ({ name: s.display_name, oaId: short(s.id) })), description: t.description || '' };
    }
    const c = await getJSON(`${OA}/concepts/${oaId}`, true);
    return {
      oaId, level: c.level, description: c.description || '',
      ancestors: (c.ancestors || []).map((a) => ({ name: a.display_name, oaId: short(a.id), level: a.level })).sort((a, b) => a.level - b.level),
      related: (c.related_concepts || []).slice(0, 8).map((r) => ({ name: r.display_name, oaId: short(r.id), level: r.level })),
    };
  }
  async function wiki(name) {
    const j = await getJSON(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(name.replace(/ /g, '_'))}`);
    return { extract: j.extract || '', url: j.content_urls?.desktop?.page || '', thumb: j.thumbnail?.source || '' };
  }

  /* imports */
  function parseBib(text) {
    const out = [];
    const re = /@(\w+)\s*\{\s*([^,\s]*)\s*,/g;
    let m;
    while ((m = re.exec(text))) {
      if (/^(comment|string|preamble)$/i.test(m[1])) continue;
      let i = re.lastIndex; const f = {};
      while (i < text.length) {
        while (/[\s,]/.test(text[i] || '')) i++;
        if (text[i] === '}' || i >= text.length) { i++; break; }
        const eq = text.indexOf('=', i); if (eq < 0) break;
        const name = text.slice(i, eq).trim().toLowerCase(); i = eq + 1;
        while (/\s/.test(text[i])) i++;
        let val = '';
        if (text[i] === '{') { let d = 0, s = i; do { if (text[i] === '{') d++; else if (text[i] === '}') d--; i++; } while (d > 0 && i < text.length); val = text.slice(s + 1, i - 1); }
        else if (text[i] === '"') { const s = ++i; while (i < text.length && !(text[i] === '"' && text[i - 1] !== '\\')) i++; val = text.slice(s, i); i++; }
        else { const s = i; while (i < text.length && !/[,}]/.test(text[i])) i++; val = text.slice(s, i).trim(); }
        f[name] = val.replace(/[{}]/g, '').replace(/\s+/g, ' ').trim();
      }
      re.lastIndex = i;
      if (!f.title) continue;
      out.push(finish({
        title: f.title, year: f.year, doi: f.doi, abstract: f.abstract || '', url: f.url || (f.doi ? 'https://doi.org/' + cleanDoi(f.doi) : ''),
        authors: (f.author || '').split(/\s+and\s+/i).map((a) => (a.includes(',') ? a.split(',').reverse().join(' ').trim() : a.trim())),
        venue: f.journal || f.booktitle || f.publisher || '', concepts: (f.keywords || '').split(/[,;]/).map((k) => k.trim()).filter(Boolean).map((n) => ({ name: n, score: 0.5 })), source: 'BibTeX',
      }));
    }
    return out;
  }
  function parseRIS(text) {
    const out = []; let f = null;
    for (const line of text.split(/\r?\n/)) {
      const m = line.match(/^([A-Z][A-Z0-9])\s{1,2}-\s?(.*)$/);
      if (!m) continue;
      const [, k, v] = m;
      if (k === 'TY') { f = { au: [], kw: [] }; continue; }
      if (!f) continue;
      if (k === 'ER') {
        if (f.ti) out.push(finish({ title: f.ti, authors: f.au.map((a) => (a.includes(',') ? a.split(',').reverse().join(' ').trim() : a)), year: (f.py || '').slice(0, 4), venue: f.jo || '', doi: f.do, abstract: f.ab || '', url: f.ur || '', concepts: f.kw.map((n) => ({ name: n, score: 0.5 })), source: 'RIS' }));
        f = null; continue;
      }
      if (k === 'AU' || k === 'A1') f.au.push(v.trim());
      else if (k === 'KW') f.kw.push(v.trim());
      else if (k === 'TI' || k === 'T1') f.ti = f.ti || v;
      else if (k === 'PY' || k === 'Y1' || k === 'DA') f.py = f.py || v;
      else if (k === 'JO' || k === 'T2' || k === 'JF' || k === 'JA') f.jo = f.jo || v;
      else if (k === 'DO') f.do = v; else if (k === 'AB' || k === 'N2') f.ab = v; else if (k === 'UR') f.ur = f.ur || v;
    }
    return out;
  }
  function parseJSONList(arr) {
    return arr.filter((o) => o && o.title).map((o) => finish({
      title: Array.isArray(o.title) ? o.title[0] : o.title, doi: o.doi || o.DOI, abstract: o.abstract || '',
      year: o.year || o.issued?.['date-parts']?.[0]?.[0], venue: o.venue || o['container-title'] || o.journal || '',
      authors: (o.authors || o.author || []).map((a) => (typeof a === 'string' ? a : a.literal || [a.given, a.family].filter(Boolean).join(' '))),
      url: o.url || o.URL || '', concepts: (o.concepts || o.keywords || []).map((c) => (typeof c === 'string' ? { name: c, score: 0.5 } : c)), source: 'JSON',
    }));
  }
  return { search, byDoi, discover, citing, conceptInfo, wiki, parseBib, parseRIS, parseJSONList, finish, cleanDoi, normTitle };
})();
