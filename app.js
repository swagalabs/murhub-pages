const app = window.Telegram?.WebApp;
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

function analyticsLink(label, rawUrl) {
  let url;
  try { url = new URL(rawUrl); } catch { /* not linkable */ }
  if (url?.protocol !== 'https:' || url.hostname !== 'github.com') return analyticsEl('span', label);
  const link = analyticsEl('a', label);
  link.href = url.href;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.addEventListener('click', event => { if (!app?.openLink || event.ctrlKey || event.metaKey) return; event.preventDefault(); app.openLink(url.href); });
  return link;
}

function addAnalyticsLinks(card, title, records, isTask = false) {
  card.append(analyticsEl('h3', title));
  if (!records?.length) {
    card.append(analyticsEl('p', 'Нет подтверждённых записей.'));
    return;
  }
  const projects = new Map();
  for (const record of records) {
    const project = record.project ?? '';
    if (!projects.has(project)) projects.set(project, []);
    projects.get(project).push(record);
  }
  for (const [project, entries] of projects) {
    if (project) card.append(analyticsEl('h4', project));
    const list = analyticsEl('ul');
    for (const record of entries) {
      const row = analyticsEl('li');
      row.append(analyticsLink(record.label, record.url));
      const meta = [
        record.status,
        isTask ? Number.isFinite(record.estimate) ? 'оценка: ' + record.estimate : 'без оценки' : null,
        record.shared === true ? 'совместная' : null,
      ].filter(Boolean).join(' · ');
      if (meta) row.append(analyticsEl('small', meta));
      list.append(row);
    }
    card.append(list);
  }
}

function showAnalytics(report, data) {
  const content = report.querySelector('.analytics-content');
  const cards = analyticsEl('div', undefined, 'analytics-cards');
  const picker = analyticsEl('select');
  const label = analyticsEl('label', 'Показать: ');
  label.append(picker);
  const all = analyticsEl('option', 'Всю команду');
  all.value = '';
  picker.append(all);
  content.replaceChildren(analyticsEl('h2', data.title), analyticsEl('p', [data.period, data.asOf && 'Срез: ' + data.asOf].filter(Boolean).join(' · ')));
  if (data.metrics?.length) {
    const metrics = analyticsEl('section', undefined, 'analytics-metrics');
    metrics.setAttribute('aria-label', 'Показатели проектов');
    for (const metric of data.metrics) {
      const panel = analyticsEl('article', undefined, 'analytics-card');
      const heading = analyticsEl('h3');
      heading.append(analyticsLink(metric.label, metric.url));
      panel.append(heading, analyticsEl('strong', metric.value));
      if (metric.detail) panel.append(analyticsEl('p', metric.detail));
      metrics.append(panel);
    }
    content.append(metrics);
  }
  for (const note of data.notes ?? []) content.append(analyticsEl('p', note));
  content.append(label, cards);
  data.people.forEach((person, i) => {
    const a = person.attendance ?? {};
    const card = analyticsEl('article', undefined, 'analytics-card');
    const heading = analyticsEl('h2', person.name);
    card.append(heading);
    if (person.account) card.append(analyticsEl('p', person.account));
    card.append(analyticsEl('p', 'Присутствие: ' + (a.present ?? '—') + ' / ' + (a.total ?? '—') +
      ' · уваж. ' + (a.excused ?? '—') + ' · пропуски ' + (a.absent ?? '—')));
    if (Array.isArray(a.meetings)) {
      const meetings = analyticsEl('div', undefined, 'analytics-meetings');
      a.meetings.forEach((state, index) => {
        const key = Object.hasOwn(meetingLabels, state) ? state : 'unknown';
        meetings.append(analyticsEl('span', (index + 1) + '. ' + meetingLabels[key], 'analytics-' + key));
      });
      card.append(meetings);
    }
    for (const note of person.notes ?? []) card.append(analyticsEl('p', note));
    addAnalyticsLinks(card, 'Задачи', person.tasks, true);
    addAnalyticsLinks(card, 'Пул-реквесты', person.prs);
    cards.append(card);
    const option = analyticsEl('option', person.name);
    option.value = String(i);
    picker.append(option);
  });
  picker.addEventListener('change', () => [...cards.children].forEach((card, i) => {
    card.hidden = picker.value !== '' && picker.value !== String(i);
  }));
  content.hidden = false;
}

async function loadAnalytics() {
  if (!report || !report.dataset.api || !app?.initData) return;
  const status = report.querySelector('[role=status]');
  try {
    const response = await fetch(new URL('/analytics/report.json', report.dataset.api), {
      cache: 'no-store', credentials: 'omit', headers: {Authorization: 'tma ' + app.initData},
    });
    if (!response.ok) return;
    showAnalytics(report, await response.json());
    status.hidden = true;
  } catch {
    // Keep the group command available as a fallback.
  }
}
loadAnalytics();
