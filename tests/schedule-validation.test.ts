import {test} from 'node:test';
import assert from 'node:assert/strict';
import {isScheduleData,ownGroupSlots,safeGroupName,validDiffStore} from '../src/scheduleValidation.ts';

const bell={pairNumber:1,timeSpan:'09:00–10:30',halves:[],label:'1 пара'};
const slot={...bell,title:'Предмет',teachers:[],details:[],room:'44',building:'Корпус 1',rawRoom:'44',isEmpty:false,isCustomTime:false};
const base={dateIso:'2026-12-26',dateText:'26 декабря',weekdayText:'суббота',groups:{'1ТОР-23':[slot]},bells:[bell],fetchedAtMs:1000,session:{status:'current',fetchedAtMs:1000,calendar:{groups:['1ТОР-23'],events:[],notes:{}}}};
test('Deep-link group IDs use safe parser-compatible alphabet and own array only',()=>{
  for(const v of ['__proto__','constructor','PrOtOtYpE','toString','<script>','x'.repeat(500),null]) {
    // toString may normalize to harmless TOSTRING; inherited property is never accepted.
    if(v!=='toString')assert.equal(safeGroupName(v),null);
    assert.equal(ownGroupSlots(base.groups,typeof v==='string'?v:null),undefined);
  }
  assert.equal(safeGroupName(' 1тор-23 '),'1ТОР-23');
  assert.deepEqual(ownGroupSlots(base.groups,'1ТОР-23'),[slot]);
  assert.equal(ownGroupSlots(JSON.parse('{"__proto__":[]}'),'__proto__'),undefined);
});
test('Valid ordinary and session-only fallback pass; malformed cache/API fails before render',()=>{
  assert.equal(isScheduleData(base),true);
  assert.equal(isScheduleData({...base,dateIso:null,groups:{},days:[],bells:[],fetchedAtMs:null,stale:true,ordinaryUnavailable:true}),true);
  for(const bad of [{...base,days:{}},{...base,days:[{...base,dateIso:'2026-02-31'}]},
    {...base,groups:{...base.groups,'2ТОР-23':null}},{...base,groups:JSON.parse('{"__proto__":[]}')},{...base,groups:{'1ТОР-23':[null]}},
    {...base,groups:{'1ТОР-23':[{...slot,teachers:null}]}},{...base,groups:{'1ТОР-23':[{...slot,title:{html:'<script>'}}]}},
    {...base,session:{...base.session,calendar:{...base.session.calendar,events:[null]}}},{...base,bells:[{}]}])assert.equal(isScheduleData(bad),false);
});
test('Corrupt stored snapshots are discarded before fingerprinting or comparing',()=>{
  const snap=[{...slot,groups:[]}];
  const good={prevSlots:null,currSlots:snap,dismissed:false};
  const output=validDiffStore(JSON.parse(JSON.stringify({good,broken:{...good,currSlots:[null]},broken2:{...good,prevSlots:[{}]},broken3:{...good,currSlots:[{...snap[0],teachers:undefined}]}})));
  assert.deepEqual(Object.keys(output),['good']);assert.deepEqual(output.good.currSlots,snap);
});
