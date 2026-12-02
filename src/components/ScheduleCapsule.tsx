import React, { memo } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { C } from '../theme';
import {
  Schedule, ScheduleType, canTrainItem, describeItem, itemProgress,
  normalizeScheduleType, resolveItems,
} from '../data';
import { timeToMinutes } from '../utils/date';
import { useMinuteTick } from '../utils/useMinuteTick';
import ScheduleStatusPill, { PillState } from './ScheduleStatusPill';

/**
 * 类型中文名。日程只有两类了 —— 具体是跳绳还是体能，看清单项（describeItem）。
 * 这个表只在「没有清单可读」的兜底场景用（比如休息日）。
 */
export const TYPE_NAME: Record<ScheduleType, string> = {
  train: '训练', rest: '休息',
};

type Props = {
  item: Schedule;
  /** 今天的日期键：用来判断"隔天未完成 = 超时" */
  todayKey: string;
  /** 点整条：看详情 */
  onPress: () => void;
  /** 点右侧类型胶囊：切换完成状态 */
  onToggle: () => void;
  /** 可选：点「去训练」入口（仅主页当天列表传，历史页不传就不显示） */
  onGoTrain?: (item: Schedule) => void;
};

/**
 * 日程胶囊 —— 主页当天列表和历史日程共用同一个组件，
 * 这样两处的圆角、内边距、字号、状态胶囊完全一致（改一处两边同步）。
 * 「去训练」入口只在传了 onGoTrain 时显示（主页），历史页不显示。
 */
function ScheduleCapsule({ item, todayKey, onPress, onToggle, onGoTrain }: Props) {
  // 日程类型只有两类：训练 / 休息。旧数据里的 rope/fitness/run 在这里归一化成 train
  const kind = normalizeScheduleType(item.type);
  // 休息日是「计划内的不做事」：不需要勾完成，胶囊只作状态标识，不给点击暗示
  const isRest = kind === 'rest';

  /*
   * 清单：老日程没有 items，由 resolveItems 用顶层字段现场合成一项，
   * 所以这里永远至少有一项（休息日除外）。
   */
  const items = resolveItems(item);
  const progress = itemProgress(items);

  /*
   * 「去训练」能不能点：清单里至少有一项能真练（跳绳的定时跳 / 定数跳）。
   * 体能 / 跑步没有对应的计数页；花样跳和自由跳还没做，点了也没反应，
   * 所以统一显示成灰的、点不动 —— 比弹一个"功能开发中"更诚实。
   */
  const canTrain = items.some(canTrainItem);

  /**
   * 胶囊上的文案。
   *
   * 不再写「训练」两个字 —— 一条日程显示「训练」等于什么都没说。
   * 单项时直接写这一项是什么（换脚跳 · 30 秒 / 开合跳），
   * 多项时写「N 项 · 完成 M」，一眼看出这场练到哪了。休息日仍写「休息日」。
   */
  const kindLabel = (() => {
    if (isRest) return '休息日';
    if (items.length === 0) return TYPE_NAME[kind];
    if (items.length === 1) return item.completed ? '已完成' : (item.tag || describeItem(items[0]));
    // 多项：不管整体完成没，都把进度写出来；全完成时已经是 done 态，颜色会说明
    return `${progress.total} 项 · 完成 ${progress.done}`;
  })();

  /**
   * 今天、这条已经过了结束时间、但还没勾 → 「已过时」。
   *
   * 和历史的 overdue 分成两个状态：历史没练是覆水难收，红叉是对的；
   * 今天只是「这个时间点过去了」，还剩大半天可以补，用马卡龙黄提醒就够，
   * 用红叉说它失败太重了。
   *
   * 时间必须跟着钟走：页面开着不动，到了结束时间也要自己变黄。
   * 下面订阅分钟心跳来触发重渲染；只有「今天 + 没休息 + 没勾完」的条目
   * 会因为时间推移改外观，别的条目不必跟着每分钟重渲染。
   */
  const isToday = item.date === todayKey;
  useMinuteTick(isToday && !isRest && !item.completed);

  const nowMinutes = (() => {
    const d = new Date();
    return d.getHours() * 60 + d.getMinutes();
  })();
  const timePassed = isToday && nowMinutes >= timeToMinutes(item.end);

  const state: PillState = isRest
    ? 'rest'
    : item.completed
      ? 'done'
      : item.date < todayKey
        ? 'overdue'
        : timePassed
          ? 'expired'
          : 'default';

  /*
   * 什么时候给「直接开跳」的入口：
   *   只有「今天 + 单项 + 能练」。
   *
   * 历史 / 未来的日程一律改成「查看清单」—— 提前练明天那一场、
   * 或者给昨天补一次实时计数，都不是用户真正想做的事；
   * 那两天他要的是「看看当时排了什么、做到哪了」。
   * 多项也一样：有清单就该进清单页挑一项，不该替他猜。
   */
  const quickStart = isToday && items.length === 1 && canTrain;
  const allDone = item.completed || progress.allDone;
  // 只有快捷入口才谈「关掉」：今天那一项练完了，再摆「去训练」等于让他重练一遍
  const goDisabled = quickStart && allDone;
  const goLabel = quickStart ? '去训练 ›' : '查看清单 ›';

  return (
    <TouchableOpacity style={styles.capsule} activeOpacity={0.75} onPress={onPress}>
      <View style={[styles.dot, { backgroundColor: C.typeDot[kind] }]} />
      <View style={styles.body}>
        <Text
          style={[styles.title, !isRest && item.completed && styles.titleDone]}
          numberOfLines={1}
        >
          {item.title}
        </Text>
        <View style={styles.metaRow}>
          <Text style={styles.time}>{item.start} — {item.end}</Text>
          {/* 休息日不该出现「去训练」入口，那和这天的安排是矛盾的 */}
          {onGoTrain && !isRest && (
            <TouchableOpacity
              style={styles.goTrain}
              activeOpacity={goDisabled ? 1 : 0.6}
              disabled={goDisabled}
              onPress={() => onGoTrain(item)}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Text
                style={[
                  styles.goTrainText,
                  goDisabled && styles.goTrainOff,
                  // 快捷入口练完了：灰 + 删除线，让「这件事已经了结」一眼可见。
                  // 查看清单态不加线 —— 那是「还能进去看」，不是「已经结束」。
                  goDisabled && styles.goTrainDone,
                ]}
              >
                {goLabel}
              </Text>
            </TouchableOpacity>
          )}
        </View>
      </View>
      <ScheduleStatusPill
        label={kindLabel}
        state={state}
        onPress={isRest ? undefined : onToggle}
      />
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  capsule: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: C.white,
    borderWidth: 1, borderColor: C.line,
    borderRadius: 999,
    paddingVertical: 13, paddingHorizontal: 16,
    marginBottom: 10,
  },
  dot: { width: 9, height: 9, borderRadius: 5, marginRight: 12 },
  body: { flex: 1 },
  title: { fontSize: 13, fontWeight: '500', color: C.text },
  // 已完成：标题删除线 + 转灰（完成态三重信号之一）
  titleDone: { textDecorationLine: 'line-through', color: C.gray },
  metaRow: { flexDirection: 'row', alignItems: 'center', marginTop: 3 },
  time: { fontSize: 11, color: C.sub },
  goTrain: { marginLeft: 10 },
  goTrainText: { fontSize: 12, color: C.primary, fontWeight: '500' },
  /** 不可训练：转灰，但保留位置 —— 版式不因为类型不同而跳动 */
  goTrainOff: { color: '#C2C8D2' },
  /** 已完成：再加删除线，和灰字一起表达「这个入口已经用不上了」 */
  goTrainDone: { textDecorationLine: 'line-through' },
});

// 列表里可能有几十条，memo 让没变化的那几条跳过重渲染
export default memo(ScheduleCapsule);
