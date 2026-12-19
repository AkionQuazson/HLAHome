// Homelight Archive: one login for every game and tool on the site.
//
// Add to any page under homelightarchive.com:
//
//   <script src="/shared/hla.js"></script>
//   <hla-bar></hla-bar>                     optional site bar with sign-in
//
// Then, from your own code:
//
//   const user = await HLA.auth.ready;      null when signed out
//   HLA.auth.onChange((user) => { ... });   sign-in or sign-out, in any tab
//   await HLA.auth.requireUser();           sends signed-out people to sign in
//   await HLA.data.set('my-game', 'save', { level: 3 });
//   const save = await HLA.data.get('my-game', 'save');   undefined if none
//
// The session lives in an HttpOnly cookie set by /api, so page scripts never
// see or store a token.
(() => {
  if (window.HLA?.auth) return;

  const API = '/api';
  const OFFLINE = "Can't reach the Homelight Archive account service right now.";

  class HLAError extends Error {
    constructor(status, message) {
      super(message);
      this.name = 'HLAError';
      this.status = status;
    }
  }

  // ---------- requests ----------

  let user; // undefined while loading, then a user object or null
  let status = 'loading'; // 'loading' | 'ready' | 'offline'
  const listeners = new Set();
  const channel = 'BroadcastChannel' in window ? new BroadcastChannel('hla-auth') : null;

  async function request(method, path, body) {
    const writes = method !== 'GET';
    let res;
    try {
      res = await fetch(API + path, {
        method,
        credentials: 'same-origin',
        headers: writes ? { 'Content-Type': 'application/json' } : {},
        // Every write is JSON, even an empty one: the server refuses anything else.
        body: writes ? JSON.stringify(body ?? {}) : undefined,
      });
    } catch {
      throw new HLAError(0, OFFLINE);
    }
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      // Not JSON: Apache answering because the API isn't behind it.
    }
    if (!res.ok) {
      if (res.status === 401 && user) setUser(null, { broadcast: true });
      if (!data) throw new HLAError(0, OFFLINE);
      throw new HLAError(res.status, data.error ?? `Request failed (${res.status})`);
    }
    return data;
  }

  // ---------- auth state ----------

  function emit() {
    for (const fn of listeners) {
      try {
        fn(user ?? null);
      } catch (err) {
        console.error(err);
      }
    }
    document.dispatchEvent(new CustomEvent('hla:auth', { detail: { user: user ?? null, status } }));
  }

  function setUser(next, { broadcast = false } = {}) {
    const changed = status !== 'ready' || JSON.stringify(next) !== JSON.stringify(user);
    user = next;
    status = 'ready';
    if (changed) emit();
    if (broadcast) channel?.postMessage('changed');
  }

  async function refresh() {
    try {
      const data = await request('GET', '/auth/me');
      setUser(data.user ?? null);
    } catch {
      const changed = status !== 'offline';
      user = null;
      status = 'offline';
      if (changed) emit();
    }
    return user;
  }

  // Another tab signed in or out.
  if (channel) channel.onmessage = () => refresh();
  // Coming back to a tab after a while: the session may have ended elsewhere.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && status !== 'loading') refresh();
  });

  // Only same-site paths are allowed as a place to return to after signing in.
  function safeNext(next) {
    return typeof next === 'string' && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/\\')
      ? next
      : '/';
  }

  const here = () => location.pathname + location.search + location.hash;

  const auth = {
    get user() {
      return user ?? null;
    },
    get status() {
      return status;
    },
    ready: null,
    refresh,
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    async login(username, password) {
      const data = await request('POST', '/auth/login', { username, password });
      setUser(data.user, { broadcast: true });
      return data.user;
    },
    async register(username, password, displayName) {
      const data = await request('POST', '/auth/register', { username, password, displayName });
      setUser(data.user, { broadcast: true });
      return data.user;
    },
    async logout({ everywhere = false } = {}) {
      await request('POST', '/auth/logout', { everywhere });
      setUser(null, { broadcast: true });
    },
    async updateProfile(changes) {
      const data = await request('PATCH', '/auth/me', changes);
      setUser(data.user, { broadcast: true });
      return data.user;
    },
    async changePassword(currentPassword, newPassword) {
      await request('POST', '/auth/password', { currentPassword, newPassword });
    },
    async deleteAccount(password) {
      await request('DELETE', '/auth/me', { password });
      setUser(null, { broadcast: true });
    },
    signInUrl(next = here()) {
      return `/account/?next=${encodeURIComponent(safeNext(next))}`;
    },
    safeNext,
    // Resolves with the user; sends a signed-out visitor to the sign-in page.
    async requireUser() {
      await auth.ready;
      if (!user && status === 'ready') location.assign(auth.signInUrl());
      return user ?? null;
    },
  };
  auth.ready = refresh();

  // ---------- per-user storage for games and tools ----------

  const seg = (s) => encodeURIComponent(s);
  const data = {
    async list(app) {
      return (await request('GET', `/data/${seg(app)}`)).keys;
    },
    async get(app, key) {
      try {
        return (await request('GET', `/data/${seg(app)}/${seg(key)}`)).value;
      } catch (err) {
        if (err.status === 404) return undefined;
        throw err;
      }
    },
    async set(app, key, value) {
      return (await request('PUT', `/data/${seg(app)}/${seg(key)}`, { value })).value;
    },
    async remove(app, key) {
      await request('DELETE', `/data/${seg(app)}/${seg(key)}`);
    },
  };

  window.HLA = Object.assign(window.HLA ?? {}, { version: 1, auth, data, HLAError });

  // ---------- <hla-bar> ----------

  const MARK = `<svg viewBox="0 0 32 32" aria-hidden="true" width="26" height="26">
    <circle cx="11" cy="12" r="7" fill="#f59e0b"/>
    <circle cx="21" cy="11" r="5" fill="#0d9488"/>
    <circle cx="18" cy="22" r="6" fill="#e11d48"/></svg>`;

  const BAR_CSS = `
    :host {
      --bar-ink: #2a2418;
      --bar-soft: #5f5641;
      --bar-bg: rgba(255, 254, 244, 0.9);
      --bar-line: rgba(70, 56, 20, 0.16);
      --bar-menu: #fffef4;
      --bar-accent: #b45309;
      --bar-on-accent: #fff;
      display: block;
      position: relative;
      z-index: 1000;
      font: 500 15px/1.4 system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
      color: var(--bar-ink);
    }
    @media (prefers-color-scheme: dark) {
      :host {
        --bar-ink: #f4efd9;
        --bar-soft: #bdb497;
        --bar-bg: rgba(29, 27, 20, 0.9);
        --bar-line: rgba(244, 230, 180, 0.14);
        --bar-menu: #242118;
        --bar-accent: #f59e0b;
        --bar-on-accent: #1c1405;
      }
    }
    :host([sticky]) { position: sticky; top: 0; }
    * { box-sizing: border-box; }
    .bar {
      display: flex; align-items: center; gap: 1.25rem;
      height: 56px; padding: 0 max(1rem, calc((100% - 1100px) / 2));
      background: var(--bar-bg); border-bottom: 1px solid var(--bar-line);
      backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px);
    }
    :host([overlay]) .bar { background: transparent; border-color: transparent; backdrop-filter: none; -webkit-backdrop-filter: none; }
    a { color: inherit; text-decoration: none; }
    a:focus-visible, button:focus-visible { outline: 2px solid #2563eb; outline-offset: 2px; border-radius: 6px; }
    .brand { display: flex; align-items: center; gap: 0.5rem; font: 600 1.1rem/1 'Iowan Old Style', 'Palatino Linotype', Palatino, Georgia, serif; white-space: nowrap; }
    nav { display: flex; gap: 0.25rem; }
    nav a { padding: 0.35rem 0.75rem; border-radius: 999px; color: var(--bar-soft); }
    nav a:hover { color: var(--bar-ink); background: var(--bar-line); }
    nav a[aria-current='page'] { color: var(--bar-ink); background: var(--bar-line); }
    .account { margin-left: auto; position: relative; }
    .signin { display: inline-block; padding: 0.4rem 1rem; border-radius: 999px; background: var(--bar-accent); color: var(--bar-on-accent); font-weight: 600; }
    .offline { color: var(--bar-soft); font-size: 0.85rem; }
    .who {
      display: flex; align-items: center; gap: 0.5rem; padding: 0.2rem 0.6rem 0.2rem 0.2rem;
      border: 1px solid var(--bar-line); border-radius: 999px; background: transparent;
      color: inherit; font: inherit; cursor: pointer; max-width: 14rem;
    }
    .who:hover { background: var(--bar-line); }
    .who .name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .avatar {
      flex: none; display: grid; place-items: center; width: 30px; height: 30px; border-radius: 50%;
      color: #fff; font-weight: 700; font-size: 0.9rem;
    }
    .menu {
      position: absolute; right: 0; top: calc(100% + 6px); min-width: 12rem; padding: 0.35rem;
      background: var(--bar-menu); border: 1px solid var(--bar-line); border-radius: 12px;
      box-shadow: 0 10px 30px rgba(0, 0, 0, 0.18);
    }
    .menu[hidden] { display: none; }
    .menu .meta { padding: 0.45rem 0.7rem; color: var(--bar-soft); font-size: 0.85rem; border-bottom: 1px solid var(--bar-line); margin-bottom: 0.25rem; }
    .menu a, .menu button {
      display: block; width: 100%; padding: 0.45rem 0.7rem; border: 0; border-radius: 8px;
      background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer;
    }
    .menu a:hover, .menu button:hover { background: var(--bar-line); }
    @media (max-width: 560px) {
      .bar { gap: 0.5rem; }
      .brand .label { display: none; }
      .who .name { display: none; }
      .who { padding: 0.2rem; }
    }
  `;

  const hue = (text) => {
    let h = 0;
    for (const ch of text) h = (h * 31 + ch.codePointAt(0)) % 360;
    return h;
  };
  const escape = (s) =>
    String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  class HLABar extends HTMLElement {
    connectedCallback() {
      if (this.shadowRoot) return;
      const root = this.attachShadow({ mode: 'open' });
      const path = location.pathname;
      const current = (prefix) => (path.startsWith(prefix) ? ' aria-current="page"' : '');
      root.innerHTML = `<style>${BAR_CSS}</style>
        <header class="bar">
          <a class="brand" href="/">${MARK}<span class="label">Homelight Archive</span></a>
          <nav aria-label="Site">
            <a href="/games/"${current('/games/')}>Games</a>
            <a href="/tools/"${current('/tools/')}>Tools</a>
          </nav>
          <div class="account" aria-live="polite"></div>
        </header>`;
      this.accountEl = root.querySelector('.account');
      this.render();
      // Fired on every change of user or status (loading → ready/offline).
      this.onAuth = () => this.render();
      document.addEventListener('hla:auth', this.onAuth);
      this.onDocClick = (e) => {
        if (!e.composedPath().includes(this)) this.closeMenu();
      };
      document.addEventListener('click', this.onDocClick);
    }

    disconnectedCallback() {
      document.removeEventListener('hla:auth', this.onAuth);
      document.removeEventListener('click', this.onDocClick);
    }

    closeMenu(focusButton = false) {
      const menu = this.accountEl.querySelector('.menu');
      const button = this.accountEl.querySelector('.who');
      if (!menu || menu.hidden) return;
      menu.hidden = true;
      button.setAttribute('aria-expanded', 'false');
      if (focusButton) button.focus();
    }

    render() {
      const slot = this.accountEl;
      const onAccountPage = location.pathname.startsWith('/account/');
      if (status === 'loading') {
        slot.innerHTML = '';
      } else if (status === 'offline') {
        slot.innerHTML = `<span class="offline" title="${escape(OFFLINE)}">Accounts offline</span>`;
      } else if (!user) {
        slot.innerHTML = onAccountPage ? '' : `<a class="signin" href="${escape(auth.signInUrl())}">Sign in</a>`;
      } else {
        const initial = (user.displayName || user.username).trim().charAt(0).toUpperCase();
        const color = `hsl(${hue(user.username)} 60% 42%)`;
        slot.innerHTML = `
          <button class="who" type="button" aria-expanded="false" aria-controls="hla-menu">
            <span class="avatar" style="background:${color}">${escape(initial)}</span>
            <span class="name">${escape(user.displayName)}</span>
          </button>
          <div class="menu" id="hla-menu" hidden>
            <div class="meta">Signed in as <strong>${escape(user.username)}</strong></div>
            <a href="/account/">Account settings</a>
            <button type="button" data-action="logout">Sign out</button>
          </div>`;
        const button = slot.querySelector('.who');
        const menu = slot.querySelector('.menu');
        button.addEventListener('click', () => {
          const open = menu.hidden;
          menu.hidden = !open;
          button.setAttribute('aria-expanded', String(open));
          if (open) menu.querySelector('a').focus();
        });
        menu.addEventListener('keydown', (e) => {
          if (e.key === 'Escape') this.closeMenu(true);
        });
        menu.querySelector('[data-action="logout"]').addEventListener('click', async (e) => {
          e.target.disabled = true;
          try {
            await auth.logout();
          } catch (err) {
            e.target.disabled = false;
            alert(err.message);
          }
        });
      }
    }
  }

  if (!customElements.get('hla-bar')) customElements.define('hla-bar', HLABar);
})();
