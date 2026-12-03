import { hasAnySetDone, resolveItems, type Schedule } from '../data';
import { completedStreak, isFinished } from './date';

/**
 * 当前连击天数 —— 「那天有没有练」的连续天数。
 *
 * 判定标准只有一个：当天有没有运动痕迹。不看完成率、不看日程勾没勾、
 * 不看那天有没有安排。三个来源取并集：
 *
 *   1. 已完成的日程（休息日到了那天就算，计划内的休息不算断签）
 *   2. 有效训练记录（从训练页直接练的，可能一条日程都没有）
 *   3. 清单里有任何组进度（3 组做 1 组也算，这是 itemProgress 抓不到的一档）
 *
 * 首页数据条和积累页「跳绳积累」卡共用这一份实现。
 * 两边各写一套的话，同一个用户会在两页看到两个不同的连击数。
 */
export function trainingStreak(
  schedules: Schedule[],
  trainedDays: Set<string>,
  todayKey: string,
): number {
  const dates = new Set<string>();

  for (const s of schedules) {
    // 未来日期不参与：还没到那天，不可能运动过
    if (s.date > todayKey) continue;
    if (isFinished(s, todayKey)) dates.add(s.date);
    if (hasAnySetDone(resolveItems(s))) dates.add(s.date);
  }

  for (const d of trainedDays) {
    if (d <= todayKey) dates.add(d);
  }

  return completedStreak([...dates]);
}
