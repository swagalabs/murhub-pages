import { isUnassigned, safeGitHubUrl } from './analytics-filters.mjs';

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function el(doc, tag, value, css) {
  const node=doc.createElement(tag);
  if (value !== undefined) node.textContent=value;
  if (css) node.className=css;
  return node;
}

function statusOf(record) {
  return text(record.shownStatus||record.status).toLowerCase().replace(/[-_]/g,' ').replace(/\s+/g,' ');
}

function stateOf(record) {
  return text(record.shownState||record.state).toLowerCase();
}

function isPullRequest(record) {
  const url=safeGitHubUrl(record.url);
  return Boolean(url && /\/pull\/\d+(?:\/|$)/i.test(url.pathname)) ||
    ['pullrequest','pr'].includes(text(record.type).toLowerCase().replace(/[-_ ]/g,''));
}

function issueUrl(value) {
  const url=safeGitHubUrl(value);
  return url && /^\/[^/]+\/[^/]+\/issues\/\d+\/?$/i.test(url.pathname) ? url : null;
}

function activeTasks(tasks) {
  const groups={progress:[],review:[]};
  const seen=new Set();
  for (const record of tasks) {
    if (!record || isPullRequest(record) || ['closed','merged'].includes(stateOf(record))) continue;
    const state=statusOf(record);
    let list=null;
    if (['in progress','в работе','в процессе'].includes(state)) list=groups.progress;
    if (['in review','review','code review','на ревью','на проверке'].includes(state)) list=groups.review;
    if (!list) continue;
    const url=issueUrl(record.url);
    const key=url ? url.origin+url.pathname.toLowerCase().replace(/\/$/,'') :
      record.id ? 'id:'+String(record.id) : Symbol();
    if (seen.has(key)) continue;
    seen.add(key);
    list.push(record);
  }
  return groups;
}

function taskLink(doc,record,app,issueOnly) {
  const label=text(record.label||record.title)||'Задача GitHub';
  const url=issueOnly ? issueUrl(record.url) : safeGitHubUrl(record.url);
  if (!url) return el(doc,'span',label);
  const a=el(doc,'a',label);
  a.href=url.href;
  a.rel='noopener noreferrer';
  a.target='_blank';
  if (typeof app?.openLink==='function') a.addEventListener('click',event=>{
    if (event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    app.openLink(url.href);
  });
  return a;
}

function taskList(doc,records,app,{issueOnly=false,isTask=true}={}) {
  const list=el(doc,'ul',undefined,'analytics-person-task-list');
  for (const record of records) {
    if (!record) continue;
    const item=el(doc,'li');
    item.append(taskLink(doc,record,app,issueOnly));
    const estimate=Object.hasOwn(record,'shownEstimate') ? record.shownEstimate : record.estimate;
    const sprint=text(record.shownSprint||record.sprint);
    const status=text(record.shownStatus||record.status);
    const meta=[text(record.project),sprint+(sprint&&record.current===false?' (исторический срез)':''),
      status,isTask ? Number.isFinite(estimate)&&estimate>=0 ? estimate+' SP' : 'без оценки' : null,
      record.shared===true?'совместная':null].filter(Boolean).join(' · ');
    if (meta) item.append(el(doc,'small',meta,'analytics-person-task-meta'));
    list.append(item);
  }
  return list;
}

const meetingLabels={present:'Был',excused:'Уваж.',absent:'Пропуск',unknown:'Нет данных'};
const dateFmt=new Intl.DateTimeFormat('ru',{month:'short',day:'numeric',timeZone:'UTC'});
function appendPersonAttendance(doc,body,attendance) {
  const box=el(doc,'section',undefined,'analytics-person-attendance');
  box.append(el(doc,'h3','Посещаемость'));
  if(!attendance?.total){
    box.append(el(doc,'p','Нет записей о встречах по выборке.','analytics-person-empty'));
    body.append(box);
    return;
  }
  const {present,excused,absent}=attendance.counts;
  box.append(el(doc,'p','Был: '+present+' / '+attendance.total+' · уваж. '+excused+' · пропуски '+absent));
  const meetings=el(doc,'div',undefined,'analytics-meetings');
  for(const {status,date,number} of attendance.sessions){
    const key=Object.hasOwn(meetingLabels,status)?status:'unknown';
    const parsed=new Date(date+'T00:00:00Z');
    const label=Number.isFinite(parsed.getTime())?dateFmt.format(parsed):'Мит '+number;
    meetings.append(el(doc,'span',label+': '+meetingLabels[key],'analytics-'+key));
  }
  if(meetings.children.length)box.append(meetings);
  body.append(box);
}

export function renderAnalyticsPerson(doc,person,{zones=[],attendance,open=false,onToggle,app}={}) {
  const unassigned=isUnassigned(person);
  const allTasks=Array.isArray(person.tasks)?person.tasks:[];
  const allPrs=Array.isArray(person.prs)?person.prs:[];
  const name=text(person.name)||(unassigned?'Без исполнителя':'Участник');
  const account=unassigned?'':text(person.account);
  const panel=el(doc,'details',undefined,'analytics-person analytics-card');
  panel.open=Boolean(open);
  const summary=el(doc,'summary',undefined,'analytics-person-summary');
  summary.append(el(doc,'span',name,'analytics-person-name'));
  if (account) summary.append(el(doc,'small',account,'analytics-person-account'));
  const body=el(doc,'div',undefined,'analytics-person-body');
  panel.append(summary,body);
  let lastOpen=panel.open;
  let populated=false;
  if (panel.open) renderBody();
  panel.addEventListener('toggle',()=>{
    if (panel.open&&!populated) renderBody();
    if (panel.open===lastOpen) return;
    lastOpen=panel.open;
    if (typeof onToggle==='function') onToggle(panel.open);
  });
  return panel;

  function renderBody() {
    populated=true;
    if(!unassigned)appendPersonAttendance(doc,body,attendance);
    for (const note of Array.isArray(person.notes)?person.notes:[]) {
      if (text(note)) body.append(el(doc,'p',text(note)));
    }

    const all=el(doc,'details',undefined,'analytics-person-all');
    all.open=false;
    all.append(el(doc,'summary','Все задачи и PR'));
    let allLoaded=false;
    all.addEventListener('toggle',()=>{
      if (!all.open||allLoaded) return;
      allLoaded=true;
      for (const [title,records,isTask] of [['Задачи',allTasks,true],['Пул-реквесты',allPrs,false]]) {
        all.append(el(doc,'h3',title));
        all.append(records.length ? taskList(doc,records,app,{isTask}) :
          el(doc,'p','Нет в текущей выборке.','analytics-person-empty'));
      }
    });
    body.append(all);

    const groups=activeTasks(allTasks);
    const active=el(doc,'section',undefined,'analytics-person-active');
    active.append(el(doc,'h3','Активные задачи по фильтрам'));
    for (const [heading,list] of [['В работе',groups.progress],['На ревью',groups.review]]) {
      const group=el(doc,'section',undefined,'analytics-person-active-group');
      group.append(el(doc,'h4',heading+' · '+list.length));
      group.append(list.length ? taskList(doc,list,app,{issueOnly:true}) :
        el(doc,'p','Нет в текущей выборке.','analytics-person-empty'));
      active.append(group);
    }
    const names=Array.isArray(zones)?[...new Set(zones.map(text).filter(Boolean))]:[];
    if (!unassigned) active.append(el(doc,'p',names.length?'Ведёт: '+names.join(', '):'Зоны не указаны.','analytics-person-zone'));
    body.append(active);
  }
}
