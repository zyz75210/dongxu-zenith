import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Workout } from './workout';
import { STANDARD } from './workout';

/**
 * 累计数据：跨越「训练记录」单独活着的几个数字。
 *
 * ## 为什么要单独存一份
 *
 * 训练记录是会被删的 —— 用户清掉几条没用的记录、或者批量删一个月，
 * 都是正常操作。但「历史总跳绳个数」和「历史最高成绩」是荣誉性的累计，
 * 删记录不该让它们变小：那个数是"我真的跳过这么多"，跟记录还在不在无关。
 *
 * 所以这两类数据各存一份，互不影响：
 *   · 训练记录     zenith.workouts.v1   可删（成绩页编辑模式）
 *   · 累计数据     zenith.totals.v1     只在用户明确「清零」时才会减少
 *
 * ## 只记两个档位
 *
 * 最高成绩只认「换脚跳 30 秒」和「并脚跳 1 分钟」—— 这是两种跳法的标准档位，
 * 也只有这两个档位之间可以横向比。跳 3 分钟 400 个和跳 30 秒 100 个谁"更好"
 * 没法回答，所以其它时长/个数一律不参与最高评选（但会照常累加进总数）。
 */

const TOTALS_KEY = 'zenith.totals.v1';

/** 一条最高成绩：多少个、什么时候创的 */
export type BestEntry = { count: number; at: number };

export type Totals = {
  /** 历史累计跳绳个数：每练一次就加，只增不减 */
  totalJumps: number;
  /** 换脚跳 30 秒的最高个数 */
  bestAlternate30: BestEntry | null;
  /** 并脚跳 1 分钟的最高个数 */
  bestTogether60: BestEntry | null;
};

export const EMPTY_TOTALS: Totals = {
  totalJumps: 0,
  bestAlternate30: null,
  bestTogether60: null,
};

/**
 * 这次训练算不算「标准档位」，算的话属于哪一个。
 *
 * 口径和 `computeStats` 里的最高成绩评选保持一致：
 *   定时跳 + 目标等于标准时长 + 实际跳满了那一段（容差 2 秒）。
 * 少一条都可能把"30 秒里跳到 20 秒就停"的记录算成最高成绩。
 */
function bestSlotOf(w: Workout): 'alt' | 'tog' | null {
  if (w.mode !== 'timer') return null;
  const style = w.jumpStyle === 'alternate' ? 'alternate' : 'together';
  const target = STANDARD[style].timerTarget;
  if (Math.round(w.target) !== target) return null;
  if (w.duration < target - 2) return null;
  return style === 'alternate' ? 'alt' : 'tog';
}

/** 把一条训练记录累加进累计数据（返回新对象，不改入参） */
export function applyWorkout(t: Totals, w: Workout): Totals {
  const next: Totals = {
    totalJumps: t.totalJumps + Math.max(0, Math.round(w.count || 0)),
    bestAlternate30: t.bestAlternate30,
    bestTogether60: t.bestTogether60,
  };

  const slot = bestSlotOf(w);
  if (slot === 'alt') {
    if (!next.bestAlternate30 || w.count > next.bestAlternate30.count) {
      next.bestAlternate30 = { count: Math.round(w.count), at: w.at };
    }
  } else if (slot === 'tog') {
    if (!next.bestTogether60 || w.count > next.bestTogether60.count) {
      next.bestTogether60 = { count: Math.round(w.count), at: w.at };
    }
  }

  return next;
}

/**
 * 从一批训练记录重建累计数据。
 *
 * 只在「盘上还没有 totals」时用一次 —— 老用户升级上来时存量记录都是有的，
 * 但累计数据是这一版才引入的。不重建的话他们会看到累计从 0 开始，
 * 以为数据丢了。按时间正序累加，保证最高成绩取到的是最早那次破纪录。
 */
export function rebuildTotals(list: Workout[]): Totals {
  const asc = [...list].sort((a, b) => a.at - b.at);
  return asc.reduce<Totals>((acc, w) => applyWorkout(acc, w), EMPTY_TOTALS);
}

function parseEntry(v: unknown): BestEntry | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const count = Number(o.count);
  const at = Number(o.at);
  if (!Number.isFinite(count) || count <= 0) return null;
  return { count: Math.round(count), at: Number.isFinite(at) ? at : 0 };
}

/** 读累计数据。返回 null = 从没存过（调用方据此决定要不要从记录重建） */
export async function loadTotals(): Promise<Totals | null> {
  try {
    const raw = await AsyncStorage.getItem(TOTALS_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as Record<string, unknown>;
    if (!p || typeof p !== 'object') return null;
    const total = Number(p.totalJumps);
    return {
      totalJumps: Number.isFinite(total) && total > 0 ? Math.round(total) : 0,
      bestAlternate30: parseEntry(p.bestAlternate30),
      bestTogether60: parseEntry(p.bestTogether60),
    };
  } catch {
    // 读坏了就当没存过，让上层用现有记录重建一次 —— 比返回全 0 更安全
    return null;
  }
}

export async function saveTotals(t: Totals): Promise<void> {
  try {
    await AsyncStorage.setItem(TOTALS_KEY, JSON.stringify(t));
  } catch {
    // 写失败不影响本次训练，下次再写
  }
}

/** 大数字加千分位：12,680 比 12680 好读 */
export function groupDigits(n: number): string {
  return String(Math.max(0, Math.round(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
