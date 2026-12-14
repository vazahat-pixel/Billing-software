/** '2026-04-01' -> '2026-27', the form company settings keep the working year in. */
export function fyLabelOf(from) {
  const y = Number(String(from || '').slice(0, 4));
  return y ? `${y}-${String((y + 1) % 100).padStart(2, '0')}` : '';
}

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/**
 * JSM's report dates for the chosen year: From = its first day, To = today while the year is running, its last
 * day once it is over. No year chosen = the year today falls in.
 */
export function periodOfYear(label, now = new Date()) {
  const today = iso(now);
  const y = /^\d{4}/.test(String(label || '')) ? Number(String(label).slice(0, 4)) : (now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1);
  const from = `${y}-04-01`;
  const end = `${y + 1}-03-31`;
  return { year: y, from, to: today >= from && today <= end ? today : end, end, today };
}
