import test from 'node:test';
import assert from 'node:assert/strict';
import {announcementGroupForToday} from '../server/announcementEligibility.ts';
const now=new Date('2026-12-25T20:20:00.000Z'); // 26 December, 01:20 in Kumertau.
const group='1ТОР-23',teacher='Иванов Иван Иванович';
const fixture={dateIso:'2026-12-26',stale:false,fetchedAtMs:+now,bells:[{pairNumber:1},{pairNumber:2}],
 groups:{[group]:[{pairNumber:1,isEmpty:false,teachers:[teacher]},{pairNumber:2,isEmpty:true,teachers:[]}]}};
test('Announcement eligibility is confined to assigned published lesson, on college TODAY',()=>{
 assert.equal(announcementGroupForToday(fixture,teacher,group,1,now),group);
 assert.equal(announcementGroupForToday(fixture,teacher,'2ТОР-23',1,now),null);
 assert.equal(announcementGroupForToday(fixture,'Другой Преподаватель',group,1,now),null);
 assert.equal(announcementGroupForToday(fixture,teacher,group,2,now),null);
 for(const d of ['2026-12-25','2026-12-27'])assert.equal(announcementGroupForToday({...fixture,dateIso:d},teacher,group,1,now),null);
});
test('Stale, fallback, malformed and incomplete timetable cannot authorize a notice',()=>{
 const bad:unknown[]=[{...fixture,stale:true},{...fixture,ordinaryUnavailable:true},{...fixture,sourceIncomplete:true},{...fixture,fetchedAtMs:+now-300_001},
  {...fixture,fetchedAtMs:+now+60_001},{...fixture,bells:[]},{...fixture,groups:{[group]:fixture.groups[group].slice(0,1)}},
  {...fixture,groups:{[group]:fixture.groups[group].map((s,i)=>i===1?{...s,sourceIncomplete:true}:s)}},{...fixture,groups:{[group]:[null]}}];
 for(const d of bad) assert.equal(announcementGroupForToday(d,teacher,group,1,now),null);
});
