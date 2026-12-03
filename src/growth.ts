import type { Workout } from './workout';
import { formatTotalDuration, groupDigits, type Totals } from './totals';
import { dateKeyOf } from './utils/date';
import { trainingStreak } from './utils/streak';
import type { Schedule } from './data';

/**
 * 积累页置顶卡要显示的数字。
 *
 * 全部来自两个真实来源：累计数据（totals）和训练记录（workouts）。
 * 没有数据源的一律不造：卡上只出现能追到记录的四项 + 一张近 14 天的柱状图。
 *
 * 为什么不在这里算"今日运动"：置顶卡按说明书是**累计总览**（累计跳绳次数打头），
 * 今日的东西留给下面的组件卡，两张卡说同一件事只会互相稀释。
 */

/** 柱状图天数：固定 14 根，最后一根是今天 */
export const PIN_BAR_DAYS = 14;

export type PinSummary = {
  /** 累计跳绳个数，已加千分位 */
  totalJumps: string;
  /** 累计训练时长，已按分钟/小时换算 */
  duration: { num: string; unit: string };
  /** 累计训练次数（只算定时跳 + 定数跳） */
  sessions: number;
  /** 累计运动天数 */
  days: number;
  /** 近 14 天每日跳绳个数，转成 0-100 的柱高百分比（最后一根=今天） */
  bars: number[];
  /** 今天跳了多少个 */
  todayJumps: number;
  /** 有没有任何累计数据：没有时柱状图全是矮桩，文案也该换成引导 */
  hasAny: boolean;
};

/**
 * 近 14 天每日跳绳个数 → 柱高百分比。
 *
 * 空白天给一根 4% 的矮桩而不是 0：0 高度在视觉上等于"这一格不存在"，
 * 看不出是"那天没练"还是"图表少画了一根"。
 */
function barHeights(vals: number[]): number[] {
  const max = vals.reduce((m, v) => (v > m ? v : m), 0);
  return vals.map((v) => {
    if (max <= 0) return 6;
    if (v <= 0) return 4;
    return Math.max(10, Math.round((v / max) * 100));
  });
}

export function pinSummary(workouts: Workout[], totals: Totals, now = Date.now()): PinSummary {
  // 从 13 天前到今天，共 14 天
  const base = new Date(now);
  const keys: string[] = [];
  for (let i = PIN_BAR_DAYS - 1; i >= 0; i -= 1) {
    keys.push(dateKeyOf(new Date(base.getFullYear(), base.getMonth(), base.getDate() - i)));
  }

  // 按天累加个数（所有模式都算：这是"跳了多少个"，不是"训练了几次"）
  const perDay = new Map<string, number>();
  for (const w of workouts) {
    const n = Math.max(0, Math.round(w.count || 0));
    if (n <= 0) continue;
    const k = dateKeyOf(new Date(w.at));
    perDay.set(k, (perDay.get(k) ?? 0) + n);
  }

  const vals = keys.map((k) => perDay.get(k) ?? 0);

  return {
    totalJumps: groupDigits(totals.totalJumps),
    duration: formatTotalDuration(totals.totalDuration),
    sessions: totals.totalSessions,
    days: totals.activeDays,
    bars: barHeights(vals),
    todayJumps: vals[vals.length - 1] ?? 0,
    hasAny: totals.totalJumps > 0 || totals.activeDays > 0,
  };
}

/* ================= 跳绳积累卡（置顶卡下面第一张） ================= */

/** 这张卡的柱状图天数：近 7 天，最后一根是今天 */
export const WEEK_BAR_DAYS = 7;

export type WeekSummary = {
  /** 本周（周一起）跳绳个数，已加千分位 */
  weekJumps: string;
  /** 今天跳了多少个 */
  todayJumps: number;
  /** 当前连击天数，和首页数据条同一份实现 */
  streak: number;
  /** 近 7 天每日个数 → 柱高百分比，最后一根=今天 */
  bars: number[];
};

/**
 * 「跳绳积累」卡的数字。
 *
 * 为什么大数字是**本周**而不是累计：置顶卡已经把累计跳绳放在最显眼的位置，
 * 这张再放同一个数，等于一屏说两遍同一件事，两张卡的分量互相抵消。
 * 改成本周之后，置顶卡回答「一共攒了多少」，这张回答「这周练得怎么样」。
 *
 * 连续天数仍然复用 `trainingStreak`，不在这里另算一套 ——
 * 两页各写一份的话，同一个用户会在首页和积累页看到两个不同的连击数。
 */
export function weekSummary(
  workouts: Workout[],
  schedules: Schedule[],
  trainedDays: Set<string>,
  now = Date.now(),
): WeekSummary {
  const base = new Date(now);
  const todayKey = dateKeyOf(base);

  // 本周一：getDay() 里周日是 0，先挪成「周一=0」再回退
  const dow = (base.getDay() + 6) % 7;
  const monday = new Date(base.getFullYear(), base.getMonth(), base.getDate() - dow);
  const weekStart = dateKeyOf(monday);

  const keys: string[] = [];
  for (let i = WEEK_BAR_DAYS - 1; i >= 0; i -= 1) {
    keys.push(dateKeyOf(new Date(base.getFullYear(), base.getMonth(), base.getDate() - i)));
  }

  const perDay = new Map<string, number>();
  let week = 0;
  for (const w of workouts) {
    const n = Math.max(0, Math.round(w.count || 0));
    if (n <= 0) continue;
    const k = dateKeyOf(new Date(w.at));
    perDay.set(k, (perDay.get(k) ?? 0) + n);
    // 本周区间：不设上界会漏掉未来日期的异常记录；这里只认到今天
    if (k >= weekStart && k <= todayKey) week += n;
  }

  const vals = keys.map((k) => perDay.get(k) ?? 0);

  return {
    weekJumps: groupDigits(week),
    todayJumps: perDay.get(todayKey) ?? 0,
    streak: trainingStreak(schedules, trainedDays, todayKey),
    bars: barHeights(vals),
  };
}
