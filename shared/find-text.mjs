import {displayChinese,mapOffset} from './chinese.mjs';
export function findOccurrences(text,keyword) {
  const needle=displayChinese(String(keyword).trim(),'simplified').toLowerCase();
  if(!needle)return [];
  const folded=displayChinese(text,'simplified').toLowerCase(),matches=[];
  for(let start=folded.indexOf(needle);start>=0;start=folded.indexOf(needle,start+needle.length))
    matches.push({start:mapOffset(start,folded,text),end:mapOffset(start+needle.length,folded,text)});
  return matches;
}
