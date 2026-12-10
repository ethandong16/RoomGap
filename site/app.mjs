import {loadCatalog} from './data.mjs';
import {
  beijingDate, initialDate, dateInTerm, moveDate, teachingWeek, buildingKey,
  buildingLabel, floorOf, floorLabel, selectRooms, browseRooms,
  overviewByBuilding, periodCounts, weekDates, formatIntervals,
  longestFreeInterval
} from './query.mjs';
import {BELL_SCHEDULE, PERIOD_GROUPS, VISIBLE_PERIODS, GAP_PERIODS, periodAt, groupRange} from './bell-schedule.mjs';
import {freeIntervals, FULL_DAY_MASK} from './semester-model.mjs';

const $ = id => document.getElementById(id);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const icon = name => `<svg aria-hidden="true"><use href="#ic-${name}"/></svg>`;
const WEEKDAY_NAMES = ['周日','周一','周二','周三','周四','周五','周六'];
const WEEK_DAY_SHORT_NAMES = ['周一','周二','周三','周四','周五','周六','周日'];
const zhCollator = new Intl.Collator('zh-CN');
const dateInfoCache = new Map();
function getDateInfo(date) {
  let info = dateInfoCache.get(date);
  if (info) return info;
  const value = new Date(`${date}T00:00:00Z`);
  const month = value.getUTCMonth() + 1;
  const day = value.getUTCDate();
  const utcDay = value.getUTCDay();
  info = {
    pretty: `${month}月${day}日 ${WEEKDAY_NAMES[utcDay]}`,
    short: `${month}/${day}`,
    weekdayIdx: utcDay === 0 ? 6 : utcDay - 1
  };
  dateInfoCache.set(date, info);
  return info;
}
const prettyDate = date => getDateInfo(date).pretty;
const shortDate = date => getDateInfo(date).short;
const weekdayIndex = date => getDateInfo(date).weekdayIdx;

const PERIOD_META = VISIBLE_PERIODS.map(period => {
  const gap = GAP_PERIODS.has(period);
  return {
    period,
    bit: 1 << (period - 1),
    gap,
    gapCls: gap ? ' gap' : '',
    titlePrefix: `第 ${period} 节${gap ? '（空档）' : ''} `
  };
});

const els = {
  filters: $('filters'),
  date: $('date'),
  campus: $('campus'),
  building: $('building'),
  search: $('search'),
  capacity: $('capacity'),
  type: $('type'),
  previousDay: $('previous-day'),
  nextDay: $('next-day'),
  today: $('today'),
  weekLabel: $('week-label'),
  dateDisplay: $('date-display'),
  dateMain: document.querySelector('#date-display .date-main'),
  dateWeek: document.querySelector('#date-display .date-week'),
  floorRow: $('floor-row'),
  floorTabs: $('floor-tabs'),
  backToBuildings: $('back-to-buildings'),
  timePanel: $('time-panel'),
  roomPanel: $('room-panel'),
  periodPicker: $('period-picker'),
  periodSelectionCount: $('period-selection-count'),
  periodPresets: $('period-presets'),
  periodClear: document.querySelector('.period-clear'),
  queryForm: $('query-form'),
  queryTip: $('query-tip'),
  submitLabel: $('submit-label'),
  rangeNotice: $('range-notice'),
  viewTime: $('view-time'),
  viewRoom: $('view-room'),
  nowStrip: $('now-strip'),
  nowLabel: $('now-label'),
  nowAction: $('now-action'),
  resultsSection: $('results-section'),
  resultsKicker: $('results-kicker'),
  resultsTitle: $('results-title'),
  titleLead: document.querySelector('#results-title .title-lead'),
  resultCount: $('result-count'),
  titleTail: document.querySelector('#results-title .title-tail'),
  selectionSummary: $('selection-summary'),
  resultsViewSwitch: $('results-view-switch'),
  sortLabel: $('sort-label'),
  announcement: $('announcement'),
  statePanel: $('state-panel'),
  overviewGrid: $('overview-grid'),
  floorStack: $('floor-stack'),
  matrixWrap: $('matrix-wrap'),
  roomGrid: $('room-grid'),
  loadMore: $('load-more'),
  candidateCount: $('candidate-count'),
  campusCount: $('campus-count'),
  syncLabel: $('sync-label'),
  termRange: $('term-range'),
  dataMeta: $('data-meta'),
  themeSwitcher: $('theme-switcher'),
  backToTop: $('back-to-top'),
  roomDialog: $('room-dialog'),
  dialogTitle: $('dialog-title'),
  dialogBody: $('dialog-body'),
  closeDialog: $('close-dialog'),
  authorDialog: $('author-dialog'),
  authorTrigger: $('author-trigger'),
  closeAuthorDialog: $('close-author-dialog'),
  copyQq: $('copy-qq'),
  authorCopyStatus: $('author-copy-status'),
  bellDialog: $('bell-dialog'),
  bellTrigger: $('bell-trigger'),
  closeBellDialog: $('close-bell-dialog'),
  bellScheduleList: $('bell-schedule-list'),
  bellSource: $('bell-source'),
  dataNote: $('data-note'),
  dataNoteLink: $('data-note-link'),
  resetFilters: $('reset-filters'),
  footerTop: $('footer-top')
};
const controls = {
  date: els.date, campus: els.campus, building: els.building, search: els.search,
  capacity: els.capacity, type: els.type
};
const themeColorMeta = document.querySelector('meta[name="theme-color"]');
const themeOptionEls = [...document.querySelectorAll('.theme-option')];
const presetButtonEls = [...document.querySelectorAll('.period-preset')].map(button => ({
  button,
  periods: button.dataset.periods ? button.dataset.periods.split(',').map(Number) : [],
  prevPressed: null
}));
const resultsViewButtons = [...document.querySelectorAll('#results-view-switch [data-results-view]')];

const themeMedia = matchMedia('(prefers-color-scheme: dark)');
const reducedMotionMedia = matchMedia('(prefers-reduced-motion: reduce)');
const narrowViewportMedia = matchMedia('(max-width: 640px)');

let themePreference = document.documentElement.dataset.themePreference || 'system';
let viewMode = 'time';
let resultsView = 'cards';
let selectedPeriods = new Set();
let catalog, currentDay, matches = [], visibleCount = 24, loading = true, hadError = false;
let currentFloor = '';
let lastResultCount = 0;
let roomById = new Map(), roomIndexById = new Map(), buildingLabels = new Map(), roomMetaByIndex = [];
let detailTrigger;
let detailRoomId = null;
let authorTrigger;
let bellTrigger;
let dialogToken = 0;
let lastTrackedQuery = '';
let pendingQueryTrigger = 'init';
let searchTrackTimer = 0;
let deferredSearchQuery = null;
let activeRoomId = null;
let applyingUrl = false;
let nowBlock = null;
let roomClosing = false;
let weekBandObserver = null;
let lastChromeKey = '';
let lastDateSyncKey = '';
let lastSummaryText = '';
let lastNowKey = '';
let lastSortText = '按连续空闲排序';
let lastFloorBuildingKey = '';
let lastFloorSelection = null;
let lastFloorRowHidden = true;
let lastBackToBuildingsText = '';
let matrixState = null;
let floorStackState = null;
let lastCardState = null;
let lastBuildingsRenderKey = '';
let noteJumpHeld = false;
let noteJumpSeen = false;
const initialUrlState = parseUrlState();

const analytics = (() => {
  let sessionId = '';
  try { sessionId = localStorage.getItem('roomgap-session') || ''; } catch {}
  if (!/^[A-Za-z0-9_-]{8,100}$/.test(sessionId)) {
    sessionId = globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    try { localStorage.setItem('roomgap-session', sessionId); } catch {}
  }
  function track(type, data = {}) {
    if (['localhost', '127.0.0.1'].includes(location.hostname)) return;
    const payload = JSON.stringify({type, sessionId, path: location.pathname, data});
    try {
      if (navigator.sendBeacon) {
        const accepted = navigator.sendBeacon('/api/analytics/events', new Blob([payload], {type: 'application/json'}));
        if (accepted) return;
      }
      fetch('/api/analytics/events', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: payload, keepalive: true}).catch(() => {});
    } catch {}
  }
  return {track};
})();
analytics.track('page_view', {
  view: initialUrlState.mode,
  layout: initialUrlState.layout,
  hasUrlQuery: location.search.length > 1,
  theme: themePreference,
  viewport: narrowViewportMedia.matches ? 'mobile' : 'desktop'
});

const rippleSelector = '.query-submit, .period-option, .building-card';
function spawnButtonRipple(event) {
  const button = event.target.closest?.(rippleSelector);
  if (!button || button.disabled || event.button !== 0 || reducedMotionMedia.matches) return;
  const rect = button.getBoundingClientRect();
  const size = Math.max(rect.width, rect.height) * 2.1;
  const ripple = document.createElement('span');
  ripple.className = 'button-ripple';
  ripple.style.width = ripple.style.height = `${size}px`;
  ripple.style.left = `${event.clientX - rect.left - size / 2}px`;
  ripple.style.top = `${event.clientY - rect.top - size / 2}px`;
  button.append(ripple);
  ripple.addEventListener('animationend', () => ripple.remove(), {once: true});
}
document.addEventListener('pointerdown', spawnButtonRipple, {passive: true});

let lastPrefetchToken = '';
function prefetchFromTarget(target) {
  if (!catalog || !target?.closest) return;
  const roomTrigger = target.closest('button[data-room-id], tr[data-matrix-room]');
  if (roomTrigger) {
    const date = controls.date.value;
    if (!date) return;
    const weekStart = weekDates(date)[0];
    const token = `w:${weekStart}`;
    if (token !== lastPrefetchToken) {
      lastPrefetchToken = token;
      catalog.prefetchWeek(weekStart);
    }
    return;
  }
  const dayBtn = target.closest('#previous-day, #next-day, #today');
  if (dayBtn && !dayBtn.disabled && controls.date.value) {
    const targetDate = dayBtn.id === 'previous-day' ? moveDate(controls.date.value, -1)
      : dayBtn.id === 'next-day' ? moveDate(controls.date.value, 1)
      : beijingDate();
    if (dateInTerm(targetDate, catalog.term)) {
      const token = `d:${targetDate}`;
      if (token !== lastPrefetchToken) {
        lastPrefetchToken = token;
        catalog.prefetchDay(targetDate);
      }
    }
  }
}
document.addEventListener('pointerdown', e => prefetchFromTarget(e.target), {passive: true});
document.addEventListener('pointerover', e => prefetchFromTarget(e.target), {passive: true});

const moreObserver = new IntersectionObserver(entries => {
  if (entries.some(entry => entry.isIntersecting)) appendMoreRooms();
}, {rootMargin: '0px 0px 300px 0px'});

function announce(text) { els.announcement.textContent = text; }
function setResultsTitle(lead, {tail = true, tailText = '空教室'} = {}) {
  els.titleLead.textContent = lead;
  els.titleTail.textContent = tailText;
  els.titleTail.hidden = !tail;
}
function setSortLabel(text) {
  if (text === lastSortText) return;
  lastSortText = text;
  if (els.sortLabel.lastChild?.nodeType === 3) els.sortLabel.lastChild.nodeValue = text;
  else els.sortLabel.innerHTML = `${icon('sort')}${esc(text)}`;
}
function applyTheme(preference, {persist = true} = {}) {
  themePreference = ['system', 'light', 'dark'].includes(preference) ? preference : 'system';
  const theme = themePreference === 'system' ? (themeMedia.matches ? 'dark' : 'light') : themePreference;
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.themePreference = themePreference;
  themeColorMeta.content = theme === 'dark' ? '#0f0f10' : '#f5f2ea';
  for (let i = 0; i < themeOptionEls.length; i++) {
    const button = themeOptionEls[i];
    const selected = button.dataset.theme === themePreference;
    button.setAttribute('aria-checked', String(selected));
    button.tabIndex = selected ? 0 : -1;
  }
  if (persist) try { localStorage.setItem('roomgap-theme', themePreference); } catch {}
  return theme;
}
function selectedPeriodList() {
  if (!selectedPeriods.size) return [];
  const out = [];
  for (let i = 0; i < VISIBLE_PERIODS.length; i++) {
    const p = VISIBLE_PERIODS[i];
    if (selectedPeriods.has(p)) out.push(p);
  }
  return out;
}
function selectedPeriodMask() {
  let mask = 0;
  for (const p of selectedPeriods) mask |= 1 << (p - 1);
  return mask;
}
function selectedPeriodRuns() {
  const runs = [];
  const list = selectedPeriodList();
  for (let i = 0; i < list.length; i++) {
    const period = list[i];
    const last = runs[runs.length - 1];
    if (last && period === last[1] + 1) last[1] = period;
    else runs.push([period, period]);
  }
  return runs;
}
function sanitizePeriods(periods) { return new Set([...periods].filter(period => VISIBLE_PERIODS.includes(period))); }
function selectedPeriodText() {
  const periods = selectedPeriodList();
  if (!periods.length) return '未选节次';
  const groups = [];
  let start = periods[0], end = start;
  for (let i = 1; i < periods.length; i++) {
    const period = periods[i];
    if (period === end + 1) { end = period; continue; }
    groups.push(start === end ? String(start) : `${start}–${end}`);
    start = end = period;
  }
  groups.push(start === end ? String(start) : `${start}–${end}`);
  return `第 ${groups.join('、')} 节`;
}
function baseFilters() {
  return {
    campus: controls.campus.value,
    building: controls.building.value,
    search: controls.search.value,
    minCapacity: Number(controls.capacity.value),
    type: controls.type.value,
    floor: currentFloor
  };
}
function buildingLabelFromKey(key) {
  return buildingLabels.get(key) || key;
}
function typeLabel(value) {
  if (!value) return '';
  return value === '__none__' ? '未注明' : value;
}
function rebuildCatalogIndexes() {
  const rooms = catalog?.rooms || [];
  roomById = new Map();
  roomIndexById = new Map();
  buildingLabels = new Map();
  roomMetaByIndex = new Array(rooms.length);
  for (let i = 0; i < rooms.length; i++) {
    const room = rooms[i];
    roomById.set(room.id, room);
    roomIndexById.set(room.id, i);
    const bLabel = buildingLabel(room);
    const floor = floorOf(room);
    const fLabel = floorLabel(floor);
    const escCampus = esc(room.campus);
    const escName = esc(room.name);
    const escId = esc(room.id);
    const escBLabel = esc(bLabel);
    const escFLabel = esc(fLabel);
    const capText = room.capacity == null ? '容量未注明' : `${esc(room.capacity)} 人`;
    roomMetaByIndex[i] = {
      floor,
      escCampus,
      escName,
      escId,
      escBLabel,
      locationHtml: `${escBLabel} · ${escFLabel}`,
      capHtml: capText,
      typeHtml: room.type ? `<span class="fact-sep" aria-hidden="true"></span><span class="type-label">${esc(room.type)}</span>` : '',
      ariaLabel: `查看${escCampus}${escBLabel}${escName}本周安排`,
      matrixSub: `${escBLabel} · ${escFLabel}${room.capacity == null ? '' : ` · ${capText}`}`
    };
  }
  for (const room of catalog?.candidates || []) {
    buildingLabels.set(buildingKey(room), buildingLabel(room));
  }
}
function saveCampus() { try { localStorage.setItem('roomgap-campus', controls.campus.value); } catch {} }

function parseUrlState() {
  const params = new URLSearchParams(location.search);
  const periods = [...new Set((params.get('periods') || '').split(',').map(Number).filter(period => VISIBLE_PERIODS.includes(period)))].sort((a, b) => a - b);
  return {
    mode: params.get('mode') === 'room' ? 'room' : 'time',
    layout: ['cards', 'matrix', 'floors'].includes(params.get('layout')) ? params.get('layout') : 'cards',
    date: /^\d{4}-\d{2}-\d{2}$/.test(params.get('date') || '') ? params.get('date') : '',
    campus: params.get('campus') || '',
    building: params.get('building') || '',
    floor: params.get('floor') || '',
    periods,
    search: params.get('search') || '',
    capacity: /^\d+$/.test(params.get('capacity') || '') ? params.get('capacity') : '0',
    type: params.get('type') || '',
    room: params.get('room') || ''
  };
}

function updateUrl({push = false} = {}) {
  if (applyingUrl || !catalog) return;
  const params = new URLSearchParams();
  if (viewMode === 'room') params.set('mode', 'room');
  if (resultsView !== 'cards') params.set('layout', resultsView);
  if (controls.date.value && (viewMode === 'room' || activeRoomId || controls.date.value !== beijingDate())) params.set('date', controls.date.value);
  if (controls.campus.value) params.set('campus', controls.campus.value);
  if (controls.building.value) params.set('building', controls.building.value);
  if (currentFloor) params.set('floor', currentFloor);
  if (selectedPeriods.size) params.set('periods', selectedPeriodList().join(','));
  const searchTrim = controls.search.value.trim();
  if (searchTrim) params.set('search', searchTrim);
  if (Number(controls.capacity.value) > 0) params.set('capacity', controls.capacity.value);
  if (controls.type.value) params.set('type', controls.type.value);
  if (activeRoomId) params.set('room', activeRoomId);
  const query = params.toString();
  const url = `${location.pathname}${query ? `?${query}` : ''}${location.hash}`;
  const current = `${location.pathname}${location.search}${location.hash}`;
  if (url === current) return;
  const pushed = push ? Boolean(activeRoomId) : (history.state?.pushed === true && Boolean(activeRoomId));
  const state = {room: activeRoomId || null, pushed};
  if (push) history.pushState(state, '', url);
  else history.replaceState(state, '', url);
}

async function applyUrlState(state) {
  if (!catalog) return;
  applyingUrl = true;
  try {
    const previous = {
      mode: viewMode,
      layout: resultsView,
      date: currentDay?.date || controls.date.value,
      campus: controls.campus.value,
      building: controls.building.value,
      floor: currentFloor,
      periods: selectedPeriodList().join(','),
      search: controls.search.value,
      capacity: controls.capacity.value,
      type: controls.type.value
    };
    viewMode = state.mode;
    resultsView = state.layout;
    if ([...controls.campus.options].some(option => option.value === state.campus)) controls.campus.value = state.campus;
    updateBuildings();
    if ([...controls.building.options].some(option => option.value === state.building)) controls.building.value = state.building;
    currentFloor = state.floor;
    controls.search.value = state.search;
    controls.capacity.value = [...controls.capacity.options].some(option => option.value === state.capacity) ? state.capacity : '0';
    controls.type.value = [...controls.type.options].some(option => option.value === state.type) ? state.type : '';
    selectedPeriods = sanitizePeriods(state.periods);
    controls.date.value = dateInTerm(state.date, catalog.term) ? state.date : initialDate(catalog.term).date;
    const unchanged = Boolean(currentDay) &&
      previous.mode === viewMode &&
      previous.layout === resultsView &&
      previous.date === controls.date.value &&
      previous.campus === controls.campus.value &&
      previous.building === controls.building.value &&
      previous.floor === currentFloor &&
      previous.periods === selectedPeriodList().join(',') &&
      previous.search === controls.search.value &&
      previous.capacity === controls.capacity.value &&
      previous.type === controls.type.value;
    if (!unchanged) {
      renderFloorTabs();
      renderPeriodPicker();
      updateViewChrome();
      setPendingQueryTrigger('url_restore');
      if (controls.date.value !== previous.date || !currentDay) await loadSelectedDay();
      else renderResults();
    }
    if (state.room) await openRoom(state.room, null, {fromUrl: true});
    else {
      activeRoomId = null;
      if (els.roomDialog.open) els.roomDialog.close();
    }
  } finally {
    applyingUrl = false;
    updateUrl();
  }
}

function updateBuildings() {
  if (!catalog) return;
  const old = controls.building.value;
  const campusFilter = controls.campus.value;
  const buildings = new Map();
  for (const room of catalog.candidates) {
    if (campusFilter && room.campusCode !== campusFilter) continue;
    const key = buildingKey(room);
    let item = buildings.get(key);
    if (!item) {
      item = {key, campus: room.campus, label: buildingLabel(room), count: 0};
      buildings.set(key, item);
    }
    item.count++;
  }
  const options = [...buildings.values()].sort((a, b) =>
    zhCollator.compare(a.campus, b.campus) || zhCollator.compare(a.label, b.label)
  ).map(item => new Option(`${campusFilter ? '' : `${item.campus} · `}${item.label}（${item.count} 间）`, item.key));
  controls.building.replaceChildren(new Option('全部教学楼', ''), ...options);
  if (buildings.has(old)) controls.building.value = old;
  else { controls.building.value = ''; currentFloor = ''; }
}
function renderTypeOptions() {
  if (!catalog) return;
  const old = controls.type.value;
  const types = [...new Set(catalog.candidates.map(room => room.type).filter(Boolean))]
    .sort((a, b) => zhCollator.compare(a, b));
  controls.type.replaceChildren(
    new Option('全部类型', ''),
    ...types.map(type => new Option(type, type)),
    new Option('未注明', '__none__')
  );
  if ([...controls.type.options].some(option => option.value === old)) controls.type.value = old;
}

function renderBellSchedule() {
  els.bellSource.textContent = BELL_SCHEDULE.source;
  els.bellScheduleList.innerHTML = PERIOD_GROUPS.map(group => {
    const blocks = BELL_SCHEDULE.blocks.filter(block => block.periods.some(period => group.periods.includes(period)));
    return `<div class="bell-group">
      <div class="bell-group-head"><strong>${group.label}</strong><span>${groupRange(group.periods)}</span></div>
      ${blocks.map(block => `<div class="bell-row"><span>${block.label}</span><span>${block.start}–${block.end}</span></div>`).join('')}
    </div>`;
  }).join('');
}

function renderNow() {
  if (!catalog || controls.date.value !== beijingDate() || !dateInTerm(controls.date.value, catalog.term)) {
    if (lastNowKey !== 'hidden') {
      lastNowKey = 'hidden';
      els.nowStrip.hidden = true;
    }
    nowBlock = null;
    return;
  }
  const {current, next} = periodAt();
  const target = current || next;
  if (!target) {
    if (lastNowKey !== 'hidden') {
      lastNowKey = 'hidden';
      els.nowStrip.hidden = true;
    }
    nowBlock = null;
    return;
  }
  nowBlock = target;
  const beforeFirst = Boolean(next?.periods.includes(1));
  const label = current
    ? `现在${current.label} · ${current.start}–${current.end}`
    : beforeFirst
      ? `${next.label} ${next.start} 开始`
      : `下一节 ${next.label} · ${next.start}–${next.end}`;
  const actionText = current ? '看这节' : '看下一节';
  const nextKey = `${label}|${actionText}`;
  if (nextKey !== lastNowKey) {
    lastNowKey = nextKey;
    els.nowStrip.title = '按排课快照和学校作息计算；不代表实时占用，以学校实际安排为准。';
    els.nowLabel.textContent = label;
    els.nowAction.textContent = actionText;
    els.nowAction.hidden = false;
    els.nowStrip.hidden = false;
  }
}

function updateViewChrome() {
  const isTime = viewMode === 'time';
  const hasBuilding = Boolean(controls.building.value);
  const hasPeriods = selectedPeriods.size > 0;
  const chromeKey = `${isTime ? 1 : 0}|${hasBuilding ? 1 : 0}|${hasPeriods ? 1 : 0}`;
  if (chromeKey !== lastChromeKey) {
    lastChromeKey = chromeKey;
    els.viewTime.classList.toggle('selected', isTime);
    els.viewRoom.classList.toggle('selected', !isTime);
    els.viewTime.setAttribute('aria-selected', String(isTime));
    els.viewRoom.setAttribute('aria-selected', String(!isTime));
    els.viewTime.tabIndex = isTime ? 0 : -1;
    els.viewRoom.tabIndex = isTime ? -1 : 0;
    els.timePanel.hidden = !isTime;
    els.roomPanel.hidden = isTime || hasBuilding;
    els.submitLabel.textContent = isTime ? '查看结果' : (hasBuilding ? '查看本楼教室' : '查看楼栋概览');
    const tipText = isTime
      ? (hasPeriods ? '连续空闲优先；未知节次不会算作空闲。' : '不选节次时，先看每栋楼今天有多少空教室。')
      : '点教室卡片查看本周 7×13 日程；不用先选节次。';
    if (els.queryTip.lastChild?.nodeType === 3) els.queryTip.lastChild.nodeValue = tipText;
    else els.queryTip.innerHTML = `${icon('spark')}${tipText}`;
    document.body.dataset.view = viewMode;
  }
  renderFloorTabs();
}

function renderFloorTabs() {
  if (!catalog) return;
  const key = controls.building.value;
  if (!key) {
    currentFloor = '';
    if (!lastFloorRowHidden) {
      els.floorRow.hidden = true;
      lastFloorRowHidden = true;
    }
    if (lastFloorBuildingKey !== '') {
      lastFloorBuildingKey = '';
      lastFloorSelection = null;
      els.floorTabs.replaceChildren();
    }
    els.roomPanel.hidden = viewMode !== 'room';
    return;
  }

  const backText = viewMode === 'room' || !selectedPeriods.size ? '返回楼栋' : '全部教学楼';
  if (backText !== lastBackToBuildingsText) {
    lastBackToBuildingsText = backText;
    els.backToBuildings.textContent = backText;
  }
  els.roomPanel.hidden = true;
  if (lastFloorRowHidden) {
    els.floorRow.hidden = false;
    lastFloorRowHidden = false;
  }

  if (key === lastFloorBuildingKey && els.floorTabs.children.length > 0) {
    if (lastFloorSelection !== currentFloor) {
      for (const btn of els.floorTabs.children) {
        const selected = btn.dataset.floor === currentFloor;
        btn.classList.toggle('selected', selected);
        btn.setAttribute('aria-pressed', String(selected));
      }
      lastFloorSelection = currentFloor;
    }
    return;
  }

  const rooms = catalog.candidates.filter(room => buildingKey(room) === key);
  const counts = new Map([['', rooms.length]]);
  for (const room of rooms) {
    const floor = floorOf(room);
    const value = floor == null ? 'unknown' : String(floor);
    counts.set(value, (counts.get(value) || 0) + 1);
  }
  const floors = [...counts.keys()].filter(value => value !== '').sort((a, b) => {
    if (a === 'unknown') return 1;
    if (b === 'unknown') return -1;
    return Number(a) - Number(b);
  });
  if (currentFloor !== '' && !counts.has(currentFloor)) currentFloor = '';
  els.floorTabs.innerHTML = [
    `<button type="button" class="floor-tab${currentFloor === '' ? ' selected' : ''}" data-floor="" aria-pressed="${currentFloor === ''}">全部 <small>${rooms.length}</small></button>`,
    ...floors.map(floor => {
      const value = floor === 'unknown' ? 'unknown' : floor;
      const label = floor === 'unknown' ? '未标注' : `${floor}F`;
      const selected = currentFloor === value;
      return `<button type="button" class="floor-tab${selected ? ' selected' : ''}" data-floor="${value}" aria-pressed="${selected}">${label} <small>${counts.get(value)}</small></button>`;
    })
  ].join('');
  lastFloorBuildingKey = key;
  lastFloorSelection = currentFloor;
}

const periodItems = new Array(14);
let lastPeriodSelectionSummary = '';
let lastClearDisabled = null;

function initPeriodPicker() {
  els.periodPicker.innerHTML = PERIOD_GROUPS.map(group => `
    <div class="period-band" title="${groupRange(group.periods)}">
      <div class="period-band-label"><strong>${group.label}</strong></div>
      <div class="period-band-cells">
        ${group.periods.map(period => {
          const gap = GAP_PERIODS.has(period);
          return `<button type="button" class="period-option${gap ? ' gap' : ''}" data-period="${period}" aria-pressed="false" title="第 ${period} 节${gap ? ' · 非教学空档' : ''}" aria-label="第 ${period} 节${gap ? '，非教学空档' : ''}，数量读取中"><strong>${period}</strong><span>—</span></button>`;
        }).join('')}
      </div>
    </div>`).join('');
  for (const button of els.periodPicker.querySelectorAll('.period-option')) {
    const period = Number(button.dataset.period);
    periodItems[period] = {
      button,
      span: button.querySelector('span'),
      prevSelected: false,
      prevEmpty: false,
      prevCountText: '—'
    };
  }
}
initPeriodPicker();

function renderPeriodPicker(poppingPeriod = null) {
  const counts = currentDay && catalog ? periodCounts(catalog.rooms, currentDay, baseFilters()) : null;
  for (let i = 0; i < VISIBLE_PERIODS.length; i++) {
    const period = VISIBLE_PERIODS[i];
    const item = periodItems[period];
    const selected = selectedPeriods.has(period);
    const count = counts ? counts[period - 1] : null;
    const countText = count == null ? '—' : `${count} 间`;
    const empty = count === 0;
    const shouldPop = selected && period === poppingPeriod;

    if (item.prevSelected !== selected) {
      item.prevSelected = selected;
      item.button.classList.toggle('selected', selected);
      item.button.setAttribute('aria-pressed', String(selected));
    }
    if (item.prevEmpty !== empty) {
      item.prevEmpty = empty;
      item.button.classList.toggle('is-empty', empty);
    }
    if (item.prevCountText !== countText) {
      item.prevCountText = countText;
      item.span.textContent = countText;
      const gap = GAP_PERIODS.has(period);
      item.button.setAttribute('aria-label', `第 ${period} 节${gap ? '，非教学空档' : ''}，${count == null ? '数量读取中' : `${count} 间空闲`}`);
    }
    if (shouldPop) {
      if (item.button.classList.contains('is-popping')) {
        item.button.classList.remove('is-popping');
        void item.button.offsetWidth;
      }
      item.button.classList.add('is-popping');
      item.button.addEventListener('animationend', () => item.button.classList.remove('is-popping'), {once: true});
    } else if (!selected && item.button.classList.contains('is-popping')) {
      item.button.classList.remove('is-popping');
    }
  }
  const chosenCount = selectedPeriods.size;
  const summaryText = chosenCount ? `已选 ${chosenCount} 节` : '不选 = 看今日概览';
  if (summaryText !== lastPeriodSelectionSummary) {
    lastPeriodSelectionSummary = summaryText;
    els.periodSelectionCount.textContent = summaryText;
  }
  for (let i = 0; i < presetButtonEls.length; i++) {
    const entry = presetButtonEls[i];
    const active = entry.periods.length > 0 && entry.periods.length === chosenCount && entry.periods.every(period => selectedPeriods.has(period));
    if (entry.prevPressed !== active) {
      entry.prevPressed = active;
      entry.button.setAttribute('aria-pressed', String(active));
    }
  }
  const clearDisabled = !chosenCount;
  if (lastClearDisabled !== clearDisabled) {
    lastClearDisabled = clearDisabled;
    els.periodClear.disabled = clearDisabled;
  }
}

function togglePeriod(period, {fromMatrix = false} = {}) {
  const selecting = !selectedPeriods.has(period);
  if (selecting) selectedPeriods.add(period);
  else selectedPeriods.delete(period);
  analytics.track('ui_action', {
    action: 'period_toggle',
    target: fromMatrix ? 'matrix' : 'picker',
    detail: `第 ${period} 节`,
    value: selecting ? 'select' : 'deselect',
    view: viewMode,
    layout: resultsView,
    count: selectedPeriods.size
  });
  setPendingQueryTrigger('period_toggle');
  renderPeriodPicker(selecting ? period : null);
  renderResults({instant: true});
  if (fromMatrix) {
    const target = els.matrixWrap.querySelector(`.matrix-period[data-matrix-period="${period}"]`);
    target?.focus({preventScroll: true});
  }
}

function createDialogCloser(dialog, {fallbackMs = 190, onBeforeClose, onFinish} = {}) {
  let closeTimer = null;
  let closeEnd = null;
  function cancel() {
    if (closeEnd) {
      dialog.removeEventListener('animationend', closeEnd);
      closeEnd = null;
    }
    clearTimeout(closeTimer);
    closeTimer = null;
    dialog.classList.remove('is-closing');
  }
  function close() {
    if (!dialog.open || dialog.classList.contains('is-closing')) return;
    if (onBeforeClose && onBeforeClose() === false) return;
    if (reducedMotionMedia.matches) {
      if (onFinish) onFinish();
      else dialog.close();
      return;
    }
    dialog.classList.add('is-closing');
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      if (closeEnd) {
        dialog.removeEventListener('animationend', closeEnd);
        closeEnd = null;
      }
      clearTimeout(closeTimer);
      closeTimer = null;
      if (onFinish) onFinish();
      else if (dialog.open) dialog.close();
    };
    closeEnd = event => { if (event.target === dialog) finish(); };
    dialog.addEventListener('animationend', closeEnd);
    closeTimer = setTimeout(finish, fallbackMs);
  }
  return {cancel, close};
}

function finishRoomClose() {
  if (els.roomDialog.open) els.roomDialog.close();
  activeRoomId = null;
  updateUrl();
}
const roomCloser = createDialogCloser(els.roomDialog, {
  fallbackMs: 190,
  onBeforeClose: () => {
    if (roomClosing) return false;
    roomClosing = true;
    return true;
  },
  onFinish: () => {
    const viaHistory = Boolean(activeRoomId && history.state?.pushed === true && history.state?.room === activeRoomId && new URLSearchParams(location.search).has('room'));
    if (viaHistory) history.back();
    else finishRoomClose();
  }
});

function showState(kind, title, description, action, onAction) {
  matches = [];
  matrixState = null;
  floorStackState = null;
  lastCardState = null;
  lastBuildingsRenderKey = '';
  els.statePanel.hidden = false;
  els.statePanel.innerHTML = `${kind === 'loading' ? '<span class="spinner" aria-hidden="true"></span>' : icon(kind === 'error' ? 'info' : 'empty')}<h3>${esc(title)}</h3><p>${esc(description)}</p>${action ? `<button type="button" id="state-action">${esc(action)}</button>` : ''}`;
  if (action) $('state-action').onclick = onAction || (() => catalog ? loadSelectedDay() : initialize());
  els.overviewGrid.hidden = true;
  els.overviewGrid.replaceChildren();
  els.floorStack.hidden = true;
  els.floorStack.replaceChildren();
  els.matrixWrap.hidden = true;
  els.matrixWrap.replaceChildren();
  els.roomGrid.replaceChildren();
  els.resultsViewSwitch.hidden = true;
  moreObserver.disconnect();
  els.loadMore.hidden = true;
}

function syncDateLabels() {
  if (!catalog) return;
  const date = controls.date.value;
  const valid = dateInTerm(date, catalog.term);
  const todayStr = beijingDate();
  const dateKey = `${date}|${valid ? 1 : 0}|${todayStr}|${catalog.term.startDate}|${catalog.term.endDate}`;
  if (dateKey !== lastDateSyncKey) {
    lastDateSyncKey = dateKey;
    els.previousDay.disabled = !valid || date <= catalog.term.startDate;
    els.nextDay.disabled = !valid || date >= catalog.term.endDate;
    els.today.disabled = !dateInTerm(todayStr, catalog.term) || date === todayStr;
    const weekNum = valid ? teachingWeek(date, catalog.term) : 0;
    els.weekLabel.textContent = valid ? `第 ${weekNum} 周` : '';
    if (!valid) {
      els.dateMain.textContent = '选择日期';
      els.dateWeek.textContent = '';
    } else {
      els.dateMain.textContent = prettyDate(date);
      els.dateWeek.textContent = `第 ${weekNum} 周`;
    }
  }
  let summary;
  if (!valid) {
    summary = '请选择学期内的日期。';
  } else {
    const parts = [prettyDate(date), `第 ${teachingWeek(date, catalog.term)} 周`];
    if (controls.campus.value) parts.push(controls.campus.selectedOptions[0]?.textContent || '');
    if (controls.building.value) {
      parts.push(`${buildingLabelFromKey(controls.building.value)}${currentFloor ? ` · ${floorLabel(currentFloor === 'unknown' ? null : Number(currentFloor))}` : ''}`);
    }
    if (viewMode === 'room') parts.push(resultsView === 'floors' ? '楼层剖面' : resultsView === 'matrix' ? '日程表' : '本周安排');
    else {
      parts.push(selectedPeriods.size ? selectedPeriodText() : '不选节次');
      if (resultsView === 'matrix') parts.push('日程表');
    }
    if (controls.search.value.trim()) parts.push(`搜索“${controls.search.value.trim()}”`);
    if (Number(controls.capacity.value) > 0) parts.push(`≥ ${controls.capacity.value} 人`);
    if (controls.type.value) parts.push(typeLabel(controls.type.value));
    if (viewMode === 'time' && !selectedPeriods.size) parts[parts.indexOf('不选节次')] = '不限节次';
    summary = parts.filter(Boolean).join(' · ');
  }
  if (summary !== lastSummaryText) {
    lastSummaryText = summary;
    els.selectionSummary.textContent = summary;
  }
  renderNow();
}

function periodStrip(state, chosenMask) {
  let out = '';
  for (let i = 0; i < 13; i++) {
    const m = PERIOD_META[i];
    const bit = m.bit;
    let status, statusLabel;
    if (state.unknownMask & bit) { status = 'unknown'; statusLabel = '未知'; }
    else if (state.occupiedMask & bit) { status = 'busy'; statusLabel = '占用'; }
    else { status = 'free'; statusLabel = '空闲'; }
    out += `<span class="period-cell ${status}${m.gapCls}${chosenMask & bit ? ' selected' : ''}" title="${m.titlePrefix}${statusLabel}">${m.period}</span>`;
  }
  return out;
}

function roomCard(entry, index, chosenMask) {
  const {room, state} = entry;
  const meta = roomMetaByIndex[state.room];
  const intervals = entry.freeIntervals || state.freeIntervals || [];
  const longest = entry.longest || longestFreeInterval(state);
  const streak = viewMode === 'time' && chosenMask ? (entry.continuousLength ?? longest.length) : longest.length;
  const allUnknown = state.unknownMask === FULL_DAY_MASK;
  const status = allUnknown || (!state.freeMask && state.unknownMask) ? 'unknown' : state.freeMask ? 'free' : 'busy';
  const freeLabel = intervals.length ? `空闲：${formatIntervals(intervals)}` : allUnknown ? '今日数据未采集' : state.unknownMask ? '今日部分时段未知' : '今日无整段空闲';
  const streakLabel = allUnknown ? '暂无<br>数据' : streak ? '节<br>连空' : (state.unknownMask ? '数据<br>不全' : '今日<br>无空');
  return `<article class="room-card ${status}" style="--index:${index % 12}">
    <div class="room-card-top">
      <div class="room-identity">
        <span class="campus-tag">${meta ? meta.escCampus : esc(room.campus)}</span>
        <h3>${meta ? meta.escName : esc(room.name)}</h3>
        <p class="location-line">${icon('pin')}<span>${meta ? meta.locationHtml : `${esc(buildingLabel(room))} · ${floorLabel(floorOf(room))}`}</span></p>
      </div>
      <div class="room-streak" title="${streak ? `最长连续空闲 ${streak} 节` : allUnknown ? '今天没有可用数据' : '今天没有记录到整段空闲'}"><strong>${streak || '—'}</strong><span>${streakLabel}</span></div>
    </div>
    <div class="period-strip" aria-label="第 1–13 节状态，第9节为空档">${periodStrip(state, chosenMask)}</div>
    <p class="room-intervals">${esc(freeLabel)}</p>
    <div class="room-card-foot">
      <div class="room-facts">
        <span>${icon('people')}${meta ? meta.capHtml : (room.capacity == null ? '容量未注明' : `${esc(room.capacity)} 人`)}</span>
        ${meta ? meta.typeHtml : (room.type ? `<span class="fact-sep" aria-hidden="true"></span><span class="type-label">${esc(room.type)}</span>` : '')}
      </div>
      <button type="button" data-room-id="${meta ? meta.escId : esc(room.id)}" aria-label="${meta ? meta.ariaLabel : `查看${esc(room.campus)}${esc(buildingLabel(room))}${esc(room.name)}本周安排`}">本周安排${icon('arrow-right')}</button>
    </div>
  </article>`;
}

function paintCards(append = false, instant = false) {
  matrixState = null;
  floorStackState = null;
  lastBuildingsRenderKey = '';
  els.floorStack.hidden = true;
  els.floorStack.replaceChildren();
  els.matrixWrap.hidden = true;
  els.matrixWrap.replaceChildren();
  const chosenMask = selectedPeriodMask();
  const slice = matches.slice(0, visibleCount);
  const dayDate = currentDay?.date || '';

  if (!append && lastCardState && lastCardState.date === dayDate && lastCardState.viewMode === viewMode
    && lastCardState.matchesLen === matches.length && lastCardState.items.length === slice.length
    && els.roomGrid.children.length === slice.length) {
    let sameRooms = true;
    for (let i = 0; i < slice.length; i++) {
      const e = slice[i], prev = lastCardState.items[i];
      const streak = viewMode === 'time' && chosenMask ? (e.continuousLength ?? e.longest?.length ?? 0) : (e.longest?.length ?? 0);
      if (prev.room !== e.state.room || prev.freeMask !== e.state.freeMask || prev.unknownMask !== e.state.unknownMask || prev.streak !== streak) {
        sameRooms = false;
        break;
      }
    }
    if (sameRooms) {
      const diff = lastCardState.chosenMask ^ chosenMask;
      if (diff) {
        const cards = els.roomGrid.children;
        for (let pIdx = 0; pIdx < 13; pIdx++) {
          const bit = 1 << pIdx;
          if (!(diff & bit)) continue;
          const isSelected = Boolean(chosenMask & bit);
          for (let i = 0; i < cards.length; i++) {
            cards[i].children[1].children[pIdx].classList.toggle('selected', isSelected);
          }
        }
        lastCardState.chosenMask = chosenMask;
      }
      return;
    }
  }

  els.roomGrid.classList.toggle('is-instant', instant && !append);
  const start = append ? els.roomGrid.children.length : 0;
  const appendSlice = append ? matches.slice(start, visibleCount) : slice;
  let html = '';
  for (let i = 0; i < appendSlice.length; i++) html += roomCard(appendSlice[i], start + i, chosenMask);
  if (append) els.roomGrid.insertAdjacentHTML('beforeend', html);
  else els.roomGrid.innerHTML = html;

  lastCardState = {
    date: dayDate,
    viewMode,
    chosenMask,
    matchesLen: matches.length,
    items: slice.map(e => ({
      room: e.state.room,
      freeMask: e.state.freeMask,
      unknownMask: e.state.unknownMask,
      streak: viewMode === 'time' && chosenMask ? (e.continuousLength ?? e.longest?.length ?? 0) : (e.longest?.length ?? 0)
    }))
  };

  moreObserver.disconnect();
  els.loadMore.hidden = false;
  const remaining = Math.max(0, matches.length - visibleCount);
  els.loadMore.textContent = remaining ? `继续下滑加载 · 还有 ${remaining} 间` : `已显示全部 ${matches.length} 间教室`;
  if (remaining && !noteJumpHeld) moreObserver.observe(els.loadMore);
}

function appendMoreRooms() {
  if (noteJumpHeld || loading || hadError || !currentDay || resultsView !== 'cards' || visibleCount >= matches.length || els.loadMore.hidden) return;
  visibleCount += 24;
  analytics.track('ui_action', {
    action: 'load_more',
    count: Math.min(visibleCount, matches.length),
    value: String(matches.length),
    view: viewMode,
    layout: resultsView
  });
  paintCards(true, false);
  announce(`已显示 ${Math.min(visibleCount, matches.length)} 间教室，共 ${matches.length} 间`);
}

function holdLoadMoreForNote() {
  noteJumpHeld = true;
  noteJumpSeen = false;
  moreObserver.disconnect();
}

function releaseLoadMoreAfterNote() {
  if (!noteJumpHeld) return;
  const note = els.dataNote;
  const top = note.getBoundingClientRect().top;
  if (top <= cachedViewportHeight && top + note.offsetHeight >= 0) noteJumpSeen = true;
  if (!noteJumpSeen || top <= cachedViewportHeight) return;
  noteJumpHeld = false;
  noteJumpSeen = false;
  if (!loading && !hadError && resultsView === 'cards' && visibleCount < matches.length && !els.loadMore.hidden) {
    moreObserver.observe(els.loadMore);
  }
}

els.dataNoteLink.addEventListener('click', event => {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  analytics.track('ui_action', {action: 'data_note_jump', view: viewMode});
  holdLoadMoreForNote();
});

function paintBuildings(groups, instant = false) {
  matrixState = null;
  floorStackState = null;
  lastCardState = null;
  const searching = Boolean(controls.search.value.trim());
  let renderKey = `${currentDay?.date || ''}|${searching ? 1 : 0}|${groups.length}`;
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    renderKey += `,${g.key}:${g.roomCount}:${g.freeCount}:${g.continuousCount}`;
  }
  if (!els.overviewGrid.hidden && els.overviewGrid.children.length > 0 && renderKey === lastBuildingsRenderKey) {
    return;
  }
  lastBuildingsRenderKey = renderKey;
  els.overviewGrid.classList.toggle('is-instant', instant);
  els.overviewGrid.innerHTML = groups.map((group, index) => {
    const knownFloors = group.floors;
    const contiguousFloors = knownFloors.every((floor, i) => i === 0 || floor === knownFloors[i - 1] + 1);
    const floorText = knownFloors.length === 0 ? '楼层未标注'
      : knownFloors.length === 1 ? `${knownFloors[0]}F`
      : contiguousFloors ? `${knownFloors[0]}F–${knownFloors[knownFloors.length - 1]}F`
      : knownFloors.map(floor => `${floor}F`).join('/');
    const percent = group.roomCount ? Math.round(group.freeCount / group.roomCount * 100) : 0;
    const stat = searching ? `${group.roomCount} 间匹配` : `${group.freeCount} 间今日有空`;
    const meta = [floorText];
    if (!searching) meta.push(`${group.roomCount} 间`);
    if (group.continuousCount) meta.push(`${group.continuousCount} 间可连空 2 节+`);
    return `<button type="button" class="building-card" data-building="${esc(group.key)}" style="--index:${index % 12}">
      <span class="building-card-top"><span class="campus-tag">${esc(group.campus)}</span><span class="building-free">${stat}</span></span>
      <strong>${esc(group.label)}</strong>
      <span class="building-meta">${meta.join(' · ')}</span>
      <span class="building-bar" aria-hidden="true"><i style="width:${percent}%"></i></span>
      <span class="building-examples">${group.examples.map(esc).join(' · ')}${group.roomCount > group.examples.length ? ' …' : ''}</span>
    </button>`;
  }).join('');
  els.overviewGrid.hidden = false;
  els.floorStack.hidden = true;
  els.floorStack.replaceChildren();
  els.matrixWrap.hidden = true;
  els.matrixWrap.replaceChildren();
  els.roomGrid.replaceChildren();
  els.resultsViewSwitch.hidden = true;
  els.loadMore.hidden = true;
  moreObserver.disconnect();
}

function floorStackStatus(state, requiredMask) {
  if (requiredMask) {
    if (state.unknownMask & requiredMask) return {status: 'unknown', label: '未知'};
    if (state.occupiedMask & requiredMask) return {status: 'busy', label: '占用'};
    return {status: 'free', label: '所选有空'};
  }
  if (state.unknownMask === FULL_DAY_MASK) return {status: 'unknown', label: '未知'};
  if (state.freeMask) return {status: 'free', label: '有空'};
  if (state.unknownMask) return {status: 'partial', label: '部分未知'};
  return {status: 'busy', label: '占用'};
}

function canShowMatrix(entryCount) {
  if (!entryCount) return false;
  if (controls.building.value) return true;
  return viewMode === 'time' && selectedPeriods.size > 0 && entryCount <= 80;
}

function renderResultsViewSwitch({canFloors, canMatrix}) {
  const available = ['cards', ...(canMatrix ? ['matrix'] : []), ...(canFloors ? ['floors'] : [])];
  if (!available.includes(resultsView)) resultsView = 'cards';
  els.resultsViewSwitch.hidden = available.length < 2;
  for (const button of resultsViewButtons) {
    const view = button.dataset.resultsView;
    button.hidden = !available.includes(view);
    button.setAttribute('aria-pressed', String(view === resultsView));
  }
}

function setResultsView(view, {source = 'click'} = {}) {
  if (!['cards', 'floors', 'matrix'].includes(view) || view === resultsView) return;
  flushPendingSearchTrack();
  const from = resultsView;
  resultsView = view;
  analytics.track('results_view', {
    layout: resultsView,
    from,
    view: viewMode,
    building: controls.building.value ? buildingLabelFromKey(controls.building.value) : '',
    resultCount: matches.length,
    source
  });
  renderResults();
}

function renderMatrix(entries) {
  floorStackState = null;
  lastCardState = null;
  lastBuildingsRenderKey = '';
  els.roomGrid.replaceChildren();
  els.floorStack.hidden = true;
  els.floorStack.replaceChildren();
  els.matrixWrap.hidden = false;
  els.loadMore.hidden = true;
  moreObserver.disconnect();

  const chosenMask = selectedPeriodMask();
  const signature = `${currentDay?.date || ''}|${entries.map(e => e.room.id).join(',')}`;
  if (matrixState && matrixState.signature === signature && !els.matrixWrap.hidden && matrixState.tbody?.isConnected) {
    const diff = matrixState.chosenMask ^ chosenMask;
    if (diff) {
      for (let i = 0; i < 13; i++) {
        const bit = 1 << i;
        if (!(diff & bit)) continue;
        const isChosen = Boolean(chosenMask & bit);
        const periodBtn = matrixState.periodButtons[i];
        if (periodBtn) {
          periodBtn.classList.toggle('selected', isChosen);
          periodBtn.setAttribute('aria-pressed', String(isChosen));
        }
        const rows = matrixState.tbody.rows;
        const colIdx = i + 1;
        for (let r = 0; r < rows.length; r++) {
          rows[r].cells[colIdx].classList.toggle('chosen', isChosen);
        }
      }
      matrixState.chosenMask = chosenMask;
    }
    return;
  }

  const counts = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let i = 0; i < entries.length; i++) {
    let avail = entries[i].state.freeMask & ~entries[i].state.unknownMask;
    while (avail) {
      const lsb = avail & -avail;
      counts[31 - Math.clz32(lsb)]++;
      avail ^= lsb;
    }
  }
  const head = `<tr><th class="matrix-corner" scope="col">教室</th>${VISIBLE_PERIODS.map((period, idx) => {
    const selected = Boolean(chosenMask & (1 << idx));
    return `<th scope="col"><button type="button" class="matrix-period${selected ? ' selected' : ''}" data-matrix-period="${period}" aria-pressed="${selected}" title="第 ${period} 节，${counts[idx]} 间空闲">${period}<small>${counts[idx]}</small></button></th>`;
  }).join('')}</tr>`;

  const rows = entries.map(({room, state}) => {
    const meta = roomMetaByIndex[state.room];
    let cells = '';
    for (let i = 0; i < 13; i++) {
      const bit = 1 << i;
      const status = state.unknownMask & bit ? 'unknown' : state.occupiedMask & bit ? 'busy' : 'free';
      const label = status === 'free' ? '空闲' : status === 'busy' ? '占用' : '未知';
      cells += `<td class="matrix-cell ${status}${chosenMask & bit ? ' chosen' : ''}" title="第 ${i + 1} 节 ${label}"></td>`;
    }
    const escId = meta ? meta.escId : esc(room.id);
    const escName = meta ? meta.escName : esc(room.name);
    const sub = meta ? meta.matrixSub : `${esc(buildingLabel(room))} · ${floorLabel(floorOf(room))}${room.capacity == null ? '' : ` · ${esc(room.capacity)} 人`}`;
    return `<tr data-matrix-room="${escId}">
      <th scope="row"><button type="button" class="matrix-room" data-matrix-room="${escId}" aria-label="查看${escName}本周安排"><span>${escName}</span><small>${sub}</small></button></th>
      ${cells}
    </tr>`;
  }).join('');

  els.matrixWrap.innerHTML = `<div class="matrix-hint">${icon('spark')}${narrowViewportMedia.matches ? '左右滑动看 13 节；' : ''}点列头切换节次；点教室行看本周。</div><div class="matrix-scroll"><table class="matrix" aria-label="教室与节次日程表"><thead>${head}</thead><tbody>${rows}</tbody></table></div>`;
  matrixState = {
    signature,
    chosenMask,
    periodButtons: [...els.matrixWrap.querySelectorAll('.matrix-period')],
    tbody: els.matrixWrap.querySelector('.matrix tbody')
  };
}

function renderFloorStack(entries) {
  matrixState = null;
  lastCardState = null;
  lastBuildingsRenderKey = '';
  els.roomGrid.replaceChildren();
  els.matrixWrap.hidden = true;
  els.matrixWrap.replaceChildren();
  els.floorStack.hidden = false;
  els.loadMore.hidden = true;
  moreObserver.disconnect();

  const chosenMask = selectedPeriodMask();
  const signature = `${currentDay?.date || ''}|${chosenMask}|${entries.map(e => e.room.id).join(',')}`;
  if (floorStackState && floorStackState.signature === signature && els.floorStack.children.length > 0) {
    for (const slab of floorStackState.slabs) {
      const btn = slab.querySelector('.floor-slab-label');
      const active = btn?.dataset.stackFloor === currentFloor;
      slab.classList.toggle('is-active', active);
      btn?.setAttribute('aria-pressed', String(active));
    }
    return;
  }

  const groups = new Map();
  for (const entry of entries) {
    const meta = roomMetaByIndex[entry.state.room];
    const floor = meta ? meta.floor : floorOf(entry.room);
    const key = floor == null ? 'unknown' : String(floor);
    let list = groups.get(key);
    if (!list) { list = []; groups.set(key, list); }
    list.push(entry);
  }
  const order = [...groups.keys()].sort((a, b) => a === 'unknown' ? 1 : b === 'unknown' ? -1 : Number(b) - Number(a));
  els.floorStack.innerHTML = `<div class="floor-stack-head"><span>${icon('door')}楼层剖面</span><small>示意，非平面图</small></div>` + order.map((floor, index) => {
    const rooms = groups.get(floor).sort((a, b) => zhCollator.compare(a.room.name, b.room.name));
    let freeCount = 0;
    const buttonsHtml = rooms.map(({room, state}) => {
      const info = floorStackStatus(state, chosenMask);
      if (info.status === 'free') freeCount++;
      const meta = roomMetaByIndex[state.room];
      const escName = meta ? meta.escName : esc(room.name);
      const escId = meta ? meta.escId : esc(room.id);
      return `<button type="button" class="floor-room ${info.status}" data-room-id="${escId}" aria-label="${escName} ${info.label}，查看本周安排" title="${escName} · ${info.label}"><span>${escName}</span></button>`;
    }).join('');
    const active = currentFloor === floor;
    return `<section class="floor-slab${active ? ' is-active' : ''}" style="--floor:${index}">
      <button type="button" class="floor-slab-label" data-stack-floor="${floor}" aria-pressed="${active}">
        <strong${floor === 'unknown' ? ' class="is-unknown"' : ''}>${floor === 'unknown' ? '未标注' : `${floor}F`}</strong>
        <span>${freeCount}/${rooms.length} 空</span>
      </button>
      <div class="floor-slab-rooms">${buttonsHtml}</div>
    </section>`;
  }).join('');
  floorStackState = {
    signature,
    slabs: [...els.floorStack.querySelectorAll('.floor-slab')]
  };
}

function cancelPendingSearchTrack() {
  clearTimeout(searchTrackTimer);
  searchTrackTimer = 0;
  deferredSearchQuery = null;
}

function setPendingQueryTrigger(trigger) {
  cancelPendingSearchTrack();
  pendingQueryTrigger = trigger;
}

function emitQueryIfChanged(queryData) {
  const signature = JSON.stringify({
    view: queryData.view,
    date: queryData.date,
    campus: queryData.campus,
    building: queryData.building,
    floor: queryData.floor,
    minCapacity: queryData.minCapacity,
    type: queryData.type,
    periods: queryData.periods,
    search: queryData.search,
    resultKind: queryData.resultKind
  });
  if (signature === lastTrackedQuery) return;
  lastTrackedQuery = signature;
  analytics.track('query', queryData);
}

function flushPendingSearchTrack() {
  if (!searchTrackTimer || !deferredSearchQuery) return;
  const payload = deferredSearchQuery;
  cancelPendingSearchTrack();
  emitQueryIfChanged(payload);
}

function trackQuery(resultCount, resultKind) {
  const trigger = pendingQueryTrigger || 'auto';
  pendingQueryTrigger = '';
  const queryData = {
    view: viewMode,
    layout: resultsView,
    date: controls.date.value,
    campus: controls.campus.selectedOptions[0]?.textContent || '全部校区',
    building: controls.building.value ? buildingLabelFromKey(controls.building.value) : '全部教学楼',
    floor: currentFloor ? floorLabel(currentFloor === 'unknown' ? null : Number(currentFloor)) : '全部楼层',
    minCapacity: Number(controls.capacity.value) || 0,
    type: typeLabel(controls.type.value),
    periods: selectedPeriodList(),
    search: controls.search.value.trim(),
    resultCount,
    resultKind,
    trigger
  };
  // Debounce analytics during live search typing so UI renders stay immediate without per-keystroke beacon noise.
  if (trigger === 'search') {
    deferredSearchQuery = queryData;
    clearTimeout(searchTrackTimer);
    searchTrackTimer = setTimeout(() => {
      searchTrackTimer = 0;
      const pending = deferredSearchQuery;
      deferredSearchQuery = null;
      if (pending) emitQueryIfChanged(pending);
    }, 600);
    return;
  }
  cancelPendingSearchTrack();
  emitQueryIfChanged(queryData);
}

function renderRoomResults(entries, options, {instant = false} = {}) {
  matches = entries;
  visibleCount = 24;
  lastResultCount = entries.length;
  els.overviewGrid.hidden = true;
  els.overviewGrid.replaceChildren();
  els.resultsSection.setAttribute('aria-busy', 'false');
  els.resultsKicker.textContent = options.kicker;
  setSortLabel(options.sort);
  els.resultCount.textContent = options.countLabel;
  setResultsTitle(options.lead, {tail: Boolean(options.tail), tailText: options.tail || '空教室'});
  const canFloors = viewMode === 'room' && Boolean(controls.building.value);
  const canMatrix = canShowMatrix(entries.length);
  if (resultsView === 'floors' && !canFloors) resultsView = 'cards';
  if (resultsView === 'matrix' && !canMatrix) {
    resultsView = 'cards';
    announce('日程表最多显示 80 间；先选一栋楼或缩小筛选后再试。');
  }
  renderResultsViewSwitch({canFloors, canMatrix});
  if (!entries.length) {
    showState('empty', options.emptyTitle, options.emptyDescription, options.emptyAction, options.onEmptyAction);
    announce(`${prettyDate(controls.date.value)}，${options.emptyTitle}`);
    trackQuery(0, 'rooms');
    updateUrl();
    return;
  }
  els.statePanel.hidden = true;
  if (resultsView === 'matrix') renderMatrix(entries);
  else if (resultsView === 'floors') renderFloorStack(entries);
  else paintCards(false, instant);
  announce(`${prettyDate(controls.date.value)}，${options.kicker}，共 ${entries.length} 间`);
  trackQuery(entries.length, 'rooms');
  updateUrl();
}

function renderBuildingOverview(groups, {mode, instant = false}) {
  matches = [];
  resultsView = 'cards';
  els.resultsSection.setAttribute('aria-busy', 'false');
  els.resultsKicker.textContent = mode === 'time' ? '楼栋概览' : '教室浏览';
  setSortLabel('按楼栋浏览');
  els.resultCount.textContent = `${groups.length} 栋`;
  setResultsTitle(mode === 'time' ? '今天，哪里有空？' : '先从一栋楼开始', {tail: false});
  els.resultsViewSwitch.hidden = true;
  if (!groups.length) {
    const searching = Boolean(controls.search.value.trim());
    showState('empty', searching ? '没有楼栋匹配这个搜索' : '没有可浏览的楼栋',
      searching ? '换一个房号、楼栋或类型试试，也可以清除搜索。' : '试试切换校区，或重置筛选条件。',
      searching ? '清除搜索' : '重置筛选',
      () => {
        if (searching) {
          controls.search.value = '';
          analytics.track('ui_action', {action: 'clear_search', view: viewMode});
          setPendingQueryTrigger('clear_search');
          renderPeriodPicker();
          renderResults();
        }
        else resetFilters();
      });
    announce('没有匹配的楼栋');
    trackQuery(0, 'buildings');
    updateUrl();
    return;
  }
  els.statePanel.hidden = true;
  paintBuildings(groups, instant);
  announce(`${groups.length} 栋楼，${mode === 'time' ? '按今日空闲情况浏览' : '按楼栋浏览教室'}`);
  trackQuery(groups.length, 'buildings');
  updateUrl();
}

function renderResults({instant = false} = {}) {
  if (!catalog) return;
  syncDateLabels();
  updateViewChrome();
  if (loading || hadError || !currentDay) return;
  const base = baseFilters();
  const periods = selectedPeriodList();
  const hasPeriods = periods.length > 0;
  const building = controls.building.value;
  const label = building ? buildingLabelFromKey(building) : '';
  const searching = Boolean(controls.search.value.trim());

  if (viewMode === 'room') {
    if (!building) {
      const groups = overviewByBuilding(catalog.rooms, currentDay, {...base, building: '', floor: '', search: controls.search.value});
      renderBuildingOverview(groups, {mode: 'room', instant});
      return;
    }
    const stackView = resultsView === 'floors';
    const entries = browseRooms(catalog.rooms, currentDay, {...base, floor: stackView ? '' : base.floor, freeOnly: false});
    renderRoomResults(entries, {
      lead: stackView ? `${label} · 楼层剖面 ` : `${label} · `,
      tail: stackView ? null : '教室',
      countLabel: `${entries.length} 间`,
      kicker: stackView ? '楼层剖面' : '教室浏览',
      sort: stackView ? '按楼层浏览' : '按楼层和房号排序',
      emptyTitle: '这栋楼没有匹配的教室',
      emptyDescription: searching ? '换个房号、楼层或类型试试，也可以清除搜索。' : '试试清除容量或类型筛选，或换一栋楼。',
      emptyAction: '清除筛选', onEmptyAction: clearAdditional
    }, {instant});
    return;
  }

  if (!hasPeriods) {
    if (!building) {
      const groups = overviewByBuilding(catalog.rooms, currentDay, {...base, building: '', floor: '', search: controls.search.value});
      renderBuildingOverview(groups, {mode: 'time', instant});
      return;
    }
    const entries = browseRooms(catalog.rooms, currentDay, {...base, freeOnly: true})
      .sort((a, b) => b.longest.length - a.longest.length);
    renderRoomResults(entries, {
      lead: `${label} · 今日有空 `, tail: null, countLabel: `${entries.length} 间`,
      kicker: '楼栋空教室', sort: '按连续空闲排序',
      emptyTitle: '这栋楼今天没有记录到空闲',
      emptyDescription: '可以返回楼栋概览换一栋，或先选一个节次再试。',
      emptyAction: '返回楼栋', onEmptyAction: backToBuildings
    }, {instant});
    return;
  }

  const entries = selectRooms(catalog.rooms, currentDay, {...base, periods});
  renderRoomResults(entries, {
    lead: '找到 ', tail: '空教室', countLabel: `${entries.length} 间`,
    kicker: '查询结果', sort: '按连续空闲排序',
    emptyTitle: '这段时间，暂时没有匹配的教室',
    emptyDescription: '试试更换节次或校区，也可以清除教学楼、搜索、容量和类型条件。',
    emptyAction: '清除附加筛选', onEmptyAction: clearAdditional
  }, {instant});
}

async function loadSelectedDay() {
  if (!catalog) return;
  syncDateLabels();
  const date = controls.date.value;
  if (!dateInTerm(date, catalog.term)) {
    controls.date.reportValidity();
    currentDay = null; hadError = false; loading = false;
    els.resultCount.textContent = '';
    els.resultsSection.setAttribute('aria-busy', 'false');
    setResultsTitle('请选择学期内的日期', {tail: false});
    showState('empty', '日期不在当前学期内', `可查询 ${catalog.term.startDate} 至 ${catalog.term.endDate}。`);
    return;
  }
  const syncDay = catalog.loader.selectCached?.(date);
  if (syncDay) {
    currentDay = syncDay;
    loading = false;
    hadError = false;
    renderPeriodPicker();
    renderResults();
    return;
  }
  loading = true; hadError = false; currentDay = null;
  els.resultsSection.setAttribute('aria-busy', 'true');
  setResultsTitle('正在加载教室安排', {tail: false});
  els.resultCount.textContent = '';
  showState('loading', '正在加载教室安排', '稍等一下，你的专注空间马上就好。');
  try {
    const result = await catalog.loader.select(date);
    if (result.stale || controls.date.value !== date) return;
    currentDay = result.day;
    loading = false;
    renderPeriodPicker();
    renderResults();
  } catch (error) {
    if (controls.date.value !== date) return;
    loading = false; hadError = true;
    analytics.track('client_error', {stage: 'day_load', message: error?.message || String(error), date});
    els.resultsSection.setAttribute('aria-busy', 'false');
    setResultsTitle('暂时无法查询', {tail: false});
    showState('error', '教室安排没有加载成功', error.message, '重新加载数据', () => initialize());
    // A catalog mismatch requires fetching a fresh manifest, not repeatedly requesting an old version.
    announce('教室安排加载失败，请重新加载数据');
  }
}

function clearAdditional() {
  controls.building.value = '';
  currentFloor = '';
  controls.search.value = '';
  controls.capacity.value = '0';
  controls.type.value = '';
  analytics.track('ui_action', {action: 'clear_additional', view: viewMode, layout: resultsView});
  setPendingQueryTrigger('clear_additional');
  renderFloorTabs();
  renderPeriodPicker();
  renderResults();
}
function backToBuildings() {
  controls.building.value = '';
  currentFloor = '';
  analytics.track('ui_action', {action: 'back_to_buildings', target: els.backToBuildings.textContent.trim(), view: viewMode, layout: resultsView});
  setPendingQueryTrigger('back_to_buildings');
  renderFloorTabs();
  renderPeriodPicker();
  renderResults();
}
function resetFilters() {
  if (!catalog) return;
  controls.campus.value = '';
  updateBuildings();
  controls.building.value = ''; controls.search.value = ''; controls.capacity.value = '0'; controls.type.value = '';
  currentFloor = ''; selectedPeriods.clear();
  viewMode = 'time'; resultsView = 'cards';
  analytics.track('ui_action', {action: 'reset_filters', view: viewMode, layout: resultsView});
  setPendingQueryTrigger('reset_filters');
  renderFloorTabs();
  renderPeriodPicker();
  saveCampus();
  updateViewChrome();
  const defaultDate = initialDate(catalog.term).date;
  if (controls.date.value !== defaultDate) { controls.date.value = defaultDate; loadSelectedDay(); }
  else renderResults();
}
function setView(view, {track = true, source = 'click'} = {}) {
  const nextView = view === 'room' ? 'room' : 'time';
  if (nextView === viewMode) return;
  flushPendingSearchTrack();
  const from = viewMode;
  viewMode = nextView;
  if (viewMode === 'time' && resultsView === 'floors') resultsView = 'cards';
  updateViewChrome();
  syncDateLabels();
  if (track) analytics.track('view_mode', {view: viewMode, from, layout: resultsView, source});
  setPendingQueryTrigger('view_mode');
  updateUrl({push: true});
  renderResults();
}

function paintWeekBands() {
  const frame = els.dialogBody.querySelector('.week-frame');
  if (!frame) return;
  const rows = frame.querySelectorAll('.week-table tbody tr');
  const runs = selectedPeriodRuns();
  const oldBands = frame.querySelectorAll('.week-chosen-band');
  if (!rows.length || !runs.length) {
    for (const band of oldBands) band.remove();
    return;
  }
  const firstRow = rows[0], lastRow = rows[rows.length - 1];
  const frameRect = frame.getBoundingClientRect();
  const rects = [];
  for (let i = 0; i < runs.length; i++) {
    const [start, end] = runs[i];
    const firstCell = firstRow.cells[VISIBLE_PERIODS.indexOf(start) + 1];
    const lastCell = lastRow.cells[VISIBLE_PERIODS.indexOf(end) + 1];
    if (!firstCell || !lastCell) continue;
    const firstRect = firstCell.getBoundingClientRect();
    const lastRect = lastCell.getBoundingClientRect();
    rects.push({
      left: firstRect.left - frameRect.left,
      top: firstRect.top - frameRect.top,
      width: lastRect.right - firstRect.left,
      height: lastRect.bottom - firstRect.top
    });
  }
  for (let i = rects.length; i < oldBands.length; i++) oldBands[i].remove();
  let frag = null;
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    let band = oldBands[i];
    if (!band) {
      band = document.createElement('span');
      band.className = 'week-chosen-band';
      band.setAttribute('aria-hidden', 'true');
      if (!frag) frag = document.createDocumentFragment();
      frag.append(band);
    }
    band.style.left = `${r.left}px`;
    band.style.top = `${r.top}px`;
    band.style.width = `${r.width}px`;
    band.style.height = `${r.height}px`;
  }
  if (frag) frame.append(frag);
}
function refreshWeekBands() {
  weekBandObserver?.disconnect();
  weekBandObserver = null;
  const frame = els.dialogBody.querySelector('.week-frame');
  if (!frame) return;
  paintWeekBands();
  if (typeof ResizeObserver === 'function') {
    weekBandObserver = new ResizeObserver(paintWeekBands);
    weekBandObserver.observe(frame);
    const table = frame.querySelector('.week-table');
    if (table) weekBandObserver.observe(table);
  }
}

function buildWeekDataFromBundle(week, index, dates) {
  const position = week.rooms.indexOf(index);
  if (position < 0) throw new Error('教室不在周包目录中');
  const byDate = new Map();
  for (let i = 0; i < week.days.length; i++) {
    const {date, masks} = week.days[i];
    const [freeMask, occupiedMask, unknownMask] = masks[position];
    byDate.set(date, {freeMask, occupiedMask, unknownMask, freeIntervals: freeIntervals(freeMask)});
  }
  return dates.map(date => {
    const stateForDay = byDate.get(date);
    if (stateForDay) return {date, state: stateForDay};
    const inTerm = dateInTerm(date, catalog.term);
    return {date, unavailable: !inTerm, error: inTerm};
  });
}

function roomWeekMarkup(room, weekData) {
  const index = roomIndexById.get(room.id);
  const meta = roomMetaByIndex[index];
  const today = controls.date.value;
  const chosenMask = selectedPeriodMask();
  const rows = weekData.map(({date, day, state: itemState, unavailable, error}) => {
    const state = itemState || day?.rooms?.[index];
    const dInfo = getDateInfo(date);
    const dayName = WEEK_DAY_SHORT_NAMES[dInfo.weekdayIdx];
    let cells = '';
    for (let i = 0; i < 13; i++) {
      const bit = 1 << i;
      const status = !state ? 'none' : state.unknownMask & bit ? 'unknown' : state.occupiedMask & bit ? 'busy' : 'free';
      const statusText = status === 'none' ? '无数据' : status === 'free' ? '空闲' : status === 'busy' ? '占用' : '未知';
      const label = `${dayName} 第 ${i + 1} 节 ${statusText}`;
      cells += `<td class="week-cell ${status}${chosenMask & bit ? ' chosen' : ''}" title="${label}" aria-label="${label}"></td>`;
    }
    return `<tr class="${date === today ? 'today' : ''}">
      <th scope="row"><button type="button" class="week-day" data-week-date="${date}" title="在主页查看 ${dInfo.pretty}">${dayName}<small>${dInfo.short}${unavailable ? ' · 学期外' : error ? ' · 读取失败' : ''}</small></button></th>
      ${cells}
    </tr>`;
  }).join('');
  const todayEntry = weekData.find(item => item.date === today) || null;
  const todayState = todayEntry?.state || todayEntry?.day?.rooms?.[index];
  const intervals = todayState?.freeIntervals || [];
  const todaySummary = todayEntry?.error ? '今天的数据读取失败' : todayEntry?.unavailable ? '今天不在学期内' : intervals.length ? formatIntervals(intervals) : '今天没有整段空闲';
  const chosenCaption = chosenMask ? `描边标出你选择的${selectedPeriodText()}；` : '当前没有选择节次；';
  const todayInfo = getDateInfo(today);
  return `<div class="detail-top">
      <p class="dialog-location">${meta ? meta.escCampus : esc(room.campus)}<span class="location-slash">/</span>${meta ? meta.locationHtml : `${esc(buildingLabel(room))} · ${floorLabel(floorOf(room))}`}</p>
      <div class="room-meta"><span>${icon('people')}${meta ? meta.capHtml : (room.capacity == null ? '容量未注明' : `${esc(room.capacity)} 人`)}</span>${room.type ? `<span class="type-label">${esc(room.type)}</span>` : ''}</div>
    </div>
    <div class="detail-date"><strong>${todayInfo.pretty}</strong><span>第 ${teachingWeek(today, catalog.term)} 周</span></div>
    <div class="legend"><span><i></i>空闲</span><span><i class="busy"></i>占用</span><span><i class="unknown"></i>未知</span><span><i class="chosen"></i>所选</span></div>
    <div class="week-scroll">
      <div class="week-frame">
        <table class="week-table" aria-label="本周 13 节安排（第9节为空档）">
          <thead>
            <tr class="week-groups"><th aria-hidden="true"></th>${PERIOD_GROUPS.map(group => `<th colspan="${group.periods.length}">${group.label}</th>`).join('')}</tr>
            <tr class="week-periods"><th aria-hidden="true"></th>${VISIBLE_PERIODS.map(period => `<th${chosenMask & (1 << (period - 1)) ? ' class="chosen"' : ''}>${period}</th>`).join('')}</tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </div>
    <div class="week-summary">
      <strong>${todayInfo.pretty}</strong>
      <span>${todaySummary}</span>
    </div>
    <p class="detail-caption">${chosenCaption}点日期可在主页查看当天。</p>
    <p class="detail-note">排课快照不保证实际开放，未知节次不算空闲。第9节是非教学空档，有记录占用时仍按占用显示；数据不含钟点时间。</p>`;
}

async function openRoom(roomId, trigger, {fromUrl = false, source} = {}) {
  const room = roomById.get(roomId);
  if (!room) return;
  const index = roomIndexById.get(room.id);
  const state = currentDay?.rooms?.[index];
  if (!state) return;
  const meta = roomMetaByIndex[index];
  const detailSource = source || (fromUrl ? 'url' : resultsView === 'matrix' ? 'matrix' : resultsView === 'floors' ? 'floor_stack' : 'card');
  analytics.track('room_detail', {
    room: room.name,
    campus: room.campus,
    building: buildingLabel(room),
    floor: floorLabel(meta ? meta.floor : floorOf(room)),
    view: viewMode,
    layout: resultsView,
    source: detailSource,
    date: controls.date.value
  });
  roomCloser.cancel();
  detailTrigger = trigger;
  detailRoomId = room.id;
  activeRoomId = room.id;
  roomClosing = false;
  dialogToken++;
  const token = dialogToken;
  if (!fromUrl) updateUrl({push: true});
  els.dialogTitle.textContent = room.name;
  weekBandObserver?.disconnect();
  weekBandObserver = null;
  els.dialogBody.className = 'dialog-body';

  const dates = weekDates(controls.date.value);
  const cachedWeek = catalog.peekWeek?.(dates[0]);
  if (cachedWeek) {
    try {
      const weekData = buildWeekDataFromBundle(cachedWeek, index, dates);
      els.dialogBody.innerHTML = roomWeekMarkup(room, weekData);
      els.roomDialog.showModal();
      document.body.style.overflow = 'hidden';
      els.closeDialog.focus();
      refreshWeekBands();
      return;
    } catch {}
  }

  els.dialogBody.innerHTML = `<div class="detail-top"><p class="dialog-location">${meta ? meta.escCampus : esc(room.campus)}<span class="location-slash">/</span>${meta ? meta.locationHtml : `${esc(buildingLabel(room))} · ${floorLabel(floorOf(room))}`}</p><div class="room-meta"><span>${icon('people')}${meta ? meta.capHtml : (room.capacity == null ? '容量未注明' : `${esc(room.capacity)} 人`)}</span>${room.type ? `<span class="type-label">${esc(room.type)}</span>` : ''}</div></div><div class="week-loading"><span class="spinner" aria-hidden="true"></span><p>正在加载本周 7 天安排…</p></div>`;
  els.roomDialog.showModal();
  document.body.style.overflow = 'hidden';
  els.closeDialog.focus();

  let weekData = null;
  try {
    const week = await catalog.loadWeek(dates[0]);
    weekData = buildWeekDataFromBundle(week, index, dates);
  } catch (error) {
    weekData = await Promise.all(dates.map(async date => {
      if (!dateInTerm(date, catalog.term)) return {date, unavailable: true};
      try { return {date, day: await catalog.loader.load(date)}; }
      catch { return {date, error: true}; }
    }));
    analytics.track('client_error', {
      stage: 'week_fallback',
      message: error?.message || String(error),
      date: controls.date.value,
      fallbackOk: weekData.every(day => !day.error)
    });
  }
  if (token !== dialogToken || !els.roomDialog.open) return;
  els.dialogBody.innerHTML = roomWeekMarkup(room, weekData);
  refreshWeekBands();
}

async function initialize() {
  const previous = catalog ? {...baseFilters(), periods: selectedPeriodList(), date: controls.date.value, view: viewMode, layout: resultsView} : null;
  const useUrl = !previous;
  const hasUrlParams = useUrl && new URLSearchParams(location.search).toString() !== '';
  catalog = null; currentDay = null; loading = true; hadError = false;
  lastChromeKey = ''; lastDateSyncKey = ''; lastSummaryText = ''; lastNowKey = '';
  lastFloorBuildingKey = ''; lastFloorSelection = null; matrixState = null; floorStackState = null;
  lastCardState = null; lastBuildingsRenderKey = '';
  els.filters.disabled = true;
  els.resultsSection.setAttribute('aria-busy', 'true');
  showState('loading', '正在加载教室安排', '稍等一下，你的专注空间马上就好。');
  try {
    const requestedDate = useUrl ? initialUrlState.date : previous.date;
    catalog = await loadCatalog({requestedDate});
    rebuildCatalogIndexes();
    const {term, candidates, coverage} = catalog;
    const campuses = [...new Map(candidates.map(r => [r.campusCode, r.campus]))].sort(([a], [b]) => a.localeCompare(b));
    controls.campus.replaceChildren(new Option('全部校区', ''), ...campuses.map(([value, label]) => new Option(label, value)));
    let saved = ''; try { saved = localStorage.getItem('roomgap-campus') || ''; } catch {}
    const requestedCampus = useUrl ? initialUrlState.campus : previous.campus;
    const requestedBuilding = useUrl ? initialUrlState.building : previous.building;
    const requestedFloor = useUrl ? initialUrlState.floor : previous.floor;
    const requestedSearch = useUrl ? initialUrlState.search : previous.search;
    const requestedType = useUrl ? initialUrlState.type : previous.type;
    const requestedPeriods = useUrl ? initialUrlState.periods : previous.periods;
    const requestedCapacity = useUrl ? initialUrlState.capacity : String(previous.minCapacity || 0);
    viewMode = useUrl ? initialUrlState.mode : previous.view;
    resultsView = useUrl ? initialUrlState.layout : previous.layout;
    if (useUrl && hasUrlParams) controls.campus.value = campuses.some(([code]) => code === requestedCampus) ? requestedCampus : '';
    else if (!useUrl && campuses.some(([code]) => code === requestedCampus)) controls.campus.value = requestedCampus;
    else if (!hasUrlParams && campuses.some(([code]) => code === saved)) controls.campus.value = saved;
    updateBuildings();
    controls.building.value = [...controls.building.options].some(option => option.value === requestedBuilding) ? requestedBuilding : '';
    renderTypeOptions();
    controls.type.value = [...controls.type.options].some(option => option.value === requestedType) ? requestedType : '';
    selectedPeriods = sanitizePeriods(requestedPeriods || []);
    currentFloor = requestedFloor || '';
    if (useUrl && initialUrlState.room) activeRoomId = initialUrlState.room;
    controls.search.value = requestedSearch || '';
    controls.capacity.value = [...controls.capacity.options].some(option => option.value === requestedCapacity) ? requestedCapacity : '0';
    controls.date.min = term.startDate; controls.date.max = term.endDate;
    const initial = initialDate(term);
    controls.date.value = dateInTerm(requestedDate, term) ? requestedDate : initial.date;
    els.rangeNotice.hidden = !initial.outsideTerm;
    els.rangeNotice.textContent = `今天不在已收录学期内，当前展示本学期安排。可查询 ${term.startDate} 至 ${term.endDate}。`;
    renderFloorTabs();
    renderPeriodPicker();
    renderBellSchedule();
    els.candidateCount.textContent = candidates.length;
    els.campusCount.textContent = campuses.length;
    els.syncLabel.textContent = '数据已同步';
    els.termRange.textContent = `${term.startDate.replaceAll('-', '.')} — ${term.endDate.replaceAll('-', '.')}`;
    const captured = new Intl.DateTimeFormat('zh-CN', {timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'}).format(new Date(coverage.lastCapture));
    els.dataMeta.textContent = `数据快照采集于 ${captured}（北京时间）`;
    els.filters.disabled = false;
    updateViewChrome();
    setPendingQueryTrigger('init');
    await loadSelectedDay();
    const requestedRoom = useUrl ? initialUrlState.room : activeRoomId;
    if (requestedRoom && roomById.has(requestedRoom)) await openRoom(requestedRoom, null, {fromUrl: true});
    else activeRoomId = null;
    if (!requestedRoom && els.roomDialog.open) els.roomDialog.close();
    updateUrl();
  } catch (error) {
    catalog = null; loading = false; hadError = true;
    analytics.track('client_error', {stage: 'catalog_load', message: error?.message || String(error)});
    els.syncLabel.textContent = '数据未加载';
    els.resultsSection.setAttribute('aria-busy', 'false');
    setResultsTitle('暂时无法查询', {tail: false}); els.resultCount.textContent = '';
    els.selectionSummary.textContent = '数据加载完成后即可查询';
    showState('error', '教室数据没有加载成功', error.message, '重试', () => initialize());
    announce('教室数据加载失败，请重试');
  }
}

els.queryForm.addEventListener('submit', event => {
  event.preventDefault();
  flushPendingSearchTrack();
  setPendingQueryTrigger('form_submit');
  renderResults();
  analytics.track('ui_action', {action: 'form_submit', view: viewMode, layout: resultsView, count: matches.length});
  els.resultsSection.scrollIntoView({behavior: reducedMotionMedia.matches ? 'auto' : 'smooth', block: 'start'});
});
els.viewTime.addEventListener('click', () => setView('time'));
els.viewRoom.addEventListener('click', () => setView('room'));
els.resultsViewSwitch.addEventListener('click', event => {
  const button = event.target.closest('button[data-results-view]');
  if (button) setResultsView(button.dataset.resultsView);
});
for (const [button, other] of [[els.viewTime, els.viewRoom], [els.viewRoom, els.viewTime]]) {
  button.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    setView(other === els.viewTime ? 'time' : 'room', {source: 'keyboard'});
    other.focus();
  });
}
els.themeSwitcher.addEventListener('click', event => {
  const button = event.target.closest('button[data-theme]');
  if (!button) return;
  const theme = button.dataset.theme;
  const resolved = applyTheme(theme);
  analytics.track('theme_change', {theme, resolved, source: 'click'});
});
els.themeSwitcher.addEventListener('keydown', event => {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const current = themeOptionEls.indexOf(document.activeElement);
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? themeOptionEls.length - 1 : (current + (event.key === 'ArrowRight' ? 1 : -1) + themeOptionEls.length) % themeOptionEls.length;
  const theme = themeOptionEls[next].dataset.theme;
  const resolved = applyTheme(theme);
  themeOptionEls[next].focus();
  analytics.track('theme_change', {theme, resolved, source: 'keyboard'});
});
const systemThemeChanged = () => { if (themePreference === 'system') applyTheme('system', {persist: false}); };
if (themeMedia.addEventListener) themeMedia.addEventListener('change', systemThemeChanged); else themeMedia.addListener(systemThemeChanged);
function openNativeDatePicker(event) {
  if (event.type === 'keydown') {
    if (!['Enter', ' '].includes(event.key)) return;
    event.preventDefault();
  }
  if (typeof controls.date.showPicker !== 'function') return;
  try { controls.date.showPicker(); } catch {}
}
controls.date.addEventListener('click', openNativeDatePicker);
controls.date.addEventListener('keydown', openNativeDatePicker);
function stepToDate(targetDate, direction) {
  controls.date.value = targetDate;
  analytics.track('ui_action', {action: 'date_step', target: direction, detail: targetDate, view: viewMode, layout: resultsView});
  setPendingQueryTrigger('date_step');
  loadSelectedDay();
}
controls.date.addEventListener('change', () => {
  analytics.track('ui_action', {action: 'date_pick', detail: controls.date.value, view: viewMode, layout: resultsView});
  setPendingQueryTrigger('date_pick');
  loadSelectedDay();
});
controls.campus.addEventListener('change', () => {
  updateBuildings(); saveCampus(); currentFloor = '';
  setPendingQueryTrigger('campus');
  renderFloorTabs(); renderPeriodPicker(); renderResults();
});
controls.building.addEventListener('change', () => {
  currentFloor = '';
  setPendingQueryTrigger('building');
  renderFloorTabs(); renderPeriodPicker(); renderResults();
});
els.floorTabs.addEventListener('click', event => {
  const button = event.target.closest('button[data-floor]');
  if (!button) return;
  currentFloor = button.dataset.floor;
  analytics.track('ui_action', {
    action: 'floor_tab',
    detail: button.textContent.trim(),
    value: currentFloor || 'all',
    view: viewMode,
    layout: resultsView
  });
  setPendingQueryTrigger('floor_tab');
  renderFloorTabs();
  renderPeriodPicker();
  renderResults({instant: true});
});
els.backToBuildings.addEventListener('click', backToBuildings);
els.periodPicker.addEventListener('click', event => {
  const button = event.target.closest('button[data-period]'); if (!button) return;
  togglePeriod(Number(button.dataset.period));
});
els.periodPresets.addEventListener('click', event => {
  const button = event.target.closest('button[data-periods]'); if (!button) return;
  selectedPeriods = sanitizePeriods(button.dataset.periods ? button.dataset.periods.split(',').map(Number) : []);
  const clearing = !button.dataset.periods;
  analytics.track('ui_action', {
    action: clearing ? 'period_clear' : 'period_preset',
    detail: button.textContent.trim(),
    value: button.dataset.periods || '',
    view: viewMode,
    layout: resultsView,
    count: selectedPeriods.size
  });
  setPendingQueryTrigger(clearing ? 'period_clear' : 'period_preset');
  renderPeriodPicker(); renderResults({instant: true});
});
controls.capacity.addEventListener('change', () => { setPendingQueryTrigger('capacity'); renderPeriodPicker(); renderResults({instant: true}); });
controls.type.addEventListener('change', () => { setPendingQueryTrigger('type'); renderPeriodPicker(); renderResults({instant: true}); });
controls.search.addEventListener('input', () => { setPendingQueryTrigger('search'); renderPeriodPicker(); renderResults({instant: true}); });
controls.search.addEventListener('blur', flushPendingSearchTrack);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushPendingSearchTrack(); });
els.previousDay.onclick = () => stepToDate(moveDate(controls.date.value, -1), 'previous');
els.nextDay.onclick = () => stepToDate(moveDate(controls.date.value, 1), 'next');
els.today.onclick = () => stepToDate(beijingDate(), 'today');
els.resetFilters.onclick = resetFilters;
els.roomGrid.addEventListener('click', event => { const trigger = event.target.closest('button[data-room-id]'); if (trigger) openRoom(trigger.dataset.roomId, trigger, {source: 'card'}); });
els.matrixWrap.addEventListener('click', event => {
  const periodButton = event.target.closest('button[data-matrix-period]');
  if (periodButton) { togglePeriod(Number(periodButton.dataset.matrixPeriod), {fromMatrix: true}); return; }
  const row = event.target.closest('tr[data-matrix-room]');
  if (row) openRoom(row.dataset.matrixRoom, row.querySelector('button[data-matrix-room]') || row, {source: 'matrix'});
});
els.floorStack.addEventListener('click', event => {
  const roomButton = event.target.closest('button[data-room-id]');
  if (roomButton) { openRoom(roomButton.dataset.roomId, roomButton, {source: 'floor_stack'}); return; }
  const floorButton = event.target.closest('button[data-stack-floor]');
  if (floorButton) {
    currentFloor = floorButton.dataset.stackFloor;
    analytics.track('ui_action', {
      action: 'floor_slab',
      detail: currentFloor === 'unknown' ? '未标注' : `${currentFloor}F`,
      value: currentFloor,
      view: viewMode,
      layout: resultsView
    });
    setPendingQueryTrigger('floor_slab');
    renderFloorTabs(); renderPeriodPicker(); renderResults({instant: true});
    els.floorStack.querySelector(`.floor-slab-label[data-stack-floor="${CSS.escape(currentFloor)}"]`)?.focus({preventScroll: true});
  }
});
els.nowAction.addEventListener('click', async () => {
  if (!nowBlock || !catalog) return;
  const targetDate = beijingDate();
  analytics.track('now_period', {periods: nowBlock.periods, block: nowBlock.label, verified: BELL_SCHEDULE.verified, date: targetDate});
  controls.date.value = targetDate;
  viewMode = 'time'; resultsView = 'cards';
  selectedPeriods = new Set(nowBlock.periods);
  setPendingQueryTrigger('now_period');
  updateViewChrome(); renderPeriodPicker(); updateUrl({push: true});
  if (currentDay?.date !== controls.date.value) await loadSelectedDay();
  else renderResults();
  els.resultsSection.scrollIntoView({behavior: reducedMotionMedia.matches ? 'auto' : 'smooth', block: 'start'});
});
els.overviewGrid.addEventListener('click', event => {
  const button = event.target.closest('button[data-building]');
  if (!button) return;
  controls.building.value = button.dataset.building;
  currentFloor = '';
  setPendingQueryTrigger('building_card');
  renderFloorTabs();
  renderPeriodPicker();
  renderResults();
});
els.dialogBody.addEventListener('click', event => {
  const button = event.target.closest('button[data-week-date]');
  if (!button) return;
  const date = button.dataset.weekDate;
  if (!dateInTerm(date, catalog.term)) return;
  analytics.track('ui_action', {
    action: 'week_date_jump',
    detail: date,
    target: activeRoomId ? (roomById.get(activeRoomId)?.name || '') : '',
    view: viewMode,
    layout: resultsView
  });
  setPendingQueryTrigger('week_date_jump');
  controls.date.value = date;
  els.roomDialog.close();
  loadSelectedDay();
});
els.closeDialog.onclick = () => roomCloser.close();
els.roomDialog.addEventListener('click', event => { if (event.target === els.roomDialog) { const rect = els.roomDialog.getBoundingClientRect(); if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) roomCloser.close(); } });
els.roomDialog.addEventListener('cancel', event => { event.preventDefault(); roomCloser.close(); });
els.roomDialog.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); roomCloser.close(); } });
els.roomDialog.addEventListener('animationend', event => { if (event.target === els.roomDialog && !els.roomDialog.classList.contains('is-closing')) paintWeekBands(); });
els.roomDialog.addEventListener('close', () => {
  roomCloser.cancel();
  dialogToken++;
  weekBandObserver?.disconnect();
  weekBandObserver = null;
  activeRoomId = null;
  roomClosing = false;
  document.body.style.overflow = '';
  const focusTarget = detailRoomId ? document.querySelector(`[data-room-id="${CSS.escape(detailRoomId)}"], [data-matrix-room="${CSS.escape(detailRoomId)}"]`) : detailTrigger;
  const fallback = viewMode === 'room' ? els.viewRoom : els.viewTime;
  (focusTarget || fallback).focus({preventScroll: true});
  setTimeout(() => {
    if (focusTarget?.isConnected) focusTarget.focus({preventScroll: true});
    else if (fallback?.isConnected) fallback.focus({preventScroll: true});
  }, 0);
  detailTrigger = null;
  detailRoomId = null;
  if (!applyingUrl && new URLSearchParams(location.search).has('room')) updateUrl();
});

let authorCopyTimer;
const authorCloser = createDialogCloser(els.authorDialog, {fallbackMs: 190});
els.authorTrigger.onclick = () => {
  authorCloser.cancel();
  authorTrigger = document.activeElement;
  clearTimeout(authorCopyTimer);
  els.authorCopyStatus.textContent = '';
  analytics.track('ui_action', {action: 'author_open', view: viewMode});
  els.authorDialog.showModal();
  document.body.style.overflow = 'hidden';
  els.closeAuthorDialog.focus();
};
els.copyQq.onclick = async () => {
  try {
    await navigator.clipboard.writeText('2675943788');
    analytics.track('ui_action', {action: 'copy_qq', detail: 'success'});
    els.authorCopyStatus.textContent = '已复制到剪贴板';
    els.copyQq.dataset.copied = 'true';
    clearTimeout(authorCopyTimer);
    authorCopyTimer = setTimeout(() => { els.authorCopyStatus.textContent = ''; delete els.copyQq.dataset.copied; }, 2400);
  } catch {
    analytics.track('ui_action', {action: 'copy_qq', detail: 'failed'});
    els.authorCopyStatus.textContent = '复制失败，请重试';
  }
};
els.closeAuthorDialog.onclick = () => authorCloser.close();
els.authorDialog.addEventListener('click', event => {
  const contactLink = event.target.closest('.author-link[href]');
  if (contactLink) {
    analytics.track('ui_action', {action: 'contact_click', detail: contactLink.getAttribute('aria-label') || contactLink.title || 'link'});
    return;
  }
  if (event.target !== els.authorDialog) return;
  const rect = els.authorDialog.getBoundingClientRect();
  if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) authorCloser.close();
});
els.authorDialog.addEventListener('cancel', event => { event.preventDefault(); authorCloser.close(); });
els.authorDialog.addEventListener('close', () => { authorCloser.cancel(); clearTimeout(authorCopyTimer); els.authorCopyStatus.textContent = ''; delete els.copyQq.dataset.copied; document.body.style.overflow = ''; authorTrigger?.focus(); });

const bellCloser = createDialogCloser(els.bellDialog, {fallbackMs: 190});
let bellCloseMethod = '';
function closeBell(method) {
  bellCloseMethod = method;
  bellCloser.close();
}
els.bellTrigger.onclick = () => {
  bellCloser.cancel();
  bellCloseMethod = '';
  bellTrigger = document.activeElement;
  analytics.track('bell_dialog', {action: 'open', view: viewMode});
  els.bellDialog.showModal();
  document.body.style.overflow = 'hidden';
  els.closeBellDialog.focus();
};
els.closeBellDialog.onclick = () => closeBell('button');
els.bellDialog.addEventListener('click', event => {
  if (event.target !== els.bellDialog) return;
  const rect = els.bellDialog.getBoundingClientRect();
  if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) closeBell('backdrop');
});
els.bellDialog.addEventListener('cancel', event => { event.preventDefault(); closeBell('escape'); });
els.bellDialog.addEventListener('close', () => {
  bellCloser.cancel();
  analytics.track('bell_dialog', {action: 'close', view: viewMode, closeMethod: bellCloseMethod || 'other'});
  bellCloseMethod = '';
  document.body.style.overflow = '';
  bellTrigger?.focus();
});

let scrollUpdatePending = false;
let cachedViewportHeight = window.innerHeight;
let lastScrolled = null;
let lastBackTopVisible = null;
window.addEventListener('resize', () => { cachedViewportHeight = window.innerHeight; }, {passive: true});
function updateBackToTop() {
  scrollUpdatePending = false;
  const y = window.scrollY;
  const scrolled = y > 12;
  if (scrolled !== lastScrolled) {
    lastScrolled = scrolled;
    document.documentElement.classList.toggle('is-scrolled', scrolled);
  }
  const visible = y > Math.min(480, cachedViewportHeight * .65);
  if (visible !== lastBackTopVisible) {
    lastBackTopVisible = visible;
    els.backToTop.dataset.visible = String(visible);
    els.backToTop.setAttribute('aria-hidden', String(!visible));
    els.backToTop.tabIndex = visible ? 0 : -1;
  }
}
window.addEventListener('scroll', () => {
  if (scrollUpdatePending) return;
  scrollUpdatePending = true;
  requestAnimationFrame(() => { updateBackToTop(); releaseLoadMoreAfterNote(); });
}, {passive: true});
const scrollToTop = () => window.scrollTo({top: 0, behavior: reducedMotionMedia.matches ? 'auto' : 'smooth'});
function handleBackToTop(target) {
  scrollToTop();
  analytics.track('ui_action', {action: 'back_to_top', target, view: viewMode});
}
els.backToTop.addEventListener('click', () => handleBackToTop('floating'));
els.footerTop.addEventListener('click', () => handleBackToTop('footer'));
window.addEventListener('popstate', () => {
  if (!catalog) return;
  applyUrlState(parseUrlState()).catch(error => {
    analytics.track('client_error', {stage: 'url_restore', message: error?.message || String(error)});
    showState('error', '页面状态恢复失败', error.message, '重新加载数据', () => initialize());
  });
});
setInterval(renderNow, 30000);
updateBackToTop();
applyTheme(themePreference, {persist: false});
initialize();
