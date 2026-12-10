const $ = id => document.getElementById(id);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const number = value => new Intl.NumberFormat('zh-CN').format(Number(value) || 0);
const timeFormat = new Intl.DateTimeFormat('zh-CN', {timeZone:'Asia/Shanghai', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23'});
const dateFormat = new Intl.DateTimeFormat('zh-CN', {timeZone:'Asia/Shanghai', month:'2-digit', day:'2-digit'});
const state = {days:7, authenticated:false};
const authMessages = {
  state:'登录状态已失效，请重新使用 Passkey 登录',
  denied:'Pocket ID 登录已取消',
  forbidden:'当前账号没有管理权限',
  verify:'管理认证失败，请重试',
  unavailable:'暂时无法连接管理认证服务'
};

function formatTime(value) { try { return timeFormat.format(new Date(value)); } catch { return '—'; } }
function formatDay(value) { try { return dateFormat.format(new Date(`${value}T00:00:00+08:00`)); } catch { return value; } }
function setError(message = '') { $('dashboard-error').textContent = message; $('dashboard-error').hidden = !message; }
function showLogin(message = '') {
  state.authenticated = false;
  $('dashboard').hidden = true;
  $('auth-panel').hidden = false;
  $('auth-error').textContent = message;
}
function showDashboard() {
  state.authenticated = true;
  $('auth-panel').hidden = true;
  $('dashboard').hidden = false;
}

const VIEW_LABELS = {time: '找空教室', room: '查教室'};
const LAYOUT_LABELS = {cards: '卡片', floors: '楼层剖面', matrix: '日程表'};
const SOURCE_LABELS = {card: '卡片', matrix: '日程表', floor_stack: '楼层剖面', url: '分享链接'};
const TRIGGER_LABELS = {
  init: '首屏加载',
  url_restore: '链接恢复',
  form_submit: '点击查询',
  view_mode: '切换模式',
  now_period: '现在哪有空',
  campus: '切换校区',
  building: '选择楼栋',
  building_card: '点选楼栋卡',
  floor_tab: '楼层标签',
  floor_slab: '楼层剖面',
  back_to_buildings: '返回楼栋',
  period_toggle: '点选节次',
  period_preset: '整节预设',
  period_clear: '清空节次',
  capacity: '筛选容量',
  type: '筛选类型',
  search: '搜索输入',
  clear_search: '清空搜索',
  date_step: '切前/后日',
  date_pick: '挑选日期',
  week_date_jump: '周表跳转',
  reset_filters: '重置筛选',
  clear_additional: '清除附加筛选',
  auto: '自动更新'
};
const UI_ACTION_LABELS = {
  period_toggle: '点选节次',
  period_preset: '整节预设',
  period_clear: '清空节次',
  floor_tab: '楼层标签',
  floor_slab: '楼层剖面',
  back_to_buildings: '返回楼栋',
  date_step: '日期切换',
  date_pick: '挑选日期',
  week_date_jump: '周表跳转',
  reset_filters: '重置筛选',
  clear_additional: '清除筛选',
  clear_search: '清空搜索',
  load_more: '加载更多',
  author_open: '查看作者',
  copy_qq: '复制 QQ',
  contact_click: '联系方式',
  data_note_jump: '跳转说明',
  back_to_top: '回到顶部',
  form_submit: '提交查询'
};

function renderMetrics(metrics) {
  $('metric-visits').textContent = number(metrics.visits);
  $('metric-sessions').textContent = number(metrics.sessions);
  $('metric-queries').textContent = number(metrics.queries);
  $('metric-details').textContent = number(metrics.details);
  const interactions = $('interaction-total');
  if (interactions) interactions.textContent = `${number(metrics.interactions)} 次交互`;
}

function renderTrend(daily) {
  const max = Math.max(1, ...daily.flatMap(day => [day.visits, day.queries]));
  $('trend-bars').innerHTML = daily.map(day => {
    const visitHeight = Math.max(2, Math.round(day.visits / max * 143));
    const queryHeight = Math.max(2, Math.round(day.queries / max * 143));
    return `<div class="trend-day" title="${esc(day.date)}：访问 ${number(day.visits)}，查询 ${number(day.queries)}"><div class="bar-stack"><i class="bar" style="height:${visitHeight}px"></i><i class="bar query" style="height:${queryHeight}px"></i></div><output>${number(day.visits + day.queries)}</output><label>${esc(formatDay(day.date))}</label></div>`;
  }).join('');
}

function renderRankList(id, rows) {
  const target = $(id);
  if (!rows?.length) { target.innerHTML = '<p class="empty-list">暂无数据</p>'; return; }
  const max = Math.max(1, ...rows.map(row => row.count));
  target.innerHTML = rows.map((row, index) => `<div class="rank-row"><span>${String(index + 1).padStart(2, '0')}</span><span class="rank-label" title="${esc(row.label)}">${esc(row.label)}</span><strong class="rank-count">${number(row.count)}</strong><span class="rank-track"><i style="width:${Math.max(5, Math.round(row.count / max * 100))}%"></i></span></div>`).join('');
}

function eventDescription(event) {
  const data = event.data || {};
  if (event.type === 'page_view') {
    const parts = [
      data.view ? VIEW_LABELS[data.view] || data.view : '',
      data.layout ? LAYOUT_LABELS[data.layout] || data.layout : '',
      data.viewport ? (data.viewport === 'mobile' ? '窄屏' : '宽屏') : '',
      data.hasUrlQuery ? '带分享参数' : '',
      data.theme ? `主题 ${data.theme}` : ''
    ].filter(Boolean);
    return ['访问首页', parts.length ? parts.join(' · ') : '打开查询页面'];
  }
  if (event.type === 'query') {
    const periods = (data.periods || []).map(period => `第 ${period} 节`).join('、') || '未选节次';
    const countUnit = data.resultKind === 'buildings' ? '栋结果' : '间结果';
    const extras = [
      data.view ? `${VIEW_LABELS[data.view] || data.view}${data.layout ? `/${LAYOUT_LABELS[data.layout] || data.layout}` : ''}` : '',
      data.floor && data.floor !== '全部楼层' ? data.floor : '',
      Number(data.minCapacity) > 0 ? `≥ ${number(data.minCapacity)} 人` : '',
      data.type ? `类型 ${data.type}` : '',
      data.search ? `搜索 “${data.search}”` : '',
      data.trigger ? `来自 ${TRIGGER_LABELS[data.trigger] || data.trigger}` : ''
    ].filter(Boolean);
    const base = `${data.date ? `查询日期 ${data.date}` : '查询日期未知'} · ${data.campus || '全部校区'} · ${data.building || '全部教学楼'} · ${periods} · ${number(data.resultCount)} ${countUnit}`;
    return ['提交查询', extras.length ? `${base} · ${extras.join(' · ')}` : base];
  }
  if (event.type === 'room_detail') {
    const extras = [
      data.floor && data.floor !== '全部楼层' ? data.floor : '',
      data.source ? `经 ${SOURCE_LABELS[data.source] || data.source}` : '',
      data.date || ''
    ].filter(Boolean);
    const base = `${data.campus || '未知校区'} · ${data.building || '未知教学楼'} · ${data.room || '未知教室'}`;
    return ['查看详情', extras.length ? `${base} · ${extras.join(' · ')}` : base];
  }
  if (event.type === 'theme_change') {
    const detail = [data.theme || 'system', data.resolved ? `显示 ${data.resolved}` : '', data.source || ''].filter(Boolean).join(' · ');
    return ['切换主题', detail];
  }
  if (event.type === 'view_mode') {
    const target = VIEW_LABELS[data.view] || data.view || '找空教室';
    const route = data.from ? `${VIEW_LABELS[data.from] || data.from} → ${target}` : target;
    return ['切换模式', [route, data.source === 'keyboard' ? '键盘' : ''].filter(Boolean).join(' · ')];
  }
  if (event.type === 'results_view') {
    const target = LAYOUT_LABELS[data.layout] || data.layout || '卡片';
    const route = data.from ? `${LAYOUT_LABELS[data.from] || data.from} → ${target}` : target;
    const parts = [route, data.building || '', data.resultCount !== undefined ? `${number(data.resultCount)} 间` : ''].filter(Boolean);
    return ['切换视图', parts.join(' · ')];
  }
  if (event.type === 'now_period') {
    const periods = (data.periods || []).map(period => `第 ${period} 节`).join('、') || '当前节次';
    return ['现在哪有空', [data.block || '', periods, data.date || ''].filter(Boolean).join(' · ')];
  }
  if (event.type === 'bell_dialog') {
    const title = data.action === 'close' ? '关闭作息表' : '查看作息表';
    const parts = [data.view ? VIEW_LABELS[data.view] || data.view : '', data.closeMethod ? `方式 ${data.closeMethod}` : ''].filter(Boolean);
    return [title, parts.join(' · ') || '作息时间弹窗'];
  }
  if (event.type === 'ui_action') {
    const title = UI_ACTION_LABELS[data.action] || '界面操作';
    const parts = [data.detail || '', data.target || '', data.value || '', data.count !== undefined ? `计数 ${number(data.count)}` : ''].filter(Boolean);
    return [title, parts.join(' · ') || data.action || ''];
  }
  if (event.type === 'client_error') {
    const parts = [
      data.stage || '',
      data.date || '',
      typeof data.fallbackOk === 'boolean' ? (data.fallbackOk ? '回退成功' : '回退失败') : '',
      data.message || ''
    ].filter(Boolean);
    return ['异常 / 回退', parts.join(' · ') || '客户端异常'];
  }
  return [event.type, ''];
}

function renderRecent(events) {
  $('recent-count').textContent = `最近 ${events.length} 条`;
  $('recent-events').innerHTML = events.length ? events.map(event => {
    const [label, detail] = eventDescription(event);
    return `<tr><td>${esc(formatTime(event.timestamp))}</td><td>${esc(label)}</td><td>${esc(String(event.sessionId || '').slice(0, 10) || '—')}</td><td class="event-detail">${esc(detail)}<small>${esc(event.path || '/')}</small></td></tr>`;
  }).join('') : '<tr><td colspan="4" class="empty-list">这个时间范围还没有访问记录</td></tr>';
}

function renderDashboard(payload) {
  renderMetrics(payload.metrics || {});
  renderTrend(payload.daily || []);
  renderRankList('popular-campuses', payload.popular?.campuses);
  renderRankList('popular-buildings', payload.popular?.buildings);
  renderRankList('popular-periods', payload.popular?.periods);
  renderRankList('popular-rooms', payload.popular?.rooms);
  renderRankList('popular-layouts', payload.popular?.layouts);
  renderRankList('popular-actions', payload.popular?.actions);
  renderRankList('popular-filters', payload.popular?.filters);
  renderRecent(payload.recent || []);
  $('last-updated').textContent = `更新于 ${formatTime(payload.generatedAt)}`;
}

async function loadDashboard() {
  if (!state.authenticated) return;
  setError('');
  $('refresh-button').disabled = true;
  try {
    const response = await fetch(`/api/analytics/summary?days=${state.days}`, {cache:'no-store'});
    if (response.status === 401) return showLogin('登录已过期，请重新使用 Passkey 登录');
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw Error(payload.error || '观测数据加载失败');
    renderDashboard(payload);
  } catch (error) {
    setError(`${error.message}。请确认 Cloudflare Pages 已绑定 D1，并完成管理环境配置。`);
  } finally { $('refresh-button').disabled = false; }
}

function collectionLabel(status) {
  return ({idle:'空闲', checking:'检查会话', waiting_for_scan:'等待扫码', establishing_session:'建立会话', collecting:'正在采集', complete:'已完成', expired:'二维码已过期', error:'任务失败'})[status] || '未知';
}

function renderCollectionStatus(payload) {
  const status = payload.active ? payload.status : (payload.persisted?.lastResult || payload.status || 'idle');
  $('collection-status').dataset.status = status;
  $('collection-status').textContent = collectionLabel(status);
  $('collection-description').textContent = payload.lastError || payload.persisted?.lastError || (status === 'waiting_for_scan' ? '二维码已通过 Bark 发送，等待扫码' : status === 'collecting' ? '正在刷新全部教室数据' : '可手动生成新的登录二维码');
  const lastSuccess = payload.persisted?.lastSuccessAt;
  $('collection-last-success').textContent = lastSuccess ? `上次成功 ${formatTime(lastSuccess)}` : '暂无成功记录';
  $('collection-trigger').disabled = Boolean(payload.active);
}

async function loadCollectionStatus() {
  if (!state.authenticated) return;
  $('collection-refresh').disabled = true;
  try {
    const response = await fetch('/api/admin/collection/status', {cache:'no-store'});
    const payload = await response.json().catch(() => ({}));
    if (response.status === 401) return showLogin('登录已过期，请重新使用 Passkey 登录');
    if (!response.ok) throw Error(payload.error || '采集状态读取失败');
    renderCollectionStatus(payload);
  } catch (error) {
    $('collection-status').dataset.status = 'error';
    $('collection-status').textContent = '连接失败';
    $('collection-description').textContent = error.message;
  } finally { $('collection-refresh').disabled = false; }
}

function readAuthMessage() {
  const url = new URL(location.href);
  const code = url.searchParams.get('auth');
  if (!code) return '';
  url.searchParams.delete('auth');
  history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  return authMessages[code] || '';
}

async function checkSession(authMessage = '') {
  try {
    const response = await fetch('/api/admin/session', {cache:'no-store'});
    if (response.status === 503) return showLogin('管理认证尚未配置');
    if (response.status !== 200) return showLogin(authMessage);
    showDashboard();
    await Promise.all([loadDashboard(), loadCollectionStatus()]);
  } catch { showLogin(authMessage || '无法连接管理认证服务'); }
}

function applyTheme(preference, persist = true) {
  const media = matchMedia('(prefers-color-scheme: dark)');
  const selected = ['system', 'light', 'dark'].includes(preference) ? preference : 'system';
  const theme = selected === 'system' ? (media.matches ? 'dark' : 'light') : selected;
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.themePreference = selected;
  document.querySelectorAll('.theme-switcher button').forEach(button => button.setAttribute('aria-checked', String(button.dataset.theme === selected)));
  document.querySelector('meta[name="theme-color"]').content = theme === 'dark' ? '#0f0f10' : '#f5f2ea';
  if (persist) try { localStorage.setItem('roomgap-theme', selected); } catch {}
}

document.querySelector('.range-picker').addEventListener('click', event => {
  const button = event.target.closest('button[data-days]');
  if (!button) return;
  state.days = Number(button.dataset.days);
  document.querySelectorAll('.range-picker button').forEach(item => item.setAttribute('aria-pressed', String(item === button)));
  loadDashboard();
});
$('refresh-button').addEventListener('click', loadDashboard);
$('collection-refresh').addEventListener('click', loadCollectionStatus);
$('collection-trigger').addEventListener('click', async () => {
  if (!confirm('生成新的登录二维码并通过 Bark 推送？二维码约 3 分钟有效。')) return;
  $('collection-trigger').disabled = true;
  try {
    const response = await fetch('/api/admin/collection/trigger', {method:'POST'});
    const payload = await response.json().catch(() => ({}));
    if (response.status === 401) return showLogin('登录已过期，请重新使用 Passkey 登录');
    if (!response.ok) throw Error(payload.error || payload.reason || '二维码触发失败');
    await loadCollectionStatus();
  } catch (error) { setError(error.message); $('collection-trigger').disabled = false; }
});
$('logout-button').addEventListener('click', async () => {
  let logoutUrl = '/admin';
  try {
    const response = await fetch('/api/admin/auth/logout', {method:'POST'});
    const payload = await response.json();
    if (typeof payload.logoutUrl === 'string' && payload.logoutUrl) logoutUrl = payload.logoutUrl;
  } catch {}
  showLogin();
  location.href = logoutUrl;
});
document.querySelector('.theme-switcher').addEventListener('click', event => {
  const button = event.target.closest('button[data-theme]');
  if (button) applyTheme(button.dataset.theme);
});
applyTheme(document.documentElement.dataset.themePreference || 'system', false);
checkSession(readAuthMessage());
