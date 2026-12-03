import React, { memo, useMemo, useState } from 'react';
import {
  ScrollView, StyleSheet, Text, TouchableOpacity, View,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import Svg, {
  Defs, LinearGradient, Path, Rect, Stop,
} from 'react-native-svg';
import { C } from '../theme';
import {
  SPEED_META, SPEED_STAGES, type SpeedMode,
  nextSpeedTarget, speedGap, speedLevel, speedRatio,
} from '../content/speedGrades';

type Props = {
  /** 两个项目各自的历史最高成绩（换脚 30 秒 / 并脚 1 分钟） */
  best: Record<SpeedMode, number>;
  /** 从首页点进来时选中的跳法 */
  initialMode: SpeedMode;
  onBack: () => void;
};

const BLUE = C.primary;
const DEEP = '#2A5FAE';
const LOCK = '#C7C9D2';
const MODES: SpeedMode[] = ['alternate', 'together'];

/**
 * 速度段位地图。
 *
 * 和花样地图的区别：花样是「9 段 × 若干动作」的清单，每段要展开看动作；
 * 速度每段只有一个次数门槛，所以不做手风琴，直接一列阶梯 ——
 * 眼睛从上往下扫，就知道自己在哪一段、下一段还差几次。
 */
function SpeedMapScreen({ best, initialMode, onBack }: Props) {
  const [mode, setMode] = useState<SpeedMode>(initialMode);

  const meta = SPEED_META[mode];
  const score = Math.max(0, best[mode] || 0);
  const level = useMemo(() => speedLevel(score, mode), [score, mode]);
  const next = nextSpeedTarget(level, mode);
  const gap = speedGap(score, level, mode);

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
        <Text style={styles.headerTitle}>速度段位地图</Text>
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollBody}
        showsVerticalScrollIndicator={false}
      >
        {/* 头部：和首页速度卡同一套深蓝渐变，进来不会觉得换了一个产品 */}
        <View style={styles.hero}>
          <Svg style={styles.heroBg} preserveAspectRatio="none" pointerEvents="none">
            <Defs>
              <LinearGradient id="speedMapBg" x1="0" y1="0" x2="0.9" y2="1">
                <Stop offset="0" stopColor="#123A72" />
                <Stop offset="0.58" stopColor="#2A5FAE" />
                <Stop offset="1" stopColor="#4C8BD9" />
              </LinearGradient>
            </Defs>
            <Rect x="0" y="0" width="100%" height="100%" fill="url(#speedMapBg)" />
          </Svg>
          <View pointerEvents="none" style={[styles.ring, styles.ringBig]} />
          <View pointerEvents="none" style={[styles.ring, styles.ringSmall]} />

          <View style={styles.heroIcon}>
            <Svg width={22} height={24} viewBox="0 0 24 24">
              <Path d="M13.2 2 5 14h5.2l-1.4 8 8.2-12h-5.2l1.4-8Z" fill={DEEP} />
            </Svg>
          </View>
          <Text style={styles.heroEn}>SPEED MAP</Text>
          <Text style={styles.heroTitle}>速度跳绳段位地图</Text>
          <Text style={styles.heroDesc}>
            {`${meta.name} ${meta.window} · 跳到目标次数就点亮`}
            {'\n'}成绩取历史最高，不用逐段考
          </Text>

          <View style={styles.heroStats}>
            <View style={styles.stat}>
              <Text style={styles.statNum}>{level > 0 ? `${level} 段` : '未入段'}</Text>
              <Text style={styles.statCap}>当前段位</Text>
            </View>
            <View style={styles.stat}>
              <Text style={styles.statNum}>{score}</Text>
              <Text style={styles.statCap}>最高成绩</Text>
            </View>
            <View style={styles.stat}>
              <Text style={styles.statNum}>{next === null ? '已满段' : gap}</Text>
              <Text style={styles.statCap}>{next === null ? '九段达成' : '距下一段（次）'}</Text>
            </View>
          </View>
        </View>

        {/* 跳法切换：两个项目各有一套段位，互不影响 */}
        <View style={styles.modes}>
          {MODES.map((m) => {
            const on = m === mode;
            return (
              <TouchableOpacity
                key={m}
                style={[styles.mode, on && styles.modeOn]}
                activeOpacity={0.88}
                onPress={() => setMode(m)}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                accessibilityLabel={`${SPEED_META[m].name} ${SPEED_META[m].window}`}
              >
                <Text style={[styles.modeName, on && styles.modeNameOn]}>
                  {SPEED_META[m].name}
                </Text>
                <Text style={[styles.modeWin, on && styles.modeWinOn]}>
                  {SPEED_META[m].window}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <Text style={styles.secTitle}>{meta.name} · 九段阶梯</Text>

        <View style={styles.list}>
          {SPEED_STAGES.map((s, i) => {
            const target = s[mode];
            const done = score >= target;
            const cur = i === level;
            const ratio = speedRatio(score, target);
            const pct = Math.round(ratio * 100);
            const loss = Math.max(0, target - score);
            return (
              <View
                key={s.lv}
                style={[
                  styles.row,
                  cur && styles.rowCur,
                  i < SPEED_STAGES.length - 1 && styles.rowLine,
                ]}
              >
                <View style={[
                  styles.node,
                  done ? styles.nDone : cur ? styles.nCur : styles.nLock,
                ]}>
                  {done ? (
                    <Ionicons name="checkmark" size={17} color={C.white} />
                  ) : (
                    <Text style={[styles.nodeText, cur && styles.nodeTextCur]}>{i + 1}</Text>
                  )}
                </View>

                <View style={styles.rowBody}>
                  <View style={styles.rowTitle}>
                    <Text style={[styles.rowLv, cur && styles.rowLvCur]}>{s.lv}</Text>
                    {cur && (
                      <Text style={styles.tagCur}>进行中</Text>
                    )}
                  </View>
                  <Text style={styles.rowTarget}>{target} 次 / {meta.window}</Text>
                  <View style={styles.pbar}>
                    <View style={[
                      styles.pfill,
                      { width: `${pct}%` as `${number}%` },
                      done ? styles.pfillDone : cur ? styles.pfillCur : styles.pfillLock,
                    ]} />
                  </View>
                </View>

                <Text style={[
                  styles.rowRight,
                  done ? styles.rowRightDone : cur ? styles.rowRightCur : null,
                ]}>
                  {done ? '已达成' : `差 ${loss} 次`}
                </Text>
              </View>
            );
          })}
        </View>

        <View style={styles.legend}>
          <Text style={styles.legendTitle}>段位规则</Text>
          <Text style={styles.legendBody}>
            <Text style={styles.legendStrong}>成绩：</Text>
            换脚跳取 30 秒最高、并脚跳取 1 分钟最高，失误次数不计入
          </Text>
          <Text style={styles.legendBody}>
            <Text style={styles.legendStrong}>点亮：</Text>
            单次成绩达到该段次数，这一段就点亮，不用逐段考
          </Text>
          <Text style={styles.legendBody}>
            <Text style={styles.legendStrong}>独立：</Text>
            换脚跳与并脚跳各算各的，切换项目不会串进度
          </Text>
          <Text style={styles.legendBody}>
            <Text style={styles.legendStrong}>次数：</Text>
            起跳落下时绳体在身体两侧旋转 360 度计一次
          </Text>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.soft },

  header: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    paddingHorizontal: 14, paddingTop: 4, paddingBottom: 8,
  },
  back: {
    width: 36, height: 36, borderRadius: 18,
    alignItems: 'center', justifyContent: 'center',
  },
  headerTitle: { fontSize: 26, fontWeight: '800', color: C.text, letterSpacing: -0.3 },

  scroll: { flex: 1 },
  scrollBody: { paddingHorizontal: 18, paddingTop: 8, paddingBottom: 28 },

  hero: {
    borderRadius: 20,
    paddingHorizontal: 18, paddingTop: 18, paddingBottom: 14,
    alignItems: 'center',
    marginBottom: 18,
    overflow: 'hidden',
    backgroundColor: '#1B4C8E',
  },
  heroBg: { position: 'absolute', left: -1, right: -1, top: -1, bottom: -1 },
  ring: { position: 'absolute', borderRadius: 999 },
  ringBig: {
    width: 150, height: 150, borderWidth: 20,
    borderColor: 'rgba(255,255,255,.07)', right: -44, top: -48,
  },
  ringSmall: {
    width: 96, height: 96, borderWidth: 12,
    borderColor: 'rgba(255,255,255,.09)', right: -16, bottom: -36,
  },
  heroIcon: {
    width: 44, height: 44, borderRadius: 13, backgroundColor: C.white,
    alignItems: 'center', justifyContent: 'center', marginBottom: 8,
  },
  heroEn: { fontSize: 9, letterSpacing: 2, color: 'rgba(255,255,255,.72)', fontWeight: '800', marginBottom: 3 },
  heroTitle: { fontSize: 18, fontWeight: '800', color: C.white, marginBottom: 5 },
  heroDesc: {
    fontSize: 11, color: 'rgba(255,255,255,.80)', lineHeight: 17,
    textAlign: 'center',
  },
  heroStats: {
    flexDirection: 'row', marginTop: 14, paddingTop: 12,
    borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,.18)',
    width: '100%',
  },
  stat: { flex: 1, alignItems: 'center' },
  statNum: { fontSize: 15, fontWeight: '800', color: C.white, marginBottom: 2 },
  statCap: { fontSize: 9, color: 'rgba(255,255,255,.72)' },

  modes: { flexDirection: 'row', gap: 10, marginBottom: 18 },
  mode: {
    flex: 1, height: 52, borderRadius: 16,
    backgroundColor: C.white, borderWidth: 1, borderColor: '#E6EAF2',
    alignItems: 'center', justifyContent: 'center',
  },
  modeOn: {
    backgroundColor: DEEP, borderColor: DEEP,
    boxShadow: '0 6px 16px rgba(42,95,174,0.22)',
  },
  modeName: { fontSize: 13, fontWeight: '700', color: C.text },
  modeNameOn: { color: C.white },
  modeWin: { fontSize: 9.5, color: C.gray, marginTop: 2 },
  modeWinOn: { color: 'rgba(255,255,255,.78)' },

  secTitle: { fontSize: 13, fontWeight: '700', color: '#3C3C43', marginBottom: 10, marginLeft: 2 },

  list: {
    backgroundColor: C.white, borderRadius: 18, overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth, borderColor: '#EDEFF5',
    boxShadow: '0 2px 8px rgba(30,41,59,0.05)',
  },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingHorizontal: 16, paddingVertical: 13,
    backgroundColor: C.white,
  },
  rowCur: { backgroundColor: '#F3F7FF' },
  rowLine: { borderBottomWidth: 1, borderBottomColor: '#F2F4F8' },
  node: {
    width: 32, height: 32, borderRadius: 16,
    alignItems: 'center', justifyContent: 'center', flexShrink: 0,
  },
  nDone: { backgroundColor: BLUE },
  nCur: { backgroundColor: C.white, borderWidth: 2, borderColor: BLUE },
  nLock: { backgroundColor: '#EFF1F5' },
  nodeText: { fontSize: 12, fontWeight: '800', color: '#A2A8B4' },
  nodeTextCur: { color: BLUE },

  rowBody: { flex: 1, minWidth: 0 },
  rowTitle: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  rowLv: { fontSize: 14, fontWeight: '700', color: C.text },
  rowLvCur: { color: DEEP },
  tagCur: {
    fontSize: 9, fontWeight: '700', color: BLUE,
    backgroundColor: '#EAF1FF', borderRadius: 999,
    paddingHorizontal: 7, paddingVertical: 2, overflow: 'hidden',
  },
  rowTarget: { fontSize: 10.5, color: C.gray, marginTop: 3 },
  pbar: {
    height: 4, borderRadius: 4, backgroundColor: '#EEF0F4',
    marginTop: 7, overflow: 'hidden',
  },
  pfill: { height: '100%', borderRadius: 4 },
  pfillDone: { backgroundColor: BLUE },
  pfillCur: { backgroundColor: BLUE },
  pfillLock: { backgroundColor: LOCK },

  rowRight: { fontSize: 10.5, color: C.gray, fontWeight: '600' },
  rowRightDone: { color: BLUE },
  rowRightCur: { color: DEEP },

  legend: {
    marginTop: 18, backgroundColor: C.white, borderRadius: 18,
    paddingHorizontal: 16, paddingVertical: 14,
    borderWidth: StyleSheet.hairlineWidth, borderColor: '#EDEFF5',
    boxShadow: '0 1px 4px rgba(30,41,59,0.04)',
  },
  legendTitle: { fontSize: 11, fontWeight: '700', color: '#3C3C43', marginBottom: 8 },
  legendBody: { fontSize: 10, color: C.gray, lineHeight: 18, marginTop: 5 },
  legendStrong: { color: '#3C3C43', fontWeight: '700' },
});

export default memo(SpeedMapScreen);
