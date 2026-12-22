import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.121.0';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
import { visibleDay, partitionTasks, deliveryProgress } from './view.js';

const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const $ = (id) => document.getElementById(id);
const S = { tab: 'hoje', areas: [], tasks: [], deliveries: [], ideas: [], days: [], openDelivery: null, showOtherDay: false };

// ---------- utilidades de DOM (todo o texto vindo da BD entra por textContent) ----------
function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'text') n.textContent = v;
    else if (k === 'style') n.style.cssText = v;
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) n.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return n;
}
const area = (id) => S.areas.find((a) => a.id === id);
const dot = (areaId) => el('span', { class: 'dot', style: `background:${area(areaId)?.color ?? '#bbb'}` });
const areaName = (id) => area(id)?.name ?? 'Sem área';
const ddmm = (d) => d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : '';
const areaSelect = (name, value) => el('select', { name }, S.areas.map((a) => el('option', { value: a.id, selected: a.id === value, text: a.name })));
function showError(msg) { const e = $('err'); e.textContent = msg; e.hidden = !msg; }

// ---------- dados ----------
const camel = (r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k.replace(/_([a-z])/g, (_, c) => c.toUpperCase()), v]));
const snake = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase()), v]));

async function load() {
  const timer = setTimeout(() => showError('Está a demorar a carregar. Verifica a ligação à internet.'), 10000);
  try {
    const q = (t, order) => sb.from(t).select('*').order(order);
    const since = new Date(Date.now() - 30 * 864e5).toISOString();
    const res = await Promise.all([q('areas', 'sort'), q('tasks', 'created_at').or(`done.eq.false,delivery_id.not.is.null,done_at.gte."${since}"`), q('deliveries', 'due_date'), q('ideas', 'created_at'),
      sb.from('days').select('*').order('date', { ascending: false }).limit(3)]);
    const bad = res.find((r) => r.error);
    if (bad) throw bad.error;
    [S.areas, S.tasks, S.deliveries, S.ideas, S.days] = res.map((r) => r.data.map(camel));
    showError('');
  } catch (e) {
    showError('Não consegui carregar os dados: ' + (e.message ?? e));
  } finally { clearTimeout(timer); }
  render();
}

async function write(op) {
  const { error } = await op;
  await load();
  if (error) showError('Não guardou: ' + error.message); // depois do load, para não ser apagado
}
const insert = (t, row) => write(sb.from(t).insert(snake(row)));
const update = (t, id, patch) => write(sb.from(t).update(snake(patch)).eq('id', id));
const remove = (t, id) => write(sb.from(t).delete().eq('id', id));

// ---------- Hoje ----------
function taskRow(t, { big = false } = {}) {
  const box = el('input', { type: 'checkbox', checked: t.done, 'aria-label': 'Feito',
    onchange: (e) => update('tasks', t.id, { done: e.target.checked, doneAt: e.target.checked ? new Date().toISOString() : null }) });
  const d = t.deliveryId ? S.deliveries.find((x) => x.id === t.deliveryId) : null;
  const p = d ? deliveryProgress(S.tasks, d.id) : null;
  const meta = el('div', { class: 'meta' }, dot(t.areaId), areaName(t.areaId),
    d ? ` · ${d.title} · entrega ${ddmm(d.dueDate)} · passo ${t.stepIndex + 1}/${p.total}` : '',
    t.estimateMin ? ` · ~${t.estimateMin} min` : '', !d && t.due ? ` · até ${ddmm(t.due)}` : '');
  const actions = taskActions(t);
  if (big) return el('div', { class: 'main' + (t.done ? ' done' : '') }, el('div', { class: 'row' }, box, el('div', { class: 'grow' }, meta, el('div', { class: 't', text: t.title, style: t.done ? 'text-decoration:line-through;color:#7b766c' : '' }), actions)));
  return el('li', { class: t.done ? 'done' : '' }, box, el('div', { class: 'grow' }, el('div', { class: 't', text: t.title }), meta, actions));
}

// Mudar o dia, marcar/desmarcar principal e apagar (os passos apagam-se em Entregas).
function taskActions(t) {
  return el('details', { class: 'meta' }, el('summary', { text: 'mudar' }),
    el('div', { class: 'row', style: 'margin-top:6px' },
      el('label', { class: 'row' }, 'Dia ', el('input', { type: 'date', value: t.scheduledFor ?? '', 'aria-label': 'Dia',
        onchange: (e) => update('tasks', t.id, { scheduledFor: e.target.value || null, isMain: e.target.value ? t.isMain : false }) })),
      el('button', { class: 'ghost', text: 'Sem dia', onclick: () => update('tasks', t.id, { scheduledFor: null, isMain: false }) }),
      el('button', { class: 'ghost', text: t.isMain ? 'Deixar de ser principal' : 'Tornar principal', onclick: () => update('tasks', t.id, { isMain: !t.isMain }) }),
      t.origin !== 'step' ? el('button', { class: 'ghost', text: 'Apagar', onclick: () => confirm(`Apagar «${t.title}»?`) && remove('tasks', t.id) }) : null));
}

function renderHoje() {
  const root = $('tab-hoje'); root.replaceChildren();
  const dates = new Set(S.days.map((d) => d.date));
  let v = visibleDay(new Date(), dates);
  if (S.showOtherDay) {
    const other = v.label === 'Amanhã' ? S.days.find((d) => d.date < v.date) : S.days.find((d) => d.date > v.date);
    if (other) v = { date: other.date, label: v.label === 'Amanhã' ? 'Hoje' : 'Amanhã', missing: false };
  }
  const day = S.days.find((d) => d.date === v.date) ?? { date: v.date, mainTaskId: null, warnings: [], training: null, calendarSummary: '' };
  const { main, extras, waiting } = partitionTasks(S.tasks, day);

  const hasOther = S.days.some((d) => d.date !== v.date && d.date >= new Date(Date.now() - 864e5).toISOString().slice(0, 10));
  root.append(el('div', { class: 'row', style: 'justify-content:space-between' },
    el('h1', { text: `${v.label} · ${new Date(v.date + 'T12:00:00').toLocaleDateString('pt-PT', { weekday: 'long', day: 'numeric', month: 'long' })}` }),
    hasOther ? el('button', { class: 'ghost', text: v.label === 'Hoje' ? 'Ver amanhã' : 'Ver hoje', onclick: () => { S.showOtherDay = !S.showOtherDay; render(); } }) : null));

  if (v.missing) root.append(el('div', { class: 'warn', text: v.label === 'Hoje' ? 'A lista de hoje ainda não foi feita. Aparece depois de o agente correr no Mac.' : 'A lista de amanhã ainda não foi feita.' }));
  for (const w of day.warnings ?? []) root.append(el('div', { class: 'warn', text: '⚠ ' + w }));
  if (day.calendarSummary) root.append(el('div', { class: 'cal', text: '📅 ' + day.calendarSummary }));
  if (day.training && !day.training.optional) root.append(el('div', { class: 'gym', text: `🏋 07:00–09:00 · ${day.training.session}` }));

  root.append(el('h2', { text: 'A tarefa do dia' }), main ? taskRow(main, { big: true }) : el('div', { class: 'empty', text: 'Sem tarefa principal neste dia.' }));
  root.append(el('h2', { text: 'Se sobrar tempo' }));
  const ul = el('ul', { class: 'list' }, extras.map((t) => taskRow(t)));
  if (day.training?.optional) ul.append(el('li', {}, el('span', { text: '🏋' }), el('div', { class: 'grow' }, el('div', { class: 't', text: `${day.training.session} (opcional)` }), el('div', { class: 'meta', text: 'Treino que ficou da semana' }))));
  root.append(extras.length || day.training?.optional ? ul : el('div', { class: 'empty', text: 'Nada.' }));

  const f = el('form', { class: 'add', onsubmit: async (e) => {
    e.preventDefault(); const fd = new FormData(e.target); const title = fd.get('title').trim(); if (!title) return;
    await insert('tasks', { title, areaId: fd.get('area') || null, origin: 'manual', scheduledFor: fd.get('date') || null, isMain: fd.get('main') === 'on' });
  } }, el('input', { type: 'text', name: 'title', placeholder: '+ acrescentar tarefa', 'aria-label': 'Nova tarefa' }), areaSelect('area', S.areas[0]?.id),
    el('input', { type: 'date', name: 'date', value: v.date, 'aria-label': 'Dia' }),
    el('label', { class: 'meta row' }, el('input', { type: 'checkbox', name: 'main' }), 'principal'), el('button', { class: 'btn', text: 'Acrescentar' }));
  root.append(f);

  root.append(el('details', {}, el('summary', { text: `À espera (${waiting.length})` }),
    el('ul', { class: 'list' }, waiting.map((t) => {
      const li = taskRow(t);
      li.append(el('button', { class: 'ghost', text: 'Para hoje', onclick: () => update('tasks', t.id, { scheduledFor: v.date }) }));
      if (t.origin !== 'step') li.append(el('button', { class: 'ghost', text: 'Apagar', onclick: () => confirm(`Apagar «${t.title}»?`) && remove('tasks', t.id) }));
      return li;
    }))));
}

// ---------- Entregas ----------
function renderEntregas() {
  const root = $('tab-entregas'); root.replaceChildren(el('h1', { text: 'Entregas' }));
  if (!S.deliveries.length) root.append(el('div', { class: 'empty', text: 'Ainda não há entregas.' }));
  for (const d of S.deliveries) {
    const p = deliveryProgress(S.tasks, d.id);
    const card = el('div', { class: 'card' },
      el('div', { class: 'row', style: 'justify-content:space-between' },
        el('div', {}, el('div', { style: 'font-weight:650', text: d.title }), el('div', { class: 'meta' }, dot(d.areaId), `${areaName(d.areaId)} · entrega ${ddmm(d.dueDate)} · ${p.done}/${p.total} passos`)),
        el('button', { class: 'ghost', text: S.openDelivery === d.id ? 'Fechar' : 'Abrir', onclick: () => { S.openDelivery = S.openDelivery === d.id ? null : d.id; render(); } })),
      el('div', { class: 'bar' }, el('i', { style: `width:${p.total ? Math.round(100 * p.done / p.total) : 0}%` })));
    if (S.openDelivery === d.id) card.append(el('div', { class: 'row', style: 'margin:6px 0' },
      el('input', { type: 'text', value: d.title, 'aria-label': 'Título da entrega', class: 'grow', style: 'font:inherit;padding:6px;border:1px solid var(--line);border-radius:8px', onchange: (e) => e.target.value.trim() && update('deliveries', d.id, { title: e.target.value.trim() }) }),
      el('label', { class: 'meta row' }, 'Entrega ', el('input', { type: 'date', value: d.dueDate, 'aria-label': 'Data de entrega', onchange: (e) => e.target.value && update('deliveries', d.id, { dueDate: e.target.value }) })),
      areaSelectFor(d)), stepsEditor(d));
    root.append(card);
  }
  root.append(el('form', { class: 'add', onsubmit: (e) => {
    e.preventDefault(); const fd = new FormData(e.target); const title = fd.get('title').trim(); if (!title || !fd.get('due')) return;
    insert('deliveries', { title, areaId: fd.get('area') || null, dueDate: fd.get('due') });
  } }, el('input', { type: 'text', name: 'title', placeholder: 'Nova entrega (ex.: capítulo 2 da tese)', 'aria-label': 'Nova entrega' }),
    areaSelect('area', S.areas[0]?.id), el('input', { type: 'date', name: 'due', required: true, 'aria-label': 'Data de entrega' }), el('button', { class: 'btn', text: 'Criar' })),
  el('p', { class: 'meta', text: 'O agente divide cada entrega nova em passos na próxima noite. Podes corrigir os passos aqui.' }));
}

function areaSelectFor(d) {
  const s = areaSelect('area', d.areaId);
  s.addEventListener('change', (e) => update('deliveries', d.id, { areaId: e.target.value }));
  return s;
}

function stepsEditor(d) {
  const steps = S.tasks.filter((t) => t.deliveryId === d.id).sort((a, b) => a.stepIndex - b.stepIndex);
  const move = async (i, dir) => {
    const a = steps[i], b = steps[i + dir]; if (!b) return;
    await sb.from('tasks').update({ step_index: b.stepIndex }).eq('id', a.id);
    await update('tasks', b.id, { stepIndex: a.stepIndex });
  };
  const ul = el('ul', { class: 'list' }, steps.map((t, i) => el('li', { class: t.done ? 'done' : '' },
    el('input', { type: 'checkbox', checked: t.done, 'aria-label': 'Feito', onchange: (e) => update('tasks', t.id, { done: e.target.checked, doneAt: e.target.checked ? new Date().toISOString() : null }) }),
    el('div', { class: 'grow' },
      el('input', { type: 'text', value: t.title, 'aria-label': 'Passo', style: 'width:100%;font:inherit;border:0;background:transparent', onchange: (e) => update('tasks', t.id, { title: e.target.value }) }),
      el('div', { class: 'meta row' }, el('input', { type: 'number', min: 10, step: 10, value: t.estimateMin ?? '', 'aria-label': 'Minutos', style: 'width:70px', onchange: (e) => update('tasks', t.id, { estimateMin: Number(e.target.value) || null }) }), 'min',
        t.scheduledFor ? ` · marcado para ${ddmm(t.scheduledFor)}` : '')),
    el('button', { class: 'ghost', text: '↑', 'aria-label': 'Subir', onclick: () => move(i, -1) }),
    el('button', { class: 'ghost', text: '↓', 'aria-label': 'Descer', onclick: () => move(i, 1) }),
    el('button', { class: 'ghost', text: '✕', 'aria-label': 'Apagar passo', onclick: () => confirm('Apagar este passo?') && remove('tasks', t.id) }))));
  return el('div', {}, steps.length ? ul : el('div', { class: 'empty', text: d.split ? 'Sem passos.' : 'Os passos aparecem depois de o agente correr esta noite.' }),
    el('div', { class: 'row', style: 'margin-top:8px' },
      el('button', { class: 'ghost', text: '+ passo', onclick: () => insert('tasks', { title: 'Novo passo', areaId: d.areaId, origin: 'step', deliveryId: d.id, stepIndex: steps.length, due: d.dueDate, estimateMin: 60 }) }),
      el('button', { class: 'ghost', text: 'Apagar entrega', onclick: () => confirm(`Apagar «${d.title}» e os seus passos?`) && remove('deliveries', d.id) })));
}

// ---------- Ideias ----------
function renderIdeias() {
  const root = $('tab-ideias'); root.replaceChildren(el('h1', { text: 'Ideias' }));
  root.append(el('form', { class: 'add', onsubmit: (e) => {
    e.preventDefault(); const fd = new FormData(e.target); const text = fd.get('text').trim(); if (!text) return;
    insert('ideas', { text, areaId: fd.get('area') || null });
  } }, el('input', { type: 'text', name: 'text', placeholder: 'Uma ideia, numa frase', 'aria-label': 'Nova ideia' }), areaSelect('area', S.areas[0]?.id), el('button', { class: 'btn', text: 'Guardar' })));
  for (const a of S.areas) {
    const list = S.ideas.filter((i) => i.areaId === a.id);
    if (!list.length) continue;
    root.append(el('h2', {}, dot(a.id), a.name));
    for (const i of list) root.append(el('div', { class: 'idea' }, el('div', { class: 'grow', text: i.text }),
      i.promotedTaskId ? el('span', { class: 'meta', text: 'já é tarefa' })
        : el('button', { class: 'ghost', text: 'Passar a tarefa', onclick: async () => {
          const { data, error } = await sb.from('tasks').insert({ title: i.text, area_id: i.areaId, origin: 'manual' }).select('id').single();
          if (error) return showError('Não guardou: ' + error.message);
          await update('ideas', i.id, { promotedTaskId: data.id });
        } }),
      el('button', { class: 'ghost', text: '✕', 'aria-label': 'Apagar ideia', onclick: () => confirm('Apagar esta ideia?') && remove('ideas', i.id) })));
  }
  // Áreas
  root.append(el('details', {}, el('summary', { text: 'Áreas' }),
    el('ul', { class: 'list' }, S.areas.map((a) => el('li', {},
      el('input', { type: 'color', value: a.color, 'aria-label': 'Cor', onchange: (e) => update('areas', a.id, { color: e.target.value }) }),
      el('input', { type: 'text', value: a.name, 'aria-label': 'Nome da área', class: 'grow', style: 'font:inherit;border:0;background:transparent', onchange: (e) => update('areas', a.id, { name: e.target.value }) })))),
    el('form', { class: 'add', onsubmit: (e) => { e.preventDefault(); const name = new FormData(e.target).get('name').trim(); if (name) insert('areas', { name, color: '#888888', sort: S.areas.length + 1 }); } },
      el('input', { type: 'text', name: 'name', placeholder: 'Nova área', 'aria-label': 'Nova área' }), el('button', { class: 'btn', text: 'Criar' }))));
}

// ---------- estrutura ----------
function render() {
  for (const t of ['hoje', 'entregas', 'ideias']) $('tab-' + t).hidden = S.tab !== t;
  document.querySelectorAll('.tabs button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === S.tab)));
  ({ hoje: renderHoje, entregas: renderEntregas, ideias: renderIdeias })[S.tab]();
}
document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => { S.tab = b.dataset.tab; render(); }));
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && !$('app').hidden) load(); });

$('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = $('email').value.trim(), password = $('password').value;
  if (password) {
    const { error } = await sb.auth.signInWithPassword({ email, password });
    $('loginMsg').textContent = error ? 'Não entrou: ' + (error.message === 'Invalid login credentials' ? 'email ou password errados.' : error.message) : '';
    return;
  }
  const { error } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: false, emailRedirectTo: location.origin + location.pathname } });
  $('loginMsg').textContent = error
    ? 'Não foi possível enviar: ' + (/rate limit/i.test(error.message) ? 'demasiados emails pedidos. Espera uma hora ou entra com a password.' : error.message)
    : 'Vê o teu email e abre o link mais recente.';
});

// Erros que o Supabase devolve no link (ex.: link expirado ou já usado).
function linkError() {
  const p = new URLSearchParams(location.hash.slice(1) || location.search);
  const code = p.get('error_code'), desc = p.get('error_description');
  if (!code && !desc) return '';
  history.replaceState(null, '', location.pathname);
  return code === 'otp_expired' ? 'O link expirou ou já foi usado. Pede um novo (uma vez só) ou entra com a password.' : 'O link não funcionou: ' + (desc ?? code);
}

async function start() {
  const err = linkError();
  const { data } = await sb.auth.getSession();
  if (err) $('loginMsg').textContent = err;
  $('loading').hidden = true;
  if (!data.session) { $('login').hidden = false; return; }
  $('app').hidden = false;
  await load();
}
sb.auth.onAuthStateChange((ev) => { if (ev === 'SIGNED_IN' && $('app').hidden) { $('login').hidden = true; $('app').hidden = false; load(); } });
start();
