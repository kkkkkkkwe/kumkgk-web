/** Calendar and gesture calculations have no dependency on browser/local time. */
export function weekDates(iso:string):string[] {
  const d=new Date(iso+'T12:00:00Z');
  if(!Number.isFinite(d.getTime())) return [];
  const start=d.getTime()-((d.getUTCDay()+6)%7)*86400000;
  return Array.from({length:7},(_,i)=>new Date(start+i*86400000).toISOString().slice(0,10));
}
export function pullIntent(dx:number,dy:number):'pending'|'pull'|'other' {
  if(Math.max(Math.abs(dx),Math.abs(dy))<8) return 'pending';
  return dy>0 && dy>=Math.abs(dx)*1.6?'pull':Math.abs(dx)>Math.abs(dy)*1.15 || dy<0?'other':dy>=14?'other':'pending';
}
export const PULL_DISTANCE=78;
export function isConfirmedLiveDay(data:{dateIso:string|null;stale?:boolean;ordinaryUnavailable?:boolean;sourceIncomplete?:boolean}|null,today:string) {
  return !!data && data.dateIso===today && !data.stale && !data.ordinaryUnavailable && !data.sourceIncomplete;
}

/** The timer checks locally; HTTP attempts are bounded and based on the actual
 * server snapshot age, not just the time the client last read a cached reply. */
export function shouldRefreshVisibleSchedule(now:number,lastAttempt:number,lastFreshStamp:number|null,targetAge:number,visible:boolean,online:boolean):boolean {
  return visible&&online&&now-lastAttempt>=120_000&&
    (lastFreshStamp===null||now-lastFreshStamp>=targetAge);
}
