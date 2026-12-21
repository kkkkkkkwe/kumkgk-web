import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSessionCalendar } from '../server/sessionCalendar.ts';

// Reduced from the official 1st-semester 2026–27 Word-exported tables: dates are columns;
// the publisher prints times BELOW EACH table, not in the dated cell.
const row = (...cells: string[]) => '<tr>' + cells.map(c => '<td><p>' + c + '</p></td>').join('') + '</tr>';
const table = (...rows: string[]) => '<table>' + rows.join('') + '</table>';
const headings = (...dates: string[]) => row('группа','посл.день занятий', ...dates, 'Примечание');
const footer = '<p>Начало экзамена&nbsp;&nbsp;09.00</p><p>Начало консультаций&nbsp;16.00</p>';

test('official cases: only dated cells become exams; practice period is a note, not invented daily lessons', () => {
  const html = table(headings('16.11.26 понедельник','26.12.26 суббота'),
    row('1ТОР-23','13.11.2026','Охрана труда <br>Ауд. 58 кор.1','ПМ.01 Экзамен квалификационный (комиссия) <br>Ауд.44 кор.2','ПП.01 с 23.11.26г. по 25.12.26г.')) +
    footer + '<p>УТВЕРЖДЕНО</p>' + table(headings('19.12.26 суббота', '21.12.26 понедельник'),
      row('1ЭЭО-26','18.12.2026','&nbsp;','Математика <br> Ауд.70 кор.1','')) + footer;
  const r = parseSessionCalendar(html);
  assert.deepEqual(r.groups,['1ТОР-23','1ЭЭО-26']);
  assert.equal(r.events.length,3);
  assert.equal(r.notes['1ТОР-23'],'ПП.01 с 23.11.26г. по 25.12.26г.');
  assert.deepEqual(r.events.at(-1), { group:'1ТОР-23', dateIso:'2026-12-26', start:'09:00', end:null, room:'Ауд. 44', building:'Корпус 2', title:'ПМ.01 Экзамен квалификационный (комиссия)' });
  assert.deepEqual(r.events[1], { group:'1ЭЭО-26', dateIso:'2026-12-21', start:'09:00', end:null, room:'Ауд. 70', building:'Корпус 1', title:'Математика' });
});

test('each table and nested heading gets its own dates and clock; leave unspecified data unknown', () => {
  const first = table(headings('10.1<span>1</span> .26 вторник'), row('1ТОР-23','06.11.26','МДК.01.08 Ауд.70',''),
    headings('20.02.27 суббота'), row('1ГС-25','04.12.26','Экзамен Мастерские кор.2',''));
  const second = table(headings('26.12.26 суббота'), row('1ЭЭО-26','18.12.26','Экзамен Уад.58 корп.1',''),
    row('1ИСП-23','06.11.26','Консультация А уд.9 корп.2',''));
  const r = parseSessionCalendar(first + '<p>Начало консультаций 14.30</p><p>УТВЕРЖДЕНО</p>' + second + footer);
  const a = r.events.find(x=>x.group==='1ТОР-23')!;
  assert.equal(a.dateIso,'2026-11-10'); assert.equal(a.start,null); assert.equal(a.end,null); assert.equal(a.building,'');
  const b = r.events.find(x=>x.group==='1ГС-25')!;
  assert.equal(b.dateIso,'2027-02-20'); assert.equal(b.room,'Мастерские'); assert.equal(b.start,null);
  assert.equal(r.events.find(x=>x.group==='1ЭЭО-26')?.room,'Ауд. 58');
  const c = r.events.find(x=>x.group==='1ИСП-23')!;
  assert.equal(c.room,'Ауд. 9'); assert.equal(c.start,'16:00');
});

test('an explicit exam time supersedes a footnote; a timestamp is not an implicit duration', () => {
  const r = parseSessionCalendar(table(headings('20.12.26','21.12.26'), row('1ЭЭО-26','','МДК.04.01 в 11.30 Ауд.55кор.1','История 13:15–14:45','')) + footer);
  assert.deepEqual(r.events.map(e=>[e.start,e.end,e.room,e.building]), [['11:30',null,'Ауд. 55','Корпус 1'],['13:15','14:45','','']]);
});

test('fail closed on interstitial, invalid dates or changed column structure rather than declaring rooms free', () => {
  for (const html of ['<html>Временно недоступно</html>', table(headings('31.02.26'),row('1ТОР-23','','ПМ.01','')),
    table(headings('10.11.26'),row('1ТОР-23','','ПМ.01','добавлен столбец',''))]) assert.throws(()=>parseSessionCalendar(html));
});
