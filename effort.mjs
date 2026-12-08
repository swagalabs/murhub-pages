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

function renderResponsibility(doc, map, people, app, openTasks) {
  const valid = Array.isArray(map?.zones) ? map.zones.filter(zone => zone && text(zone.name)) : [];
  if (!valid.length) return null;
  const known = new Set(people.map(person=>text(person.name)));
  const categories = {lead:'Есть ответственный',assigned:'Есть исполнители',unowned:'Без исполнителей'};
  const zones=valid.map((zone,index)=>{
    const lead=known.has(text(zone.lead)) ? text(zone.lead) : '';
    const assigned=(Array.isArray(zone.people) ? zone.people : []).filter(item=>known.has(text(item?.name)));
    return {...zone,index,lead,assigned,status:lead?'lead':assigned.length?'assigned':'unowned'};
  });
  const section = node(doc,'details',undefined,'responsibility-map');
  section.id='responsibility';
  section.open=false;
  const drawer = node(doc,'summary',undefined,'responsibility-drawer');
  drawer.append(node(doc,'span','Карта ответственности','responsibility-drawer-title'),
    node(doc,'span',zones.length+' зон','responsibility-total'));
  const panel=node(doc,'div',undefined,'responsibility-panel');
  const legend=node(doc,'div',undefined,'responsibility-legend');
  legend.setAttribute('role','group');
  legend.setAttribute('aria-label','Статус ответственности');
  const coverage=node(doc,'div',undefined,'responsibility-coverage');
  coverage.setAttribute('aria-hidden','true');
  const status=node(doc,'p',undefined,'responsibility-summary');
  status.setAttribute('aria-live','polite');
  const grid=node(doc,'div',undefined,'responsibility-grid');
  const uncovered=(Array.isArray(map.unmapped) ? map.unmapped : []).filter(item=>known.has(text(item?.name)));
  const selectedZones=new Set();
  let selectedStatus='all';
  let names=new Set();
  const options=Object.entries({all:'Все зоны',...categories}).map(([key,label])=>{
    const button=node(doc,'button',undefined,'responsibility-filter responsibility-'+key);
    button.type='button';
    button.addEventListener('click',()=>{selectedStatus=selectedStatus===key?'all':key;render();});
    legend.append(button);
    return {key,label,button};
  });
  panel.append(coverage,legend,status,grid);
  section.append(drawer,panel);

  function tile(zone) {
    const card=node(doc,'details',undefined,'responsibility-card responsibility-'+zone.status);
    card.open=selectedZones.has(zone.index);
    card.addEventListener('toggle',()=>{if(card.open)selectedZones.add(zone.index);else selectedZones.delete(zone.index);});
    const preview=node(doc,'summary',undefined,'responsibility-preview');
    preview.append(node(doc,'span',categories[zone.status],'responsibility-badge'),
      node(doc,'strong',text(zone.name),'responsibility-zone-name'),
      node(doc,'span',zone.lead?'Ведёт: '+zone.lead:
        zone.assigned.length?'Исполнители: '+[...new Set(zone.assigned.map(x=>text(x.name)))].join(', '):
        'Никто не назначен','responsibility-zone-people'));
    card.append(preview);
    const details=node(doc,'div',undefined,'responsibility-details');
    if (!zone.lead) details.append(node(doc,'p','Ответственный за зону не подтверждён','responsibility-unconfirmed'));
    if (text(zone.note)) details.append(node(doc,'p',text(zone.note)));
    if (zone.assigned.length) {
      const list=node(doc,'ul',undefined,'responsibility-people');
      for (const item of zone.assigned) {
        const row=node(doc,'li');
        row.append(node(doc,'strong',text(item.name)),node(doc,'span',' — '+text(item.work)));
        list.append(row);
      }
      details.append(list);
    }
    if (text(zone.open)) details.append(node(doc,'p','Без исполнителя на доске: '+text(zone.open),'responsibility-open'));
    const links=(Array.isArray(zone.links)?zone.links:[]).filter(fact=>fact && text(fact.label) && evidenceUrl(fact.url,fact.source));
    if (links.length) {
      const refs=node(doc,'ul',undefined,'responsibility-links');
      for (const fact of links) { const row=node(doc,'li'); row.append(evidenceLabel(doc,fact,app)); refs.append(row); }
      details.append(node(doc,'h3','Задачи и основания'),refs);
      const issues=links.filter(fact=>fact.source==='github'&&/\/issues\/\d+\/?$/.test(evidenceUrl(fact.url,fact.source).pathname)).map(fact=>fact.url);
      if (issues.length && typeof openTasks==='function') {
        const show=node(doc,'button','Показать задачи зоны','effort-zone-work');
        show.type='button';
        show.addEventListener('click',()=>openTasks(issues,text(zone.name)));
        details.append(show);
      }
    }
    card.append(details);
    return card;
  }

  function render() {
    const matching=zones.filter(zone=>!names.size || names.has(zone.lead) ||
      zone.assigned.some(item=>names.has(text(item.name))));
    const counts={all:matching.length,lead:0,assigned:0,unowned:0};
    for (const zone of matching) counts[zone.status]++;
    coverage.replaceChildren(...Object.keys(categories).filter(key=>counts[key]).map(key=>{
      const segment=node(doc,'span',undefined,'responsibility-segment responsibility-'+key);
      segment.style.flexGrow=String(counts[key]);
      return segment;
    }));
    coverage.hidden=!matching.length;
    for (const {key,label,button} of options) {
      button.textContent=label+' · '+counts[key];
      button.setAttribute('aria-pressed',String(selectedStatus===key));
    }
    const shown=matching.filter(zone=>selectedStatus==='all'||zone.status===selectedStatus);
    status.textContent='Зон: '+shown.length+' из '+zones.length+' · Нажми на зону для деталей';
    grid.replaceChildren(...shown.map(tile));
    for (const item of uncovered) if (selectedStatus==='all' && (!names.size || names.has(text(item.name)))) {
      grid.append(node(doc,'p','Зона не подтверждена: '+text(item.name)+(text(item.note)?'. '+text(item.note):''),'responsibility-unmapped'));
    }
    if (!grid.children.length) grid.append(node(doc,'p','Нет зон с таким статусом для выбранных участников.'));
  }
  return {section,refresh(selection){names=selection;render();}};
}

export function renderEffort(content, effort, {doc = document, app, data, modules} = {}) {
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
  const confidenceRank={high:3,medium:2,low:1};
  ranked.sort((a,b)=>(b.score ?? -1) - (a.score ?? -1)
    || (confidenceRank[b.person.confidence] ?? 0) - (confidenceRank[a.person.confidence] ?? 0)
    || text(a.person.name).localeCompare(text(b.person.name),'ru') || a.i - b.i);
  const expanded = new Set();
  ranked.forEach((entry,index)=>{entry.rank=entry.score===null?'—':String(index+1);});
  const controls = node(doc, 'div', undefined, 'effort-controls');
  const peopleFilter = filter(doc, 'Участники', people.map((person, i) => [String(i), text(person.name)]), refresh);
  const sourceFilter = filter(doc, 'Источники фактов', Object.entries(sourceLabels), refresh);
  controls.append(peopleFilter.fieldset, sourceFilter.fieldset);
  const status = node(doc, 'p', undefined, 'effort-selection');
  status.setAttribute('aria-live', 'polite');
  const period = [text(effort.period), text(effort.asOf) && 'Срез: ' + text(effort.asOf)].filter(Boolean).join(' · ');
  content.replaceChildren();
  const tabs=node(doc,'div',undefined,'effort-tabs');
  tabs.setAttribute('role','tablist');
  tabs.setAttribute('aria-label','Разделы Effort');
  const area=node(doc,'div');
  const views=new Map();
  function addView(key,title) {
    const button=node(doc,'button',title,'effort-tab');
    button.type='button';
    button.id='effort-tab-'+key;
    button.setAttribute('role','tab');
    const panel=node(doc,'section',undefined,'effort-view');
    panel.id='effort-'+key;
    panel.setAttribute('role','tabpanel');
    panel.setAttribute('aria-labelledby',button.id);
    button.setAttribute('aria-controls',panel.id);
    button.addEventListener('click',()=>selectView(key));
    button.addEventListener('keydown',event=>{
      const order=[...views.keys()];
      const here=order.indexOf(key);
      const next=event.key==='ArrowRight'?(here+1)%order.length:
        event.key==='ArrowLeft'?(here+order.length-1)%order.length:
        event.key==='Home'?0:event.key==='End'?order.length-1:-1;
      if(next<0)return;
      event.preventDefault();
      selectView(order[next],true);
    });
    views.set(key,{button,panel});
    tabs.append(button);area.append(panel);
    return panel;
  }
  function selectView(key,focus=false) {
    for(const [id,{button,panel,disclosure}] of views) {
      const active=id===key;
      button.setAttribute('aria-selected',String(active));
      button.tabIndex=active?0:-1;
      panel.hidden=!active;
      if(active&&disclosure)disclosure.open=true;
      if(active&&focus)button.focus?.();
    }
  }
  const projects={'MurHub #16':'https://github.com/orgs/swagalabs/projects/16','Global #1':'https://github.com/orgs/swagalabs/projects/1'};
  const overview=modules?.work?addView('overview','Обзор'):null;
  if (overview && text(data?.asOf)) overview.append(node(doc,'p','Срез GitHub: '+text(data.asOf),'effort-as-of'));
  const workView=overview?modules.work.mountEffortWork(overview,data,{doc,app,projectLinks:projects}):null;
  const team=addView('team','Команда');
  if (period) team.append(node(doc,'p',period,'effort-as-of'));
  const teamControls=node(doc,'details',undefined,'effort-team-filters');
  teamControls.append(node(doc,'summary','Фильтры команды'),controls);
  team.append(teamControls,status,table);
  const heat=modules?.attendance?.renderEffortAttendance(data,{doc,app});
  if (heat) team.append(heat.section);
  const methodology=node(doc,'details',undefined,'effort-team-method');
  methodology.append(node(doc,'summary','Как считаются оценки'),
    node(doc,'p','Оценка отражает только видимые свидетельства. Она не измеряет часы и не заменяет полную оценку работы.'));
  if(text(effort.method)) methodology.append(node(doc,'p',text(effort.method)));
  methodology.append(node(doc,'p','При равном балле выше тот, чей вклад лучше подтверждён; затем порядок по имени.'));
  team.append(methodology);
  const openTasks=typeof workView?.setTaskUrls==='function'?(urls,title)=>{
    workView.setTaskUrls(urls,title);
    selectView('overview');
    tabs.scrollIntoView?.({block:'start'});
  }:null;
  const responsibility = renderResponsibility(doc, effort.responsibility, people, app, openTasks);
  if (responsibility) {
    const zones=addView('zones','Зоны');
    views.get('zones').disclosure=responsibility.section;
    zones.append(responsibility.section);
  }
  content.append(tabs,area);
  if(modules?.unavailable) content.append(node(doc,'p','Не удалось загрузить часть графиков. Открой Effort заново.','effort-work-note'));
  selectView(overview?'overview':'team');
  refresh();
  content.hidden = false;
  return true;

  function refresh() {
    const filtered = ranked.filter(({i}) => !peopleFilter.selected.size || peopleFilter.selected.has(String(i)));
    const names=new Set(peopleFilter.selected.size ? filtered.map(({person})=>text(person.name)) : []);
    responsibility?.refresh(names);
    heat?.refresh(names);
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
    const data = await response.json();
    const {effort} = data;
    let modules;
    if (Array.isArray(data.people) && data.people.length && effort) {
      function load(name) {
        const url=new URL(name,import.meta.url);
        url.search=new URL(import.meta.url).search;
        return import(url.href);
      }
      const [work,attendance]=await Promise.allSettled([load('./effort-work.mjs'),load('./effort-attendance.mjs')]);
      modules={work:work.value,attendance:attendance.value,unavailable:work.status!=='fulfilled'||attendance.status!=='fulfilled'};
    }
    if (!effort || !renderEffort(content, effort, {doc, app, data, modules})) {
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
