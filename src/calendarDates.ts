import type {ScheduleData} from './scheduleHelpers';

export type CalendarDateScope='ordinary'|'institution'|{group:string|null};

/** Ordinary publication days remain available even if a particular group has
 * not yet been published. Session-only dates are included for the selected
 * group in personal schedule, or all groups in the explicit global views.
 * Session records have no teacher assignment, so teacher schedules and bell
 * views use ordinary dates only. */
export function calendarDates(payload:ScheduleData|null,today:string,scope:CalendarDateScope):string[] {
  const dates=new Set<string>([today]);
  if(payload?.dateIso)dates.add(payload.dateIso);
  for(const day of payload?.days??[])if(day.dateIso)dates.add(day.dateIso);
  if(scope!=='ordinary'){
    for(const event of payload?.session?.calendar?.events??[]){
      if(event.dateIso>=today && (scope==='institution'||(scope.group!==null&&event.group===scope.group)))dates.add(event.dateIso);
    }
  }
  return [...dates].sort();
}

/** Never insert a previous group's or previous view's session-only date into
 * the current scope: resolve invalid/no-longer-published choices to today. */
export function calendarViewDate(dates:readonly string[],picked:string|null,today:string):string {
  return picked!==null&&dates.includes(picked)?picked:today;
}
