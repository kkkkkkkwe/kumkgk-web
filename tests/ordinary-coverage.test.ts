import test from 'node:test';
import assert from 'node:assert/strict';
import {computeLiveStatus,getVisibleSlots,ordinaryRowCoverage,ordinaryTableCoverage,withUnpublishedSlots,buildTeacherSlots,type ScheduleData,type LessonSlot} from '../src/scheduleHelpers.ts';
import {shouldRefreshVisibleSchedule} from '../src/dayInteractions.ts';
const d='2026-12-26',group='1ТОР-23';
const bells=[{pairNumber:1,timeSpan:'09:00–10:30',halves:[],label:'1 пара'},{pairNumber:2,timeSpan:'10:40–12:10',halves:[],label:'2 пара'},{pairNumber:3,timeSpan:'12:40–14:10',halves:[],label:'3 пара'}];
const make=(idx:number,active=false,missing=false):LessonSlot=>({...bells[idx],title:active?'Предмет':'',teachers:active?['Учитель']:[],details:[],room:active?'44':'',rawRoom:active?'44':'',building:active?'Корпус 1':'',isEmpty:!active,isCustomTime:false,...(missing?{sourceIncomplete:true}:{})});
const fixture=(slots:LessonSlot[]):ScheduleData=>({dateIso:d,dateText:'26 декабря',weekdayText:'суббота',groups:{[group]:slots},bells,stale:false,fetchedAtMs:1});

test('Published empty cell is distinguishable from incomplete or wholly missing cells',()=>{
 const partial=fixture([make(0,false,true),make(1),make(2,true)]);
 assert.equal(ordinaryTableCoverage(partial),'incomplete'); assert.equal(ordinaryRowCoverage(partial,partial.groups[group]),'incomplete');
 assert.equal(computeLiveStatus(partial,partial.groups[group],d,9*60+20).kind,'UNKNOWN');
 assert.equal(computeLiveStatus(partial,partial.groups[group],'2026-12-25',9*60+20).kind,'UNKNOWN');
 assert.deepEqual(getVisibleSlots(partial.groups[group]).map(s=>[s.pairNumber,!!s.sourceIncomplete]),[[1,true],[2,false],[3,false]]);
 const tail=fixture([make(0),make(1),make(2,false,true)]);
 assert.equal(getVisibleSlots(tail.groups[group]).length,3); assert.equal(computeLiveStatus(tail,tail.groups[group],d,600).kind,'UNKNOWN');
 const truncated=fixture([make(2,true)]);
 assert.deepEqual(withUnpublishedSlots(truncated,truncated.groups[group]).map(s=>[s.pairNumber,!!s.sourceIncomplete]),[[1,true],[2,true],[3,false]]);
 assert.deepEqual(withUnpublishedSlots(truncated,undefined),[]);
 assert.equal(buildTeacherSlots(partial,'Учитель')[0].sourceIncomplete,true);
});
test('Confirmed explicit zero and current lessons still behave correctly; incomplete other group is conservative',()=>{
 const empty=fixture([make(0),make(1),make(2)]);
 assert.equal(ordinaryRowCoverage(empty,empty.groups[group]),'complete');
 assert.equal(computeLiveStatus(empty,empty.groups[group],d,9*60+20).label,'Занятий нет');
 const valid=fixture([make(0,true),make(1),make(2,true)]);
 assert.equal(computeLiveStatus(valid,valid.groups[group],d,9*60+20).kind,'ACTIVE');
 const partial:ScheduleData={...valid,groups:{...valid.groups,'2ТОР-23':[make(0,false,true)]}};
 assert.equal(computeLiveStatus(partial,partial.groups[group],d,9*60+20).kind,'UNKNOWN');
});
test('Freshness-aware polling honors actual source age, manual request floor, hidden & offline states',()=>{
 const due=240_000;
 assert.equal(shouldRefreshVisibleSchedule(240_000,120_000,0,due,true,true),true); // 2-minute old server cache received
 assert.equal(shouldRefreshVisibleSchedule(240_000,150_000,0,due,true,true),false);
 assert.equal(shouldRefreshVisibleSchedule(270_000,150_000,0,due,true,true),true); // no skipped four-minute window
 assert.equal(shouldRefreshVisibleSchedule(300_000,0,0,due,false,true),false);
 assert.equal(shouldRefreshVisibleSchedule(300_000,0,0,due,true,false),false);
 assert.equal(shouldRefreshVisibleSchedule(120_000,0,null,due,true,true),true);
 assert.equal(shouldRefreshVisibleSchedule(300_000,220_000,220_000,due,true,true),false);
});
