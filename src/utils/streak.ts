import { hasAnySetDone, resolveItems, type Schedule } from '../data';
import { completedStreak, isFinished, parseDateKey } from './date';

/**
 * 所有「那天确实动过」的日期键。
 *
 * 判定标准只有一个：当天有没有运动痕迹。不看完成率、不看日程勾没勾、
 * 不看那天有没有安排。三个来源取并集：
 *
 *   1. 已完成的日程（休息日到了那天就算，计划内的休息不算断签）
 *   2. 有效训练记录（从训练页直接练的，可能一条日程都没有）
 *   3. 清单里有任何组进度（3 组做 1 组也算，这是 itemProgress 抓不到的一档）
 *
 * 未来日期一律排除：还没到那天，不可能运动过。
 */
export function activeDatesOf(
  schedules: Schedule[],
  trainedDays: Set<string>,
  todayKey: string,
): Set<string> {
  const dates = new Set<string>();

  for (const s of schedules) {
    if (s.date > todayKey) continue;
    if (isFinished(s, todayKey)) dates.add(s.date);
    if (hasAnySetDone(resolveItems(s))) dates.add(s.date);
  }

  for (const d of trainedDays) {
    if (d <= todayKey) dates.add(d);
  }

  return dates;
}

/** 当前连击：从今天（或昨天）往前数，连续多少天动过 */
export function trainingStreak(
  schedules: Schedule[],
  trainedDays: Set<string>,
  todayKey: string,
): number {
  return completedStreak([...activeDatesOf(schedules, trainedDays, todayKey)]);
}

/**
 * 历史最长连击。
 *
 * 和 trainingStreak 的区别：那个是「现在还在延续多少天」，这个是「曾经最多连多少天」。
 * 已经断过的人看当前连击是 0，看最长才会想起自己做到过什么。
 */
export function longestStreak(dates: Iterable<string>): number {
  const arr = [...new Set(dates)].sort();
  let best = 0;
  let run = 0;
  let prev = '';

  for (const d of arr) {
    run = prev && dayDiff(prev, d) === 1 ? run + 1 : 1;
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
