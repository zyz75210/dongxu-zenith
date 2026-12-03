// 应用内的数据模型与初始值

/**
 * 日程分类：只有两类。
 *
 * 为什么从四种收成两种：运动种类（跳绳 / 体能 / 跑步）已经下沉到「训练清单」
 * 的每一项里了 —— 一条 12:00 的日程可以既跳绳又练体能，它没法再用一个日程级
 * 的 type 概括。日程只回答一件事：**这天是练，还是歇**。
 *
 * 「休息」不是偷懒——它是计划内的一部分，勾完成同样算打卡，避免用户为不断签而硬练。
 */
export type ScheduleType = 'train' | 'rest';

/**
 * 清单项里的运动种类：决定展开态显示哪些字段、点「去训练」跳到哪个页面。
 *
 * 第一版只有 `rope` 能真正跳转，`fitness` / `run` 可以先排进清单
 * （只填名称和组数），等各自的训练页做出来再接通。
 */
export type ItemType = 'rope' | 'fitness' | 'run';

/**
 * 旧版本存在磁盘上的四种类型。
 * 只用于读取时的归一化，不参与任何新逻辑 —— 新写入一律是 ScheduleType。
 */
type LegacyScheduleType = 'rope' | 'fitness' | 'run';

/**
 * 跳绳的训练内容（新建计划时选的那四个胶囊）。
 *
 * 放在这里是因为它要跟着 Schedule 一起存 —— 计划里定了"这次是定数跳"，
 * 详情页和日历才知道该怎么显示。计时/计数的具体数值不存，
 * 那种每天都会变，进训练页当场定才合理。
 */
export type JumpMode = 'timer' | 'count' | 'trick' | 'free';


/**
 * 重复频率。只在「保存那一刻」有意义：
 * 上层会按它把一条日程展开成多条具体日期的实例，实例本身不再带这个字段。
 * 这样日历、连续天数、本周进度、报告页全部零改动 —— 它们只认 date。
 */
export type Repeat = 'none' | 'daily' | 'weekly' | 'monthly';

/**
 * 重复覆盖的时长：接下来一整年。
 * 每天 = 365 条、每周 = 53 条、每月 = 13 条（都含起始那天）。
 * 一年的量对训练打卡刚好：够长到能形成习惯，又不至于把日历填到三年后。
 */
export const REPEAT_SPAN_DAYS = 365;

export const REPEAT_WORD: Record<Repeat, string> = {
  none: '',
  daily: '每天',
  weekly: '每周',
  monthly: '每月',
};

export type Schedule = {
  id: string;
  /** 所属日期：YYYY-MM-DD */
  date: string;
  title: string;
  start: string; // HH:mm
  end: string;   // HH:mm
  type: ScheduleType;
  tag?: string;
  note?: string;
  remind?: boolean;
  /** 是否已完成：详情页圆形按钮切换 */
  completed?: boolean;
  /**
   * 重复频率。落库后实例上也会保留这个字段：
   * 详情页要据此判断「这是一条每天/每周/每月的日程」，从而在删除时问"删整串还是删这一天"。
   */
  repeat?: Exclude<Repeat, 'none'>;
  /** 同一批重复日程共享的系列 id，单条日程没有 */
  seriesId?: string;
  /** 只有跳绳日程才有：这次练的是定时跳 / 定数跳 / 花样跳 / 自由跳 */
  ropeMode?: JumpMode;
  /**
   * 训练内容的目标值。定时跳存**秒**，定数跳存个数。
   * 在计划里定好，从日程点「去训练」时直接带进计数页，不用再选一遍。
   */
  ropeTarget?: number;
  /** 跳法：决定计数页用哪一套判据。不填按并脚跳算 */
  jumpStyle?: 'together' | 'alternate';
  /**
   * 训练清单：这条日程要做的所有项目，按数组顺序执行。
   *
   * 为空 / 缺省时由旧的顶层字段现场合成一项（见 resolveItems），
   * 所以老数据一条都不用迁移。**读清单一律走 resolveItems()，不要直接读这个字段。**
   */
  items?: TrainingItem[];
};

/**
 * 训练清单里的一项。
 *
 * 一条日程 = 一个时段 + N 个项；「组」是项上的一个数字，不是单独的项 ——
 * 30 秒换脚跳做 3 组是 1 项，不是 3 项、更不是 3 条日程。
 */
export type TrainingItem = {
  /** 稳定 id：成绩回写、撤销、AI 增量更新都靠它 */
  id: string;
  /** 具体练什么：决定展开态显示哪组字段、跳到哪个训练页 */
  type: ItemType;

  /** 仅跳绳用：定时 / 定数 / 花样 / 自由 */
  ropeMode?: JumpMode;
  /** 目标值：定时存**秒**，定数存**个数**（不要改成分钟，全 App 都按秒算） */
  ropeTarget?: number;
  jumpStyle?: 'together' | 'alternate';

  /** 非跳绳项的展示名，如「开合跳」「慢跑 3 公里」 */
  title?: string;

  /** 计划组数，1~20 */
  sets: number;
  /**
   * 组间休息秒数（0 = 不休息）。第一版只存 + 在清单上显示，不执行倒数；
   * 将来做连续训练时直接读它，不用改结构。
   */
  restSec?: number;

  /** 已完成组数 —— 唯一的状态源，别在别处再存一份 */
  doneSets: number;

  /** 由谁创建：AI 重排计划时用来区分「用户手调过的项」 */
  source?: 'manual' | 'ai';
};

/**
 * 旧数据的类型 → 两类。
 *
 * 读的时候归一化，**不批量改盘上的旧值**：用户下次编辑保存那条日程时
 * 才会写成 `train` + `items`。这样万一要回滚，旧数据还是原样。
 */
export function normalizeScheduleType(t: string): ScheduleType {
  return t === 'rest' ? 'rest' : 'train';
}

/** 旧数据里那个具体运动种类，留给合成出来的那一项 */
export function legacyItemType(t: string): ItemType {
  if (t === 'fitness' || t === 'run') return t;
  return 'rope';
}

/**
 * 取一条日程的训练清单 —— **所有读取清单的地方都必须走这里**。
 *
 * 新数据直接用 `items`；旧数据（没有 items）用顶层的 ropeMode/ropeTarget/
 * jumpStyle 现场合成一项，并把 `completed` 折算成 doneSets。
 * 这样老日程打开就是「1 项清单」，行为和改造前完全一致，一条都不用迁移。
 */
export function resolveItems(s: Schedule): TrainingItem[] {
  if (s.items && s.items.length > 0) return s.items;
  if (normalizeScheduleType(s.type) === 'rest') return [];

  const t = legacyItemType(s.type);
  return [{
    id: `${s.id}-legacy`,
    type: t,
    ropeMode: s.ropeMode,
    ropeTarget: s.ropeTarget,
    jumpStyle: s.jumpStyle,
    // 跑步/体能的名称在日程标题里，带过来；跳绳不需要（跳法+时长已说明一切）
    title: t === 'rope' ? undefined : s.title,
    sets: 1,
    doneSets: s.completed ? 1 : 0,
    source: 'manual',
  }];
}

/** 清单项类型的中文名（清单页、类型胶囊、空态图例用） */
export const ITEM_NAME: Record<ItemType, string> = {
  rope: '跳绳', fitness: '体能', run: '跑步',
};

/** 秒 → 人话（60 整→「1 分钟」，90→「1 分 30 秒」） */
function spellSeconds(sec: number): string {
  if (sec < 60) return `${sec} 秒`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return s === 0 ? `${m} 分钟` : `${m} 分 ${s} 秒`;
}

/**
 * 一项训练的人话描述，用在首页胶囊、清单页副标题这些「一行说清」的地方。
 * 例：换脚跳 · 30 秒 / 并脚跳 · 100 个 / 开合跳
 */
export function describeItem(it: TrainingItem): string {
  if (it.type !== 'rope') {
    if (it.title) return it.title;
    return it.type === 'run' ? '跑步' : '体能';
  }
  const style = it.jumpStyle === 'alternate' ? '换脚跳' : '并脚跳';
  if (it.ropeMode === 'timer' && it.ropeTarget) return `${style} · ${spellSeconds(it.ropeTarget)}`;
  if (it.ropeMode === 'count' && it.ropeTarget) return `${style} · ${it.ropeTarget} 个`;
  return style;
}

/**
 * 这一项能不能直接开练。
 *
 * 只有跳绳的定时跳 / 定数跳有对应的计数页；花样跳、自由跳还没做，
 * 体能、跑步也还没有自己的页面。判断只写这一份 —— 清单页、首页胶囊、
 * 详情页三处都调它，否则迟早有一处跟另一处走散。
 */
export function canTrainItem(it: TrainingItem): boolean {
  return it.type === 'rope'
    && (it.ropeMode === undefined || it.ropeMode === 'timer' || it.ropeMode === 'count');
}

/** 这一项的计划组数练完了没有 */
export function isItemDone(it: TrainingItem): boolean {
  return it.doneSets >= it.sets;
}

/** 清单整体进度：几项练完 / 共几项 */
export function itemProgress(items: TrainingItem[]): {
  done: number; total: number; allDone: boolean;
} {
  const done = items.filter(isItemDone).length;
  return { done, total: items.length, allDone: items.length > 0 && done === items.length };
}

/**
 * 清单里有没有任何进度：任意一项练过至少一组。
 *
 * 和 itemProgress 差在粒度上：那个要求「整项练满」才算完成一项，
 * 这个只要动过一组就算。一项 3 组只做了 1 组 —— 人确实来过、也确实练了，
 * 不能因为没做满就说这天什么都没发生。
 */
export function hasAnySetDone(items: TrainingItem[]): boolean {
  return items.some((it) => it.doneSets > 0);
}

/**
 * 一项的进度副标题：`1/3 组 · 组间休息 30 秒`。
 *
 * 只有一组时返回空串 —— 「1/1 组」对用户没有任何信息量，还平白多出一个
 * 他从没选过的概念（老日程都是单组，不能因为它改版就让老数据看着变复杂）。
 * 休息为 0 / 没设时也不显示那一段，训练时真正要知道的是「歇多久」。
 */
export function itemSetText(it: TrainingItem): string {
  if (it.sets <= 1) return '';
  const base = `${it.doneSets}/${it.sets} 组`;
  return it.restSec && it.restSec > 0
    ? `${base} · 组间休息 ${spellSeconds(it.restSec)}`
    : base;
}

/** 写入清单后同步派生的 `completed`：全部项练完才算这条日程完成 */
function syncCompleted(s: Schedule, items: TrainingItem[]): Schedule {
  const allDone = items.length > 0 && items.every(isItemDone);
  return { ...s, items, completed: allDone };
}

/**
 * 练完一组：该项 doneSets +1。
 *
 * - `alsoBumpSets` 用于「再加一组」：计划组数也一起 +1，
 *   否则会显示成「4/3 组」，看着像数据错了。
 * - 已经练满的项不再往上加（正常路径每练完一组调一次，
 *   不该因为重复回写而把进度刷到超额）。
 *
 * 旧日程（没有 items）会被 resolveItems 现场合成一项再写回，
 * 所以这一步同时完成了「旧数据 → 新结构」的原地升级。
 */
export function bumpItemDone(s: Schedule, itemId: string, alsoBumpSets = false): Schedule {
  const items = resolveItems(s).map((it) => {
    if (it.id !== itemId) return it;
    if (alsoBumpSets) return { ...it, sets: it.sets + 1, doneSets: it.doneSets + 1 };
    if (isItemDone(it)) return it;
    return { ...it, doneSets: it.doneSets + 1 };
  });
  return syncCompleted(s, items);
}

/** 撤销一组（长按已完成项）：减到 0 就回到未开始 */
export function undoItemSet(s: Schedule, itemId: string): Schedule {
  const items = resolveItems(s).map((it) => (
    it.id === itemId ? { ...it, doneSets: Math.max(0, it.doneSets - 1) } : it
  ));
  return syncCompleted(s, items);
}

/**
 * 一键全部完成 / 全部撤销。
 * 首页胶囊点状态、清单页点完成按钮都走它，保证 `completed` 和清单进度一致。
 */
export function setAllItemsDone(s: Schedule, done: boolean): Schedule {
  const items = resolveItems(s).map((it) => ({ ...it, doneSets: done ? it.sets : 0 }));
  return syncCompleted(s, items);
}

/**
 * 按清单重算 `completed`。
 *
 * 用在「编辑保存后」：用户可能给一条已完成的日程又加了一项，
 * 这时 `completed` 还停在 true，就会出现「显示已完成、但清单里有 0/3 组」。
 * 没有清单的日程（休息日 / 老数据）原样返回，不动它的完成状态。
 */
export function recomputeCompleted(s: Schedule): Schedule {
  if (!s.items || s.items.length === 0) return s;
  return syncCompleted(s, s.items);
}

/** 个人资料：由 App.tsx 持有，"我的"页和编辑页共用一个来源；已随日程一起持久化 */
export type Profile = {
  name: string;
  /** 个人昵称：显示在"我的"页名字下方 */
  nickname: string;
  email: string;
  /** 生日：m 为 0-11 */
  birthday: { y: number; m: number; d: number };
  /** 相册选中的图片 uri；为空则用内置头像 */
  avatar?: string;
};

export const initialProfile: Profile = {
  name: '沈知遥',
  nickname: '产品设计师',
  email: 'zhiyao.shen@mail.com',
  birthday: { y: 1997, m: 10, d: 2 },
};

/**
 * 首次启动（磁盘上还没有存过数据）时的日程：空的，让用户自己录入。
 * 之后一律从 src/storage.ts 读回，这两个初始值只在「首次安装 / 数据损坏」时兜底。
 */
export const initialSchedules: Schedule[] = [];
