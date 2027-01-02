const assert = require('node:assert/strict');
const http = require('node:http');
const { mkdtemp, mkdir, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { _electron } = require('playwright');

const root = resolve(__dirname, '..');
const outputs = resolve(root, 'test-results');
const wait = ms => new Promise(r => setTimeout(r, ms));

function makeSilentWav(durationMs = 60) {
  const sampleRate = 8000;
  const numSamples = Math.floor(sampleRate * durationMs / 1000);
  const dataSize = numSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);
  return buf;
}

async function waitFor(check, label, max = 80) {
  for (let i = 0; i < max; i++) {
    if (await check()) return;
    await wait(120);
  }
  throw new Error('Timed out: ' + label);
}

async function run() {
  await mkdir(outputs, { recursive: true });
  const scratch = await mkdtemp(join(tmpdir(), 'zhiye-audiobook-'));
  const ttsHits = [];
  const wav = makeSilentWav(80);
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      ttsHits.push({ method: req.method, url: req.url, body: Buffer.concat(chunks).toString('utf8') });
      res.writeHead(200, { 'Content-Type': 'audio/wav' });
      res.end(wav);
    });
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  const ttsUrl = `http://127.0.0.1:${server.address().port}/v1/audio/speech`;

  const failures = [];
  let electron;
  let page;

  async function launch() {
    electron = await _electron.launch({
      args: [root],
      env: { ...process.env, ZHIYE_TEST: '1', ZHIYE_TEST_DATA: join(scratch, 'profile') },
      timeout: 25000
    });
    page = await electron.firstWindow();
    await page.setViewportSize({ width: 1320, height: 850 });
    page.on('pageerror', err => failures.push(err.message));
    page.on('dialog', d => void d.dismiss());
    await page.waitForLoadState('networkidle');
    await page.getByRole('heading', { name: '我的书架', exact: true }).waitFor({ state: 'visible', timeout: 12000 });
  }

  try {
    await launch();

    // 导入一本包含 3 章短正文（含纯符号分隔行与读音词）的 TXT 图书用于听书测试
    const sampleTxt = [
      '第1章 初见',
      '---------',
      '第一段测试正文，尉迟登场用于验证听书高亮和朗读控制。',
      '***',
      '第二段测试正文，继续向前推进。',
      '第三段测试正文，用于验证右键从此处开始听。',
      '',
      '第2章 远行',
      '第二章第一段，用于验证自动连播下一章。',
      '第二章第二段，用于验证播完本章定时停止。',
      '',
      '第3章 尾声',
      '第三章正文，不应在播完本章定时停止后自动播放。'
    ].join('\n');

    await page.evaluate(async text => {
      await window.readerApi.importFile('听书测试.txt', new TextEncoder().encode(text));
    }, sampleTxt);
    await page.reload();
    await page.getByRole('button', { name: '打开作品 听书测试', exact: true }).click();
    await page.getByRole('button', { name: '开始阅读', exact: true }).click();
    await page.getByRole('heading', { name: '第1章 初见', exact: true }).waitFor({ state: 'visible' });

    // 1. 系统语音听书、控制栏、高亮、暂停/继续、上下段、语速、右键从这里开始听
    await page.evaluate(() => {
      window.__spoken = [];
      speechSynthesis.speak = utterance => { window.__spoken.push(utterance.text); window.__lastUtterance = utterance; };
      speechSynthesis.cancel = () => { window.__spoken.push('STOP'); };
    });

    await page.getByRole('button', { name: '朗读', exact: true }).click();
    const bar = page.getByRole('region', { name: '听书控制栏' });
    await bar.waitFor({ state: 'visible' });
    // 第 0 段是纯符号分隔线，应自动跳过并高亮第 1 段，且此时「上一段」按钮应禁用
    await waitFor(async () => (await page.locator('p.reading-spoken').getAttribute('data-paragraph')) === '1', '跳过符号行并高亮第2段');
    assert.equal(await bar.getByRole('button', { name: '上一段', exact: true }).isDisabled(), true);
    assert.match((await page.evaluate(() => window.__spoken))[0], /第一段测试正文/u);

    // 暂停与继续
    await bar.getByRole('button', { name: '暂停听书', exact: true }).click();
    await bar.getByRole('button', { name: '继续听书', exact: true }).waitFor({ state: 'visible' });
    await bar.getByRole('button', { name: '继续听书', exact: true }).click();
    await bar.getByRole('button', { name: '暂停听书', exact: true }).waitFor({ state: 'visible' });

    // 下一段 / 上一段应双向跳过纯符号分隔行（第 2 段为 ***）
    await bar.getByRole('button', { name: '下一段', exact: true }).click();
    await waitFor(async () => (await page.locator('p.reading-spoken').getAttribute('data-paragraph')) === '3', '跳过分隔行切到第4段');
    await bar.getByRole('button', { name: '上一段', exact: true }).click();
    await waitFor(async () => (await page.locator('p.reading-spoken').getAttribute('data-paragraph')) === '1', '跳过分隔行切回第2段');

    // 直接单击正文段落应立即跳转到该段朗读
    await page.locator('p[data-paragraph="3"]').click();
    await waitFor(async () => (await page.locator('p.reading-spoken').getAttribute('data-paragraph')) === '3', '单击正文第4段直接朗读');

    // 进度条与 ±15s 控制按钮可见且可拖动时间轴定位段落
    const timelineSlider = bar.getByRole('slider', { name: '本章朗读进度' });
    await timelineSlider.waitFor({ state: 'visible' });
    const maxSec = Number(await timelineSlider.getAttribute('max'));
    assert.ok(maxSec > 0, '本章朗读总时长大于 0');
    await timelineSlider.fill(String(Math.max(0.1, Number((maxSec - 0.2).toFixed(1)))));
    await waitFor(async () => (await page.locator('p.reading-spoken').getAttribute('data-paragraph')) === '4', '拖动朗读进度条跳到末尾段落');
    await bar.getByRole('button', { name: '后退 15 秒', exact: true }).click();
    await waitFor(async () => (await page.locator('p.reading-spoken').getAttribute('data-paragraph')) === '1', '后退 15 秒回到首段');
    // 进度条聚焦后支持键盘方向键 ±5s 步进与 Home/End
    await timelineSlider.focus();
    await page.keyboard.press('End');
    await waitFor(async () => (await page.locator('p.reading-spoken').getAttribute('data-paragraph')) === '4', 'End 键跳到章末段落');
    await page.keyboard.press('Home');
    await waitFor(async () => (await page.locator('p.reading-spoken').getAttribute('data-paragraph')) === '1', 'Home 键回到章首首段');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await waitFor(async () => (await page.locator('p.reading-spoken').getAttribute('data-paragraph')) !== '1', '方向键右箭头步进跳出首段');

    // 右键最后一段选择「从这里开始听」
    await page.locator('p[data-paragraph="4"]').click({ button: 'right' });
    await page.getByRole('menuitem', { name: '从这里开始听', exact: true }).click();
    await waitFor(async () => (await page.locator('p.reading-spoken').getAttribute('data-paragraph')) === '4', '右键从第5段开始听');

    // 切换语速并截图验收控制栏与段落高亮
    await bar.getByRole('button', { name: '切换语速', exact: true }).click();
    assert.match(await bar.getByRole('button', { name: '切换语速', exact: true }).innerText(), /1\.25x/u);

    // 2. 打开听书设置，先验证系统语音听书时试听会自动暂停听书（不卡死）
    await bar.getByRole('button', { name: '听书设置', exact: true }).click();
    const ttsPanel = page.getByRole('complementary', { name: '听书设置面板' });
    await ttsPanel.waitFor({ state: 'visible' });
    await page.screenshot({ path: join(outputs, 'audiobook-reader.png') });
    await ttsPanel.getByRole('button', { name: '试听当前语音', exact: true }).click();
    await bar.getByRole('button', { name: '继续听书', exact: true }).waitFor({ state: 'visible' });

    // 配置自定义 OpenAI 兼容 TTS 并试听 + 自动连播下一章
    await ttsPanel.getByLabel('语音引擎').selectOption('custom');
    await ttsPanel.getByRole('button', { name: 'Kokoro-FastAPI', exact: true }).click();
    assert.equal(await ttsPanel.getByLabel('TTS 模型名').inputValue(), 'kokoro');
    await ttsPanel.getByLabel('自定义 TTS 接口地址').fill(ttsUrl);
    await ttsPanel.getByLabel('TTS 音色标识').fill('zh-test-voice');
    await ttsPanel.getByLabel('读音替换词表').fill('尉迟=郁迟');

    const beforeTestHits = ttsHits.length;
    await ttsPanel.getByRole('button', { name: '试听当前语音', exact: true }).click();
    await waitFor(async () => ttsHits.length > beforeTestHits, '试听请求到达自定义 TTS');
    const lastTestBody = JSON.parse(ttsHits.at(-1).body);
    assert.equal(lastTestBody.voice, 'zh-test-voice');
    assert.match(lastTestBody.input, /纸页阅读器听书功能/u);
    console.log('PASS 听书控制栏、高亮、右键从此处听与自定义 HTTP TTS 试听');

    // 3. 验证自定义 HTTP TTS 读音替换生效，且播完第 1 章最后一段后自动连播第 2 章
    await page.locator('p[data-paragraph="1"]').click({ button: 'right' });
    await page.getByRole('menuitem', { name: '从这里开始听', exact: true }).click();
    await waitFor(
      async () => ttsHits.some(hit => hit.body.includes('郁迟登场')),
      '读音替换词表生效（尉迟->郁迟）',
      80
    );
    await waitFor(
      async () => (await page.locator('.reader-article h1').innerText()).includes('第2章 远行'),
      '自动连播进入第2章',
      100
    );
    await waitFor(
      async () => ttsHits.some(hit => hit.body.includes('第2章 远行')),
      '连播换章自动播报章节标题',
      60
    );
    console.log('PASS 听书读音替换、跳过符号行、换章播报标题与自动连播下一章');

    // 4. 设置定时关闭为「播完本章」，播完第 2 章后自动停止，不进入第 3 章
    await ttsPanel.getByLabel('定时关闭选项').selectOption('chapter');
    await waitFor(async () => (await bar.count()) === 0, '播完本章后自动停止听书', 100);
    assert.match(await page.locator('.reader-article h1').innerText(), /第2章 远行/u);
    console.log('PASS 定时关闭（播完本章）自动停止');

    // 4.5 验证音频缓存复用：在已播过的第 2 章重新朗读并点击段落回跳，不应重复请求 TTS 合成
    const ch2FirstHitsBefore = ttsHits.filter(hit => hit.body.includes('第二章第一段')).length;
    assert.ok(ch2FirstHitsBefore >= 1, '第 2 章首段已完成过合成');
    await page.getByRole('button', { name: '朗读', exact: true }).click();
    await bar.waitFor({ state: 'visible' });
    await waitFor(async () => (await bar.innerText()).includes('已缓存 2/2'), '复用已缓存整章音频');
    await page.locator('p[data-paragraph="0"]').click();
    await wait(160);
    const ch2FirstHitsAfter = ttsHits.filter(hit => hit.body.includes('第二章第一段')).length;
    assert.equal(ch2FirstHitsAfter, ch2FirstHitsBefore, '跳回已朗读段落直接命中缓存，不重复合成');
    await bar.getByRole('button', { name: '结束听书', exact: true }).click();
    console.log('PASS 整章朗读音频缓存复用与回跳零等待');

    // 5. 切换为 Edge 语音（测试环境无外网），验证自动回退系统语音、离开阅读页后台迷你条续播及结束重置定时
    await ttsPanel.getByLabel('语音引擎').selectOption('edge');
    await page.evaluate(() => { window.__spoken = []; });
    await page.getByRole('button', { name: '朗读', exact: true }).click();
    await bar.waitFor({ state: 'visible' });
    await waitFor(async () => (await page.evaluate(() => window.__spoken.length)) > 0, 'Edge 失败自动回退系统语音');
    assert.match(await bar.innerText(), /已自动回退/u);
    await page.getByRole('button', { name: '返回书架', exact: true }).click();
    const miniBar = page.getByRole('region', { name: '后台听书播放条' });
    await miniBar.waitFor({ state: 'visible' });
    assert.match(await miniBar.innerText(), /听书测试/u);
    await miniBar.getByRole('button', { name: '下一段', exact: true }).click();
    await miniBar.getByRole('button', { name: '回到阅读', exact: true }).click();
    await bar.waitFor({ state: 'visible' });
    await waitFor(async () => (await page.locator('p.reading-spoken').getAttribute('data-paragraph')) === '1', '后台切换段落后回到阅读页仍定位到新段落');
    await ttsPanel.getByLabel('定时关闭选项').selectOption('15');
    await bar.getByRole('button', { name: '结束听书', exact: true }).click();
    assert.equal(await ttsPanel.getByLabel('定时关闭选项').inputValue(), 'off');
    console.log('PASS Edge 离线自动回退、后台迷你条续播与结束重置定时');

    // 6. 重启验证听书设置持久化
    await ttsPanel.getByLabel('语音引擎').selectOption('custom');
    await electron.close();
    electron = null;
    await launch();
    const persisted = await page.evaluate(() => window.readerApi.ttsSettings());
    assert.equal(persisted.engine, 'custom');
    assert.equal(persisted.customUrl, ttsUrl);
    assert.equal(persisted.customVoice, 'zh-test-voice');
    assert.equal(persisted.rate, 1.25);
    console.log('PASS 听书设置重启持久化');

    assert.deepEqual(failures, []);
    console.log('ALL AUDIOBOOK CHECKS PASSED');
  } finally {
    if (electron) await electron.close();
    await new Promise(resolveClose => server.close(resolveClose));
    await rm(scratch, { recursive: true, force: true });
  }
}

run().catch(error => {
  console.error(error);
  process.exit(1);
});
