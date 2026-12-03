import type { Workout } from './workout';
import { formatTotalDuration, groupDigits, type Totals } from './totals';
import { dateKeyOf } from './utils/date';
import { trainingStreak } from './utils/streak';
import { normalizeScheduleType, resolveItems, type Schedule } from './data';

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

/* ================= 本周执行卡（第二张大板块） ================= */

export type WeekExecution = {
  /** 执行率 0-100：已完成组数 ÷ 计划组数 */
  rate: number;
  /** 本周已完成的组数 */
  doneSets: number;
  /** 本周已到期计划的总组数 */
  totalSets: number;
  /** 本周练过的天数 */
  activeDays: number;
  /** 本周有没有排过训练计划（没有时执行率没有意义，文案要换） */
  hasPlan: boolean;
};

/** 某一周的起止日期键（周一 → 周日） */
export function weekRangeOf(base: Date): { startKey: string; endKey: string } {
  // getDay() 里周日是 0，先挪成「周一=0」再回退
  const dow = (base.getDay() + 6) % 7;
  const y = base.getFullYear();
  const m = base.getMonth();
  const d = base.getDate();
  return {
    startKey: dateKeyOf(new Date(y, m, d - dow)),
    endKey: dateKeyOf(new Date(y, m, d - dow + 6)),
  };
}

/**
 * 「本周执行」：这周排的计划，实际完成了多少。
 *
 * ## 为什么按「组」算，不按「项」或「条」
 * 一条日程里两项、每项 3 组，做了 1 项 2 组 —— 按条算完成率是 0，
 * 按项算是 50%，按组算是 33%。只有按组才能回答「计划里每一组我都做了吗」，
 * 而且用户能对着清单直接数出来，不用换算。
 *
 * ## 为什么只算「到今天为止」的计划
 * 周三就把周四到周日的计划算进分母，周一永远显示 14% ——
 * 那不是执行率，是日历走了多少。执行率的分子分母必须都来自「已经到期的计划」。
 */
export function weekExecution(
  schedules: Schedule[],
  trainedDays: Set<string>,
  now = Date.now(),
): WeekExecution {
  const base = new Date(now);
  const todayKey = dateKeyOf(base);
  const { startKey } = weekRangeOf(base);
  // 本周只看已经到期的部分：周三不该被周四的计划扣分
  return executionInRange(schedules, trainedDays, startKey, todayKey);
}

/**
 * 任意区间（含首尾）内的执行情况，按「组」算。
 *
 * 抽出来是因为数据报告页要和积累页说同一件事：
 * 积累页看本周，报告页看本周 / 本月 —— 如果各写一份算法，
 * 同一个用户会在两个地方看到两个执行率，那是数据错，不是视角不同。
 *
 * `endKey` 由调用方裁到今天：本周期还没过完时，未来那几天不能进分母。
 */
export function executionInRange(
  schedules: Schedule[],
  trainedDays: Set<string>,
  startKey: string,
  endKey: string,
): WeekExecution {
  let totalSets = 0;
  let doneSets = 0;
  let hasPlan = false;
  /** 区间内练过的天（训练记录 ∪ 清单里有组进度的日子，和连击同一口径） */
  const days = new Set<string>();

  for (const s of schedules) {
    if (s.date < startKey || s.date > endKey) continue;

    const items = resolveItems(s);
    if (items.some((it) => it.doneSets > 0)) days.add(s.date);

    // 休息日不是训练计划，不能进执行率的分母
    if (normalizeScheduleType(s.type) === 'rest') continue;
    if (items.length === 0) continue;

    hasPlan = true;
    for (const it of items) {
      const sets = Math.max(0, it.sets);
      totalSets += sets;
      // doneSets 可能被长按撤销到负数、也可能超过 sets，两头都夹一下
      doneSets += Math.min(Math.max(0, it.doneSets), sets);
    }
  }

  for (const d of trainedDays) {
    if (d >= startKey && d <= endKey) days.add(d);
  }

  return {
    rate: totalSets > 0 ? Math.round((doneSets / totalSets) * 100) : 0,
    doneSets,
    totalSets,
    activeDays: days.size,
    hasPlan,
  };
}
