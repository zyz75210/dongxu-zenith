import { hasAnySetDone, normalizeScheduleType, resolveItems, type Schedule } from '../data';
import { dateKeyOf, isFinished, parseDateKey } from './date';

/**
 * 连击（火花）的唯一实现。
 *
 * ## 口径（2026-12-04 定稿）
 *   · **训练日**：真的动过的那天 —— 完成了训练日程 / 清单里有组进度 / 有训练记录。
 *   · **休息日**：计划里的休息日（日期到了才算）。它**不中断**连击、也**不 +1**：
 *     休息本来就是计划的一部分，逼着用户"休息也要打卡"是拧的；
 *     但把休息日算成 +1 又会让「连击 12 天」里掺 3 天没动 —— 两边都不对。
 *     所以休息日在链条里是"接住"的角色：跳过它继续往前数，数字不动。
 *   · 空白天（没练也没排休息）才真正断签。
 *
 * 原来这里是「已完成日程（含休息）∪ 记录 ∪ 组进度」直接数天，休息日会 +1，
 * 于是"连击 9 天"里可能有 3 天是在躺着 —— 用户对不上"累计运动天数"，才改的口径。
 */
export function trainingDatesOf(
  schedules: Schedule[],
  trainedDays: Set<string>,
  todayKey: string,
): Set<string> {
  const dates = new Set<string>();

  for (const s of schedules) {
    if (s.date > todayKey) continue;
    // 休息日不算训练日：它只负责接住链条
    if (normalizeScheduleType(s.type) === 'rest') continue;
    if (isFinished(s, todayKey) || hasAnySetDone(resolveItems(s))) dates.add(s.date);
  }

  for (const d of trainedDays) {
    if (d <= todayKey) dates.add(d);
  }

  return dates;
}

/** 计划里的休息日（只看已经到日子的，未来的休息日还没发生） */
export function restDatesOf(schedules: Schedule[], todayKey: string): Set<string> {
  const dates = new Set<string>();
  for (const s of schedules) {
    if (s.date > todayKey) continue;
    if (normalizeScheduleType(s.type) !== 'rest') continue;
    dates.add(s.date);
  }
  return dates;
}

/**
 * 当前连击：从今天（或昨天）往前数，训练日 +1、休息日跳过、空白天断。
 *
 * 「今天还没练从昨天接上」的规则保留：一天才刚开始，不该因为早上没练就归零。
 * 今天本身是休息日时，直接从今天往回走 —— 休息日不会把昨天的连击清零。
 */
export function trainingStreak(
  schedules: Schedule[],
  trainedDays: Set<string>,
  todayKey: string,
): number {
  const train = trainingDatesOf(schedules, trainedDays, todayKey);
  const rest = restDatesOf(schedules, todayKey);
  return streakEndingAt(train, rest, todayKey);
}

/** 连击的核心循环：抽出来给「当前」和「最长」共用同一套加减规则 */
function streakEndingAt(train: Set<string>, rest: Set<string>, todayKey: string): number {
  const p = parseDateKey(todayKey);
  const cur = new Date(p.y, p.m, p.d);

  // 今天既没练也不是休息日 → 今天还没开始，从昨天接着数
  if (!train.has(todayKey) && !rest.has(todayKey)) cur.setDate(cur.getDate() - 1);

  let n = 0;
  // 数据里最早的那天之前一定没有记录，循环自然会停；这里再加一道保险
  for (let guard = 0; guard < 4000; guard += 1) {
    const k = dateKeyOf(cur);
    if (train.has(k)) n += 1;
    else if (!rest.has(k)) break;
    cur.setDate(cur.getDate() - 1);
  }
  return n;
}

/**
 * 历史最长连击（同样只数训练日，休息日只接不数）。
 *
 * 和 trainingStreak 的分工：那个是「现在还在延续多少天」，这个是「曾经最多连多少天」。
 * 已经断过的人看当前是 0，看最长才会想起自己做到过什么。
 */
export function longestTrainingStreak(
  train: Set<string>,
  rest: Set<string>,
): number {
  // 训练日 ∪ 休息日，按日期排序后扫一遍：相邻才算同一条链
  const all = [...new Set([...train, ...rest])].sort();

  let best = 0;
  let run = 0;
  let prev = '';

  for (const d of all) {
    const gap = prev ? dayDiff(prev, d) : 1;
    if (gap !== 1) run = 0;
    if (train.has(d)) run += 1;
    if (run > best) best = run;
    prev = d;
  }
  return best;
}

/** 两个日期键相差几天；解析失败返回 -1（当作断档） */
function dayDiff(a: string, b: string): number {
  const pa = parseDateKey(a);
  const pb = parseDateKey(b);
  if (!pa || !pb) return -1;
  const ta = new Date(pa.y, pa.m, pa.d).getTime();
  const tb = new Date(pb.y, pb.m, pb.d).getTime();
  return Math.round((tb - ta) / 86400000);
}
