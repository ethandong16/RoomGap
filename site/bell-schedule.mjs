// The catalog exposes 13 small periods. A normal teaching class is two small
// periods (about 1 h 40 min). Period 9 is not a teaching class, but it is kept
// as a queryable gap because rooms are usually free between afternoon and
// evening classes. Times below are the confirmed school bell schedule.
export const BELL_SCHEDULE = {
  version: 5,
  verified: true,
  source: '学校作息：08:20 第一节课；第9节为非教学空档；整节约 1 小时 40 分钟（两小节）',
  blocks: [
    {label: '第1–2节', periods: [1, 2], start: '08:20', end: '10:00', group: '上午'},
    {label: '第3–4节', periods: [3, 4], start: '10:20', end: '12:00', group: '上午'},
    {label: '第5–6节', periods: [5, 6], start: '13:30', end: '15:10', group: '下午'},
    {label: '第7–8节', periods: [7, 8], start: '15:25', end: '17:05', group: '下午'},
    {label: '第9节（空档）', periods: [9], start: '17:20', end: '18:05', group: '下午', kind: 'gap'},
    {label: '第10–11节', periods: [10, 11], start: '18:30', end: '20:10', group: '晚上'},
    {label: '第12–13节', periods: [12, 13], start: '20:20', end: '22:00', group: '晚上'}
  ]
};

export const VISIBLE_PERIODS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13];

export const GAP_PERIODS = new Set([9]);

export const PERIOD_GROUPS = [
  {label: '上午', periods: [1, 2, 3, 4]},
  {label: '下午', periods: [5, 6, 7, 8, 9]},
  {label: '晚上', periods: [10, 11, 12, 13]}
];

const CLOCK_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});
const scheduleMinuteCache = new WeakMap();

export function minutesOf(time) {
  const [hour, minute] = String(time).split(':').map(Number);
  return hour * 60 + minute;
}

function blockMinutes(schedule) {
  let cached = scheduleMinuteCache.get(schedule);
  if (!cached || cached.blocks !== schedule.blocks) {
    cached = {
      blocks: schedule.blocks,
      ranges: schedule.blocks.map(block => [minutesOf(block.start), minutesOf(block.end)])
    };
    scheduleMinuteCache.set(schedule, cached);
  }
  return cached.ranges;
}

export function beijingClock(now = new Date()) {
  const parts = CLOCK_FORMATTER.formatToParts(now);
  let hour = 0, minute = 0;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (part.type === 'hour') hour = Number(part.value);
    else if (part.type === 'minute') minute = Number(part.value);
  }
  return {
    hour,
    minute,
    minutes: hour * 60 + minute,
    time: `${hour < 10 ? '0' : ''}${hour}:${minute < 10 ? '0' : ''}${minute}`
  };
}

export function periodAt(now = new Date(), schedule = BELL_SCHEDULE) {
  const clock = beijingClock(now);
  const ranges = blockMinutes(schedule);
  let current = null, next = null;
  for (let i = 0; i < schedule.blocks.length; i++) {
    const [startMin, endMin] = ranges[i];
    if (clock.minutes >= startMin && clock.minutes < endMin) {
      current = schedule.blocks[i];
      break;
    }
  }
  for (let i = 0; i < schedule.blocks.length; i++) {
    if (clock.minutes < ranges[i][0]) {
      next = schedule.blocks[i];
      break;
    }
  }
  return {clock, current, next};
}

export function formatPeriod(block) {
  return `${block.label} · ${block.start}–${block.end}`;
}

export function groupRange(periods, schedule = BELL_SCHEDULE) {
  const periodSet = new Set(periods);
  let first = null, last = null;
  for (const block of schedule.blocks) {
    if (block.periods.some(period => periodSet.has(period))) {
      if (!first) first = block;
      last = block;
    }
  }
  return first ? `${first.start}–${last.end}` : '';
}
