import type {SearchSourceResult,WebSearchResult} from './types';
export type SearchScene={keyword:string;sourceId:string;result:SearchSourceResult[]|null;arrival:string[];stopped:boolean;searched?:{keyword:string;page:number;source:string};web:{keyword:string;entries:WebSearchResult[]}|null;scroll:number};
let scene:SearchScene|undefined;
export const recallSearch=()=>scene;
export const rememberSearch=(value:SearchScene)=>{scene=value;};
export function searchHistory():string[] {
  try {const value=JSON.parse(localStorage.getItem('online-search-history')??'[]');return Array.isArray(value)?value.filter((item):item is string=>typeof item==='string'&&Boolean(item.trim())&&item.length<=120).slice(0,20):[];}
  catch {return [];}
}
export function saveHistory(items:string[]) {
  try {localStorage.setItem('online-search-history',JSON.stringify(items.slice(0,20)));} catch { /* Browsing remains available when local storage is full. */ }
}
