# 🕸 SYNAPSE

**The Researcher's Second Brain: turn scattered papers and notes into a searchable knowledge network.**

Search millions of scholarly works, save the ones that matter, write linked notes, and watch your library grow into an interactive 2D or 3D graph of papers, concepts and ideas. Everything stays on your device, with no sign-up and no server.

[Features](#-features) · [How it works](#-how-it-works) · [Run it](#-run-it-locally) · [Deploy](#-deploy-for-free) · [Structure](#-project-structure)

---

## ✨ Features

### 🔎 Search and collect
- Live search across **OpenAlex**, **Europe PMC** and **Crossref**, merged and de-duplicated
- Add papers by **DOI**, by manual entry, or import **BibTeX**, **RIS** or **JSON** files
- One-click **demo library** to explore the app

### 🕸 Knowledge graph
- Papers, concepts and notes as an interactive network in **2D or 3D**
- Citation edges and similarity edges, with an adjustable similarity threshold
- Filters by type (papers, concepts, notes), year and tag
- Search results light up on the graph, along with the shortest path connecting the top matches
- Zoom, pan, fit to screen and focus on any node

### 📝 Linked notes
- Markdown editor with live preview, formatting toolbar and math (`$E = mc^2$`)
- Link any concept or paper with `[[double brackets]]`
- **Backlinks** on every paper and concept

### 🎓 Learn
- Concepts are linked automatically as you save papers
- Concept pages with a Wikipedia summary and a **prerequisite tree**
- Mark concepts as *Learning* or *Known* to build a personal **study path**

### 📊 Dashboard
- Counts of papers, notes, concepts and connections
- Reading status (To read, Reading, Done) and papers per year
- Top concepts and recent notes
- **Discover:** the newest works in your top concepts
- **Updates:** new papers citing the ones you saved

### 💾 Your data, your device
- Stored locally in **IndexedDB**; no accounts, no tracking
- Full **JSON backup** and restore, plus **BibTeX export**
- Optional **sync folder**: writes `synapse-library.json` to any folder you choose (for example a cloud-synced one) after every change, in browsers that support folder access
- Installable and offline-ready (**PWA**)

---

## ⚙️ How it works

- **Smart search:** BM25 ranking over your library, expanded with concept names and common synonyms
- **Similarity:** TF-IDF vectors compare papers and notes, and pairs above the threshold are connected
- **Concepts:** pulled from OpenAlex and linked across every paper that shares them
- **Graph:** a force-directed layout drawn on Canvas, with an optional 3D projection

---

## 🚀 Run it locally

No build step and no dependencies.

```bash
python3 -m http.server 8000
# open http://localhost:8000
```

Serving over HTTP is recommended so storage, live search and offline mode work properly.

---

## 🌐 Deploy for free

The app is fully static, so any static host works.

**GitHub Pages**
1. Create a public repository and upload all files in this folder.
2. Go to **Settings → Pages**, choose *Deploy from a branch*, branch `main`, folder `/ (root)`.
3. The site goes live at `https://<username>.github.io/<repo-name>/`.

**Netlify or Cloudflare Pages:** drag and drop the folder, no settings needed.

---

## 🗂 Project structure

```
index.html      layout
app.css         styles and responsive layout
app.js          search, model, views, notes, dashboard, import and export
graph.js        2D and 3D force-directed graph
sources.js      OpenAlex, Europe PMC, Crossref and Wikipedia clients, file parsers
store.js        local library in IndexedDB
manifest.json   app manifest
sw.js           service worker (app shell cache, network-first for live data)
```

**Tech stack:** HTML, CSS and vanilla JavaScript · Canvas · IndexedDB · File System Access API · Service Worker. No frameworks and no external libraries.

---

## 📚 Data sources

- [OpenAlex](https://openalex.org): scholarly works, concepts and citations
- [Europe PMC](https://europepmc.org): life-science literature
- [Crossref](https://www.crossref.org): DOI metadata
- [Wikipedia](https://www.wikipedia.org): concept summaries (CC BY-SA)

> 💡 Your library lives in this browser only. Export a backup regularly or turn on the sync folder.
