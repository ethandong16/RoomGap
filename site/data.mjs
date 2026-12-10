import {createDayLoader, validateDay, validateWeek, candidateKinds, dateInTerm, initialDate} from './query.mjs';

const SHA256_INITIAL=[0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
const SHA256_CONSTANTS=new Uint32Array([
  0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
  0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
  0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
  0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
  0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
  0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
  0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
  0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
]);
const HEX_BYTES=Array.from({length:256},(_,i)=>i.toString(16).padStart(2,'0'));
const UTF8_ENCODER=new TextEncoder();
const forceReloadUrls=new Set();

function bytesToHex(bytes) {
  let out='';
  for(let i=0;i<bytes.length;i++)out+=HEX_BYTES[bytes[i]];
  return out;
}

export function sha256Fallback(text) {
  const input=UTF8_ENCODER.encode(text);
  const byteLength=Math.ceil((input.length+9)/64)*64;
  const padded=new Uint8Array(byteLength);
  padded.set(input);
  padded[input.length]=0x80;
  const view=new DataView(padded.buffer);
  const bitLength=input.length*8;
  view.setUint32(byteLength-8,Math.floor(bitLength/0x100000000));
  view.setUint32(byteLength-4,bitLength>>>0);
  const hash=new Uint32Array(SHA256_INITIAL);
  const words=new Uint32Array(64);
  for(let offset=0;offset<byteLength;offset+=64){
    for(let i=0;i<16;i++)words[i]=view.getUint32(offset+i*4);
    for(let i=16;i<64;i++){
      const a=words[i-15],b=words[i-2];
      const s0=((a>>>7)|(a<<25))^((a>>>18)|(a<<14))^(a>>>3);
      const s1=((b>>>17)|(b<<15))^((b>>>19)|(b<<13))^(b>>>10);
      words[i]=(words[i-16]+s0+words[i-7]+s1)>>>0;
    }
    let a=hash[0],b=hash[1],c=hash[2],d=hash[3],e=hash[4],f=hash[5],g=hash[6],h=hash[7];
    for(let i=0;i<64;i++){
      const s1=((e>>>6)|(e<<26))^((e>>>11)|(e<<21))^((e>>>25)|(e<<7));
      const choose=(e&f)^(~e&g);
      const temp1=(h+s1+choose+SHA256_CONSTANTS[i]+words[i])>>>0;
      const s0=((a>>>2)|(a<<30))^((a>>>13)|(a<<19))^((a>>>22)|(a<<10));
      const majority=(a&b)^(a&c)^(b&c);
      const temp2=(s0+majority)>>>0;
      h=g;g=f;f=e;e=(d+temp1)>>>0;d=c;c=b;b=a;a=(temp1+temp2)>>>0;
    }
    hash[0]=(hash[0]+a)>>>0;
    hash[1]=(hash[1]+b)>>>0;
    hash[2]=(hash[2]+c)>>>0;
    hash[3]=(hash[3]+d)>>>0;
    hash[4]=(hash[4]+e)>>>0;
    hash[5]=(hash[5]+f)>>>0;
    hash[6]=(hash[6]+g)>>>0;
    hash[7]=(hash[7]+h)>>>0;
  }
  let out='';
  for(let i=0;i<8;i++){
    const w=hash[i];
    out+=HEX_BYTES[(w>>>24)&0xff]+HEX_BYTES[(w>>>16)&0xff]+HEX_BYTES[(w>>>8)&0xff]+HEX_BYTES[w&0xff];
  }
  return out;
}

async function sha256(text) {
  if (!globalThis.crypto?.subtle) return sha256Fallback(text);
  return bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256',UTF8_ENCODER.encode(text))));
}

async function get(url, text = false, noStore = false) {
  const mode = noStore ? 'no-store' : forceReloadUrls.has(url) ? 'reload' : 'default';
  try {
    const response = await fetch(url, {cache: mode});
    if (!response.ok) throw new Error('unavailable');
    const data = await (text ? response.text() : response.json());
    forceReloadUrls.delete(url);
    return data;
  } catch {
    throw new Error('数据暂时无法加载，请检查网络后重试');
  }
}

const IDB_NAME='roomgap-cache-v1';
const IDB_STORE='entries';
let idbPromise=null;
function openIdb(){
  if(idbPromise)return idbPromise;
  if(typeof indexedDB==='undefined')return Promise.resolve(null);
  idbPromise=new Promise(resolve=>{
    try{
      const req=indexedDB.open(IDB_NAME,1);
      req.onupgradeneeded=()=>{
        if(!req.result.objectStoreNames.contains(IDB_STORE))req.result.createObjectStore(IDB_STORE);
      };
      req.onsuccess=()=>resolve(req.result);
      req.onerror=()=>resolve(null);
    }catch{resolve(null);}
  });
  return idbPromise;
}
if(typeof indexedDB!=='undefined')openIdb();
async function idbGet(key){
  try{
    const db=await openIdb();
    if(!db)return null;
    return await new Promise(resolve=>{
      const tx=db.transaction(IDB_STORE,'readonly');
      const req=tx.objectStore(IDB_STORE).get(key);
      req.onsuccess=()=>resolve(req.result??null);
      req.onerror=()=>resolve(null);
    });
  }catch{return null;}
}
function idbSet(key,value){
  openIdb().then(db=>{
    if(!db)return;
    try{
      const tx=db.transaction(IDB_STORE,'readwrite');
      tx.objectStore(IDB_STORE).put(value,key);
    }catch{}
  }).catch(()=>{});
}
function idbPruneOldVersions(activeVersion){
  openIdb().then(db=>{
    if(!db)return;
    try{
      const tx=db.transaction(IDB_STORE,'readwrite');
      const req=tx.objectStore(IDB_STORE).openCursor();
      req.onsuccess=()=>{
        const cursor=req.result;
        if(!cursor)return;
        const parts=String(cursor.key).split(':');
        if(parts.length>=2&&parts[1]!==activeVersion)cursor.delete();
        cursor.continue();
      };
    }catch{}
  }).catch(()=>{});
}

async function readManifest() {
  if (typeof globalThis !== 'undefined' && globalThis.__rgDataset) {
    const preflight = globalThis.__rgDataset;
    globalThis.__rgDataset = null;
    const data = await preflight;
    if (data && typeof data.version === 'string') return data;
  }
  return get('./dataset.json', false, true);
}

export async function loadCatalog({requestedDate = ''} = {}) {
  const manifest = await readManifest();
  if (!/^[a-f0-9]{24}$/.test(manifest.version)) throw new Error('数据版本有误，请重新加载');
  const version = manifest.version;
  const base = `./data/${version}/`;

  const cachedCatalogPromise = idbGet(`catalog:${version}`);
  let cachedCatalog = await cachedCatalogPromise;

  let rooms, term, schema, coverage, hash;
  let preloadedDay = null;
  let earlyDayPromise = null;

  if (cachedCatalog?.rooms && cachedCatalog?.term && cachedCatalog?.schema && cachedCatalog?.coverage && cachedCatalog?.hash) {
    ({rooms, term, schema, coverage, hash} = cachedCatalog);
    const targetDate = dateInTerm(requestedDate, term) ? requestedDate : initialDate(term).date;
    const dayKey = `day:${version}:${targetDate}`;
    const cachedDay = await idbGet(dayKey);
    if (cachedDay && cachedDay.date === targetDate && cachedDay.catalogDigest === hash) {
      preloadedDay = {date: targetDate, day: cachedDay};
    }
  } else {
    const roomsUrl = `${base}rooms.json`;
    const termUrl = `${base}term.json`;
    const schemaUrl = `${base}schema.json`;
    const coverageUrl = `${base}coverage.json`;

    const roomsReq = get(roomsUrl, true);
    const termReq = get(termUrl).then(t => {
      if (t?.startDate && t?.endDate) {
        const targetDate = dateInTerm(requestedDate, t) ? requestedDate : initialDate(t).date;
        const dayUrl = `${base}days/${targetDate}.json`;
        earlyDayPromise = get(dayUrl).then(
          day => ({date: targetDate, url: dayUrl, day}),
          () => null
        );
      }
      return t;
    });
    const [roomText, fetchedTerm, fetchedSchema, fetchedCoverage] = await Promise.all([
      roomsReq, termReq, get(schemaUrl), get(coverageUrl)
    ]);
    term = fetchedTerm;
    schema = fetchedSchema;
    coverage = fetchedCoverage;
    if (!coverage.complete || schema.version !== 1 || schema.periods !== 13) {
      forceReloadUrls.add(schemaUrl);
      forceReloadUrls.add(coverageUrl);
      throw new Error('数据尚未准备完整，请稍后重试');
    }
    hash = await sha256(roomText);
    if (hash !== schema.catalogDigest) {
      forceReloadUrls.add(roomsUrl);
      forceReloadUrls.add(schemaUrl);
      throw new Error('教室目录版本不一致，请重新加载');
    }
    rooms = JSON.parse(roomText);
    if (!Array.isArray(rooms) || rooms.length !== coverage.roomCount || new Set(rooms.map(r => r.id)).size !== rooms.length) {
      forceReloadUrls.add(roomsUrl);
      throw new Error('教室目录不完整，请重新加载');
    }
    for (const room of rooms) {
      if (room.campus === '泰达') room.campus = '泰达中院';
    }
    idbSet(`catalog:${version}`, {rooms, term, schema, coverage, hash});
    idbPruneOldVersions(version);
  }

  const candidates = rooms.filter(r => r.candidateEligible !== false && candidateKinds.has(r.resourceKind));
  const loader = createDayLoader(
    async date => {
      const dayUrl = `${base}days/${date}.json`;
      if (preloadedDay && preloadedDay.date === date) {
        const day = preloadedDay.day;
        preloadedDay = null;
        return day;
      }
      if (earlyDayPromise) {
        const early = await earlyDayPromise;
        if (early && early.date === date) {
          earlyDayPromise = null;
          return early.day;
        }
      }
      const cached = await idbGet(`day:${version}:${date}`);
      if (cached && cached.date === date && cached.catalogDigest === hash) return cached;
      return get(dayUrl);
    },
    (day, date) => {
      const dayUrl = `${base}days/${date}.json`;
      try {
        const validated = validateDay(day, date, rooms, hash);
        idbSet(`day:${version}:${date}`, validated);
        return validated;
      } catch (error) {
        forceReloadUrls.add(dayUrl);
        throw error;
      }
    }
  );

  if (preloadedDay) {
    await loader.load(preloadedDay.date).catch(() => {});
  }

  const weekCache = new Map();
  const weekPending = new Map();
  async function loadWeek(weekStart) {
    if (weekCache.has(weekStart)) return weekCache.get(weekStart);
    if (weekPending.has(weekStart)) return weekPending.get(weekStart);
    const weekUrl = `${base}weeks/${weekStart}.json`;
    const req = (async () => {
      const cached = await idbGet(`week:${version}:${weekStart}`);
      if (cached && cached.weekStart === weekStart && cached.catalogDigest === hash) {
        weekCache.set(weekStart, cached);
        return cached;
      }
      const raw = await get(weekUrl);
      let week;
      try {
        week = validateWeek(raw, weekStart, rooms.length, hash);
      } catch (error) {
        forceReloadUrls.add(weekUrl);
        throw error;
      }
      weekCache.set(weekStart, week);
      idbSet(`week:${version}:${weekStart}`, week);
      return week;
    })().finally(() => weekPending.delete(weekStart));
    weekPending.set(weekStart, req);
    return req;
  }

  return {
    rooms,
    candidates,
    term,
    schema,
    coverage,
    loader,
    loadWeek,
    peekWeek: weekStart => weekCache.get(weekStart) || null,
    prefetchDay: date => { if (date && !loader.has(date)) loader.load(date).catch(() => {}); },
    prefetchWeek: weekStart => { if (weekStart && !weekCache.has(weekStart)) loadWeek(weekStart).catch(() => {}); }
  };
}
