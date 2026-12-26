import test from 'node:test';
import assert from 'node:assert/strict';
import {calendarDates,calendarViewDate} from '../src/calendarDates.ts';
import {type ScheduleData} from '../src/scheduleHelpers.ts';

const today='2026-12-26';
const day=(dateIso:string)=>({dateIso,dateText:dateIso,weekdayText:'учебный день',bells:[],groups:{}});
const event=(group:string,dateIso:string)=>({group,dateIso,start:'09:00',end:null,room:'Ауд. 44',building:'Корпус 2',title:'ПМ.01'});
const payload:ScheduleData={...day('2026-12-25'),days:[day('2026-12-21'),day('2026-12-25')],session:{status:'current',fetchedAtMs:1,calendar:{notes:{},groups:['1ТОР-23','1ПК-24','1ИСП-24'],events:[
 event('1ТОР-23',today),event('1ТОР-23','2026-12-22'),event('1ПК-24','2027-01-30'),event('1ИСП-24','2027-02-06'),event('1ЭЭО-24','2027-02-13'),event('1ГС-25','2027-02-20'),event('1ПК-24','2027-01-30')
]}}};
const ordinary=['2026-12-21','2026-12-25',today];
test('Personal calendar keeps ordinary dates and only own upcoming exams',()=>{
 assert.deepEqual(calendarDates(payload,today,{group:'1ТОР-23'}),ordinary);
 assert.deepEqual(calendarDates(payload,today,{group:'1ПК-24'}),[...ordinary,'2027-01-30']);
 assert.deepEqual(calendarDates(payload,today,{group:'1ИСП-24'}),[...ordinary,'2027-02-06']);
 assert.deepEqual(calendarDates(payload,today,{group:'1ЭЭО-24'}),[...ordinary,'2027-02-13']);
 assert.deepEqual(calendarDates(payload,today,{group:'1ГС-25'}),[...ordinary,'2027-02-20']);
 assert.deepEqual(calendarDates(payload,today,{group:null}),ordinary);
 assert.deepEqual(calendarDates(payload,today,{group:'1ГС-26'}),ordinary);
});
test('Global search retains all exam dates while teacher/bells do not invent session-only days',()=>{
 assert.deepEqual(calendarDates(payload,today,'institution'),[...ordinary,'2027-01-30','2027-02-06','2027-02-13','2027-02-20']);
 assert.deepEqual(calendarDates(payload,today,'ordinary'),ordinary);
 assert.deepEqual(calendarDates(null,today,{group:'1ПК-24'}),[today]);
});
test('Switching group or context cannot preserve another group session-only date',()=>{
 const jan='2027-01-30',feb='2027-02-06';
 assert.equal(calendarViewDate(calendarDates(payload,today,'institution'),jan,today),jan);
 assert.equal(calendarViewDate(calendarDates(payload,today,{group:'1ПК-24'}),jan,today),jan);
 assert.equal(calendarViewDate(calendarDates(payload,today,{group:'1ИСП-24'}),jan,today),today);
 assert.equal(calendarViewDate(calendarDates(payload,today,'ordinary'),feb,today),today);
 assert.equal(calendarViewDate(calendarDates(payload,today,{group:'1ТОР-23'}),'2026-12-21',today),'2026-12-21');
});
