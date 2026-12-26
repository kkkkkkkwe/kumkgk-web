import { useLayoutEffect, useRef, type CSSProperties, type KeyboardEvent, type ReactNode, type TouchEvent } from 'react';
import { Calendar, Users, Search, Clock, ChevronLeft, ChevronRight } from 'lucide-react';
import { displayDate } from './scheduleHelpers';
import { neighbour, swipeStep } from './scheduleGestures';

const pages = [
  ['SCHEDULE','Сегодня',Calendar], ['GROUPS','Группы',Users],
  ['DIRECTORY','Поиск',Search], ['BELLS','Звонки',Clock],
] as const;
export type AppTab = (typeof pages)[number][0];
const reduce = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const weekday = new Intl.DateTimeFormat('ru-RU',{ weekday:'short',timeZone:'UTC' });
const label = new Intl.DateTimeFormat('ru-RU',{ weekday:'long',day:'numeric',month:'long',year:'numeric',timeZone:'UTC' });

export function SectionNav({active,onSelect}:{active:AppTab;onSelect:(page:AppTab)=>void}) {
  const index = pages.findIndex(([page])=>page===active);
  return <nav className="kgk-nav" aria-label="Разделы">
    <div className="kgk-nav-shell">
      <div className="kgk-nav-kicker" aria-hidden="true">КГК <span> / </span> Расписание</div>
      <div className="kgk-nav-grid" style={{'--nav-index':index} as CSSProperties}>
        <span className="kgk-nav-indicator" aria-hidden="true" />
        {pages.map(([page,title,Icon])=>
          <button type="button" className="kgk-nav-link" key={page} onClick={()=>onSelect(page)}
            aria-current={page===active?'page':undefined}>
            <Icon size={20} aria-hidden="true" strokeWidth={page===active?2.3:1.9}/><span>{title}</span>
          </button>)}
      </div>
    </div>
  </nav>;
}

type DateProps = {dates:string[]; value:string; today:string; onChange:(d:string)=>void};
export function DateRail({ dates,value,today,onChange,compact=false,caption }:DateProps&{compact?:boolean;caption?:string}) {
  const selected = Math.max(0,dates.indexOf(value));
  const scroller = useRef<HTMLDivElement>(null);
  const initialized = useRef(false);
  useLayoutEffect(()=>{
    const rail=scroller.current, item=rail?.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
    if(!rail || !item) return;
    const reveal=(animate:boolean)=>{
      const r=rail.getBoundingClientRect(), b=item.getBoundingClientRect();
      let delta=0;
      if (b.left<r.left+4) delta=b.left-r.left-4;
      else if(b.right>r.right-4) delta=b.right-r.right+4;
      if(delta) rail.scrollTo({left:rail.scrollLeft+delta,behavior:animate && !reduce()?'smooth':'instant'});
    };
    reveal(initialized.current);
    initialized.current=true;
    const adjust=()=>reveal(false);
    window.addEventListener('resize',adjust);
    return ()=>window.removeEventListener('resize',adjust);
  },[value,selected,dates.length]);

  function arrow(e:KeyboardEvent<HTMLButtonElement>,i:number) {
    const n=e.key==='Home'?0:e.key==='End'?dates.length-1:e.key==='ArrowRight'?i+1:e.key==='ArrowLeft'?i-1:null;
    if(n===null) return;
    e.preventDefault();
    if(n<0 || n>=dates.length) return;
    onChange(dates[n]);
    scroller.current?.querySelectorAll<HTMLButtonElement>('button')[n]?.focus({ preventScroll:true });
  }
  return <section className={compact?"kgk-dates kgk-date-compact":"kgk-dates"} data-caption={caption?true:undefined} aria-label={caption??"Дата расписания"}>
    <div className="kgk-date-heading">
      <label htmlFor="kgk-date">{caption??"Дата расписания"}</label>
      <select id="kgk-date" value={value} onChange={e=>onChange(e.target.value)}>
        {dates.map(d=><option key={d} value={d}>{d===today?'Сегодня · ':''}{displayDate(d)}{d.slice(0,4)!==today.slice(0,4)?' '+d.slice(0,4):''}</option>)}
      </select>
    </div>
    {!compact&&<div className="kgk-rail-row">
      <button type="button" className="kgk-step" aria-label="Предыдущая дата" disabled={selected<=0}
        onClick={()=>{const d=neighbour(dates,value,-1); if(d) onChange(d);}}><ChevronLeft size={18}/></button>
      <div className="kgk-rail-scroll" ref={scroller}>
        <div className="kgk-rail" role="group" aria-label="Выбор дня" style={{'--selected-index':selected} as CSSProperties}>
          <span className="kgk-rail-indicator" aria-hidden="true"/>
          {dates.map((iso,i)=>{
            const day=new Date(iso+'T12:00:00Z');
            return <button type="button" key={iso} className="kgk-date-cell" aria-pressed={iso===value}
              aria-label={(iso===today?'Сегодня, ':'')+label.format(day)}
              tabIndex={i===selected?0:-1} onKeyDown={e=>arrow(e,i)} onClick={()=>onChange(iso)}>
              <span>{iso===today?'Сегодня':weekday.format(day)}</span><strong>{day.getUTCDate()}</strong>
            </button>;
          })}
        </div>
      </div>
      <button type="button" className="kgk-step" aria-label="Следующая дата" disabled={selected>=dates.length-1}
        onClick={()=>{const d=neighbour(dates,value,1);if(d) onChange(d);}}><ChevronRight size={18}/></button>
    </div>}
    <span className="sr-only" aria-live="polite" aria-atomic="true">{label.format(new Date(value+'T12:00:00Z'))}</span>
  </section>;
}

type TouchStart = {id:number; x:number; y:number; t:number; date:string};
export function SwipeDay({dates,value,onChange,children}:Omit<DateProps,'today'>&{children:ReactNode}) {
  const start=useRef<TouchStart|null>(null), page=useRef<HTMLDivElement>(null);
  const previous=useRef(value);
  useLayoutEffect(()=>{
    const last=previous.current; previous.current=value;
    if(last===value || reduce() || !page.current?.animate) return;
    const distance=value>last?14:-14;
    const animation=page.current.animate([{opacity:.78,transform:'translateX('+distance+'px)'},{opacity:1,transform:'translateX(0)'}],{duration:165,easing:'cubic-bezier(.16,1,.3,1)'});
    return ()=>animation.cancel();
  },[value]);
  const clear=()=>{start.current=null;};
  function begin(e:TouchEvent<HTMLDivElement>) {
    clear();
    const p=e.touches[0];
    if(e.touches.length!==1 || p.clientX<24 || p.clientX>window.innerWidth-24 ||
      (e.target as Element).closest('button,a,input,select,textarea,[role="button"],[contenteditable],.scroll-x')) return;
    start.current={id:p.identifier,x:p.clientX,y:p.clientY,t:e.timeStamp,date:value};
  }
  function move(e:TouchEvent<HTMLDivElement>) {
    const s=start.current;
    if(!s) return;
    const p=e.touches[0];
    if(e.touches.length!==1 || p.identifier!==s.id || (Math.abs(p.clientY-s.y)>14 && Math.abs(p.clientY-s.y)>Math.abs(p.clientX-s.x))) clear();
  }
  function end(e:TouchEvent<HTMLDivElement>) {
    const s=start.current; clear();
    if(!s || s.date!==value || e.touches.length) return;
    const p=Array.from(e.changedTouches).find(t=>t.identifier===s.id);
    if(!p) return;
    const step=swipeStep(p.clientX-s.x,p.clientY-s.y,e.currentTarget.clientWidth,e.timeStamp-s.t);
    const next=step?neighbour(dates,value,step):undefined;
    if(next) onChange(next);
  }
  return <div onTouchStart={begin} onTouchMove={move} onTouchEnd={end} onTouchCancel={clear} className="kgk-swipe-zone">
    <div ref={page} className="space-y-3">{children}</div>
  </div>;
}
