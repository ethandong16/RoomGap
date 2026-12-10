const allowedTypes = new Set([
  'page_view',
  'query',
  'room_detail',
  'theme_change',
  'view_mode',
  'results_view',
  'now_period',
  'bell_dialog',
  'ui_action',
  'client_error',
]);
const validViews = new Set(['time', 'room']);
const validLayouts = new Set(['cards', 'floors', 'matrix']);
const validResultKinds = new Set(['rooms', 'buildings']);
const validDetailSources = new Set(['card', 'matrix', 'floor_stack', 'url']);
const validThemes = new Set(['system', 'light', 'dark']);
const validViewports = new Set(['mobile', 'desktop']);
const maxStringLength = 120;
const maxBodyBytes = 32 * 1024;

function stringValue(value, fallback = '') {
  if (typeof value !== 'string') return fallback;
  return value.trim().slice(0, maxStringLength);
}

function optionalEnum(value, allowed) {
  return typeof value === 'string' && allowed.has(value) ? value : null;
}

function dateValue(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : '';
}

function periodsValue(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map(Number).filter(period => Number.isInteger(period) && period >= 1 && period <= 13))]
    .sort((a, b) => a - b).slice(0, 13);
}

function numericValue(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(99999, Math.round(number))) : fallback;
}

function eventData(type, input) {
  const source = input && typeof input === 'object' ? input : {};
  if (type === 'page_view') {
    const out = {};
    const view = optionalEnum(source.view, validViews);
    const layout = optionalEnum(source.layout, validLayouts);
    const theme = optionalEnum(source.theme, validThemes);
    const viewport = optionalEnum(source.viewport, validViewports);
    if (view) out.view = view;
    if (layout) out.layout = layout;
    if (typeof source.hasUrlQuery === 'boolean') out.hasUrlQuery = source.hasUrlQuery;
    if (theme) out.theme = theme;
    if (viewport) out.viewport = viewport;
    return out;
  }
  if (type === 'query') {
    const out = {
      date: dateValue(source.date),
      campus: stringValue(source.campus, '全部校区'),
      building: stringValue(source.building, '全部教学楼'),
      periods: periodsValue(source.periods),
      resultCount: numericValue(source.resultCount)
    };
    const view = optionalEnum(source.view, validViews);
    const layout = optionalEnum(source.layout, validLayouts);
    const resultKind = optionalEnum(source.resultKind, validResultKinds);
    const floor = stringValue(source.floor);
    const roomType = stringValue(source.type);
    const search = stringValue(source.search);
    const trigger = stringValue(source.trigger);
    if (view) out.view = view;
    if (layout) out.layout = layout;
    if (floor) out.floor = floor;
    if (source.minCapacity !== undefined && Number(source.minCapacity) > 0) out.minCapacity = numericValue(source.minCapacity);
    if (roomType) out.type = roomType;
    if (search) out.search = search;
    if (resultKind) out.resultKind = resultKind;
    if (trigger) out.trigger = trigger.slice(0, 48);
    return out;
  }
  if (type === 'room_detail') {
    const out = {
      room: stringValue(source.room, '未知教室'),
      campus: stringValue(source.campus, '未知校区'),
      building: stringValue(source.building, '未知教学楼')
    };
    const floor = stringValue(source.floor);
    const view = optionalEnum(source.view, validViews);
    const layout = optionalEnum(source.layout, validLayouts);
    const detailSource = optionalEnum(source.source, validDetailSources);
    const date = dateValue(source.date);
    if (floor) out.floor = floor;
    if (view) out.view = view;
    if (layout) out.layout = layout;
    if (detailSource) out.source = detailSource;
    if (date) out.date = date;
    return out;
  }
  if (type === 'theme_change') {
    const out = {theme: optionalEnum(source.theme, validThemes) || 'system'};
    const resolved = optionalEnum(source.resolved, new Set(['light', 'dark']));
    const src = stringValue(source.source);
    if (resolved) out.resolved = resolved;
    if (src) out.source = src.slice(0, 24);
    return out;
  }
  if (type === 'view_mode') {
    const out = {view: optionalEnum(source.view, validViews) || 'time'};
    const from = optionalEnum(source.from, validViews);
    const layout = optionalEnum(source.layout, validLayouts);
    const src = stringValue(source.source);
    if (from) out.from = from;
    if (layout) out.layout = layout;
    if (src) out.source = src.slice(0, 24);
    return out;
  }
  if (type === 'results_view') {
    const out = {layout: optionalEnum(source.layout, validLayouts) || 'cards'};
    const from = optionalEnum(source.from, validLayouts);
    const view = optionalEnum(source.view, validViews);
    const building = stringValue(source.building);
    if (from) out.from = from;
    if (view) out.view = view;
    if (building) out.building = building;
    if (source.resultCount !== undefined) out.resultCount = numericValue(source.resultCount);
    return out;
  }
  if (type === 'now_period') {
    const out = {
      periods: periodsValue(source.periods),
      block: stringValue(source.block, ''),
      verified: Boolean(source.verified)
    };
    const date = dateValue(source.date);
    if (date) out.date = date;
    return out;
  }
  if (type === 'bell_dialog') {
    const out = {action: source.action === 'close' ? 'close' : 'open'};
    const view = optionalEnum(source.view, validViews);
    const closeMethod = stringValue(source.closeMethod);
    if (view) out.view = view;
    if (closeMethod) out.closeMethod = closeMethod.slice(0, 24);
    return out;
  }
  if (type === 'ui_action') {
    const out = {action: stringValue(source.action, 'unknown').slice(0, 48) || 'unknown'};
    const target = stringValue(source.target);
    const detail = stringValue(source.detail);
    const value = stringValue(source.value);
    const view = optionalEnum(source.view, validViews);
    const layout = optionalEnum(source.layout, validLayouts);
    if (target) out.target = target;
    if (detail) out.detail = detail;
    if (value) out.value = value;
    if (view) out.view = view;
    if (layout) out.layout = layout;
    if (source.count !== undefined) out.count = numericValue(source.count);
    return out;
  }
  if (type === 'client_error') {
    const out = {
      stage: stringValue(source.stage, 'unknown').slice(0, 48) || 'unknown',
      message: stringValue(source.message, '')
    };
    const date = dateValue(source.date);
    if (date) out.date = date;
    if (typeof source.fallbackOk === 'boolean') out.fallbackOk = source.fallbackOk;
    return out;
  }
  return {};
}

export function normalizeEvent(input, now = Date.now()) {
  if (!input || typeof input !== 'object' || !allowedTypes.has(input.type)) return null;
  const sessionId = stringValue(input.sessionId);
  if (!/^[A-Za-z0-9_-]{8,100}$/.test(sessionId)) return null;
  const route = stringValue(input.path || '/', '/');
  return {
    id: globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`,
    timestamp: new Date(now).toISOString(),
    type: input.type,
    sessionId,
    path: route.startsWith('/') ? route.split(/[?#]/, 1)[0] : '/',
    data: eventData(input.type, input.data)
  };
}

export function json(data, status = 200) {
  return new Response(JSON.stringify(data), {status, headers: {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  }});
}

export function empty(status = 204) {
  return new Response(null, {status, headers: {'Cache-Control': 'no-store'}});
}

export function configError() {
  return json({error: '观测数据库尚未配置'}, 503);
}

export async function readEventRequest(request) {
  const contentLength = Number(request.headers.get('content-length') || 0);
  if (contentLength > maxBodyBytes) return {error: json({error: '请求体过大'}, 413)};
  let payload;
  try { payload = await request.json(); } catch { return {error: json({error: '请求体不是有效 JSON'}, 400)}; }
  const event = normalizeEvent(payload);
  return event ? {event} : {error: json({error: '无效的观测事件'}, 400)};
}

export function rangeForDays(days = 7, now = Date.now()) {
  const safeDays = Math.max(1, Math.min(90, Number.isInteger(Number(days)) ? Number(days) : 7));
  const to = new Date(now);
  const beijingOffset = 8 * 60 * 60 * 1000;
  const localMidnight = new Date(to.getTime() + beijingOffset);
  localMidnight.setUTCDate(localMidnight.getUTCDate() - safeDays + 1);
  localMidnight.setUTCHours(0, 0, 0, 0);
  const from = new Date(localMidnight.getTime() - beijingOffset);
  return {days: safeDays, from, to};
}

export function beijingDate(timestamp) {
  return new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit'}).format(new Date(timestamp));
}

export function dayKeys(range) {
  const keys = [];
  const cursor = new Date(range.from);
  for (let index = 0; index < range.days; index += 1) {
    keys.push(beijingDate(cursor));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return keys;
}
