import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Workout } from './workout';
import { STANDARD } from './workout';
import { dateKeyOf } from './utils/date';

/**
 * 累计数据：跨越「训练记录」单独活着的几个数字。
 *
 * ## 为什么要单独存一份
 *
 * 训练记录是会被删的 —— 用户清掉几条没用的记录、或者批量删一个月，
 * 都是正常操作。但「历史总跳绳个数」「累计训练时长」「累计训练次数」
 * 「累计运动天数」是荣誉性的累计，删记录不该让它们变小：
 * 那个数是"我真的练过这么多"，跟记录还在不在无关。
 *
 * 所以这两类数据各存一份，互不影响：
 *   · 训练记录     zenith.workouts.v1   可删（成绩页编辑模式）
 *   · 累计数据     zenith.totals.v1     只在用户明确「清零」时才会减少
 *
 * ## 四个累计的口径
 *
 *   totalJumps     所有模式的个数相加（花样跳、自由跳也算跳了）
 *   totalSessions  只算「定时跳 + 定数跳」——这两个是有成绩的正式训练
 *   totalDuration  同上，只累加这两种模式的实际用时（秒），不用计划时长
 *   activeDays     有**有效训练记录**的天数，按自然日去重（休息日不算运动）
 *
 * 「有效」= 至少跳了 1 个（见 isEffectiveWorkout）：0 个的记录既不算次数，
 * 也不算运动天数 —— 点进去又退出来不代表那天运动过。
 * 注意这里不参考日程是否打勾：真练了但忘了打勾，那天照样算运动。
 *
 * 天数不能拿训练记录的日期数直接算 —— 记录只留最近 300 条，
 * 所以这里存一个 activeDays 计数 + lastActiveDay 去重键，同一天练两次只加一天。
 *
 * ## 最高成绩只记两个档位
 *
 * 最高成绩只认「换脚跳 30 秒」和「并脚跳 1 分钟」—— 这是两种跳法的标准档位，
 * 也只有这两个档位之间可以横向比。跳 3 分钟 400 个和跳 30 秒 100 个谁"更好"
 * 没法回答，所以其它时长/个数一律不参与最高评选（但会照常累加进总数）。
 */

const TOTALS_KEY = 'zenith.totals.v1';

/**
 * 数据版本。
 *
 * 1（隐含，早期只有 totalJumps + 两项最高）→ 2（增加时长 / 次数 / 运动天数）。
 * 老数据没有 v 字段，读出来按 1 处理，再由 `backfillTotals` 按现有记录补一次。
 * 注意：清零后写入的是 v=2 的空对象，所以清零不会被回填逻辑"救活"。
 */
export const TOTALS_VERSION = 2;

/** 一条最高成绩：多少个、什么时候创的 */
export type BestEntry = { count: number; at: number };

export type Totals = {
  /** 数据结构版本，见 TOTALS_VERSION */
  v: number;
  /** 历史累计跳绳个数：每练一次就加，只增不减 */
  totalJumps: number;
  /** 历史累计训练时长（秒）：只算定时跳 + 定数跳的实际用时 */
  totalDuration: number;
  /** 历史累计训练次数：只算定时跳 + 定数跳 */
  totalSessions: number;
  /** 累计运动天数：有训练记录的自然日，去重 */
  activeDays: number;
  /** 最近一次运动是哪天（YYYY-MM-DD），用来给 activeDays 去重；空串=还没有 */
  lastActiveDay: string;
  /** 换脚跳 30 秒的最高个数 */
  bestAlternate30: BestEntry | null;
  /** 并脚跳 1 分钟的最高个数 */
  bestTogether60: BestEntry | null;
};

export const EMPTY_TOTALS: Totals = {
  v: TOTALS_VERSION,
  totalJumps: 0,
  totalDuration: 0,
  totalSessions: 0,
  activeDays: 0,
  lastActiveDay: '',
  bestAlternate30: null,
  bestTogether60: null,
};

/**
 * 这一次训练算不算「正式训练」——决定时长和次数要不要累加。
 *
 * 定时跳、定数跳都有明确的目标和成绩；花样跳 / 自由跳是练感觉的，
 * 没有可比的目标值，只进总个数，不进次数和时长。
 */
export function isCountedMode(mode: Workout['mode']): boolean {
  return mode === 'timer' || mode === 'count';
}

/**
 * 这次训练算不算「真的练了」——0 个一律不算。
 *
 * 会出 0 个的情况：点进训练页、开始时没站进画面、或者一开局就按了结束。
 * 这类记录以前也会存下来（结果页的保存按钮没有门槛），于是
 *   · 累计运动天数 +1 天
 *   · 累计训练次数 +1 次
 *   · 带日程进来的还会把清单 +1 组，一条 1 组的计划直接被勾成完成
 * 这三种都不是"运动过"，所以统一在这里判掉。
 */
export function isEffectiveWorkout(w: Workout): boolean {
  return Math.round(w.count || 0) > 0;
}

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
  const day = dateKeyOf(new Date(w.at));
  const effective = isEffectiveWorkout(w);
  // 有成绩、并且真的跳了，才进次数 / 时长 / 运动天数
  const counts = effective && isCountedMode(w.mode);

  const next: Totals = {
    ...t,
    v: TOTALS_VERSION,
    totalJumps: t.totalJumps + Math.max(0, Math.round(w.count || 0)),
    // 实际用时，不是计划时长；duration 老记录偶尔会是 0，按 0 加
    totalDuration: t.totalDuration + (counts ? Math.max(0, Math.round(w.duration || 0)) : 0),
    totalSessions: t.totalSessions + (counts ? 1 : 0),
    // 同一天第二次训练不再加一天：靠 lastActiveDay 去重
    activeDays: t.activeDays + (effective && day && day !== t.lastActiveDay ? 1 : 0),
    lastActiveDay: effective && day > t.lastActiveDay ? day : t.lastActiveDay,
    bestAlternate30: t.bestAlternate30,
    bestTogether60: t.bestTogether60,
  };

  const slot = effective ? bestSlotOf(w) : null;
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

/**
 * 给旧版本存下的累计数据补上新字段。
 *
 * 场景：用户手机上已经有一份 v1 的 totals（只有总个数 + 两项最高），
 * 升级后不补的话，累计时长 / 次数 / 天数会一律显示 0。
 *
 * 只能拿现存记录补 —— 而记录最多 300 条，练得多的人会补少，
 * 所以这是「有总比没有强」的一次性兜底，不是精确恢复。
 * 补完打上 v=2，之后再也不会重算，累加交给 applyWorkout。
 */
export function backfillTotals(t: Totals, records: Workout[]): Totals {
  if (t.v >= TOTALS_VERSION) return t;

  const asc = [...records].sort((a, b) => a.at - b.at);
  let duration = 0;
  let sessions = 0;
  let lastDay = '';
  const days = new Set<string>();

  for (const w of asc) {
    // 0 个的废记录不参与天数 / 次数 / 时长，和 applyWorkout 同一口径
    if (!isEffectiveWorkout(w)) continue;

    if (isCountedMode(w.mode)) {
      duration += Math.max(0, Math.round(w.duration || 0));
      sessions += 1;
    }
    const dk = dateKeyOf(new Date(w.at));
    if (dk) {
      days.add(dk);
      if (dk > lastDay) lastDay = dk;
    }
  }

  return {
    ...t,
    v: TOTALS_VERSION,
    totalDuration: duration,
    totalSessions: sessions,
    activeDays: days.size,
    lastActiveDay: lastDay,
  };
}

function parseEntry(v: unknown): BestEntry | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const count = Number(o.count);
  const at = Number(o.at);
  if (!Number.isFinite(count) || count <= 0) return null;
  return { count: Math.round(count), at: Number.isFinite(at) ? at : 0 };
}

/** 读非负整数：NaN / 负数 / 空一律当 0，别让脏数据把整份累计带崩 */
function parseCount(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

/** 读累计数据。返回 null = 从没存过（调用方据此决定要不要从记录重建） */
export async function loadTotals(): Promise<Totals | null> {
  try {
    const raw = await AsyncStorage.getItem(TOTALS_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as Record<string, unknown>;
    if (!p || typeof p !== 'object') return null;
    const version = Number(p.v);
    return {
      // 没有 v 字段 = 老版本存下的；>2 的当 2 处理，不让未来数据掉回旧逻辑
      v: Number.isFinite(version) && version >= TOTALS_VERSION ? TOTALS_VERSION : 0,
      totalJumps: parseCount(p.totalJumps),
      totalDuration: parseCount(p.totalDuration),
      totalSessions: parseCount(p.totalSessions),
      activeDays: parseCount(p.activeDays),
      lastActiveDay: typeof p.lastActiveDay === 'string' ? p.lastActiveDay : '',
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

/**
 * 累计训练时长的显示口径。
 *
 * 一小时以内用「分钟」，超过就换成「小时」一位小数 ——
 * 78 分钟不如 1.3 小时直观，可 40 分钟说成 0.7 小时又太抽象。
 */
export function formatTotalDuration(seconds: number): { num: string; unit: string } {
  const s = Math.max(0, Math.round(seconds));
  if (s < 3600) return { num: String(Math.round(s / 60)), unit: '分钟' };
  const h = Math.round((s / 3600) * 10) / 10;
  return { num: Number.isInteger(h) ? String(h) : h.toFixed(1), unit: '小时' };
}
