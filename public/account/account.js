// Account page: sign in, create an account, and manage it once signed in.
(() => {
  const { auth } = window.HLA;
  const $ = (sel) => document.querySelector(sel);
  const params = new URLSearchParams(location.search);
  const next = params.has('next') ? auth.safeNext(params.get('next')) : null;

  // ---------- which view to show ----------

  function show(view) {
    document.querySelectorAll('[data-view]').forEach((el) => {
      el.hidden = el.dataset.view !== view;
    });
  }

  function render() {
    if (auth.status === 'loading') return show('loading');
    if (auth.status === 'offline') return show('offline');
    const user = auth.user;
    if (!user) {
      $('#title').textContent = 'Sign in';
      $('#subtitle').textContent = next
        ? 'Sign in to keep going. One account works across the whole Homelight Archive.'
        : 'One login for every game and tool on the Homelight Archive.';
      return show('signed-out');
    }
    // Arrived here from a game or tool that needs an account: go back to it.
    if (next) {
      location.replace(next);
      return;
    }
    $('#title').textContent = `Hello, ${user.displayName}`;
    $('#subtitle').textContent = 'Manage the account you use across the Homelight Archive.';
    $('#fact-username').textContent = user.username;
    $('#fact-since').textContent = formatDate(user.createdAt);
    const display = $('#profile-display');
    if (document.activeElement !== display) display.value = user.displayName;
    document.querySelectorAll('input[name="username"][hidden]').forEach((i) => (i.value = user.username));
    show('signed-in');
  }

  function formatDate(sqlite) {
    // SQLite datetime('now') is UTC without a zone: "2026-12-18 17:20:00".
    const d = new Date(`${String(sqlite).replace(' ', 'T')}Z`);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
  }

  // ---------- form helpers ----------

  const message = (form) => form.querySelector('.message');
  function say(form, text, kind = 'error') {
    const m = message(form);
    m.className = `message ${kind}`;
    m.textContent = text;
  }

  // Runs an async action with the submit button disabled; shows its error.
  async function submitting(form, action) {
    const button = form.querySelector('[type="submit"]');
    say(form, '');
    button.disabled = true;
    try {
      await action();
    } catch (err) {
      say(form, err.message || 'Something went wrong. Please try again.');
    } finally {
      button.disabled = false;
    }
  }

  // ---------- tabs ----------

  const tabs = [$('#tab-signin'), $('#tab-register')];
  function selectTab(tab, focus = false) {
    for (const t of tabs) {
      const selected = t === tab;
      t.setAttribute('aria-selected', String(selected));
      t.tabIndex = selected ? 0 : -1;
      document.getElementById(t.getAttribute('aria-controls')).hidden = !selected;
    }
    if (focus) tab.focus();
    const form = document.getElementById(tab.getAttribute('aria-controls'));
    form.querySelector('input:not([hidden])').focus({ preventScroll: true });
  }
  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => selectTab(tab));
    tab.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        selectTab(tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length], true);
      }
    });
  });
  if (params.get('mode') === 'register') selectTab(tabs[1]);

  // ---------- signed out ----------

  $('#form-signin').addEventListener('submit', (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const username = form.username.value.trim();
    const password = form.password.value;
    if (!username || !password) return say(form, 'Enter your username and password.');
    submitting(form, async () => {
      await auth.login(username, password);
      form.reset();
    });
  });

  $('#form-register').addEventListener('submit', (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const username = form.username.value.trim();
    const password = form.password.value;
    if (!/^[A-Za-z0-9_.-]{3,32}$/.test(username)) {
      return say(form, 'Username must be 3–32 letters, numbers, dots, dashes or underscores.');
    }
    if (password.length < 8) return say(form, 'Password must be at least 8 characters.');
    if (password !== form.confirm.value) return say(form, "The two passwords don't match.");
    submitting(form, async () => {
      await auth.register(username, password, form.displayName.value.trim());
      form.reset();
    });
  });

  // ---------- signed in ----------

  $('#form-profile').addEventListener('submit', (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    submitting(form, async () => {
      const user = await auth.updateProfile({ displayName: form.displayName.value });
      form.displayName.value = user.displayName;
      say(form, 'Saved.', 'ok');
    });
  });

  $('#form-password').addEventListener('submit', (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    if (!form.currentPassword.value) return say(form, 'Enter your current password.');
    if (form.newPassword.value.length < 8) return say(form, 'New password must be at least 8 characters.');
    if (form.newPassword.value !== form.confirm.value) return say(form, "The two new passwords don't match.");
    submitting(form, async () => {
      await auth.changePassword(form.currentPassword.value, form.newPassword.value);
      form.reset();
      say(form, 'Password changed. Other browsers have been signed out.', 'ok');
    });
  });

  async function signOut(everywhere, button) {
    button.disabled = true;
    try {
      await auth.logout({ everywhere });
    } catch (err) {
      const m = $('#signout-message');
      m.className = 'message error';
      m.textContent = err.message;
    } finally {
      button.disabled = false;
    }
  }
  $('#signout').addEventListener('click', (e) => signOut(false, e.currentTarget));
  $('#signout-all').addEventListener('click', (e) => signOut(true, e.currentTarget));

  $('#form-delete').addEventListener('submit', (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    if (!form.password.value) return say(form, 'Enter your password to confirm.');
    if (!confirm('Delete your Homelight Archive account and everything saved to it? This cannot be undone.')) return;
    submitting(form, async () => {
      await auth.deleteAccount(form.password.value);
      form.reset();
    });
  });

  $('#retry').addEventListener('click', () => auth.refresh());

  document.addEventListener('hla:auth', render);
  render();
})();
