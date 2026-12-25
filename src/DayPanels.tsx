import React,{useEffect,useId,useRef,useState,type ReactNode,type RefObject} from 'react';
import {ChevronDown,ArrowDown,RefreshCw,CalendarDays} from 'lucide-react';
import {buildTeacherSlots,displayDate, ordinaryRowCoverage, ordinaryTableCoverage, type ScheduleData} from './scheduleHelpers';
import {weekDates,pullIntent,PULL_DISTANCE} from './dayInteractions';
import {ownGroupSlots} from './scheduleValidation';

export function ExpandPanel({children,title,meta,initial=false,className=''}:{children:ReactNode;title:ReactNode;meta?:ReactNode;initial?:boolean;className?:string}) {
  const [open,setOpen]=useState(initial);
  const id=useId();
  return <div className={'kgk-disclosure '+className}>
    <button type="button" className="kgk-class-toggle" aria-expanded={open} aria-controls={id} onClick={()=>setOpen(!open)}>
      <span className="min-w-0 flex-1 text-left"><span className="block font-semibold leading-snug">{title}</span>{meta && <span className="kgk-card-meta">{meta}</span>}</span>
      <ChevronDown className="kgk-disclosure-chevron" size={18} aria-hidden="true"/>
    </button>
    <div id={id} className="kgk-class-details kgk-fold" data-open={open} inert={!open} aria-hidden={!open}>
      <div>{children}</div>
    </div>
  </div>;
}

const weekday = new Intl.DateTimeFormat('ru-RU',{ weekday:'long',timeZone:'UTC' });
export function WeeklySchedule({selected,available,payload,group,teacher,onDate}:{selected:string;available:string[];payload:ScheduleData;group:string|null;teacher:string|null;onDate:(d:string)=>void}) {
  const dates=weekDates(selected);
  return <section className="kgk-weekly card" aria-label="Расписание недели">
    <ExpandPanel className="kgk-week-panel" title={<span className="flex items-center gap-2"><CalendarDays size={18} aria-hidden="true"/>Неделя</span>} meta={dates.length?displayDate(dates[0])+' — '+displayDate(dates[6]):''}>
      <div className="kgk-week-list">
      {dates.map(date=>{
        const day=payload.days?.find(d=>d.dateIso===date)??(payload.dateIso===date?payload:null);
        const session=(payload.session?.calendar?.events??[]).filter(e=>e.dateIso===date && group && e.group===group);
        const dayData=day?{...payload,...day,sourceIncomplete:!!day.sourceIncomplete}:null;
        const slots=!dayData?undefined:teacher?buildTeacherSlots(dayData,teacher):ownGroupSlots(dayData.groups,group);
        const coverage=teacher?ordinaryTableCoverage(dayData):ordinaryRowCoverage(dayData,slots);
        const lessons=slots?.filter(l=>!l.isEmpty&&!l.sourceIncomplete)??[];
        const exists=available.includes(date);
        let description=lessons.length
          ? (coverage==='incomplete'?'Опубликовано: ':'')+lessons.length+' пар · '+lessons.map(l=>l.title).join(', ')+(coverage==='incomplete'?' · Данные неполные':'')
          : coverage==='complete'?'Нет пар в опубликованной таблице':coverage==='incomplete'?'Данные на день неполные':'Нет опубликованных обычных пар';
        if(session.length) description+=' · Сессия: '+session.map(s=>s.title).join(', ');
        if(payload.stale || payload.ordinaryUnavailable) description+=' · сохранённые данные';
        return <button type="button" key={date} disabled={!exists} aria-current={date===selected?'date':undefined} className="kgk-week-day" onClick={()=>onDate(date)}>
          <span className="kgk-week-date"><strong>{new Date(date+'T12:00:00Z').getUTCDate()}</strong><span>{weekday.format(new Date(date+'T12:00:00Z'))}</span></span>
          <span className="min-w-0"><span className="block font-medium">{displayDate(date)}</span><span className="kgk-week-summary">{description}</span></span>
        </button>;
      })}
      </div>
    </ExpandPanel>
  </section>;
}

/** Native non-passive move can claim a *downward* gesture only at document top.
 * A dedicated handle works even where the browser's own refresh captures gestures. */
export function PullRefresh({surface,refresh,loading,error}:{surface:RefObject<HTMLElement|null>;refresh:()=>Promise<void>;loading:boolean;error:string}) {
  const [amount,setAmount]=useState(0);
  const latest=useRef({refresh,loading});latest.current={refresh,loading};
  useEffect(()=>{
    const node=surface.current;
    if(!node) return;
    let s:null|{x:number;y:number;id:number;claimed:boolean;distance:number}=null;
    const reset=()=>{s=null;setAmount(0);};
    const start=(event:TouchEvent)=>{
      reset();
      if(latest.current.loading || node.scrollTop>2 || event.touches.length!==1) return;
      const target=event.target;
      if(!(target instanceof Element) || target.closest('button,a,input,select,textarea,[role="button"],[contenteditable],.scroll-x,.kgk-rail-scroll')) return;
      const p=event.touches[0];
      if(p.clientX<24 || p.clientX>window.innerWidth-24)return;
      s={x:p.clientX,y:p.clientY,id:p.identifier,claimed:false,distance:0};
    };
    const move=(event:TouchEvent)=>{
      if(!s)return;
      if(event.touches.length!==1 || event.touches[0].identifier!==s.id || (!s.claimed && node.scrollTop>2)){reset();return;}
      const p=event.touches[0], dx=p.clientX-s.x,dy=p.clientY-s.y;
      if(!s.claimed) {
        const intent=pullIntent(dx,dy);
        if(intent==='other'){reset();return;}
        if(intent==='pending')return;
        if(!event.cancelable){reset();return;}
        s.claimed=true;
      }
      if(event.cancelable)event.preventDefault();
      s.distance=Math.max(0,dy);
      setAmount(Math.min(1.2,s.distance/PULL_DISTANCE));
    };
    const end=(event:TouchEvent)=>{
      const trigger=s?.claimed && s.distance>=PULL_DISTANCE && event.touches.length===0 && !latest.current.loading;
      reset();
      if(trigger){if(event.cancelable) event.preventDefault();void latest.current.refresh();}
    };
    node.addEventListener('touchstart',start,{passive:true});
    node.addEventListener('touchmove',move,{passive:false});
    node.addEventListener('touchend',end,{passive:false});
    node.addEventListener('touchcancel',reset);
    return ()=>{node.removeEventListener('touchstart',start);node.removeEventListener('touchmove',move);node.removeEventListener('touchend',end);node.removeEventListener('touchcancel',reset);}
  },[surface]);
  return <div className="kgk-refresh-strip">
    <div className="kgk-pull-handle">
      <span className="kgk-pull-status" role="status">{loading?<><RefreshCw size={15} className="animate-spin"/>Обновляем…</>:error?<><RefreshCw size={15}/>Не удалось обновить</>:<><ArrowDown size={15} className={amount>=1?'kgk-pulled':''}/>{amount>=1?'Отпустите для обновления':amount>0?'Потяните чуть ниже':'Потяните вниз'}</>}</span>
      {amount>0 && <span className="kgk-pull-meter" aria-hidden="true" style={{transform:'scaleX('+Math.min(amount,1)+')'}}/>}
    </div>
    <button type="button" className="kgk-refresh-button" disabled={loading} onClick={()=>void refresh()} aria-label="Обновить данные сейчас"><RefreshCw size={15} aria-hidden="true"/><span>Обновить</span></button>
  </div>;
}
