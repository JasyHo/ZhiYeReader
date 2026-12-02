import { Converter as simplifiedConverter } from 'opencc-js/t2cn';
import { Converter as traditionalConverter } from 'opencc-js/cn2t';

let simplified;
let traditional;

export function displayChinese(text, script) {
  if (script === 'simplified') {
    simplified ??= simplifiedConverter({ from:'t',to:'cn' });
    return simplified(text);
  }
  if (script === 'traditional') {
    traditional ??= traditionalConverter({ from:'cn',to:'t' });
    return traditional(text);
  }
  return text;
}

// Keep saved offsets aligned with the original text even when a character uses two UTF-16 code units.
export function mapOffset(offset, from, to) {
  if (!from || !to || from === to || !offset) return offset;
  const count=Array.from(from.slice(0,offset)).length;
  return Array.from(to).slice(0,count).join('').length;
}
