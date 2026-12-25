import type {BellPeriod,CompactSlotSnapshot,LessonSlot,ScheduleData} from './scheduleHelpers';

function record(v:unknown):v is Record<string,unknown> {
  return v!==null && typeof v==='object' && !Array.isArray(v);
}
const text=(v:unknown):v is string=>typeof v==='string' && v.length<=16_384;
const textList=(v:unknown):v is string[]=>Array.isArray(v) && v.length<=5_000 && v.every(text);
const pair=(v:unknown):v is number=>typeof v==='number' && Number.isSafeInteger(v) && v>=0 && v<=100;
const maybeBool=(v:unknown)=>v===undefined || typeof v==='boolean';
const maybeStamp=(v:unknown)=>v==null || typeof v==='number' && Number.isFinite(v) && v>=0;
export const safeObjectKey=(v:string)=>!['__proto__','constructor','prototype'].includes(v.toLowerCase());

/** Same group alphabet and bound as the public timetable parser; reject rather
 * than truncate untrusted deep links. Existing real group IDs stay unchanged. */
export function safeGroupName(v:unknown):string|null {
  if(typeof v!=='string'||v.length>80)return null;
  const name=v.replace(/\s+/gu,'').toUpperCase();
  return name.length>0&&name.length<=40&&/^[\p{L}\p{N}._-]+$/u.test(name)&&safeObjectKey(name)?name:null;
}
export function ownGroupSlots(groups:Record<string,LessonSlot[]>,group:string|null):LessonSlot[]|undefined {
  return group && safeGroupName(group)===group && Object.hasOwn(groups,group) && Array.isArray(groups[group]) ? groups[group] : undefined;
}
function dateIso(v:unknown):v is string {
  if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/u.test(v))return false;
  const at=new Date(v+'T12:00:00Z');
  return Number.isFinite(at.getTime())&&at.toISOString().slice(0,10)===v;
}
const isBell=(v:unknown):v is BellPeriod=>record(v)&&pair(v.pairNumber)&&text(v.label)&&text(v.timeSpan)&&textList(v.halves);
const strings=(v:Record<string,unknown>,keys:string[])=>keys.every(k=>text(v[k]));
function isLesson(v:unknown):v is LessonSlot {
  return record(v)&&isBell(v)&&strings(v,['title','room','building','rawRoom'])&&textList(v.teachers)&&textList(v.details)
    &&(v.groups===undefined||textList(v.groups))&&typeof v.isEmpty==='boolean'&&typeof v.isCustomTime==='boolean'
    &&maybeBool(v.sourceIncomplete)&&(v.sourceBuilding===undefined||text(v.sourceBuilding));
}
function validGroups(v:unknown):boolean {
  return record(v)&&Object.keys(v).length<=2_000&&Object.entries(v).every(([g,row])=>
    safeGroupName(g)===g&&Array.isArray(row)&&row.length<=100&&row.every(isLesson));
}
function day(v:unknown):boolean {
  return record(v)&&(v.dateIso===null||dateIso(v.dateIso))&&text(v.dateText)&&text(v.weekdayText)&&Array.isArray(v.bells)&&
    v.bells.length<=100&&v.bells.every(isBell)&&validGroups(v.groups)&&maybeBool(v.sourceIncomplete);
}
function session(v:unknown):boolean {
  if(v===undefined)return true;
  if(!record(v)||!['current','stale','unavailable'].includes(String(v.status))||!maybeStamp(v.fetchedAtMs))return false;
  if(v.calendar===null)return true;
  const c=v.calendar;
  return record(c)&&textList(c.groups)&&c.groups.every(g=>safeGroupName(g)===g)&&record(c.notes)&&
    Object.entries(c.notes).every(([g,n])=>safeGroupName(g)===g&&text(n))&&Array.isArray(c.events)&&c.events.length<=50_000&&
    c.events.every(e=>record(e)&&typeof e.group==='string'&&safeGroupName(e.group)===e.group&&dateIso(e.dateIso)&&strings(e,['room','building','title'])&&
      (e.start==null||text(e.start))&&(e.end==null||text(e.end)));
}
/** Validate cached and network payloads before any React render uses them. */
export function isScheduleData(v:unknown):v is ScheduleData {
  return record(v)&&day(v)&&maybeStamp(v.fetchedAtMs)&&maybeBool(v.stale)&&maybeBool(v.ordinaryUnavailable)&&
    (v.days===undefined||(Array.isArray(v.days)&&v.days.length<=366&&v.days.every(d=>record(d)&&dateIso(d.dateIso)&&day(d))))&&session(v.session);
}
export function isCompactSnapshot(v:unknown):v is CompactSlotSnapshot[] {
  return Array.isArray(v)&&v.length<=100&&v.every(s=>record(s)&&pair(s.pairNumber)&&strings(s,['label','timeSpan','title','room','building','rawRoom'])&&
    textList(s.teachers)&&textList(s.groups)&&typeof s.isEmpty==='boolean')&&new Set(v.map(s=>s.pairNumber)).size===v.length;
}
export type VerifiedDiffRecord={prevSlots:CompactSlotSnapshot[]|null;currSlots:CompactSlotSnapshot[];dismissed:boolean};
export function validDiffStore(v:unknown):Record<string,VerifiedDiffRecord> {
  if(!record(v))return {};
  const out:Record<string,VerifiedDiffRecord>=Object.create(null);
  for(const [key,value] of Object.entries(v).slice(-20)){
    if(key.length>140||!safeObjectKey(key)||!record(value)||!isCompactSnapshot(value.currSlots))continue;
    // A corrupted previous snapshot must not manufacture a change banner.
    if(value.prevSlots!==null&&!isCompactSnapshot(value.prevSlots))continue;
    out[key]={currSlots:value.currSlots,prevSlots:value.prevSlots as CompactSlotSnapshot[]|null,dismissed:value.dismissed===true};
  }
  return out;
}
