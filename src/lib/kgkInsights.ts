import {roomKey, buildingKey, explicitBuilding} from './roomIdentity.js';
import {
  collegeIso, computeScheduleDiff, formatMinutesToTime, formatPairTitle, parseSpanMinutes, parseTimeToMinutes,
  type CompactSlotSnapshot, type DirectoryEntry, type LessonSlot, type ScheduleData,
  type ScheduleDiffResult, type SlotDiff,
} from '../scheduleHelpers.js';

// Compare *published* data only. These ages match the app's cache fallback and server session TTL.
const FRESH_PAIRS = 5 * 60_000;
const FRESH_SESSION = 30 * 60_000;
const fresh=(stamp:number|null|undefined,at:number,max:number)=>
  typeof stamp==='number' && Number.isFinite(stamp) && stamp>0 && Number.isFinite(at)
  && at-stamp>=-60_000 && at-stamp<=max;
const clean=(v:string)=>v.normalize('NFKC').toLocaleLowerCase('ru').replace(/ё/g,'е').trim();
const searchNorm=(v:string)=>clean(v).replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const compact=(v:string)=>searchNorm(v).replace(/\s+/g,'');
const similar:Record<string,string>={a:'а',b:'в',c:'с',e:'е',h:'н',k:'к',m:'м',o:'о',p:'р',t:'т',x:'х',y:'у'};
const groupKey=(v:string)=>compact(v).replace(/[abcehkmoptxy]/g,c=>similar[c]);
export type SearchHit = {kind:'group';name:string} | {kind:'teacher'|'room';name:string;entry:DirectoryEntry};

export function searchDirectory(query:string,groups:readonly string[],directory:{teachers:DirectoryEntry[];rooms:DirectoryEntry[]},limit=16):SearchHit[] {
  const full=searchNorm(query); if(!full || limit<=0) return [];
  let kind:SearchHit['kind']|null=null;
  const terms=full.split(' ').filter((t,i)=>{
    const role=/^(?:групп[ауы]?|гр)$/u.test(t)?'group':/^(?:преподаватель|преп|преподавателя)$/u.test(t)?'teacher':
      /^(?:аудитория|аудиторию|ауд|кабинет|каб)$/u.test(t)?'room':null;
    if(role && (i===0||kind===role)){kind=role;return false;}return true;
  });
  const q=terms.join(' '),ranked:{score:number;hit:SearchHit}[]=[],seen=new Set<string>();
  const check=(hit:SearchHit)=>{
    if(kind && kind!==hit.kind)return;
    const nk=searchNorm(hit.name),b=hit.kind==='room'?searchNorm(hit.entry.building):'';
    const name=hit.kind==='group'?groupKey(nk):compact(nk), short=hit.kind==='group'?groupKey(q):compact(q);
    const hay=searchNorm(nk+' '+b);
    // Canonical "14" matches "Ауд. 14"; an unqualified building number must not beat its room.
    const shortRoom=hit.kind==='room'?roomKey(hit.name):'';
    let score=!q?2:name===short||shortRoom===short?110:name.startsWith(short)?88:name.includes(short)?75:
      terms.every(term=>hay.split(' ').some(word=>word.startsWith(term)))?60:0;
    if(!score)return;
    if(hit.kind==='room' && /^[0-9]+$/u.test(q) && shortRoom===q)score+=15;
    const key=hit.kind+':'+(hit.kind==='room'?shortRoom+'|'+buildingKey(hit.entry.building):name);
    if(seen.has(key))return;
    seen.add(key);ranked.push({score,hit});
  };
  groups.forEach(name=>check({kind:'group',name}));directory.teachers.forEach(entry=>check({kind:'teacher',name:entry.name,entry}));
  directory.rooms.forEach(entry=>check({kind:'room',name:entry.name,entry}));
  return ranked.sort((a,b)=>b.score-a.score||a.hit.name.localeCompare(b.hit.name,'ru',{numeric:true}))
    .slice(0,Math.min(100,limit)).map(x=>x.hit);
}

const rowComplete=(slots:LessonSlot[]|undefined,bells:ScheduleData['bells'])=>{
  if(!Array.isArray(slots)||!slots.length||!Array.isArray(bells)||!bells.length)return false;
  const pairs=new Set(slots.map(s=>s.pairNumber));
  return pairs.size===slots.length && bells.every(b=>pairs.has(b.pairNumber)) &&
    slots.every(s=>Number.isSafeInteger(s.pairNumber)&&s.pairNumber>=0&&!s.sourceIncomplete&&typeof s.isEmpty==='boolean'&&(s.isEmpty||Boolean(s.title?.trim())));
};
export function canTrackGroupDay(s:ScheduleData|null,group:string|null,viewDate:string,nowMs=Date.now()):boolean {
  return !!s && !!group && /^\d{4}-\d\d-\d\d$/.test(viewDate) && s.dateIso===viewDate && !s.stale && !s.ordinaryUnavailable &&
    !s.sourceIncomplete && fresh(s.fetchedAtMs,nowMs,FRESH_PAIRS) && Object.hasOwn(s.groups,group) && rowComplete(s.groups[group],s.bells);
}

// Only when BOTH publications include the same pair cell can it be called removed/added.
// A unique identifiable lesson moving from an emptied cell to a previously empty one is ONE move.
export function compareConfirmedSlots(previous:CompactSlotSnapshot[],next:CompactSlotSnapshot[],teacherMode=false):ScheduleDiffResult {
  const prev=new Map(previous.map(s=>[s.pairNumber,s])),curr=new Map(next.map(s=>[s.pairNumber,s]));
  const canon=(s:CompactSlotSnapshot)=>({...s,teachers:[...s.teachers].sort((a,b)=>a.localeCompare(b,'ru')),groups:[...s.groups].sort((a,b)=>a.localeCompare(b,'ru'))});
  const commonA=previous.filter(s=>curr.has(s.pairNumber)).map(canon),commonB=next.filter(s=>prev.has(s.pairNumber)).map(canon);
  const diff=computeScheduleDiff(commonA,commonB,teacherMode);
  for(const b of commonB){
    const a=prev.get(b.pairNumber)!;
    if(a.isEmpty||b.isEmpty||buildingKey(a.building)===buildingKey(b.building)||!a.building&&!b.building)continue;
    const existing=diff.byPair[b.pairNumber];
    if(existing?.badges.includes('Смена кабинета'))continue;
    const summary='Корпус: '+(a.building||'—')+' → '+(b.building||'—');
    if(existing){existing.badges.push('Смена корпуса');existing.summary+=' · '+summary;}
    else {
      const row:SlotDiff={kind:'CHANGED',pairNumber:b.pairNumber,pairTitle:formatPairTitle(b.pairNumber,b.label),badges:['Смена корпуса'],summary};
      diff.items.push(row);diff.byPair[b.pairNumber]=row;
    }
  }
  diff.items.sort((a,b)=>a.pairNumber-b.pairNumber);
  const identity=(s:CompactSlotSnapshot)=>JSON.stringify([clean(s.title),s.teachers.map(clean).sort(),s.groups.map(clean).sort()]);
  const from=new Map<string,number[]>(),to=new Map<string,number[]>();
  const index=(row:CompactSlotSnapshot[],map:Map<string,number[]>)=>row.filter(s=>!s.isEmpty).forEach(s=>{const key=identity(s);map.set(key,[...(map.get(key)??[]),s.pairNumber]);});
  index(previous,from);index(next,to);
  const removed=new Set<number>(),moves=new Map<number,SlotDiff>();
  for(const item of diff.items){
    if(item.kind!=='REMOVED')continue;
    const a=prev.get(item.pairNumber)!;const k=identity(a),same=from.get(k),dest=to.get(k);
    if(same?.length!==1||dest?.length!==1)continue;
    const n=dest[0],b=curr.get(n)!;
    if(n===a.pairNumber||diff.byPair[n]?.kind!=='ADDED')continue;
    removed.add(a.pairNumber);
    moves.set(n,{pairNumber:n,pairTitle:formatPairTitle(n,b.label),kind:'CHANGED',badges:['Перенос пары'],
      summary:a.title+': '+formatPairTitle(a.pairNumber,a.label)+' ('+a.timeSpan+') → '+formatPairTitle(n,b.label)+' ('+b.timeSpan+')'+(b.rawRoom?' · '+b.rawRoom:'')});
  }
  const items=diff.items.filter(i=>!removed.has(i.pairNumber)).map(i=>moves.get(i.pairNumber)??i);
  return {totalChanges:items.length,items,byPair:Object.fromEntries(items.map(i=>[i.pairNumber,i])),removed:items.filter(i=>i.kind==='REMOVED')};
}

function span(s:string):[number,number]|null {
  const r=parseSpanMinutes(s.replace(/—/g,'–'));return r&&r[0]<r[1]?r:null;
}
export function canShowFreeRoomList(s:ScheduleData|null,now:Date):boolean {
  if(!s?.dateIso||s.stale||s.ordinaryUnavailable||s.sourceIncomplete||!s.session?.calendar||s.session.status!=='current'
     ||!fresh(s.fetchedAtMs,now.getTime(),FRESH_PAIRS)||!fresh(s.session.fetchedAtMs,now.getTime(),FRESH_SESSION))return false;
  const rows=Object.values(s.groups);
  if(!rows.length||!rows.every(row=>rowComplete(row,s.bells)))return false;
  // A published class with an unknown room/time can invalidate a vacancy claim.
  if(rows.some(row=>row.some(slot=>!slot.isEmpty&&(!roomKey(slot.room||slot.rawRoom)||!span(slot.timeSpan)))))return false;
  return !s.session.calendar.events.some(e=>e.dateIso===s.dateIso&&!roomKey(e.room||''));
}
type Booking={start:number;end:number|null;uncertain:boolean};
type RoomInfo={name:string;building:string;roomID:string;buildingID:string;start:number;end:number|null};
function bookings(s:ScheduleData):RoomInfo[]{
  const out:RoomInfo[]=[];
  const one=(name:string,room:string,building:string,start:number,end:number|null,sourceBuilding?:string)=>{
    const b=sourceBuilding??explicitBuilding(name,building);
    out.push({name,building:b,roomID:roomKey(room||name),buildingID:buildingKey(b),start,end});
  };
  for(const row of Object.values(s.groups))for(const slot of row){if(slot.isEmpty)continue;const when=span(slot.timeSpan);
    if(when)one(slot.sourceBuilding===undefined?slot.rawRoom||slot.room:[slot.room,slot.sourceBuilding].filter(Boolean).join(' · '),
      slot.room||slot.rawRoom,slot.building,when[0],when[1],slot.sourceBuilding);}
  for(const event of s.session?.calendar?.events??[]){if(event.dateIso!==s.dateIso||!event.room)continue;
    const st=event.start?parseTimeToMinutes(event.start):null, en=event.end?parseTimeToMinutes(event.end):null;
    const reliable=st!==null && (en===null||en>st);
    one([event.room,event.building].filter(Boolean).join(' · '),event.room,event.building,reliable?st:-1,reliable?en:null);}
  return out;
}
function matching(all:RoomInfo[],room:string,building:string){
  const key=roomKey(room),b=buildingKey(explicitBuilding(room,building));
  const relevant=all.filter(x=>x.roomID===key&&(!b||!x.buildingID||b===x.buildingID));
  const known=!!b && relevant.some(x=>x.buildingID===b);
  const times:Booking[]=relevant.map(x=>({start:x.start,end:x.end,uncertain:!x.buildingID||!b || x.start<0}));
  return {known,times};
}
export function verifiedFreeRooms(s:ScheduleData|null,pairNumber:number,now:Date):{room:string;building:string}[] {
  if(!s||!canShowFreeRoomList(s,now))return [];
  const bell=s.bells.find(b=>b.pairNumber===pairNumber),when=bell&&span(bell.timeSpan);if(!when)return [];
  const all=bookings(s),rooms=new Map<string,{room:string;building:string}>(),seen=new Set<string>();
  for(const entry of all){
    if(!entry.roomID||!entry.buildingID)continue;
    const key=entry.roomID+'|'+entry.buildingID;if(seen.has(key))continue;seen.add(key);
    const r=matching(all,entry.name,entry.building);
    if(r.known&&!r.times.some(t=>(t.start<0||t.start<when[1])&&(t.end===null||t.end>when[0])))rooms.set(key,{room:entry.name,building:entry.building});
  }
  return [...rooms.values()].sort((a,b)=>a.room.localeCompare(b.room,'ru',{numeric:true})||a.building.localeCompare(b.building,'ru',{numeric:true}));
}

export type RoomAvailability={kind:'unknown'|'busy'|'free-until'|'no-more';label:string;minutes:number|null};
const unknown=(label='Занятость не подтверждена'):RoomAvailability=>({kind:'unknown',label,minutes:null});
const clock=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Yekaterinburg',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
export function roomAvailability(s:ScheduleData|null,room:string,building:string,now:Date):RoomAvailability{
  if(!s||!Number.isFinite(now.getTime())||!canShowFreeRoomList(s,now))return unknown();
  if(s.dateIso!==collegeIso(now))return unknown('Таймер доступен только на сегодня');
  const {known,times}=matching(bookings(s),room,building);
  if(!known)return unknown();
  const min=parseTimeToMinutes(clock.format(now))!;
  const active=times.filter(t=>t.start<=min&&(t.end===null||t.end>min));
  if(active.some(t=>!t.uncertain&&t.end!==null))return {kind:'busy',label:'Сейчас идёт занятие',minutes:null};
  if(active.length)return unknown(active.some(t=>!t.uncertain&&t.end===null)?'Время окончания не опубликовано':'Занятость не подтверждена');
  const nearest=times.filter(t=>t.start>min).sort((a,b)=>a.start-b.start)[0];
  if(!nearest)return {kind:'no-more',label:'На сегодня больше нет опубликованных занятий',minutes:null};
  const remaining=nearest.start-min;
  return {kind:'free-until',label:'По расписанию свободна до '+formatMinutesToTime(nearest.start)+' · '+remaining+' мин',minutes:remaining};
}

