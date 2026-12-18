/* Importar extrato do C6 (PDF). O arquivo é lido só no navegador, nada é enviado para fora. */
const PDFJS_URL = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/';
let imp = null; // importação em andamento

const cents = (v) => Math.round(Number(v) * 100);
const brl = (s) => Math.round(parseFloat(s.replace(/[R$\s.]/g, '').replace(',', '.')) * 100);
const dayDiff = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 864e5;

function loadPdfJs() {
  if (window.pdfjsLib) return Promise.resolve();
  return new Promise((ok, fail) => {
    const s = document.createElement('script');
    s.src = PDFJS_URL + 'pdf.min.js';
    s.onload = () => { pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_URL + 'pdf.worker.min.js'; ok(); };
    s.onerror = () => fail(new Error('Não consegui carregar o leitor de PDF. Verifique a internet.'));
    document.head.appendChild(s);
  });
}

// Remonta as linhas do PDF a partir da posição de cada texto
async function pdfLines(file) {
  await loadPdfJs();
  const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false }).promise;
  const lines = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const { items } = await (await pdf.getPage(p)).getTextContent();
    const rows = [];
    items.filter(i => i.str.trim()).forEach(i => {
      const y = i.transform[5];
      let row = rows.find(r => Math.abs(r.y - y) < 3);
      if (!row) rows.push(row = { y, cells: [] });
      row.cells.push({ x: i.transform[4], s: i.str });
    });
    rows.sort((a, b) => b.y - a.y).forEach(r =>
      lines.push(r.cells.sort((a, b) => a.x - b.x).map(c => c.s).join(' ').replace(/\s+/g, ' ').trim()));
  }
  return lines;
}

function parseC6(lines) {
  const res = { entries: [], headerIn: 0, headerOut: 0, endBalance: null, holder: '' };
  let year = null;
  for (const line of lines) {
    let m;
    if ((m = line.match(/^(.+?) • CPF:/))) res.holder = m[1].trim().toUpperCase();
    if ((m = line.match(/Entradas:\s*R\$\s*([\d.,]+).*Sa[ií]das:\s*R\$\s*([\d.,]+)/))) {
      res.headerIn += brl(m[1]); res.headerOut += brl(m[2]);
    }
    if ((m = line.match(/\d{2}\/\d{2}\/(\d{4})\s*-\s*\d{2}\/\d{2}\/\d{4}/))) year = m[1];
    if ((m = line.match(/^Saldo cont[aá]bil do dia .*?(-?\s?R\$\s*[\d.,]+)$/))) res.endBalance = brl(m[1]);
    if ((m = line.match(/^(\d{2})\/(\d{2}) \d{2}\/\d{2} (.+?) (-?\s?R\$\s*[\d.,]+)$/))) {
      if (!year) continue;
      const value = brl(m[4]);
      const t = m[3].match(/^(Débito de Cartão|Saída PIX|Entrada PIX)\s+(.*)$/);
      res.entries.push({
        date: `${year}-${m[2]}-${m[1]}`,
        kind: t ? t[1] : '',
        text: t ? t[2] : m[3],
        type: value < 0 ? 'despesa' : 'receita',
        amount: Math.abs(value) / 100
      });
    }
  }
  return res;
}

/* ---------- Memória das respostas (neste navegador) ---------- */
const rulesKey = () => 'fp-extrato-' + user.id;
const ruleId = (e) => e.type + '|' + e.text.toUpperCase().replace(/\d+/g, '').replace(/\s+/g, ' ').trim();
function getRules() { try { return JSON.parse(localStorage.getItem(rulesKey())) || {}; } catch (err) { return {}; } }
function saveRule(e, rule) {
  try { const r = getRules(); r[ruleId(e)] = rule; localStorage.setItem(rulesKey(), JSON.stringify(r)); } catch (err) {}
}

/* ---------- Lançamento já existe no app? ---------- */
function findMatch(e) {
  const used = new Set(Object.values(imp.done).map(d => d.id));
  const free = transactions.filter(t => !used.has(t.id) && t.type === e.type && cents(t.amount) === cents(e.amount));
  const best = (list, dateOf) => list.sort((a, b) => dayDiff(dateOf(a), e.date) - dayDiff(dateOf(b), e.date))[0];
  const dueOf = (t) => t.due_date || t.date;
  const isOpen = (t) => t.type === 'despesa' ? !t.is_liquidated : t.date > todayISO();
  const done = best(free.filter(t => !isOpen(t) && dayDiff(cashDate(t), e.date) <= 3), cashDate);
  if (done) return { kind: 'exists', tx: done };
  const open = best(free.filter(t => isOpen(t) && dayDiff(dueOf(t), e.date) <= 10), dueOf);
  return open ? { kind: 'open', tx: open } : null;
}

/* ---------- Tela ---------- */
async function onStatementFile(input) {
  const file = input.files[0];
  input.value = '';
  if (!file) return;
  const box = document.getElementById('imp-box');
  box.innerHTML = '<div class="empty-hint">Lendo o extrato...</div>';
  try {
    const data = parseC6(await pdfLines(file));
    if (!data.entries.length) throw new Error('Não achei lançamentos. Por enquanto só leio o extrato em PDF do C6 Bank.');
    imp = { ...data, i: 0, done: {}, forceNew: false, busy: false };
    renderImport();
  } catch (err) {
    imp = null;
    box.innerHTML = `<div class="card">${esc(err.message)}</div>`;
  }
}

function importWarning() {
  const sum = (type) => imp.entries.filter(e => e.type === type).reduce((s, e) => s + cents(e.amount), 0);
  const ok = sum('receita') === imp.headerIn && sum('despesa') === imp.headerOut;
  return `<p class="empty-hint">${imp.entries.length} lançamentos · Entradas ${fmtMoney(sum('receita') / 100)} · Saídas ${fmtMoney(sum('despesa') / 100)} ·
    ${ok ? '✅ bate com os totais do extrato'
         : `<strong style="color:var(--negative)">⚠️ NÃO bate com o extrato (Entradas ${fmtMoney(imp.headerIn / 100)}, Saídas ${fmtMoney(imp.headerOut / 100)}). Confira antes de confiar no saldo.</strong>`}</p>`;
}

function catOptions(type, selected) {
  return '<option value="">Sem categoria</option>' + categories.filter(c => c.type === type)
    .map(c => `<option value="${c.id}" ${c.id === selected ? 'selected' : ''}>${esc(c.icon || '•')} ${esc(c.name)}</option>`).join('');
}

function renderImport() {
  if (!imp) return;
  const box = document.getElementById('imp-box');
  if (imp.i >= imp.entries.length) return renderImportEnd(box);

  // Mantém o que já foi digitado se a tela for redesenhada (ex.: categoria nova)
  const typed = document.getElementById('imp-desc');
  const keep = typed && typed.dataset.i === String(imp.i)
    ? { desc: typed.value, cat: document.getElementById('imp-cat').value, pm: document.getElementById('imp-pm').value } : null;

  const e = imp.entries[imp.i];
  const rule = getRules()[ruleId(e)];
  // Se voltou num item já respondido, mostra o que foi salvo
  const done = imp.done[imp.i];
  const saved = done && transactions.find(t => t.id === done.id);
  const match = imp.forceNew || done ? null : findMatch(e);
  const head = `
    <div class="card-header"><h2>${imp.i + 1} de ${imp.entries.length}</h2><span class="empty-hint">${fmtDate(e.date)} · ${esc(e.kind)}</span></div>
    <div class="recent-amount ${e.type === 'receita' ? 'income' : 'expense'}" style="font-size:1.8rem;">${e.type === 'receita' ? '+' : '−'} ${fmtMoney(e.amount)}</div>
    <p style="font-weight:600;margin:.4rem 0 1.2rem;">${esc(e.text)}</p>`;

  const back = imp.i > 0 ? '<button type="button" class="btn-ghost" onclick="impBack()">‹ Anterior</button>' : '';

  let body;
  if (done?.action === 'settled' && saved) {
    body = `
      <p>✅ Baixa feita em <strong>${esc(saved.description)}</strong></p>
      <div class="modal-actions" style="flex-wrap:wrap;">
        ${back}
        <button class="btn-ghost" onclick="impUndoSettle()">Desfazer baixa</button>
        <button class="btn-gold" onclick="impNext()">Manter e próximo</button>
      </div>`;
  } else if (match) {
    const open = match.kind === 'open';
    body = `
      <p>${open ? 'Parece ser esta conta que está em aberto:' : 'Parece que você já lançou isto:'}
        <strong>${esc(match.tx.description)}</strong> (${fmtDate(match.tx.due_date || match.tx.date)})</p>
      <div class="modal-actions" style="flex-wrap:wrap;">
        ${back}
        <button class="btn-ghost" onclick="impForceNew()">Não é esse</button>
        <button class="btn-gold" onclick="impAcceptMatch('${match.tx.id}', ${open})">${open ? (e.type === 'despesa' ? 'Dar baixa' : 'Marcar como recebido') : 'É esse, não duplicar'}</button>
      </div>`;
  } else {
    const pmType = e.kind.includes('PIX') ? 'pix' : e.kind.includes('Débito') ? 'debit' : 'other';
    const pmId = keep?.pm ?? saved?.payment_method_id ?? rule?.pm ?? paymentMethods.find(p => p.type === pmType)?.id ?? '';
    const self = imp.holder && e.text.toUpperCase().includes(imp.holder);
    body = `
      ${self ? '<p class="empty-hint">↔️ Parece dinheiro entre contas suas. Saiu ou entrou no C6, então registre para o saldo bater (ex.: "Transferência entre minhas contas").</p>' : ''}
      <form onsubmit="return impConfirm(event)">
        <div class="form-grid">
          <label class="full">Do que se trata?
            <input id="imp-desc" data-i="${imp.i}" type="text" required maxlength="120" placeholder="Ex.: mercado da semana" value="${esc(keep?.desc ?? saved?.description ?? rule?.desc ?? '')}">
          </label>
          <label>Categoria<select id="imp-cat">${catOptions(e.type, keep?.cat ?? (saved ? saved.category_id : rule?.cat))}</select></label>
          <label>Forma de pagamento<select id="imp-pm">
            ${paymentMethods.map(p => `<option value="${p.id}" ${p.id === pmId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
          </select></label>
        </div>
        ${saved ? '<p class="empty-hint">✅ Já salvo. Altere o que precisar e salve de novo (não duplica).</p>' : rule ? '<p class="empty-hint">💡 Preenchido com a sua resposta anterior. Confira antes de salvar.</p>' : ''}
        <div class="modal-actions" style="flex-wrap:wrap;">
          ${back}
          <button type="button" class="btn-ghost" onclick="openNewCategory(); setCatType(imp.entries[imp.i].type)">➕ Categoria</button>
          <button type="button" class="btn-ghost" onclick="impSkip()">${saved ? 'Apagar este' : 'Ignorar'}</button>
          <button type="submit" class="btn-gold">Salvar e próximo</button>
        </div>
      </form>`;
  }
  box.innerHTML = importWarning() + `<div class="card" style="max-width:640px;">${head}${body}</div>`;
}

function renderImportEnd(box) {
  const signed = imp.entries.reduce((s, e) => s + (e.type === 'receita' ? 1 : -1) * cents(e.amount), 0);
  const first = imp.entries.reduce((m, e) => e.date < m ? e.date : m, imp.entries[0].date);
  const last = imp.entries.reduce((m, e) => e.date > m ? e.date : m, imp.entries[0].date);
  const balance = imp.endBalance == null ? '' : `
    <p style="margin-top:1rem;">Saldo no C6 em ${fmtDate(last)}: <strong>${fmtMoney(imp.endBalance / 100)}</strong><br>
    Saldo no app hoje: <strong>${fmtMoney(calcRealizedBalance())}</strong></p>
    <p class="empty-hint">Se os dois não baterem, cadastre o saldo inicial por período: antes de ${fmtDate(first)} você tinha ${fmtMoney((imp.endBalance - signed) / 100)}.</p>`;
  const count = (a) => Object.values(imp.done).filter(d => d.action === a).length;
  box.innerHTML = importWarning() + `<div class="card" style="max-width:640px;">
    <h2>Extrato revisado 🎉</h2>
    <p style="margin-top:.75rem;">Novos: ${count('created')} · Baixas: ${count('settled')} · Já existiam: ${count('existed')}${Object.values(imp.done).filter(d => d.filled).length ? ' (' + Object.values(imp.done).filter(d => d.filled).length + ' com data de baixa preenchida)' : ''} · Ignorados: ${count('skipped')}</p>
    ${balance}
    <div class="modal-actions" style="flex-wrap:wrap;"><button class="btn-ghost" onclick="impBack()">‹ Anterior</button>
    <button class="btn-ghost" onclick="openBalanceModal('${first}', ${(imp.endBalance - signed) / 100})">Saldo inicial</button>
    <button class="btn-gold" onclick="setPage('lancamentos')">Ver lançamentos</button></div></div>`;
}

function impNext() { imp.i++; imp.forceNew = false; renderImport(); }
function impForceNew() { imp.forceNew = true; renderImport(); }

function impBack() {
  if (imp.busy || imp.i === 0) return;
  imp.i--;
  imp.forceNew = false;
  const d = imp.done[imp.i];
  // Sem nada gravado no banco (ou apagado em outra tela): pergunta de novo
  if (d && (d.action === 'existed' || d.action === 'skipped' || !transactions.some(t => t.id === d.id))) delete imp.done[imp.i];
  renderImport();
}

async function impSkip() {
  if (imp.busy) return;
  const job = imp, d = job.done[job.i];
  if (d?.action === 'created') {
    if (!confirm('Apagar o lançamento que você salvou para este item?')) return;
    job.busy = true;
    const { error } = await sb.from('transactions').delete().eq('id', d.id);
    job.busy = false;
    if (error) { toast('Erro ao apagar: ' + error.message, true); return; }
    transactions = transactions.filter(t => t.id !== d.id);
    if (imp !== job) return;
  }
  job.done[job.i] = { action: 'skipped' };
  impNext();
  renderAll();
}

async function impUndoSettle() {
  if (imp.busy) return;
  const job = imp, d = job.done[job.i];
  job.busy = true;
  const { data, error } = await sb.from('transactions').update(d.undo).eq('id', d.id).select().single();
  job.busy = false;
  if (error) { toast('Erro ao desfazer: ' + error.message, true); return; }
  const idx = transactions.findIndex(t => t.id === d.id);
  if (idx >= 0) transactions[idx] = data;
  if (imp !== job) return;
  delete job.done[job.i];
  renderAll();
}

async function impAcceptMatch(id, open) {
  if (imp.busy) return;
  const job = imp, e = job.entries[job.i];
  if (open) {
    job.busy = true;
    const old = transactions.find(t => t.id === id);
    // Sem a coluna paid_at no banco, a receita recebida volta a mudar a própria data (como antes)
    const undo = e.type === 'despesa' ? stripPaid({ is_liquidated: false, paid_at: old.paid_at ?? null })
      : paidAtReady ? { paid_at: old.paid_at ?? null } : { date: old.date };
    const change = e.type === 'despesa' ? stripPaid({ is_liquidated: true, paid_at: e.date })
      : paidAtReady ? { paid_at: e.date } : { date: e.date };
    const { data, error } = await sb.from('transactions').update(change).eq('id', id).select().single();
    job.busy = false;
    if (error) { toast('Erro ao dar baixa: ' + error.message, true); return; }
    const idx = transactions.findIndex(t => t.id === id);
    if (idx >= 0) transactions[idx] = data;
    job.done[job.i] = { action: 'settled', id, undo };
  } else {
    // Já existia e já está pago/recebido: se ainda não tem data de baixa, grava a data real do extrato
    const tx = transactions.find(t => t.id === id);
    let filled = false;
    if (paidAtReady && tx && !tx.paid_at) {
      job.busy = true;
      const { data, error } = await sb.from('transactions').update({ paid_at: e.date }).eq('id', id).select().single();
      job.busy = false;
      if (!error && data) {
        const idx = transactions.findIndex(t => t.id === id);
        if (idx >= 0) transactions[idx] = data;
        filled = true;
      }
      if (imp !== job) return;
    }
    job.done[job.i] = { action: 'existed', id, filled };
  }
  if (imp !== job) return;
  impNext();
  renderAll();
}

async function impConfirm(ev) {
  ev.preventDefault();
  if (imp.busy) return false;
  const job = imp, e = job.entries[job.i];
  const desc = document.getElementById('imp-desc').value.trim();
  if (!desc) { toast('Diga do que se trata.', true); return false; }
  const cat = document.getElementById('imp-cat').value || null;
  const pm = paymentMethods.find(p => p.id === document.getElementById('imp-pm').value);
  job.busy = true;
  const fields = {
    description: desc, payment: pm ? pm.name : '', payment_method_id: pm ? pm.id : null, category_id: cat
  };
  const prev = job.done[job.i];
  const editing = prev?.action === 'created' && transactions.some(t => t.id === prev.id);
  const table = sb.from('transactions');
  const query = editing
    ? table.update(fields).eq('id', prev.id)
    : table.insert({ ...fields, amount: e.amount, date: e.date, type: e.type, user_id: user.id, due_date: null, is_liquidated: e.type === 'despesa', ...(paidAtReady ? { paid_at: e.date } : {}) });
  const { data, error } = await query.select().single();
  job.busy = false;
  if (error) { toast('Erro ao salvar: ' + error.message, true); return false; }
  const idx = transactions.findIndex(t => t.id === data.id);
  if (idx >= 0) transactions[idx] = data; else transactions.push(data);
  saveRule(e, { desc, cat, pm: pm ? pm.id : null });
  if (imp !== job) return false;
  job.done[job.i] = { action: 'created', id: data.id };
  impNext();
  renderAll();
  return false;
}
