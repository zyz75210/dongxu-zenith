/**
 * 分钟心跳：一个模块级定时器，所有订阅者共享。
 *
 * ## 为什么不用每个组件自己 setInterval
 * 主页一天可能有 5~8 条日程胶囊，每条挂一个定时器就是 5~8 个回调在
 * 各自的相位上触发重渲染：费电不说，屏幕上还会看到几条先变黄、几条后变黄。
 * 共享一个定时器 = 同一瞬间一次性通知，所有条目一起变色。
 *
 * ## 为什么用 1 秒轮询而不是 setInterval(60000)
 * 固定 60 秒的间隔会跟着「首次订阅的时刻」漂：10:03:17 订阅，之后每分钟
 * 都在 17 秒才醒，那条 10:05 结束的日程要等到 10:05:17 才变黄。
 * 改成每秒比一次「现在第几分钟」，整分钟边界过后最多 1 秒就通知，
 * 而且成本只是读一次 Date + 比两个整数。
 *
 * ## 没有订阅者时会自动停表，不会在后台白跑。
 */

import { useEffect, useState } from 'react';

type Listener = () => void;

const listeners = new Set<Listener>();
let timer: ReturnType<typeof setInterval> | null = null;
let lastMinute = -1;

/** 一天中的第几分钟（用本地时区，和 UI 上显示的钟点一致） */
function minuteOfDay(d: Date): number {
  return d.getHours() * 60 + d.getMinutes();
}

function startClock() {
  if (timer !== null) return;
  lastMinute = minuteOfDay(new Date());
  timer = setInterval(() => {
    const m = minuteOfDay(new Date());
    if (m === lastMinute) return;
    lastMinute = m;
    listeners.forEach((fn) => fn());
  }, 1000);
}

function stopClock() {
  if (timer === null) return;
  clearInterval(timer);
  timer = null;
}

/**
 * 订阅分钟变化。返回的计数只用于触发重渲染，没有业务含义。
 *
 * enabled=false 时不订阅 —— 历史/未来日期的条目不会因为「现在几点」
 * 而改变外观，让它们跟着每分钟重渲染是白费。
 */
export function useMinuteTick(enabled = true): number {
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!enabled) return undefined;
    const fn = () => setTick((n) => n + 1);
    listeners.add(fn);
    startClock();
    return () => {
      listeners.delete(fn);
      if (listeners.size === 0) stopClock();
    };
  }, [enabled]);

  return tick;
}
