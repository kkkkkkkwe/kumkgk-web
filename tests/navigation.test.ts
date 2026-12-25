import { test } from 'node:test';
import assert from 'node:assert/strict';
import {neighbour,swipeStep} from '../src/scheduleGestures.ts';
test('horizontal movement requires deliberate distance, direction and release',()=>{
  assert.equal(swipeStep(-80,6,390,300),1);
  assert.equal(swipeStep(70,-7,320,250),-1);
  for (const [x,y,t] of [[-25,0,180],[-80,65,250],[10,-90,300],[-80,0,1200]]) assert.equal(swipeStep(x,y,390,t),0);
});
test('date navigation follows available entries and never wraps or fabricates dates',()=>{
  const dates=['2026-12-25','2026-12-26','2026-12-29'];
  assert.equal(neighbour(dates,dates[1],1),dates[2]);
  assert.equal(neighbour(dates,dates[1],-1),dates[0]);
  assert.equal(neighbour(dates,dates[2],1),undefined);
  assert.equal(neighbour(dates,dates[0],-1),undefined);
  assert.equal(neighbour(dates,'unknown',1),undefined);
});
