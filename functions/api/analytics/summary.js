import {authenticateAdmin, sessionConfigured} from '../../_admin.js';
import {configError, dayKeys, json, rangeForDays} from '../../_analytics.js';

function rows(result) { return result?.results || []; }
function ranked(result, limit = 8) {
  return rows(result).slice(0, limit).map(row => ({label: row.label || '未填写', count: Number(row.count) || 0}));
}

const VIEW_NAMES = {time: '找空教室', room: '查教室'};
const LAYOUT_NAMES = {cards: '卡片', floors: '楼层剖面', matrix: '日程表'};
const UI_ACTION_NAMES = {
  period_toggle: '手动点选节次',
  period_preset: '整节快捷预设',
  period_clear: '清空已选节次',
  floor_tab: '楼层标签筛选',
  floor_slab: '剖面楼层高亮',
  back_to_buildings: '返回教学楼',
  date_step: '前后日 / 今天',
  date_pick: '选择日期',
  week_date_jump: '周表跳看当日',
  reset_filters: '重置全部筛选',
  clear_additional: '清除附加筛选',
  clear_search: '清空搜索词',
  load_more: '下滑加载更多',
  author_open: '查看作者信息',
  copy_qq: '复制 QQ 号',
  contact_click: '点击联系方式',
  data_note_jump: '跳转数据说明',
  back_to_top: '回到顶部',
  form_submit: '提交查询按钮'
};

function formatLayoutRank(result, limit = 8) {
  return rows(result).slice(0, limit).map(row => {
    const view = VIEW_NAMES[row.viewMode] || row.viewMode || '找空教室';
    const layout = LAYOUT_NAMES[row.layoutMode] || row.layoutMode || '卡片';
    return {label: `${view} · ${layout}`, count: Number(row.count) || 0};
  });
}

function formatActionRank(result, limit = 8) {
  const counts = new Map();
  for (const row of rows(result)) {
    const count = Number(row.count) || 0;
    if (!count) continue;
    let label = row.eventType;
    if (row.eventType === 'results_view') label = `切换${LAYOUT_NAMES[row.detail] || row.detail || '视图'}视图`;
    else if (row.eventType === 'view_mode') label = `切到${VIEW_NAMES[row.detail] || row.detail || ''}模式`;
    else if (row.eventType === 'now_period') label = '点看当前/下一节';
    else if (row.eventType === 'bell_dialog') label = '查看作息时间';
    else if (row.eventType === 'theme_change') label = `主题切为 ${row.detail || 'system'}`;
    else if (row.eventType === 'ui_action') label = UI_ACTION_NAMES[row.action] || row.action || '界面操作';
    else if (row.eventType === 'client_error') label = `加载异常/回退 (${row.detail || 'unknown'})`;
    counts.set(label, (counts.get(label) || 0) + count);
  }
  return [...counts.entries()]
    .map(([label, count]) => ({label, count}))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'zh-CN'))
    .slice(0, limit);
}

export async function onRequestGet({request, env}) {
  if (!env?.DB || !sessionConfigured(env)) return configError();
  if (!(await authenticateAdmin(request, env)).authenticated) return json({error: '需要有效的管理授权'}, 401);
  const days = Number(new URL(request.url).searchParams.get('days') || 7);
  const range = rangeForDays(days);
  const from = range.from.toISOString();
  const to = range.to.toISOString();
  try {
    const results = await env.DB.batch([
      env.DB.prepare(`SELECT
        SUM(CASE WHEN event_type = 'page_view' THEN 1 ELSE 0 END) AS visits,
        SUM(CASE WHEN event_type = 'query' THEN 1 ELSE 0 END) AS queries,
        SUM(CASE WHEN event_type = 'room_detail' THEN 1 ELSE 0 END) AS details,
        SUM(CASE WHEN event_type NOT IN ('page_view', 'query', 'room_detail') THEN 1 ELSE 0 END) AS interactions,
        COUNT(DISTINCT session_id) AS sessions
        FROM analytics_events WHERE created_at >= ? AND created_at <= ?`).bind(from, to),
      env.DB.prepare(`SELECT strftime('%Y-%m-%d', datetime(created_at, '+8 hours')) AS date,
        SUM(CASE WHEN event_type = 'page_view' THEN 1 ELSE 0 END) AS visits,
        SUM(CASE WHEN event_type = 'query' THEN 1 ELSE 0 END) AS queries,
        SUM(CASE WHEN event_type = 'room_detail' THEN 1 ELSE 0 END) AS details,
        SUM(CASE WHEN event_type NOT IN ('page_view', 'query', 'room_detail') THEN 1 ELSE 0 END) AS interactions,
        COUNT(DISTINCT session_id) AS sessions
        FROM analytics_events WHERE created_at >= ? AND created_at <= ? GROUP BY date ORDER BY date`).bind(from, to),
      env.DB.prepare(`SELECT json_extract(data_json, '$.campus') AS label, COUNT(*) AS count
        FROM analytics_events WHERE event_type = 'query' AND created_at >= ? AND created_at <= ? GROUP BY label ORDER BY count DESC, label LIMIT 8`).bind(from, to),
      env.DB.prepare(`SELECT json_extract(data_json, '$.building') AS label, COUNT(*) AS count
        FROM analytics_events WHERE event_type = 'query' AND created_at >= ? AND created_at <= ? GROUP BY label ORDER BY count DESC, label LIMIT 8`).bind(from, to),
      env.DB.prepare(`SELECT '第 ' || period || ' 节' AS label, COUNT(*) AS count
        FROM analytics_query_periods p JOIN analytics_events e ON e.id = p.event_id
        WHERE e.created_at >= ? AND e.created_at <= ? GROUP BY period ORDER BY count DESC, period LIMIT 13`).bind(from, to),
      env.DB.prepare(`SELECT json_extract(data_json, '$.room') AS label, COUNT(*) AS count
        FROM analytics_events WHERE event_type = 'room_detail' AND created_at >= ? AND created_at <= ? GROUP BY label ORDER BY count DESC, label LIMIT 8`).bind(from, to),
      env.DB.prepare(`SELECT id, created_at AS timestamp, event_type AS type, session_id AS sessionId, path, data_json
        FROM analytics_events WHERE created_at >= ? AND created_at <= ? ORDER BY created_at DESC LIMIT 60`).bind(from, to),
      env.DB.prepare(`SELECT
        COALESCE(json_extract(data_json, '$.view'), 'time') AS viewMode,
        COALESCE(json_extract(data_json, '$.layout'), 'cards') AS layoutMode,
        COUNT(*) AS count
        FROM analytics_events WHERE event_type = 'query' AND created_at >= ? AND created_at <= ?
        GROUP BY viewMode, layoutMode ORDER BY count DESC LIMIT 8`).bind(from, to),
      env.DB.prepare(`SELECT
        event_type AS eventType,
        COALESCE(json_extract(data_json, '$.action'), '') AS action,
        COALESCE(json_extract(data_json, '$.layout'), json_extract(data_json, '$.view'), json_extract(data_json, '$.theme'), json_extract(data_json, '$.stage'), '') AS detail,
        COUNT(*) AS count
        FROM analytics_events WHERE event_type NOT IN ('page_view', 'query', 'room_detail')
        AND created_at >= ? AND created_at <= ?
        GROUP BY eventType, action, detail ORDER BY count DESC LIMIT 32`).bind(from, to),
      env.DB.prepare(`SELECT label, COUNT(*) AS count FROM (
        SELECT '搜索：' || json_extract(data_json, '$.search') AS label FROM analytics_events
        WHERE event_type = 'query' AND COALESCE(json_extract(data_json, '$.search'), '') != '' AND created_at >= ? AND created_at <= ?
        UNION ALL
        SELECT '楼层：' || json_extract(data_json, '$.floor') AS label FROM analytics_events
        WHERE event_type = 'query' AND COALESCE(json_extract(data_json, '$.floor'), '') NOT IN ('', '全部楼层') AND created_at >= ? AND created_at <= ?
        UNION ALL
        SELECT '容量：≥ ' || json_extract(data_json, '$.minCapacity') || ' 人' AS label FROM analytics_events
        WHERE event_type = 'query' AND COALESCE(CAST(json_extract(data_json, '$.minCapacity') AS INTEGER), 0) > 0 AND created_at >= ? AND created_at <= ?
        UNION ALL
        SELECT '类型：' || json_extract(data_json, '$.type') AS label FROM analytics_events
        WHERE event_type = 'query' AND COALESCE(json_extract(data_json, '$.type'), '') != '' AND created_at >= ? AND created_at <= ?
      ) GROUP BY label ORDER BY count DESC, label LIMIT 8`).bind(from, to, from, to, from, to, from, to)
    ]);
    const [
      metricResult, dailyResult, campusResult, buildingResult, periodResult, roomResult, recentResult,
      layoutResult, actionResult, filterResult
    ] = results;
    const metric = rows(metricResult)[0] || {};
    const dailyByDate = new Map(rows(dailyResult).map(row => [row.date, {
      date: row.date, visits: Number(row.visits) || 0, queries: Number(row.queries) || 0,
      details: Number(row.details) || 0, interactions: Number(row.interactions) || 0, sessions: Number(row.sessions) || 0
    }]));
    const daily = dayKeys(range).map(date => dailyByDate.get(date) || {date, visits: 0, queries: 0, details: 0, interactions: 0, sessions: 0});
    const recent = rows(recentResult).map(event => {
      let data = {};
      try { data = JSON.parse(event.data_json || '{}'); } catch {}
      return {id: event.id, timestamp: event.timestamp, type: event.type, sessionId: event.sessionId, path: event.path, data};
    });
    return json({
      generatedAt: new Date().toISOString(),
      range: {days: range.days, from, to},
      metrics: {
        visits: Number(metric.visits) || 0,
        sessions: Number(metric.sessions) || 0,
        queries: Number(metric.queries) || 0,
        details: Number(metric.details) || 0,
        interactions: Number(metric.interactions) || 0
      },
      daily,
      popular: {
        campuses: ranked(campusResult),
        buildings: ranked(buildingResult),
        periods: ranked(periodResult, 13),
        rooms: ranked(roomResult),
        layouts: formatLayoutRank(layoutResult),
        actions: formatActionRank(actionResult),
        filters: ranked(filterResult)
      },
      recent
    });
  } catch (error) {
    console.error('analytics summary query failed', error);
    return json({error: '观测数据读取失败'}, 500);
  }
}
