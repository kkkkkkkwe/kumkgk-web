import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseScheduleHtml} from '../server/scheduleService.js';
import {canSuggestRooms, collegeIso, findFreeRooms, publishedGroups, roomSessionAt,selectDay, type ScheduleData} from '../src/scheduleHelpers.js';

const h='<tr><th>Группа</th><th>1 пара</th><th>2 пара</th></tr><tr><td>время</td><td>08:30–10:05</td><td>10:15–11:50</td></tr>';
const g=(name:string,first:string,second='–')=>'<tr><td>'+name+'</td><td>'+first+'</td><td>'+second+'</td></tr>';
const mark=(day:number)=>'<tr><td colspan="3">'+day+' декабря 2026 г. (понедельник)</td></tr>';
const doc='<table>'+h+mark(21)+g('1ГС-26','Русский язык, ауд. 62 корп.1','Математика, ауд. 70 корп.1')+g('1ПК-26','–','Химия, ауд. 70 корп.2')+mark(22)+g('1ГС-26','Биология, ауд. 74 корп.1')+'</table>';
const ordinary=parseScheduleHtml(doc,'2026-12-21');
const exam={group:'1ЭЭО-26',dateIso:'2026-12-21',start:'09:00',end:null,room:'Ауд. 70',building:'Корпус 1',title:'Математика'};
const data:ScheduleData={...ordinary, session:{status:'current',fetchedAtMs:1,calendar:{notes:{'1ТОР-23':'ПП.01 до 25.12.26'},groups:['1ТОР-23','1ЭЭО-26'],events:[exam,{...exam,group:'1ТОР-23',dateIso:'2026-12-26',room:'Ауд. 44',building:'Корпус 2',title:'ПМ.01'}]}}};
test('One table with date rows: preserve every day and no other-group fallback',()=>{
  assert.equal(ordinary.days.length,2);
  assert.equal(ordinary.days[0].groups['1ГС-26'][0].room,'Ауд. 62');
  const tomorrow=selectDay(data,'2026-12-22')!;
  assert.equal(tomorrow.groups['1ГС-26'][0].title,'Биология');
  assert.equal(tomorrow.groups['1ПК-26'],undefined);
  assert.deepEqual(selectDay(data,'2026-12-26')?.groups,{});
  assert.ok(publishedGroups(data).includes('1ТОР-23'));
});
test('Separate dated tables are not merged or dropped',()=>{
 const p=parseScheduleHtml('<p>На 21 декабря 2026 г.</p><table>'+h+g('1ГС-26','Язык')+'</table><p>На 22 декабря 2026 г.</p><table>'+h+g('1ПК-26','Химия')+'</table>','2026-12-22');
 assert.equal(p.days.length,2);assert.equal(p.dateIso,'2026-12-22');assert.deepEqual(Object.keys(p.groups),['1ПК-26']);
});
test('Exam beginning inside a pair takes room+building; unknown end cannot be free later',()=>{
  assert.equal(roomSessionAt(data,'Ауд. 70 · Корпус 1','Корпус 1','08:30–10:05').length,1);
  assert.equal(roomSessionAt(data,'Ауд. 70','Корпус 1','10:15–11:50').length,1);
  assert.equal(roomSessionAt(data,'Ауд. 70','Корпус 2','08:30–10:05').length,0);
  assert.equal(roomSessionAt(data,'Ауд. 70','Корпус 1','07:00–09:00').length,0);
  assert.ok(!findFreeRooms(data,1).some(r=>r.room==='Ауд. 70 · Корпус 1'));
  assert.ok(findFreeRooms(data,1).some(r=>r.room==='Ауд. 70 · Корпус 2'));
});
test('Stale, unknown-room and missing session records cannot certify empty rooms',()=>{
 const s=data.session!, cal=s.calendar!;
 for(const bad of [{...data,stale:true},{...data,session:undefined},{...data,session:{...s,status:'unavailable' as const}},{...data,session:{...s,calendar:{...cal,events:[{...exam,room:''}]}}}]){
   assert.equal(canSuggestRooms(bad),false);assert.deepEqual(findFreeRooms(bad,1),[]);
 }
});
test('Kumertau date switches at UTC+5, not the browser timezone',()=>{
 assert.equal(collegeIso(new Date('2026-12-21T19:01:00Z')),'2026-12-22');
});
test('Session stays readable if normal timetable is absent, without inventing a publication date', async()=>{
 const {getSchedule}=await import('../server/scheduleService.js');
 const orig=globalThis.fetch;
 globalThis.fetch=async (url)=>String(url).endsWith('/raspisanie-sessii') ? new Response('<table><tr><td>группа</td><td>посл.день занятий</td><td>26.12.26 суббота</td><td>Примечание</td></tr><tr><td>1ТОР-23</td><td>13.11.26</td><td>ПМ.01 Ауд.44 кор.2</td><td>ПП.01 до 25.12.26</td></tr></table><p>Начало экзамена 09.00</p>',{headers:{'content-type':'text/html'}}) : new Response('unavailable',{status:503});
 try {const payload=await getSchedule(true);assert.equal(payload.ordinaryUnavailable,true);assert.equal(payload.stale,true);assert.equal(payload.dateIso,null);assert.equal(payload.fetchedAtMs,null);assert.equal((payload.session as ScheduleData['session'])?.calendar?.events[0]?.room,'Ауд. 44');}
 finally{globalThis.fetch=orig;}
});
