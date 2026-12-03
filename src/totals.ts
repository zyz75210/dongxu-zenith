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
 *   totalSessions  真跳了就算一次（定时 / 定数 / 花样 / 自由）
 *   totalDuration  同上，只累加这两种模式的实际用时（秒），不用计划时长
 *   activeDays     按天去重，两条路任意一条成立就算一天（见下）
 *
 * ## 「运动了一天」的判定（唯一标准）
 *
 *   ① 那天有**已完成**的训练日程（休息日不算 —— 歇着不是运动）
 *   ② 那天有**有效成绩记录**（至少跳了 1 个，见 isEffectiveWorkout）
 *
 * 两条任意一条成立就算，不要求同时满足：只勾了日程没进训练页算，
 * 没排日程但直接练了也算。所以天数不能只从训练记录推 ——
 * 用 `activeDayKeys` 存已计入的日期，两条路各自往里登记，天然去重。
 *
 * 「有效」= 至少跳了 1 个：0 个的记录既不算次数，也不登记运动天数 ——
 * 点进去又退出来不代表那天运动过。
 *
 * 天数不能拿训练记录的日期数直接算 —— 记录只留最近 300 条，
 * 所以这里存「已计入日期」的集合（activeDayKeys），同一天练两次只加一天，
 * 补勾昨天的日程也不会重复计 —— 只记一个"最近一天"是对付不了补勾的。
 *
 * ## 最高成绩只记四个档位（2 种跳法 × 2 种计分方式）
 *
 *   换脚跳 30 秒 → 比个数      换脚跳 200 个 → 比用时
 *   并脚跳 1 分钟 → 比个数     并脚跳 300 个 → 比用时
 *
 * 只有这四组内部可以横向比。跳 3 分钟 400 个和跳 30 秒 100 个谁"更好"
 * 没法回答，所以其它时长/个数一律不参与最高评选（但会照常累加进总数）。
 *
 * 这四项是**成绩页和知识页速度段位共用的同一份数据**：
 * 用户删掉创纪录那条记录，号码不会跟着变小 —— 只有主动「清零」才会归零。
 */

const TOTALS_KEY = 'zenith.totals.v1';

/**
 * 数据版本。
 *
 * 1（隐含，早期只有 totalJumps + 两项最高）
 * 2（增加时长 / 次数 / 运动天数）
 * 3（运动天数改成按日期存键，支持「已完成日程 → 也算一天」）
 * 4（最好成绩补齐定数跳档位：200 / 300 个的最快用时，成绩页与速度段位共用）
 *
 * 老数据没有 v 字段，读出来按 1 处理，再由 `migrateTotals` 按现有数据重建一次。
 * 注意：清零后写入的是当前版本的空对象，所以清零不会被重建逻辑"救活"。
 */
export const TOTALS_VERSION = 4;

/** 一条最高成绩：多少个、什么时候创的 */
export type BestEntry = { count: number; at: number };

/** 一条最快用时：定数跳跳完标准个数用了多少秒 */
export type BestTime = { seconds: number; at: number };

export type Totals = {
  /** 数据结构版本，见 TOTALS_VERSION */
  v: number;
  /** 历史累计跳绳个数：每练一次就加，只增不减 */
  totalJumps: number;
  /** 历史累计训练时长（秒）：只算定时跳 + 定数跳的实际用时（花样/自由时长容易失真） */
  totalDuration: number;
  /** 历史累计训练次数：真跳了就算一次（含花样 / 自由），0 个的不算 */
  totalSessions: number;
  /** 累计运动天数 = activeDayKeys.length，单独存一份方便直接读 */
  activeDays: number;
  /**
   * 已经计入的日期（YYYY-MM-DD），去重依据。
   *
   * 为什么存整份键而不是一个自增数字：天数有两个入口（日程完成、成绩记录），
   * 而且用户可能补勾昨天的日程 —— 只看"今天有没有练过"会重复计一天。
   * 一年也就 365 个短字符串，存全量最省心。
   */
  activeDayKeys: string[];
  /** 换脚跳 30 秒的最高个数（定时跳档位） */
  bestAlternate30: BestEntry | null;
  /** 并脚跳 1 分钟的最高个数（定时跳档位） */
  bestTogether60: BestEntry | null;
  /** 换脚跳 200 个的最快用时（定数跳档位） */
  bestAlternateCount: BestTime | null;
  /** 并脚跳 300 个的最快用时（定数跳档位） */
  bestTogetherCount: BestTime | null;
};

export const EMPTY_TOTALS: Totals = {
  v: TOTALS_VERSION,
  totalJumps: 0,
  totalDuration: 0,
  totalSessions: 0,
  activeDays: 0,
  activeDayKeys: [],
  bestAlternate30: null,
  bestTogether60: null,
  bestAlternateCount: null,
  bestTogetherCount: null,
};

/**
 * 这一次训练有没有「可比的标准时长」——只决定**时长**要不要累加。
 *
 * 定时跳、定数跳有明确目标，那一分一秒是练出来的；
 * 花样跳 / 自由跳没有标准目标值，时长容易失真（自由跳开着计时放一边），
 * 所以它们进个数、进次数，但**不进时长**。
 *
 * 2026-12-04 之前这两类连「次数」都不算 —— 练了 30 分钟花样跳，
 * 积累页的训练次数还是 0。用户明确要「花样和自由也算训练次数」，改成现在这样。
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
 * 日程的最小形状：只要 type / date / completed。
 *
 * 不直接 import `Schedule`，是为了让 totals 这一层不反过来依赖 data.ts ——
 * 它只关心"这一天有没有一次已完成的训练"，不需要知道清单、组数、提醒那些字段。
 */
export type DaySourceSchedule = { type: string; date: string; completed?: boolean };

/**
 * 这条日程算不算「那天训练完成」。
 *
 * 三个排除：休息日（歇着不是运动）、未完成、未来日期（被误勾也不算）。
 */
export function isTrainingDone(s: DaySourceSchedule, todayKey: string): boolean {
  // 和 data.ts 的 normalizeScheduleType 同义：只有 'rest' 是休息，其余都算训练
  if (s.type === 'rest') return false;
  if (s.completed !== true) return false;
  return s.date <= todayKey;
}

/**
 * 把某一天登记进累计运动天数（已登记过就原样返回）。
 *
 * 两个入口共用它：存完一次有效成绩、以及把某条训练日程勾成完成。
 * 靠日期键去重，所以同一天练两次、或者"练了又去把日程也勾上"都只算一天。
 */
export function markDayActive(t: Totals, day: string): Totals {
  if (!day || t.activeDayKeys.includes(day)) return t;
  const keys = [...t.activeDayKeys, day].sort();
  /*
   * 天数按 +1 累加，而不是写成 keys.length：
   * 用户可能在成绩页手改过这个数字（比如把脏数据改小），
   * 用 keys.length 会把他的修正立刻抹平。keys 只负责「这天是不是已经算过」。
   */
  return { ...t, activeDayKeys: keys, activeDays: t.activeDays + 1 };
}

/**
 * 撤销某一天。
 *
 * 只在「取消勾选日程」时用，而且调用方必须先确认：那天既没有别的已完成训练日程、
 * 也没有有效成绩记录 —— 否则会把真练过的一天抹掉。
 */
export function unmarkDayActive(t: Totals, day: string): Totals {
  if (!day || !t.activeDayKeys.includes(day)) return t;
  return {
    ...t,
    activeDayKeys: t.activeDayKeys.filter((d) => d !== day),
    activeDays: Math.max(0, t.activeDays - 1),
  };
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

/**
 * 这次训练算不算「定数跳标准档位」——比的是用时（越短越好）。
 *
 * 口径和 `computeStats` 一致：定数跳 + 目标等于标准个数 + 真的跳够了。
 * 只跳一半就停的不算 —— 那不是一个可比的成绩。
 */
function countedSlotOf(w: Workout): 'alt' | 'tog' | null {
  if (w.mode !== 'count') return null;
  const style = w.jumpStyle === 'alternate' ? 'alternate' : 'together';
  const target = STANDARD[style].countTarget;
  if (Math.round(w.target) !== target) return null;
  if (w.count < target) return null;
  if (!(w.duration > 0)) return null;
  return style === 'alternate' ? 'alt' : 'tog';
}

/** 把一条训练记录累加进累计数据（返回新对象，不改入参） */
export function applyWorkout(t: Totals, w: Workout): Totals {
  const day = dateKeyOf(new Date(w.at));
  const effective = isEffectiveWorkout(w);
  /** 时长：只认有标准目标的定时 / 定数 */
  const timed = effective && isCountedMode(w.mode);
  /** 次数：只要真跳了就算一次训练（花样 / 自由也算） */
  const session = effective;

  const next: Totals = {
    ...t,
    v: TOTALS_VERSION,
    totalJumps: t.totalJumps + Math.max(0, Math.round(w.count || 0)),
    // 实际用时，不是计划时长；duration 老记录偶尔会是 0，按 0 加
    totalDuration: t.totalDuration + (timed ? Math.max(0, Math.round(w.duration || 0)) : 0),
    totalSessions: t.totalSessions + (session ? 1 : 0),
    bestAlternate30: t.bestAlternate30,
    bestTogether60: t.bestTogether60,
    bestAlternateCount: t.bestAlternateCount,
    bestTogetherCount: t.bestTogetherCount,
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

  // 定数跳比用时：越短越好，所以是取小
  const cSlot = effective ? countedSlotOf(w) : null;
  const secs = Math.round(w.duration || 0);
  if (cSlot === 'alt') {
    if (!next.bestAlternateCount || secs < next.bestAlternateCount.seconds) {
      next.bestAlternateCount = { seconds: secs, at: w.at };
    }
  } else if (cSlot === 'tog') {
    if (!next.bestTogetherCount || secs < next.bestTogetherCount.seconds) {
      next.bestTogetherCount = { seconds: secs, at: w.at };
    }
  }

  // 有成绩记录 → 登记这一天（已经登记过就原样，不会重复加）
  return effective ? markDayActive(next, day) : next;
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
 * 一次性迁移：把旧版本的累计数据对齐到当前口径。
 *
 * 只在「版本落后」或「盘上还没有累计数据」时真正干活，
 * 已经是最新版本就原样返回 —— 所以用户清零之后不会被重算回来。
 *
 * 干什么：
 *   · v3 以前：天数 / 次数 / 时长按现有数据重算（旧版本把 0 个的记录也算进去了）
 *   · 所有旧版本：最好成绩和现存记录取并集（只会更优，不会把保险层冲小）
 *
 * @param t       盘上读到的累计数据；null = 从没存过
 * @param records 现存训练记录（最多 300 条，更早的只能认了）
 * @param schedules 全部日程
 * @param todayKey 今天（YYYY-MM-DD），用来排除被误勾的未来日程
 */
export function migrateTotals(
  t: Totals | null,
  records: Workout[],
  schedules: DaySourceSchedule[],
  todayKey: string,
): Totals {
  // 已经是最新版本：不动（清零后的空对象也走这条路，不会被"救活"）
  if (t && t.v >= TOTALS_VERSION) return t;

  const base = t ?? rebuildTotals(records);
  let next: Totals = base;

  // v3 以前：三项重算。v3 的数据已经是干净口径，重算只会覆盖用户手改过的值
  if (!t || t.v < 3) {
    const days = new Set<string>();
    let duration = 0;
    let sessions = 0;

    /** 那天有记录（不论有没有成绩） / 那天有有效成绩 —— 只用来识别旧 bug 留下的空训练 */
    const daysWithRecords = new Set<string>();
    const daysWithEffective = new Set<string>();

    for (const w of records) {
      const day = dateKeyOf(new Date(w.at));
      if (!day) continue;
      daysWithRecords.add(day);
      if (!isEffectiveWorkout(w)) continue;

      daysWithEffective.add(day);
      days.add(day);
      // 次数认所有有效记录（花样 / 自由也算），时长只认定时 / 定数
      sessions += 1;
      if (isCountedMode(w.mode)) duration += Math.max(0, Math.round(w.duration || 0));
    }

    for (const s of schedules) {
      if (!isTrainingDone(s, todayKey)) continue;
      /*
       * 那天有记录、但一条有效成绩都没有 —— 这是旧版本的坑：
       * 0 个的训练也把清单 +1 组，于是日程被自动勾成完成。
       * 用户实际什么都没跳，这种"完成"不能算运动一天。
       * 手动勾完成的日子通常一条记录都没有，不受这条影响。
       */
      if (daysWithRecords.has(s.date) && !daysWithEffective.has(s.date)) continue;
      days.add(s.date);
    }

    const keys = [...days].sort();
    next = {
      ...base,
      totalDuration: duration,
      totalSessions: sessions,
      activeDayKeys: keys,
      activeDays: keys.length,
    };
  }

  /*
   * 最好成绩：和现存记录取并集。
   *
   * 为什么合并而不是重算：这两项是「保险层」——用户删掉创纪录那条记录之后，
   * 号码不能跟着变小。所以只接受更优的一方，永远不会把已有成绩冲低。
   */
  const b = bestsOf(records);
  return {
    ...next,
    v: TOTALS_VERSION,
    bestAlternate30: maxEntry(next.bestAlternate30, b.alt30),
    bestTogether60: maxEntry(next.bestTogether60, b.tog60),
    bestAlternateCount: minTime(next.bestAlternateCount, b.altCount),
    bestTogetherCount: minTime(next.bestTogetherCount, b.togCount),
  };
}

type BestBundle = {
  alt30: BestEntry | null;
  tog60: BestEntry | null;
  altCount: BestTime | null;
  togCount: BestTime | null;
};

/** 从一批记录里挑出四个档位的最好成绩（用于迁移时和已存的取并集） */
function bestsOf(records: Workout[]): BestBundle {
  let alt30: BestEntry | null = null;
  let tog60: BestEntry | null = null;
  let altCount: BestTime | null = null;
  let togCount: BestTime | null = null;

  for (const w of records) {
    if (!isEffectiveWorkout(w)) continue;

    const s = bestSlotOf(w);
    if (s === 'alt') {
      if (!alt30 || w.count > alt30.count) alt30 = { count: Math.round(w.count), at: w.at };
    } else if (s === 'tog') {
      if (!tog60 || w.count > tog60.count) tog60 = { count: Math.round(w.count), at: w.at };
    }

    const c = countedSlotOf(w);
    if (!c) continue;
    const secs = Math.round(w.duration || 0);
    if (c === 'alt') {
      if (!altCount || secs < altCount.seconds) altCount = { seconds: secs, at: w.at };
    } else if (!togCount || secs < togCount.seconds) {
      togCount = { seconds: secs, at: w.at };
    }
  }

  return { alt30, tog60, altCount, togCount };
}

/** 两个「个数」成绩取大的；有一边为空就取另一边 */
function maxEntry(a: BestEntry | null, b: BestEntry | null): BestEntry | null {
  if (!a) return b;
  if (!b) return a;
  return b.count > a.count ? b : a;
}

/** 两个「用时」成绩取小的；有一边为空就取另一边 */
function minTime(a: BestTime | null, b: BestTime | null): BestTime | null {
  if (!a) return b;
  if (!b) return a;
  return b.seconds < a.seconds ? b : a;
}

function parseEntry(v: unknown): BestEntry | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const count = Number(o.count);
  const at = Number(o.at);
  if (!Number.isFinite(count) || count <= 0) return null;
  return { count: Math.round(count), at: Number.isFinite(at) ? at : 0 };
}

/** 读一条「最快用时」：秒数必须为正，否则当没有 */
function parseTime(v: unknown): BestTime | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const seconds = Number(o.seconds);
  const at = Number(o.at);
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  return { seconds: Math.round(seconds), at: Number.isFinite(at) ? at : 0 };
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

    // 日期键只认 YYYY-MM-DD，顺手去重排序：脏数据不该让天数变多
    const keys = Array.isArray(p.activeDayKeys)
      ? [...new Set(
        p.activeDayKeys.filter(
          (x): x is string => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x),
        ),
      )].sort()
      : [];

    return {
      // 没有 v 字段 = 老版本存下的；>3 的当 3 处理，不让未来数据掉回旧逻辑
      v: Number.isFinite(version) && version >= TOTALS_VERSION ? TOTALS_VERSION : 0,
      totalJumps: parseCount(p.totalJumps),
      totalDuration: parseCount(p.totalDuration),
      totalSessions: parseCount(p.totalSessions),
      // 天数以存下来的数字为准（可能被用户手改过）；keys 只做去重
      activeDays: parseCount(p.activeDays),
      activeDayKeys: keys,
      bestAlternate30: parseEntry(p.bestAlternate30),
      bestTogether60: parseEntry(p.bestTogether60),
      bestAlternateCount: parseTime(p.bestAlternateCount),
      bestTogetherCount: parseTime(p.bestTogetherCount),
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
