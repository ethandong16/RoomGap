import {freeIntervals, FULL_DAY_MASK} from './semester-model.mjs';

export const candidateKinds = new Set(['classroom', 'unspecified']);
const collator = new Intl.Collator('zh-CN', {numeric: true});
const BEIJING_DATE_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit'
});
const FLOOR_UNKNOWN_BUILDINGS = new Set(['9-', '阶梯']);
const CJK_DIGITS = {'一':1,'二':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9,'十':10};

const intervalsByMask = new Array(FULL_DAY_MASK + 1);
const longestByMask = new Array(FULL_DAY_MASK + 1);

function intervalsForMask(mask) {
  let cached = intervalsByMask[mask];
  if (cached === undefined) {
    cached = freeIntervals(mask);
    intervalsByMask[mask] = cached;
  }
  return cached;
}

function longestForMask(mask, intervals) {
  let cached = longestByMask[mask];
  if (cached !== undefined) return cached;
  let bestStart = 0, bestEnd = 0, bestLen = 0;
  for (let i = 0; i < intervals.length; i++) {
    const pair = intervals[i];
    const len = pair[1] - pair[0] + 1;
    if (len > bestLen) {
      bestLen = len;
      bestStart = pair[0];
      bestEnd = pair[1];
    }
  }
  cached = {start: bestStart, end: bestEnd, length: bestLen};
  longestByMask[mask] = cached;
  return cached;
}

function parseUtcDateMs(date) {
  if (typeof date !== 'string' || date.length !== 10 || date[4] !== '-' || date[7] !== '-') return NaN;
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day) || month < 1 || month > 12 || day < 1 || day > 31) return NaN;
  const ms = Date.UTC(year, month - 1, day);
  const dt = new Date(ms);
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) return NaN;
  return ms;
}

export function beijingDate(now = new Date()) {
  return BEIJING_DATE_FORMATTER.format(now);
}

export function moveDate(date, offset) {
  const ms = parseUtcDateMs(date);
  if (!Number.isFinite(ms)) return new Date(Date.parse(`${date}T00:00:00Z`) + offset * 86400000).toISOString().slice(0, 10);
  return new Date(ms + offset * 86400000).toISOString().slice(0, 10);
}

export function dateInTerm(date, term) {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= term.startDate && date <= term.endDate && Number.isFinite(parseUtcDateMs(date));
}

export function initialDate(term, now = new Date()) {
  const today = beijingDate(now);
  const inTerm = dateInTerm(today, term);
  return {date: inTerm ? today : term.startDate, outsideTerm: !inTerm};
}

export function teachingWeek(date, term) {
  const dateMs = parseUtcDateMs(date);
  const startMs = parseUtcDateMs(term.startDate);
  const diff = Number.isFinite(dateMs) && Number.isFinite(startMs)
    ? dateMs - startMs
    : Date.parse(`${date}T00:00:00Z`) - Date.parse(`${term.startDate}T00:00:00Z`);
  return Math.floor(diff / (7 * 86400000)) + 1;
}

export function buildingKey(room) { return `${room.campusCode}/${room.buildingCode}`; }
export function roomTitle(room) { return `${room.campus} · ${room.building || room.buildingCode} · ${room.name}`; }
export function compareRooms(a, b) {
  return collator.compare(a.campus, b.campus) || collator.compare(a.building || a.buildingCode, b.building || b.buildingCode) || collator.compare(a.name, b.name) || collator.compare(a.id, b.id);
}

// Display helpers. The school catalog has no floor field, so floor is derived from
// the room number only when the name follows the common 3-digit convention.
export function buildingLabel(roomOrName) {
  const raw = typeof roomOrName === 'string' ? roomOrName : (roomOrName?.building || roomOrName?.buildingCode || '');
  const text = String(raw).trim();
  const numbered = text.match(/^(\d+)-$/);
  if (numbered) return `${numbered[1]}号楼`;
  if (/^[A-Z]$/i.test(text)) return `${text.toUpperCase()}楼`;
  return text;
}

export function floorOf(room) {
  const building = String(room?.building || '');
  if (FLOOR_UNKNOWN_BUILDINGS.has(building)) return null;
  const name = normalizeText(room?.name);
  // 1008-style four-digit names are ambiguous (1F-008 vs 10F-08); keep them unknown.
  if (/^\d{4,}/.test(name)) return null;
  const match = name.match(/^(\d)\d{2}/);
  if (!match) return null;
  const floor = Number(match[1]);
  return floor >= 1 && floor <= 9 ? floor : null;
}

export function floorLabel(floor) { return floor == null ? '未标注' : `${floor}F`; }

export function normalizeText(value) {
  return String(value ?? '')
    .replace(/[０-９Ａ-Ｚａ-ｚ]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
    .replace(/[（]/g, '(')
    .replace(/[）]/g, ')')
    .replace(/\(\s*d\s*\)/gi, '')
    .replace(/\s+/g, '')
    .toLowerCase();
}

function chineseNumber(text) {
  if (!text) return null;
  if (text === '十') return 10;
  if (text.startsWith('十')) return 10 + (CJK_DIGITS[text[1]] || 0);
  if (text.includes('十')) {
    const [tens, ones] = text.split('十');
    return (CJK_DIGITS[tens] || 0) * 10 + (CJK_DIGITS[ones] || 0);
  }
  return CJK_DIGITS[text] ?? null;
}

export function parseFloorQuery(value) {
  const text = normalizeText(value);
  const arabic = text.match(/^(\d{1,2})(?:楼|f|层)$/);
  if (arabic) return Number(arabic[1]);
  const cjk = text.match(/^([一二三四五六七八九十]+)(?:楼|层)$/);
  return cjk ? chineseNumber(cjk[1]) : null;
}

function scoreMeta(meta, needle, floorQuery) {
  if (!needle) return 0;
  if (floorQuery != null) return meta.floor === floorQuery ? 0 : -1;
  if (meta.normName === needle) return 0;
  if (meta.normName.startsWith(needle)) return 1;
  if (meta.normName.includes(needle)) return 2;
  if (meta.normBLabel.includes(needle) || meta.normBRaw.includes(needle)) return 3;
  if (meta.normFloor.includes(needle)) return 4;
  if (meta.normType.includes(needle)) return 5;
  if (meta.normCampus.includes(needle)) return 6;
  return -1;
}

// Exact room numbers rank above prefix matches, building aliases and types.
export function searchScore(room, value) {
  const needle = normalizeText(value);
  if (!needle) return 0;
  const floorQuery = parseFloorQuery(needle);
  if (floorQuery != null) return floorOf(room) === floorQuery ? 0 : -1;
  const name = normalizeText(room.name);
  const building = normalizeText(buildingLabel(room));
  const rawBuilding = normalizeText(room.building || room.buildingCode);
  const type = normalizeText(room.type || '');
  const floor = normalizeText(floorLabel(floorOf(room)));
  const campus = normalizeText(room.campus || '');
  if (name === needle) return 0;
  if (name.startsWith(needle)) return 1;
  if (name.includes(needle)) return 2;
  if (building.includes(needle) || rawBuilding.includes(needle)) return 3;
  if (floor.includes(needle)) return 4;
  if (type.includes(needle)) return 5;
  if (campus.includes(needle)) return 6;
  return -1;
}

export function formatInterval([start, end]) {
  return start === end ? `第 ${start} 节` : `第 ${start}–${end} 节`;
}

export function formatIntervals(intervals) {
  const len = intervals.length;
  if (!len) return '今天没有整段空闲';
  if (len === 1) {
    const [a, b] = intervals[0];
    return a === b ? `第 ${a} 节` : `第 ${a}–${b} 节`;
  }
  let out = '';
  for (let i = 0; i < len; i++) {
    const [a, b] = intervals[i];
    if (i > 0) out += '、';
    out += a === b ? `第 ${a} 节` : `第 ${a}–${b} 节`;
  }
  return out;
}

export function longestFreeInterval(state) {
  const intervals = state.freeIntervals || intervalsForMask(state.freeMask);
  return state.freeIntervals
    ? intervals.reduce((best, [start, end]) => {
        const length = end - start + 1;
        return length > best.length ? {start, end, length} : best;
      }, {start: 0, end: 0, length: 0})
    : longestForMask(state.freeMask, intervals);
}

const catalogCache = new WeakMap();
const dayCache = new WeakMap();

function prepareCatalog(rooms) {
  const cached = catalogCache.get(rooms);
  if (cached && cached.length === rooms.length && cached.first === rooms[0] && cached.last === rooms[rooms.length - 1]) {
    return cached;
  }
  const eligibleMetas = [];
  for (let i = 0; i < rooms.length; i++) {
    const room = rooms[i];
    if (!room || room.candidateEligible === false || !candidateKinds.has(room.resourceKind)) continue;
    const bLabel = buildingLabel(room);
    const floor = floorOf(room);
    const fLabel = floorLabel(floor);
    const type = room.type || '';
    const campus = room.campus || '';
    eligibleMetas.push({
      index: i,
      room,
      campusCode: room.campusCode,
      campus,
      bKey: `${room.campusCode}/${room.buildingCode}`,
      bLabel,
      floor,
      floorSort: floor ?? 99,
      fLabel,
      type,
      cap: Number.isFinite(room.capacity) ? room.capacity : -1,
      normName: normalizeText(room.name),
      normBLabel: normalizeText(bLabel),
      normBRaw: normalizeText(room.building || room.buildingCode),
      normType: normalizeText(type),
      normFloor: normalizeText(fLabel),
      normCampus: normalizeText(campus),
      compareRank: 0,
      browseRank: 0,
      buildingRank: 0
    });
  }
  const byCompareOrder = eligibleMetas.slice().sort((a, b) => compareRooms(a.room, b.room));
  for (let i = 0; i < byCompareOrder.length; i++) byCompareOrder[i].compareRank = i;

  const byBrowseOrder = eligibleMetas.slice().sort((a, b) =>
    collator.compare(a.campus, b.campus)
    || collator.compare(a.bLabel, b.bLabel)
    || a.floorSort - b.floorSort
    || collator.compare(a.room.name, b.room.name)
    || collator.compare(a.room.id, b.room.id)
  );
  for (let i = 0; i < byBrowseOrder.length; i++) byBrowseOrder[i].browseRank = i;

  const buildingList = [];
  const seenBuildings = new Set();
  for (let i = 0; i < byBrowseOrder.length; i++) {
    const m = byBrowseOrder[i];
    if (!seenBuildings.has(m.bKey)) {
      seenBuildings.add(m.bKey);
      buildingList.push({key: m.bKey, campus: m.campus, label: m.bLabel});
    }
  }
  buildingList.sort((a, b) => collator.compare(a.campus, b.campus) || collator.compare(a.label, b.label));
  const buildingRankMap = new Map();
  for (let i = 0; i < buildingList.length; i++) buildingRankMap.set(buildingList[i].key, i);
  for (let i = 0; i < byBrowseOrder.length; i++) {
    byBrowseOrder[i].buildingRank = buildingRankMap.get(byBrowseOrder[i].bKey);
  }

  const prepared = {
    length: rooms.length,
    first: rooms[0],
    last: rooms[rooms.length - 1],
    eligibleMetas,
    byCompareOrder,
    byBrowseOrder,
    buildingCount: buildingList.length
  };
  catalogCache.set(rooms, prepared);
  return prepared;
}

function prepareDay(day, roomCount) {
  const cached = dayCache.get(day);
  if (cached && cached.roomCount === roomCount && cached.len === day.rooms.length && cached.first === day.rooms[0]) {
    return cached;
  }
  const list = day.rooms;
  const states = new Array(roomCount);
  const intervals = new Array(roomCount);
  const longest = new Array(roomCount);
  for (let i = 0; i < list.length; i++) {
    const state = list[i];
    const r = state.room;
    if (r >= 0 && r < roomCount) {
      states[r] = state;
      const iv = state.freeIntervals || intervalsForMask(state.freeMask);
      intervals[r] = iv;
      longest[r] = state.freeIntervals ? longestFreeInterval(state) : longestForMask(state.freeMask, iv);
    }
  }
  const prepared = {roomCount, len: list.length, first: list[0], states, intervals, longest};
  dayCache.set(day, prepared);
  return prepared;
}

function parseFilterParams(filters) {
  const {campus = '', building = '', search = '', minCapacity = 0, type = '', floor = ''} = filters;
  const hasFloor = floor !== '';
  const floorIsUnknown = floor === 'unknown';
  const floorFilter = (!hasFloor || floorIsUnknown) ? null : Number(floor);
  const needle = normalizeText(search);
  const floorQuery = needle ? parseFloorQuery(needle) : null;
  return {campus, building, hasFloor, floorIsUnknown, floorFilter, minCapacity, type, needle, floorQuery};
}

function metaMatches(m, f) {
  if (f.campus && m.campusCode !== f.campus) return false;
  if (f.building && m.bKey !== f.building) return false;
  if (f.hasFloor && (f.floorIsUnknown ? m.floor !== null : m.floor !== f.floorFilter)) return false;
  if (f.type && (f.type === '__none__' ? Boolean(m.type) : m.type !== f.type)) return false;
  if (f.minCapacity > 0 && m.cap < f.minCapacity) return false;
  return true;
}

// Room-first browsing: unlike selectRooms, occupancy is a display state, not a filter.
export function browseRooms(rooms, day, filters = {}) {
  if (!day?.rooms) return [];
  const cat = prepareCatalog(rooms);
  const dayData = prepareDay(day, rooms.length);
  const f = parseFilterParams(filters);
  const freeOnly = Boolean(filters.freeOnly);
  const order = cat.byBrowseOrder;
  const states = dayData.states;
  const intervalsArr = dayData.intervals;
  const longestArr = dayData.longest;

  if (!f.needle) {
    const out = [];
    for (let i = 0; i < order.length; i++) {
      const m = order[i];
      if (!metaMatches(m, f)) continue;
      const state = states[m.index];
      if (!state || (freeOnly && !state.freeMask)) continue;
      out.push({
        room: m.room,
        state,
        freeIntervals: intervalsArr[m.index],
        longest: longestArr[m.index],
        searchScore: 0
      });
    }
    return out;
  }

  const buckets = [[], [], [], [], [], [], []];
  for (let i = 0; i < order.length; i++) {
    const m = order[i];
    if (!metaMatches(m, f)) continue;
    const score = scoreMeta(m, f.needle, f.floorQuery);
    if (score < 0) continue;
    const state = states[m.index];
    if (!state || (freeOnly && !state.freeMask)) continue;
    buckets[score].push({
      room: m.room,
      state,
      freeIntervals: intervalsArr[m.index],
      longest: longestArr[m.index],
      searchScore: score
    });
  }
  const out = [];
  for (let s = 0; s < 7; s++) {
    const bucket = buckets[s];
    for (let j = 0; j < bucket.length; j++) out.push(bucket[j]);
  }
  return out;
}

export function periodCounts(rooms, day, filters = {}) {
  const counts = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  if (!day?.rooms) return counts;
  const cat = prepareCatalog(rooms);
  const dayData = prepareDay(day, rooms.length);
  const f = parseFilterParams(filters);
  const freeOnly = Boolean(filters.freeOnly);
  const metas = cat.eligibleMetas;
  const states = dayData.states;

  for (let i = 0; i < metas.length; i++) {
    const m = metas[i];
    if (!metaMatches(m, f)) continue;
    if (f.needle && scoreMeta(m, f.needle, f.floorQuery) < 0) continue;
    const state = states[m.index];
    if (!state || (freeOnly && !state.freeMask)) continue;
    let avail = state.freeMask & ~state.unknownMask;
    while (avail) {
      const lsb = avail & -avail;
      counts[31 - Math.clz32(lsb)]++;
      avail ^= lsb;
    }
  }
  return counts;
}

export function overviewByBuilding(rooms, day, filters = {}) {
  if (!day?.rooms) return [];
  const cat = prepareCatalog(rooms);
  const dayData = prepareDay(day, rooms.length);
  const f = parseFilterParams({...filters, building: ''});
  const freeOnly = Boolean(filters.freeOnly);
  const order = cat.byBrowseOrder;
  const states = dayData.states;
  const longestArr = dayData.longest;
  const groups = new Map();

  for (let i = 0; i < order.length; i++) {
    const m = order[i];
    if (!metaMatches(m, f)) continue;
    if (f.needle && scoreMeta(m, f.needle, f.floorQuery) < 0) continue;
    const state = states[m.index];
    if (!state || (freeOnly && !state.freeMask)) continue;
    let group = groups.get(m.bKey);
    if (!group) {
      group = {
        key: m.bKey,
        campus: m.campus,
        label: m.bLabel,
        roomCount: 0,
        freeCount: 0,
        continuousCount: 0,
        floorMask: 0,
        hasUnknownFloor: false,
        examples: [],
        _rank: m.buildingRank
      };
      groups.set(m.bKey, group);
    }
    group.roomCount++;
    if (state.freeMask) group.freeCount++;
    if (longestArr[m.index].length >= 2) group.continuousCount++;
    if (m.floor == null) group.hasUnknownFloor = true;
    else group.floorMask |= 1 << m.floor;
    if (group.examples.length < 3) group.examples.push(m.room.name);
  }

  const result = [];
  for (const group of groups.values()) {
    const floors = [];
    for (let fl = 1; fl <= 9; fl++) {
      if (group.floorMask & (1 << fl)) floors.push(fl);
    }
    result.push({
      key: group.key,
      campus: group.campus,
      label: group.label,
      roomCount: group.roomCount,
      freeCount: group.freeCount,
      continuousCount: group.continuousCount,
      floors,
      examples: group.examples,
      hasUnknownFloor: group.hasUnknownFloor,
      _rank: group._rank
    });
  }
  result.sort((a, b) => a._rank - b._rank);
  for (let i = 0; i < result.length; i++) delete result[i]._rank;
  return result;
}

export function weekDates(date) {
  const baseMs = parseUtcDateMs(date);
  const value = Number.isFinite(baseMs) ? new Date(baseMs) : new Date(`${date}T00:00:00Z`);
  const day = value.getUTCDay();
  const mondayMs = value.getTime() + (day === 0 ? -6 : 1 - day) * 86400000;
  const out = new Array(7);
  for (let i = 0; i < 7; i++) out[i] = new Date(mondayMs + i * 86400000).toISOString().slice(0, 10);
  return out;
}

export function selectRooms(rooms, day, filters) {
  const {start = 1, end = 2} = filters;
  let periods = filters.periods;
  if (periods === undefined) {
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || start > 13 || start > end) throw new Error('请选择有效的起止节次');
    periods = Array.from({length: end - start + 1}, (_, index) => start + index);
  }
  if (!Array.isArray(periods) || periods.some(period => !Number.isInteger(period) || period < 1 || period > 13) || new Set(periods).size !== periods.length) throw new Error('请选择有效的节次');
  if (!periods.length || !day?.rooms) return [];
  let required = 0;
  for (let i = 0; i < periods.length; i++) required |= 1 << (periods[i] - 1);

  const cat = prepareCatalog(rooms);
  const dayData = prepareDay(day, rooms.length);
  const f = parseFilterParams(filters);
  const order = cat.byCompareOrder;
  const states = dayData.states;
  const intervalsArr = dayData.intervals;
  const results = [];

  for (let i = 0; i < order.length; i++) {
    const m = order[i];
    if (!metaMatches(m, f)) continue;
    const state = states[m.index];
    if (!state) continue;
    // Never let occupied or unknown periods enter an available result, even in malformed input.
    if ((state.freeMask & required) !== required || ((state.unknownMask | state.occupiedMask) & required)) continue;
    if (f.needle && scoreMeta(m, f.needle, f.floorQuery) < 0) continue;

    const intervals = intervalsArr[m.index];
    let continuousLength = 0, relevantFreeLength = 0;
    for (let j = 0; j < intervals.length; j++) {
      const pair = intervals[j];
      const len = pair[1] - pair[0] + 1;
      const runMask = ((1 << len) - 1) << (pair[0] - 1);
      if (runMask & required) {
        if (len > continuousLength) continuousLength = len;
        relevantFreeLength += len;
      }
    }
    results.push({
      room: m.room,
      state,
      continuousLength,
      relevantFreeLength,
      freeIntervals: intervals,
      _rank: m.compareRank
    });
  }
  results.sort((a, b) =>
    b.continuousLength - a.continuousLength
    || b.relevantFreeLength - a.relevantFreeLength
    || a._rank - b._rank
  );
  for (let i = 0; i < results.length; i++) delete results[i]._rank;
  return results;
}

export function validateWeek(week, weekStart, roomCount, digest) {
  if (week?.weekStart !== weekStart || week?.catalogDigest !== digest) throw new Error('周数据版本不一致，请重新加载');
  if (!Array.isArray(week.rooms) || !week.rooms.length) throw new Error('周数据教室目录有误，请重试');
  const seenRooms = new Uint8Array(roomCount);
  for (let i = 0; i < week.rooms.length; i++) {
    const index = week.rooms[i];
    if (!Number.isInteger(index) || index < 0 || index >= roomCount || seenRooms[index]) throw new Error('周数据教室目录有误，请重试');
    seenRooms[index] = 1;
  }
  if (!Array.isArray(week.days) || !week.days.length || week.days.length > 7) throw new Error('周数据日期不完整，请重试');
  const dates = new Set();
  for (let d = 0; d < week.days.length; d++) {
    const day = week.days[d];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day.date) || dates.has(day.date)) throw new Error('周数据日期有误，请重试');
    dates.add(day.date);
    if (!Array.isArray(day.masks) || day.masks.length !== week.rooms.length) throw new Error('周数据节次不完整，请重试');
    for (let i = 0; i < day.masks.length; i++) {
      const mask = day.masks[i];
      if (!Array.isArray(mask) || mask.length !== 3) throw new Error('周数据节次有误，请重试');
      const free = mask[0], occupied = mask[1], unknown = mask[2];
      if (!Number.isInteger(free) || free < 0 || free > FULL_DAY_MASK
        || !Number.isInteger(occupied) || occupied < 0 || occupied > FULL_DAY_MASK
        || !Number.isInteger(unknown) || unknown < 0 || unknown > FULL_DAY_MASK) {
        throw new Error('周数据节次有误，请重试');
      }
      if ((free & (occupied | unknown)) || (free | occupied | unknown) !== FULL_DAY_MASK) throw new Error('周数据节次有误，请重试');
    }
  }
  return week;
}

export function validateDay(day, date, rooms, digest) {
  if (day.date !== date || day.catalogDigest !== digest) throw new Error('数据版本不一致，请重新加载');
  const roomCount = rooms.length;
  if (!Array.isArray(day.rooms) || day.rooms.length !== roomCount) throw new Error('当日教室数据不完整，请重试');
  const seen = new Uint8Array(roomCount);
  for (let i = 0; i < day.rooms.length; i++) {
    const state = day.rooms[i];
    const r = state.room;
    if (!Number.isInteger(r) || r < 0 || r >= roomCount || seen[r]) throw new Error('当日教室目录有误，请重试');
    seen[r] = 1;
    const free = state.freeMask, occupied = state.occupiedMask, unknown = state.unknownMask;
    if (!Number.isInteger(free) || free < 0 || free > FULL_DAY_MASK
      || !Number.isInteger(occupied) || occupied < 0 || occupied > FULL_DAY_MASK
      || !Number.isInteger(unknown) || unknown < 0 || unknown > FULL_DAY_MASK) {
      throw new Error('当日节次数据有误，请重试');
    }
    if ((free & (occupied | unknown)) || (free | occupied | unknown) !== FULL_DAY_MASK) throw new Error('当日节次数据有误，请重试');
    const expected = intervalsForMask(free);
    const actual = state.freeIntervals;
    if (!Array.isArray(actual) || actual.length !== expected.length) throw new Error('当日空闲区间有误，请重试');
    for (let j = 0; j < expected.length; j++) {
      const a = actual[j], b = expected[j];
      if (!Array.isArray(a) || a.length !== 2 || a[0] !== b[0] || a[1] !== b[1]) throw new Error('当日空闲区间有误，请重试');
    }
  }
  return day;
}

// Each selection gets a generation; a slow earlier response cannot replace the current date.
export function createDayLoader(fetchDay, validate) {
  const cache = new Map();
  const pending = new Map();
  let generation = 0;
  async function load(date) {
    if (cache.has(date)) return cache.get(date);
    if (pending.has(date)) return pending.get(date);
    const request = fetchDay(date)
      .then(day => { const validated = validate(day, date); cache.set(date, validated); return validated; })
      .finally(() => pending.delete(date));
    pending.set(date, request);
    return request;
  }
  return {
    async select(date) {
      const current = ++generation;
      try {
        const day = await load(date);
        return current === generation ? {day} : {stale: true};
      } catch (error) {
        if (current !== generation) return {stale: true};
        throw error;
      }
    },
    // Room-first views need several days at once; these must not race the generation guard.
    load,
    has: date => cache.has(date),
    peek: date => cache.get(date),
    selectCached(date) {
      if (!cache.has(date)) return null;
      generation++;
      return cache.get(date);
    }
  };
}
