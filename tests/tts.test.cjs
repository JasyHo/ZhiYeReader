const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { mkdtempSync, rmSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { Library } = require('../desktop/store.cjs');
const {
  EDGE_VOICES,
  ttsDefaults,
  validTtsSettings,
  escapeXml,
  formatEdgeRate,
  generateSecMsGec,
  buildEdgeSsml,
  synthesizeEdge,
  synthesizeCustom,
  synthesizeSpeech
} = require('../desktop/tts.cjs');

test('听书设置：默认值、越界截断、无效值回退及书库备份恢复', () => {
  const dir = mkdtempSync(join(tmpdir(), 'zhiye-tts-'));
  try {
    const library = new Library(join(dir, 'library.sqlite'));
    assert.deepEqual(library.getTts(), ttsDefaults);

    const saved = library.putTts({
      engine: 'custom',
      edgeVoice: 'zh-CN-YunxiNeural',
      systemVoice: 'Microsoft Xiaoxiao',
      rate: 9.5,
      volume: 0.02,
      autoNextChapter: false,
      autoFallback: false,
      customUrl: '  http://127.0.0.1:8880/v1/audio/speech  ',
      customFormat: 'generic-post',
      customApiKey: 'test-token-123',
      customModel: 'kokoro-v1',
      customVoice: 'zf_xiaoxiao',
      customHeaders: 'X-Test: 1',
      customBody: '{"text":{{text}}}'
    });
    assert.equal(saved.engine, 'custom');
    assert.equal(saved.rate, 2);
    assert.equal(saved.volume, 0.1);
    assert.equal(saved.customUrl, 'http://127.0.0.1:8880/v1/audio/speech');
    assert.equal(saved.autoNextChapter, false);

    const sanitized = validTtsSettings({ engine: 'unknown', edgeVoice: 'invalid', customFormat: 'xml', rate: 0.1, volume: 5 });
    assert.equal(sanitized.engine, 'edge');
    assert.equal(sanitized.edgeVoice, EDGE_VOICES[0].id);
    assert.equal(sanitized.customFormat, 'openai');
    assert.equal(sanitized.rate, 0.5);
    assert.equal(sanitized.volume, 1);

    const snapshot = library.backup();
    library.putTts(ttsDefaults);
    assert.equal(library.getTts().engine, 'edge');
    library.restore(snapshot);
    assert.equal(library.getTts().engine, 'custom');
    assert.equal(library.getTts().customVoice, 'zf_xiaoxiao');
    library.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Edge TTS 协议：SSML 转义、语速换算、Sec-MS-GEC 与二进制音频帧解析', async () => {
  assert.equal(escapeXml('A & <B> "C" \'D\''), 'A &amp; &lt;B&gt; &quot;C&quot; &apos;D&apos;');
  assert.equal(formatEdgeRate(1), '+0%');
  assert.equal(formatEdgeRate(1.25), '+25%');
  assert.equal(formatEdgeRate(0.75), '-25%');
  const gec1 = generateSecMsGec(1700000000000);
  const gec2 = generateSecMsGec(1700000010000);
  assert.match(gec1, /^[0-9A-F]{64}$/u);
  assert.equal(gec1, gec2);

  const ssml = buildEdgeSsml('你好<世界>', 'zh-CN-YunxiNeural', 1.5);
  assert.match(ssml, /zh-CN-YunxiNeural/u);
  assert.match(ssml, /rate='\+50%'/u);
  assert.match(ssml, /你好&lt;世界&gt;/u);

  const sent = [];
  class MockWebSocket extends EventTarget {
    constructor(url) {
      super();
      this.url = url;
      this.readyState = 1;
      setImmediate(() => this.dispatchEvent(new Event('open')));
    }
    send(msg) {
      sent.push(msg);
      if (msg.includes('Path:ssml')) {
        setImmediate(() => {
          const header = Buffer.from('X-RequestId:1\r\nContent-Type:audio/mpeg\r\nPath:audio\r\n', 'utf8');
          const prefix = Buffer.alloc(2);
          prefix.writeUInt16BE(header.length, 0);
          const part1 = Buffer.concat([prefix, header, Buffer.from([1, 2, 3, 4])]);
          const part2 = Buffer.concat([prefix, header, Buffer.from([5, 6])]);
          this.dispatchEvent(new MessageEvent('message', { data: part1 }));
          this.dispatchEvent(new MessageEvent('message', { data: part2 }));
          this.dispatchEvent(new MessageEvent('message', { data: 'X-RequestId:1\r\nPath:turn.end\r\n\r\n' }));
        });
      }
    }
    close() { this.readyState = 3; }
  }

  const audio = await synthesizeEdge('测试朗读', { edgeVoice: 'zh-CN-XiaoxiaoNeural', rate: 1.2 }, { WebSocket: MockWebSocket });
  assert.equal(sent.length, 2);
  assert.match(sent[0], /Path:speech\.config/u);
  assert.match(sent[1], /Path:ssml/u);
  assert.equal(audio.mimeType, 'audio/mpeg');
  assert.deepEqual(Array.from(audio.bytes), [1, 2, 3, 4, 5, 6]);

  const aborted = new AbortController();
  aborted.abort();
  await assert.rejects(() => synthesizeEdge('测试取消', {}, { WebSocket: MockWebSocket, signal: aborted.signal }), /已取消/u);
});

test('自定义 HTTP / OpenAI 兼容 TTS：POST、模板、GET 与错误拦截', async () => {
  const received = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      received.push({ method: req.method, url: req.url, headers: req.headers, body });
      if (req.url.startsWith('/error')) {
        res.writeHead(401, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('invalid api key');
        return;
      }
      if (req.url.startsWith('/json')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"error":"not audio"}');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'audio/wav' });
      res.end(Buffer.from('RIFF_MOCK_WAV'));
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const openai = await synthesizeSpeech('第一段正文', {
      engine: 'custom',
      customFormat: 'openai',
      customUrl: `${base}/v1/audio/speech`,
      customApiKey: 'sk-local-demo',
      customModel: 'tts-1-hd',
      customVoice: 'nova',
      customHeaders: 'X-App: ZhiYe',
      rate: 1.25
    });
    assert.equal(openai.mimeType, 'audio/wav');
    assert.equal(Buffer.from(openai.bytes).toString('utf8'), 'RIFF_MOCK_WAV');
    assert.equal(received[0].headers.authorization, 'Bearer sk-local-demo');
    assert.equal(received[0].headers['x-app'], 'ZhiYe');
    assert.deepEqual(JSON.parse(received[0].body), {
      model: 'tts-1-hd', input: '第一段正文', voice: 'nova', speed: 1.25, response_format: 'mp3'
    });

    await synthesizeCustom('包含"引号"与 $100 $$ $& $\' 符号的句子', validTtsSettings({
      engine: 'custom',
      customFormat: 'generic-post',
      customUrl: `${base}/custom`,
      customVoice: 'v1',
      rate: 1.5,
      customBody: '{"content":{{text}},"speaker":"{{voice}}","speed":{{rate}}}'
    }));
    assert.deepEqual(JSON.parse(received[1].body), { content: '包含"引号"与 $100 $$ $& $\' 符号的句子', speaker: 'v1', speed: 1.5 });

    await synthesizeCustom('你好世界', validTtsSettings({
      engine: 'custom',
      customFormat: 'generic-get',
      customUrl: `${base}/speak?q={{text}}&v={{voice}}&r={{rate}}`,
      customVoice: 'zh',
      rate: 0.8
    }));
    assert.equal(received[2].method, 'GET');
    assert.equal(received[2].url, '/speak?q=%E4%BD%A0%E5%A5%BD%E4%B8%96%E7%95%8C&v=zh&r=0.8');

    await assert.rejects(() => synthesizeCustom('失败测试', validTtsSettings({
      engine: 'custom', customUrl: `${base}/error`
    })), /HTTP 401.*invalid api key/u);

    await assert.rejects(() => synthesizeCustom('非音频', validTtsSettings({
      engine: 'custom', customUrl: `${base}/json`
    })), /非音频内容/u);

    await assert.rejects(() => synthesizeCustom('非法协议', validTtsSettings({
      engine: 'custom', customUrl: 'file:///C:/Windows/win.ini'
    })), /http:\/\/ 或 https:\/\//u);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('听书文本处理：纯符号行跳过、读音替换与长段按句切分', async () => {
  const { parsePronunciationRules, parseCleanupRules, applyCleanupRules, cleanTextForSpeech, splitSpeechChunks } = await import('../shared/tts-text.mjs');
  const rules = parsePronunciationRules('# 注释\n尉迟=郁迟\n重来=崇来\n无效行\n');
  assert.deepEqual(rules, [{ from: '尉迟', to: '郁迟' }, { from: '重来', to: '崇来' }]);

  const cleanup = parseCleanupRules('# 水印清理\n请记住本站域名=\n錯字=错字\n');
  assert.deepEqual(cleanup, [{ from: '请记住本站域名', to: '' }, { from: '錯字', to: '错字' }]);
  assert.equal(applyCleanupRules('请记住本站域名正文有錯字。', cleanup), '正文有错字。');

  assert.equal(cleanTextForSpeech('---------', rules), '');
  assert.equal(cleanTextForSpeech('★★★===★★★', rules), '');
  assert.equal(cleanTextForSpeech('尉迟将军决定重来一次。******', rules), '郁迟将军决定崇来一次。');

  const longText = '第一句很长的故事开始了，讲述雨夜里的书店。'.repeat(12);
  const chunks = splitSpeechChunks(longText, 120);
  assert.ok(chunks.length >= 2);
  assert.ok(chunks.every(chunk => chunk.length <= 120));
  assert.equal(chunks.join(''), longText);
});

test('听书时间轴：整章分段计划、时长估算、寻址、缓存区间合并与 WAV 时长解析', async () => {
  const {
    parsePronunciationRules,
    estimateSpeechSeconds,
    buildChapterSpeechPlan,
    computeSpeechTimeline,
    findSegmentAtTime,
    mergeCachedTimelineRanges,
    parseWavDurationSeconds
  } = await import('../shared/tts-text.mjs');

  const rules = parsePronunciationRules('尉迟=郁迟');
  const plan = buildChapterSpeechPlan([
    '---------',
    '尉迟推开了书店的门。',
    '***',
    '窗外雨声渐密，灯光柔和。',
    '第三段正文继续推进剧情。'
  ], rules, 1);

  assert.equal(plan.length, 3);
  assert.deepEqual(plan.map(s => s.paragraph), [1, 3, 4]);
  assert.equal(plan[0].text, '郁迟推开了书店的门。');
  assert.ok(estimateSpeechSeconds('你好世界', 2) < estimateSpeechSeconds('你好世界', 1));

  const timeline = computeSpeechTimeline(plan, { 0: 4, 1: 6, 2: 10 });
  assert.deepEqual(timeline.starts, [0, 4, 10]);
  assert.deepEqual(timeline.durations, [4, 6, 10]);
  assert.equal(timeline.total, 20);

  assert.deepEqual(findSegmentAtTime(timeline, 0), { segmentIndex: 0, offsetSec: 0 });
  assert.deepEqual(findSegmentAtTime(timeline, 5.5), { segmentIndex: 1, offsetSec: 1.5 });
  assert.deepEqual(findSegmentAtTime(timeline, 19.9), { segmentIndex: 2, offsetSec: 9.9 });
  assert.equal(findSegmentAtTime(timeline, 999).segmentIndex, 2);

  const ranges = mergeCachedTimelineRanges(timeline, [0, 2]);
  assert.equal(ranges.length, 2);
  assert.ok(Math.abs(ranges[0].start - 0) < 0.01 && Math.abs(ranges[0].end - 20) < 0.01);
  assert.ok(Math.abs(ranges[1].start - 50) < 0.01 && Math.abs(ranges[1].end - 100) < 0.01);
  const merged = mergeCachedTimelineRanges(timeline, [0, 1, 2]);
  assert.equal(merged.length, 1);
  assert.ok(Math.abs(merged[0].end - 100) < 0.01);

  // 构造 1.5 秒 8kHz 16-bit mono PCM WAV
  const sampleRate = 8000;
  const dataSize = sampleRate * 2 * 1.5;
  const wav = Buffer.alloc(44 + dataSize);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + dataSize, 4);
  wav.write('WAVE', 8);
  wav.write('fmt ', 12);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(dataSize, 40);
  assert.equal(parseWavDurationSeconds(wav), 1.5);
  assert.equal(parseWavDurationSeconds(Buffer.from('not-a-wav-buffer')), null);
});
