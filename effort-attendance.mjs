import { isUnassigned, selectAttendance } from './analytics-filters.mjs';

const labels={present:'Был',absent:'Пропуск',excused:'Уважительное отсутствие',unknown:'Нет данных'};
const symbols={present:'✓',absent:'×',excused:'~',unknown:'·'};
const shortLabels={present:'Посещения',absent:'Пропуски',excused:'Уважительные'};
const dateLabels=new Intl.DateTimeFormat('ru',{month:'short',day:'numeric',timeZone:'UTC'});
const fullDates=new Intl.DateTimeFormat('ru',{month:'long',day:'numeric',timeZone:'UTC'});
function make(doc,tag,value,cls) {
  const el=doc.createElement(tag);
  if(value!==undefined)el.textContent=value;
  if(cls)el.className=cls;
  return el;
}
function date(date,formatter,fallback){
  if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date))return fallback;
  const parsed=new Date(date+'T00:00:00Z');
  return Number.isFinite(parsed.getTime())?formatter.format(parsed):fallback;
}
function meetingLink(data){
  for(const person of data.effort?.people ?? []) {
    for(const fact of person.facts ?? []) {
      if(fact.source!=='telegram')continue;
      try {
        const url=new URL(fact.url);
        if(url.protocol==='https:'&&url.hostname==='t.me'&&!url.port&&!url.username&&!url.password&&
          /^\/(?:c\/\d+|[\w]+)\/\d+(?:\/\d+)?\/?$/.test(url.pathname)) {
          url.search='';url.hash='';return url.href;
        }
      } catch {}
    }
  }
  return null;
}
export function renderEffortAttendance(data,{doc,app}={}){
  const schedule=Array.isArray(data.meetings)?data.meetings:[];
  const roster=Array.isArray(data.people)?data.people.filter(person=>person&&!isUnassigned(person)):[];
  if(!schedule.length||!roster.length)return null;
  const section=make(doc,'details',undefined,'effort-attendance-panel');
  section.id='effort-attendance';
  section.open=false;
  const titleBar=make(doc,'summary',undefined,'responsibility-drawer');
  titleBar.append(make(doc,'span','Посещаемость по встречам','responsibility-drawer-title'),make(doc,'span',String(schedule.length),'responsibility-total'));
  section.append(titleBar);
  const box=make(doc,'div',undefined,'effort-attendance-body');
  section.append(box);
  const legend=make(doc,'div',undefined,'effort-heat-legend');
  const summary=make(doc,'p',undefined,'effort-heat-message');
  summary.setAttribute('aria-live','polite');
  const scroll=make(doc,'div',undefined,'effort-heat-scroll');
  const table=make(doc,'table',undefined,'effort-heat-table');
  const thead=make(doc,'thead'),body=make(doc,'tbody');
  const header=make(doc,'tr');
  const title=make(doc,'th','Участник');title.scope='col';
  header.append(title);
  for(const [i,meeting] of schedule.entries()){
    const th=make(doc,'th',date(meeting?.date,dateLabels,'Мит '+(i+1)));th.scope='col';
    header.append(th);
  }
  thead.append(header);
  table.append(thead,body);
  scroll.append(table);
  const detail=make(doc,'p',undefined,'effort-heat-message');
  detail.setAttribute('aria-live','polite');
  box.append(legend,summary,scroll,detail);
  const link=meetingLink(data);
  if(link){
    const ref=make(doc,'a','Закрепы Meetings в Telegram','effort-heat-source');
    ref.href=link;ref.target='_blank';ref.rel='noopener noreferrer';
    if(typeof app?.openTelegramLink==='function')ref.addEventListener('click',event=>{
      if(event.metaKey||event.ctrlKey)return;
      event.preventDefault();app.openTelegramLink(link);
    });
    box.append(ref);
  }
  let active='',rows=[];
  const controls=Object.entries(shortLabels).map(([key,label])=>{
    const button=make(doc,'button',undefined,'effort-heat-key '+key);
    button.type='button';
    button.addEventListener('click',()=>{active=active===key?'':key;paint();});
    legend.append(button);
    return {key,label,button};
  });
  function paint() {
    const totals={present:0,absent:0,excused:0};
    for(const row of rows)for(const key of Object.keys(totals))totals[key]+=row.counts[key];
    for(const {key,label,button} of controls){
      button.textContent=label+' · '+totals[key];button.setAttribute('aria-pressed',String(key===active));
    }
    const shown=rows.filter(row=>!active||row.counts[active]>0);
    const total=rows.length*schedule.length;
    summary.textContent='Посетили: '+totals.present+' из '+total+(active?' · В таблице: '+shown.length+' из '+rows.length:'');
    detail.textContent='Нажми на ячейку, чтобы увидеть статус встречи.';
    body.replaceChildren(...shown.map(row=>{
      const tr=make(doc,'tr');
      const name=make(doc,'th',row.name);name.scope='row';tr.append(name);
      const statuses=new Map(row.sessions.map(session=>[session.number,session.status]));
      for(const [i,meeting] of schedule.entries()){
        const value=statuses.get(i+1);
        const key=Object.hasOwn(labels,value)?value:'unknown';
        const explanation=row.name+' · '+date(meeting?.date,fullDates,'Мит '+(i+1))+' · '+labels[key];
        const td=make(doc,'td');
        const button=make(doc,'button',symbols[key],'effort-heat-cell '+key);
        button.type='button';button.title=explanation;button.setAttribute('aria-label',explanation);
        button.addEventListener('click',()=>{detail.textContent=explanation;});
        td.append(button);tr.append(td);
      }
      return tr;
    }));
    if(!shown.length){
      const tr=make(doc,'tr'),td=make(doc,'td','По этому фильтру нет записей.');
      td.colSpan=schedule.length+1;tr.append(td);body.append(tr);
    }
  }
  return {section,refresh(names=new Set()){
    rows=selectAttendance(roster.filter(row=>!names.size||names.has(row.name)),schedule);
    paint();
  }};
}
