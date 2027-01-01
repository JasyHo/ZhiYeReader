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
