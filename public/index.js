// Shows how many games and tools there are on the home page's two links.
document.querySelectorAll('[data-count]').forEach(async (el) => {
  try {
    const res = await fetch(el.dataset.count, { cache: 'no-cache' });
    if (!res.ok) return;
    const items = (await res.json()).items ?? [];
    const ready = items.filter((i) => i.status !== 'coming-soon').length;
    const soon = items.length - ready;
    const noun = (n) => `${n} ${el.dataset.noun}${n === 1 ? '' : 's'}`;
    if (ready && soon) el.textContent = `${noun(ready)}, ${soon} on the way`;
    else if (ready) el.textContent = noun(ready);
    else if (soon) el.textContent = `${noun(soon)} on the way`;
  } catch {
    // Keep the default text.
  }
});
