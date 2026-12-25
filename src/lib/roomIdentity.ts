// Published room identity: never infer a campus from a room number.
const clean=(v:string)=>v.normalize('NFKC').toLocaleLowerCase('ru').replace(/ё/g,'е').trim();
const searchNorm=(v:string)=>clean(v).replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const compact=(v:string)=>searchNorm(v).replace(/\s+/g,'');
export function roomKey(v:string):string {
  const r=clean(v).split('·')[0].replace(/(?:[,;]?\s*(?:корпус|корп|кор)\.?\s*№?\s*\d+).*$/u,'');
  return compact(r.replace(/^(?:аудитория|ауд|кабинет|каб)\.?\s*№?\s*/u,''));
}
export function buildingKey(v:string):string {
  const t=searchNorm(v);
  return t.match(/(?:корпус|корп|кор)\s*(\d+)/u)?.[1]??t.match(/^(\d+)(?:\s*(?:корпус|корп|кор))?$/u)?.[1]??compact(t);
}
export function explicitBuilding(name:string,building:string):string{
  return building.trim()||name.match(/(?:корпус|корп|кор)\.?\s*(\d+)/iu)?.[0]||'';
}
