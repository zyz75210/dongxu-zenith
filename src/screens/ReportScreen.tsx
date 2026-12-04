import React, { memo, useEffect, useMemo, useState } from 'react';
import { AppState, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import Svg, { Circle } from 'react-native-svg';
import { C } from '../theme';
import { Schedule, ScheduleType, normalizeScheduleType } from '../data';
import { TYPE_NAME } from '../components/ScheduleCapsule';
import { dateKeyOf, parseDateKey } from '../utils/date';
import { executionInRange, weekRangeOf } from '../growth';

const pad2 = (n: number) => (n < 10 ? `0${n}` : `${n}`);

/** 类型展示的兜底顺序：数量相同的时候按这个排 */
// 日程只有两类。旧数据里的 rope/fitness/run 在计数时归一化成 train（见下）
const TYPES: ScheduleType[] = ['train', 'rest'];

// 环形进度：外径正好 RING，线宽全部落在里面，不会超出画布
const RING = 126;
const R = 55;
const STROKE = 12;
const CIRC = 2 * Math.PI * R;

const NO_DAYS = new Set<string>();

/** 统计口径：一周 / 一个月。默认一周 —— 见下方注释 */
type Scope = 'week' | 'month';

type Props = {
  schedules: Schedule[];
  /** 有效训练记录日期（和首页火焰、积累页同一份），周/月「训练天数」用它 */
  trainedDays?: Set<string>;
  /** 每次进入都把周期重置到「该看的那一段」 */
  visible: boolean;
  /**
   * 从首页进来时带上首页选中的那天。
   * 首页数据条写「本周 3/5」，点进来必须落在同一周，否则两个数字对不上。
   */
  initialDate?: { y: number; m: number; d: number };
  onBack: () => void;
};

/**
 * 数据报告 —— 先看本周，再按月回看。
 *
 * ## 为什么默认是「周」而不是「月」
 * 月度口径有两个硬伤，都是从用户那边反馈回来的：
 *   1. 一个月的计划一多，前几天的成绩会被整月分母稀释到个位数，
 *      「完成率 8%」不是结论，只是日历走了多远；
 *   2. 报告页一个月一个数，和积累页的「本周执行」永远对不上，
 *      同一份数据两处两个答案，用户只会怀疑数据错了。
 * 所以这一页改成以周为主，默认周期就是「本周」，执行率和积累页共用
 * `executionInRange`（按组算），两页必然说同一个数；月视图留在底部那颗
 * 「本月度报告」按钮里，需要回看整月时再进去。
 *
 * ## 为什么完成率按「组」算
 * 一条日程里两项、每项 3 组，做了 1 项 2 组 —— 按条算完成率是 0，
 * 按项算是 50%，按组算是 33%。只有按组才能回答「计划里每一组我都做了吗」，
 * 而且用户能对着清单直接数出来，不用换算。
 *
 * 分子分母都只取「已经到期」的部分：周三不该被周四的计划扣分。
 */
function ReportScreen({
  schedules, trainedDays = NO_DAYS, visible, initialDate, onBack,
}: Props) {
  /*
   * 和首页一样：「今天」不能冻结在挂载那一刻。
   * 夜里打开报告页、过了零点还按昨天算区间，本周/本月的边界就错一天。
   * 每分钟 + 回到前台各查一次，同一天内返回原对象不触发重渲染。
   */
  const [today, setToday] = useState(() => new Date());
  useEffect(() => {
    const sync = () => {
      const now = new Date();
      setToday((prev) => (dateKeyOf(prev) === dateKeyOf(now) ? prev : now));
    };
    const timer = setInterval(sync, 60 * 1000);
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active') sync();
    });
    return () => { clearInterval(timer); sub.remove(); };
  }, []);
  const todayKey = dateKeyOf(today);

  const [scope, setScope] = useState<Scope>('week');
  /** 当前看的那一段里的某一天；翻周挪 7 天，翻月挪 1 个月 */
  const [anchor, setAnchor] = useState(() => ({
    y: today.getFullYear(), m: today.getMonth(), d: today.getDate(),
  }));

  /**
   * 每次重新进入，都回到「本周 + 进来时该看的那一天」。
   *
   * 依赖只写 y/m/d 三个数字，不写 initialDate 这个对象：
   * 对象每次渲染都是新的引用，会让人翻到上周后被悄悄弹回来。
   */
  useEffect(() => {
    if (!visible) return;
    setScope('week');
    setAnchor(
      initialDate
        ? { y: initialDate.y, m: initialDate.m, d: initialDate.d }
        : { y: today.getFullYear(), m: today.getMonth(), d: today.getDate() },
    );
  }, [visible, today, initialDate?.y, initialDate?.m, initialDate?.d]);

  const anchorDate = useMemo(() => new Date(anchor.y, anchor.m, anchor.d), [anchor]);
  const week = useMemo(() => weekRangeOf(anchorDate), [anchorDate]);

  const monthStart = dateKeyOf(new Date(anchor.y, anchor.m, 1));
  const monthEnd = dateKeyOf(new Date(anchor.y, anchor.m + 1, 0));

  const startKey = scope === 'week' ? week.startKey : monthStart;
  const rawEndKey = scope === 'week' ? week.endKey : monthEnd;
  /*
   * 两个区间口径不同，这是故意的：
   *
   *   week  → **整周**（周一到周日）。本周排了几次训练就该有几次分母，
   *           周六看「本周」不会因为周日还没到而少算一次。
   *           整周都在未来时把区间收成一个点，得到 0 而不是负数。
   *   month → 只算到今天。月度报告的分母是一整个月的计划，
   *           月初把它全算进去，完成率会被未来三周稀释成个位数 ——
   *           那正是这轮之前被吐槽的「完成率被稀释」。
   */
  const endKey = scope === 'week'
    ? (startKey > todayKey ? startKey : rawEndKey)
    : (rawEndKey > todayKey ? (startKey > todayKey ? startKey : todayKey) : rawEndKey);

  const exec = useMemo(
    () => executionInRange(schedules, trainedDays, startKey, endKey),
    [schedules, trainedDays, startKey, endKey],
  );

  const rows = useMemo(
    () => schedules.filter((s) => s.date >= startKey && s.date <= endKey),
    [schedules, startKey, endKey],
  );

  const byType = useMemo(() => {
    // 一次遍历把数量数出来，避免每类各扫一遍列表。
    // 旧数据里 type 还是 rope/fitness/run，先归一化成 train 再计数，
    // 否则 count 里会出现 train 之外的键，下面的 TYPES.map 全都读不到。
    const count: Record<string, number> = {};
    for (const s of rows) {
      const k = normalizeScheduleType(s.type);
      count[k] = (count[k] ?? 0) + 1;
    }
    return TYPES.map((type, i) => ({
      type,
      n: count[type] ?? 0,
      pct: rows.length ? Math.round(((count[type] ?? 0) / rows.length) * 100) : 0,
      i,
    }))
      // 数量多的在前，一样多按 TYPES 顺序，保证每月看起来是同一种排法
      .sort((a, b) => b.n - a.n || a.i - b.i);
  }, [rows]);

  const isCurrent = scope === 'week'
    ? todayKey >= week.startKey && todayKey <= week.endKey
    : anchor.y === today.getFullYear() && anchor.m === today.getMonth();

  const periodWord = scope === 'week'
    ? (isCurrent ? '本周' : '当周')
    : (isCurrent ? '本月' : '当月');

  /** 顶部那行日期：周给「12月2日 - 8日」，月给「2026 年 12 月」 */
  const periodLabel = useMemo(() => {
    if (scope === 'month') return `${anchor.y} 年 ${anchor.m + 1} 月`;
    const s = parseDateKey(week.startKey);
    const e = parseDateKey(week.endKey);
    /*
     * 跨年那一周（一年只遇到一次）用点分写法：2026.12.29 - 2027.1.4。
     * 「2026年12月29日 - 2027年1月4日」比这一行能给的宽度长，会把左右箭头挤出去；
     * 而省掉年份又看不出是跨年，所以只在这一个分支换成紧凑写法。
     * 同月则把第二个「12月」省掉 —— 一眼能看出是同一段。
     */
    if (s.y !== e.y) return `${s.y}.${s.m + 1}.${s.d} - ${e.y}.${e.m + 1}.${e.d}`;
    if (s.m === e.m) return `${s.m + 1}月${s.d}日 - ${e.d}日`;
    return `${s.m + 1}月${s.d}日 - ${e.m + 1}月${e.d}日`;
  }, [scope, anchor.y, anchor.m, week.startKey, week.endKey]);

  /** 已经在「最新那一段」时，前进键变灰：报告不写未来 */
  const atLatest = scope === 'week'
    ? week.endKey >= todayKey
    : anchor.y === today.getFullYear() && anchor.m >= today.getMonth();

  const shift = (delta: number) => {
    setAnchor((cur) => {
      if (scope === 'week') {
        const d = new Date(cur.y, cur.m, cur.d + delta * 7);
        return { y: d.getFullYear(), m: d.getMonth(), d: d.getDate() };
      }
      // 按月挪时把日固定到 1 号：31 号往前挪会溢出成下个月 3 号
      const d = new Date(cur.y, cur.m + delta, 1);
      return { y: d.getFullYear(), m: d.getMonth(), d: 1 };
    });
  };

  const pct = exec.rate;
  const ringDash = (CIRC * pct) / 100;
  // 100% 给一点奖励色：满勤的一段值得和"完成八成"看起来不一样
  const ringColor = pct >= 100 ? C.done : C.primary;

  const metric = (label: string, num: number, unit: string, color?: string) => (
    <View style={styles.metric}>
      <Text style={styles.metricLabel}>{label}</Text>
      <View style={styles.metricVal}>
        <Text style={[styles.metricNum, color ? { color } : null]}>{num}</Text>
        <Text style={styles.metricUnit}>{unit}</Text>
      </View>
    </View>
  );

  return (
    <View style={styles.root}>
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
        <Text style={styles.headerTitle}>数据报告</Text>
        <View style={styles.headerGhost} />
      </View>

      <ScrollView
        style={styles.screen}
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
      >
        {/* 周期切换：默认本周，可以往回看；未来的周期还不是"报告" */}
        <View style={styles.monthBar}>
          <TouchableOpacity style={styles.monthBtn} onPress={() => shift(-1)} activeOpacity={0.7}>
            <Ionicons name="chevron-back-outline" size={16} color={C.text} />
          </TouchableOpacity>
          <Text style={styles.monthText} numberOfLines={1} ellipsizeMode="middle">
            {periodLabel}
          </Text>
          <TouchableOpacity
            style={[styles.monthBtn, atLatest && styles.monthBtnOff]}
            onPress={() => shift(1)}
            disabled={atLatest}
            activeOpacity={0.7}
          >
            <Ionicons name="chevron-forward-outline" size={16} color={atLatest ? C.line : C.text} />
          </TouchableOpacity>
        </View>

        {/* 执行率：左边环形，右边三个数，一屏之内看完 */}
        <View style={styles.card}>
          <View style={styles.ringWrap}>
            <Svg width={RING} height={RING}>
              <Circle
                cx={RING / 2} cy={RING / 2} r={R}
                stroke={C.line} strokeWidth={STROKE} fill="none"
              />
              {pct > 0 && (
                <Circle
                  cx={RING / 2} cy={RING / 2} r={R}
                  stroke={ringColor} strokeWidth={STROKE} fill="none"
                  strokeDasharray={`${ringDash} ${CIRC}`}
                  strokeLinecap="round"
                  // 从 12 点开始顺时针长，符合读表盘的直觉
                  transform={`rotate(-90 ${RING / 2} ${RING / 2})`}
                />
              )}
            </Svg>
            <View style={styles.ringCenter} pointerEvents="none">
              <Text style={styles.ringPct}>{exec.hasPlan ? `${pct}%` : '—'}</Text>
              <Text style={styles.ringLabel}>{periodWord}执行率</Text>
            </View>
          </View>

          <View style={styles.metrics}>
            {metric('已完成', exec.doneSets, '组', exec.doneSets > 0 ? C.done : undefined)}
            {metric('计划', exec.totalSets, '组')}
            {metric('训练', exec.activeDays, '天')}
          </View>
        </View>

        {/* 类型分布 */}
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>{periodWord}类型分布</Text>
          <Text style={styles.sectionMore}>{rows.length} 条</Text>
        </View>

        {rows.length === 0 ? (
          <View style={styles.empty}>
            <Ionicons name="bar-chart-outline" size={26} color="#C9CED8" />
            <Text style={styles.emptyText}>
              {scope === 'week' ? '这周还没有日程记录' : '这个月还没有日程记录'}
            </Text>
            <Text style={styles.emptyHint}>在日历里添加之后，这里会自动生成分布</Text>
          </View>
        ) : (
          <View style={styles.typeList}>
            {byType.map(({ type, n, pct: p }) => (
              <View key={type} style={styles.typeRow}>
                <View style={styles.typeHead}>
                  <View style={[styles.typeDot, { backgroundColor: C.typeDot[type] }]} />
                  <Text style={styles.typeName}>{TYPE_NAME[type]}</Text>
                  <Text style={styles.typeValue}>{n} 条 · {p}%</Text>
                </View>
                <View style={styles.track}>
                  <View
                    style={[
                      styles.bar,
                      {
                        // 有记录就先给一段最小可见长度，否则 1/50 会被算成像素级细线
                        width: n > 0 ? `${Math.max(p, 3)}%` : 0,
                        backgroundColor: C.typeDot[type],
                      },
                    ]}
                  />
                </View>
              </View>
            ))}
          </View>
        )}

        {/*
          底部那颗按钮：周视图 → 看月度报告；月视图 → 回到本周。
          几何刻意和规划页的「安排到日历」一模一样（50 高 / 圆角 25 / 满宽 / 同色），
          两颗都是"这一页最后一步"的动作，长得不一样反而像两个层级。
        */}
        <View style={styles.bottom}>
          <TouchableOpacity
            style={styles.reportBtn}
            activeOpacity={0.88}
            onPress={() => {
              if (scope === 'week') {
                setScope('month');
              } else {
                setScope('week');
                setAnchor({ y: today.getFullYear(), m: today.getMonth(), d: today.getDate() });
              }
            }}
            accessibilityRole="button"
            accessibilityLabel={scope === 'week' ? '查看本月度报告' : '回到本周'}
          >
            <Ionicons
              name={scope === 'week' ? 'document-text-outline' : 'calendar-outline'}
              size={17}
              color={C.white}
            />
            <Text style={styles.reportBtnText}>
              {scope === 'week' ? '本月度报告' : '回到本周'}
            </Text>
          </TouchableOpacity>
          <Text style={styles.tipText}>
            {scope === 'week'
              ? '完成率 = 已完成组数 / 已到期计划组数，与积累页「本周执行」同一口径。'
              : '月度报告按自然月汇总已到期的计划，适合月底回看整月进度。'}
          </Text>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  screen: { flex: 1, backgroundColor: C.bg },
  scroll: {
    flexGrow: 1, paddingHorizontal: 20, paddingTop: 4, paddingBottom: 26,
  },

  header: {
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: 20, paddingTop: 14, marginBottom: 10,
  },
  circle: {
    width: 34, height: 34, borderRadius: 17,
    backgroundColor: C.soft, alignItems: 'center', justifyContent: 'center',
  },
  headerTitle: { flex: 1, fontSize: 16, fontWeight: '600', color: C.text, marginLeft: 12 },
  headerGhost: { width: 34 },

  monthBar: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: 14, marginTop: 6, marginBottom: 16,
  },
  monthBtn: {
    width: 30, height: 30, borderRadius: 15,
    backgroundColor: C.soft, alignItems: 'center', justifyContent: 'center',
  },
  monthBtnOff: { backgroundColor: '#FAFBFC' },
  /*
   * flexShrink + 单行省略：极端长文案（系统字体放大 / 320 宽屏）时宁可把中间
   * 打上「…」，也不许把左右箭头挤出去 —— 箭头是这一行唯一的操作，不能被文字顶走。
   * 省略放中间而不是尾部：区间的头尾（哪天到哪天）都得看得见。
   */
  monthText: {
    fontSize: 15, fontWeight: '600', color: C.text, textAlign: 'center',
    flexShrink: 1, minWidth: 0,
  },

  card: {
    flexDirection: 'row', alignItems: 'center',
    borderWidth: 1, borderColor: C.line, borderRadius: 16,
    paddingVertical: 18, paddingHorizontal: 16, marginBottom: 24,
  },
  ringWrap: { width: RING, height: RING, alignItems: 'center', justifyContent: 'center' },
  ringCenter: {
    position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
    alignItems: 'center', justifyContent: 'center',
  },
  ringPct: { fontSize: 28, fontWeight: '700', color: C.text, letterSpacing: -0.5 },
  ringLabel: { fontSize: 11, color: C.gray, marginTop: 2 },

  metrics: { flex: 1, marginLeft: 16, gap: 13 },
  metric: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  metricLabel: { fontSize: 12, color: C.gray },
  metricVal: { flexDirection: 'row', alignItems: 'baseline' },
  metricNum: { fontSize: 19, fontWeight: '600', color: C.text },
  metricUnit: { fontSize: 11, color: C.gray, marginLeft: 2 },

  sectionHeader: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    marginBottom: 14,
  },
  sectionTitle: { fontSize: 13, fontWeight: '600', color: C.text },
  sectionMore: { fontSize: 11, color: C.gray },

  typeList: { gap: 16 },
  typeRow: {},
  typeHead: { flexDirection: 'row', alignItems: 'center', marginBottom: 7 },
  typeDot: { width: 8, height: 8, borderRadius: 4, marginRight: 8 },
  typeName: { fontSize: 12, color: C.text },
  typeValue: { fontSize: 11, color: C.gray, marginLeft: 'auto' },
  track: { height: 7, borderRadius: 4, backgroundColor: C.soft, overflow: 'hidden' },
  bar: { height: 7, borderRadius: 4 },

  empty: {
    alignItems: 'center', justifyContent: 'center',
    paddingVertical: 34, gap: 6,
    borderWidth: 1, borderColor: C.line, borderRadius: 16, borderStyle: 'dashed',
  },
  emptyText: { fontSize: 12, color: C.gray, marginTop: 4 },
  emptyHint: { fontSize: 11, color: '#B9BFCA' },

  /*
   * 按钮贴到内容底部：内容短的时候（本周只排了两天）按钮沉到屏幕下沿，
   * 内容长了就自然接在类型分布后面 —— marginTop:auto 在 flexGrow 的
   * 容器里就是干这个的，不能写成绝对定位（不同机型会压住列表）。
   */
  bottom: { marginTop: 'auto', paddingTop: 28 },
  reportBtn: {
    height: 50, borderRadius: 25,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7,
    backgroundColor: C.primary,
    boxShadow: '0 7px 18px rgba(91, 141, 239, 0.24)',
  },
  reportBtnText: { fontSize: 14, fontWeight: '700', color: C.white },
  tipText: {
    fontSize: 9.5, color: C.gray, marginTop: 8,
    textAlign: 'center', lineHeight: 15,
  },
});

/** memo：报告页只在打开时才有意义，别让 App 侧的轻提示 / 面板开关带着它一起重算统计 */
export default memo(ReportScreen);
