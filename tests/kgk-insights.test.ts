import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseScheduleHtml} from '../server/scheduleService.js';
import {buildDirectoryIndex,toCompactSnapshots,type LessonSlot,type ScheduleData,type DirectoryEntry} from '../src/scheduleHelpers.js';
import {searchDirectory,canTrackGroupDay,compareConfirmedSlots,canShowFreeRoomList,verifiedFreeRooms,roomAvailability} from '../src/lib/kgkInsights.js';

const now=new Date('2026-12-26T05:30:00Z'); // 10:30 in Kumertau, not the browser's locale
const bell=(n:number,timeSpan:string)=>({pairNumber:n,label:n+' пара',timeSpan,halves:[]});
const bells=[bell(1,'09:00–10:00'),bell(2,'11:00–12:00'),bell(3,'13:00–14:00')];
const slot=(i:number,title:string,building='Корпус 1',room='Ауд. 70'):LessonSlot=>({...bells[i-1],isEmpty:!title,isCustomTime:false,
  title,teachers:title?['Семёнов И. И.']:[],groups:[],details:[],room:title?room:'',rawRoom:title?[room,building].filter(Boolean).join(' · '):'',building:title?building:''});
const group='1ТОР-23', date='2026-12-26';
const base=():ScheduleData=>({dateIso:date,dateText:'26 декабря',weekdayText:'суббота',fetchedAtMs:+now,bells,groups:{
  [group]:[slot(1,'Математика'),slot(2,'Химия'),slot(3,'')], '2ГС-25':[slot(1,''),slot(2,''),slot(3,'Практика','Корпус 2')]},
  session:{status:'current',calendar:{groups:[group],notes:{},events:[]},fetchedAtMs:+now}});
const entry=(name:string,teacher:boolean,building=''):DirectoryEntry=>({id:name,name,isTeacher:teacher,building,slots:[]});
test('Search compact groups, identical Latin shapes, case, punctuation, synonyms; returns navigable entry',()=>{
 const teacher=entry('Семёнов И. И.',true),room=entry('Ауд. 70 · Корпус 1',false,'Корпус 1');
 const dir={teachers:[teacher],rooms:[room]};
 for(const q of ['1тор23','1TOP–23','гр. 1 тор 23'])assert.deepEqual(searchDirectory(q,[group],dir),[{kind:'group',name:group}]);
 for(const q of ['семенов и и','преподаватель семёнов']){const hit=searchDirectory(q,[group],dir)[0];assert.equal(hit?.kind,'teacher');assert.ok('entry' in hit&&hit.entry===teacher);}
 for(const q of ['70','каб. 70','ауд 70 корп 1'])assert.deepEqual(searchDirectory(q,[group],dir),[{kind:'room',name:room.name,entry:room}]);
 assert.deepEqual(searchDirectory('не существует',[group],dir),[]);assert.deepEqual(searchDirectory(' ',[group],dir),[]);
});
test('Exact numbered room ranks ahead of partial matches and duplicate matches appear once',()=>{
 const a=entry('Ауд. 14',false,'Корпус 1'),b=entry('Ауд. 140',false,'Корпус 1');
 assert.deepEqual(searchDirectory('14',['14А'],{teachers:[],rooms:[b,a,a]},1).map(h=>h.name),['Ауд. 14']);
});
test('Group/day snapshots require the right explicit, fresh and complete ordinary row',()=>{
 const s=base();assert.equal(canTrackGroupDay(s,group,date,+now),true);
 assert.equal(canTrackGroupDay(s,'other',date,+now),false);assert.equal(canTrackGroupDay(s,group,'2026-12-27',+now),false);
 for(const bad of [{...s,stale:true},{...s,ordinaryUnavailable:true},{...s,groups:{} as ScheduleData['groups']},{...s,fetchedAtMs:undefined},{...s,fetchedAtMs:+now-300001},
  {...s,groups:{[group]:s.groups[group].slice(0,2)}},{...s,groups:{[group]:s.groups[group].map((x,i)=>i===1?{...x,sourceIncomplete:true}:x)}},
  {...s,groups:{[group]:[slot(1,''),slot(1,'Химия'),slot(2,'Химия'),slot(3,'')]}}])
   assert.equal(canTrackGroupDay(bad,group,date,+now),false);
});
test('Truncated HTML cell is not an explicit empty dash on a published day',()=>{
 const parse=(last:string)=>parseScheduleHtml('<p>На 26 декабря 2026 г.</p><table><tr><th>Группа</th><th>1 пара</th><th>2 пара</th></tr><tr><td>время</td><td>09:00–10:00</td><td>11:00–12:00</td></tr><tr><td>'+group+'</td><td>Математика</td>'+last+'</tr></table>',date);
 for(const [html,want] of [['',false],['<td>–</td>',true]] as const){const s={...parse(html),fetchedAtMs:+now};
   assert.equal(s.groups[group][1].isEmpty,true);assert.equal(Boolean(s.groups[group][1].sourceIncomplete),!want);assert.equal(canTrackGroupDay(s,group,date,+now),want);}
});
test('Changes only for explicit slots; distinct replacement/room, reliable addition/removal and single unique move',()=>{
 const compact=(ss:LessonSlot[])=>toCompactSnapshots(ss);
 const prev=compact([slot(1,'Английский'),slot(2,''),slot(3,'Математика')]);
 assert.equal(compareConfirmedSlots(prev,prev).totalChanges,0);
 assert.equal(compareConfirmedSlots(prev,prev.slice(0,2)).totalChanges,0);
 assert.equal(compareConfirmedSlots(prev,compact([slot(1,''),slot(2,''),slot(3,'Математика')])).removed[0].pairNumber,1);
 const replaced=compareConfirmedSlots(prev,compact([slot(1,'Химия'),slot(2,'Практика'),slot(3,'Математика','Корпус 1','Ауд. 15')]));
 assert.deepEqual(replaced.items.map(x=>x.kind),['CHANGED','ADDED','CHANGED']);assert.ok(replaced.byPair[3].summary.includes('15'));
 const moved=compareConfirmedSlots(prev,compact([slot(1,''),slot(2,'Английский'),slot(3,'Математика')]));
 assert.equal(moved.totalChanges,1);assert.equal(moved.byPair[2].badges[0],'Перенос пары');assert.equal(moved.removed.length,0);
});
test('Same room number in two buildings and custom-time overlaps are checked by actual intervals',()=>{
 const s=base(),a=s.groups[group][0]; a.isCustomTime=true;a.timeSpan='10:15–11:15';
 assert.equal(canShowFreeRoomList(s,now),true);
 assert.equal(roomAvailability(s,'каб. 70','Корпус 1',now).kind,'busy');
 assert.deepEqual(roomAvailability(s,'Ауд. 70 · Корпус 2','Корпус 2',now),{kind:'free-until',label:'По расписанию свободна до 13:00 · 150 мин',minutes:150});
 assert.deepEqual(verifiedFreeRooms(s,2,now).map(r=>r.building),['Корпус 2']);
 a.timeSpan='11:55–12:15';s.groups[group][1]=slot(2,'');
 assert.ok(!verifiedFreeRooms(s,2,now).some(r=>r.building==='Корпус 1'));
 assert.equal(roomAvailability(s,'Ауд. 999','Корпус 1',now).kind,'unknown');
});
test('Current date at UTC+5, after last booking, different day and session-source freshness',()=>{
 const s=base();assert.equal(roomAvailability(s,'70','1',now).minutes,30);
 const late=new Date('2026-12-26T14:00:00Z');const later={...s,fetchedAtMs:+late,session:{...s.session!,fetchedAtMs:+late}};
 assert.equal(roomAvailability(later,'70','1',late).kind,'no-more');
 const midnight=new Date('2026-12-26T19:00:00Z');const next={...s,fetchedAtMs:+midnight,session:{...s.session!,fetchedAtMs:+midnight}};
 assert.equal(roomAvailability(next,'70','1',midnight).kind,'unknown');
 for(const bad of [{...s,ordinaryUnavailable:true},{...s,stale:true},{...s,fetchedAtMs:+now-300001},{...s,groups:{} as ScheduleData['groups']},{...s,session:undefined},
 {...s,session:{...s.session!,status:'stale' as const}},{...s,session:{...s.session!,fetchedAtMs:+now-1800001}},
 {...s,groups:{[group]:s.groups[group].slice(1)}}]){
  assert.equal(canShowFreeRoomList(bad,now),false);assert.deepEqual(verifiedFreeRooms(bad,1,now),[]);assert.equal(roomAvailability(bad,'70','1',now).kind,'unknown');
 }
});
test('Session with unknown end or room and simultaneous overlap cannot make a safe free timer',()=>{
 const s=base(),ev={dateIso:date,group,title:'Экзамен',room:'Ауд. 70',building:'Корпус 2',start:'10:00',end:null};
 s.session!.calendar!.events.push(ev);
 assert.equal(roomAvailability(s,'70','2',now).kind,'unknown');assert.ok(!verifiedFreeRooms(s,2,now).some(x=>x.building==='Корпус 2'));
 ev.start='10:45';assert.equal(roomAvailability(s,'70','2',now).minutes,15);
 ev.room='';assert.equal(canShowFreeRoomList(s,now),false);assert.equal(roomAvailability(s,'70','1',now).kind,'unknown');
 ev.room='Ауд. 70';ev.building='';ev.start='10:05';assert.equal(roomAvailability(s,'70','1',now).kind,'unknown');
});


test('Directory preserves same-number rooms in separate buildings and joins equivalent session labels',()=>{
 const s=base();for(const slots of Object.values(s.groups))for(const x of slots)if(!x.isEmpty){x.rawRoom='70';x.room='70';}
 s.session!.calendar!.events.push({dateIso:date,group,title:'Экзамен',room:'Ауд. 70',building:'корп. 2',start:'17:00',end:null});
 const d=buildDirectoryIndex(s);assert.equal(d.rooms.length,2);
 assert.equal(new Set(d.rooms.map(r=>r.id)).size,2);assert.equal(searchDirectory('70',[],d).length,2);
 for(const room of d.rooms)assert.ok(room.slots.length && room.slots.every(row=>row.building===room.building));
});
test('Building-only reassignment is visible; reordering identical teachers and groups is not a change',()=>{
 const a={...slot(1,'Математика'),room:'70',rawRoom:'70',teachers:['Егоров','Антонов'],groups:['2ГС-25',group]};
 const b={...a,teachers:[...a.teachers].reverse(),groups:[...a.groups].reverse()};
 assert.equal(compareConfirmedSlots(toCompactSnapshots([a]),toCompactSnapshots([b])).totalChanges,0);
 const d=compareConfirmedSlots(toCompactSnapshots([a]),toCompactSnapshots([{...b,building:'Корпус 2'}]));
 assert.deepEqual(d.items[0].badges,['Смена корпуса']);
});
test('A group header without any cells marks this date partial even when its other group is complete',()=>{
 const s:ScheduleData={...parseScheduleHtml('<p>На 26 декабря 2026 г.</p><table><tr><th>Группа</th><th>1 пара</th></tr><tr><td>время</td><td>09:00–10:00</td></tr><tr><td>'+group+'</td><td>Математика</td></tr><tr><td>2ГС-25</td></tr></table>',date),fetchedAtMs:+now,session:base().session};
 assert.equal(s.sourceIncomplete,true);assert.equal(canShowFreeRoomList(s,now),false);
});

test('The legacy display guess by room number is not evidence that the source named this campus',()=>{
 const make=(addr:string):ScheduleData=>({...parseScheduleHtml('<p>На 26 декабря 2026 г.</p><table><tr><th>Группа</th><th>1 пара</th></tr><tr><td>время</td><td>09:00–12:00</td></tr><tr><td>'+group+'</td><td>Математика<br>ауд. 70'+addr+'</td></tr></table>',date),fetchedAtMs:+now,session:base().session});
 const guessed=make('');assert.equal(guessed.groups[group][0].building,'Корпус 1');assert.equal(guessed.groups[group][0].sourceBuilding,'');
 assert.equal(buildDirectoryIndex(guessed).rooms[0].building,'');assert.equal(roomAvailability(guessed,'70','2',now).kind,'unknown');
 const explicit=make('<br>корп. 2');assert.equal(buildDirectoryIndex(explicit).rooms[0].building,'Корпус 2');
 assert.equal(roomAvailability(explicit,'70','2',now).kind,'busy');
});
