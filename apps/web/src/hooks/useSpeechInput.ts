import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * 语音输入（1.7.0）：用浏览器自带的语音识别，**不上传音频、不落盘**。
 *
 * 为什么不用云端 ASR：这个产品是自部署、数据留在家里的，为了说一句话就把录音
 * 传到第三方服务，与定位冲突。浏览器 Web Speech 的识别由浏览器实现（Chrome 走
 * 系统/厂商的识别服务），我们这一层只拿最终文本，不做任何录音、缓存或上传。
 *
 * 兼容：`SpeechRecognition` 目前只有 Chromium 系带前缀实现（`webkitSpeechRecognition`），
 * Firefox / Safari 多数版本没有 —— 不支持时 `supported` 为 false，界面直接不渲染麦克风。
 */

interface SpeechAlternative {
  transcript: string;
}
interface SpeechResult {
  isFinal: boolean;
  length: number;
  0: SpeechAlternative;
}
interface SpeechResultList {
  length: number;
  [index: number]: SpeechResult;
}
interface SpeechEvent {
  resultIndex: number;
  results: SpeechResultList;
}
interface SpeechErrorEvent {
  error: string;
}
interface RecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: SpeechEvent) => void) | null;
  onerror: ((e: SpeechErrorEvent) => void) | null;
  onend: (() => void) | null;
  onstart: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}
type RecognitionCtor = new () => RecognitionLike;

function getCtor(): RecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** 浏览器错误码 → 用户能照做的一句话（原始码对用户没有意义） */
export function explainSpeechError(code: string): string {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return '没有麦克风权限，请在浏览器地址栏的权限里允许麦克风后重试';
    case 'no-speech':
      return '没有识别到语音，请靠近麦克风再说一次';
    case 'audio-capture':
      return '没有找到可用的麦克风';
    case 'network':
      return '语音识别服务连接失败（需要联网），请稍后重试';
    case 'aborted':
      return '';
    default:
      return `语音识别失败（${code || '未知原因'}），可改用键盘输入`;
  }
}

export interface UseSpeechInputResult {
  /** 浏览器是否支持语音识别（不支持就别渲染麦克风） */
  supported: boolean;
  listening: boolean;
  /** 边说边出的中间结果，仅供输入框预览 */
  interim: string;
  start: () => void;
  stop: () => void;
  toggle: () => void;
}

export function useSpeechInput(opts: {
  /** 一段话说完（final 结果）时回调 */
  onText: (text: string) => void;
  /** 出错时回调；`aborted` 不回调（那是我们自己停的） */
  onError?: (message: string) => void;
}): UseSpeechInputResult {
  const [supported] = useState<boolean>(() => getCtor() !== null);
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const recRef = useRef<RecognitionLike | null>(null);
  // 回调放进 ref：避免 onText 每次渲染变化就重建识别实例（会让说话中途断掉）
  const textRef = useRef(opts.onText);
  const errRef = useRef(opts.onError);
  textRef.current = opts.onText;
  errRef.current = opts.onError;

  const stop = useCallback((): void => {
    const rec = recRef.current;
    recRef.current = null;
    setListening(false);
    setInterim('');
    try {
      rec?.stop();
    } catch {
      // 已经结束再 stop 会抛 InvalidStateError，忽略即可
    }
  }, []);

  const start = useCallback((): void => {
    const Ctor = getCtor();
    if (!Ctor) return;
    // 上一段还没收尾：先掐掉，避免两个识别实例同时出结果
    try {
      recRef.current?.abort();
    } catch {
      /* 同上 */
    }
    const rec = new Ctor();
    rec.lang = 'zh-CN';
    rec.interimResults = true;
    rec.continuous = false; // 单次识别：说完一句就结束，不常驻监听
    let finalText = '';
    rec.onstart = () => setListening(true);
    rec.onresult = (e) => {
      let finals = '';
      let draft = '';
      for (let i = e.resultIndex; i < e.results.length; i += 1) {
        const r = e.results[i];
        const t = r[0]?.transcript ?? '';
        if (r.isFinal) finals += t;
        else draft += t;
      }
      if (finals) finalText += finals;
      setInterim(draft);
    };
    rec.onerror = (e) => {
      const msg = explainSpeechError(e.error);
      setListening(false);
      setInterim('');
      if (msg) errRef.current?.(msg);
    };
    rec.onend = () => {
      setListening(false);
      setInterim('');
      recRef.current = null;
      const text = finalText.trim();
      if (text) textRef.current(text);
    };
    recRef.current = rec;
    setInterim('');
    try {
      rec.start();
    } catch (e) {
      recRef.current = null;
      setListening(false);
      errRef.current?.(explainSpeechError(e instanceof Error ? e.message : 'start-failed'));
    }
  }, []);

  const toggle = useCallback((): void => {
    if (recRef.current) stop();
    else start();
  }, [start, stop]);

  // 卸载时必须停：否则离开页面后识别还在跑，麦克风指示灯一直亮
  useEffect(() => () => {
    try {
      recRef.current?.abort();
    } catch {
      /* 忽略 */
    }
    recRef.current = null;
  }, []);

  return { supported, listening, interim, start, stop, toggle };
}
