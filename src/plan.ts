/**
 * 基础规划：一份 7 天循环的训练模板 + 落到日历。
 *
 * 为什么单独一份存储而不是塞进 Schedule：
 * 规划是「模板」，日程是「已经排到某一天的具体安排」。模板改了不该回头改
 * 已经排出去的历史日程；用户可以一边留着上周排好的训练、一边把模板调轻。
 * 所以存 `zenith.plan.v1`，和 `zenith.data.v1`（日程）互不干扰。
 *
 * 默认模板的口径（用户 2026-12-04 定）：
 *   · 4 练 3 休
 *   · **只用并脚跳** —— 双脚同起是最低门槛，新手第一天就能完成；
 *     换脚跳要管节奏和左右脚，等能连上 4 练再说
 *   · 定时 30 秒起步（新手 70~80 次/分，30 秒约 35~40 个，跳完还有余力）
 *   · 每组之间歇 30 秒，和「跳 1 分钟歇 1 分钟」的入门建议同源
 *
 * 参考：WHO《身体活动指南》成人每周 150~300 分钟中等强度；
 * 跳绳入门建议每周 3~5 天、每次 10~20 分钟。这份模板每周跳约 12 分钟 +
 * 760 个，落在入门区间偏轻的一端 —— 「任何用户点进来都能做完」比「够不够量」优先。
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Schedule, TrainingItem } from './data';
import { dateKeyOf, timeToMinutes } from './utils/date';

const PLAN_KEY = 'zenith.plan.v1';

/** 排程跨度：一周（7 天）/ 一个月（30 天）/ 一年（365 天） */
export type PlanSpan = 'week' | 'month' | 'year';

export const PLAN_SPANS: { key: PlanSpan; label: string; days: number; word: string }[] = [
  { key: 'week', label: '一周', days: 7, word: '7 天' },
  { key: 'month', label: '一个月', days: 30, word: '30 天' },
  { key: 'year', label: '一年', days: 365, word: '365 天' },
];

/** 规划里的一项：只有跳绳，定时存秒、定数存个 */
export type PlanItem = {
  /** 模板内稳定 id：编辑/删除靠它定位，不用下标 */
  id: string;
  ropeMode: 'timer' | 'count';
  /** 定时=秒，定数=个数（和 TrainingItem.ropeTarget 同一口径） */
  target: number;
  sets: number;
  restSec: number;
};

export type PlanDay = {
  /** 1~7，固定 7 天循环 */
  day: number;
  rest: boolean;
  items: PlanItem[];
};

/**
 * 一份完整的规划 = 统一的开始时间 + 7 天模板。
 *
 * 时间为什么是「整份一个」而不是每天一个：
 * 大部分人练跳绳的时间是被生活钉死的（下班后、晚饭前），
 * 每天单独设时间的结果通常是一周七个一样的时间，外加七次操作。
 * 真有人需要错开，把某天改成休息日、再自己加一条日程就行。
 */
export type PlanConfig = {
  /** 训练开始时间 HH:mm，休息日沿用同一个起点只为占位 */
  start: string;
  days: PlanDay[];
};

/**
 * 默认模板：D1 练 / D2 休 / D3 练 / D4 休 / D5 练 / D6 练 / D7 休。
 *
 * 强度走向：30 秒 × 6（先把动作做对）→ 1 分钟 × 3（拉长单组）→
 * 1 分钟 × 4（加量）→ 定数 100 × 3（练稳定输出）。
 * 每次都是「定时 + 定数」各一项：定时练心肺，定数练不掉速。
 */
export const DEFAULT_PLAN: PlanDay[] = [
  {
    day: 1,
    rest: false,
    items: [
      { id: 'p1-a', ropeMode: 'timer', target: 30, sets: 6, restSec: 30 },
      { id: 'p1-b', ropeMode: 'count', target: 50, sets: 2, restSec: 30 },
    ],
  },
  { day: 2, rest: true, items: [] },
  {
    day: 3,
    rest: false,
    items: [
      { id: 'p3-a', ropeMode: 'timer', target: 60, sets: 3, restSec: 30 },
      { id: 'p3-b', ropeMode: 'count', target: 100, sets: 2, restSec: 30 },
    ],
  },
  { day: 4, rest: true, items: [] },
  {
    day: 5,
    rest: false,
    items: [
      { id: 'p5-a', ropeMode: 'timer', target: 60, sets: 4, restSec: 30 },
      { id: 'p5-b', ropeMode: 'count', target: 80, sets: 2, restSec: 30 },
    ],
  },
  {
    day: 6,
    rest: false,
    items: [
      { id: 'p6-a', ropeMode: 'count', target: 100, sets: 3, restSec: 30 },
      { id: 'p6-b', ropeMode: 'timer', target: 60, sets: 2, restSec: 30 },
    ],
  },
  { day: 7, rest: true, items: [] },
];

/**
 * 默认开始时间：晚饭后一小时。
 * 练完洗澡睡觉，是上班族最不容易被加班吃掉的一段；也是「今天已经过点了」顺延明天的判定基准。
 */
export const DEFAULT_PLAN_START = '19:30';

/** 默认配置：默认时间 + 默认 7 天模板 */
export const DEFAULT_PLAN_CONFIG: PlanConfig = {
  start: DEFAULT_PLAN_START,
  days: DEFAULT_PLAN,
};
/** 热身 + 拉伸，每次都算进去，不然「20 分钟」会变成「到点还没热身完」 */
const WARM_UP_MIN = 5;
/** 定数跳的估算速度（个/秒）：约 100 个/分钟，取新手偏慢的值 */
const COUNT_PER_SEC = 1.7;

export const TARGET_MIN = { timer: 15, count: 10 };
export const TARGET_MAX = { timer: 300, count: 500 };
export const TARGET_STEP = { timer: 15, count: 10 };

/** 秒 → 人话（30 秒 / 1 分 30 秒 / 5 分钟） */
export function spellTarget(it: Pick<PlanItem, 'ropeMode' | 'target'>): string {
  if (it.ropeMode === 'count') return `${it.target} 个`;
  const m = Math.floor(it.target / 60);
  const s = it.target % 60;
  if (m === 0) return `${s} 秒`;
  return s === 0 ? `${m} 分钟` : `${m} 分 ${s} 秒`;
}

/** 单项要练多久（分钟，含组间休息，不含热身）：编辑弹窗里给用户看的估算 */
export function estimateItemMinutes(it: PlanItem): number {
  return Math.max(1, Math.ceil(itemSeconds(it) / 60));
}

/** 这一项练多久（秒，含组间休息） */
function itemSeconds(it: PlanItem): number {
  const work = it.ropeMode === 'timer'
    ? it.target
    : Math.round(it.target / COUNT_PER_SEC);
  return it.sets * (work + Math.max(0, it.restSec || 0));
}

/**
 * 这一天要占多长时段（分钟，含热身拉伸）。
 *
 * 卡在 15~90：15 是「再短就不值得开一次训练」的底线，
 * 90 是用户把组数调到 20 × 5 分钟时不让结束时间跑到后半夜。
 */
export function estimateMinutes(day: PlanDay): number {
  if (day.rest || day.items.length === 0) return 20;
  const sec = day.items.reduce((n, it) => n + itemSeconds(it), 0);
  return Math.min(90, Math.max(15, Math.ceil(sec / 60) + WARM_UP_MIN));
}

/** 一周总跳量（个）：规划页的说明行用，让用户改之前就知道改成了多重 */
export function planWeeklyStats(days: PlanDay[]): {
  trainDays: number;
  minutes: number;
  jumps: number;
} {
  let trainDays = 0;
  let minutes = 0;
  let jumps = 0;
  for (const d of days) {
    if (d.rest || d.items.length === 0) continue;
    trainDays += 1;
    minutes += estimateMinutes(d);
    for (const it of d.items) {
      jumps += it.ropeMode === 'count'
        ? it.target * it.sets
        : Math.round((it.target / COUNT_PER_SEC) * it.sets);
    }
  }
  return { trainDays, minutes, jumps };
}

/** 时间串 + 分钟 → 结束时间串 */
function addMinutes(hhmm: string, min: number): string {
  const [h, m] = hhmm.split(':').map(Number);
  const total = (h * 60 + m + min) % (24 * 60);
  const hh = Math.floor(total / 60);
  const mm = total % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

/** 日期串 + 天数（本地时区，跨月跨年由 Date 自己算） */
function addDays(key: string, n: number): string {
  const [y, m, d] = key.split('-').map(Number);
  return dateKeyOf(new Date(y, m - 1, d + n));
}

/**
 * 这一批日程从哪天开始。
 *
 * 原则上「从当天开始」，但如果现在已过 19:30，今天那条一生成就是「已过时」，
 * 用户排完看到一条红字会以为排错了 —— 这种情况顺延到明天。
 * 规划页和 App 用的是同一个函数，页面上的「从今天/明天起」不会和实际排出来的对不上。
 */
export function planStartKey(
  start: string = DEFAULT_PLAN_START,
  now: Date = new Date(),
): string {
  const today = dateKeyOf(now);
  return now.getHours() * 60 + now.getMinutes() >= timeToMinutes(start)
    ? addDays(today, 1)
    : today;
}

/** 起点是今天还是明天：只给文案用 */
export function planStartWord(
  start: string = DEFAULT_PLAN_START,
  now: Date = new Date(),
): '今天' | '明天' {
  return planStartKey(start, now) === dateKeyOf(now) ? '今天' : '明天';
}

/** 这批会覆盖的日期区间：页面上先告诉用户「排到哪天」，再让他按按钮 */
export function planRange(startKey: string, span: PlanSpan): {
  from: string; to: string; days: number;
} {
  const days = PLAN_SPANS.find((s) => s.key === span)?.days ?? 7;
  return { from: startKey, to: addDays(startKey, days - 1), days };
}

/** YYYY-MM-DD → 「9月5日」 */
export function planDateWord(key: string): string {
  const [, m, d] = key.split('-').map(Number);
  return `${m}月${d}日`;
}

/**
 * 把 7 天模板展开成一批日程草稿（不含 id，交给 App 分配）。
 *
 * 从 startKey 当天开始，按 7 天循环往后排 —— 不绑定星期几，
 * 任何一天点进来都能用，不会出现「今天周四，只能排到下周一」。
 *
 * 休息日也生成一条 type='rest' 的日程：它要在日历上占位，
 * 「今天该歇」和「今天什么都没排」对用户是两件事。
 */
export function planToSchedules(
  config: PlanConfig,
  startKey: string,
  span: PlanSpan,
): Omit<Schedule, 'id'>[] {
  const total = PLAN_SPANS.find((s) => s.key === span)?.days ?? 7;
  const cycle = config.days.length > 0 ? config.days : DEFAULT_PLAN;
  const out: Omit<Schedule, 'id'>[] = [];

  for (let i = 0; i < total; i += 1) {
    const date = addDays(startKey, i);
    const day = cycle[i % cycle.length];
    const start = config.start || DEFAULT_PLAN_START;
    const end = addMinutes(start, estimateMinutes(day));

    if (day.rest || day.items.length === 0) {
      // 休息日不提醒：它不是"要做的事"，提醒了只会变成噪音
      out.push({ date, title: '休息日', start, end, type: 'rest', remind: false });
      continue;
    }

    const items: TrainingItem[] = day.items.map((it) => ({
      // 带上日期和模板 id：同一天重排也不会和上一批撞 id
      id: `pi-${date}-${it.id}`,
      type: 'rope',
      ropeMode: it.ropeMode,
      ropeTarget: it.target,
      jumpStyle: 'together',
      sets: it.sets,
      restSec: it.restSec,
      doneSets: 0,
      source: 'manual',
    }));

    const lead = items[0];
    /*
     * 标题带日期编号：「12.3跳绳训练」。
     *
     * 原来所有规划日程都叫「跳绳训练」，一周排下来在历史 / 清单里全是同名，
     * 光看标题分不清哪天是哪条。日期放前缀而不是后缀，是因为窄屏会截断尾部，
     * 前缀保证「哪一天」这件事永远先被看到。用「月.日」而不是「12月3日」：
     * 日程胶囊一行只有那么大，短一点才不挤掉后面的动作。
     */
    const [, mm, dd] = date.split('-').map(Number);
    out.push({
      date,
      title: `${mm}.${dd}跳绳训练`,
      start,
      end,
      type: 'train',
      /*
       * 规划排出的训练要带提醒，和「新建日程」里的默认值保持一致。
       * 原来这里没写 remind，generate 出来的 200 多条日程永远静音 ——
       * 用户排了一整年计划，到点却一条推送都没有，还以为提醒坏了。
       */
      remind: true,
      items,
      // 顶层三件套跟着首项写：resolveItems 的兜底来源，也兼容只认旧字段的逻辑
      ...(lead ? {
        ropeMode: lead.ropeMode,
        ropeTarget: lead.ropeTarget,
        jumpStyle: 'together' as const,
      } : {}),
    });
  }

  return out;
}

/** 读配置。没存过 / 读坏了都回默认 —— 规划页永远有内容可看 */
export async function loadPlan(): Promise<PlanConfig> {
  try {
    const raw = await AsyncStorage.getItem(PLAN_KEY);
    if (!raw) return DEFAULT_PLAN_CONFIG;
    const parsed: unknown = JSON.parse(raw);

    /*
     * 兼容第一版：那时候存的是纯数组（没有开始时间）。
     * 读出来补上默认 19:30，用户已经调好的模板不用重排。
     */
    if (Array.isArray(parsed)) {
      const days = parsePlan(parsed);
      return days ? { start: DEFAULT_PLAN_START, days } : DEFAULT_PLAN_CONFIG;
    }

    if (!parsed || typeof parsed !== 'object') return DEFAULT_PLAN_CONFIG;
    const obj = parsed as Record<string, unknown>;
    const days = parsePlan(obj.days);
    if (!days) return DEFAULT_PLAN_CONFIG;
    return {
      start: typeof obj.start === 'string' && /^\d{2}:\d{2}$/.test(obj.start)
        ? obj.start
        : DEFAULT_PLAN_START,
      days,
    };
  } catch {
    return DEFAULT_PLAN_CONFIG;
  }
}

export async function savePlan(config: PlanConfig): Promise<void> {
  try {
    await AsyncStorage.setItem(PLAN_KEY, JSON.stringify(config));
  } catch {
    // 写失败不抛：内存里的编辑结果还在，用户可以继续用，下次改再试
  }
}

/** 逐字段校验：任何一天不合法就整体回默认，避免半个坏模板排出怪日程 */
function parsePlan(v: unknown): PlanDay[] | null {
  if (!Array.isArray(v) || v.length === 0) return null;
  const out: PlanDay[] = [];

  for (const raw of v) {
    if (!raw || typeof raw !== 'object') return null;
    const o = raw as Record<string, unknown>;
    if (typeof o.rest !== 'boolean') return null;

    const items: PlanItem[] = [];
    if (Array.isArray(o.items)) {
      for (const r of o.items) {
        if (!r || typeof r !== 'object') return null;
        const it = r as Record<string, unknown>;
        const mode = it.ropeMode === 'count' ? 'count' : it.ropeMode === 'timer' ? 'timer' : null;
        const target = Number(it.target);
        const sets = Number(it.sets);
        const restSec = Number(it.restSec);
        if (!mode || !Number.isFinite(target) || target <= 0) return null;
        if (!Number.isFinite(sets) || sets < 1) return null;
        items.push({
          id: typeof it.id === 'string' && it.id ? it.id : `p-${Math.random().toString(36).slice(2, 8)}`,
          ropeMode: mode,
          target: Math.round(target),
          sets: Math.min(20, Math.round(sets)),
          restSec: Number.isFinite(restSec) ? Math.max(0, Math.min(300, Math.round(restSec))) : 0,
        });
      }
    }

    out.push({
      day: out.length + 1,
      rest: o.rest || items.length === 0,
      items: o.rest ? [] : items,
    });
  }

  // 长度必须是 7：模板是「7 天循环」，4 天或 9 天都会让往后排的节奏变形
  return out.length === 7 ? out : null;
}

/** 新建一项的默认值：定时 1 分钟 × 3 组 / 定数 50 个 × 2 组 */
export function makePlanItem(mode: 'timer' | 'count'): PlanItem {
  return mode === 'timer'
    ? { id: `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, ropeMode: 'timer', target: 60, sets: 3, restSec: 30 }
    : { id: `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, ropeMode: 'count', target: 50, sets: 2, restSec: 30 };
}

/** 两项配置是否等价（不比 id：id 只是定位用，改了不算用户动过内容） */
function samePlanItem(a: PlanItem, b: PlanItem): boolean {
  return a.ropeMode === b.ropeMode
    && a.target === b.target
    && a.sets === b.sets
    && a.restSec === b.restSec;
}

/**
 * 当前模板是不是「原封不动的默认版」。
 *
 * 规划页靠它决定两件事：
 *   · 标签写「基础规划」还是「我的规划」
 *   · 小字写客观数据（每周多少分钟/多少个）还是写鼓励
 *
 * 用逐项比对而不是「改过一次就打标记」：用户改完又改回去，
 * 标签应该自己变回「基础规划」，而不是永远挂着「我的」。
 */
export function isDefaultPlan(config: PlanConfig): boolean {
  // 时间改过也算「我的」：整份配置都不是原装的了
  if (config.start !== DEFAULT_PLAN_START) return false;
  const days = config.days;
  if (days.length !== DEFAULT_PLAN.length) return false;
  return days.every((d, i) => {
    const def = DEFAULT_PLAN[i];
    if (d.rest !== def.rest) return false;
    if (d.items.length !== def.items.length) return false;
    return d.items.every((it, j) => samePlanItem(it, def.items[j]));
  });
}

/**
 * 这批会排出多少个训练日。
 *
 * 不能拿「每周训练天数 × 周数」去四舍五入：7 天循环和 30 / 365 天不能整除，
 * 30 天可能落在 17 或 18 次，算错一次就会让用户觉得「页面说 17 次，日历上却有 18 条」。
 * 直接按天走一遍，和 planToSchedules 用的是同一个循环。
 */
export function planTrainCount(config: PlanConfig, span: PlanSpan): number {
  const total = PLAN_SPANS.find((s) => s.key === span)?.days ?? 7;
  const cycle = config.days.length > 0 ? config.days : DEFAULT_PLAN;
  let n = 0;
  for (let i = 0; i < total; i += 1) {
    const day = cycle[i % cycle.length];
    if (!day.rest && day.items.length > 0) n += 1;
  }
  return n;
}
