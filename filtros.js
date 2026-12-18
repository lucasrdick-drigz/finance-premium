/* Filtros avançados de Lançamentos (painel recolhido "Mais filtros") */
const NONE = '__none__';
const txf = { cats: new Set(), pays: new Set() };
const fval = (id) => (document.getElementById(id)?.value || '').trim();
const fcents = (id) => { const s = fval(id); return s && /\d/.test(s) ? Math.round(parseMoney(s) * 100) : null; };
const addDaysISO = (iso, n) => { const [y, m, d] = iso.split('-').map(Number); return toISODate(new Date(y, m - 1, d + n)); };

function toggleTxFilters() {
  const open = document.getElementById('tx-adv').classList.toggle('open');
  document.getElementById('tx-more-btn').setAttribute('aria-expanded', String(open));
}

function txPayKey(t) {
  const pm = paymentMethods.find(p => p.id === t.payment_method_id) || paymentMethods.find(p => p.name === t.payment);
  return pm ? pm.id : NONE;
}

function txChip(kind, key, label) {
  return `<button type="button" class="chip ${txf[kind].has(key) ? 'on' : ''}" onclick="txToggleChip('${kind}','${key}')">${label}</button>`;
}

function renderTxFilterChips() {
  const catBox = document.getElementById('tx-chips-cat');
  const payBox = document.getElementById('tx-chips-pay');
  if (!catBox || !payBox) return;
  // Some da seleção o que não existe mais (categoria ou forma apagada)
  txf.cats.forEach(k => { if (k !== NONE && !categories.some(c => c.id === k)) txf.cats.delete(k); });
  txf.pays.forEach(k => { if (k !== NONE && !paymentMethods.some(p => p.id === k)) txf.pays.delete(k); });
  catBox.innerHTML = categories.map(c => txChip('cats', c.id, `${esc(c.icon || '•')} ${esc(c.name)}`)).join('')
    + txChip('cats', NONE, 'Sem categoria');
  payBox.innerHTML = paymentMethods.map(p => txChip('pays', p.id, esc(p.name))).join('')
    + txChip('pays', NONE, 'Sem forma');
}

function txToggleChip(kind, key) {
  if (txf[kind].has(key)) txf[kind].delete(key); else txf[kind].add(key);
  renderTxFilterChips();
  renderTransactions();
}

function txQuickPeriod(v) {
  const n = new Date(), y = n.getFullYear(), m = n.getMonth();
  const ranges = {
    month: [new Date(y, m, 1), new Date(y, m + 1, 0)],
    prev: [new Date(y, m - 1, 1), new Date(y, m, 0)],
    d30: [new Date(y, m, n.getDate() - 29), n],
    year: [new Date(y, 0, 1), new Date(y, 11, 31)]
  };
  if (!ranges[v]) return;
  document.getElementById('tx-f-from').value = toISODate(ranges[v][0]);
  document.getElementById('tx-f-to').value = toISODate(ranges[v][1]);
  document.getElementById('tx-f-quick').value = '';
  renderTransactions();
}

function txAdvancedMatch(t) {
  const from = fval('tx-f-from'), to = fval('tx-f-to');
  if (from && t.date < from) return false;
  if (to && t.date > to) return false;
  if (txf.cats.size && !txf.cats.has(t.category_id || NONE)) return false;
  if (txf.pays.size && !txf.pays.has(txPayKey(t))) return false;
  const min = fcents('tx-f-min'), max = fcents('tx-f-max'), c = Math.round(Number(t.amount) * 100);
  if (min !== null && c < min) return false;
  if (max !== null && c > max) return false;
  const due = fval('tx-f-due');
  if (due) {
    // Vencimento só faz sentido para despesa ainda não paga
    if (t.type !== 'despesa' || t.is_liquidated) return false;
    const d = t.due_date || t.date, today = todayISO();
    if (due === 'late' && !(d < today)) return false;
    if (due === 'today' && d !== today) return false;
    if (due === 'd7' && !(d >= today && d <= addDaysISO(today, 7))) return false;
    if (due === 'd30' && !(d >= today && d <= addDaysISO(today, 30))) return false;
  }
  return true;
}

function txSorter() {
  const by = {
    'date-desc': (a, b) => b.date.localeCompare(a.date),
    'date-asc': (a, b) => a.date.localeCompare(b.date),
    'amount-desc': (a, b) => Number(b.amount) - Number(a.amount),
    'amount-asc': (a, b) => Number(a.amount) - Number(b.amount),
    'desc': (a, b) => String(a.description).localeCompare(String(b.description), 'pt-BR')
  };
  return by[fval('tx-f-sort')] || by['date-desc'];
}

function updateTxFilterState() {
  const adv = [fval('tx-f-from'), fval('tx-f-to'), fval('tx-f-min'), fval('tx-f-max'), fval('tx-f-due')].filter(Boolean).length
    + (txf.cats.size ? 1 : 0) + (txf.pays.size ? 1 : 0)
    + (fval('tx-f-sort') && fval('tx-f-sort') !== 'date-desc' ? 1 : 0);
  const basic = [fval('tx-search'), fval('tx-f-type'), fval('tx-f-status')].filter(Boolean).length;
  const btn = document.getElementById('tx-more-btn');
  if (btn) btn.textContent = '⚙ Mais filtros' + (adv ? ` (${adv})` : '');
  const clear = document.getElementById('tx-clear-btn');
  if (clear) clear.style.display = adv + basic ? '' : 'none';
}

function txClearFilters() {
  ['tx-search', 'tx-f-type', 'tx-f-status', 'tx-f-from', 'tx-f-to', 'tx-f-min', 'tx-f-max', 'tx-f-due', 'tx-f-quick']
    .forEach(id => { document.getElementById(id).value = ''; });
  document.getElementById('tx-f-sort').value = 'date-desc';
  txf.cats.clear(); txf.pays.clear();
  renderTxFilterChips();
  renderTransactions();
}
