import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ScrollView, StyleSheet, Text, TouchableOpacity, View,
} from 'react-native';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import Ionicons from '@expo/vector-icons/Ionicons';
import Svg, { Circle, Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import HeaderCircle from '../components/HeaderCircle';
import DragGrid from '../components/DragGrid';
import { C } from '../theme';
import { pinSummary, weekExecution, weekSummary } from '../growth';
import {
  dragRows, hideCard, loadGrowthLayout, normalizeLayout, resetLayout as resetLayoutFn,
  restoreCard, rowsOf, saveGrowthLayout, sizeOf, toggleSize as toggleSizeFn,
  type GrowthLayout, type WidgetSize,
} from '../growthLayout';
import type { DailyMap } from '../daily';
import type { Totals } from '../totals';
import type { Schedule } from '../data';
import { isLit, type StageStat } from '../content/gradeProgress';
import { speedLevel } from '../content/speedGrades';
import { longestTrainingStreak, restDatesOf, trainingDatesOf } from '../utils/streak';
import { dateKeyOf } from '../utils/date';

/**
 * 积累页 · 运动置顶版
 *
 * 版式规则（除置顶卡外只有两种尺寸，别再引入第三种）：
 *   置顶卡        通栏，最高（PIN_H），是整页的视觉中心
 *   大板块 wide  通栏，与小板块等高（HEIGHT）
 *   小板块 small 半栏，两个并排 = 一个大板块
 *
 * 置顶卡已接真实数据（累计跳绳 / 时长 / 次数 / 天数 + 近 14 天柱状图）；
 * 下面「我的组件」那几张仍是设计稿示意值，接入排在下一轮。
 */

type Props = {
  /** 累计数据：置顶卡的四项全部来自它 */
  totals: Totals;
  /** 按天汇总：置顶卡的 14 根柱、跳绳卡的本周与 7 根柱都靠它（明细被裁也不影响） */
  daily: DailyMap;
  /** 日程：连击天数要用它（清单里做了一组也算那天练过） */
  schedules: Schedule[];
  /** 有有效训练记录的日期：和首页数据条同一份，保证连击两边一致 */
  trainedDays: Set<string>;
  /** 花样九段的掌握情况：段位卡用它数「点亮了几段」 */
  stats: StageStat[];
  /** 统一提示：这一版的入口都还没接，点哪里都走这里 */
  onSoon: (label: string) => void;
  /** 置顶卡右上角「做规划」：和知识库底部那条大胶囊同一个功能 */
  onPlan: () => void;
};

/** 全页唯一高度：大板块 / 小板块等高 */
const HEIGHT = 150;
/**
 * 置顶卡单独高一点（192）。
 *
 * 它要装四件事：累计跳绳（主数字）、时长/次数/天数三列、14 根柱 + 说明，
 * 150 塞不下 —— 硬压会把主数字挤到和副信息一样大，反而没了重点。
 * 实测内容占 176，留 16 的余量给安卓字体 padding，柱状图那行用 marginTop:auto 贴底。
 */
const PIN_H = 192;
/** 卡片间距，也是两栏之间的缝 */
const GAP = 10;

type Widget = {
  id: string;
  name: string;
  icon: string;
  size: 'wide' | 'small';
  desc?: string;
  num?: string;
  unit?: string;
  /** 说明行，允许内嵌加粗片段（完成度那类的强调数字） */
  meta?: React.ReactNode;
  /** 进度条百分比，0 表示不画 */
  pct?: number;
  /** 小板块底部的迷你柱（百分比高度） */
  spark?: number[];
  /**
   * 阶梯点亮数：下标 i < lit 的柱子用主色，其余用浅色。
   * 段位卡用它把「点了几段」画出来，和知识库首页的阶梯同一套语言。
   */
  lit?: number;
  /** 小板块右上角的小字，如「最高 128 个」 */
  right?: string;
  /** 小板块底部的一行说明，和 spark 二选一（两者都有时优先 spark） */
  sub?: string;
  /** 三个数并排：步数 / 千卡 / 分钟 */
  stats?: { n: string; u: string }[];
  /** 跳绳专用：累计 / 今日 / 连续天数 */
  total?: string;
  today?: string;
  streak?: string;
  bars?: number[];
  /**
   * 本周执行专用：环状完成率 0-100。
   * 有值就切到「左边文字 + 右边环」的布局，环内文字由 ringText 给。
   */
  ring?: number;
  ringText?: string;
};

/**
 * 「本周执行」的数字来自真实日程与清单进度，这里不再需要占位。
 * 置顶卡已接真数据，这里不动结构，只换内容。
 */

/**
 * 说明行里加粗的片段。
 * 不能用 styles.metaHi —— styles 在文件末尾才创建，模块求值时这里还在暂时性死区里。
 */
const HI = { color: '#2F6FD0', fontWeight: '800' as const };

const WIDGETS: Widget[] = [
  {
    id: 'jump',
    name: '跳绳积累',
    icon: 'jump-rope',
    size: 'wide',
    /*
     * 口径是「本周」而不是「累计」：累计跳绳已经在置顶卡最显眼的位置，
     * 这张再放同一个数，一屏就说两遍同一件事。这里回答「这周练得怎么样」。
     */
    desc: '本周累计 · 近 7 天节奏',
    total: '0',
    today: '0',
    streak: '0',
    bars: [4, 4, 4, 4, 4, 4, 4],
  },
  {
    id: 'week',
    name: '本周执行',
    icon: 'calendar-check-outline',
    size: 'wide',
    /*
     * 和置顶卡、跳绳卡都不重复：置顶卡说「一共攒了多少」，
     * 跳绳卡说「这周跳了多少个」，这张说「这周排的计划执行得怎么样」。
     */
    desc: '计划 vs 实际',
    num: '0',
    unit: '%',
    meta: '本周还没排计划',
    pct: 0,
    ring: 0,
  },
  /*
   * 下面四张是「战绩卡」，一张回答一件事，数据全部来自真实记录：
   *   火花连击  → 现在连了多少天（trainingStreak）
   *   花样段位  → 点亮了几段（gradeStat 里的 isLit）
   *   换脚跳    → 速度段位 + 30 秒最高（totals.bestAlternate30）
   *   并脚跳    → 速度段位 + 1 分钟最高（totals.bestTogether60）
   *
   * 原先的「时间投入 / 月度报告 / 里程碑」已删除：
   * 时间投入的 14 小时目标没有设置项，月度报告的轮播没有入口，
   * 里程碑连阈值表都没有 —— 三个都没法接真数据，占着位置只是在骗人。
   */
  {
    id: 'streak',
    name: '火花连击',
    icon: 'fire',
    size: 'small',
    num: '0',
    unit: '天',
    sub: '最长 0 天',
  },
  {
    id: 'flower',
    name: '花样段位',
    icon: 'crown-outline',
    size: 'small',
    num: '0',
    unit: '段',
    spark: [30, 38, 46, 54, 62, 70, 78, 86, 94],
    lit: 0,
  },
  {
    id: 'alt',
    name: '换脚跳',
    icon: 'run-fast',
    size: 'small',
    num: '0',
    unit: '段',
    spark: [30, 38, 46, 54, 62, 70, 78, 86, 94],
    lit: 0,
    right: '最高 0 个',
  },
  {
    id: 'tog',
    name: '并脚跳',
    icon: 'run-fast',
    size: 'small',
    num: '0',
    unit: '段',
    spark: [30, 38, 46, 54, 62, 70, 78, 86, 94],
    lit: 0,
    right: '最高 0 个',
  },
];

function GrowthScreen({ totals, daily, schedules, trainedDays, stats, onSoon, onPlan }: Props) {
  /*
   * 置顶卡的数字全部现算：累计数据来自 totals（删记录不缩水的那一份），
   * 14 根柱来自按天汇总（近 14 天每日个数，明细超过 300 条被裁也不受影响）。
   * useMemo 依赖这两份数据，练完一次回来数字和柱子会一起更新。
   */
  const pin = useMemo(() => pinSummary(daily, totals), [daily, totals]);

  /*
   * 跳绳积累卡：本周个数 / 今日 / 连击 / 近 7 天。
   * 全部来自实训记录，连击走 trainingStreak，和首页数据条同一份实现。
   */
  const week = useMemo(
    () => weekSummary(daily, schedules, trainedDays),
    [daily, schedules, trainedDays],
  );

  /*
   * 本周执行：完成组数 ÷ 计划组数。
   * 只看「已经到期」的计划，未来的不算进分母，否则周一永远是低执行率。
   */
  const exec = useMemo(
    () => weekExecution(schedules, trainedDays),
    [schedules, trainedDays],
  );

  /** 把算出来的数字填回布局定义，卡片结构本身不动 */
  const widgets = useMemo(() => {
    const todayKey = dateKeyOf(new Date());
    /*
     * 火花卡要「最长」而不只是「当前」：已经断过的人看当前是 0，
     * 会觉得自己什么都没做成 —— 最长那个数才是他真正做到过的。
     * 日期集合和连击同源，不另算一套。
     */
    const longest = longestTrainingStreak(
      trainingDatesOf(schedules, trainedDays, todayKey),
      restDatesOf(schedules, todayKey),
    );
    // 花样：点亮段数（和知识库首页同一个 isLit 判定）
    const flowerLit = stats.filter(isLit).length;

    const altScore = totals.bestAlternate30?.count ?? 0;
    const togScore = totals.bestTogether60?.count ?? 0;
    const altLevel = speedLevel(altScore, 'alternate');
    const togLevel = speedLevel(togScore, 'together');

    return WIDGETS.map((w) => {
      if (w.id === 'jump') {
        return {
          ...w,
          total: week.weekJumps,
          today: String(week.todayJumps),
          streak: String(week.streak),
          bars: week.bars,
        };
      }
      if (w.id === 'week') {
        return {
          ...w,
          desc: exec.hasPlan
            ? `计划 ${exec.totalSets} 组 · 完成 ${exec.doneSets} 组`
            : '本周还没排计划',
          num: exec.hasPlan ? String(exec.rate) : '—',
          // 没有计划时不显示 0%，那个数字会让人觉得"我做得差"，其实是无从比较
          unit: exec.hasPlan ? '%' : '',
          meta: exec.hasPlan
            ? `本周练了 ${exec.activeDays} 天`
            : '排上计划就能看到执行率',
          // 进度条让位给环，避免同一个比例画两遍
          pct: 0,
          ring: exec.hasPlan ? exec.rate : 0,
          ringText: exec.hasPlan ? `${exec.doneSets}/${exec.totalSets}` : undefined,
        };
      }
      if (w.id === 'streak') {
        return {
          ...w,
          num: String(week.streak),
          sub: `最长 ${longest} 天`,
        };
      }
      if (w.id === 'flower') {
        return { ...w, num: String(flowerLit), lit: flowerLit };
      }
      if (w.id === 'alt') {
        return {
          ...w,
          num: String(altLevel),
          lit: altLevel,
          right: altScore > 0 ? `30 秒 · ${altScore} 个` : '还没有成绩',
        };
      }
      if (w.id === 'tog') {
        return {
          ...w,
          num: String(togLevel),
          lit: togLevel,
          right: togScore > 0 ? `1 分钟 · ${togScore} 个` : '还没有成绩',
        };
      }
      return w;
    });
  }, [week, exec, schedules, trainedDays, stats, totals]);

  const byId = useMemo(() => {
    const m = new Map<string, Widget>();
    for (const w of widgets) m.set(w.id, w);
    return m;
  }, [widgets]);
  const allIds = useMemo(() => widgets.map((w) => w.id), [widgets]);

  /** 板块默认尺寸（写死在定义里） */
  const defaultSize = useCallback((id: string): WidgetSize => (byId.get(id)?.size ?? 'small'), [byId]);
  /**
   * 哪些板块能改尺寸。
   * 跳绳积累（7 根柱）、本周执行（环形图）内容是按宽版设计的，压进半栏会挤爆，
   * 所以这两张固定宽；火花/段位/换脚/并脚这四张内容简单，宽↔半都能排。
   */
  const canResize = useCallback((id: string): boolean => {
    const w = byId.get(id);
    return !!w && w.id !== 'jump' && w.id !== 'week';
  }, [byId]);

  /*
   * 布局状态：一维顺序 + 每卡独立尺寸 + 隐藏集合。
   * 尺寸可变，所以不能存「行」结构，渲染时按尺寸流式排。
   */
  const [layout, setLayout] = useState<GrowthLayout>({ order: allIds, sizes: {}, hidden: [] });
  const layoutLoaded = useRef(false);
  useEffect(() => {
    if (layoutLoaded.current) return;
    layoutLoaded.current = true;
    void (async () => {
      const stored = await loadGrowthLayout();
      setLayout(normalizeLayout(stored, allIds, defaultSize, canResize));
    })();
  }, [allIds, defaultSize, canResize]);

  const [editing, setEditing] = useState(false);
  /** 编辑模式下，管理「已隐藏」列表的弹层是否展开 */
  const [hiddenOpen, setHiddenOpen] = useState(false);

  const getSize = useCallback(
    (id: string) => sizeOf(layout, id, defaultSize),
    [layout, defaultSize],
  );
  const hiddenWidgets = useMemo(
    () => layout.hidden.map((id) => byId.get(id)).filter((w): w is Widget => !!w),
    [layout.hidden, byId],
  );
  /** 渲染用的行（可见卡按尺寸流式排） */
  const visibleRows = useMemo(
    () => rowsOf(layout.order, getSize),
    [layout.order, getSize],
  );
  /** 转成 DragGrid 需要的行格式 */
  const dragRowsView = useMemo(
    () => visibleRows.map((r, i) => ({
      key: `r${i}`,
      ids: r.ids,
      wide: r.size === 'wide',
    })),
    [visibleRows],
  );

  /** 布局每次变动都落盘 */
  const commit = useCallback((next: GrowthLayout) => {
    setLayout(next);
    void saveGrowthLayout(next);
  }, []);

  const toggleEditing = useCallback(() => {
    setEditing((e) => !e);
    setHiddenOpen(false);
  }, []);

  /** 长按进编辑 */
  const enterEditing = useCallback(() => {
    setEditing(true);
  }, []);

  const onHide = useCallback((id: string) => {
    setLayout((prev) => {
      const next = hideCard(prev, id);
      void saveGrowthLayout(next);
      return next;
    });
  }, []);

  const onRestore = useCallback((id: string) => {
    setLayout((prev) => {
      const next = restoreCard(prev, id);
      void saveGrowthLayout(next);
      return next;
    });
  }, []);

  const onReset = useCallback(() => {
    commit(resetLayoutFn(allIds, defaultSize));
  }, [commit, allIds, defaultSize]);

  const onToggleSize = useCallback((id: string) => {
    setLayout((prev) => {
      const sizes = toggleSizeFn(prev.sizes, id, defaultSize, canResize);
      if (!sizes) return prev;
      const next = { ...prev, sizes };
      void saveGrowthLayout(next);
      return next;
    });
  }, [defaultSize, canResize]);

  /** 拖拽：把一组卡片挪到目标行 */
  const onDragTo = useCallback((id: string, targetIndex: number) => {
    setLayout((prev) => {
      const moved = dragRows(prev.order, id, targetIndex, getSize);
      if (!moved) return prev;
      const next = { ...prev, order: moved };
      void saveGrowthLayout(next);
      return next;
    });
  }, [getSize]);

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
      /* 只允许上下滑：横轴不出滚动（子元素一律按容器宽度撑开） */
      horizontal={false}
      /*
       * 编辑模式下禁用滚动：拖柄上下拖拽和 ScrollView 滚动是同一根手指的
       * 上下手势，不关掉滚动会被 ScrollView 抢走，拖拽永远拉不动。
       * 编辑模式内容不多，一屏放得下，关掉滚动不影响浏览。
       */
      scrollEnabled={!editing}
    >
      <View style={styles.header}>
        <View style={styles.headText}>
          <Text style={styles.cap}>GROWTH · 积累</Text>
          <Text style={styles.title}>积累</Text>
          <Text style={styles.sub}>记录沉淀成资产，布局由你决定</Text>
        </View>

        {/* 编辑与「更多」：与训练 / 星球两页同一个组件、同一尺寸。
            行为只属于本页 —— 编辑只改「我的组件」的顺序和显示，不碰其它页面；
            更多仍走统一提示（本页设置还没做）。编辑中铅笔变实底对勾。 */}
        <View style={styles.acts}>
          <HeaderCircle
            icon={editing ? 'checkmark' : 'pencil-outline'}
            label={editing ? '完成' : '编辑'}
            active={editing}
            onPress={toggleEditing}
          />
          <HeaderCircle
            icon="ellipsis-horizontal"
            label="更多"
            onPress={() => onSoon('更多设置')}
          />
        </View>
      </View>

      <TouchableOpacity
        activeOpacity={0.94}
        onPress={() => onSoon('「我的运动」详情页')}
        accessibilityRole="button"
        accessibilityLabel={
          `我的运动，累计跳绳 ${pin.totalJumps} 个，`
          + `累计训练 ${pin.sessions} 次、${pin.days} 天`
        }
      >
        <View style={styles.pinWrap}>
          <View style={styles.pin}>
            {/* 渐变底：只靠绝对定位 + 四边外扩 1px，别再写 width/height="100%"，
                否则量到的尺寸会比卡片小半个像素，深蓝底色沿边露出来像黑边 */}
            <Svg style={styles.pinGrad} preserveAspectRatio="none" pointerEvents="none">
              <Defs>
                <LinearGradient id="pinGrad" x1="0" y1="0" x2="0.9" y2="1">
                  <Stop offset="0" stopColor="#173F80" />
                  <Stop offset="0.58" stopColor="#2F6FD0" />
                  <Stop offset="1" stopColor="#5B9DFF" />
                </LinearGradient>
              </Defs>
              <Rect x="0" y="0" width="100%" height="100%" fill="url(#pinGrad)" />
            </Svg>

            <View pointerEvents="none" style={styles.pinRingBig} />
            <View pointerEvents="none" style={styles.pinRingSmall} />

            <View style={styles.pinTop}>
              <View style={styles.pinIco}>
                <MaterialCommunityIcons name="run" size={19} color="#FFFFFF" />
              </View>
              <Text style={styles.pinName}>我的运动</Text>

              {/*
                「做规划」和知识库底部那条大胶囊是同一个功能入口，
                放这里是因为用户在看自己的累计数据时，最容易冒出
                「那我接下来该练什么」这个念头。
                白底小胶囊而非蓝底：卡本身是深蓝，白底才能跳出来。
              */}
              <TouchableOpacity
                style={styles.planBtn}
                activeOpacity={0.82}
                onPress={onPlan}
                accessibilityRole="button"
                accessibilityLabel="做规划，按基础计划安排训练日程"
              >
                <Text style={styles.planBtnText}>做规划</Text>
              </TouchableOpacity>
            </View>

            {/* 主数字：累计跳绳次数。「累计跳绳」做标签贴在数字左侧，
                标题行只留「我的运动」，两行各说一件事，不再挤在一行里 */}
            <View style={styles.heroRow}>
              <Text style={styles.heroTag}>累计跳绳</Text>
              <Text style={styles.heroNum} numberOfLines={1} adjustsFontSizeToFit>
                {pin.totalJumps}
              </Text>
              <Text style={styles.heroUnit}>个</Text>
            </View>

            {/* 三项副指标：和主数字同一份真实数据，不另外造 */}
            <View style={styles.pinStats}>
              <PinStat label="训练时长" n={pin.duration.num} u={pin.duration.unit} />
              <PinStat label="训练次数" n={String(pin.sessions)} u="次" />
              <PinStat label="运动天数" n={String(pin.days)} u="天" />
            </View>

            {/*
              14 根柱：近 14 天每日跳绳个数，最后一根是今天。
              左侧小字说明这根柱状图表示什么 —— 没有说明的话，
              14 根高低不一的柱子很容易被当成"成绩波动"或"卡路里"。
            */}
            <View style={styles.sparkRow}>
              <Text style={styles.sparkCap}>近 14 天{'\n'}每日个数</Text>
              <View style={styles.spark}>
                {pin.bars.map((h, i) => (
                  <View
                    key={i}
                    style={[
                      styles.sparkBar,
                      { height: `${h}%` },
                      i === pin.bars.length - 1 ? styles.sparkBarToday : null,
                    ]}
                  />
                ))}
              </View>
            </View>
          </View>
        </View>
      </TouchableOpacity>

      <View style={styles.sechead}>
        <Text style={styles.secTitle}>我的组件</Text>
        {editing ? (
          <>
            <Text style={styles.secHint}>按住拖柄拖动 · 点尺寸切换宽窄</Text>
            <TouchableOpacity onPress={onReset} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Text style={styles.secReset}>恢复默认</Text>
            </TouchableOpacity>
          </>
        ) : (
          <Text style={styles.secHint}>长按卡片可编辑</Text>
        )}
      </View>

      <DragGrid
        rows={dragRowsView}
        rowHeight={HEIGHT + 46}
        gap={GAP}
        editing={editing}
        onDragEnd={onDragTo}
        renderCard={(id, dh) => {
          const w = byId.get(id);
          if (!w) return null;
          const size = getSize(id);
          const resizeable = canResize(id);
          // 把用户改过的尺寸覆盖到卡片上，CardBody 据此切换宽/半布局
          const wSized: Widget = { ...w, size };
          return (
            <View>
              <TouchableOpacity
                activeOpacity={editing ? 1 : 0.94}
                onPress={() => { if (!editing) onSoon(`「${w.name}」详情页`); }}
                onLongPress={editing ? undefined : enterEditing}
                delayLongPress={320}
                disabled={false}
                accessibilityRole="button"
                accessibilityLabel={`${w.name}${editing ? '，编辑中' : ''}`}
              >
                <View style={styles.card}>
                  <View pointerEvents="none" style={styles.cardRing} />
                  <CardBody w={wSized} />
                </View>
              </TouchableOpacity>

              {editing ? (
                <View style={styles.ctrl}>
                  {/* 拖柄：按住拖动排序 */}
                  <View style={styles.handleWrap} {...dh.panHandlers}>
                    <Ionicons name="reorder-three" size={18} color="#2F6FD0" />
                  </View>
                  {/* 宽窄切换 */}
                  <TouchableOpacity
                    style={[styles.pill, !resizeable && styles.pillOff]}
                    disabled={!resizeable}
                    onPress={() => onToggleSize(id)}
                    accessibilityLabel={`${w.name}切换宽窄`}
                  >
                    <Ionicons
                      name={size === 'wide' ? 'contract-outline' : 'expand-outline'}
                      size={13}
                      color={resizeable ? '#2F6FD0' : '#C9CED8'}
                    />
                    <Text style={[styles.pillText, !resizeable && styles.pillTextOff]}>
                      {size === 'wide' ? '变窄' : '变宽'}
                    </Text>
                  </TouchableOpacity>
                  {/* 隐藏 */}
                  <TouchableOpacity
                    style={styles.pill}
                    onPress={() => onHide(id)}
                    accessibilityLabel={`隐藏${w.name}`}
                  >
                    <Ionicons name="eye-off-outline" size={13} color="#2F6FD0" />
                    <Text style={styles.pillText}>隐藏</Text>
                  </TouchableOpacity>
                </View>
              ) : null}
            </View>
          );
        }}
      />

      {/* 已隐藏（彻底消失，只在编辑模式下给一个管理入口） */}
      {editing && hiddenWidgets.length > 0 ? (
        <TouchableOpacity
          style={styles.hiddenEntry}
          onPress={() => setHiddenOpen((v) => !v)}
          accessibilityRole="button"
          accessibilityLabel="管理已隐藏的板块"
        >
          <Ionicons name="eye-off-outline" size={14} color="#7C8698" />
          <Text style={styles.hiddenEntryText}>已隐藏 {hiddenWidgets.length} 个板块</Text>
          <Ionicons
            name={hiddenOpen ? 'chevron-up' : 'chevron-down'}
            size={14}
            color="#7C8698"
            style={{ marginLeft: 'auto' }}
          />
        </TouchableOpacity>
      ) : null}

      {editing && hiddenOpen && hiddenWidgets.length > 0 ? (
        <View style={styles.hiddenList}>
          {hiddenWidgets.map((w) => (
            <View key={w.id} style={styles.hiddenItem}>
              <MaterialCommunityIcons name={w.icon as any} size={16} color="#7C8698" />
              <Text style={styles.hiddenItemName}>{w.name}</Text>
              <TouchableOpacity
                style={styles.restoreBtn}
                onPress={() => onRestore(w.id)}
                accessibilityLabel={`恢复${w.name}`}
              >
                <Text style={styles.restoreText}>恢复</Text>
              </TouchableOpacity>
            </View>
          ))}
        </View>
      ) : null}
    </ScrollView>
  );
}

/** 置顶卡的一列副指标：上面小字标签，下面数字 + 单位 */
function PinStat({ label, n, u }: { label: string; n: string; u: string }) {
  return (
    <View style={styles.ps}>
      <Text style={styles.psLabel}>{label}</Text>
      <View style={styles.psValueRow}>
        {/* 长数字（比如 128.5 小时）先缩字号，不换行挤出卡片 */}
        <Text style={styles.psNum} numberOfLines={1} adjustsFontSizeToFit>{n}</Text>
        <Text style={styles.psUnit}>{u}</Text>
      </View>
    </View>
  );
}

function CardBody({ w }: { w: Widget }) {
  // 三个数并排（我的运动数据）
  if (w.stats) {
    return (
      <>
        <CardHead w={w} />
        <View style={styles.sportStats}>
          {w.stats.map((s, i) => (
            <View key={s.u} style={[styles.st, i === w.stats!.length - 1 && styles.stLast]}>
              <Text style={styles.stNum}>{s.n}</Text>
              <Text style={styles.stUnit}>{s.u}</Text>
            </View>
          ))}
        </View>
        <Meta w={w} />
      </>
    );
  }

  // 跳绳：左边累计数 + 右边七根柱
  if (w.bars) {
    return (
      <>
        <CardHead w={w} />
        <View style={styles.jumpBd}>
          <View style={styles.jumpLeft}>
            <View style={styles.jumpBigRow}>
              <Text style={styles.jumpBig}>{w.total}</Text>
              <Text style={styles.jumpUnit}>个</Text>
            </View>
            <Text style={styles.jumpMeta}>
              今日 <Text style={HI}>{w.today}</Text> 个 · 连续{' '}
              <Text style={HI}>{w.streak}</Text> 天
            </Text>
          </View>
          <View style={styles.jumpBars}>
            {w.bars.map((h, i) => (
              <View key={i} style={[styles.jumpBar, { height: `${h}%` }]} />
            ))}
          </View>
        </View>
      </>
    );
  }

  // 本周执行：左边文字，右边环状完成率
  if (w.ring !== undefined) {
    return (
      <View style={styles.execBd}>
        <View style={styles.execLeft}>
          <CardHead w={w} />
          <View style={styles.execNum}>
            <Text style={styles.wn}>{w.num}</Text>
            {w.unit ? <Text style={styles.wu}>{w.unit}</Text> : null}
          </View>
          {w.meta ? <Text style={styles.meta} numberOfLines={1}>{w.meta}</Text> : null}
        </View>
        <ExecRing pct={w.ring} text={w.ringText} />
      </View>
    );
  }

  // 战绩卡（有 spark 阶梯 或 sub 一句话的）：宽/半都用同一套内容，只调密度。
  // 这几张是「可切换宽窄」的那批，内容本身简单（数字 + 阶梯/一句话），
  // 切尺寸不该换一套完全不同的布局，只把字号和阶梯放宽。
  if (w.spark || w.sub) {
    return (
      <View style={styles.tallyBd}>
        <View style={styles.wt}>
          <View style={styles.wi}>
            <MaterialCommunityIcons name={w.icon as any} size={19} color="#2F6FD0" />
          </View>
          <Text style={styles.wName} numberOfLines={1}>{w.name}</Text>
          {w.right ? (
            <Text style={styles.wRight} numberOfLines={1}>{w.right}</Text>
          ) : null}
        </View>
        <View style={[styles.wbig, w.size === 'wide' && styles.wbigWide]}>
          <Text style={[styles.wbigNum, w.size === 'wide' && styles.wbigNumWide]}>{w.num}</Text>
          <Text style={styles.wbigUnit}>{w.unit}</Text>
        </View>
        {w.spark ? (
          <View style={[styles.wspark, w.size === 'wide' && styles.wsparkWide]}>
            {w.spark.map((h, i) => (
              <View
                key={i}
                style={[
                  styles.wsparkBar,
                  { height: `${h}%` },
                  w.lit !== undefined && i >= w.lit ? styles.wsparkBarOff : null,
                ]}
              />
            ))}
          </View>
        ) : w.sub ? (
          <Text style={styles.wsub} numberOfLines={1}>{w.sub}</Text>
        ) : null}
      </View>
    );
  }

  // 通栏：图标 + 名字 + 大数字 + 说明 / 进度条（跳绳积累 / 本周执行 之外的通用宽卡）
  if (w.size === 'wide') {
    return (
      <>
        <CardHead w={w} />
        <View style={styles.wideNum}>
          <Text style={styles.wn}>{w.num}</Text>
          <Text style={styles.wu}>{w.unit}</Text>
        </View>
        <Meta w={w} />
      </>
    );
  }

  // 半栏兜底（当前所有卡都在上面 return 了，这里留着防未来加卡）
  return (
    <>
      <CardHead w={w} />
      <View style={styles.wbig}>
        <Text style={styles.wbigNum}>{w.num}</Text>
        <Text style={styles.wbigUnit}>{w.unit}</Text>
      </View>
    </>
  );
}

/**
 * 卡片里的小环状进度：和报告页那个大环同一套画法（底环 + 圆头进度弧，
 * 从 12 点开始顺时针），只是缩小到 60px，塞进 150 高的卡片右上角。
 *
 * 环内放「完成组数 / 计划组数」而不是再写一遍百分比 ——
 * 左边大数字已经是百分比，环里重复同一个数等于白占一块地方。
 */
const RING_SIZE = 84;
const RING_STROKE = 8;
const RING_R = (RING_SIZE - RING_STROKE) / 2;
const RING_CIRC = 2 * Math.PI * RING_R;

function ExecRing({ pct, text }: { pct: number; text?: string }) {
  // 夹紧到 0-100：数据异常时环也不会画过头
  const safe = Math.max(0, Math.min(100, pct));
  const dash = (RING_CIRC * safe) / 100;

  return (
    <View style={styles.execRing}>
      <Svg width={RING_SIZE} height={RING_SIZE}>
        <Circle
          cx={RING_SIZE / 2} cy={RING_SIZE / 2} r={RING_R}
          stroke="#E8F0FC" strokeWidth={RING_STROKE} fill="none"
        />
        {safe > 0 && (
          <Circle
            cx={RING_SIZE / 2} cy={RING_SIZE / 2} r={RING_R}
            stroke={safe >= 100 ? C.done : C.primary}
            strokeWidth={RING_STROKE}
            strokeDasharray={`${dash} ${RING_CIRC - dash}`}
            strokeLinecap="round"
            fill="none"
            transform={`rotate(-90 ${RING_SIZE / 2} ${RING_SIZE / 2})`}
          />
        )}
      </Svg>
      {text ? (
        <View pointerEvents="none" style={styles.execRingCenter}>
          <Text style={styles.execRingText}>{text}</Text>
        </View>
      ) : null}
    </View>
  );
}

function CardHead({ w }: { w: Widget }) {
  return (
    <View style={styles.wt}>
      <View style={styles.wi}>
        <MaterialCommunityIcons name={w.icon as any} size={19} color="#2F6FD0" />
      </View>
      <View style={styles.wtt}>
        <Text style={styles.wName} numberOfLines={1}>{w.name}</Text>
        {w.desc ? <Text style={styles.wDesc} numberOfLines={1}>{w.desc}</Text> : null}
      </View>
    </View>
  );
}

function Meta({ w }: { w: Widget }) {
  if (!w.meta && !w.pct) return null;
  return (
    <>
      {w.meta ? <Text style={styles.meta} numberOfLines={1}>{w.meta}</Text> : null}
      {w.pct ? (
        <View style={styles.bar}>
          <View style={[styles.barFill, { width: `${w.pct}%` }]} />
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  // 白底，和内容库页面统一（2026-11 统一过一轮；后续想加底色在这一处改）
  screen: { flex: 1, backgroundColor: C.bg },
  // 左右留白 20、上边 10：与内容库完全一致，两个页面切换时标题左沿对得上
  content: { paddingHorizontal: 20, paddingTop: 10, paddingBottom: 18 },

  header: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    paddingTop: 2, paddingBottom: 16,
  },
  headText: { flex: 1 },
  // 以下三行字号 / 行高 / 颜色与内容库首页保持同一套，改动时两页一起改
  cap: { fontSize: 9.5, letterSpacing: 2.4, color: C.primary, fontWeight: '800' },
  title: {
    fontSize: 28, lineHeight: 34, marginTop: 6, marginBottom: 5,
    color: C.text, fontWeight: '800', letterSpacing: -0.4,
  },
  sub: { fontSize: 11.5, color: C.gray },
  acts: { flexDirection: 'row', gap: 8 },

  // 阴影层与裁切层必须分开：同一层加了 overflow:'hidden' 会把 iOS 阴影一起裁掉
  pinWrap: {
    borderRadius: 26,
    backgroundColor: '#1E539C',
    boxShadow: '0 12px 26px rgba(23, 63, 128, 0.26)',
    marginBottom: GAP,
  },
  pin: {
    height: PIN_H,
    borderRadius: 26,
    paddingTop: 15, paddingHorizontal: 18, paddingBottom: 13,
    overflow: 'hidden',
    backgroundColor: '#1E539C',
  },
  pinGrad: { position: 'absolute', left: -1, right: -1, top: -1, bottom: -1 },
  pinRingBig: {
    position: 'absolute', width: 170, height: 170, borderRadius: 85,
    borderWidth: 22, borderColor: 'rgba(255,255,255,0.08)',
    right: -46, top: -56,
  },
  pinRingSmall: {
    position: 'absolute', width: 110, height: 110, borderRadius: 55,
    borderWidth: 14, borderColor: 'rgba(255,255,255,0.06)',
    right: 26, bottom: -58,
  },

  pinTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  // 卡片右上角的「做规划」：白底小胶囊，压在深蓝渐变上才够跳
  planBtn: {
    marginLeft: 'auto',
    height: 27, borderRadius: 14, paddingHorizontal: 13,
    backgroundColor: '#FFFFFF',
    alignItems: 'center', justifyContent: 'center',
  },
  planBtnText: { fontSize: 11, fontWeight: '800', color: '#1D4F95' },
  pinIco: {
    width: 34, height: 34, borderRadius: 11,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center', justifyContent: 'center',
  },
  // 标题行只留「我的运动」：说明文字已经挪到主数字左边，这里不需要第二行了
  pinName: { fontSize: 18, color: '#FFFFFF', fontWeight: '800', letterSpacing: 0.4 },

  /* 主数字：累计跳绳次数 */
  heroRow: {
    flexDirection: 'row', alignItems: 'flex-end',
    marginTop: 7,
  },
  heroNum: {
    fontSize: 36, lineHeight: 42, color: '#FFFFFF', fontWeight: '800',
    letterSpacing: -1.2, fontVariant: ['tabular-nums'], flexShrink: 1,
  },
  // 「累计跳绳」贴在数字左边，和数字底部同一条线，不额外占一行
  heroTag: {
    fontSize: 11, color: 'rgba(255,255,255,0.74)', fontWeight: '600',
    marginRight: 7, marginBottom: 8,
  },
  heroUnit: {
    fontSize: 12, color: 'rgba(255,255,255,0.9)',
    fontWeight: '700', marginLeft: 4, marginBottom: 6,
  },

  /* 三列副指标 */
  pinStats: { flexDirection: 'row', marginTop: 8 },
  ps: { flex: 1 },
  psLabel: { fontSize: 8.5, color: 'rgba(255,255,255,0.66)' },
  psValueRow: {
    flexDirection: 'row', alignItems: 'baseline', gap: 2, marginTop: 2,
  },
  psNum: {
    fontSize: 14, lineHeight: 18, color: '#FFFFFF', fontWeight: '800',
    letterSpacing: -0.2, fontVariant: ['tabular-nums'],
  },
  psUnit: { fontSize: 9, color: 'rgba(255,255,255,0.76)' },

  /* 14 根柱 + 左侧说明 */
  sparkRow: {
    flexDirection: 'row', alignItems: 'flex-end', gap: 8,
    marginTop: 'auto',
  },
  sparkCap: {
    width: 54, fontSize: 8, lineHeight: 11,
    color: 'rgba(255,255,255,0.6)',
  },
  spark: {
    flex: 1, flexDirection: 'row', alignItems: 'flex-end', gap: 2,
    height: 26,
  },
  sparkBar: {
    flex: 1, backgroundColor: 'rgba(255,255,255,0.42)',
    borderTopLeftRadius: 3, borderTopRightRadius: 3,
  },
  /** 今天那根点亮，其余压到 42%，读起来是"今天在哪" */
  sparkBarToday: { backgroundColor: '#FFFFFF' },

  sechead: {
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: 3, paddingTop: 14, paddingBottom: 9,
  },
  secTitle: { fontSize: 11, color: '#16325C', fontWeight: '800', letterSpacing: 0.3 },
  secHint: { fontSize: 9, color: '#87A3C8', marginLeft: 'auto' },
  secReset: { fontSize: 9.5, color: C.primary, fontWeight: '700', marginLeft: 8 },

  grid: { gap: GAP },

  // 编辑控制条：拖柄 + 宽窄切换 + 隐藏，放在卡片下方
  ctrl: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    marginTop: 8, marginBottom: 6,
  },
  // 拖柄：按住 300ms 进入拖拽
  handleWrap: {
    width: 34, height: 32, borderRadius: 10,
    backgroundColor: '#F2F5FC',
    alignItems: 'center', justifyContent: 'center',
  },
  pill: {
    height: 32, borderRadius: 16,
    backgroundColor: '#F2F5FC',
    flexDirection: 'row', alignItems: 'center', gap: 4,
    paddingHorizontal: 10,
  },
  pillOff: { backgroundColor: '#F7F9FC' },
  pillText: { fontSize: 10.5, color: '#2F6FD0', fontWeight: '600' },
  pillTextOff: { color: '#C9CED8' },

  hiddenEntry: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingHorizontal: 12, paddingVertical: 12, marginTop: 14,
    borderRadius: 14, backgroundColor: '#F7F9FC',
  },
  hiddenEntryText: { fontSize: 11, color: '#7C8698', fontWeight: '600' },
  hiddenList: {
    marginTop: 8, borderRadius: 14, backgroundColor: '#F7F9FC',
    paddingHorizontal: 12, paddingVertical: 4,
  },
  hiddenItem: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#EEF0F4',
  },
  hiddenItemName: { fontSize: 12, color: '#5E6675', flex: 1 },
  restoreBtn: {
    paddingHorizontal: 12, paddingVertical: 5, borderRadius: 13,
    backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#CFE0F8',
  },
  restoreText: { fontSize: 11, color: '#2F6FD0', fontWeight: '600' },

  card: {
    height: HEIGHT,
    borderRadius: 22,
    backgroundColor: '#FFFFFF',
    borderWidth: 1, borderColor: '#DCE9FA',
    padding: 15,
    overflow: 'hidden',
  },
  // 装饰圆环：留在卡片内、被裁掉一半，观感是角落的一道光弧
  cardRing: {
    position: 'absolute', width: 96, height: 96, borderRadius: 48,
    borderWidth: 13, borderColor: 'rgba(47,111,208,0.05)',
    right: -26, top: -28,
  },

  wt: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  wi: {
    width: 36, height: 36, borderRadius: 11,
    backgroundColor: '#D8E8FF',
    alignItems: 'center', justifyContent: 'center',
  },
  wtt: { flex: 1 },
  wName: { fontSize: 12.5, color: '#16325C', fontWeight: '800' },
  wDesc: { fontSize: 9.5, color: '#87A3C8', marginTop: 3 },

  // 跳绳
  jumpBd: { flexDirection: 'row', alignItems: 'flex-end', marginTop: 'auto' },
  jumpLeft: { flex: 1 },
  jumpBigRow: { flexDirection: 'row', alignItems: 'flex-end' },
  jumpBig: { fontSize: 28, color: '#173F80', fontWeight: '800', letterSpacing: -0.5 },
  jumpUnit: { fontSize: 12, color: '#87A3C8', fontWeight: '600', marginLeft: 4, marginBottom: 4 },
  jumpMeta: { fontSize: 9, color: '#87A3C8', marginTop: 4 },
  jumpBars: { flexDirection: 'row', alignItems: 'flex-end', gap: 4, height: 48 },
  jumpBar: { width: 9, backgroundColor: '#6FA6E8', borderTopLeftRadius: 4, borderTopRightRadius: 4 },

  // 三个数并排
  sportStats: { flexDirection: 'row', marginTop: 'auto' },
  st: { flex: 1, alignItems: 'center', borderRightWidth: 1, borderRightColor: '#EEF0F4' },
  stLast: { borderRightWidth: 0 },
  stNum: { fontSize: 20, color: '#173F80', fontWeight: '800', letterSpacing: -0.3 },
  stUnit: { fontSize: 8.5, color: '#87A3C8', marginTop: 2 },

  // 通栏数字
  wideNum: { flexDirection: 'row', alignItems: 'flex-end', gap: 5, marginTop: 'auto' },
  wn: { fontSize: 24, color: '#173F80', fontWeight: '800' },
  wu: { fontSize: 11, color: '#87A3C8', fontWeight: '600', marginBottom: 3 },

  /* 本周执行：左文字 / 右环 */
  execBd: { flexDirection: 'row', alignItems: 'center', flex: 1, gap: 8 },
  execLeft: { flex: 1, alignSelf: 'stretch', justifyContent: 'space-between' },
  // 不用 wideNum 的 marginTop:auto —— 这一列靠 space-between 分配，自动外边距会打架
  execNum: { flexDirection: 'row', alignItems: 'flex-end', gap: 5 },
  execRing: { width: RING_SIZE, height: RING_SIZE, alignItems: 'center', justifyContent: 'center' },
  execRingCenter: {
    position: 'absolute', top: 0, right: 0, bottom: 0, left: 0,
    alignItems: 'center', justifyContent: 'center',
  },
  execRingText: {
    fontSize: 13, fontWeight: '700', color: '#173F80',
    fontVariant: ['tabular-nums'],
  },

  meta: { fontSize: 10, color: '#87A3C8', marginTop: 7 },
  bar: {
    height: 5, borderRadius: 99, backgroundColor: '#EEF4FD',
    marginTop: 8, overflow: 'hidden',
  },
  barFill: { height: 5, borderRadius: 99, backgroundColor: '#5B9BEF' },

  // 半栏
  wname: { fontSize: 11.5, color: '#16325C', fontWeight: '800', marginTop: 8 },
  wbig: { flexDirection: 'row', alignItems: 'flex-end', marginTop: 'auto' },
  wbigNum: { fontSize: 21, color: '#173F80', fontWeight: '800' },
  wbigUnit: { fontSize: 11, color: '#87A3C8', fontWeight: '600', marginLeft: 3, marginBottom: 3 },
  // 22 而不是设计稿的 26：安卓 Text 自带 font padding，四段加起来会顶破 150 的内高
  wspark: { flexDirection: 'row', alignItems: 'flex-end', gap: 3, height: 22, marginTop: 8 },
  wsparkBar: {
    flex: 1, backgroundColor: '#2F6FD0',
    borderTopLeftRadius: 2, borderTopRightRadius: 2,
  },
  // 未点亮的段：浅蓝，和点亮的主蓝拉开层级，但仍看得见轮廓
  wsparkBarOff: { backgroundColor: '#D6E6FA' },
  // 小卡右上角的小字（最高成绩）
  wRight: {
    marginLeft: 'auto', fontSize: 9, fontWeight: '600',
    color: '#87A3C8', flexShrink: 1,
  },
  // 没有柱状图时的底部说明，占住和柱状图一样的高度，四张卡才对得齐
  wsub: { fontSize: 9.5, color: '#87A3C8', marginTop: 8, height: 22, lineHeight: 22 },

  // 战绩卡（宽窄切换）：容器 + 宽版密度
  tallyBd: { flex: 1 },
  // 宽版：数字更大、阶梯更高，利用横向空间
  wbigWide: { marginTop: 14 },
  wbigNumWide: { fontSize: 30 },
  wsparkWide: { height: 34, marginTop: 12 },
});

/** memo：常驻 tab 页，props 只有 onSoon（稳定引用），父级重渲染时整页可以跳过 */
export default memo(GrowthScreen);
