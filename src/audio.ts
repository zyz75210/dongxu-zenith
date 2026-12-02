/**
 * 训练播报 —— 比赛语音（MP3）/ 亲切语音（TTS）两套。
 *
 * ## 两种播报模式
 *   - race（比赛）：播放比赛现场的 MP3 录音。
 *     开头 = MP3 里"裁判员准备→运动员准备→预备" + 那声"嘀"（起跳信号），
 *       中间不做任何 TTS 补充 —— 口令和"嘀"都是原录音里现成的，不是另外生成的。
 *     结尾 = seek 到该文件"停"字的位置再播一下。
 *     中间报时（"十/二十/三十…"）属于「训练音乐」大功能，后续再做。
 *   - soft（亲切）：用系统 TTS 播"3、2、1、开始 / 停"。
 *
 * ## 计时起点怎么和哨声对齐（v1.4.1 改）
 *   旧做法：按固定 7 秒算「口令该播完了」，到点开跳。
 *     两个误差叠在一起 —— 每个文件真正的哨声结束在 6.62~6.77 秒（差 0.2~0.4 秒），
 *     再加上 createAudioPlayer 后多等的一次 `await seekTo(0)`（安卓 100~400ms）。
 *     结果就是「哨都响完了，计时还没开始」。
 *   现在：不再猜时间。播起来之后每 30ms 读一次 `currentTime`，
 *     音频真正走到哨声结束点才触发开跳（见 waitIntroEnd）。
 *     同时开头不再做无意义的 seekTo(0)。
 *   哨声结束时刻（RACE_INTRO_AT）是逐帧解析 MP3 响度包络实测的，不是估的。
 *
 * ## 为什么比赛模式不裁剪文件、而是用 seek 定位
 *   环境里没有 ffmpeg，硬裁 MP3 字节容易坏。expo-audio 支持 seekTo(秒)：
 *   结尾"停" = seek 到该时间点再 play。
 *   三个文件的"停"时间点：10s → 15.8，30s → 35.8，60s → 65.8。
 *
 * ## 为什么用 createAudioPlayer 而不是 useAudioPlayer
 *   之前 useAudioPlayer 在组件顶层无条件建三个播放器，相机页一挂载就同时
 *   初始化音频 + 相机两套原生模块，Android 上抢资源直接闪退。
 *   改成 createAudioPlayer：真正要播时才建，用完 remove() 释放。
 *
 * ## 退出即静音（防残留）
 *   - 所有 setTimeout 都登记进列表，stopAll 时统一 clear。
 *   - 用一个「会话令牌」generation：每次 stopAll 都 +1，异步的 seekTo 完成后
 *     先检查令牌，对不上就说明期间发生过 stopAll（退出/切换），直接放弃 play。
 *     这样退出后绝不会有"停"字或"嘀"声再蹦出来。
 */

import { useEffect, useRef } from 'react';
import { createAudioPlayer, type AudioPlayer } from 'expo-audio';
import * as Speech from 'expo-speech';

/** 播报模式 */
export type VoiceMode = 'race' | 'soft';

/** 三段比赛 MP3 的资源引用（require 才能被 Metro 打进包） */
const RACE_10 = require('../assets/audio/race-10s.mp3');
const RACE_30 = require('../assets/audio/race-30s.mp3');
const RACE_60 = require('../assets/audio/race-60s.mp3');

/** 每段 MP3 里"停"字的时间点（秒），转录得到，结尾 seek 用 */
const RACE_STOP_AT: Record<number, number> = {
  10: 15.8,
  30: 35.8,
  60: 65.8,
};

/**
 * 每段 MP3 里「嘀」声**结束**的精确时刻（秒）。
 *
 * 这组数不是估的，是逐帧解析 MP3 的编码数据量、还原出响度包络后测出来的：
 * 「嘀」是一声约 100ms 的孤立短音，前面是「预备」的静音间隙、后面直接是静音，
 * 边界非常硬（末帧有声 → 下一帧 0 比特）。
 *
 *   10s（44.1kHz）：6.661 起音 → 6.740 末帧 → 6.766 结束
 *   30s（48kHz）  ：6.648 起音 → 6.720 末帧 → 6.744 结束
 *   60s（48kHz）  ：哨声叠在「备」字尾音上（6.456 处出现 5216 的尖峰，
 *                   周围只有 2500~3300），整段有声到 6.600 → 6.624 结束
 *
 * 原先三个文件统一按 7 秒处理，等于每个都晚了 0.23 / 0.26 / 0.38 秒。
 * 跳绳一秒三四个，晚 0.3 秒就是漏掉一整下 —— 这就是「延迟有点大」的来源。
 */
const RACE_INTRO_AT: Record<10 | 30 | 60, number> = {
  10: 6.766,
  30: 6.744,
  60: 6.624,
};

/** 匹配目标时长（秒）→ 对应的 MP3 key；非匹配返回 null */
function raceKey(targetSec: number): 10 | 30 | 60 | null {
  if (targetSec === 10) return 10;
  if (targetSec === 30) return 30;
  if (targetSec === 60) return 60;
  return null;
}

/** 某段 MP3 开头（口令 + 哨声）的总时长，秒。视觉倒计时按它三等分。 */
export function raceIntroSec(targetSec: number): number {
  return RACE_INTRO_AT[raceKey(targetSec) ?? 30];
}

/** 三段 MP3 的资源表 */
const RACE_SRC: Record<10 | 30 | 60, number> = {
  10: RACE_10,
  30: RACE_30,
  60: RACE_60,
};

/** 亲切语音三二一：每个数字之间的间隔（毫秒） */
const SOFT_STEP_MS = 800;

/**
 * 训练播报控制器（一个 React Hook）。
 *
 * 用法（在计数页组件里）：
 *   const voice = useVoice();
 *   voice.startCountdown(mode, targetSec)  // 倒计时/训练开始
 *   voice.sayStop(mode, targetSec)         // 结束时喊"停"
 *   voice.stopAll()                         // 中途退出，全部静音
 */
export function useVoice() {
  /** 当前正在用的那个播放器（每次只会有一个在播） */
  const playerRef = useRef<AudioPlayer | null>(null);
  /** 所有还没执行的 setTimeout 句柄，退出时统一清掉 */
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  /**
   * 会话令牌：每 stopAll 一次 +1。异步 seekTo 完成后核对它，
   * 对不上说明期间退出/切换过，放弃 play，杜绝退出后残留语音。
   */
  const genRef = useRef(0);
  /** 等哨声的轮询句柄，退出时和定时器一起清掉 */
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  /** 登记一个定时器，退出时会被一起清掉 */
  const later = (ms: number, fn: () => void) => {
    const t = setTimeout(() => {
      timersRef.current = timersRef.current.filter((x) => x !== t);
      fn();
    }, ms);
    timersRef.current.push(t);
  };

  /** 清掉所有 pending 的定时器 */
  const clearTimers = () => {
    timersRef.current.forEach((t) => clearTimeout(t));
    timersRef.current = [];
  };

  /** 关掉正在播的东西、释放播放器、清掉定时器、作废所有在途的异步播放 */
  const stopAll = () => {
    genRef.current += 1;
    clearTimers();
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
    const p = playerRef.current;
    playerRef.current = null;
    if (p) {
      /*
       * 顺序有讲究：**先静音，再暂停，最后释放**。
       * 安卓上 remove() 是异步回收，原生缓冲区里剩下的音频还会漏出来大半秒 ——
       * 只调 pause/remove 会出现「退出去了还在念口令」。
       * volume 归零是同步生效的，能立刻哑掉，不依赖回收什么时候完成。
       */
      try { p.volume = 0; } catch { /* 忽略 */ }
      try { p.pause(); } catch { /* 忽略 */ }
      try { p.remove(); } catch { /* 忽略 */ }
    }
    try { Speech.stop(); } catch { /* 忽略 */ }
    if (__DEV__) console.log('[voice] stopAll');
  };

  /**
   * 释放当前播放器，但**不动会话令牌**——用于「正常播完/正常停」，
   * 区别于 stopAll（那是用户退出，必须把在途的异步播放全部作废）。
   */
  const releasePlayer = () => {
    const p = playerRef.current;
    playerRef.current = null;
    if (!p) return;
    try { p.volume = 0; } catch { /* 忽略 */ }
    try { p.pause(); } catch { /* 忽略 */ }
    try { p.remove(); } catch { /* 忽略 */ }
  };

  /** 页面卸载时，把还活着的播放器、定时器一起清掉 */
  useEffect(() => {
    return () => stopAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** 从某个时间点开始播一段（seek 是异步的，做完先核令牌再 play） */
  const playFrom = async (key: 10 | 30 | 60, atSec: number) => {
    const gen = genRef.current;
    const p = createAudioPlayer(RACE_SRC[key]);
    playerRef.current = p;
    try {
      /*
       * 只在真的要跳到中间时才 seek。
       * 原来无条件 `await seekTo(0)` —— 从 0 开始根本没有可 seek 的，
       * 白白等一次异步往返（安卓上常见 100~400ms），音频比倒计时晚起步。
       * 这是「哨声总慢半拍」的另一半原因，和是否 7 秒无关。
       */
      if (atSec > 0) {
        await p.seekTo(atSec);
        // 等待期间如果发生过 stopAll（退出/切换），令牌已变，放弃播放
        if (genRef.current !== gen) return;
      }
      p.play();
    } catch { /* 忽略 */ }
  };

  /**
   * 等「嘀」声播完，再回调 onGo（= 正式开始计数）。
   *
   * 为什么不能再用固定时长：
   *   音频真正开始响的时刻受解码器启动、机型性能影响，每次都不一样。
   *   按固定秒数猜，猜早了会漏记用户头几跳，猜晚了就是「哨响了还没开始」。
   *   改成读播放器的 currentTime —— 音频走到哪就是哪，无论启动快慢，
   *   计时起点和哨声永远对齐。
   *
   * 兜底：个别机型读不到 currentTime（或音频加载失败），用定时器保底。
   *   宁可晚 1 秒开跳，也不能让用户卡在倒计时里出不来。
   */
  const waitIntroEnd = (key: 10 | 30 | 60, onGo: () => void) => {
    const gen = genRef.current;
    const introAt = RACE_INTRO_AT[key];
    let fired = false;

    const fire = () => {
      if (fired) return;
      fired = true;
      if (pollRef.current) {
        clearInterval(pollRef.current);
        pollRef.current = null;
      }
      // 期间用户退出过：令牌已变，绝不能再把训练开起来
      if (genRef.current !== gen) return;
      releasePlayer();
      onGo();
    };

    pollRef.current = setInterval(() => {
      if (genRef.current !== gen) { fire(); return; }
      const p = playerRef.current;
      if (!p) return;
      let t = 0;
      try { t = p.currentTime; } catch { t = 0; }
      if (t >= introAt) fire();
    }, 30);

    later(introAt * 1000 + 1200, fire);
  };

  /**
   * 开始倒计时播报。
   *
   * onGo：**正式开始计数**的回调。两种模式都由它来触发，调用方不要再自己
   *   用固定时长去猜（那是延迟的来源）。
   *   · 比赛模式：轮询 currentTime，音频播到「嘀」声结束那一刻触发；
   *   · 亲切模式：「三、二、一、开始」念完触发。
   */
  const startCountdown = (mode: VoiceMode, targetSec: number, onGo?: () => void) => {
    stopAll();
    const go = onGo ?? (() => {});

    if (mode === 'soft') {
      Speech.speak('三', { language: 'zh-CN', rate: 1.0 });
      later(SOFT_STEP_MS, () => Speech.speak('二', { language: 'zh-CN' }));
      later(SOFT_STEP_MS * 2, () => Speech.speak('一', { language: 'zh-CN' }));
      later(SOFT_STEP_MS * 3, () => Speech.speak('开始', { language: 'zh-CN' }));
      // 「开始」出口的同时开跳，和第 4 个数字同一时刻
      later(SOFT_STEP_MS * 3, go);
      return;
    }

    // 比赛模式：播开头口令，然后等那声「嘀」真正播完再开跳
    const key = raceKey(targetSec) ?? 30;
    void playFrom(key, 0);
    waitIntroEnd(key, go);
  };

  /**
   * 结束时喊"停"。
   * 比赛模式：seek 到对应文件的"停"字再播；非匹配时长用 30s 文件的"停"。
   * 亲切模式：TTS 播"停"。
   */
  const sayStop = (mode: VoiceMode, targetSec: number) => {
    stopAll();
    if (mode === 'soft') {
      Speech.speak('停', { language: 'zh-CN' });
      return;
    }
    const key = raceKey(targetSec) ?? 30;
    const stopAt = RACE_STOP_AT[key];
    void playFrom(key, stopAt);
  };

  return { startCountdown, sayStop, stopAll };
}

/** 播报模式默认值：比赛语音 */
export const DEFAULT_VOICE: VoiceMode = 'race';
