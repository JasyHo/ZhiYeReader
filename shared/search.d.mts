export function searchText(value:unknown):string;
export function sameWork(book:{title:string;author?:string},candidate:{title:string;author?:string}):boolean;
export function relevance(book:{title:string;author?:string},keyword:string):number;
export function matchLabel(book:{title:string;author?:string},keyword:string):string;
export function rankBooks<T extends {title:string;author?:string}>(books:T[],keyword:string):T[];
export function groupBooks<T extends {title:string;author?:string;sourceId:string;url:string;request?:string}>(books:T[],keyword:string):{key:string;book:T;editions:T[]}[];
