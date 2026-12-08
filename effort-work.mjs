import { filterOptions, filterPeople, safeGitHubUrl } from './analytics-filters.mjs';

const kinds = [
  ['all', 'Все задачи'],
  ['progress', 'В работе'],
  ['review', 'На ревью'],
  ['burned', 'Закрыто (burned)'],
  ['other', 'Остальные'],
];
const number = new Intl.NumberFormat('ru', {maximumFractionDigits:2});

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function canonicalUrl(value) {
  const url = safeGitHubUrl(value);
  return url ? url.origin + url.pathname.replace(/\/+$/, '').toLowerCase() : null;
}

function taskKey(row) {
  const url = canonicalUrl(row.url);
  if (url) return url;
  return row.id ? 'id:' + String(row.id) : Symbol();
}

function isPullRequest(row) {
  const url = safeGitHubUrl(row.url);
  return Boolean(url && /\/pull\/\d+(?:\/|$)/i.test(url.pathname)) ||
    ['pullrequest', 'pr'].includes(text(row.type).toLowerCase().replace(/[-_ ]/g,''));
}

function category(row) {
  if (row.shownState === 'closed') return 'burned';
  const status = text(row.shownStatus).toLowerCase().replace(/[-_]/g,' ').replace(/\s+/g,' ');
  if (['review','in review','code review','на ревью','на проверке'].includes(status)) return 'review';
  if (['in progress','в работе','в процессе'].includes(status)) return 'progress';
  return 'other';
}

function mergeOccurrences(occurrences) {
  const sorted = [...occurrences].sort((a,b) => Number(b.row.current)-Number(a.row.current) ||
    b.row.shownSprint.localeCompare(a.row.shownSprint,'ru',{numeric:true}));
  const main = sorted[0].row;
  const sameSlice = sorted.filter(item => item.row.current === main.current && item.row.shownSprint === main.shownSprint);
  const knownStates = new Set(sameSlice.map(item=>item.row.shownState).filter(state=>state!=='unknown'));
  const estimates = new Set(sameSlice.map(item=>item.row.shownEstimate).filter(value=>value!==null));
  // Do not guess if the same issue has contradictory states/estimates in
  // equivalent snapshots. A missing copy cannot override a verified copy.
  const row = {...main,
    shownState:knownStates.size===1 ? [...knownStates][0] : 'unknown',
    shownEstimate:estimates.size===1 ? [...estimates][0] : null,
    owners:[...new Set(occurrences.map(item=>item.owner).filter(Boolean))],
    projects:[...new Set(sameSlice.map(item=>item.row.project))]};
  row.kind = category(row);
  return row;
}

export function effortWorkRollup(report, selection={}) {
  const groups = new Map();
  const urlScope = Array.isArray(selection.taskUrls) ? new Set(selection.taskUrls.map(canonicalUrl).filter(Boolean)) : null;
  for (const person of filterPeople(report.people ?? [], selection)) {
    for (const row of person.tasks) {
      // The report stores PRs separately, but also fail closed if a PR
      // accidentally appears in a task list.
      if (isPullRequest(row) || (urlScope && !urlScope.has(canonicalUrl(row.url)))) continue;
      const key = taskKey(row);
      if (!groups.has(key)) groups.set(key,[]);
      groups.get(key).push({row,owner:text(person.name)});
    }
  }
  const rows = [...groups.values()].map(mergeOccurrences);
  const stats = Object.fromEntries(kinds.map(([key])=>[key,{count:0,points:0,unestimated:0}]));
  for (const row of rows) {
    for (const key of ['all',row.kind]) {
      stats[key].count++;
      if (row.shownEstimate === null) stats[key].unestimated++;
      else stats[key].points += row.shownEstimate;
    }
  }
  return {rows,stats};
}

function el(doc, tag, value, css) {
  const node=doc.createElement(tag);
  if (value !== undefined) node.textContent=value;
  if (css) node.className=css;
  return node;
}

function gitLink(doc,label,value,app) {
  const url=safeGitHubUrl(value);
  if (!url) return el(doc,'span',label);
  const node=el(doc,'a',label);
  node.href=url.href;
  node.rel='noopener noreferrer';
  node.target='_blank';
  if (typeof app?.openLink==='function') node.addEventListener('click',event=>{
    if (event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    app.openLink(url.href);
  });
  return node;
}

function projectUrl(label, links) {
  if (links && Object.hasOwn(links,label)) return links[label];
  if (/\bmurhub-go\b|(?:^|\s)#16(?:\b|$)/i.test(label)) return 'https://github.com/orgs/swagalabs/projects/16';
  if (/global\s+management|(?:^|\s)#1(?:\b|$)/i.test(label)) return 'https://github.com/orgs/swagalabs/projects/1';
  return null;
}

function checkboxGroup(doc, title, choices, onChange) {
  const control=el(doc,'details',undefined,'effort-work-filter');
  const label=el(doc,'summary',title+' · все');
  const options=el(doc,'div',undefined,'effort-work-options');
  const selected=new Set();
  const inputs=[];
  for (const item of choices) {
    const {value,label:name}=typeof item==='string' ? {value:item,label:item} : item;
    const input=el(doc,'input');
    input.type='checkbox';
    input.value=value;
    input.addEventListener('change',()=>{
      if (input.checked) selected.add(value); else selected.delete(value);
      label.textContent=title+(selected.size ? ' · '+selected.size : ' · все');
      onChange();
    });
    inputs.push(input);
    const line=el(doc,'label');
    line.append(input,el(doc,'span',name));
    options.append(line);
  }
  if (!inputs.length) options.append(el(doc,'p','Нет вариантов.'));
  control.append(label,options);
  return {control,selected,clear(){
    selected.clear();
    inputs.forEach(input=>{input.checked=false;});
    label.textContent=title+' · все';
  }};
}

function points(stats) {
  return stats.count && stats.unestimated===stats.count ? '— SP' : number.format(stats.points)+' SP';
}

function renderRows(doc,target,rows,app,links) {
  if (!rows.length) {
    target.replaceChildren(el(doc,'p','Нет задач по выбранным фильтрам.'));
    return;
  }
  const blocks=new Map();
  for (const row of rows) {
    if (!blocks.has(row.project)) blocks.set(row.project,[]);
    blocks.get(row.project).push(row);
  }
  target.replaceChildren();
  for (const [project,items] of blocks) {
    const heading=el(doc,'h4');
    heading.append(gitLink(doc,project,projectUrl(project,links),app));
    const list=el(doc,'ul',undefined,'effort-work-task-list');
    for (const row of items) {
      const item=el(doc,'li');
      const meta=[row.shownSprint+(row.current?'':' · исторический срез'), row.shownStatus+(row.shownStatus==='Done'&&row.shownState==='open'?' на доске, issue открыт':''),
        row.shownEstimate===null?'без оценки':number.format(row.shownEstimate)+' SP',
        row.owners.join(', '), row.projects.filter(value=>value!==project).join(', ')].filter(Boolean).join(' · ');
      item.append(gitLink(doc,text(row.label)||text(row.title)||'Задача GitHub',row.url,app),el(doc,'small',meta,'effort-work-task-meta'));
      list.append(item);
    }
    target.append(heading,list);
  }
}

export function mountEffortWork(container, report, {doc=document,app,projectLinks}={}) {
  if (!Array.isArray(report?.people)) return false;
  const section=el(doc,'section',undefined,'effort-work');
  const filters=el(doc,'div',undefined,'effort-work-filters');
  const options=filterOptions(report.people,report.meetings);
  const specs=[['projects','Проект'],['sprints','Спринт'],['people','Участники']];
  const controls=Object.fromEntries(specs.map(([key,label])=>[key,checkboxGroup(doc,label,options[key],update)]));
  for (const {control} of Object.values(controls)) filters.append(control);
  const clear=el(doc,'button','Сбросить','effort-work-clear');
  clear.type='button';
  clear.addEventListener('click',()=>{
    Object.values(controls).forEach(control=>control.clear());
    active='all';
    taskUrls=null;
    zoneTitle='';
    update();
  });
  filters.append(clear);
  const metrics=el(doc,'div',undefined,'effort-work-metrics');
  const chart=el(doc,'div',undefined,'effort-work-chart');
  chart.setAttribute('aria-label','Распределение оценённых SP по статусам');
  const status=el(doc,'p',undefined,'effort-work-status');
  status.setAttribute('aria-live','polite');
  const taskList=el(doc,'details',undefined,'effort-work-list');
  taskList.open=false;
  const listHeading=el(doc,'summary','Список задач');
  const results=el(doc,'div',undefined,'effort-work-results');
  taskList.append(listHeading,results);
  let active='all';
  let taskUrls=null;
  let zoneTitle='';
  const scope=el(doc,'button',undefined,'effort-work-scope');
  scope.type='button';
  scope.addEventListener('click',()=>{taskUrls=null;zoneTitle='';update();});
  filters.append(scope);
  function drill(key) {
    active=active===key?'all':key;
    taskList.open=true;
    update();
  }
  const buttons=new Map();
  const chartRows=new Map();
  for (const [key,label] of kinds) {
    if (key!=='other') {
      const button=el(doc,'button',undefined,'effort-work-metric');
      button.type='button';
      button.setAttribute('data-kind',key);
      const value=el(doc,'strong');
      const detail=el(doc,'small');
      button.append(el(doc,'span',label),value,detail);
      button.addEventListener('click',()=>drill(key));
      metrics.append(button);
      buttons.set(key,{button,value,detail});
    }
    if (key!=='all') {
      const chartRow=el(doc,'button',undefined,'effort-work-chart-row');
      chartRow.type='button';
      chartRow.setAttribute('data-kind',key);
      chartRow.addEventListener('click',()=>drill(key));
      const labelNode=el(doc,'span',label);
      const meter=el(doc,'meter');
      const value=el(doc,'small');
      chartRow.append(labelNode,meter,value);
      chart.append(chartRow);
      chartRows.set(key,{label,meter,value,chartRow});
    }
  }
  const boards=el(doc,'nav',undefined,'effort-work-boards');
  boards.setAttribute('aria-label','Проекты GitHub');
  for(const name of options.projects) {
    const url=projectUrl(name,projectLinks??report.projectLinks);
    if(url)boards.append(gitLink(doc,name,url,app));
  }
  section.append(el(doc,'h2','Объём работы по задачам'),boards,filters,metrics,
    el(doc,'h3','Распределение SP'),chart,
    el(doc,'p','Нажми на карточку или полосу, чтобы раскрыть задачи. SP считаются один раз на задачу. Закрыто — только issues, закрытые в GitHub. PR и задачи без оценки не добавляют SP.','effort-work-note'),
    status,taskList);
  container.append(section);
  update();
  return {section,setTaskUrls(urls,title) {
    taskUrls=Array.isArray(urls) ? [...urls] : null;
    zoneTitle=taskUrls?text(title):'';
    Object.values(controls).forEach(control=>control.clear());
    active='all';
    taskList.open=true;
    update();
  }};

  function update() {
    const selection=Object.fromEntries(Object.entries(controls).map(([key,control])=>[key,control.selected]));
    const {rows,stats}=effortWorkRollup(report,{...selection,taskUrls});
    clear.disabled=active==='all'&&!taskUrls&&!Object.values(selection).some(value=>value.size);
    for (const [key,{button,value,detail}] of buttons) {
      button.setAttribute('aria-pressed',String(active===key));
      value.textContent=points(stats[key]);
      detail.textContent=stats[key].count+' задач · '+stats[key].unestimated+' без оценки';
    }
    for (const [key,{label,meter,value,chartRow}] of chartRows) {
      chartRow.setAttribute('aria-pressed',String(active===key));
      meter.max=Math.max(1,stats.all.points);
      meter.value=stats[key].points;
      meter.setAttribute('aria-label',label+': '+points(stats[key]));
      value.textContent=points(stats[key]);
    }
    const selected=rows.filter(row=>active==='all'||row.kind===active);
    status.textContent='Задачи: '+selected.length+' из '+stats.all.count+(taskUrls?' · задачи выбранной зоны':'');
    listHeading.textContent='Список задач · '+selected.length;
    scope.hidden=!taskUrls;
    scope.textContent=(zoneTitle?'Зона: '+zoneTitle:'Убрать фильтр зоны')+' ×';
    renderRows(doc,results,selected,app,projectLinks??report.projectLinks);
  }
}
