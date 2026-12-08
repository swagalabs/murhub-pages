export const missingSprint = 'Без спринта';
export const missingProject = 'Без проекта';
export const missingStatus = 'Статус не подтверждён';

const knownStates = new Set(['open', 'closed', 'merged']);
const stateLabels = {open: 'Open', closed: 'Closed', merged: 'Merged'};

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function estimate(value) {
  return Number.isFinite(value) && value >= 0 ? value : null;
}

function view(record, snapshot, current) {
  const state = knownStates.has(snapshot.state) ? snapshot.state : 'unknown';
  return {...record, shownSprint: text(snapshot.sprint) || missingSprint,
    shownStatus: text(snapshot.status) || stateLabels[state] || missingStatus,
    shownState: state, shownEstimate: estimate(snapshot.estimate),
    project: text(record.project) || missingProject, current};
}

function variants(record) {
  const current = view(record, record, true);
  const old = new Map();
  for (const value of Array.isArray(record.sprints) ? record.sprints : []) {
    const sprint = text(value);
    if (sprint && sprint !== current.shownSprint) old.set(sprint, view(record, {sprint}, false));
  }
  for (const data of Array.isArray(record.history) ? record.history : []) {
    const sprint = text(data?.sprint);
    if (sprint && sprint !== current.shownSprint) old.set(sprint, view(record, data, false));
  }
  return [current, ...old.values()];
}

const sortLabels = (first, second) => first.localeCompare(second, 'ru', {numeric: true});

export function filterOptions(people, meetings = []) {
  const sprints = new Set(meetings.map(meeting => text(meeting?.sprint)).filter(Boolean));
  const projects = new Set();
  const statuses = new Set();
  people.forEach(person => {
    for (const record of [...(person.tasks ?? []), ...(person.prs ?? [])]) {
      for (const row of variants(record)) {
        sprints.add(row.shownSprint);
        projects.add(row.project);
        statuses.add(row.shownStatus);
      }
    }
  });
  return {people: people.map((person, i) => ({value: String(i), label: person.name})),
    sprints: [...sprints].sort(sortLabels), projects: [...projects].sort(sortLabels),
    statuses: [...statuses].sort(sortLabels)};
}

function matches(filter, value) {
  return !filter?.size || filter.has(value);
}

function filteredRecord(record, filters) {
  const prepared = variants(record).filter(row => matches(filters.sprints, row.shownSprint));
  // With no sprint selected, default to the current snapshot; a historical
  // status must not silently match against today's status filter.
  const allowed = filters.sprints?.size ? prepared : prepared.slice(0, 1);
  const candidates = allowed.filter(row => matches(filters.statuses, row.shownStatus) && matches(filters.projects, row.project));
  // If more than one historical snapshot matches, prefer the most recent
  // named sprint. Always prefer a matching current row for the same item.
  return candidates.find(row => row.current) ?? candidates.sort((a, b) => sortLabels(b.shownSprint, a.shownSprint))[0];
}

export function filterPeople(people, filters = {}) {
  const workScoped = ['sprints', 'projects', 'statuses'].some(key => filters[key]?.size);
  return people.flatMap((person, index) => {
    if (!matches(filters.people, String(index))) return [];
    function records(rows) {
      return (rows ?? []).map(row => filteredRecord(row, filters)).filter(Boolean);
    }
    const tasks = records(person.tasks);
    const prs = records(person.prs);
    if (workScoped && !tasks.length && !prs.length) return [];
    return [{...person, tasks, prs}];
  });
}

export function safeGitHubUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && url.hostname === 'github.com' && !url.port && !url.username && !url.password) return url;
  } catch { /* Invalid links render as plain text. */ }
  return null;
}

function itemKey(record) {
  const url = safeGitHubUrl(record.url);
  if (url) return url.origin + url.pathname.replace(/\/+$/, '').toLowerCase();
  const id = text(record.id);
  if (id) return 'id:' + id;
  return Symbol(); // No stable reference: do not merge unrelated items by title.
}

function preferRecord(a, b) {
  if (a.current !== b.current) return a.current ? a : b;
  if (a.shownSprint !== b.shownSprint) return sortLabels(a.shownSprint, b.shownSprint) > 0 ? a : b;
  return {...a,
    shownState: a.shownState === 'unknown' ? b.shownState :
      b.shownState === 'unknown' || a.shownState === b.shownState ? a.shownState : 'unknown',
    shownEstimate: a.shownEstimate === null ? b.shownEstimate :
      b.shownEstimate === null || a.shownEstimate === b.shownEstimate ? a.shownEstimate : null};
}

function uniqueRecords(rows) {
  const deduped = new Map();
  for (const row of rows) {
    const key = itemKey(row);
    deduped.set(key, deduped.has(key) ? preferRecord(deduped.get(key), row) : row);
  }
  return [...deduped.values()];
}

export function isUnassigned(person) {
  return person.unassigned === true || person.name?.trim().toLowerCase() === 'без исполнителя';
}

export function summarize(people) {
  const tasks = uniqueRecords(people.flatMap(person => person.tasks));
  const prs = uniqueRecords(people.flatMap(person => person.prs));
  const closed = tasks.filter(task => task.shownState === 'closed' || task.shownState === 'merged');
  const assessed = rows => rows.reduce((acc, item) => item.shownEstimate === null ?
    {total: acc.total, missing: acc.missing + 1} : {total: acc.total + item.shownEstimate, missing: acc.missing}, {total: 0, missing: 0});
  return {people: people.filter(person => !isUnassigned(person)).length, tasks: tasks.length, prs: prs.length,
    closed: closed.length, stateUnknown: tasks.filter(task => task.shownState === 'unknown').length,
    assessed: assessed(tasks), closedAssessed: assessed(closed)};
}

export function selectAttendance(people, schedule, filters = {}) {
  const members = people.filter((person, i) => matches(filters.people, String(i)) && !isUnassigned(person));
  const result = members.map(person => {
    const attendance = person.attendance ?? {};
    const allSessions = Array.isArray(attendance.meetings) ? attendance.meetings : [];
    const sessions = allSessions.flatMap((status, i) => {
      const session = schedule?.[i];
      if (filters.sprints?.size && (!session?.sprint || !filters.sprints.has(session.sprint))) return [];
      return [{status, date: text(session?.date), number: i + 1}];
    });
    const counts = {present: 0, excused: 0, absent: 0};
    for (const {status} of sessions) if (Object.hasOwn(counts, status)) counts[status]++;
    if (!filters.sprints?.size && !allSessions.length && attendance.total > 0) {
      for (const key of Object.keys(counts)) counts[key] = Number.isInteger(attendance[key]) ? attendance[key] : 0;
      return {name: person.name, sessions, counts, total: attendance.total};
    }
    return {name: person.name, sessions, counts, total: sessions.length};
  });
  return result;
}
