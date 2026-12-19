// Renders a catalog.json (the list of games or tools) as searchable cards.
//
//   <div data-catalog="/games/catalog.json" data-noun="game"></div>
//
// Each item in catalog.json:
//   slug         folder name under /games or /tools
//   name         shown on the card
//   path         link, usually "/games/<slug>/"
//   description  one or two sentences
//   tags         ["cards", "strategy"]          optional
//   status       "ready" | "beta" | "coming-soon" (not linked yet)
//   account      "none" | "optional" | "required" (uses the site login)
//   color        card color when there's no thumbnail, e.g. "#c2410c"
//   thumbnail    image path, 16:9 works best    optional
//   ownServer    true for an app with its own Node server (not a folder here)
(() => {
  const STATUS = { beta: 'Beta', 'coming-soon': 'Coming soon' };
  const ACCOUNT = { optional: 'Saves with your account', required: 'Needs an account' };

  const escape = (s) =>
    String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  function seeded(text) {
    let h = 2166136261;
    for (const ch of text) h = Math.imul(h ^ ch.codePointAt(0), 16777619);
    return () => {
      h = Math.imul(h ^ (h >>> 15), 2246822507);
      h = Math.imul(h ^ (h >>> 13), 3266489909);
      return ((h ^= h >>> 16) >>> 0) / 4294967296;
    };
  }

  // A card picture made of the site's bouncing balls, the same every time for
  // a given item.
  function art(item) {
    const rand = seeded(item.slug || item.name);
    const base = item.color || `hsl(${Math.floor(rand() * 360)} 55% 45%)`;
    const circles = Array.from({ length: 5 }, () => {
      const r = 18 + rand() * 46;
      return `<circle cx="${(rand() * 320).toFixed(1)}" cy="${(rand() * 180).toFixed(1)}" r="${r.toFixed(1)}"
        fill="hsl(${Math.floor(rand() * 360)} 80% 62%)" opacity="${(0.35 + rand() * 0.4).toFixed(2)}"/>`;
    }).join('');
    const initial = escape((item.name || '?').trim().charAt(0).toUpperCase());
    return `<svg viewBox="0 0 320 180" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <rect width="320" height="180" fill="${escape(base)}"/>${circles}
      <text x="24" y="150" fill="#fff" font-size="88" font-weight="600"
        font-family="'Iowan Old Style','Palatino Linotype',Palatino,Georgia,serif" opacity="0.92">${initial}</text></svg>`;
  }

  function card(item) {
    const ready = item.status !== 'coming-soon' && item.path;
    const tag = ready ? 'a' : 'div';
    const attrs = ready ? `href="${escape(item.path)}"` : 'aria-disabled="true"';
    const picture = item.thumbnail
      ? `<img src="${escape(item.thumbnail)}" alt="" loading="lazy">`
      : art(item);
    const status = STATUS[item.status] ? `<span class="badge">${STATUS[item.status]}</span>` : '';
    const account = ACCOUNT[item.account] ? `<span class="badge account">${ACCOUNT[item.account]}</span>` : '';
    const tags = (item.tags ?? []).map((t) => `<span class="tag">${escape(t)}</span>`).join('');
    return `<li><${tag} class="card" ${attrs}>
      <div class="card-art">${picture}${status}${account}</div>
      <div class="card-body">
        <h2>${escape(item.name)}</h2>
        ${item.description ? `<p>${escape(item.description)}</p>` : ''}
        ${tags ? `<div class="card-meta">${tags}</div>` : ''}
      </div></${tag}></li>`;
  }

  async function mount(root) {
    const noun = root.dataset.noun || 'item';
    const plural = (n) => `${n} ${noun}${n === 1 ? '' : 's'}`;
    root.innerHTML = `<p class="empty">Loading…</p>`;

    let items;
    try {
      const res = await fetch(root.dataset.catalog, { cache: 'no-cache' });
      if (!res.ok) throw new Error(res.status);
      items = (await res.json()).items ?? [];
    } catch {
      root.innerHTML = `<div class="empty"><p>The ${noun} list couldn't be loaded.</p>
        <button class="btn btn-quiet" type="button">Try again</button></div>`;
      root.querySelector('button').addEventListener('click', () => mount(root));
      return;
    }

    if (!items.length) {
      root.innerHTML = `<div class="empty"><p>No ${noun}s here yet. Check back soon.</p></div>`;
      return;
    }

    const tags = [...new Set(items.flatMap((i) => i.tags ?? []))].sort((a, b) => a.localeCompare(b));
    root.innerHTML = `
      <div class="toolbar">
        <label class="visually-hidden" for="catalog-search">Search ${noun}s</label>
        <input id="catalog-search" type="search" placeholder="Search ${noun}s" autocomplete="off">
        ${
          tags.length
            ? `<div class="chips" role="group" aria-label="Filter by tag">
                 <button class="chip" type="button" data-tag="" aria-pressed="true">All</button>
                 ${tags.map((t) => `<button class="chip" type="button" data-tag="${escape(t)}" aria-pressed="false">${escape(t)}</button>`).join('')}
               </div>`
            : ''
        }
        <span class="count" aria-live="polite"></span>
      </div>
      <ul class="grid"></ul>
      <div class="empty" hidden><p></p><button class="btn btn-quiet" type="button">Show all ${noun}s</button></div>`;

    const search = root.querySelector('input');
    const grid = root.querySelector('.grid');
    const count = root.querySelector('.count');
    const none = root.querySelector('.empty');
    let activeTag = '';

    const update = () => {
      const q = search.value.trim().toLowerCase();
      const shown = items.filter((i) => {
        if (activeTag && !(i.tags ?? []).includes(activeTag)) return false;
        if (!q) return true;
        return [i.name, i.description, ...(i.tags ?? [])].join(' ').toLowerCase().includes(q);
      });
      grid.innerHTML = shown.map(card).join('');
      count.textContent = shown.length === items.length ? plural(items.length) : `${shown.length} of ${plural(items.length)}`;
      none.hidden = shown.length > 0;
      if (!shown.length) {
        none.querySelector('p').textContent = q ? `No ${noun}s match “${search.value.trim()}”.` : `No ${noun}s with that tag.`;
      }
    };

    search.addEventListener('input', update);
    root.querySelectorAll('.chip').forEach((chip) =>
      chip.addEventListener('click', () => {
        activeTag = chip.dataset.tag;
        root.querySelectorAll('.chip').forEach((c) => c.setAttribute('aria-pressed', String(c === chip)));
        update();
      }),
    );
    none.querySelector('button').addEventListener('click', () => {
      search.value = '';
      activeTag = '';
      root.querySelectorAll('.chip').forEach((c) => c.setAttribute('aria-pressed', String(c.dataset.tag === '')));
      update();
      search.focus();
    });
    update();
  }

  const start = () => document.querySelectorAll('[data-catalog]').forEach(mount);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
