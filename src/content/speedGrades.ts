/**
 * 速度跳绳段位制：九段 × 两个项目（App 自定义标准，非国家官方标准）。
 *
 * 数据来自《跳绳段位次数表》：
 *   换脚跳 30 秒 60 / 70 / 80 / 100 / 110 / 120 / 150 / 160 / 170
 *   并脚跳 1 分钟 110 / 130 / 155 / 190 / 210 / 235 / 280 / 300 / 315
 *
 * 并脚跳 1 分钟门槛的推导口径：
 * 1) 以国家体育总局社体中心《中国跳绳段位制（试行）》的「双脚轮换跳」
 *    30 秒与 3 分钟两张表为锚点；
 * 2) 1 分钟 = 30 秒 → 3 分钟时间轴上的 1/5，做时间线性插值：
 *    C60 = C30 + (60-30)/(180-30) × (C180-C30) = 0.8×C30 + 0.2×C180；
 * 3) 段位制对并脚跳与双脚轮换跳采用「同段位同门槛」原则，故把插值得到的
 *    1 分钟换脚跳参考线直接作为 1 分钟并脚跳门槛；
 * 4) 为便于 App 显示，取最接近的 5 的倍数。
 *
 * 和花样段位不同，速度段位不看「掌握了几个动作」，只看**历史最高成绩**
 * 有没有达到该段次数。成绩来源是 totals.ts 的两个标准档位：
 *   bestAlternate30  换脚跳 30 秒
 *   bestTogether60   并脚跳 1 分钟
 * 所以这里不新增存储 key，也不会出现「首页显示 3 段、地图显示 0 段」的两套数据。
 */

export type SpeedMode = 'alternate' | 'together';

export type Dan = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

export type SpeedStage = {
  lv: string;
  /** 换脚跳 30 秒目标次数 */
  alternate: number;
  /** 并脚跳 1 分钟目标次数 */
  together: number;
};

/** 唯一门槛表：改段位只改这里，首页、地图、成绩结算都从这里取 */
export const SPEED_STAGES: SpeedStage[] = [
  { lv: '一段', alternate: 60, together: 110 },
  { lv: '二段', alternate: 70, together: 130 },
  { lv: '三段', alternate: 80, together: 155 },
  { lv: '四段', alternate: 100, together: 190 },
  { lv: '五段', alternate: 110, together: 210 },
  { lv: '六段', alternate: 120, together: 235 },
  { lv: '七段', alternate: 150, together: 280 },
  { lv: '八段', alternate: 160, together: 300 },
  { lv: '九段', alternate: 170, together: 315 },
];

export const SPEED_META: Record<SpeedMode, {
  name: string;
  short: string;
  /** 计时窗口文案 */
  window: string;
}> = {
  alternate: { name: '换脚跳', short: '换脚', window: '30 秒' },
  together: { name: '并脚跳', short: '并脚', window: '1 分钟' },
};

/** 官方 30 秒单摇跳（双脚轮换跳）参考线，保留用于核对门槛来源 */
export const OFFICIAL_ALTERNATE_30S = [
  60, 70, 80, 100, 110, 120, 150, 160, 170,
] as const;

/** 官方 3 分钟单摇跳（双脚轮换跳）参考线 */
export const OFFICIAL_ALTERNATE_3MIN = [
  300, 380, 460, 540, 620, 700, 800, 850, 900,
] as const;

/** 插值得到的 1 分钟换脚跳参考值（未取整，保留推导痕迹） */
export const INTERPOLATED_ALTERNATE_1MIN = OFFICIAL_ALTERNATE_30S.map(
  (c30, i) => Math.round(0.8 * c30 + 0.2 * OFFICIAL_ALTERNATE_3MIN[i]),
);

/** 并脚跳 1 分钟门槛的旧视图，从唯一门槛表派生，保证数值不会漂 */
export const ONE_MIN_FEET_TOGETHER = SPEED_STAGES.map((s, i) => ({
  dan: (i + 1) as Dan,
  minCount: s.together,
}));

export const ONE_MIN_RULES = {
  durationSeconds: 60,
  technique: '并脚跳',
  countRule: '起跳落下时绳体在身体两侧旋转 360 度计数一次；失误次数不计入总成绩。',
  postureRule: '全程只能并脚跳，不能中途换成双脚轮换跳。',
  falseStartRule: '开始口令前起跳属于抢跳，总成绩扣除 10 次。',
  firstAttemptRule: '初次考评按当场成绩直接评段；此后须逐段考评。',
} as const;

/** 第 i 段在该项目下的目标次数（下标越界返回 0） */
export const speedTarget = (mode: SpeedMode, i: number) =>
  SPEED_STAGES[i] ? SPEED_STAGES[i][mode] : 0;

/**
 * 成绩达到了几段：从一段开始逐段比，遇到第一个没到的就停。
 * 返回 0~9，0 = 还没入段。
 */
export function speedLevel(score: number, mode: SpeedMode): number {
  let n = 0;
  for (const s of SPEED_STAGES) {
    if (score >= s[mode]) n += 1;
    else break;
  }
  return n;
}

/** 段位名：0 段说「未入段」，其余用数据表里的「一段」…「九段」 */
export const speedLevelName = (level: number) =>
  (level > 0 && SPEED_STAGES[level - 1] ? SPEED_STAGES[level - 1].lv : '未入段');

/** 下一段目标次数；已经九段返回 null */
export function nextSpeedTarget(level: number, mode: SpeedMode): number | null {
  if (level >= SPEED_STAGES.length) return null;
  return speedTarget(mode, level);
}

/** 距离下一段还差多少次；已满段返回 0 */
export function speedGap(score: number, level: number, mode: SpeedMode): number {
  const next = nextSpeedTarget(level, mode);
  return next === null ? 0 : Math.max(0, next - score);
}

/** 单个段位的完成度 0~1，用于进度条 */
export const speedRatio = (score: number, target: number) =>
  (target > 0 ? Math.min(1, Math.max(0, score) / target) : 0);

/** 次数 → 并脚跳九段；未达一段返回 null（兼容旧调用） */
export function gradeFromOneMinFeetTogether(count: number): Dan | null {
  const lv = speedLevel(count, 'together');
  return lv > 0 ? (lv as Dan) : null;
}

/** 并脚跳当前段位的下一段门槛；九段返回 null（兼容旧调用） */
export function nextOneMinTarget(dan: Dan): number | null {
  const next = ONE_MIN_FEET_TOGETHER[dan];
  return next ? next.minCount : null;
}
