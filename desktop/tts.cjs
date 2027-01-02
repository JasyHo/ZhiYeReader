const { createHash, randomBytes, randomUUID } = require('node:crypto');

const TRUSTED_CLIENT_TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4';
const CHROMIUM_FULL_VERSION = '143.0.3650.75';
const SEC_MS_GEC_VERSION = `1-${CHROMIUM_FULL_VERSION}`;
const EDGE_WS_BASE = 'wss://api.msedgeservices.com/tts/cognitiveservices/websocket/v1';
const EDGE_ORIGIN = 'chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold';
const MAX_AUDIO_BYTES = 15 * 1024 * 1024;
const MAX_TEXT_LENGTH = 2000;

const EDGE_VOICES = Object.freeze([
  { id: 'zh-CN-XiaoxiaoNeural', name: '晓晓（普通话 · 温暖女声）', locale: 'zh-CN' },
  { id: 'zh-CN-YunxiNeural', name: '云希（普通话 · 阳光男声）', locale: 'zh-CN' },
  { id: 'zh-CN-YunjianNeural', name: '云健（普通话 · 沉稳播音男声）', locale: 'zh-CN' },
  { id: 'zh-CN-XiaoyiNeural', name: '晓伊（普通话 · 活泼女声）', locale: 'zh-CN' },
  { id: 'zh-CN-YunxiaNeural', name: '云夏（普通话 · 少年男声）', locale: 'zh-CN' },
  { id: 'zh-CN-YunyangNeural', name: '云扬（普通话 · 新闻男声）', locale: 'zh-CN' },
  { id: 'zh-CN-liaoning-XiaobeiNeural', name: '晓北（东北话 · 女声）', locale: 'zh-CN' },
  { id: 'zh-CN-shaanxi-XiaoniNeural', name: '晓妮（陕西话 · 女声）', locale: 'zh-CN' },
  { id: 'zh-TW-HsiaoChenNeural', name: '曉臻（台湾 · 女声）', locale: 'zh-TW' },
  { id: 'zh-TW-YunJheNeural', name: '雲哲（台湾 · 男声）', locale: 'zh-TW' },
  { id: 'zh-HK-HiuMaanNeural', name: '曉曼（粤语 · 女声）', locale: 'zh-HK' }
]);

const DEFAULT_CUSTOM_BODY = '{\n  "model": "{{model}}",\n  "input": {{text}},\n  "voice": "{{voice}}",\n  "speed": {{rate}}\n}';

const ttsDefaults = Object.freeze({
  engine: 'edge',
  edgeVoice: 'zh-CN-XiaoxiaoNeural',
  systemVoice: '',
  rate: 1,
  volume: 1,
  autoNextChapter: true,
  speakChapterTitle: true,
  autoFallback: true,
  preventSleep: true,
  pronunciationRules: '',
  customUrl: '',
  customFormat: 'openai',
  customApiKey: '',
  customModel: 'tts-1',
  customVoice: 'alloy',
  customHeaders: '',
  customBody: DEFAULT_CUSTOM_BODY
});

function validTtsSettings(value = {}) {
  const src = value && typeof value === 'object' ? value : {};
  const result = { ...ttsDefaults };
  if (['edge', 'system', 'custom'].includes(src.engine)) result.engine = src.engine;
  if (typeof src.edgeVoice === 'string' && EDGE_VOICES.some(v => v.id === src.edgeVoice)) result.edgeVoice = src.edgeVoice;
  if (typeof src.systemVoice === 'string') result.systemVoice = src.systemVoice.slice(0, 200);
  if (Number.isFinite(src.rate)) result.rate = Math.round(Math.max(0.5, Math.min(2, Number(src.rate))) * 100) / 100;
  if (Number.isFinite(src.volume)) result.volume = Math.round(Math.max(0.1, Math.min(1, Number(src.volume))) * 100) / 100;
  if (typeof src.autoNextChapter === 'boolean') result.autoNextChapter = src.autoNextChapter;
  if (typeof src.speakChapterTitle === 'boolean') result.speakChapterTitle = src.speakChapterTitle;
  if (typeof src.autoFallback === 'boolean') result.autoFallback = src.autoFallback;
  if (typeof src.preventSleep === 'boolean') result.preventSleep = src.preventSleep;
  if (typeof src.pronunciationRules === 'string') result.pronunciationRules = src.pronunciationRules.slice(0, 8000);
  if (typeof src.customUrl === 'string') result.customUrl = src.customUrl.trim().slice(0, 1000);
  if (['openai', 'generic-post', 'generic-get'].includes(src.customFormat)) result.customFormat = src.customFormat;
  if (typeof src.customApiKey === 'string') result.customApiKey = src.customApiKey.trim().slice(0, 500);
  if (typeof src.customModel === 'string') result.customModel = src.customModel.trim().slice(0, 160) || 'tts-1';
  if (typeof src.customVoice === 'string') result.customVoice = src.customVoice.trim().slice(0, 160) || 'alloy';
  if (typeof src.customHeaders === 'string') result.customHeaders = src.customHeaders.slice(0, 4000);
  if (typeof src.customBody === 'string') result.customBody = src.customBody.slice(0, 8000);
  return result;
}

function escapeXml(text) {
  return String(text)
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
    .replace(/"/gu, '&quot;')
    .replace(/'/gu, '&apos;')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/gu, '');
}

function formatEdgeRate(rate) {
  const pct = Math.round((Number(rate || 1) - 1) * 100);
  return (pct >= 0 ? '+' : '') + pct + '%';
}

function generateSecMsGec(nowMs = Date.now()) {
  const winEpoch = 11644473600;
  const seconds = Math.floor(nowMs / 1000) + winEpoch;
  const rounded = seconds - (seconds % 300);
  const ticks = BigInt(rounded) * 10000000n;
  return createHash('sha256').update(`${ticks}${TRUSTED_CLIENT_TOKEN}`).digest('hex').toUpperCase();
}

function buildEdgeSsml(text, voice, rate) {
  return `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='zh-CN'><voice name='${escapeXml(voice)}'><prosody pitch='+0Hz' rate='${formatEdgeRate(rate)}' volume='+0%'>${escapeXml(text)}</prosody></voice></speak>`;
}

function parseCustomHeaders(raw) {
  const headers = {};
  for (const line of String(raw || '').split(/\r?\n/u)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const colon = trimmed.indexOf(':');
    if (colon <= 0) continue;
    const key = trimmed.slice(0, colon).trim();
    const val = trimmed.slice(colon + 1).trim();
    if (/^[!#$%&'*+\-.^_`|~0-9a-zA-Z]+$/u.test(key)) headers[key] = val;
  }
  return headers;
}

function validateHttpUrl(raw) {
  let parsed;
  try { parsed = new URL(String(raw || '').trim()); }
  catch { throw new Error('请输入有效的自定义 TTS 接口地址（http:// 或 https://）。'); }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('自定义 TTS 接口仅支持 http:// 或 https:// 协议。');
  }
  if (parsed.username || parsed.password) {
    throw new Error('请勿在接口地址中嵌入账号密码，请使用 API Key 或请求头。');
  }
  return parsed;
}

async function synthesizeEdge(text, settings, options = {}) {
  const voice = settings.edgeVoice || ttsDefaults.edgeVoice;
  const rate = settings.rate || 1;
  const signal = options.signal;
  const timeoutMs = options.timeoutMs || 15000;
  const connectionId = randomUUID().replace(/-/gu, '');
  const endpoint = options.endpoint ||
    `${EDGE_WS_BASE}?Ocp-Apim-Subscription-Key=${TRUSTED_CLIENT_TOKEN}&Sec-MS-GEC=${generateSecMsGec()}&Sec-MS-GEC-Version=${SEC_MS_GEC_VERSION}&ConnectionId=${connectionId}`;

  const WebSocketCtor = options.WebSocket || globalThis.WebSocket;
  if (typeof WebSocketCtor !== 'function') throw new Error('当前运行环境不支持 WebSocket。');

  return new Promise((resolve, reject) => {
    let settled = false;
    const chunks = [];
    let totalBytes = 0;
    const timer = setTimeout(() => fail(new Error('Edge 语音合成超时，请检查网络连接。')), timeoutMs);

    let ws;
    const cleanup = () => {
      clearTimeout(timer);
      if (signal && onAbort) signal.removeEventListener('abort', onAbort);
      try {
        if (ws && (ws.readyState === 0 || ws.readyState === 1)) ws.close();
      } catch { /* ignore */ }
    };
    const fail = err => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err instanceof Error ? err : new Error(String(err)));
    };
    const finish = () => {
      if (settled) return;
      settled = true;
      cleanup();
      if (!totalBytes) return reject(new Error('Edge 语音未返回音频数据。'));
      resolve({ bytes: Buffer.concat(chunks, totalBytes), mimeType: 'audio/mpeg' });
    };
    const onAbort = () => fail(new Error('语音合成已取消。'));
    if (signal) {
      if (signal.aborted) return fail(new Error('语音合成已取消。'));
      signal.addEventListener('abort', onAbort, { once: true });
    }

    try {
      const wsHeaders = {
        Origin: EDGE_ORIGIN,
        Pragma: 'no-cache',
        'Cache-Control': 'no-cache',
        Cookie: `muid=${randomBytes(16).toString('hex').toUpperCase()}`,
        'User-Agent': `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0`
      };
      ws = new WebSocketCtor(endpoint, { headers: wsHeaders });
      ws.binaryType = 'arraybuffer';
    } catch (error) {
      return fail(new Error('无法连接 Edge 语音服务：' + (error.message || error)));
    }

    ws.addEventListener('open', () => {
      if (settled) return;
      const now = new Date().toUTCString();
      const configMsg =
        `X-Timestamp:${now}\r\n` +
        `Content-Type:application/json; charset=utf-8\r\n` +
        `Path:speech.config\r\n\r\n` +
        JSON.stringify({
          context: {
            synthesis: {
              audio: {
                metadataoptions: { sentenceBoundaryEnabled: 'false', wordBoundaryEnabled: 'false' },
                outputFormat: 'audio-24khz-48kbitrate-mono-mp3'
              }
            }
          }
        });
      const requestId = randomUUID().replace(/-/gu, '');
      const ssmlMsg =
        `X-RequestId:${requestId}\r\n` +
        `Content-Type:application/ssml+xml\r\n` +
        `X-Timestamp:${now}\r\n` +
        `Path:ssml\r\n\r\n` +
        buildEdgeSsml(text, voice, rate);
      try {
        ws.send(configMsg);
        ws.send(ssmlMsg);
      } catch (error) {
        fail(error);
      }
    });

    ws.addEventListener('message', event => {
      if (settled) return;
      const data = event.data;
      if (typeof data === 'string') {
        if (data.includes('Path:turn.end')) finish();
        return;
      }
      const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
      if (buf.length < 2) return;
      const headerLen = buf.readUInt16BE(0);
      if (headerLen + 2 > buf.length) return;
      const header = buf.subarray(2, 2 + headerLen).toString('utf8');
      if (!header.includes('Path:audio')) return;
      const audio = buf.subarray(2 + headerLen);
      if (audio.length > 0) {
        totalBytes += audio.length;
        if (totalBytes > MAX_AUDIO_BYTES) return fail(new Error('语音音频体积超出限制。'));
        chunks.push(audio);
      }
    });

    ws.addEventListener('error', () => fail(new Error('连接 Edge 语音服务失败，请检查网络或切换语音引擎。')));
    ws.addEventListener('close', event => {
      if (settled) return;
      if (totalBytes > 0) finish();
      else fail(new Error(`Edge 语音连接已关闭（代码 ${event.code || 0}）。`));
    });
  });
}

async function synthesizeCustom(text, settings, options = {}) {
  const fetchImpl = options.fetch || globalThis.fetch;
  const timeoutMs = options.timeoutMs || 20000;
  const deadline = AbortSignal.timeout(timeoutMs);
  const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;

  const headers = parseCustomHeaders(settings.customHeaders);
  if (settings.customApiKey && !Object.keys(headers).some(k => k.toLowerCase() === 'authorization')) {
    headers.Authorization = `Bearer ${settings.customApiKey}`;
  }

  let url;
  const init = { headers, signal };

  if (settings.customFormat === 'generic-get') {
    const rawUrl = String(settings.customUrl || '')
      .replace(/\{\{text\}\}/gu, encodeURIComponent(text))
      .replace(/\{\{voice\}\}/gu, encodeURIComponent(settings.customVoice || ''))
      .replace(/\{\{rate\}\}/gu, encodeURIComponent(String(settings.rate || 1)))
      .replace(/\{\{model\}\}/gu, encodeURIComponent(settings.customModel || ''));
    url = validateHttpUrl(rawUrl).href;
    init.method = 'GET';
  } else {
    url = validateHttpUrl(settings.customUrl).href;
    init.method = 'POST';
    if (!Object.keys(headers).some(k => k.toLowerCase() === 'content-type')) {
      headers['Content-Type'] = 'application/json';
    }
    if (settings.customFormat === 'generic-post') {
      const template = settings.customBody || DEFAULT_CUSTOM_BODY;
      const encodedText = JSON.stringify(text);
      const safeVoice = String(settings.customVoice || '').replace(/["\\]/gu, '');
      const safeRate = String(settings.rate || 1);
      const safeModel = String(settings.customModel || '').replace(/["\\]/gu, '');
      init.body = template
        .replace(/\{\{text\}\}/gu, () => encodedText)
        .replace(/\{\{voice\}\}/gu, () => safeVoice)
        .replace(/\{\{rate\}\}/gu, () => safeRate)
        .replace(/\{\{model\}\}/gu, () => safeModel);
    } else {
      init.body = JSON.stringify({
        model: settings.customModel || 'tts-1',
        input: text,
        voice: settings.customVoice || 'alloy',
        speed: settings.rate || 1,
        response_format: 'mp3'
      });
    }
  }

  let response;
  try {
    response = await fetchImpl(url, init);
  } catch (error) {
    if (deadline.aborted && !options.signal?.aborted) throw new Error('自定义 TTS 请求超时。');
    throw new Error('无法连接自定义 TTS 服务：' + (error.message || error));
  }

  if (!response.ok) {
    const snippet = await response.text().catch(() => '');
    const detail = snippet.replace(/\s+/gu, ' ').trim().slice(0, 140);
    throw new Error(`自定义 TTS 返回 HTTP ${response.status}${detail ? '：' + detail : ''}`);
  }

  const contentType = (response.headers.get('content-type') || 'audio/mpeg').split(';')[0].trim().toLowerCase();
  if (contentType.startsWith('text/html') || contentType === 'application/json') {
    const snippet = await response.text().catch(() => '');
    throw new Error('自定义 TTS 返回了非音频内容：' + snippet.replace(/\s+/gu, ' ').trim().slice(0, 120));
  }

  const arrayBuffer = await response.arrayBuffer();
  if (!arrayBuffer.byteLength) throw new Error('自定义 TTS 返回了空音频。');
  if (arrayBuffer.byteLength > MAX_AUDIO_BYTES) throw new Error('自定义 TTS 返回的音频超过 15 MB 上限。');
  return {
    bytes: new Uint8Array(arrayBuffer),
    mimeType: contentType.startsWith('audio/') ? contentType : 'audio/mpeg'
  };
}

async function synthesizeSpeech(text, rawSettings, options = {}) {
  const clean = String(text || '').replace(/\s+/gu, ' ').trim().slice(0, MAX_TEXT_LENGTH);
  if (!clean) throw new Error('没有可朗读的文本。');
  const settings = validTtsSettings(rawSettings);
  if (settings.engine === 'edge') {
    return synthesizeEdge(clean, settings, options);
  }
  if (settings.engine === 'custom') {
    return synthesizeCustom(clean, settings, options);
  }
  throw new Error('系统语音请在阅读器本地直接朗读。');
}

module.exports = {
  EDGE_VOICES,
  DEFAULT_CUSTOM_BODY,
  ttsDefaults,
  validTtsSettings,
  escapeXml,
  formatEdgeRate,
  generateSecMsGec,
  buildEdgeSsml,
  parseCustomHeaders,
  validateHttpUrl,
  synthesizeEdge,
  synthesizeCustom,
  synthesizeSpeech
};
