const app = window.Telegram?.WebApp;
try {
  app?.setHeaderColor?.('#11120F');
  app?.setBackgroundColor?.('#11120F');
  app?.setBottomBarColor?.('#11120F');
} catch { /* Older clients keep their native frame colors. */ }
app?.ready();
const root = new URL(document.documentElement.dataset.root, location.href);
const update = document.querySelector('#update');
document.querySelectorAll('a[data-project]').forEach(link => {
  link.addEventListener('click', event => {
    if (!app?.initData || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    app.openLink(link.href);
  });
});

let checking = false;
async function checkVersion() {
  if (!update || document.hidden || checking) return;
  checking = true;
  try {
    const response = await fetch(new URL('version.json', root), {cache: 'no-store'});
    if (!response.ok) return;
    const version = await response.json();
    if (version.sha === document.documentElement.dataset.sha) return;
    update.hidden = false;
    update.onclick = () => {
      const path = location.pathname.slice(root.pathname.length);
      const url = !path || version.pages.includes(path) ? new URL(location.href) : new URL(root);
      url.searchParams.set('v', version.sha.slice(0, 12));
      location.replace(url);
    };
  } catch {
    // Keep the current page readable during a connection interruption.
  } finally {
    checking = false;
  }
}
document.addEventListener('visibilitychange', checkVersion);
app?.onEvent?.('activated', checkVersion);
window.addEventListener('pageshow', checkVersion);
setInterval(checkVersion, 60000);

const library = document.querySelector('.library');
if (library) {
  const filter = library.querySelector('.filter');
  const input = filter.querySelector('input');
  const status = library.querySelector('.results');
  filter.hidden = false;
  input.addEventListener('input', () => {
    const query = input.value.trim().toLocaleLowerCase();
    let count = 0;
    library.querySelectorAll('.section').forEach(section => {
      let visible = 0;
      section.querySelectorAll('li').forEach(row => {
        row.hidden = !row.textContent.toLocaleLowerCase().includes(query);
        if (!row.hidden) visible++;
      });
      section.hidden = visible === 0;
      count += visible;
    });
    status.hidden = query === '';
    status.textContent = count ? `Найдено материалов: ${count}` : 'Материалов с таким названием нет.';
  });
}

const report = document.querySelector('#analytics-report');
if (app?.initDataUnsafe?.start_param === 'analytics' && !report && [root.pathname, new URL('index.html', root).pathname].includes(location.pathname)) {
  location.replace(new URL('analytics.html', root));
}
function analyticsEl(tag, text, className) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (className) el.className = className;
  return el;
}
const meetingLabels = {present:'Был', excused:'Уваж.', absent:'Пропуск', unknown:'Нет данных'};

function analyticsLink(label, rawUrl, analytics) {
  const url = analytics.safeGitHubUrl(rawUrl);
  if (!url) return analyticsEl('span', label);
  const link = analyticsEl('a', label);
  link.href = url.href;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.addEventListener('click', event => { if (!app?.openLink || event.ctrlKey || event.metaKey) return; event.preventDefault(); app.openLink(url.href); });
  return link;
}

function addAnalyticsLinks(card, title, records, analytics, isTask = false) {
  card.append(analyticsEl('h3', title));
  if (!records?.length) {
    card.append(analyticsEl('p', 'Нет записей по выборке.'));
    return;
  }
  const projects = new Map();
  for (const record of records) {
    if (!projects.has(record.project)) projects.set(record.project, []);
    projects.get(record.project).push(record);
  }
  for (const [project, entries] of projects) {
    card.append(analyticsEl('h4', project));
    const list = analyticsEl('ul');
    for (const record of entries) {
      const row = analyticsEl('li');
      row.append(analyticsLink(record.label, record.url, analytics));
      const state = {closed: 'GitHub: закрыта', merged: 'GitHub: смержен', open: 'GitHub: открыт', unknown: 'GitHub: статус неизвестен'}[record.shownState];
      const meta = [
        record.current ? record.shownSprint : record.shownSprint + ' (исторический срез)',
        record.shownStatus,
        state,
        isTask ? record.shownEstimate === null ? 'без оценки' : 'оценка: ' + record.shownEstimate + ' SP' : null,
        record.shared === true ? 'совместная' : null,
      ].filter(Boolean).join(' · ');
      row.append(analyticsEl('small', meta));
      list.append(row);
    }
    card.append(list);
  }
}

function analyticsFilter(title, choices, update) {
  const group = analyticsEl('details', undefined, 'analytics-filter');
  const label = analyticsEl('summary', title);
  const list = analyticsEl('div', undefined, 'analytics-filter-options');
  group.append(label, list);
  const selected = new Set();
  const inputs = choices.map(item => {
    const {value, label} = typeof item === 'string' ? {value: item, label: item} : item;
    const input = analyticsEl('input');
    const row = analyticsEl('label');
    input.type = 'checkbox';
    input.value = value;
    row.append(input, analyticsEl('span', label));
    list.append(row);
    input.addEventListener('change', () => {
      if (input.checked) selected.add(value); else selected.delete(value);
      refreshLabel();
      update();
    });
    return input;
  });
  if (!inputs.length) list.append(analyticsEl('p', 'Нет вариантов.'));
  function refreshLabel() {
    label.textContent = title + (selected.size ? ' · ' + selected.size : ' · все');
  }
  refreshLabel();
  return {group, selected, clear() {
    selected.clear();
    inputs.forEach(input => {input.checked = false;});
    refreshLabel();
  }};
}

function appendAnalyticsSummary(summary, result, active) {
  const pointText = ({total, missing}, count) => count && count === missing ? '—' : String(total);
  summary.replaceChildren(
    analyticsEl('h2', active ? 'По выбранным фильтрам' : 'По всем карточкам отчёта'),
    analyticsEl('p', 'Участники: ' + result.people + ' · задачи: ' + result.tasks + ' · PR: ' + result.prs),
    analyticsEl('p', 'Оценка задач: ' + pointText(result.assessed, result.tasks) + ' SP · без оценки: ' + result.assessed.missing),
    analyticsEl('p', 'Закрыто по GitHub: ' + result.closed + ' · закрытые SP: ' +
      pointText(result.closedAssessed, result.closed) + ' · закрыто без оценки: ' + result.closedAssessed.missing),
  );
  if (result.stateUnknown) summary.append(analyticsEl('small', 'Статус GitHub не подтверждён: ' + result.stateUnknown + ' задач.'));
  summary.append(analyticsEl('small', 'Совместные задачи считаются один раз. PR не добавляют SP.'));
}

function renderAttendance(section, attendance, filtered) {
  section.replaceChildren(
    analyticsEl('h2', 'Посещаемость'),
    analyticsEl('p', filtered ? 'По выбранным спринтам. Проект и статус задач не влияют.' :
      'За все записанные встречи. Проект и статус задач не влияют.'),
  );
  if (!attendance.length || attendance.every(person => !person.total)) {
    section.append(analyticsEl('p', 'Нет записей о встречах по этой выборке.'));
    return;
  }
  const people = analyticsEl('div', undefined, 'analytics-attendance-cards');
  for (const {name, sessions, counts, total} of attendance) {
    const entry = analyticsEl('article', undefined, 'analytics-card');
    entry.append(analyticsEl('h3', name));
    if (!total) {
      entry.append(analyticsEl('p', 'Нет записей.'));
    } else {
      entry.append(analyticsEl('p', 'Был: ' + counts.present + ' / ' + total + ' · уваж. ' +
        counts.excused + ' · пропуски ' + counts.absent));
      if (sessions.length) {
        const meetings = analyticsEl('div', undefined, 'analytics-meetings');
        sessions.forEach(({status, date, number}) => {
          const key = Object.hasOwn(meetingLabels, status) ? status : 'unknown';
          meetings.append(analyticsEl('span', (date || 'Мит ' + number) + ': ' + meetingLabels[key], 'analytics-' + key));
        });
        entry.append(meetings);
      }
    }
    people.append(entry);
  }
  section.append(people);
}

function showAnalytics(report, data, analytics) {
  const content = report.querySelector('.analytics-content');
  const cards = analyticsEl('div', undefined, 'analytics-cards');
  const summary = analyticsEl('section', undefined, 'analytics-summary analytics-card');
  summary.setAttribute('aria-live', 'polite');
  const filters = analyticsEl('section', undefined, 'analytics-filters');
  filters.setAttribute('aria-label', 'Фильтры отчёта');
  const groups = analyticsEl('div', undefined, 'analytics-filter-groups');
  const attendance = analyticsEl('section', undefined, 'analytics-attendance');
  const optionSets = analytics.filterOptions(data.people, data.meetings);
  const specs = {people:'Люди', sprints:'Спринт', projects:'Проект', statuses:'Статус'};
  const controls = Object.fromEntries(Object.entries(specs).map(([key, title]) =>
    [key, analyticsFilter(title, optionSets[key], refresh)]));
  for (const {group} of Object.values(controls)) groups.append(group);
  const clear = analyticsEl('button', 'Сбросить фильтры', 'analytics-clear');
  clear.type = 'button';
  clear.addEventListener('click', () => {
    Object.values(controls).forEach(control => control.clear());
    refresh();
  });
  filters.append(analyticsEl('h2', 'Фильтры'), groups, clear);
  content.replaceChildren(analyticsEl('h2', data.title), analyticsEl('p', [data.period, data.asOf && 'Срез: ' + data.asOf].filter(Boolean).join(' · ')));
  for (const note of data.notes ?? []) content.append(analyticsEl('p', note));
  content.append(filters, summary);
  if (data.metrics?.length) {
    const overall = analyticsEl('section', undefined, 'analytics-overall');
    overall.append(analyticsEl('h2', 'Общие показатели проектов'), analyticsEl('p', 'Эти показатели не меняются от фильтров.'));
    const metrics = analyticsEl('div', undefined, 'analytics-metrics');
    for (const metric of data.metrics) {
      const panel = analyticsEl('article', undefined, 'analytics-card');
      const heading = analyticsEl('h3');
      heading.append(analyticsLink(metric.label, metric.url, analytics));
      panel.append(heading, analyticsEl('strong', metric.value));
      if (metric.detail) panel.append(analyticsEl('p', metric.detail));
      metrics.append(panel);
    }
    overall.append(metrics);
    content.append(overall);
  }
  content.append(attendance, cards);
  refresh();
  content.hidden = false;

  function refresh() {
    const selection = Object.fromEntries(Object.entries(controls).map(([key, control]) => [key, control.selected]));
    const active = Object.values(selection).some(selected => selected.size);
    clear.disabled = !active;
    const selected = analytics.filterPeople(data.people, selection);
    appendAnalyticsSummary(summary, analytics.summarize(selected), active);
    renderAttendance(attendance, analytics.selectAttendance(data.people, data.meetings, selection), selection.sprints.size > 0);
    cards.replaceChildren();
    if (!selected.length) cards.append(analyticsEl('p', 'По этим фильтрам ничего не найдено.'));
    for (const person of selected) {
      const card = analyticsEl('article', undefined, 'analytics-card');
      card.append(analyticsEl('h2', person.name));
      if (person.account) card.append(analyticsEl('p', person.account));
      for (const note of person.notes ?? []) card.append(analyticsEl('p', note));
      addAnalyticsLinks(card, 'Задачи', person.tasks, analytics, true);
      addAnalyticsLinks(card, 'Пул-реквесты', person.prs, analytics);
      cards.append(card);
    }
  }
}

function revealEffortLinks() {
  document.querySelectorAll('a[data-effort-link]').forEach(link => { link.hidden = false; });
}

function hasEffort(data) {
  return Array.isArray(data?.effort?.people);
}

async function loadAnalytics() {
  if (!report || !report.dataset.api || !app?.initData) return;
  const status = report.querySelector('[role=status]');
  try {
    const response = await fetch(new URL('/analytics/report.json', report.dataset.api), {
      cache: 'no-store', credentials: 'omit', headers: {Authorization: 'tma ' + app.initData},
    });
    if (!response.ok) return;
    const moduleUrl = new URL('analytics-filters.mjs', root);
    if (report.dataset.build) moduleUrl.searchParams.set('v', report.dataset.build);
    const [data, analytics] = await Promise.all([response.json(), import(moduleUrl)]);
    if (hasEffort(data)) revealEffortLinks();
    showAnalytics(report, data, analytics);
    status.hidden = true;
  } catch {
    // Keep the group command available as a fallback.
  }
}
loadAnalytics();

const effort = document.querySelector('#effort-report');
if (effort?.dataset.api && app?.initData) {
  const moduleUrl = new URL('effort.mjs', root);
  if (effort.dataset.build) moduleUrl.searchParams.set('v', effort.dataset.build);
  import(moduleUrl).then(module => module.loadEffort(effort, {app})).then(available => {
    if (available) revealEffortLinks();
  }).catch(() => {
    effort.querySelector('[role=status]').textContent = 'Не удалось открыть вкладку. Попробуй открыть её ещё раз.';
  });
}

async function checkEffortNavigation() {
  const link = document.querySelector('a[data-effort-link]');
  if (report || effort || !link?.dataset.api || !app?.initData) return;
  try {
    const response = await fetch(new URL('/analytics/report.json', link.dataset.api), {
      cache: 'no-store', credentials: 'omit', headers: {Authorization: 'tma ' + app.initData},
    });
    if (response.ok && hasEffort(await response.json())) revealEffortLinks();
  } catch { /* Leave a protected navigation item hidden. */ }
}
checkEffortNavigation();
