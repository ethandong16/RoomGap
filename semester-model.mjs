/**
 * @typedef {{sessionType: string, start: number, length: number, module: string}} OccupancyRecord
 * @typedef {{code: string, multiplier: number|string}} SectionType
 * @typedef {{xqdm: string|number, xqlxdm: string|number, ksjc: string|number, skjc: string|number}} ExamMapping
 * @typedef {{termSeason: string|number, termType: string|number, sectionTypes: SectionType[], examMappings: ExamMapping[]}} TermConfig
 * @typedef {{occupiedMask: number, unknownMask: number, freeMask: number, freeIntervals: Array<[number, number]>, categories: Record<string, number>, anomalies: string[]}} RoomDayState
 */

/** Bitmask with all 13 teaching/gap periods set (period n -> 1 << (n - 1)). */
export const FULL_DAY_MASK = (1 << 13) - 1;

/** @param {number} start @param {number} end @returns {number} */
export function intervalMask(start, end) {
  let mask = 0;
  for (let p = Math.max(1, start); p <= Math.min(13, end); p++) mask |= 1 << (p - 1);
  return mask;
}

/** @param {number} mask @returns {Array<[number, number]>} Inclusive [start, end] free runs. */
export function freeIntervals(mask) {
  const result=[];
  for(let p=1;p<=13;p++) {
    if(!(mask & (1 << (p-1)))) continue;
    const start=p;
    while(p<13 && (mask & (1 << p)))p++;
    result.push([start,p]);
  }
  return result;
}
/** @param {OccupancyRecord[]} occupancies @param {TermConfig} term @returns {RoomDayState} */
export function roomDay(occupancies, term) {
  let occupiedMask=0,unknownMask=0;
  const categories={};const anomalies=[];
  const modules={'06':'course','07':'exam','14':'lab','room':'reservation'};
  // Exam session codes above the 13 teaching periods are time-slice codes: the
  // site enumerates every slice an exam covers, including slices that land in
  // the break between two periods. Codes missing from the official mapping sit
  // inside such a break, so they span both adjacent periods. Slices below the
  // first mapped code fall before the first period and cover no period cell.
  // Code 13 is either a legacy period number or a slice; treat it as a slice
  // only when the same room-day also contains the adjacent slice 14.
  const sliceStarts=new Set(occupancies.filter(r=>r.sessionType==='02'&&Number.isInteger(r.start)&&r.start>13&&r.length===1).map(r=>r.start));
  const examMap=()=>{
    const map=new Map();
    for(const m of term.examMappings){
      if(String(m.xqdm)!==String(term.termSeason)||String(m.xqlxdm)!==String(term.termType))continue;
      const code=Number(m.ksjc),period=Number(m.skjc);
      if(!map.has(code)||period<map.get(code))map.set(code,period);
    }
    return map;
  };
  let examPeriods=null,examCodes=null;
  const periods=()=>examPeriods??=examMap();
  const sortedCodes=()=>examCodes??=[...periods().keys()].sort((a,b)=>a-b);
  for(const r of occupancies) {
    const type=term.sectionTypes.find(t=>t.code===r.sessionType);
    if(!type||!Number.isInteger(r.start)||r.start<1||!Number.isInteger(r.length)||r.length<1){unknownMask=FULL_DAY_MASK;anomalies.push('invalid_session');continue;}
    let start,end;
    if(r.sessionType==='02') {
      const mapped=periods().get(r.start);
      if(mapped!==undefined){
        start=mapped;
        end=r.start>13?start+r.length-1:start-1+r.length*Number(type.multiplier);
      }else if(r.start>13||(r.start===13&&r.length===1&&sliceStarts.has(14))){
        const codes=sortedCodes();
        const lower=codes.filter(code=>code<r.start).at(-1);
        const upper=codes.find(code=>code>r.start);
        if(upper===undefined){unknownMask=FULL_DAY_MASK;anomalies.push('missing_exam_mapping');continue;}
        if(lower===undefined)continue;
        start=Math.min(periods().get(lower),periods().get(upper));
        end=Math.max(periods().get(lower),periods().get(upper));
      }else{
        unknownMask=FULL_DAY_MASK;anomalies.push('missing_exam_mapping');continue;
      }
    }else{
      start=(r.start-1)*Number(type.multiplier)+1;
      end=start-1+r.length*Number(type.multiplier);
    }
    const validRange=Number.isInteger(start)&&Number.isInteger(end)&&start>=1&&start<=13&&end>=start;
    // The official classroom grid paints mapped exam ranges only onto existing
    // period cells. A final-period exam can extend past period 13 after applying
    // its multiplier; keep all in-day occupancy without making the day unknown.
    if(!validRange||(end>13&&r.sessionType!=='02')){unknownMask=FULL_DAY_MASK;anomalies.push('out_of_range');}
    const mask=validRange?intervalMask(start,end):0;
    const category=modules[r.module]||'other';
    categories[category]=(categories[category]||0)|mask;
    occupiedMask|=mask;
  }
  const freeMask=FULL_DAY_MASK & ~(occupiedMask|unknownMask);
  return {occupiedMask,unknownMask,freeMask,freeIntervals:freeIntervals(freeMask),categories,anomalies:[...new Set(anomalies)]};
}
