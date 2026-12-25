import {normalizeGroupName,normalizeTeacherName} from './teacherAuth.js';
import {validGroup} from './pushSecurity.js';

const collegeDate=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Yekaterinburg'});
function isRecord(v:unknown):v is Record<string,unknown>{return !!v&&typeof v==='object'&&!Array.isArray(v);}
const pair=(n:unknown):n is number=>Number.isSafeInteger(n)&&Number(n)>=0&&Number(n)<=20;

/** Authorization uses actual college-local TODAY, never getSchedule's
 * next/last-day display fallback. No network or side effects. */
export function announcementGroupForToday(schedule:unknown,teacher:string,requestedGroup:string,pairNumber:number,now:Date=new Date()):string|null {
  if(!isRecord(schedule)||!Number.isFinite(now.getTime())||schedule.dateIso!==collegeDate.format(now)||
    schedule.stale!==false||schedule.ordinaryUnavailable===true||schedule.sourceIncomplete===true||
    typeof schedule.fetchedAtMs!=='number'||!Number.isFinite(schedule.fetchedAtMs)||now.getTime()-schedule.fetchedAtMs>300_000||
    schedule.fetchedAtMs-now.getTime()>60_000||!validGroup(requestedGroup)||!pair(pairNumber)||
    !isRecord(schedule.groups)||!Array.isArray(schedule.bells)||!schedule.bells.length)return null;
  const matches=Object.keys(schedule.groups).filter(name=>validGroup(name)&&normalizeGroupName(name)===normalizeGroupName(requestedGroup));
  if(matches.length!==1)return null;
  const group=matches[0], row=schedule.groups[group], bells=schedule.bells;
  if(!Array.isArray(row)||!row.length||
    !row.every(slot=>isRecord(slot)&&pair(slot.pairNumber)&&typeof slot.isEmpty==='boolean'&&slot.sourceIncomplete!==true)||
    new Set(row.map(slot=>slot.pairNumber)).size!==row.length||
    !bells.every(b=>isRecord(b)&&pair(b.pairNumber)&&row.some(slot=>slot.pairNumber===b.pairNumber)))return null;
  const lesson=row.find(slot=>slot.pairNumber===pairNumber);
  return lesson&&!lesson.isEmpty&&Array.isArray(lesson.teachers)&&lesson.teachers.every((name:unknown)=>typeof name==='string')&&
    lesson.teachers.some((name:string)=>normalizeTeacherName(name)===normalizeTeacherName(teacher)) ? group : null;
}
