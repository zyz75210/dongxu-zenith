import React, { memo } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { C } from '../theme';
import { Schedule, ScheduleType } from '../data';
import { timeToMinutes } from '../utils/date';
import ScheduleStatusPill, { PillState } from './ScheduleStatusPill';

/** 类型中文名：tag 缺失时兜底 */
export const TYPE_NAME: Record<ScheduleType, string> = {
  rope: '跳绳', fitness: '体能', run: '跑步', rest: '休息',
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
  // 休息日是「计划内的不做事」：不需要勾完成，胶囊只作状态标识，不给点击暗示
  const isRest = item.type === 'rest';
  /*
   * 「去训练」能不能点：
   *   只有跳绳、而且训练内容是定时跳或定数跳时才真的能跳。
   *   体能 / 跑步 / 休息没有对应的计数页；花样跳和自由跳还没做，点了也没反应，
   *   所以统一显示成灰的、点不动 —— 比弹一个"功能开发中"更诚实，
   *   因为它本来就不该是这一刻的入口。
   */
  const canTrain = item.type === 'rope'
    && (item.ropeMode === undefined || item.ropeMode === 'timer' || item.ropeMode === 'count');

  /**
   * 今天、这条已经过了结束时间、但还没勾 → 「已过时」。
   *
   * 和历史的 overdue 分成两个状态：历史没练是覆水难收，红叉是对的；
   * 今天只是「这个时间点过去了」，还剩大半天可以补，用马卡龙黄提醒就够，
   * 用红叉说它失败太重了。
   *
   * 这里取的是渲染那一刻的时间：进来时算一次，页面放着不动不会自己变黄。
   * 但用户只要点一下、切个日期、勾一条，就会重算 —— 没必要为它挂一个秒级定时器。
   */
  const nowMinutes = (() => {
    const d = new Date();
    return d.getHours() * 60 + d.getMinutes();
  })();
  const isToday = item.date === todayKey;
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
   * 「去训练」什么时候关掉：
   *   1) 本来就不能练（体能/跑步/花样跳/自由跳）；
   *   2) 已经勾完了 —— 练过了还摆一个「去训练」，等于让用户再练一遍。
   * 两种情况都变灰，已完成的再加一道删除线，让「这条路已经走完」一眼可见。
   */
  const goDisabled = !canTrain || !!item.completed;

  return (
    <TouchableOpacity style={styles.capsule} activeOpacity={0.75} onPress={onPress}>
      <View style={[styles.dot, { backgroundColor: C.typeDot[item.type] }]} />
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
                  // 已完成额外加删除线：灰是「点不动」，划掉才是「这件事已经了结」
                  item.completed && styles.goTrainDone,
                ]}
              >
                去训练 ›
              </Text>
            </TouchableOpacity>
          )}
        </View>
      </View>
      <ScheduleStatusPill
        label={isRest ? '休息日' : (item.completed ? '已完成' : (item.tag || TYPE_NAME[item.type]))}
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
