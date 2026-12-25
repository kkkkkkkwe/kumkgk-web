import {test} from 'node:test';
import assert from 'node:assert/strict';
import {weekDates,pullIntent,isConfirmedLiveDay} from '../src/dayInteractions.ts';
test('date week uses college ISO, crosses month/year boundaries and starts Monday',()=>{
 assert.deepEqual(weekDates('2027-01-01'),['2026-12-28','2026-12-29','2026-12-30','2026-12-31','2027-01-01','2027-01-02','2027-01-03']);
 assert.equal(weekDates('2026-12-27')[0],'2026-12-21');
});
test('refresh accepts only downward direction, does not claim left or upward motion',()=>{
 assert.equal(pullIntent(5,6),'pending'); assert.equal(pullIntent(8,50),'pull'); assert.equal(pullIntent(80,4),'other');assert.equal(pullIntent(0,-90),'other');assert.equal(pullIntent(40,40),'other');
});
test('live presentation never claims past, future or stale/missing data is current',()=>{
 const day='2026-12-26'; assert.equal(isConfirmedLiveDay({dateIso:day},day),true);
 assert.equal(isConfirmedLiveDay({dateIso:'2026-12-25'},day),false);
 assert.equal(isConfirmedLiveDay({dateIso:day,stale:true},day),false);
 assert.equal(isConfirmedLiveDay({dateIso:day,ordinaryUnavailable:true},day),false);
});
