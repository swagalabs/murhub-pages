import { safeGitHubUrl } from './analytics-filters.mjs';

const sourceLabels = {github:'GitHub', telegram:'Telegram'};
const confidenceLabels = {high:'высокая', medium:'средняя', low:'низкая'};
const number = new Intl.NumberFormat('ru', {maximumFractionDigits: 2});

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function node(doc, tag, value, className) {
  const el = doc.createElement(tag);
  if (value !== undefined) el.textContent = value;
  if (className) el.className = className;
  return el;
}

export function evidenceUrl(value, source) {
  if (source === 'github') return safeGitHubUrl(value);
  if (source !== 'telegram') return null;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && url.hostname === 't.me' && !url.port && !url.username && !url.password &&
      /^\/(?:c\/[1-9]\d+|[A-Za-z][A-Za-z0-9_]{2,})\/[1-9]\d*(?:\/[1-9]\d*)?\/?$/.test(url.pathname)) {
      url.search = '';
      url.hash = '';
      return url;
    }
  } catch { /* Render unverified URLs as plain text. */ }
  return null;
}

function evidenceLabel(doc, fact, app) {
  const url = evidenceUrl(fact.url, fact.source);
  const el = node(doc, url ? 'a' : 'span', text(fact.label));
  if (!url) return el;
  el.href = url.href;
  el.target = '_blank';
  el.rel = 'noopener noreferrer';
  const open = fact.source === 'telegram' ? app?.openTelegramLink : app?.openLink;
  if (typeof open === 'function') el.addEventListener('click', event => {
    if (event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    open.call(app, url.href);
  });
  return el;
}

function filter(doc, groupName, choices, onChange) {
  const fieldset = node(doc, 'fieldset', undefined, 'effort-filter');
  const legend = node(doc, 'legend', groupName);
  fieldset.append(legend);
  const selected = new Set();
  for (const [value, label] of choices) {
    const row = node(doc, 'label');
    const control = node(doc, 'input');
    control.type = 'checkbox';
    control.value = value;
    control.addEventListener('change', () => {
      if (control.checked) selected.add(value); else selected.delete(value);
      onChange();
    });
    row.append(control, node(doc, 'span', label));
    fieldset.append(row);
  }
  return {fieldset, selected};
}

function personCard(doc, person, sources, app) {
  const card = node(doc, 'article', undefined, 'analytics-card effort-card');
  card.append(node(doc, 'h3', text(person.name)));
  if (text(person.account)) card.append(node(doc, 'p', text(person.account), 'effort-account'));

  const evaluation = node(doc, 'section', undefined, 'effort-assessment');
  evaluation.append(node(doc, 'h4', 'Субъективная оценка'));
  const rating = Number.isFinite(person.rating) && person.rating >= 0 && person.rating <= 10
    ? number.format(person.rating) + ' / 10' : 'Балл не выставлен';
  evaluation.append(node(doc, 'p', rating, 'effort-rating'));
  if (Object.hasOwn(confidenceLabels, person.confidence)) {
    evaluation.append(node(doc, 'p', 'Уверенность: ' + confidenceLabels[person.confidence]));
  }
  if (text(person.assessment)) evaluation.append(node(doc, 'p', text(person.assessment)));
  card.append(evaluation);

  const items = (Array.isArray(person.facts) ? person.facts : []).filter(fact =>
    fact && text(fact.label) && Object.hasOwn(sourceLabels, fact.source));
  const evidence = node(doc, 'section');
  evidence.append(node(doc, 'h4', 'Наблюдаемые факты'));
  if (items.length) {
    const chosen = items.filter(fact => !sources.size || sources.has(fact.source));
    const list = node(doc, 'ul');
    for (const fact of chosen) {
      const row = node(doc, 'li');
      row.append(node(doc, 'small', sourceLabels[fact.source], 'effort-source'), evidenceLabel(doc, fact, app));
      list.append(row);
    }
    evidence.append(chosen.length ? list : node(doc, 'p', 'По выбранному источнику нет записей.'));
  } else {
    evidence.append(node(doc, 'p', 'Подтверждённых записей нет.'));
  }
  card.append(evidence);

  const unknown = Array.isArray(person.unknown) ? person.unknown.map(text).filter(Boolean) : [];
  if (unknown.length) {
    const limits = node(doc, 'section');
    limits.append(node(doc, 'h4', 'Что неизвестно'));
    const list = node(doc, 'ul');
    list.append(...unknown.map(item => node(doc, 'li', item)));
    limits.append(list);
    card.append(limits);
  }
  return card;
}

export function renderEffort(content, effort, {doc = document, app} = {}) {
  const people = Array.isArray(effort.people) ? effort.people.filter(person => person && text(person.name)) : [];
  if (!people.length) return false;
  const cards = node(doc, 'div', undefined, 'analytics-cards effort-cards');
  const controls = node(doc, 'div', undefined, 'effort-controls');
  const peopleFilter = filter(doc, 'Участники', people.map((person, i) => [String(i), text(person.name)]), refresh);
  const sourceFilter = filter(doc, 'Источники фактов', Object.entries(sourceLabels), refresh);
  controls.append(peopleFilter.fieldset, sourceFilter.fieldset);
  const status = node(doc, 'p', undefined, 'effort-selection');
  status.setAttribute('aria-live', 'polite');
  const period = [text(effort.period), text(effort.asOf) && 'Срез: ' + text(effort.asOf)].filter(Boolean).join(' · ');
  content.replaceChildren();
  if (period) content.append(node(doc, 'p', period));
  content.append(node(doc, 'p', 'Оценка отражает только видимые свидетельства. Она не измеряет часы и не является рейтингом команды.', 'effort-disclaimer'));
  if (text(effort.method)) content.append(node(doc, 'p', text(effort.method)));
  content.append(controls, status, cards);
  refresh();
  content.hidden = false;
  return true;

  function refresh() {
    const filtered = people.filter((_, i) => !peopleFilter.selected.size || peopleFilter.selected.has(String(i)));
    status.textContent = 'Показано участников: ' + filtered.length + ' из ' + people.length;
    cards.replaceChildren(...filtered.map(person => personCard(doc, person, sourceFilter.selected, app)));
  }
}

export async function loadEffort(report, {app, doc = document, request = fetch} = {}) {
  const status = report.querySelector('[role=status]');
  if (!report.dataset.api || !app?.initData) return false;
  const content = report.querySelector('.effort-content');
  try {
    const response = await request(new URL('/analytics/report.json', report.dataset.api), {
      cache:'no-store', credentials:'omit', headers:{Authorization:'tma ' + app.initData},
    });
    if (response.status === 401 || response.status === 403) {
      status.textContent = 'Доступ к оценкам есть только у участников группы MurHub. Попробуй заново открыть Mini App из Telegram.';
      return false;
    }
    if (!response.ok) throw new Error('Request failed');
    const {effort} = await response.json();
    if (!effort || !renderEffort(content, effort, {doc, app})) {
      status.textContent = 'За этот период оценки пока не добавлены.';
      return false;
    }
    status.hidden = true;
    return true;
  } catch {
    status.textContent = 'Не удалось загрузить оценки. Попробуй открыть вкладку ещё раз.';
    return false;
  }
}
