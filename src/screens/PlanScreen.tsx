/**
 * 基础规划页（1.0 主线 · 规划功能的第一版）。
 *
 * 页面分两半：
 *   上半 —— 7 天模板，可以自由改（增删项目、改时长/组数、整天改成休息）
 *   下半 —— 排程范围（一周 / 一个月 / 一年）+ 一键安排到日历
 *
 * 为什么模板要可编辑：基础模板是「任何人都能做完」的下限，不是标准答案。
 * 有人 30 秒 × 6 组还嫌轻，有人第一次只能做 3 组 —— 让他在同一条时间轴上
 * 自己加一档，比给他一个「初级/中级/高级」的分级更省事，也更不容易选错。
 *
 * 编辑即保存（App 层 debounce 落盘），没有「保存」按钮：
 * 用户离开页面时不该还需要记得按什么。唯一会问他的是「恢复默认」。
 */
import React, { memo, useCallback, useMemo, useState } from 'react';
import {
  Alert, Modal, ScrollView, StyleSheet, Text, TouchableOpacity, View,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { C } from '../theme';
import {
  DEFAULT_PLAN, PLAN_SPANS, PLAN_START, TARGET_MAX, TARGET_MIN, TARGET_STEP,
  estimateItemMinutes, estimateMinutes, makePlanItem, planDateWord, planRange, planStartKey, planStartWord,
  planWeeklyStats, spellTarget,
  type PlanDay, type PlanItem, type PlanSpan,
} from '../plan';

type Props = {
  plan: PlanDay[];
  /** 任何编辑都立刻回传（App 层负责落盘）；不做本地草稿，免得两处状态打架 */
  onChange: (days: PlanDay[]) => void;
  /** 排到日历。返回条数，页面用它做一句反馈 */
  onArrange: (span: PlanSpan) => { added: number; skipped: number };
  onBack: () => void;
};

/** 编辑中的位置：第几天 + 第几项 */
type Editing = { day: number; item: number } | null;

/** 组数 / 休息也走同一套步进器 */
const SETS_MAX = 20;
const REST_MAX = 300;
const REST_STEP = 15;

function PlanScreen({ plan, onChange, onArrange, onBack }: Props) {
  const [editing, setEditing] = useState<Editing>(null);
  const [span, setSpan] = useState<PlanSpan>('week');

  const week = useMemo(() => planWeeklyStats(plan), [plan]);
  const spanMeta = PLAN_SPANS.find((s) => s.key === span) ?? PLAN_SPANS[0];
  // 已过 19:30 就顺延到明天，和 App 里实际排程的起点用同一个判断
  const startWord = planStartWord();
  const range = useMemo(() => planRange(planStartKey(), span), [span]);
  /* 这批里会有多少个训练日：7 天一循环，按整周数乘一下就行 */
  const trainTimes = Math.round((week.trainDays / 7) * spanMeta.days);

  /** 改一整天：rest 切换、items 增删都走这里 */
  const patchDay = useCallback((idx: number, next: Partial<PlanDay>) => {
    onChange(plan.map((d, i) => (i === idx ? { ...d, ...next } : d)));
  }, [plan, onChange]);

  const patchItem = useCallback((di: number, ii: number, next: Partial<PlanItem>) => {
    const day = plan[di];
    if (!day) return;
    const items = day.items.map((it, i) => (i === ii ? { ...it, ...next } : it));
    patchDay(di, { items });
  }, [plan, patchDay]);

  const addItem = useCallback((di: number, mode: 'timer' | 'count') => {
    const day = plan[di];
    if (!day) return;
    const item = makePlanItem(mode);
    patchDay(di, { rest: false, items: [...day.items, item] });
    setEditing({ day: di, item: day.items.length });
  }, [plan, patchDay]);

  const removeItem = useCallback((di: number, ii: number) => {
    const day = plan[di];
    if (!day) return;
    const items = day.items.filter((_, i) => i !== ii);
    // 最后一项删掉就自动变成休息日 —— 留一个「0 项的训练日」在日历上等于空白
    patchDay(di, { items, rest: items.length === 0 });
    setEditing(null);
  }, [plan, patchDay]);

  const toggleRest = useCallback((di: number) => {
    const day = plan[di];
    if (!day) return;
    if (day.rest) {
      // 改成训练：给一项默认的定时跳，用户可以直接开始改，不用先点「加一项」
      patchDay(di, { rest: false, items: [makePlanItem('timer')] });
      return;
    }
    patchDay(di, { rest: true, items: [] });
  }, [plan, patchDay]);

  /* 排程成功会直接切回日历、并弹一句提示，所以这里不用再维护一份文案 */
  const submit = useCallback(() => { onArrange(span); }, [onArrange, span]);

  const cur = editing ? plan[editing.day]?.items[editing.item] : undefined;

  return (
    <View style={styles.screen}>
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.back}
          activeOpacity={0.7}
          onPress={onBack}
          accessibilityRole="button"
          accessibilityLabel="返回"
        >
          <Ionicons name="chevron-back" size={24} color={C.text} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>基础规划</Text>
        <TouchableOpacity
          style={styles.resetBtn}
          activeOpacity={0.7}
          onPress={() => {
            Alert.alert(
              '恢复默认规划？',
              '会把 7 天全部还原成初始的 4 练 3 休，你改过的内容会被覆盖。已经排进日历的日程不受影响。',
              [
                { text: '取消', style: 'cancel' },
                {
                  text: '恢复',
                  style: 'destructive',
                  onPress: () => onChange(DEFAULT_PLAN.map((d) => ({ ...d, items: d.items.map((it) => ({ ...it })) }))),
                },
              ],
            );
          }}
          accessibilityRole="button"
          accessibilityLabel="恢复默认规划"
        >
          <Ionicons name="refresh-outline" size={14} color={C.primary} />
          <Text style={styles.resetText}>恢复默认</Text>
        </TouchableOpacity>
      </View>

      {/* ============ 上半：7 天模板 ============ */}
      <ScrollView
        style={styles.list}
        contentContainerStyle={styles.listBody}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.weekCard}>
          <Text style={styles.weekNum}>{week.trainDays} 练 {7 - week.trainDays} 休</Text>
          <Text style={styles.weekNote}>
            每周约 {week.minutes} 分钟 · {week.jumps} 个 · 每天 {PLAN_START} 开始
          </Text>
        </View>

        {plan.map((d, di) => (
          <View key={d.day} style={styles.dayCard}>
            <View style={styles.dayTop}>
              <Text style={styles.dayNum}>第 {d.day} 天</Text>
              <View style={[styles.typePill, d.rest ? styles.pillRest : styles.pillTrain]}>
                <Text style={[styles.typeText, d.rest ? styles.typeTextRest : styles.typeTextTrain]}>
                  {d.rest ? '休息' : `${d.items.length} 项 · ${estimateMinutes(d)} 分钟`}
                </Text>
              </View>
              <TouchableOpacity
                style={styles.switchBtn}
                activeOpacity={0.7}
                onPress={() => toggleRest(di)}
                accessibilityRole="button"
                accessibilityLabel={d.rest ? `第 ${d.day} 天改成训练日` : `第 ${d.day} 天改成休息日`}
              >
                <Text style={styles.switchText}>{d.rest ? '改成训练' : '改成休息'}</Text>
              </TouchableOpacity>
            </View>

            {d.rest ? (
              <Text style={styles.restHint}>这天不安排训练，恢复也是计划的一部分</Text>
            ) : (
              <>
                {d.items.map((it, ii) => (
                  <TouchableOpacity
                    key={it.id}
                    style={styles.itemRow}
                    activeOpacity={0.75}
                    onPress={() => setEditing({ day: di, item: ii })}
                    accessibilityRole="button"
                    accessibilityLabel={`编辑${it.ropeMode === 'timer' ? '定时跳' : '定数跳'} ${spellTarget(it)}`}
                  >
                    <View style={styles.itemDot} />
                    <View style={styles.itemText}>
                      <Text style={styles.itemTitle}>
                        {it.ropeMode === 'timer' ? '定时跳' : '定数跳'} {spellTarget(it)}
                      </Text>
                      <Text style={styles.itemSub}>
                        {it.sets} 组{it.restSec > 0 ? ` · 组间歇 ${it.restSec} 秒` : ' · 不歇'}
                      </Text>
                    </View>
                    <Ionicons name="chevron-forward" size={14} color="#C2C9D6" />
                  </TouchableOpacity>
                ))}

                <View style={styles.addRow}>
                  <TouchableOpacity
                    style={styles.addChip}
                    activeOpacity={0.75}
                    onPress={() => addItem(di, 'timer')}
                    accessibilityRole="button"
                    accessibilityLabel="加一项定时跳"
                  >
                    <Ionicons name="add" size={12} color={C.primary} />
                    <Text style={styles.addText}>定时跳</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.addChip}
                    activeOpacity={0.75}
                    onPress={() => addItem(di, 'count')}
                    accessibilityRole="button"
                    accessibilityLabel="加一项定数跳"
                  >
                    <Ionicons name="add" size={12} color={C.primary} />
                    <Text style={styles.addText}>定数跳</Text>
                  </TouchableOpacity>
                </View>
              </>
            )}
          </View>
        ))}
      </ScrollView>

      {/* ============ 下半：排程范围 + 一键安排 ============ */}
      <View style={styles.footer}>
        <View style={styles.segRow}>
          {PLAN_SPANS.map((s) => {
            const on = s.key === span;
            return (
              <TouchableOpacity
                key={s.key}
                style={[styles.seg, on ? styles.segOn : null]}
                activeOpacity={0.8}
                onPress={() => setSpan(s.key)}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                accessibilityLabel={`排${s.label}`}
              >
                <Text style={[styles.segText, on ? styles.segTextOn : null]}>{s.label}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <View style={styles.rangeRow}>
          <Text style={styles.rangeText}>
            {startWord}起 {spanMeta.word} · {planDateWord(range.from)} – {planDateWord(range.to)}
          </Text>
          <Text style={styles.rangeSub}>训练 {trainTimes} 次 · 已有安排的日子跳过</Text>
        </View>

        <TouchableOpacity
          style={styles.arrangeBtn}
          activeOpacity={0.88}
          onPress={submit}
          accessibilityRole="button"
          accessibilityLabel={`把${spanMeta.label}的规划安排到日历`}
        >
          <Ionicons name="calendar-outline" size={17} color={C.white} />
          <Text style={styles.arrangeText}>安排到日历</Text>
        </TouchableOpacity>

        <Text style={styles.tipText}>按我的水平定制 · 正在调研，随后开放</Text>
      </View>

      {/* ============ 单项编辑 ============ */}
      <Modal
        visible={!!cur}
        transparent
        animationType="fade"
        onRequestClose={() => setEditing(null)}
      >
        <View style={styles.mask}>
          <View style={styles.sheet}>
            <Text style={styles.sheetTitle}>
              {cur?.ropeMode === 'count' ? '定数跳' : '定时跳'}
            </Text>
            <Text style={styles.sheetSub}>
              {editing ? `第 ${editing.day + 1} 天` : ''} · 并脚跳
            </Text>

            {cur ? (
              <>
                <Stepper
                  label={cur.ropeMode === 'timer' ? '每次时长' : '每次个数'}
                  value={spellTarget(cur)}
                  onDec={() => patchItem(editing!.day, editing!.item, {
                    target: Math.max(
                      TARGET_MIN[cur.ropeMode],
                      cur.target - TARGET_STEP[cur.ropeMode],
                    ),
                  })}
                  onInc={() => patchItem(editing!.day, editing!.item, {
                    target: Math.min(
                      TARGET_MAX[cur.ropeMode],
                      cur.target + TARGET_STEP[cur.ropeMode],
                    ),
                  })}
                />

                <Stepper
                  label="组数"
                  value={`${cur.sets} 组`}
                  onDec={() => patchItem(editing!.day, editing!.item, { sets: Math.max(1, cur.sets - 1) })}
                  onInc={() => patchItem(editing!.day, editing!.item, { sets: Math.min(SETS_MAX, cur.sets + 1) })}
                />

                <Stepper
                  label="组间休息"
                  value={cur.restSec > 0 ? `${cur.restSec} 秒` : '不歇'}
                  onDec={() => patchItem(editing!.day, editing!.item, { restSec: Math.max(0, cur.restSec - REST_STEP) })}
                  onInc={() => patchItem(editing!.day, editing!.item, { restSec: Math.min(REST_MAX, cur.restSec + REST_STEP) })}
                />

                <Text style={styles.sheetHint}>
                  这一项约 {estimateItemMinutes(cur)} 分钟（含组间歇）
                </Text>
              </>
            ) : null}

            <TouchableOpacity
              style={styles.delBtn}
              activeOpacity={0.7}
              onPress={() => (editing ? removeItem(editing.day, editing.item) : null)}
              accessibilityRole="button"
              accessibilityLabel="删除这一项"
            >
              <Ionicons name="trash-outline" size={14} color={C.danger} />
              <Text style={styles.delText}>删除这一项</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.doneBtn}
              activeOpacity={0.86}
              onPress={() => setEditing(null)}
            >
              <Text style={styles.doneText}>完成</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}

/** 一行「标签 + − 值 +」：所有可调数字都用它，避免每处写一套加减按钮 */
function Stepper({ label, value, onDec, onInc }: {
  label: string;
  value: string;
  onDec: () => void;
  onInc: () => void;
}) {
  return (
    <View style={styles.stepRow}>
      <Text style={styles.stepLabel}>{label}</Text>
      <View style={styles.stepCtrl}>
        <TouchableOpacity
          style={styles.stepBtn}
          activeOpacity={0.7}
          onPress={onDec}
          accessibilityRole="button"
          accessibilityLabel={`减少${label}`}
        >
          <Text style={styles.stepSign}>−</Text>
        </TouchableOpacity>
        <Text style={styles.stepValue}>{value}</Text>
        <TouchableOpacity
          style={styles.stepBtn}
          activeOpacity={0.7}
          onPress={onInc}
          accessibilityRole="button"
          accessibilityLabel={`增加${label}`}
        >
          <Text style={styles.stepSign}>+</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.bg },

  header: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    paddingHorizontal: 14, paddingTop: 4, paddingBottom: 8,
  },
  back: { width: 30, height: 30, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { fontSize: 26, fontWeight: '800', color: C.text, letterSpacing: -0.3 },
  resetBtn: {
    marginLeft: 'auto', flexDirection: 'row', alignItems: 'center', gap: 3,
    height: 28, paddingHorizontal: 10, borderRadius: 14, backgroundColor: C.cardSoft,
  },
  resetText: { fontSize: 10.5, fontWeight: '700', color: C.primary },

  /* 上半：可滚动模板区，占满剩余高度（约半屏以上），下半固定 */
  list: { flex: 1 },
  listBody: { paddingHorizontal: 18, paddingTop: 2, paddingBottom: 16 },

  weekCard: {
    borderRadius: 18, backgroundColor: '#F2F6FE',
    paddingVertical: 12, paddingHorizontal: 15, marginBottom: 12,
  },
  weekNum: { fontSize: 16, fontWeight: '800', color: '#173F80' },
  weekNote: { fontSize: 10, color: C.sub, marginTop: 4, lineHeight: 14 },

  dayCard: {
    borderRadius: 18, backgroundColor: '#FFFFFF',
    borderWidth: 1, borderColor: C.line,
    paddingVertical: 12, paddingHorizontal: 14, marginBottom: 10,
  },
  dayTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dayNum: { fontSize: 13, fontWeight: '800', color: C.text },
  typePill: { height: 21, borderRadius: 11, paddingHorizontal: 9, justifyContent: 'center' },
  pillTrain: { backgroundColor: '#E8F3ED' },
  pillRest: { backgroundColor: '#EFF2F5' },
  typeText: { fontSize: 9.5, fontWeight: '700' },
  typeTextTrain: { color: '#16794A' },
  typeTextRest: { color: '#77869A' },
  switchBtn: { marginLeft: 'auto', paddingVertical: 4, paddingLeft: 8 },
  switchText: { fontSize: 10, fontWeight: '700', color: C.primary },

  restHint: { fontSize: 10.5, color: C.gray, marginTop: 8 },

  itemRow: {
    flexDirection: 'row', alignItems: 'center', gap: 9,
    marginTop: 10, paddingVertical: 2,
  },
  itemDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: C.typeDot.train },
  itemText: { flex: 1 },
  itemTitle: { fontSize: 12.5, fontWeight: '700', color: C.text },
  itemSub: { fontSize: 10, color: C.sub, marginTop: 2 },

  addRow: { flexDirection: 'row', gap: 8, marginTop: 12 },
  addChip: {
    flexDirection: 'row', alignItems: 'center', gap: 2,
    height: 26, paddingHorizontal: 10, borderRadius: 13,
    backgroundColor: C.cardSoft,
  },
  addText: { fontSize: 10, fontWeight: '700', color: C.primary },

  /* 下半：固定的排程区，不跟着上面的模板滚 */
  footer: {
    paddingHorizontal: 20, paddingTop: 12, paddingBottom: 14,
    borderTopWidth: 1, borderTopColor: C.line,
    backgroundColor: C.bg,
  },
  segRow: {
    flexDirection: 'row', gap: 6, height: 36, borderRadius: 18,
    backgroundColor: C.soft, padding: 3,
  },
  seg: { flex: 1, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  segOn: { backgroundColor: C.white, boxShadow: '0 2px 6px rgba(32,36,49,0.08)' },
  segText: { fontSize: 11.5, fontWeight: '700', color: C.gray },
  segTextOn: { color: C.primary },

  rangeRow: { marginTop: 10, alignItems: 'center' },
  rangeText: { fontSize: 10.5, fontWeight: '700', color: C.sub },
  rangeSub: { fontSize: 9.5, color: C.gray, marginTop: 2 },

  arrangeBtn: {
    marginTop: 10, height: 50, borderRadius: 25,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7,
    backgroundColor: C.primary,
    boxShadow: '0 7px 18px rgba(91, 141, 239, 0.24)',
  },
  arrangeText: { fontSize: 14, fontWeight: '700', color: C.white },
  tipText: { fontSize: 9.5, color: C.gray, marginTop: 8, textAlign: 'center' },

  /* 编辑弹窗 */
  mask: {
    flex: 1, backgroundColor: 'rgba(18,24,38,0.42)',
    alignItems: 'center', justifyContent: 'center', paddingHorizontal: 26,
  },
  sheet: {
    width: '100%', borderRadius: 22, backgroundColor: C.white,
    paddingHorizontal: 18, paddingTop: 18, paddingBottom: 14,
  },
  sheetTitle: { fontSize: 16, fontWeight: '800', color: C.text },
  sheetSub: { fontSize: 10.5, color: C.sub, marginTop: 3, marginBottom: 14 },
  sheetHint: { fontSize: 9.5, color: C.gray, marginTop: 10 },

  stepRow: {
    flexDirection: 'row', alignItems: 'center',
    paddingVertical: 9, borderTopWidth: 1, borderTopColor: C.line,
  },
  stepLabel: { fontSize: 11.5, color: C.sub },
  stepCtrl: {
    marginLeft: 'auto', flexDirection: 'row', alignItems: 'center', gap: 10,
  },
  stepBtn: {
    width: 28, height: 28, borderRadius: 14,
    backgroundColor: C.cardSoft, alignItems: 'center', justifyContent: 'center',
  },
  stepSign: { fontSize: 16, lineHeight: 19, color: C.primary, fontWeight: '700' },
  stepValue: {
    minWidth: 66, textAlign: 'center',
    fontSize: 12.5, fontWeight: '700', color: C.text,
    fontVariant: ['tabular-nums'],
  },

  delBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4,
    height: 38, marginTop: 12, borderRadius: 19, backgroundColor: '#FDF1F0',
  },
  delText: { fontSize: 11.5, fontWeight: '700', color: C.danger },
  doneBtn: {
    height: 46, borderRadius: 23, marginTop: 8,
    alignItems: 'center', justifyContent: 'center', backgroundColor: C.primary,
  },
  doneText: { fontSize: 13.5, fontWeight: '700', color: C.white },
});

export default memo(PlanScreen);
