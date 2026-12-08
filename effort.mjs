import { safeGitHubUrl } from './analytics-filters.mjs';

const sourceLabels = {github:'GitHub', telegram:'Telegram'};
const confidenceLabels = {high:'высокая', medium:'средняя', low:'низкая'};
const number = new Intl.NumberFormat('ru', {maximumFractionDigits: 2});
const scoreOf = person => Number.isFinite(person.rating) && person.rating >= 0 && person.rating <= 10
  ? person.rating : null;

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

function renderResponsibility(doc, map, people, app) {
  const valid = Array.isArray(map?.zones) ? map.zones.filter(zone => zone && text(zone.name)) : [];
  if (!valid.length) return null;
  const known = new Set(people.map(person=>text(person.name)));
  const section = node(doc,'section',undefined,'responsibility-map');
  section.id = 'responsibility';
  section.append(node(doc,'h2','Карта ответственности'));
  section.append(node(doc,'p','Ответственный за зону и исполнитель задачи — не одно и то же. Отсутствие подтверждения не означает, что человека нет.'));
  const summary = node(doc,'p',undefined,'responsibility-summary');
  summary.setAttribute('aria-live','polite');
  const grid = node(doc,'div',undefined,'responsibility-grid');
  section.append(summary,grid);
  const uncovered = (Array.isArray(map.unmapped) ? map.unmapped : []).filter(item=>known.has(text(item?.name)));
  function refresh(names) {
    const zones=valid.filter(zone=>!names.size || names.has(text(zone.lead)) ||
      (Array.isArray(zone.people) && zone.people.some(item=>names.has(text(item?.name)))));
    summary.textContent='Зон: '+zones.length+' из '+valid.length;
    grid.replaceChildren(...zones.map(zone=>{
      const card=node(doc,'article',undefined,'responsibility-card');
      card.append(node(doc,'h3',text(zone.name)));
      const lead=known.has(text(zone.lead)) ? text(zone.lead) : '';
      card.append(node(doc,'p',lead ? 'Ведёт: '+lead : 'Ответственный за зону не подтверждён',
        lead ? 'responsibility-lead' : 'responsibility-unconfirmed'));
      if (text(zone.note)) card.append(node(doc,'p',text(zone.note)));
      const assigned=(Array.isArray(zone.people) ? zone.people : []).filter(item=>known.has(text(item?.name)));
      if (assigned.length) {
        const list=node(doc,'ul',undefined,'responsibility-people');
        for (const item of assigned) {
          const row=node(doc,'li');
          row.append(node(doc,'strong',text(item.name)),node(doc,'span',' — '+text(item.work)));
          list.append(row);
        }
        card.append(list);
      }
      if (text(zone.open)) card.append(node(doc,'p','Без исполнителя на доске: '+text(zone.open),'responsibility-open'));
      const links=(Array.isArray(zone.links)?zone.links:[]).filter(fact=>fact && text(fact.label) && evidenceUrl(fact.url,fact.source));
      if (links.length) {
        const refs=node(doc,'details',undefined,'responsibility-links');
        refs.append(node(doc,'summary','Задачи и основания'));
        const list=node(doc,'ul');
        for (const fact of links) { const row=node(doc,'li'); row.append(evidenceLabel(doc,fact,app)); list.append(row); }
        refs.append(list);
        card.append(refs);
      }
      return card;
    }));
    for (const item of uncovered) if (!names.size || names.has(text(item.name))) {
      grid.append(node(doc,'p','Зона не подтверждена: '+text(item.name)+(text(item.note)?'. '+text(item.note):''),'responsibility-unmapped'));
    }
    if (!grid.children.length) grid.append(node(doc,'p','Нет подтверждённых зон по выбранным участникам.'));
  }
  return {section,refresh};
}

export function renderEffort(content, effort, {doc = document, app} = {}) {
  const people = Array.isArray(effort.people) ? effort.people.filter(person => person && text(person.name)) : [];
  if (!people.length) return false;
  const table = node(doc, 'table', undefined, 'effort-table');
  const columns = node(doc, 'colgroup');
  for (const kind of ['place','person','score']) columns.append(node(doc, 'col', undefined, 'effort-col-' + kind));
  table.append(columns);
  table.append(node(doc, 'caption', 'Топ по Effort', 'effort-caption'));
  const head = node(doc, 'thead');
  const header = node(doc, 'tr');
  for (const label of ['Место','Участник','Балл / 10']) {
    const th = node(doc, 'th', label);
    th.scope = 'col';
    header.append(th);
  }
  head.append(header);
  const body = node(doc, 'tbody');
  table.append(head,body);
  const ranked = people.map((person,i)=>({person,i,score:scoreOf(person)}));
  ranked.sort((a,b)=>(b.score ?? -1) - (a.score ?? -1) || a.i - b.i);
  const expanded = new Set();
  ranked.forEach((entry,index)=>{
    const prior=ranked[index-1];
    entry.rank=entry.score===null ? '—' :
      (prior?.score===entry.score ? prior.rank : String(index+1));
  });
  const controls = node(doc, 'div', undefined, 'effort-controls');
  const peopleFilter = filter(doc, 'Участники', people.map((person, i) => [String(i), text(person.name)]), refresh);
  const sourceFilter = filter(doc, 'Источники фактов', Object.entries(sourceLabels), refresh);
  controls.append(peopleFilter.fieldset, sourceFilter.fieldset);
  const status = node(doc, 'p', undefined, 'effort-selection');
  status.setAttribute('aria-live', 'polite');
  const period = [text(effort.period), text(effort.asOf) && 'Срез: ' + text(effort.asOf)].filter(Boolean).join(' · ');
  content.replaceChildren();
  if (period) content.append(node(doc, 'p', period));
  content.append(node(doc, 'p', 'Оценка отражает только видимые свидетельства. Она не измеряет часы и не заменяет полную оценку работы.', 'effort-disclaimer'));
  if (text(effort.method)) content.append(node(doc, 'p', text(effort.method)));
  const responsibility = renderResponsibility(doc, effort.responsibility, people, app);
  if (responsibility) {
    const jump=node(doc,'a','Карта ответственности ↓','responsibility-jump');
    jump.href='#responsibility';
    jump.addEventListener('click',event=>{event.preventDefault();responsibility.section.scrollIntoView({block:'start'});});
    content.append(jump);
  }
  content.append(controls, status, table,
    node(doc,'p','Нажми на строку, чтобы развернуть обоснование.','effort-table-hint'));
  if (responsibility) content.append(responsibility.section);
  refresh();
  content.hidden = false;
  return true;

  function refresh() {
    const filtered = ranked.filter(({i}) => !peopleFilter.selected.size || peopleFilter.selected.has(String(i)));
    responsibility?.refresh(new Set(peopleFilter.selected.size ? filtered.map(({person})=>text(person.name)) : []));
    status.textContent = 'Показано участников: ' + filtered.length + ' из ' + people.length;
    body.replaceChildren(...filtered.flatMap(({person,i,score,rank})=>{
      const row=node(doc,'tr',undefined,'effort-rank-row');
      row.append(node(doc,'td',rank,'effort-place'));
      const label=node(doc,'th');
      label.scope='row';
      const button=node(doc,'button',undefined,'effort-toggle');
      button.type='button';
      const marker=node(doc,'span','›','effort-toggle-mark');
      marker.setAttribute('aria-hidden','true');
      button.append(node(doc,'span',text(person.name),'effort-person-name'), marker);
      label.append(button);
      const points=node(doc,'td');
      const display=node(doc,'div',undefined,'effort-points');
      const bar=node(doc,'span',undefined,'effort-bar');
      bar.setAttribute('aria-hidden','true');
      const fill=node(doc,'span',undefined,'effort-fill');
      fill.style.width=((score ?? 0)*10)+'%';
      bar.append(fill);
      display.append(bar,node(doc,'span',score===null ? '—' : number.format(score),'effort-score'));
      points.append(display);
      row.append(label,points);
      const details=node(doc,'tr',undefined,'effort-detail');
      details.id='effort-detail-'+i;
      button.setAttribute('aria-controls',details.id);
      const cell=node(doc,'td');
      cell.colSpan=3;
      cell.append(personCard(doc,person,sourceFilter.selected,app));
      details.append(cell);
      function sync() {
        const open=expanded.has(i);
        details.hidden=!open;
        button.setAttribute('aria-expanded',String(open));
      }
      function toggle() {
        if (expanded.has(i)) expanded.delete(i); else expanded.add(i);
        sync();
      }
      button.addEventListener('click',event=>{event.stopPropagation();toggle();});
      row.addEventListener('click',toggle);
      sync();
      return [row,details];
    }));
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
      status.textContent = 'Доступ к оценкам есть только у владельца группы MurHub. Попробуй заново открыть Mini App из Telegram.';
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
