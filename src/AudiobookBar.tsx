import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Clock, Maximize2, Minimize2, Pause, Play, RotateCcw, RotateCw, Settings2, SkipBack, SkipForward, Square, Volume2 } from 'lucide-react';
import { api, defaultTtsSettings, errorText, type TtsCustomFormat, type TtsEngine, type TtsSettings, type TtsVoice } from './types';

export type SleepOption = 'off' | '15' | '30' | '60' | 'chapter';
export type CachedTimelineRange = { start: number; end: number };

const SPEED_STEPS = [0.75, 1, 1.25, 1.5, 1.75, 2];
const SLEEP_CYCLE: SleepOption[] = ['off', '15', '30', '60', 'chapter'];

const CUSTOM_TTS_PRESETS: { name: string; patch: Partial<TtsSettings> }[] = [
  {
    name: 'OpenAI',
    patch: { customFormat: 'openai', customUrl: 'https://api.openai.com/v1/audio/speech', customModel: 'tts-1', customVoice: 'alloy' }
  },
  {
    name: 'Kokoro-FastAPI',
    patch: { customFormat: 'openai', customUrl: 'http://127.0.0.1:8880/v1/audio/speech', customModel: 'kokoro', customVoice: 'zf_xiaoxiao' }
  },
  {
    name: 'Fish Speech',
    patch: {
      customFormat: 'generic-post',
      customUrl: 'http://127.0.0.1:8080/v1/tts',
      customModel: 'fish-speech',
      customVoice: 'default',
      customBody: '{\n  "text": {{text}},\n  "format": "mp3"\n}'
    }
  },
  {
    name: 'CosyVoice',
    patch: {
      customFormat: 'generic-post',
      customUrl: 'http://127.0.0.1:9880/tts',
      customModel: 'cosyvoice',
      customVoice: '中文女',
      customBody: '{\n  "text": {{text}},\n  "speaker": "{{voice}}",\n  "speed": {{rate}}\n}'
    }
  },
  {
    name: 'MultiTTS (GET)',
    patch: {
      customFormat: 'generic-get',
      customUrl: 'http://127.0.0.1:8774/forward?text={{text}}&speed={{rate}}',
      customVoice: 'default'
    }
  }
];

export function formatCountdown(seconds: number) {
  const safe = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

type BarProps = {
  paused: boolean;
  loading: boolean;
  paragraph: number | null;
  totalParagraphs: number;
  currentTime: number;
  totalDuration: number;
  cachedRanges?: CachedTimelineRange[];
  cachedCount?: number;
  totalSegments?: number;
  resolveTimeParagraph?: (seconds: number) => number | null;
  canPrev?: boolean;
  canNext?: boolean;
  note: string;
  rate: number;
  sleepOption: SleepOption;
  sleepRemaining: number;
  settingsOpen: boolean;
  compact?: boolean;
  onToggleCompact?: () => void;
  onTogglePause: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (seconds: number) => void;
  onSkipBy: (deltaSeconds: number) => void;
  onChangeRate: (rate: number) => void;
  onCycleSleep: () => void;
  onToggleSettings: () => void;
  onStop: () => void;
};

export function AudiobookBar({
  paused, loading, paragraph, totalParagraphs, currentTime, totalDuration,
  cachedRanges = [], cachedCount = 0, totalSegments = 0, resolveTimeParagraph,
  canPrev, canNext, note, rate,
  sleepOption, sleepRemaining, settingsOpen, compact = false, onToggleCompact,
  onTogglePause, onPrev, onNext, onSeek, onSkipBy, onChangeRate, onCycleSleep, onToggleSettings, onStop
}: BarProps) {
  const [scrubTime, setScrubTime] = useState<number | null>(null);
  const draggingRef = useRef(false);
  const scrubValueRef = useRef<number | null>(null);

  const prevEnabled = canPrev ?? (paragraph !== null && paragraph > 0);
  const nextEnabled = canNext ?? (paragraph !== null && paragraph + 1 < totalParagraphs);
  const nextSpeed = () => {
    const idx = SPEED_STEPS.findIndex(v => v > rate + 0.01);
    onChangeRate(SPEED_STEPS[idx >= 0 ? idx : 0]);
  };
  const sleepLabel = sleepOption === 'off'
    ? '定时'
    : sleepOption === 'chapter'
      ? '本章完'
      : formatCountdown(sleepRemaining);

  const safeTotal = Math.max(0.1, totalDuration);
  const displayTime = Math.max(0, Math.min(totalDuration, scrubTime ?? currentTime));
  const playedPct = totalDuration > 0 ? Math.max(0, Math.min(100, (displayTime / safeTotal) * 100)) : 0;
  const scrubParagraph = scrubTime !== null ? resolveTimeParagraph?.(scrubTime) ?? null : null;

  const commitScrub = () => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    const target = scrubValueRef.current;
    scrubValueRef.current = null;
    setScrubTime(null);
    if (target !== null) onSeek(target);
  };

  if (compact) {
    return <div className="audiobook-bar compact" role="region" aria-label="听书控制栏">
      <button className="primary audiobook-play" type="button" aria-label={paused ? '继续听书' : '暂停听书'} title={paused ? '继续听书' : '暂停听书'} onClick={onTogglePause}>
        {paused ? <Play size={15}/> : <Pause size={15}/>}
      </button>
      <span className="audiobook-compact-label" role="status">
        {loading
          ? '合成中…'
          : totalDuration > 0
            ? `${formatCountdown(displayTime)} / ${formatCountdown(totalDuration)}`
            : paused
              ? '已暂停'
              : paragraph !== null && totalParagraphs > 0
                ? `${paragraph + 1}/${totalParagraphs}`
                : '听书中'}
      </span>
      <button className="secondary audiobook-chip" type="button" aria-label="切换语速" title="点击切换语速" onClick={nextSpeed}>{rate.toFixed(2).replace(/\.00$/u, '.0')}x</button>
      {onToggleCompact && <button className="icon" type="button" aria-label="展开听书控制栏" title="展开听书控制栏" onClick={onToggleCompact}><Maximize2 size={14}/></button>}
      <button className="icon" type="button" aria-label="结束听书" title="停止并关闭听书" onClick={onStop}><Square size={14}/></button>
    </div>;
  }

  return <div className="audiobook-bar" role="region" aria-label="听书控制栏">
    <div className="audiobook-timeline">
      <span className="audiobook-time" aria-label="已朗读时间">{formatCountdown(displayTime)}</span>
      <div className="audiobook-progress-wrap">
        {scrubTime !== null && <div className="audiobook-scrub-tip" role="status"
          style={{ '--scrub-pct': `${Math.max(8, Math.min(92, playedPct))}%` } as CSSProperties}>
          <b>{formatCountdown(scrubTime)}</b>
          {scrubParagraph !== null && <small>第 {scrubParagraph + 1} 段</small>}
        </div>}
        <div className="audiobook-track" aria-hidden="true">
          {cachedRanges.map((range, idx) => <span key={idx} className="audiobook-buffered"
            style={{ left: `${range.start}%`, width: `${Math.max(0.5, range.end - range.start)}%` }}/>)}
          <span className="audiobook-played" style={{ width: `${playedPct}%` }}/>
        </div>
        <input
          type="range"
          className="audiobook-range"
          aria-label="本章朗读进度"
          min={0}
          max={Math.max(0.5, Number(totalDuration.toFixed(2)))}
          step={0.01}
          value={Number(displayTime.toFixed(2))}
          disabled={totalDuration <= 0}
          onPointerDown={() => {
            draggingRef.current = true;
            scrubValueRef.current = currentTime;
            setScrubTime(currentTime);
          }}
          onChange={event => {
            const next = Number(event.target.value);
            if (draggingRef.current) {
              scrubValueRef.current = next;
              setScrubTime(next);
            } else {
              setScrubTime(null);
              scrubValueRef.current = null;
              if (Math.abs(next - currentTime) >= 0.02) onSeek(next);
            }
          }}
          onPointerUp={commitScrub}
          onPointerCancel={() => {
            draggingRef.current = false;
            scrubValueRef.current = null;
            setScrubTime(null);
          }}
          onKeyDown={event => {
            if (event.key === 'Escape' && draggingRef.current) {
              event.preventDefault();
              draggingRef.current = false;
              scrubValueRef.current = null;
              setScrubTime(null);
              return;
            }
            if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
              event.preventDefault();
              onSeek(Math.max(0, currentTime - 5));
            } else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
              event.preventDefault();
              onSeek(Math.min(totalDuration, currentTime + 5));
            } else if (event.key === 'Home') {
              event.preventDefault();
              onSeek(0);
            } else if (event.key === 'End') {
              event.preventDefault();
              onSeek(totalDuration);
            }
          }}
          onBlur={commitScrub}
        />
      </div>
      <span className="audiobook-time" aria-label="本章预计总时长">{formatCountdown(totalDuration)}</span>
    </div>
    <div className="audiobook-main-row">
      <div className="audiobook-controls">
        <button className="icon" type="button" aria-label="上一段" title="上一段" disabled={!prevEnabled} onClick={onPrev}><SkipBack size={16}/></button>
        <button className="icon audiobook-skip-btn" type="button" aria-label="后退 15 秒" title="后退 15 秒" disabled={totalDuration <= 0} onClick={() => onSkipBy(-15)}>
          <RotateCcw size={14}/><span>15</span>
        </button>
        <button className="primary audiobook-play" type="button" aria-label={paused ? '继续听书' : '暂停听书'} title={paused ? '继续听书' : '暂停听书'} onClick={onTogglePause}>
          {paused ? <Play size={16}/> : <Pause size={16}/>}
        </button>
        <button className="icon audiobook-skip-btn" type="button" aria-label="前进 15 秒" title="前进 15 秒" disabled={totalDuration <= 0} onClick={() => onSkipBy(15)}>
          <RotateCw size={14}/><span>15</span>
        </button>
        <button className="icon" type="button" aria-label="下一段" title="下一段" disabled={!nextEnabled} onClick={onNext}><SkipForward size={16}/></button>
      </div>
      <div className="audiobook-status">
        <strong role="status">{loading ? '正在合成语音…' : paused ? '已暂停' : '正在听书'}</strong>
        <small>
          {paragraph !== null && totalParagraphs > 0 ? `第 ${paragraph + 1} / ${totalParagraphs} 段` : ''}
          {note ? ` · ${note}` : ''}
          {totalSegments > 0 && cachedCount > 0 ? ` · 已缓存 ${cachedCount}/${totalSegments}` : ''}
        </small>
      </div>
      <div className="audiobook-actions">
        <button className="secondary audiobook-chip" type="button" aria-label="切换语速" title="点击切换语速" onClick={nextSpeed}>{rate.toFixed(2).replace(/\.00$/u, '.0')}x</button>
        <button className="secondary audiobook-chip" type="button" aria-label="定时关闭" title="点击切换定时关闭" aria-pressed={sleepOption !== 'off'} onClick={onCycleSleep}>
          <Clock size={14}/>{sleepLabel}
        </button>
        <button className="icon" type="button" aria-label="听书设置" title="听书设置" aria-pressed={settingsOpen} onClick={onToggleSettings}><Settings2 size={17}/></button>
        {onToggleCompact && <button className="icon" type="button" aria-label="收起听书控制栏" title="收起为胶囊" onClick={onToggleCompact}><Minimize2 size={15}/></button>}
        <button className="icon" type="button" aria-label="结束听书" title="停止并关闭听书" onClick={onStop}><Square size={15}/></button>
      </div>
    </div>
  </div>;
}

type MiniBarProps = {
  bookTitle: string;
  chapterTitle: string;
  paused: boolean;
  loading: boolean;
  paragraph: number | null;
  totalParagraphs: number;
  currentTime: number;
  totalDuration: number;
  canPrev?: boolean;
  canNext?: boolean;
  rate: number;
  sleepOption: SleepOption;
  sleepRemaining: number;
  onTogglePause: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (seconds: number) => void;
  onChangeRate: (rate: number) => void;
  onCycleSleep: () => void;
  onReturn: () => void;
  onStop: () => void;
};

export function MiniAudiobookBar({
  bookTitle, chapterTitle, paused, loading, paragraph, totalParagraphs, currentTime, totalDuration, canPrev, canNext,
  rate, sleepOption, sleepRemaining,
  onTogglePause, onPrev, onNext, onSeek, onChangeRate, onCycleSleep, onReturn, onStop
}: MiniBarProps) {
  const [scrubTime, setScrubTime] = useState<number | null>(null);
  const draggingRef = useRef(false);
  const scrubValueRef = useRef<number | null>(null);

  const prevEnabled = canPrev ?? (paragraph !== null && paragraph > 0);
  const nextEnabled = canNext ?? (paragraph !== null && paragraph + 1 < totalParagraphs);
  const nextSpeed = () => {
    const idx = SPEED_STEPS.findIndex(v => v > rate + 0.01);
    onChangeRate(SPEED_STEPS[idx >= 0 ? idx : 0]);
  };
  const sleepLabel = sleepOption === 'off'
    ? '定时'
    : sleepOption === 'chapter'
      ? '本章完'
      : formatCountdown(sleepRemaining);
  const safeTotal = Math.max(0.1, totalDuration);
  const displayTime = Math.max(0, Math.min(totalDuration, scrubTime ?? currentTime));
  const pct = totalDuration > 0 ? Math.max(0, Math.min(100, (displayTime / safeTotal) * 100)) : 0;

  const commitScrub = () => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    const target = scrubValueRef.current;
    scrubValueRef.current = null;
    setScrubTime(null);
    if (target !== null) onSeek(target);
  };

  return <div className="mini-audiobook-bar" role="region" aria-label="后台听书播放条">
    <div className="mini-audiobook-main">
      <div className="mini-audiobook-controls">
        <button className="icon" type="button" aria-label="上一段" title="上一段" disabled={!prevEnabled} onClick={onPrev}><SkipBack size={15}/></button>
        <button className="primary audiobook-play" type="button" aria-label={paused ? '继续听书' : '暂停听书'} title={paused ? '继续听书' : '暂停听书'} onClick={onTogglePause}>
          {paused ? <Play size={15}/> : <Pause size={15}/>}
        </button>
        <button className="icon" type="button" aria-label="下一段" title="下一段" disabled={!nextEnabled} onClick={onNext}><SkipForward size={15}/></button>
      </div>
      <button type="button" className="mini-audiobook-info" title="回到阅读页" onClick={onReturn}>
        <b>{bookTitle}</b>
        <small>
          {loading ? '正在合成语音…' : paused ? '已暂停' : '正在听书'}
          {chapterTitle ? ' · ' + chapterTitle : ''}
          {totalDuration > 0 ? ` · ${formatCountdown(displayTime)} / ${formatCountdown(totalDuration)}` : ''}
        </small>
      </button>
      <div className="mini-audiobook-actions">
        <button className="secondary audiobook-chip" type="button" aria-label="切换语速" title="点击切换语速" onClick={nextSpeed}>{rate.toFixed(2).replace(/\.00$/u, '.0')}x</button>
        <button className="secondary audiobook-chip" type="button" aria-label="定时关闭" title="点击切换定时关闭" aria-pressed={sleepOption !== 'off'} onClick={onCycleSleep}>
          <Clock size={13}/>{sleepLabel}
        </button>
        <button type="button" className="secondary" onClick={onReturn}>回到阅读</button>
        <button type="button" className="icon" aria-label="结束后台听书" title="停止并关闭听书" onClick={onStop}><Square size={14}/></button>
      </div>
    </div>
    {totalDuration > 0 && <div className="mini-audiobook-progress">
      <div className="audiobook-track" aria-hidden="true">
        <span className="audiobook-played" style={{ width: `${pct}%` }}/>
      </div>
      <input type="range" className="audiobook-range" aria-label="后台朗读进度" min={0} max={Math.max(0.5, Number(totalDuration.toFixed(2)))} step={0.01}
        value={Number(displayTime.toFixed(2))}
        onPointerDown={() => {
          draggingRef.current = true;
          scrubValueRef.current = currentTime;
          setScrubTime(currentTime);
        }}
        onChange={event => {
          const next = Number(event.target.value);
          if (draggingRef.current) {
            scrubValueRef.current = next;
            setScrubTime(next);
          } else {
            setScrubTime(null);
            scrubValueRef.current = null;
            if (Math.abs(next - currentTime) >= 0.02) onSeek(next);
          }
        }}
        onPointerUp={commitScrub}
        onPointerCancel={() => {
          draggingRef.current = false;
          scrubValueRef.current = null;
          setScrubTime(null);
        }}
        onKeyDown={event => {
          if (event.key === 'Escape' && draggingRef.current) {
            event.preventDefault();
            draggingRef.current = false;
            scrubValueRef.current = null;
            setScrubTime(null);
            return;
          }
          if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
            event.preventDefault();
            onSeek(Math.max(0, currentTime - 5));
          } else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
            event.preventDefault();
            onSeek(Math.min(totalDuration, currentTime + 5));
          } else if (event.key === 'Home') {
            event.preventDefault();
            onSeek(0);
          } else if (event.key === 'End') {
            event.preventDefault();
            onSeek(totalDuration);
          }
        }}
        onBlur={commitScrub}/>
    </div>}
  </div>;
}

type PanelProps = {
  value: TtsSettings;
  voices: TtsVoice[];
  sleepOption: SleepOption;
  sleepRemaining: number;
  onChange: (next: TtsSettings) => void;
  onChangeSleep: (option: SleepOption) => void;
  onTest: (settings: TtsSettings) => Promise<void>;
};

export function TtsSettingsPanel({ value, voices, sleepOption, sleepRemaining, onChange, onChangeSleep, onTest }: PanelProps) {
  const [systemVoices, setSystemVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState('');
  const [testError, setTestError] = useState('');

  useEffect(() => {
    const synth = window.speechSynthesis;
    if (!synth) return;
    const load = () => setSystemVoices(synth.getVoices().slice());
    load();
    synth.addEventListener?.('voiceschanged', load);
    return () => synth.removeEventListener?.('voiceschanged', load);
  }, []);

  const orderedSystemVoices = useMemo(() => {
    return [...systemVoices].sort((a, b) => {
      const aZh = a.lang.toLowerCase().startsWith('zh') ? 0 : 1;
      const bZh = b.lang.toLowerCase().startsWith('zh') ? 0 : 1;
      if (aZh !== bZh) return aZh - bZh;
      return a.name.localeCompare(b.name, 'zh-CN');
    });
  }, [systemVoices]);

  async function runTest() {
    setTesting(true);
    setTestResult('');
    setTestError('');
    try {
      await onTest(value);
      setTestResult('试听已开始播放。');
    } catch (error) {
      setTestError(errorText(error));
    } finally {
      setTesting(false);
    }
  }

  return <div className="style-controls tts-controls">
    <label className="field-group">语音引擎
      <select aria-label="语音引擎" value={value.engine} onChange={event => onChange({ ...value, engine: event.target.value as TtsEngine })}>
        <option value="edge">微软 Edge 在线语音（自然人声）</option>
        <option value="system">Windows 系统语音（离线）</option>
        <option value="custom">自定义 HTTP / OpenAI 兼容 TTS</option>
      </select>
    </label>

    {value.engine === 'edge' && <>
      <label className="field-group">Edge 音色
        <select aria-label="Edge 音色" value={value.edgeVoice} onChange={event => onChange({ ...value, edgeVoice: event.target.value })}>
          {voices.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
        </select>
      </label>
      <label className="check">
        <input type="checkbox" checked={value.autoFallback} onChange={event => onChange({ ...value, autoFallback: event.target.checked })}/>
        离线或连接失败时自动回退系统语音
      </label>
    </>}

    {value.engine === 'system' && <label className="field-group">系统语音音色
      <select aria-label="系统语音音色" value={value.systemVoice} onChange={event => onChange({ ...value, systemVoice: event.target.value })}>
        <option value="">跟随系统默认中文语音</option>
        {orderedSystemVoices.map(v => <option key={v.voiceURI} value={v.voiceURI}>{v.name} ({v.lang})</option>)}
      </select>
      {!orderedSystemVoices.length && <small className="background-hint">未检测到可用系统语音，可在 Windows 设置中安装中文语音包。</small>}
    </label>}

    {value.engine === 'custom' && <div className="tts-custom-box">
      <div className="field-group">
        <span className="field-title">常用接口一键预设</span>
        <div className="tts-presets">
          {CUSTOM_TTS_PRESETS.map(preset => <button key={preset.name} type="button" className="secondary tts-preset-btn"
            onClick={() => onChange({ ...value, ...preset.patch })}>{preset.name}</button>)}
        </div>
      </div>
      <label className="field-group">接口格式
        <select aria-label="自定义接口格式" value={value.customFormat} onChange={event => onChange({ ...value, customFormat: event.target.value as TtsCustomFormat })}>
          <option value="openai">OpenAI 兼容（/v1/audio/speech）</option>
          <option value="generic-post">自定义 POST JSON 模板</option>
          <option value="generic-get">自定义 GET URL 模板</option>
        </select>
      </label>
      <label className="field-group">接口地址
        <input type="url" aria-label="自定义 TTS 接口地址"
          placeholder={value.customFormat === 'generic-get' ? 'http://127.0.0.1:8080/tts?text={{text}}&rate={{rate}}' : 'http://127.0.0.1:8880/v1/audio/speech'}
          value={value.customUrl} onChange={event => onChange({ ...value, customUrl: event.target.value })}/>
      </label>
      <label className="field-group">API Key（可选）
        <input type="password" aria-label="API Key" placeholder="留空表示无需鉴权"
          value={value.customApiKey} onChange={event => onChange({ ...value, customApiKey: event.target.value })}/>
      </label>
      <label className="field-group">模型名
        <input type="text" aria-label="TTS 模型名" placeholder="tts-1"
          value={value.customModel} onChange={event => onChange({ ...value, customModel: event.target.value })}/>
      </label>
      <label className="field-group">音色标识（voice）
        <input type="text" aria-label="TTS 音色标识" placeholder="alloy"
          value={value.customVoice} onChange={event => onChange({ ...value, customVoice: event.target.value })}/>
      </label>
      {value.customFormat === 'generic-post' && <label className="field-group">POST 请求体模板
        <textarea rows={4} aria-label="POST 请求体模板" value={value.customBody} onChange={event => onChange({ ...value, customBody: event.target.value })}/>
        <small className="background-hint">支持变量：{'{{text}}'}（已 JSON 转义）、{'{{voice}}'}、{'{{rate}}'}、{'{{model}}'}。</small>
      </label>}
      {value.customFormat === 'generic-get' && <small className="background-hint">URL 中支持 {'{{text}}'}、{'{{voice}}'}、{'{{rate}}'}、{'{{model}}'}，会自动进行 URL 编码。</small>}
      <label className="field-group">额外请求头（可选，每行 Key: Value）
        <textarea rows={2} aria-label="额外请求头" placeholder="X-Custom-Header: value"
          value={value.customHeaders} onChange={event => onChange({ ...value, customHeaders: event.target.value })}/>
      </label>
    </div>}

    <div className="background-actions">
      <button type="button" className="secondary" disabled={testing} onClick={() => void runTest()}>
        <Volume2 size={15}/>{testing ? '正在试听…' : '试听当前语音'}
      </button>
    </div>
    {testResult && <small className="background-hint" role="status">{testResult}</small>}
    {testError && <small role="alert">{testError}</small>}

    <label className="field-group">
      <span className="field-value">朗读语速<output>{value.rate.toFixed(2)}x</output></span>
      <input type="range" aria-label="朗读语速" min={0.5} max={2} step={0.05} value={value.rate}
        onChange={event => onChange({ ...value, rate: Number(event.target.value) })}/>
    </label>

    <label className="field-group">
      <span className="field-value">朗读音量<output>{Math.round(value.volume * 100)}%</output></span>
      <input type="range" aria-label="朗读音量" min={0.1} max={1} step={0.05} value={value.volume}
        onChange={event => onChange({ ...value, volume: Number(event.target.value) })}/>
    </label>

    <label className="check">
      <input type="checkbox" checked={value.autoNextChapter} onChange={event => onChange({ ...value, autoNextChapter: event.target.checked })}/>
      读完本章自动连播下一章
    </label>

    <label className="check">
      <input type="checkbox" checked={value.speakChapterTitle} onChange={event => onChange({ ...value, speakChapterTitle: event.target.checked })}/>
      连播换章时朗读章节标题
    </label>

    <label className="check">
      <input type="checkbox" checked={value.preventSleep} onChange={event => onChange({ ...value, preventSleep: event.target.checked })}/>
      听书时防止电脑自动休眠
    </label>

    <label className="field-group">读音替换词表（仅朗读生效）
      <textarea rows={3} aria-label="读音替换词表" placeholder={'每行一条：原词=替换读音\n例如：尉迟=郁迟'}
        value={value.pronunciationRules} onChange={event => onChange({ ...value, pronunciationRules: event.target.value })}/>
      <small className="background-hint">用于修正多音字或人名读音，不改变正文显示；纯符号分隔行会自动跳过。</small>
    </label>

    <label className="field-group">定时关闭
      <select aria-label="定时关闭选项" value={sleepOption} onChange={event => onChangeSleep(event.target.value as SleepOption)}>
        <option value="off">关闭</option>
        <option value="15">15 分钟后停止</option>
        <option value="30">30 分钟后停止</option>
        <option value="60">60 分钟后停止</option>
        <option value="chapter">播完本章后停止</option>
      </select>
      {sleepOption !== 'off' && sleepOption !== 'chapter' && <small className="background-hint">剩余 {formatCountdown(sleepRemaining)}</small>}
    </label>

    <button className="secondary" type="button" onClick={() => onChange(defaultTtsSettings)}>恢复默认听书设置</button>
  </div>;
}

export function nextSleepOption(current: SleepOption): SleepOption {
  const index = SLEEP_CYCLE.indexOf(current);
  return SLEEP_CYCLE[(index + 1) % SLEEP_CYCLE.length];
}
