import AsyncStorage from '@react-native-async-storage/async-storage';
import { dateKeyOf } from './utils/date';
import { isCountedMode, isEffectiveWorkout } from './totals';
import type { Workout } from './workout';

/**
 * 按天汇总（`zenith.daily.v1`）。
 *
 * ## 为什么需要这一层
 * 之前所有「一天练了多少」的统计都直接从训练记录现算：
 * 连击、训练天数、积累页的 14 根柱、本周个数、报告页的「训练 N 天」。
 * 但记录只留 300 条（成绩页一次性渲染，多了会卡），
 * 一旦超出，更早的那几天就从明细里消失 —— 于是「上个月报告显示训练 0 天」，
 * 而累计数据（totals）纹丝不动，同一件事两个数。
 *
 * 这一层只存「每天三个数」，一年 365 条、几 KB，永不裁剪：
 *   · jumps  当天跳绳个数（所有模式都算，和柱状图同口径）
 *   · dur    当天训练时长，秒（只算定时 / 定数，和 totals.totalDuration 同口径）
 *           —— 花样 / 自由只进次数，不进时长
 *   · n      当天训练次数（真跳了就算：定时 / 定数 / 花样 / 自由，和 totals.totalSessions 同口径）
 *
 * ## 和明细的关系
 * 明细负责「我 11 月 23 日那三组各跳了多少」，这里只负责「那天一共跳了多少」。
 * **明细可以删（成绩页删除 / 超过 300 条被裁），这里不回滚** ——
 * 和「累计数据不随删除减少」是同一条规则：统计只增不减，要改只能清零。
 */

const KEY = 'zenith.daily.v1';
/** 结构版本：以后字段不兼容时 +1，并在 loadDaily 里加迁移 */
const VERSION = 1;

export type DayStat = {
  /** 当天跳绳个数 */
  jumps: number;
  /** 当天训练时长（秒） */
  dur: number;
  /** 当天训练次数 */
  n: number;
};

/** dateKey('YYYY-MM-DD') → 当天汇总 */
export type DailyMap = Record<string, DayStat>;

export const EMPTY_DAILY: DailyMap = {};

type Payload = { v: number; days: DailyMap };

/**
 * 把一条训练记录并进当天汇总（返回新对象，不改入参）。
 *
 * 口径和 `applyWorkout` 严格对齐：个数无条件累加，时长只认「有效 + 定时/定数」，
 * 次数认所有「有效」记录（花样 / 自由也算一次训练）。
 * 两边若各写一套，累计和按天会互相打架。
 */
export function addWorkoutToDaily(map: DailyMap, w: Workout): DailyMap {
  const day = dateKeyOf(new Date(w.at));
  const prev = map[day] ?? { jumps: 0, dur: 0, n: 0 };
  const effective = isEffectiveWorkout(w);
  // 和 totals 完全一致：时长只认定时/定数，次数认所有真跳过的记录
  const timed = effective && isCountedMode(w.mode);

  return {
    ...map,
    [day]: {
      jumps: prev.jumps + Math.max(0, Math.round(w.count || 0)),
      dur: prev.dur + (timed ? Math.max(0, Math.round(w.duration || 0)) : 0),
      n: prev.n + (effective ? 1 : 0),
    },
  };
}

/**
 * 从一批记录重建按天汇总。
 *
 * 只在「盘上还没有 daily」时用一次 —— 老用户升级上来时明细里还有最近 300 条，
 * 不重建的话他们会看到连击 / 训练天数从 0 开始，以为数据丢了。
 * 更早的日子已经被 300 条上限裁掉，救不回来，这一点在升级后第一屏就该是诚实的。
 */
export function dailyFromWorkouts(list: Workout[]): DailyMap {
  const asc = [...list].sort((a, b) => a.at - b.at);
  return asc.reduce<DailyMap>((acc, w) => addWorkoutToDaily(acc, w), {});
}

/**
 * 有运动痕迹的日期集合（至少跳了 1 个）。
 *
 * 连击、报告页「训练天数」、我的页「本周练了几天」都用它 ——
 * 和原来的 `trainedDays`（从记录现算）口径一致，只是不再受 300 条影响。
 */
export function dailyKeys(map: DailyMap, minJumps = 1): Set<string> {
  const out = new Set<string>();
  for (const [day, st] of Object.entries(map)) {
    if (st.jumps >= minJumps) out.add(day);
  }
  return out;
}

function isDayStat(v: unknown): v is DayStat {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  return typeof o.jumps === 'number' && Number.isFinite(o.jumps)
    && typeof o.dur === 'number' && Number.isFinite(o.dur)
    && typeof o.n === 'number' && Number.isFinite(o.n);
}

/** 读盘；null = 从没存过（调用方据此决定要不要用明细重建） */
export async function loadDaily(): Promise<DailyMap | null> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const p = parsed as Partial<Payload>;
    if (p.v !== VERSION) return null;
    if (!p.days || typeof p.days !== 'object') return null;

    const out: DailyMap = {};
    for (const [day, st] of Object.entries(p.days)) {
      // 逐条校验：被改坏的某一天跳过就行，不该让整份汇总作废
      if (/^\d{4}-\d{2}-\d{2}$/.test(day) && isDayStat(st)) out[day] = st;
    }
    return out;
  } catch {
    return null;
  }
}

export async function saveDaily(map: DailyMap): Promise<void> {
  try {
    await AsyncStorage.setItem(KEY, JSON.stringify({ v: VERSION, days: map } satisfies Payload));
  } catch {
    // 静默失败：下一次训练会再写一遍
  }
}
