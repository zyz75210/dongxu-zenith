import React, { memo, useMemo, useState } from 'react';
import {
  Alert, ScrollView, StyleSheet, Text, TouchableOpacity, View,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { C, WEEK_DAYS } from '../theme';
import {
  Schedule, TrainingItem, canTrainItem, describeItem, hasAnySetDone, isItemDone,
  itemProgress, itemSetText, normalizeScheduleType, resolveItems,
} from '../data';
import { dateKeyOf, isFinished, parseDateKey, timeToMinutes, weekdayIndex } from '../utils/date';
import CompletionButton, { CompletionState } from '../components/CompletionButton';

type Props = {
  item: Schedule;
  onBack: () => void;
  onEdit: (item: Schedule) => void;
  onDelete: (id: string) => void;
  /** 删除整串重复日程（seriesId 相同的全部） */
  onDeleteSeries: (seriesId: string) => void;
  /** 点圆形完成按钮：全部项标记完成 / 全部撤销 */
  onToggleComplete: (id: string) => void;
  /** 点某一项的「去训练 / 再加一组」 */
  onStartItem?: (item: Schedule, target: TrainingItem) => void;
  /** 长按已完成项：撤销一组（减到 0 回到未开始） */
  onUndoSet?: (item: Schedule, itemId: string) => void;
  /**
   * 那天有没有有效训练记录。
   * 有的话，历史日期上部分完成不再显示红色「超时」，按「还能补齐」处理 ——
   * 不然会出现「副文案说已练 1/2 项、按钮却是红色感叹号」的自相矛盾。
   */
  trained?: boolean;
};

/** 类型名：日程只有两类，具体练什么看下面的清单 */
const typeName: Record<string, string> = {
  train: '训练', rest: '休息',
  // 旧数据里可能还是这四种，保留映射免得显示成「其他」
  rope: '跳绳', fitness: '体能', run: '跑步',
};

/** 重复频率的中文说法：删除确认里要说清楚"这一串是每天还是每周" */
const repeatName: Record<string, string> = {
  daily: '每天', weekly: '每周', monthly: '每月',
};

/**
 * 日程详情 = 训练清单页。
 *
 * 一条日程现在装的是一个时段 + N 个训练项，所以这一页的主角是清单，
 * 不是元信息（时间、类型、备注都收进底部可展开的「详情」里）。
 *
 * 每行自带入口，不设「只能按顺序练」的限制：真实训练里临时跳项、
 * 回头补一项都很常见，硬按顺序反而要用户绕路。
 */
function DetailScreen({
  item, onBack, onEdit, onDelete, onDeleteSeries, onToggleComplete,
  onStartItem, onUndoSet, trained,
}: Props) {
  /** 详情折叠：默认收起，让清单占满首屏 */
  const [openDetail, setOpenDetail] = useState(false);

  /**
   * 删除前先分清两种情况：
   * - 普通日程 → 原来的二次确认
   * - 重复日程 → 必须问「删整串还是只删这一天」，否则「每天重复」的人删一次会以为全清了，
   *   或者只想跳过今天却把一整年都删掉。两种误会都很难挽回。
   */
  const remove = () => {
    const seriesId = item.seriesId;
    if (!seriesId || !item.repeat) {
      Alert.alert('删除日程', `确定删除「${item.title}」吗？`, [
        { text: '取消', style: 'cancel' },
        { text: '删除', style: 'destructive', onPress: () => onDelete(item.id) },
      ]);
      return;
    }
    Alert.alert(
      '这是重复日程',
      `「${item.title}」是${repeatName[item.repeat]}重复的。要删除整串，还是只删这一天？`,
      [
        { text: '删除全部', style: 'destructive', onPress: () => onDeleteSeries(seriesId) },
        { text: '只删这一天', style: 'destructive', onPress: () => onDelete(item.id) },
        { text: '取消', style: 'cancel' },
      ],
    );
  };

  const d = parseDateKey(item.date);
  const dateText = `${d.y}年${d.m + 1}月${d.d}日 星期${
    WEEK_DAYS[weekdayIndex(new Date(d.y, d.m, d.d))]
  }`;

  const mins = Math.max(0, timeToMinutes(item.end) - timeToMinutes(item.start));
  const durText = mins === 0
    ? ''
    : mins >= 60
      ? `${Math.floor(mins / 60)} 小时${mins % 60 ? ` ${mins % 60} 分钟` : ''}`
      : `${mins} 分钟`;

  const isRest = normalizeScheduleType(item.type) === 'rest';
  const items = useMemo(() => resolveItems(item), [item]);
  const progress = itemProgress(items);
  /** 当前该练哪项：第一个没练满的。全部练完则不高亮任何一行 */
  const currentIdx = items.findIndex((it) => !isItemDone(it));

  const todayKey = dateKeyOf(new Date());
  /*
   * 未来的计划：可以看、可以改，但不给开练。
   * 提前把明天的训练做掉、还把明天的进度记成完成，等于骗自己 ——
   * 想自由练有训练页的「开始」，不必借一个未来的计划。
   */
  const isFuture = item.date > todayKey;
  // 休息日不需要勾选，日期到了就算完成 —— 统一走 isFinished
  // 「做了一部分」不按超时处理：已经动过就不该给红色感叹号，那会把做过的事抹掉
  const partial = !isRest && !item.completed
    && (progress.done > 0 || hasAnySetDone(items) || !!trained);
  const state: CompletionState = isFinished(item, todayKey)
    ? 'done'
    : partial
      ? 'pending'
      : item.date < todayKey
        ? 'overdue'
        : 'pending';

  const doneText = isRest
    ? (state === 'done' ? '休息日 · 已记入打卡' : '休息日 · 到了那天自动记入')
    : progress.allDone
      ? '全部完成 · 再点一次可撤销'
      : progress.done > 0
        ? `已练 ${progress.done}/${progress.total} 项 · 点右边可一键全部完成`
        : state === 'overdue'
          ? '已超时未完成 · 点击补记'
          : '点击标记为已完成';

  return (
    <View style={styles.root}>
      <ScrollView
        style={styles.screen}
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
      >
        {/* 顶部 */}
        <View style={styles.header}>
          <TouchableOpacity
            style={styles.circle}
            onPress={onBack}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel="返回"
          >
            <Ionicons name="chevron-back-outline" size={18} color={C.text} />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>训练清单</Text>
          <TouchableOpacity
            style={styles.circle}
            onPress={() => onEdit(item)}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel="编辑日程"
          >
            <Ionicons name="create-outline" size={17} color={C.text} />
          </TouchableOpacity>
        </View>

        {/* 主卡片：这条日程是什么、什么时候 */}
        <View style={styles.hero}>
          <View style={styles.heroTag}>
            <View style={[styles.heroDot, { backgroundColor: C.typeDot[normalizeScheduleType(item.type)] }]} />
            <Text style={[styles.heroTagText, { color: C.typeDot[normalizeScheduleType(item.type)] }]}>
              {typeName[normalizeScheduleType(item.type)]}
            </Text>
          </View>
          <Text style={styles.heroTitle}>{item.title}</Text>
          <View style={styles.heroTimeRow}>
            <Ionicons name="time-outline" size={13} color={C.gray} />
            <Text style={styles.heroTime}>
              {dateText} · {item.start} - {item.end}{durText ? `（${durText}）` : ''}
            </Text>
          </View>
        </View>

        {isRest ? (
          <View style={styles.restCard}>
            <View style={styles.restIcon}>
              <Ionicons name="moon" size={20} color={C.typeDot.rest} />
            </View>
            <View style={styles.restTexts}>
              <Text style={styles.restTitle}>今天是休息日</Text>
              <Text style={styles.restSub}>不用练，也不影响连续记录</Text>
            </View>
          </View>
        ) : (
          <>
            {/* 清单头：说清楚有几项、练完了几项 */}
            <View style={styles.sectionHead}>
              <Text style={styles.sectionTitle}>训练清单</Text>
              <Text style={styles.sectionCount}>
                {progress.total} 项 · 已完成 {progress.done} 项
              </Text>
            </View>

            <View style={styles.listCard}>
              {items.map((it, i) => {
                const doneNow = isItemDone(it);
                const isCurrent = i === currentIdx;
                const trainable = canTrainItem(it);
                return (
                  <View key={it.id}>
                    <View style={[styles.row, isCurrent && styles.rowCurrent]}>
                      {/* 左侧色条：只标「当前该练这项」，是引导不是限制 */}
                      {isCurrent && <View style={styles.rowBar} />}

                      <View style={styles.rowMain}>
                        <View style={styles.rowTop}>
                          <View style={[styles.indexBox, doneNow && styles.indexBoxDone]}>
                            {doneNow ? (
                              <Ionicons name="checkmark" size={11} color={C.white} />
                            ) : (
                              <Text style={styles.indexText}>{i + 1}</Text>
                            )}
                          </View>
                          <Text
                            style={[styles.rowTitle, doneNow && styles.rowTitleDone]}
                            numberOfLines={1}
                          >
                            {describeItem(it)}
                          </Text>
                        </View>
                        {itemSetText(it) ? (
                          <Text style={styles.rowSub}>{itemSetText(it)}</Text>
                        ) : null}
                      </View>

                      {/* 已完成的行不藏按钮：加练一组是常事，藏了就只能回去改计划 */}
                      {doneNow ? (
                        <TouchableOpacity
                          style={styles.againBtn}
                          activeOpacity={0.6}
                          disabled={!trainable || isFuture}
                          onPress={() => onStartItem?.(item, it)}
                          onLongPress={() => onUndoSet?.(item, it.id)}
                          hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
                        >
                          <Text
                            style={[
                              styles.againText,
                              (!trainable || isFuture) && styles.againTextOff,
                            ]}
                          >
                            {isFuture ? '到那天再练' : '再加一组'}
                          </Text>
                        </TouchableOpacity>
                      ) : (
                        <TouchableOpacity
                          style={[styles.trainBtn, (!trainable || isFuture) && styles.trainBtnOff]}
                          /*
                           * 不设 disabled：按钮灰着但还能点，点了给一句解释。
                           * 真正 disabled 的话点下去毫无反应，用户会以为界面卡了。
                           */
                          activeOpacity={trainable && !isFuture ? 0.85 : 0.6}
                          onPress={() => {
                            if (isFuture) {
                              Alert.alert(
                                '还没到那天',
                                `${d.m + 1} 月 ${d.d} 日的计划，到那天再练。想现在就跳，去训练页直接开始就行。`,
                              );
                              return;
                            }
                            if (!trainable) {
                              Alert.alert(
                                '暂时还不能在这里练',
                                `${describeItem(it)} 的训练页还在做，先把计划排好，做好就能直接开练。`,
                              );
                              return;
                            }
                            onStartItem?.(item, it);
                          }}
                        >
                          <Text
                            style={[
                              styles.trainText,
                              (!trainable || isFuture) && styles.trainTextOff,
                            ]}
                          >
                            {isFuture ? '到那天再练' : '去训练'}
                          </Text>
                        </TouchableOpacity>
                      )}
                    </View>
                    {i < items.length - 1 && <View style={styles.rowDivider} />}
                  </View>
                );
              })}
            </View>
          </>
        )}

        {/* 完成情况：整条日程的总开关，点一下全部完成 / 全部撤销 */}
        <View style={styles.doneCard}>
          <View style={styles.doneTexts}>
            <Text style={styles.doneTitle}>完成情况</Text>
            <Text style={[styles.doneSub, state === 'overdue' && !progress.allDone && styles.doneSubLate]}>
              {doneText}
            </Text>
          </View>
          <View style={styles.doneRight}>
            {/* 休息日不需要勾选：给一个静态的月亮标记，不给「可以点」的按钮 */}
            {isRest ? (
              <View style={styles.restMark}>
                <Ionicons name="moon" size={22} color={C.typeDot.rest} />
              </View>
            ) : (
              <CompletionButton state={state} onPress={() => onToggleComplete(item.id)} />
            )}
          </View>
        </View>

        {/* 详情：日期 / 重复 / 提醒 / 备注 / 视频位全部收进来，默认收起 */}
        <View style={styles.detailCard}>
          <TouchableOpacity
            style={styles.detailHead}
            activeOpacity={0.7}
            onPress={() => setOpenDetail((v) => !v)}
          >
            <Text style={styles.detailTitle}>详情</Text>
            <Ionicons
              name={openDetail ? 'chevron-up' : 'chevron-down'}
              size={15}
              color={C.gray}
            />
          </TouchableOpacity>

          {openDetail && (
            <View style={styles.detailBody}>
              <DetailRow icon="calendar-outline" label="日期" value={dateText} />
              <DetailRow
                icon="time-outline"
                label="时间"
                value={`${item.start} - ${item.end}${durText ? `（${durText}）` : ''}`}
              />
              {item.repeat && (
                <DetailRow
                  icon="repeat-outline"
                  label="重复"
                  value={`${repeatName[item.repeat]} · 一年内`}
                />
              )}
              <DetailRow
                icon="notifications-outline"
                label="提醒"
                value={item.remind ? '提前 15 分钟' : '不提醒'}
              />
              <View style={styles.detailNote}>
                <Text style={styles.detailNoteLabel}>备注</Text>
                <Text style={[styles.detailNoteText, !item.note && styles.detailNoteEmpty]}>
                  {item.note || '暂无备注'}
                </Text>
              </View>
              {/* 视频位：这一版占位，录制模块接进来后直接换成缩略图 */}
              <View style={styles.videoSlot}>
                <Ionicons name="videocam-outline" size={15} color={C.gray} />
                <Text style={styles.videoSlotText}>
                  视频功能开发中，接入后本次训练的录像会出现在这里
                </Text>
              </View>
            </View>
          )}
        </View>
      </ScrollView>

      {/* 底部按钮 */}
      <View style={styles.footer}>
        <TouchableOpacity style={styles.editBtn} onPress={() => onEdit(item)} activeOpacity={0.85}>
          <Ionicons name="create-outline" size={16} color={C.white} />
          <Text style={styles.editText}>编辑日程</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.deleteBtn} onPress={remove} activeOpacity={0.85}>
          <Ionicons name="trash-outline" size={16} color={C.none} />
          <Text style={styles.deleteText}>删除</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

/** 详情里的一行：图标 + 标签 + 值，右对齐 */
function DetailRow({
  icon, label, value,
}: { icon: string; label: string; value: string }) {
  return (
    <View style={styles.detailRow}>
      <Ionicons name={icon as any} size={14} color={C.gray} />
      <Text style={styles.detailRowLabel}>{label}</Text>
      <Text style={styles.detailRowValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  screen: { flex: 1, backgroundColor: C.bg },
  scroll: { paddingHorizontal: 20, paddingTop: 14, paddingBottom: 30 },

  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    marginBottom: 22,
  },
  circle: {
    width: 34, height: 34, borderRadius: 17,
    backgroundColor: C.soft, alignItems: 'center', justifyContent: 'center',
  },
  headerTitle: { fontSize: 16, fontWeight: '600', color: C.text },

  hero: {
    backgroundColor: C.soft, borderRadius: 16, padding: 18, marginBottom: 20,
  },
  heroTag: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    alignSelf: 'flex-start', backgroundColor: C.white,
    paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, marginBottom: 12,
  },
  heroDot: { width: 7, height: 7, borderRadius: 4 },
  heroTagText: { fontSize: 11, fontWeight: '500' },
  heroTitle: { fontSize: 20, fontWeight: '600', color: C.text, marginBottom: 10 },
  heroTimeRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  heroTime: { fontSize: 11, color: C.gray },

  // 清单头：标题在左、项数在右，和下面的卡片留 10 的呼吸
  sectionHead: {
    flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between',
    marginBottom: 10,
  },
  sectionTitle: { fontSize: 14, fontWeight: '600', color: C.text },
  sectionCount: { fontSize: 11.5, color: C.sub },

  /*
   * 清单卡片：白底 + 描边。页面底色也是白的，不描边就和页面糊成一片，
   * 看不出「这是一整块清单」。
   */
  listCard: {
    borderWidth: 1, borderColor: C.line, borderRadius: 14, overflow: 'hidden',
  },
  // 行：左色条占 3，内容从 15 开始，右侧按钮固定 34 高，上下各 13 → 行高 ≥ 60
  row: {
    flexDirection: 'row', alignItems: 'center',
    paddingLeft: 15, paddingRight: 12, paddingVertical: 13,
    backgroundColor: C.white,
  },
  rowCurrent: { backgroundColor: '#F4F8FF' },
  // 当前项的左色条：绝对定位，不参与布局，换项时不会把右边挤动 1px
  rowBar: {
    position: 'absolute', left: 0, top: 10, bottom: 10, width: 3,
    borderTopRightRadius: 3, borderBottomRightRadius: 3,
    backgroundColor: C.primary,
  },
  rowMain: { flex: 1, paddingRight: 10 },
  // 主行不设下边距：间距挂在副标题上，没有副标题时整行自然收紧（不留空档）
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  indexBox: {
    width: 18, height: 18, borderRadius: 9,
    backgroundColor: C.soft,
    alignItems: 'center', justifyContent: 'center',
  },
  indexBoxDone: { backgroundColor: C.typeDot.train },
  indexText: { fontSize: 10.5, fontWeight: '600', color: C.sub },
  rowTitle: { flex: 1, fontSize: 14.5, fontWeight: '600', color: C.text },
  rowTitleDone: { color: C.gray },
  // 左缩进 26 = 序号 18 + 间隙 8，让副标题和标题文字左边对齐成一条竖线
  rowSub: { fontSize: 11.5, color: C.sub, marginLeft: 26, marginTop: 5 },
  rowDivider: { height: 1, backgroundColor: C.line, marginLeft: 15 },

  // 未完成 · 可训练：主色实底小按钮，和首页胶囊的「去训练」同一套观感
  trainBtn: {
    height: 30, paddingHorizontal: 13, borderRadius: 15,
    backgroundColor: C.primary, alignItems: 'center', justifyContent: 'center',
  },
  trainBtnOff: { backgroundColor: '#F1F3F7' },
  trainText: { fontSize: 12, fontWeight: '600', color: C.white },
  trainTextOff: { color: '#C2C8D2' },
  // 已完成：纯文字，弱化，不抢「下一项该练什么」的注意力
  againBtn: { height: 30, paddingHorizontal: 4, justifyContent: 'center' },
  againText: { fontSize: 12, fontWeight: '600', color: C.primary },
  againTextOff: { color: '#C2C8D2' },

  // 休息日：一整块说明，不需要清单
  restCard: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    backgroundColor: C.soft, borderRadius: 14, padding: 16,
  },
  restIcon: {
    width: 38, height: 38, borderRadius: 12,
    backgroundColor: '#EFF3F5', alignItems: 'center', justifyContent: 'center',
  },
  restTexts: { flex: 1 },
  restTitle: { fontSize: 13.5, fontWeight: '600', color: C.text, marginBottom: 4 },
  restSub: { fontSize: 11.5, color: C.sub },

  // 完成情况卡片：左文字 + 右圆形按钮
  doneCard: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    borderWidth: 1, borderColor: C.line, borderRadius: 14,
    paddingLeft: 16, paddingRight: 14, paddingVertical: 12, marginTop: 16,
  },
  doneTexts: { flex: 1, paddingRight: 10 },
  doneRight: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  // 休息日替代完成按钮的静态标记：尺寸和 CompletionButton 的 46 圆对齐，布局不跳
  restMark: {
    width: 46, height: 46, borderRadius: 23,
    backgroundColor: '#EFF3F5', alignItems: 'center', justifyContent: 'center',
  },
  doneTitle: { fontSize: 13, color: C.text, fontWeight: '500', marginBottom: 5 },
  doneSub: { fontSize: 11, color: C.gray, lineHeight: 16 },
  doneSubLate: { color: C.danger },

  // 详情折叠
  detailCard: {
    borderWidth: 1, borderColor: C.line, borderRadius: 14,
    marginTop: 12, overflow: 'hidden',
  },
  detailHead: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    height: 46, paddingHorizontal: 16,
  },
  detailTitle: { fontSize: 13, fontWeight: '500', color: C.text },
  detailBody: { paddingHorizontal: 16, paddingBottom: 14 },
  detailRow: { flexDirection: 'row', alignItems: 'center', height: 34, gap: 8 },
  detailRowLabel: { fontSize: 12, color: C.gray },
  detailRowValue: { fontSize: 12, color: C.text, marginLeft: 'auto' },
  detailNote: { paddingTop: 8 },
  detailNoteLabel: { fontSize: 12, color: C.gray, marginBottom: 6 },
  detailNoteText: { fontSize: 12.5, color: C.text, lineHeight: 19 },
  detailNoteEmpty: { color: C.gray },
  videoSlot: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    paddingHorizontal: 12, paddingVertical: 12, borderRadius: 10,
    backgroundColor: C.soft, marginTop: 12,
  },
  videoSlotText: { flex: 1, fontSize: 11, color: C.gray, lineHeight: 16 },

  footer: {
    flexDirection: 'row', gap: 10,
    paddingHorizontal: 20, paddingBottom: 20, paddingTop: 10,
    borderTopWidth: 1, borderTopColor: C.line,
  },
  editBtn: {
    flex: 2, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    backgroundColor: C.primary, borderRadius: 12, paddingVertical: 14,
  },
  editText: { color: C.white, fontSize: 14, fontWeight: '600' },
  deleteBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    borderWidth: 1, borderColor: '#F0C4C4', borderRadius: 12, paddingVertical: 14,
  },
  deleteText: { color: C.none, fontSize: 14, fontWeight: '500' },
});

// 父级每次重渲染都会重建元素，memo 让本页在 props 没变时跳过重渲染
export default memo(DetailScreen);
