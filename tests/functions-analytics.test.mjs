import test from 'node:test';
import assert from 'node:assert/strict';
import {beijingDate, normalizeEvent, rangeForDays} from '../functions/_analytics.js';
import {createAdminSession} from '../functions/_admin.js';
import {onRequestPost} from '../functions/api/analytics/events.js';
import {onRequestGet} from '../functions/api/analytics/summary.js';

class FakeStatement {
  constructor(sql) { this.sql = sql; this.values = []; }
  bind(...values) { this.values = values; return this; }
}

class FakeDB {
  constructor(results = []) { this.results = results; this.prepared = []; this.batches = []; }
  prepare(sql) { const statement = new FakeStatement(sql); this.prepared.push(statement); return statement; }
  async batch(statements) { this.batches.push(statements); return this.results; }
}

function request(body, options = {}) {
  return new Request('https://roomgap.example/api/analytics/events', {
    method: 'POST',
    headers: {'content-type': 'application/json', ...(options.headers || {})},
    body: JSON.stringify(body)
  });
}

test('normalizes anonymous events and discards identifying or unsupported fields', () => {
  const event = normalizeEvent({
    type: 'query',
    sessionId: 'session-valid',
    path: '/?secret=1',
    ip: '127.0.0.1',
    userAgent: 'test',
    data: {date: '2026-09-10', campus: ' 东丽校区 ', periods: [3, 1, 2, 2, 99], resultCount: '12', email: 'private@example.com'}
  }, Date.parse('2026-09-10T03:00:00.000Z'));
  assert.equal(event.timestamp, '2026-09-10T03:00:00.000Z');
  assert.equal(event.path, '/');
  assert.deepEqual(event.data, {date: '2026-09-10', campus: '东丽校区', building: '全部教学楼', periods: [1, 2, 3], resultCount: 12});
  assert.equal(event.ip, undefined);
  assert.equal(event.userAgent, undefined);
  assert.equal(normalizeEvent({type: 'unsupported', sessionId: 'session-valid'}), null);
  assert.equal(normalizeEvent({type: 'page_view', sessionId: 'bad id'}), null);
});

test('uses Beijing midnight for analytics day ranges', () => {
  const range = rangeForDays(2, Date.parse('2026-09-10T12:00:00.000Z'));
  assert.equal(range.days, 2);
  assert.equal(range.from.toISOString(), '2026-09-08T16:00:00.000Z');
  assert.equal(range.to.toISOString(), '2026-09-10T12:00:00.000Z');
});

const sessionSecret = 'session-secret-for-analytics-tests';

async function adminRequest(path) {
  const headers = {'user-agent': 'analytics test browser'};
  const cookie = (await createAdminSession('user-1', new Request(`https://roomgap.example${path}`, {headers}), {ADMIN_SESSION_SECRET: sessionSecret})).split(';', 1)[0];
  return new Request(`https://roomgap.example${path}`, {headers: {...headers, cookie}});
}

test('rejects invalid event requests before touching D1', async () => {
  const db = new FakeDB();
  const response = await onRequestPost({request: request({type: 'query', sessionId: 'bad id'}), env: {DB: db}});
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), {error: '无效的观测事件'});
  assert.equal(db.batches.length, 0);
});

test('writes a query event and its selected periods in one D1 batch', async () => {
  const db = new FakeDB();
  const response = await onRequestPost({request: request({
    type: 'query', sessionId: 'session-api', path: '/',
    data: {campus: '东丽校区', building: '基础实验楼', periods: [1, 2], resultCount: 12}
  }), env: {DB: db}});
  assert.equal(response.status, 204);
  assert.equal(db.batches.length, 1);
  assert.equal(db.batches[0].length, 3);
  assert.match(db.batches[0][0].sql, /INSERT INTO analytics_events/);
  assert.deepEqual(db.batches[0][1].values.slice(1), [1]);
  assert.deepEqual(db.batches[0][2].values.slice(1), [2]);
});

test('protects the summary with a passkey session', async () => {
  const db = new FakeDB();
  const response = await onRequestGet({
    request: new Request('https://roomgap.example/api/analytics/summary'),
    env: {DB: db, ADMIN_SESSION_SECRET: sessionSecret}
  });
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), {error: '需要有效的管理授权'});
  assert.equal(db.batches.length, 0);
});

test('returns the expected D1-backed summary shape for an authorized request', async () => {
  const today = beijingDate(Date.now());
  const db = new FakeDB([
    {results: [{visits: 3, sessions: 2, queries: 4, details: 1, interactions: 5}]},
    {results: [{date: today, visits: 3, queries: 4, details: 1, interactions: 5, sessions: 2}]},
    {results: [{label: '东丽校区', count: 4}]},
    {results: [{label: '基础实验楼', count: 3}]},
    {results: [{label: '第 1 节', count: 4}]},
    {results: [{label: 'A101', count: 2}]},
    {results: [{id: 'event-1', timestamp: '2026-09-10T03:00:00.000Z', type: 'room_detail', sessionId: 'session-api', path: '/', data_json: '{"room":"A101"}'}]},
    {results: [{viewMode: 'time', layoutMode: 'matrix', count: 2}]},
    {results: [{eventType: 'results_view', action: '', detail: 'matrix', count: 3}, {eventType: 'ui_action', action: 'period_toggle', detail: '', count: 2}]},
    {results: [{label: '搜索：101', count: 2}, {label: '容量：≥ 60 人', count: 1}]}
  ]);
  const response = await onRequestGet({
    request: await adminRequest('/api/analytics/summary?days=2'),
    env: {DB: db, ADMIN_SESSION_SECRET: sessionSecret}
  });
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.deepEqual(payload.metrics, {visits: 3, sessions: 2, queries: 4, details: 1, interactions: 5});
  assert.equal(payload.range.days, 2);
  assert.equal(payload.daily.length, 2);
  assert.equal(payload.daily[1].interactions, 5);
  assert.deepEqual(payload.popular.campuses, [{label: '东丽校区', count: 4}]);
  assert.deepEqual(payload.popular.periods, [{label: '第 1 节', count: 4}]);
  assert.deepEqual(payload.popular.layouts, [{label: '找空教室 · 日程表', count: 2}]);
  assert.deepEqual(payload.popular.actions, [{label: '切换日程表视图', count: 3}, {label: '手动点选节次', count: 2}]);
  assert.deepEqual(payload.popular.filters, [{label: '搜索：101', count: 2}, {label: '容量：≥ 60 人', count: 1}]);
  assert.deepEqual(payload.recent[0].data, {room: 'A101'});
  assert.equal(db.batches.length, 1);
  assert.equal(db.batches[0].length, 10);
});

test('normalizes verbose interaction events and preserves raw query metadata', () => {
  const pageView = normalizeEvent({
    type: 'page_view',
    sessionId: 'session-verbose',
    path: '/',
    data: {view: 'room', layout: 'floors', hasUrlQuery: true, theme: 'dark', viewport: 'mobile'}
  });
  assert.deepEqual(pageView.data, {view: 'room', layout: 'floors', hasUrlQuery: true, theme: 'dark', viewport: 'mobile'});

  const verboseQuery = normalizeEvent({
    type: 'query',
    sessionId: 'session-verbose',
    data: {
      date: '2026-09-18',
      campus: '北校区',
      building: '21教学楼',
      floor: '2F',
      minCapacity: 60,
      type: '阶梯教室',
      periods: [3, 4],
      search: ' 21-201 ',
      resultCount: 12,
      resultKind: 'rooms',
      view: 'time',
      layout: 'matrix',
      trigger: 'search'
    }
  });
  assert.deepEqual(verboseQuery.data, {
    date: '2026-09-18',
    campus: '北校区',
    building: '21教学楼',
    periods: [3, 4],
    resultCount: 12,
    view: 'time',
    layout: 'matrix',
    floor: '2F',
    minCapacity: 60,
    type: '阶梯教室',
    search: '21-201',
    resultKind: 'rooms',
    trigger: 'search'
  });

  const viewMode = normalizeEvent({
    type: 'view_mode',
    sessionId: 'session-verbose',
    data: {view: 'room', from: 'time', layout: 'cards', source: 'keyboard'}
  });
  assert.deepEqual(viewMode.data, {view: 'room', from: 'time', layout: 'cards', source: 'keyboard'});

  const resultsView = normalizeEvent({
    type: 'results_view',
    sessionId: 'session-verbose',
    data: {layout: 'matrix', from: 'cards', view: 'time', building: '10教学楼', resultCount: 42}
  });
  assert.deepEqual(resultsView.data, {layout: 'matrix', from: 'cards', view: 'time', building: '10教学楼', resultCount: 42});

  const nowPeriod = normalizeEvent({
    type: 'now_period',
    sessionId: 'session-verbose',
    data: {periods: [5, 6], block: '第 5-6 节', verified: false, date: '2026-09-18'}
  });
  assert.deepEqual(nowPeriod.data, {periods: [5, 6], block: '第 5-6 节', verified: false, date: '2026-09-18'});

  const bellDialog = normalizeEvent({
    type: 'bell_dialog',
    sessionId: 'session-verbose',
    data: {action: 'close', view: 'time', closeMethod: 'escape'}
  });
  assert.deepEqual(bellDialog.data, {action: 'close', view: 'time', closeMethod: 'escape'});

  const uiAction = normalizeEvent({
    type: 'ui_action',
    sessionId: 'session-verbose',
    data: {action: 'week_date_jump', detail: '2026-09-19', target: 'A101', view: 'time', layout: 'matrix', count: 3}
  });
  assert.deepEqual(uiAction.data, {action: 'week_date_jump', detail: '2026-09-19', target: 'A101', view: 'time', layout: 'matrix', count: 3});

  const clientError = normalizeEvent({
    type: 'client_error',
    sessionId: 'session-verbose',
    data: {stage: 'week_fallback', message: 'timeout', date: '2026-09-18', fallbackOk: true}
  });
  assert.deepEqual(clientError.data, {stage: 'week_fallback', message: 'timeout', date: '2026-09-18', fallbackOk: true});
});
