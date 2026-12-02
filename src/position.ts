import type { Anchor } from './types';

function textRange(element: HTMLElement, offset: number) {
  const node = element.firstChild;
  if (!(node instanceof Text) || !node.length) return null;
  const start = Math.min(Math.max(offset,0),node.length-1);
  const range = document.createRange();
  range.setStart(node,start);
  range.setEnd(node,start+1);
  return range;
}

export function readAnchor(scroller: HTMLElement): Anchor {
  const rows = scroller.querySelectorAll<HTMLElement>('[data-paragraph]');
  const line = scroller.getBoundingClientRect().top + 14;
  const row = Array.from(rows).find(element=>element.getBoundingClientRect().bottom>line) ?? rows[rows.length-1];
  const distance = scroller.scrollHeight - scroller.clientHeight;
  const percent = distance > 0 ? Math.round(100 * scroller.scrollTop / distance) : 0;
  if (!row || scroller.scrollTop < 1) return {paragraph:0,offset:0,percent:0};
  let start = 0;
  let end = (row.textContent?.length ?? 1) - 1;
  while (start < end) {
    const middle = Math.floor((start+end)/2);
    const bounds = textRange(row,middle)?.getBoundingClientRect();
    if (bounds && bounds.bottom < line) start = middle + 1;
    else end = middle;
  }
  return {paragraph:Number(row.dataset.paragraph),offset:start,percent};
}

export function restoreAnchor(scroller: HTMLElement, anchor: Anchor) {
  const row = scroller.querySelector<HTMLElement>('[data-paragraph="' + anchor.paragraph + '"]');
  if (!row) return;
  if (anchor.paragraph === 0 && anchor.offset === 0 && anchor.percent === 0) {
    scroller.scrollTop = 0;
    return;
  }
  const top = textRange(row,anchor.offset)?.getBoundingClientRect().top ?? row.getBoundingClientRect().top;
  scroller.scrollTop += top - scroller.getBoundingClientRect().top - 14;
}
