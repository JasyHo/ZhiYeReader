/**
 * Prepare chapter text for audiobook TTS:
 * - Skip decorative separator lines (no letters/digits/CJK)
 * - Apply user pronunciation replacement rules (only for speech, never alters display)
 * - Split long paragraphs along sentence boundaries for faster time-to-first-audio
 */

const SPEAKABLE_RE = /[\p{L}\p{N}\p{Script=Han}]/u;

export function parsePronunciationRules(raw) {
  const rules = [];
  for (const line of String(raw || '').split(/\r?\n/u)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const from = trimmed.slice(0, eq).trim();
    const to = trimmed.slice(eq + 1).trim();
    if (from && to && from !== to) rules.push({ from, to });
  }
  return rules;
}

export function parseCleanupRules(raw) {
  const rules = [];
  for (const line of String(raw || '').split(/\r?\n/u)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const from = trimmed.slice(0, eq).trim();
    const to = trimmed.slice(eq + 1).trim();
    if (from && from !== to) rules.push({ from, to });
  }
  return rules;
}

export function applyCleanupRules(text, rules = []) {
  let result = String(text || '');
  if (!result || !rules.length) return result;
  for (const rule of rules) {
    if (rule.from) result = result.split(rule.from).join(rule.to);
  }
  return result;
}

export function cleanTextForSpeech(text, rules = []) {
  let result = String(text || '').replace(/\s+/gu, ' ').trim();
  if (!result || !SPEAKABLE_RE.test(result)) return '';
  for (const rule of rules) {
    if (rule.from) result = result.split(rule.from).join(rule.to);
  }
  // Remove repeated decorative ASCII/CJK punctuation runs (e.g. "------", "******", "======")
  result = result.replace(/[-_=*~—…·•★☆◆◇■□●○▲△]{3,}/gu, ' ').replace(/\s+/gu, ' ').trim();
  return SPEAKABLE_RE.test(result) ? result : '';
}

export function splitSpeechChunks(text, maxLen = 160) {
  const clean = String(text || '').trim();
  if (!clean) return [];
  if (clean.length <= maxLen) return [clean];

  // Split by sentence-ending punctuation keeping punctuation attached
  const sentences = clean.match(/[^。！？!?；;]+[。！？!?；;”"’'）)】」』]*|[。！？!?；;]+/gu) || [clean];
  const chunks = [];
  let buffer = '';

  const pushHard = segment => {
    let rest = segment.trim();
    while (rest.length > maxLen) {
      // Try to split near a comma or pause punctuation inside [maxLen*0.5, maxLen]
      const slice = rest.slice(0, maxLen);
      let cut = -1;
      for (const sep of ['，', ',', '、', '：', ':', ' ']) {
        const pos = slice.lastIndexOf(sep);
        if (pos >= Math.floor(maxLen * 0.45) && pos > cut) cut = pos + 1;
      }
      if (cut <= 0) cut = maxLen;
      chunks.push(rest.slice(0, cut).trim());
      rest = rest.slice(cut).trim();
    }
    if (rest) chunks.push(rest);
  };

  for (const rawSentence of sentences) {
    const sentence = rawSentence.trim();
    if (!sentence) continue;
    if (buffer && buffer.length + sentence.length > maxLen) {
      chunks.push(buffer);
      buffer = '';
    }
    if (sentence.length > maxLen) {
      if (buffer) { chunks.push(buffer); buffer = ''; }
      pushHard(sentence);
    } else {
      buffer = buffer ? buffer + sentence : sentence;
    }
  }
  if (buffer) chunks.push(buffer);
  return chunks.filter(item => SPEAKABLE_RE.test(item));
}

const HAN_RE = /\p{Script=Han}/gu;
const LATIN_NUM_RE = /[A-Za-z0-9]/gu;
const PAUSE_PUNCT_RE = /[，。！？；：、,.!?;:—…]/gu;

export function estimateSpeechSeconds(text, rate = 1) {
  const clean = String(text || '').trim();
  if (!clean) return 0;
  const han = (clean.match(HAN_RE) || []).length;
  const latin = (clean.match(LATIN_NUM_RE) || []).length;
  const pauses = (clean.match(PAUSE_PUNCT_RE) || []).length;
  const safeRate = Math.max(0.5, Math.min(2, Number(rate) || 1));
  const baseSec = han / 4.6 + latin / 11 + pauses * 0.14 + 0.25;
  return Math.max(0.4, Math.round((baseSec / safeRate) * 100) / 100);
}

export function buildChapterSpeechPlan(paragraphs, rules = [], rate = 1, maxLen = 160) {
  const plan = [];
  if (!Array.isArray(paragraphs)) return plan;
  for (let p = 0; p < paragraphs.length; p++) {
    const cleaned = cleanTextForSpeech(paragraphs[p], rules);
    if (!cleaned) continue;
    const chunks = splitSpeechChunks(cleaned, maxLen);
    for (let c = 0; c < chunks.length; c++) {
      const text = chunks[c];
      plan.push({
        id: plan.length,
        paragraph: p,
        chunk: c,
        text,
        estimatedSec: estimateSpeechSeconds(text, rate)
      });
    }
  }
  return plan;
}

export function computeSpeechTimeline(plan, actualDurations = null) {
  const starts = [];
  const durations = [];
  let cursor = 0;
  for (let i = 0; i < plan.length; i++) {
    const seg = plan[i];
    const measured = actualDurations
      ? (typeof actualDurations.get === 'function' ? actualDurations.get(seg.id) : actualDurations[seg.id])
      : undefined;
    const dur = Number.isFinite(measured) && measured > 0 ? measured : seg.estimatedSec;
    starts.push(cursor);
    durations.push(dur);
    cursor += dur;
  }
  return { starts, durations, total: cursor };
}

export function findSegmentAtTime(timeline, timeSec) {
  const { starts, durations, total } = timeline;
  if (!starts.length) return { segmentIndex: 0, offsetSec: 0 };
  const clamped = Math.max(0, Math.min(total, Number(timeSec) || 0));
  if (clamped >= total) {
    const last = starts.length - 1;
    return { segmentIndex: last, offsetSec: Math.max(0, durations[last] - 0.05) };
  }
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= clamped) lo = mid;
    else hi = mid - 1;
  }
  return { segmentIndex: lo, offsetSec: Math.round(Math.max(0, clamped - starts[lo]) * 1000) / 1000 };
}

export function mergeCachedTimelineRanges(timeline, cachedIds) {
  const { starts, durations, total } = timeline;
  if (!starts.length || total <= 0 || !cachedIds?.length) return [];
  const set = cachedIds instanceof Set ? cachedIds : new Set(cachedIds);
  const ranges = [];
  for (let i = 0; i < starts.length; i++) {
    if (!set.has(i)) continue;
    const startPct = (starts[i] / total) * 100;
    const endPct = ((starts[i] + durations[i]) / total) * 100;
    const prev = ranges[ranges.length - 1];
    if (prev && startPct <= prev.end + 0.15) {
      prev.end = Math.max(prev.end, endPct);
    } else {
      ranges.push({ start: startPct, end: endPct });
    }
  }
  return ranges;
}

export function parseWavDurationSeconds(bytes) {
  if (!bytes || bytes.byteLength < 44) return null;
  const view = bytes instanceof DataView
    ? bytes
    : new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (
    view.getUint8(0) !== 0x52 || view.getUint8(1) !== 0x49 ||
    view.getUint8(2) !== 0x46 || view.getUint8(3) !== 0x46 ||
    view.getUint8(8) !== 0x57 || view.getUint8(9) !== 0x41 ||
    view.getUint8(10) !== 0x56 || view.getUint8(11) !== 0x45
  ) {
    return null;
  }
  let offset = 12;
  let byteRate = 0;
  let dataSize = 0;
  while (offset + 8 <= view.byteLength) {
    const id = String.fromCharCode(
      view.getUint8(offset),
      view.getUint8(offset + 1),
      view.getUint8(offset + 2),
      view.getUint8(offset + 3)
    );
    const size = view.getUint32(offset + 4, true);
    if (id === 'fmt ' && offset + 8 + 16 <= view.byteLength) {
      byteRate = view.getUint32(offset + 16, true);
    } else if (id === 'data') {
      dataSize = size;
      break;
    }
    offset += 8 + size + (size % 2);
  }
  if (byteRate > 0 && dataSize > 0) {
    return dataSize / byteRate;
  }
  return null;
}
