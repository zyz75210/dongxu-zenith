import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert, Keyboard, KeyboardAvoidingView, Modal, Platform, ScrollView, StyleSheet, Text,
  TextInput, TouchableOpacity, View,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { C } from '../theme';
import {
  computeStats, durationWord, formatClock, formatDuration, MODE_WORD, STANDARD,
  type Workout, type WorkoutStats,
} from '../workout';
import { jumpStyleLabel, type JumpStyle } from '../jumpStyle';
import { dateKeyOf } from '../utils/date';
import { formatTotalDuration, groupDigits, type Totals } from '../totals';

/**
 * 解析成绩页搜索输入。和主页的 parseDateInput 不同：
 *   这里支持「只输月份」和「完整年月日」两种，返回归一化的范围键。
 *   - 2026.11       → { year: 2026, month: 10 }（筛整月）
 *   - 2026.11.25    → { year: 2026, month: 10, day: 25 }（筛单天）
 *   - 20261125      → 同上（8 位数字按 YYYYMMDD 切）
 * 认不出返回 null。
 */
function parseWorkoutQuery(raw: string): { year: number; month: number; day?: number } | null {
  const s = raw.trim();
  if (!s) return null;

  let parts: number[];
  if (/[./\-\s年月]/.test(s)) {
    parts = s.split(/[./\-\s年月]+/).filter(Boolean).map(Number);
  } else if (/^\d{8}$/.test(s)) {
    parts = [Number(s.slice(0, 4)), Number(s.slice(4, 6)), Number(s.slice(6, 8))];
  } else if (/^\d{6}$/.test(s)) {
    // 6 位数字：YYYYMM
    parts = [Number(s.slice(0, 4)), Number(s.slice(4, 6))];
  } else {
    return null;
  }

  if (parts.some((n) => !Number.isInteger(n))) return null;
  const y = parts[0];
  const m = parts[1];
  if (y < 1900 || y > 2999 || m < 1 || m > 12) return null;

  // 只有年月
  if (parts.length === 2) return { year: y, month: m - 1 };

  // 年月日
  const d = parts[2];
  if (d < 1 || d > new Date(y, m, 0).getDate()) return null;
  return { year: y, month: m - 1, day: d };
}

/**
 * 一个日期分组：一天一组。
 *
 * 之前是按「今天 / 昨天 / 某年某月」分组 —— 月份那组会把整月十几次训练
 * 平铺出来，翻记录要一直滑。改成一天一组、默认只展开最近一天，
 * 一屏能看见十几天，想细看再点开。
 */
type Group = {
  key: string;
  title: string;
  items: Workout[];
  /** 这天的累计个数，写在组头 */
  total: number;
};

type Props = {
  active: boolean;
  workouts: Workout[];
  /** 累计数据：不随记录删除而减少 */
  totals: Totals;
  onBack: () => void;
  onRename: (id: string, name: string) => void;
  onDelete: (id: string) => void;
  /** 批量删除（编辑模式） */
  onDeleteMany: (ids: string[]) => void;
  /** 清零累计数据（编辑模式里明确确认后才调） */
  onResetTotals: () => void;
  /**
   * 本月训练次数：由 App 从按天汇总（daily）加出来的。
   * 不在这里用明细现算 —— 明细只留 300 条，跨月时会被裁，数字会变小。
   */
  monthSessions: number;
  /**
   * 历史最长连击（只数训练日，休息日只接不数）。
   * 由 App 用和积累页同一个函数算好传进来 ——
   * 本页若自己按训练记录再数一遍，只排计划、不进训练页的用户会看到一个偏小的数。
   */
  streakBest: number;
};

const pad2 = (n: number) => String(n).padStart(2, '0');

/** 组的标题：今天 / 昨天 / 12月2日 / 2025年12月2日 */
function groupTitleOf(key: string, now: Date): string {
  const todayKey = dateKeyOf(now);
  const yesterday = new Date(now.getTime() - 86400000);
  if (key === todayKey) return '今天';
  if (key === dateKeyOf(yesterday)) return '昨天';

  const [y, m, d] = key.split('-').map(Number);
  return y === now.getFullYear()
    ? `${m} 月 ${d} 日`
    : `${y} 年 ${m} 月 ${d} 日`;
}

/**
 * 成绩页：训练记录的单一入口。
 *
 * 训练页底部「成绩」和右上角三点里的「历史成绩」都指向这里 ——
 * 两个入口、一个页面，不会出现两套各自维护的记录。
 *
 * 版式：顶部一块统计（本月次数 / 连续天数 / 两种跳法的最好成绩 / 四项累计），
 * 下面按天折叠的记录。统计置顶是因为「我最近练得怎么样」比
 * 「我 11 月 23 日练了什么」更常被看。
 *
 * 右上角「编辑」进入批量删除模式；累计数据（总个数 / 时长 / 次数 / 运动天数）和
 * 四个档位的最好成绩不随记录删除而减少。
 * 累计数据**不开放手改** —— 那一屏只提供一个「历史记录归零」，避免数字被改得对不上记录。
 */
function WorkoutListScreen({
  active, workouts, totals, onBack, onRename, onDelete, onDeleteMany, onResetTotals,
  streakBest, monthSessions,
}: Props) {
  /** 正在改名的记录；null = 弹窗关着 */
  const [renaming, setRenaming] = useState<Workout | null>(null);
  const [draft, setDraft] = useState('');
  /** 页面内轻提示（视频待开发、统计口径说明都用它） */
  const [toast, setToast] = useState('');
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  /** 搜索：右上角搜索按钮 → 顶栏换成输入框 → 按日期筛本页记录 */
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const [searchErr, setSearchErr] = useState<string | null>(null);

  /** 展开的日期组；默认只展开最近一天 */
  const [open, setOpen] = useState<Set<string>>(new Set());
  /** 是否已经做过「默认展开最近一天」这件事 */
  const inited = useRef(false);

  /** 批量删除模式 */
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const showToast = useCallback((text: string) => {
    setToast(text);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 2600);
  }, []);

  useEffect(() => () => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
  }, []);

  const stats: WorkoutStats = useMemo(() => computeStats(workouts), [workouts]);

  /** 累计时长的显示单位（<1 小时用分钟，否则小时一位小数） */
  const dur = useMemo(() => formatTotalDuration(totals.totalDuration), [totals.totalDuration]);

  /** 当前搜索条件（null = 没在筛选，显示全部） */
  const filter = useMemo(() => parseWorkoutQuery(query), [query]);

  /**
   * 过滤 + 按天分组。
   * 组按日期倒序，组内按时间倒序。
   */
  const groups = useMemo<Group[]>(() => {
    let list = workouts;
    if (filter) {
      list = workouts.filter((w) => {
        const d = new Date(w.at);
        if (d.getFullYear() !== filter.year || d.getMonth() !== filter.month) return false;
        if (filter.day !== undefined && d.getDate() !== filter.day) return false;
        return true;
      });
    }

    const sorted = [...list].sort((a, b) => b.at - a.at);
    const map = new Map<string, Group>();
    const out: Group[] = [];
    const now = new Date();

    for (const w of sorted) {
      const key = dateKeyOf(new Date(w.at));
      let g = map.get(key);
      if (!g) {
        g = { key, title: groupTitleOf(key, now), items: [], total: 0 };
        map.set(key, g);
        out.push(g);
      }
      g.items.push(w);
      g.total += Math.max(0, Math.round(w.count || 0));
    }
    return out;
  }, [workouts, filter]);

  /*
   * 首次进页面（或记录刚加载完）默认展开最近一天。
   * 搜索到某一天时也自动展开那组 —— 不然筛完看到标题却看不见内容，像是没筛到。
   */
  useEffect(() => {
    if (groups.length === 0) return;
    if (!inited.current) {
      inited.current = true;
      setOpen(new Set([groups[0].key]));
      return;
    }
    if (filter?.day !== undefined) {
      const hit = groups.find((g) => {
        const [y, m, d] = g.key.split('-').map(Number);
        return y === filter.year && m - 1 === filter.month && d === filter.day;
      });
      if (hit) setOpen((prev) => (prev.has(hit.key) ? prev : new Set(prev).add(hit.key)));
    }
  }, [groups, filter]);

  const toggleGroup = useCallback((key: string) => {
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }, []);

  const openSearch = () => {
    setQuery('');
    setSearchErr(null);
    setSearching(true);
  };

  const closeSearch = () => {
    Keyboard.dismiss();
    setSearching(false);
    setQuery('');
    setSearchErr(null);
  };

  /** 回车执行：合法就留在本页筛选，不合法报错 */
  const runSearch = () => {
    const p = parseWorkoutQuery(query);
    if (!p) {
      setSearchErr('没认出这个日期，格式如 2026.11 或 2026.11.25');
      return;
    }
    Keyboard.dismiss();
    setSearching(false);
    setSearchErr(null);
  };

  const changeQuery = (t: string) => {
    setQuery(t);
    if (searchErr) setSearchErr(null);
  };

  const openRename = useCallback((w: Workout) => {
    setRenaming(w);
    setDraft(w.name);
  }, []);

  const closeRename = useCallback(() => setRenaming(null), []);

  const submitRename = useCallback(() => {
    if (!renaming) return;
    const name = draft.trim();
    if (name) onRename(renaming.id, name);
    setRenaming(null);
  }, [renaming, draft, onRename]);

  /* ---- 批量删除 ---- */

  const enterSelect = () => {
    setSelectMode(true);
    setSelected(new Set());
    setSearching(false);
  };

  const exitSelect = () => {
    setSelectMode(false);
    setSelected(new Set());
  };

  const toggleSelect = useCallback((id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }, []);

  /** 当前可见（过滤后）的全部记录 id —— 全选只作用于看得见的那些 */
  const visibleIds = useMemo(
    () => groups.flatMap((g) => g.items.map((w) => w.id)),
    [groups],
  );
  const allSelected = visibleIds.length > 0 && selected.size === visibleIds.length;

  const toggleSelectAll = () => {
    setSelected(allSelected ? new Set() : new Set(visibleIds));
  };

  const confirmDelete = () => {
    const ids = [...selected];
    if (ids.length === 0) return;
    Alert.alert(
      `删除 ${ids.length} 条训练记录？`,
      '累计数据（总跳绳个数、训练时长、训练次数、运动天数）和两项最高成绩不会跟着减少，删完仍然是原来的数字。',
      [
        { text: '取消', style: 'cancel' },
        {
          text: '删除',
          style: 'destructive',
          onPress: () => {
            onDeleteMany(ids);
            setSelected(new Set());
            setSelectMode(false);
            showToast(`已删除 ${ids.length} 条记录`);
          },
        },
      ],
    );
  };

  const confirmResetTotals = () => {
    Alert.alert(
      '历史记录归零？',
      '四项累计（总跳绳个数、训练时长、训练次数、运动天数）和四个最好成绩都会归零，训练记录本身不受影响。这个操作不能撤销。',
      [
        { text: '取消', style: 'cancel' },
        {
          text: '归零',
          style: 'destructive',
          onPress: () => {
            onResetTotals();
            showToast('累计数据已归零');
          },
        },
      ],
    );
  };

  if (!active) return null;

  /**
   * 一种跳法的最好成绩：两个档位并排。
   *
   * 数据取自 `totals` 而不是从记录现算 —— 删掉创纪录那条记录，
   * 这里的号码不会跟着变小（成绩页和知识页速度段位读的是同一份）。
   */
  const renderBest = (style: JumpStyle) => {
    const std = STANDARD[style];
    const timer = style === 'alternate' ? totals.bestAlternate30 : totals.bestTogether60;
    const fast = style === 'alternate' ? totals.bestAlternateCount : totals.bestTogetherCount;
    return (
      <View style={styles.bestRow} key={style}>
        <Text style={styles.bestStyle}>{jumpStyleLabel(style)}</Text>

        <View style={styles.bestItem}>
          <Text style={styles.bestCond}>{durationWord(std.timerTarget)}</Text>
          <Text style={styles.bestValue}>
            {timer ? `${groupDigits(timer.count)} 个` : '—'}
          </Text>
        </View>

        <View style={styles.bestItem}>
          <Text style={styles.bestCond}>{std.countTarget} 个</Text>
          <Text style={styles.bestValue}>
            {fast ? formatDuration(fast.seconds) : '—'}
          </Text>
        </View>
      </View>
    );
  };

  return (
    <View style={styles.root}>
      {searching ? (
        <View style={styles.header}>
          <View style={[styles.searchField, searchErr ? styles.searchFieldErr : null]}>
            <Ionicons name="search" size={15} color={C.gray} />
            <TextInput
              style={styles.searchInput}
              value={query}
              onChangeText={changeQuery}
              placeholder="例如 2026.11 或 2026.11.25"
              placeholderTextColor={C.gray}
              keyboardType="numbers-and-punctuation"
              autoFocus
              autoCorrect={false}
              maxLength={10}
              returnKeyType="search"
              onSubmitEditing={runSearch}
              selectionColor={C.primary}
            />
            {query.length > 0 && (
              <TouchableOpacity
                onPress={() => changeQuery('')}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Ionicons name="close-circle" size={15} color={C.gray} />
              </TouchableOpacity>
            )}
          </View>

          <TouchableOpacity
            activeOpacity={0.6}
            onPress={runSearch}
            disabled={!filter}
            hitSlop={{ top: 10, bottom: 10, left: 8, right: 8 }}
          >
            <Text style={[styles.searchGo, !filter && styles.searchGoOff]}>筛选</Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={closeSearch}
            activeOpacity={0.6}
            hitSlop={{ top: 10, bottom: 10, left: 8, right: 8 }}
          >
            <Text style={styles.searchCancel}>取消</Text>
          </TouchableOpacity>
        </View>
      ) : selectMode ? (
        <View style={styles.header}>
          <TouchableOpacity
            style={styles.headerTextBtn}
            activeOpacity={0.6}
            onPress={exitSelect}
            accessibilityRole="button"
            accessibilityLabel="退出编辑"
          >
            <Text style={styles.headerTextBtnLabel}>取消</Text>
          </TouchableOpacity>
          <Text style={styles.title}>
            {selected.size > 0 ? `已选 ${selected.size} 条` : '选要删的记录'}
          </Text>
          <TouchableOpacity
            style={styles.headerTextBtn}
            activeOpacity={0.6}
            onPress={toggleSelectAll}
            accessibilityRole="button"
            accessibilityLabel={allSelected ? '取消全选' : '全选'}
          >
            <Text style={styles.headerTextBtnLabel}>{allSelected ? '全不选' : '全选'}</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <View style={styles.header}>
          <TouchableOpacity
            style={styles.backBtn}
            activeOpacity={0.8}
            onPress={onBack}
            accessibilityRole="button"
            accessibilityLabel="返回"
          >
            <Ionicons name="chevron-back" size={20} color={C.text} />
          </TouchableOpacity>
          <Text style={styles.title}>成绩</Text>
          <TouchableOpacity
            style={styles.searchBtn}
            activeOpacity={0.7}
            onPress={openSearch}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityRole="button"
            accessibilityLabel="按日期搜索成绩"
          >
            <Ionicons name="search" size={18} color={C.text} />
          </TouchableOpacity>
          {/*
            「编辑」常驻可点，不因为没有记录就变灰。
            没记录时进去仍然有意义 —— 那一屏能看到累计数据、也能清零，
            而变灰只是一个说不清原因的"点不动"。
          */}
          <TouchableOpacity
            style={styles.editBtn}
            activeOpacity={0.7}
            onPress={enterSelect}
            hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
            accessibilityRole="button"
            accessibilityLabel="编辑，批量删除训练记录"
          >
            <Text style={styles.editBtnText}>编辑</Text>
          </TouchableOpacity>
        </View>
      )}

      {searchErr ? (
        <View style={styles.searchErrSlot}>
          <Text style={styles.searchErr}>{searchErr}</Text>
        </View>
      ) : null}

      <ScrollView
        style={styles.list}
        contentContainerStyle={[
          styles.listContent,
          selectMode && styles.listContentWithBar,
        ]}
        showsVerticalScrollIndicator={false}
      >
        {selectMode ? (
          /*
           * 编辑模式：统计卡换成累计数据。
           * 这一屏用户正在决定"删什么"，需要看见"删了会动哪些、不会动哪些" ——
           * 累计数据就是这里唯一不跟着删的东西，所以摆在这儿并给一个清零入口。
           */
          <View style={styles.totalsCard}>
            <View style={styles.totalsHead}>
              <Text style={styles.totalsTitle}>累计数据</Text>
              <Text style={styles.totalsHint}>删记录不影响这里</Text>
            </View>

            {/*
              这一屏只读：累计值是"发生过什么"的记录，手改会让它和下面列出的训练记录对不上。
              唯一允许的操作是整体归零。
            */}
            <View style={styles.totalsRow}>
              <Text style={styles.totalsLabel}>历史总跳绳</Text>
              <View style={styles.totalsValueRow}>
                <Text style={styles.totalsValue}>{groupDigits(totals.totalJumps)}</Text>
                <Text style={styles.totalsUnit}>个</Text>
              </View>
            </View>

            <View style={styles.totalsRow}>
              <Text style={styles.totalsLabel}>累计训练时长</Text>
              <View style={styles.totalsValueRow}>
                <Text style={styles.totalsValue}>{dur.num}</Text>
                <Text style={styles.totalsUnit}>{dur.unit}</Text>
              </View>
            </View>

            <View style={styles.totalsRow}>
              <Text style={styles.totalsLabel}>累计训练次数</Text>
              <View style={styles.totalsValueRow}>
                <Text style={styles.totalsValue}>{totals.totalSessions}</Text>
                <Text style={styles.totalsUnit}>次</Text>
              </View>
            </View>

            <View style={styles.totalsRow}>
              <Text style={styles.totalsLabel}>累计运动天数</Text>
              <View style={styles.totalsValueRow}>
                <Text style={styles.totalsValue}>{totals.activeDays}</Text>
                <Text style={styles.totalsUnit}>天</Text>
              </View>
            </View>

            <View style={styles.totalsRow}>
              <Text style={styles.totalsLabel}>换脚跳 30 秒最高</Text>
              <View style={styles.totalsValueRow}>
                <Text style={styles.totalsValue}>
                  {totals.bestAlternate30 ? groupDigits(totals.bestAlternate30.count) : '—'}
                </Text>
                {totals.bestAlternate30 ? <Text style={styles.totalsUnit}>个</Text> : null}
              </View>
            </View>

            <View style={styles.totalsRow}>
              <Text style={styles.totalsLabel}>并脚跳 1 分钟最高</Text>
              <View style={styles.totalsValueRow}>
                <Text style={styles.totalsValue}>
                  {totals.bestTogether60 ? groupDigits(totals.bestTogether60.count) : '—'}
                </Text>
                {totals.bestTogether60 ? <Text style={styles.totalsUnit}>个</Text> : null}
              </View>
            </View>

            <Text style={styles.totalsLock}>累计数据不可修改，只能整体归零</Text>

            <TouchableOpacity
              style={styles.resetBtn}
              activeOpacity={0.6}
              onPress={confirmResetTotals}
              accessibilityRole="button"
              accessibilityLabel="历史记录归零"
            >
              <Ionicons name="refresh-outline" size={13} color={C.danger} />
              <Text style={styles.resetText}>历史记录归零</Text>
            </TouchableOpacity>
          </View>
        ) : (
          /*
            统计模块。
            点它会说明口径 —— 「最好成绩」不是所有训练里挑最大，
            只认两个固定档位，不说清楚会被当成算错了。
          */
          <TouchableOpacity
            style={styles.statsCard}
            activeOpacity={0.9}
            onPress={() => showToast(
              `只有标准档位参与评比：换脚跳 ${durationWord(STANDARD.alternate.timerTarget)} / ${STANDARD.alternate.countTarget} 个，`
              + `并脚跳 ${durationWord(STANDARD.together.timerTarget)} / ${STANDARD.together.countTarget} 个\n`
              + '最好成绩单独保存，删训练记录不会让它变小\n'
              + '累计次数算所有跳法；时长只算定时跳、定数跳',
            )}
          >
            <View style={styles.sumRow}>
              <View style={styles.sumItem}>
                <Text style={styles.sumLabel}>本月训练</Text>
                <View style={styles.sumValueRow}>
                  <Text style={styles.sumValue}>{monthSessions}</Text>
                  <Text style={styles.sumUnit}>次</Text>
                </View>
              </View>

              <View style={styles.sumDivider} />

              <View style={styles.sumItem}>
                {/*
                  标「最长连续」而不是「连续训练」：这个数取的是历史最长一段，
                  不是当前还在延续的连击（那个在首页）。写"连续训练"会让人
                  以为在说自己现在连着多少天。
                */}
                <Text style={styles.sumLabel}>最长连续</Text>
                <View style={styles.sumValueRow}>
                  <Text style={styles.sumValue}>{streakBest}</Text>
                  <Text style={styles.sumUnit}>天</Text>
                </View>
              </View>
            </View>

            <View style={styles.statsLine} />

            <View style={styles.bestHead}>
              <Text style={styles.bestHeadText}>最好成绩</Text>
              <Ionicons name="information-circle-outline" size={13} color={C.gray} />
            </View>

            {renderBest('alternate')}
            {renderBest('together')}

            {/*
              累计三项和最好成绩挨着放：都是"练了这么久，总共攒下多少"。
              总跳绳个数放在编辑模式的累计卡里，这一屏只留时长和次数两个最常看的。
            */}
            <View style={styles.statsLine} />

            <View style={styles.accHead}>
              <Text style={styles.bestHeadText}>累计</Text>
              <Text style={styles.accHint}>删记录不影响</Text>
            </View>

            <View style={styles.accRow}>
              {/* 累计跳绳是主角：占更宽的一栏、字号大一档，其余两项按比例让位 */}
              <View style={styles.accItemMain}>
                <Text style={styles.accLabel}>累计跳绳</Text>
                <View style={styles.accValueRow}>
                  <Text style={styles.accValueMain} numberOfLines={1}>{groupDigits(totals.totalJumps)}</Text>
                  <Text style={styles.accUnit}>个</Text>
                </View>
              </View>

              <View style={styles.accDivider} />

              <View style={styles.accItem}>
                <Text style={styles.accLabel}>训练时长</Text>
                <View style={styles.accValueRow}>
                  <Text style={styles.accValue} numberOfLines={1}>{dur.num}</Text>
                  <Text style={styles.accUnit}>{dur.unit}</Text>
                </View>
              </View>

              <View style={styles.accDivider} />

              <View style={styles.accItem}>
                <Text style={styles.accLabel}>训练次数</Text>
                <View style={styles.accValueRow}>
                  <Text style={styles.accValue} numberOfLines={1}>{totals.totalSessions}</Text>
                  <Text style={styles.accUnit}>次</Text>
                </View>
              </View>
            </View>
          </TouchableOpacity>
        )}

        {workouts.length === 0 ? (
          <View style={styles.empty}>
            <Ionicons name="pulse-outline" size={30} color={C.gray} />
            <Text style={styles.emptyTitle}>还没有训练记录</Text>
            <Text style={styles.emptyText}>去训练页开一次，成绩会自动存到这里</Text>
          </View>
        ) : groups.length === 0 ? (
          <View style={styles.empty}>
            <Ionicons name="search-outline" size={30} color={C.gray} />
            <Text style={styles.emptyTitle}>这个日期没有训练</Text>
            <Text style={styles.emptyText}>换个月份或日期再试试，或点取消回到全部</Text>
          </View>
        ) : (
          groups.map((g) => {
            // 编辑模式强制全展开：要勾选就不能把东西藏起来
            const isOpen = selectMode || open.has(g.key);
            return (
              <View key={g.key} style={styles.groupWrap}>
                <TouchableOpacity
                  style={styles.groupHeader}
                  activeOpacity={selectMode ? 1 : 0.6}
                  disabled={selectMode}
                  onPress={() => toggleGroup(g.key)}
                  accessibilityRole="button"
                  accessibilityLabel={`${g.title}，${g.items.length} 次，${isOpen ? '收起' : '展开'}`}
                >
                  <Text style={styles.groupTitle}>{g.title}</Text>
                  <Text style={styles.groupCount}>
                    {g.items.length} 次 · {groupDigits(g.total)} 个
                  </Text>
                  {!selectMode && (
                    <Ionicons
                      name={isOpen ? 'chevron-up' : 'chevron-down'}
                      size={14}
                      color={C.gray}
                    />
                  )}
                </TouchableOpacity>

                {isOpen && (
                  <View style={styles.groupBody}>
                    {g.items.map((w) => {
                      const checked = selected.has(w.id);
                      return (
                        <TouchableOpacity
                          key={w.id}
                          style={[styles.pill, checked && styles.pillChecked]}
                          activeOpacity={0.8}
                          onPress={() => (selectMode ? toggleSelect(w.id) : openRename(w))}
                        >
                          {/* 编辑模式左侧换成勾选圈；平时这里是开始时间 */}
                          {selectMode ? (
                            <View style={[styles.checkCircle, checked && styles.checkCircleOn]}>
                              {checked && (
                                <Ionicons name="checkmark" size={12} color={C.white} />
                              )}
                            </View>
                          ) : null}

                          <View style={styles.timeBox}>
                            <Text style={styles.timeText}>{formatClock(w.at)}</Text>
                          </View>

                          {/* 中：跳法 + 训练内容 / 成绩 */}
                          <View style={styles.pillMain}>
                            <Text style={styles.pillMeta} numberOfLines={1}>
                              {jumpStyleLabel(w.jumpStyle)} · {MODE_WORD[w.mode]}
                              {w.mode === 'timer'
                                ? ` ${durationWord(Math.round(w.target))}`
                                : ` ${w.target} 个`}
                            </Text>
                            <View style={styles.pillValueRow}>
                              <Text style={styles.pillCount}>{w.count}</Text>
                              <Text style={styles.pillCountUnit}>个</Text>
                              <Text style={styles.pillTime}>· {formatDuration(w.duration)}</Text>
                            </View>
                          </View>

                          {/* 右：视频回放（功能未开）；编辑模式下收起来，避免和勾选抢点击 */}
                          {!selectMode && (
                            <TouchableOpacity
                              style={styles.videoBtn}
                              activeOpacity={0.75}
                              onPress={() => showToast('视频回放功能还在开发')}
                              hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                            >
                              <Ionicons name="play" size={13} color={C.primary} />
                            </TouchableOpacity>
                          )}
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                )}
              </View>
            );
          })
        )}
      </ScrollView>

      {/* 编辑模式的底部操作条：只有这里有"删除"，平时不占地方 */}
      {selectMode ? (
        <View style={styles.bulkBar}>
          <Text style={styles.bulkHint}>
            {selected.size > 0 ? `已选 ${selected.size} 条` : '点记录左侧圆圈选择'}
          </Text>
          <TouchableOpacity
            style={[styles.bulkBtn, selected.size === 0 && styles.bulkBtnOff]}
            activeOpacity={selected.size === 0 ? 1 : 0.85}
            disabled={selected.size === 0}
            onPress={confirmDelete}
            accessibilityRole="button"
            accessibilityLabel={`删除选中的 ${selected.size} 条记录`}
          >
            <Ionicons name="trash-outline" size={14} color={C.white} />
            <Text style={styles.bulkBtnText}>删除</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {toast ? (
        <View style={[styles.toast, selectMode && styles.toastWithBar]} pointerEvents="none">
          <Text style={styles.toastText}>{toast}</Text>
        </View>
      ) : null}

      <Modal
        visible={!!renaming}
        transparent
        animationType="fade"
        onRequestClose={closeRename}
      >
        <KeyboardAvoidingView
          style={styles.modalMask}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>训练名称</Text>
            <TextInput
              style={styles.modalInput}
              value={draft}
              onChangeText={(v) => setDraft(v.slice(0, 40))}
              maxLength={40}
              autoFocus
              placeholder="给这次训练起个名字"
              placeholderTextColor={C.gray}
            />

            <TouchableOpacity
              style={styles.deleteRow}
              activeOpacity={0.7}
              onPress={() => {
                if (renaming) onDelete(renaming.id);
                setRenaming(null);
              }}
            >
              <Ionicons name="trash-outline" size={15} color={C.danger} />
              <Text style={styles.deleteText}>删除这条记录</Text>
            </TouchableOpacity>

            <View style={styles.modalBtns}>
              <TouchableOpacity style={styles.cancelBtn} activeOpacity={0.85} onPress={closeRename}>
                <Text style={styles.cancelText}>取消</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.okBtn} activeOpacity={0.85} onPress={submitRename}>
                <Text style={styles.okText}>保存</Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },

  header: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    paddingHorizontal: 16, paddingTop: 54, paddingBottom: 12,
  },
  backBtn: {
    width: 34, height: 34, borderRadius: 17,
    backgroundColor: C.soft,
    alignItems: 'center', justifyContent: 'center',
  },
  title: { flex: 1, fontSize: 19, fontWeight: '700', color: C.text },
  /** 右上角搜索按钮：和主页搜索图标同款圆形小钮 */
  searchBtn: {
    width: 34, height: 34, borderRadius: 17,
    backgroundColor: C.soft,
    alignItems: 'center', justifyContent: 'center',
  },
  /** 编辑：文字按钮而非图标 —— 「编辑」两个字比铅笔图标更直白 */
  editBtn: { paddingHorizontal: 4, paddingVertical: 6 },
  editBtnText: { fontSize: 13, fontWeight: '600', color: C.primary },
  headerTextBtn: { paddingHorizontal: 2, paddingVertical: 6, minWidth: 40 },
  headerTextBtnLabel: { fontSize: 13, color: C.primary, fontWeight: '600' },

  /* ---- 搜索栏（复用主页搜索的样式语言） ---- */
  searchField: {
    flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6,
    height: 36, borderRadius: 18, paddingHorizontal: 12,
    backgroundColor: C.soft,
  },
  searchFieldErr: { backgroundColor: '#FFF4F2' },
  searchInput: { flex: 1, fontSize: 14, color: C.text, paddingVertical: 0 },
  searchGo: { fontSize: 13, fontWeight: '600', color: C.primary, marginLeft: 12 },
  searchGoOff: { color: '#C4C9D2' },
  searchCancel: { fontSize: 13, color: C.sub, marginLeft: 12 },
  searchErrSlot: {
    paddingHorizontal: 16, paddingBottom: 6, marginTop: -6,
  },
  searchErr: { fontSize: 11, color: C.danger },

  /* ---- 日期分组 ---- */
  groupWrap: { marginTop: 12 },
  groupHeader: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    paddingHorizontal: 4, paddingVertical: 6,
  },
  groupTitle: { fontSize: 13, fontWeight: '700', color: C.text },
  groupCount: { flex: 1, fontSize: 11, color: C.sub },
  /**
   * 组内间距。
   * 之前每条记录直接排在分组容器里、没有任何间距，几条挤在一起像一整块 ——
   * 这里给 6：比组与组之间的 12 小一档，读起来是「同一天的几条」而不是两坨。
   */
  groupBody: { gap: 6 },

  list: { flex: 1 },
  listContent: { paddingHorizontal: 16, paddingBottom: 36 },
  /** 编辑模式底部多了操作条，多留出它的高度，否则最后一条被压在下面 */
  listContentWithBar: { paddingBottom: 96 },

  /* ---- 顶部统计 ---- */
  statsCard: {
    padding: 14, borderRadius: 18,
    backgroundColor: C.cardSoft,
  },
  sumRow: { flexDirection: 'row', alignItems: 'center' },
  sumItem: { flex: 1, alignItems: 'center', gap: 5 },
  sumLabel: { fontSize: 10.5, color: C.sub },
  sumValueRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 3 },
  sumValue: {
    fontSize: 24, fontWeight: '700', color: C.text,
    fontVariant: ['tabular-nums'], lineHeight: 27,
  },
  sumUnit: { fontSize: 10.5, color: C.sub, marginBottom: 3 },
  sumDivider: { width: 1, height: 30, backgroundColor: '#DFE6F5' },

  statsLine: { height: 1, backgroundColor: '#DFE6F5', marginVertical: 12 },
  bestHead: { flexDirection: 'row', alignItems: 'center', gap: 4, marginBottom: 8 },
  bestHeadText: { fontSize: 10.5, color: C.sub },

  bestRow: {
    flexDirection: 'row', alignItems: 'center',
    paddingVertical: 5,
  },
  bestStyle: { width: 52, fontSize: 11.5, color: C.text, fontWeight: '600' },
  bestItem: { flex: 1, flexDirection: 'row', alignItems: 'baseline', gap: 5 },
  bestCond: { fontSize: 10, color: C.gray, minWidth: 40 },
  bestValue: {
    fontSize: 12.5, color: C.text, fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },

  /* ---- 累计（普通模式，接在最好成绩下面） ---- */
  accHead: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    marginBottom: 8,
  },
  accHint: { fontSize: 9.5, color: C.gray },
  accRow: { flexDirection: 'row', alignItems: 'center' },
  /**
   * 累计跳绳占的主栏：1.7 : 1.15 : 1.15。
   * 主数字 22px 要放下「12,680 个」，侧栏 16px 要放下「128.5 小时」这类长值 ——
   * 按 375 屏算主栏约 116、侧栏约 78，两边都不溢出。
   */
  accItemMain: { flex: 1.7, gap: 4 },
  accItem: { flex: 1.15, gap: 4 },
  accLabel: { fontSize: 10, color: C.gray },
  accValueRow: { flexDirection: 'row', alignItems: 'baseline', gap: 3 },
  accValue: {
    fontSize: 16, fontWeight: '700', color: C.text,
    fontVariant: ['tabular-nums'], flexShrink: 1,
  },
  /** 主数字大一档，和知识页置顶卡同一个主次关系 */
  accValueMain: {
    fontSize: 22, fontWeight: '800', color: '#173F80',
    letterSpacing: -0.4, fontVariant: ['tabular-nums'],
  },
  accUnit: { fontSize: 10, color: C.sub },
  accDivider: { width: 1, height: 26, backgroundColor: '#DFE6F5', marginHorizontal: 10 },

  /* ---- 累计数据（编辑模式顶部） ---- */
  totalsCard: {
    padding: 14, borderRadius: 18,
    backgroundColor: C.cardSoft,
  },
  totalsHead: {
    flexDirection: 'row', alignItems: 'baseline', gap: 6, marginBottom: 10,
  },
  totalsTitle: { fontSize: 12.5, fontWeight: '700', color: C.text },
  totalsHint: { flex: 1, fontSize: 10, color: C.gray, textAlign: 'right' },
  totalsRow: {
    flexDirection: 'row', alignItems: 'center',
    paddingVertical: 6,
  },
  totalsLabel: { flex: 1, fontSize: 11.5, color: C.sub },
  totalsValueRow: { flexDirection: 'row', alignItems: 'baseline', gap: 3 },
  totalsValue: {
    fontSize: 14, fontWeight: '700', color: C.text,
    fontVariant: ['tabular-nums'],
  },
  totalsUnit: { fontSize: 10, color: C.sub },
  resetBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    alignSelf: 'flex-start',
    marginTop: 8, paddingVertical: 4,
  },
  resetText: { fontSize: 11.5, color: C.danger },
  /** 只读说明：告诉用户这里不能手改，免得以为点不动是坏了 */
  totalsLock: { fontSize: 10, color: C.gray, marginTop: 10 },

  /* ---- 记录胶囊 ---- */
  pill: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingVertical: 11, paddingLeft: 13, paddingRight: 11,
    borderRadius: 18,
    backgroundColor: C.soft,
  },
  pillChecked: { backgroundColor: '#E9F0FE' },
  checkCircle: {
    width: 20, height: 20, borderRadius: 10,
    alignItems: 'center', justifyContent: 'center',
    borderWidth: 1.5, borderColor: '#C6CDDA',
    backgroundColor: C.white,
  },
  checkCircleOn: { backgroundColor: C.primary, borderColor: C.primary },
  timeBox: { width: 42, alignItems: 'center' },
  timeText: {
    fontSize: 12.5, fontWeight: '700', color: C.text,
    fontVariant: ['tabular-nums'],
  },

  pillMain: { flex: 1, gap: 3 },
  pillMeta: { fontSize: 11, color: C.sub },
  pillValueRow: { flexDirection: 'row', alignItems: 'baseline', gap: 3 },
  pillCount: {
    fontSize: 17, fontWeight: '700', color: C.text,
    fontVariant: ['tabular-nums'], lineHeight: 20,
  },
  pillCountUnit: { fontSize: 10, color: C.sub },
  pillTime: {
    fontSize: 11, color: C.sub, marginLeft: 3,
    fontVariant: ['tabular-nums'],
  },

  videoBtn: {
    width: 38, height: 38, borderRadius: 19,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: C.white,
    borderWidth: 1, borderColor: '#E4EBF8',
  },

  /* ---- 批量操作条 ---- */
  bulkBar: {
    position: 'absolute', left: 0, right: 0, bottom: 0,
    flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingHorizontal: 16, paddingTop: 10, paddingBottom: 18,
    backgroundColor: C.white,
    borderTopWidth: 1, borderTopColor: '#EDF1F8',
  },
  bulkHint: { flex: 1, fontSize: 11.5, color: C.sub },
  bulkBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    height: 38, paddingHorizontal: 18, borderRadius: 19,
    backgroundColor: C.danger,
  },
  bulkBtnOff: { backgroundColor: '#E4C6C4' },
  bulkBtnText: { fontSize: 13, fontWeight: '600', color: C.white },

  empty: {
    alignItems: 'center', justifyContent: 'center', gap: 8,
    paddingHorizontal: 40, paddingTop: 50, paddingBottom: 40,
  },
  emptyTitle: { fontSize: 14, fontWeight: '600', color: C.text, marginTop: 4 },
  emptyText: { fontSize: 12, color: C.sub, textAlign: 'center', lineHeight: 18 },

  toast: {
    position: 'absolute', left: 24, right: 24, bottom: 40,
    paddingHorizontal: 14, paddingVertical: 11, borderRadius: 12,
    backgroundColor: 'rgba(32,36,49,0.92)',
  },
  toastWithBar: { bottom: 84 },
  toastText: { fontSize: 11.5, color: C.white, lineHeight: 17, textAlign: 'center' },

  modalMask: {
    flex: 1, backgroundColor: 'rgba(0,0,0,0.4)',
    alignItems: 'center', justifyContent: 'center',
    paddingHorizontal: 28,
  },
  modalCard: {
    width: '100%', borderRadius: 18, padding: 18, gap: 12,
    backgroundColor: C.white,
  },
  modalTitle: { fontSize: 14, fontWeight: '700', color: C.text },
  modalInput: {
    height: 44, borderRadius: 12, paddingHorizontal: 13,
    backgroundColor: C.soft, color: C.text, fontSize: 13,
  },
  deleteRow: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingVertical: 6,
  },
  deleteText: { fontSize: 12, color: C.danger },
  modalBtns: { flexDirection: 'row', gap: 10, marginTop: 2 },
  cancelBtn: {
    flex: 1, height: 44, borderRadius: 22,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: C.soft,
  },
  cancelText: { fontSize: 13, color: C.sub, fontWeight: '600' },
  okBtn: {
    flex: 1, height: 44, borderRadius: 22,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: C.primary,
  },
  okText: { fontSize: 13, color: C.white, fontWeight: '600' },
});

export default memo(WorkoutListScreen);
