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

function drawer(doc, title, css) {
  const panel=el(doc,'details',undefined,'effort-work-drawer '+css);
  panel.open=false;
  const summary=el(doc,'summary',title);
  panel.append(summary);
  return {panel,summary};
}

export function mountEffortWork(container, report, {doc=document,app,projectLinks}={}) {
  if (!Array.isArray(report?.people)) return false;
  const section=el(doc,'section',undefined,'effort-work');
  const metrics=el(doc,'div',undefined,'effort-work-metrics');
  const chart=el(doc,'figure',undefined,'effort-work-chart');
  const stack=el(doc,'div',undefined,'effort-work-stack');
  const chartEmpty=el(doc,'p','Нет оценённых SP в выборке.','effort-work-chart-empty');
  chart.append(el(doc,'figcaption','Распределение оценённых SP'),stack,chartEmpty);
  const links=projectLinks??report.projectLinks;
  const options=filterOptions(report.people,report.meetings);

  const filterDrawer=drawer(doc,'Фильтры','effort-work-filter-drawer');
  const filters=el(doc,'div',undefined,'effort-work-filters');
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
  filterDrawer.panel.append(filters);
  const boards=el(doc,'nav',undefined,'effort-work-boards');
  boards.setAttribute('aria-label','Проекты GitHub');
  for(const name of options.projects) {
    const url=projectUrl(name,links);
    if(url)boards.append(gitLink(doc,name,url,app));
  }
  if (boards.children.length) filterDrawer.panel.append(boards);

  const taskDrawer=drawer(doc,'Список задач','effort-work-task-drawer effort-work-list');
  const status=el(doc,'p',undefined,'effort-work-status');
  status.setAttribute('aria-live','polite');
  const results=el(doc,'div',undefined,'effort-work-results');
  results.id='effort-work-task-results';
  const scope=el(doc,'button',undefined,'effort-work-scope');
  scope.type='button';
  scope.addEventListener('click',()=>{taskUrls=null;zoneTitle='';update();});
  taskDrawer.panel.append(status,scope,results);
  taskDrawer.panel.addEventListener('toggle',renderTaskList);

  const method=drawer(doc,'Как считаем','effort-work-method');
  method.panel.append(el(doc,'p','SP считаются один раз на уникальную задачу. Закрыто — только issues, закрытые в GitHub; статус Done на доске сам по себе не считается. PR и карточки без оценки не добавляют SP. В работе и на ревью — отдельные статусы доски. Для предыдущих спринтов используем исторические срезы. Нажми на карточку или сегмент, чтобы увидеть задачи.','effort-work-note'));

  let active='all';
  let taskUrls=null;
  let zoneTitle='';
  let selectedRows=[];
  let revision=0;
  let renderedRevision=-1;
  function drill(key) {
    active=active===key?'all':key;
    taskDrawer.panel.open=true;
    update();
  }
  const buttons=new Map();
  const segments=new Map();
  for (const [key,label] of kinds) {
    if (key!=='other') {
      const button=el(doc,'button',undefined,'effort-work-metric');
      button.type='button';
      button.setAttribute('data-kind',key);
      button.setAttribute('aria-controls',results.id);
      const value=el(doc,'strong');
      const detail=el(doc,'small');
      button.append(el(doc,'span',label),value,detail);
      button.addEventListener('click',()=>drill(key));
      metrics.append(button);
      buttons.set(key,{button,value,detail});
    }
    if (key!=='all') {
      const segment=el(doc,'button',undefined,'effort-work-segment');
      segment.type='button';
      segment.setAttribute('data-kind',key);
      segment.setAttribute('aria-controls',results.id);
      segment.addEventListener('click',()=>drill(key));
      const segmentLabel=el(doc,'span',undefined,'effort-work-segment-label');
      segment.append(segmentLabel);
      stack.append(segment);
      segments.set(key,{segment,segmentLabel,label});
    }
  }
  section.append(el(doc,'h2','Объём работы по задачам'),metrics,chart,
    filterDrawer.panel,taskDrawer.panel,method.panel);
  container.append(section);
  update();
  return {section,setTaskUrls(urls,title) {
    taskUrls=Array.isArray(urls) ? [...urls] : null;
    zoneTitle=taskUrls?text(title):'';
    Object.values(controls).forEach(control=>control.clear());
    active='all';
    taskDrawer.panel.open=true;
    update();
  }};

  function update() {
    const selection=Object.fromEntries(Object.entries(controls).map(([key,control])=>[key,control.selected]));
    const {rows,stats}=effortWorkRollup(report,{...selection,taskUrls});
    const filterCount=Object.values(selection).reduce((sum,set)=>sum+set.size,0)+Number(Boolean(taskUrls));
    clear.disabled=active==='all'&&!filterCount;
    filterDrawer.summary.textContent='Фильтры'+(filterCount?' · '+filterCount:'');
    for (const [key,{button,value,detail}] of buttons) {
      button.setAttribute('aria-pressed',String(active===key));
      value.textContent=points(stats[key]);
      detail.textContent=stats[key].count+' задач'+(stats[key].unestimated?' · '+stats[key].unestimated+' без оценки':'');
    }
    stack.hidden=stats.all.points===0;
    chartEmpty.hidden=!stack.hidden;
    for (const [key,{segment,segmentLabel,label}] of segments) {
      const value=stats[key].points;
      segment.hidden=value===0;
      segment.setAttribute('aria-pressed',String(active===key));
      const share=stats.all.points ? value/stats.all.points : 0;
      segment.style.setProperty('--effort-work-share',(100*share)+'%');
      const description=label+': '+points(stats[key]);
      segment.setAttribute('aria-label',description);
      segment.title=description;
      segmentLabel.textContent=number.format(value);
      segmentLabel.hidden=share<.1;
    }
    selectedRows=rows.filter(row=>active==='all'||row.kind===active);
    status.textContent='Задачи: '+selectedRows.length+' из '+stats.all.count+(taskUrls?' · задачи выбранной зоны':'');
    taskDrawer.summary.textContent='Список задач · '+selectedRows.length;
    scope.hidden=!taskUrls;
    scope.textContent=(zoneTitle?'Зона: '+zoneTitle:'Убрать фильтр зоны')+' ×';
    revision++;
    renderTaskList();
  }

  function renderTaskList() {
    if (!taskDrawer.panel.open) {
      if (renderedRevision!==-1) results.replaceChildren();
      renderedRevision=-1;
      return;
    }
    if (renderedRevision===revision) return;
    renderRows(doc,results,selectedRows,app,links);
    renderedRevision=revision;
  }
}
