import React, { memo, useState } from 'react';
import {
  ScrollView, StyleSheet, Text, TouchableOpacity, View,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import Svg, {
  Circle, Defs, LinearGradient, Path, Rect, Stop,
} from 'react-native-svg';
import { C } from '../theme';
import { STAGES } from '../content/grades';
import {
  type StageStat, isLit, stageStates, unlockNeed,
} from '../content/gradeProgress';
import {
  SPEED_STAGES, type SpeedMode, speedLevel,
} from '../content/speedGrades';

type Props = {
  /** 每一段的「已掌握 / 总数」：点亮判断在 gradeProgress 里，这里只负责显示 */
  stats: StageStat[];
  /** 换脚 30 秒 / 并脚 1 分钟的历史最高成绩 */
  best: Record<SpeedMode, number>;
  onOpenMap: () => void;
  onOpenSpeedMap: (mode: SpeedMode) => void;
  /** 吸底「点我做规划」：进基础规划页 */
  onPlan: () => void;
  onSoon: (msg: string) => void;
};

/** 换脚跳：单腿支撑、另一腿抬膝，手臂一前一后 */
function AlternateIcon({ color }: { color: string }) {
  return (
    <Svg width={21} height={25} viewBox="0 0 24 28" fill="none">
      <Circle cx={12} cy={5.4} r={2.4} stroke={color} strokeWidth={1.9} />
      <Path d="M12 8.2V15.2" stroke={color} strokeWidth={1.9} strokeLinecap="round" />
      <Path d="M12 15.2 10.1 23.8" stroke={color} strokeWidth={1.9} strokeLinecap="round" />
      <Path
        d="M12 15.2 16.4 16.8 15.5 20.6"
        stroke={color}
        strokeWidth={1.9}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path d="M12 10.6 8.2 13.4" stroke={color} strokeWidth={1.9} strokeLinecap="round" />
      <Path d="M12 10.6 16 9" stroke={color} strokeWidth={1.9} strokeLinecap="round" />
    </Svg>
  );
}

/** 并脚跳：双腿并拢、双臂上举 */
function TogetherIcon({ color }: { color: string }) {
  return (
    <Svg width={21} height={25} viewBox="0 0 24 28" fill="none">
      <Circle cx={12} cy={6} r={2.4} stroke={color} strokeWidth={1.9} />
      <Path d="M12 8.6V15.6" stroke={color} strokeWidth={1.9} strokeLinecap="round" />
      <Path
        d="M12 15.6 11 23.8M12 15.6l1 8.2"
        stroke={color}
        strokeWidth={1.9}
        strokeLinecap="round"
      />
      <Path
        d="M12 10.8 8.8 4.9M12 10.8l3.2-5.9"
        stroke={color}
        strokeWidth={1.9}
        strokeLinecap="round"
      />
    </Svg>
  );
}

/** 卡片渐变：两张卡各用一个 id，避免同一页里 id 撞车 */
function CardGradient({
  id, from, mid, to,
}: { id: string; from: string; mid: string; to: string }) {
  return (
    <Svg style={styles.grad} preserveAspectRatio="none" pointerEvents="none">
      <Defs>
        <LinearGradient id={id} x1="0" y1="0" x2="0.9" y2="1">
          <Stop offset="0" stopColor={from} />
          <Stop offset="0.55" stopColor={mid} />
          <Stop offset="1" stopColor={to} />
        </LinearGradient>
      </Defs>
      <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${id})`} />
    </Svg>
  );
}

/** 两张卡共用的装饰圆环，不参与点击 */
function Rings() {
  return (
    <>
      <View pointerEvents="none" style={[styles.ring, styles.ringBig]} />
      <View pointerEvents="none" style={[styles.ring, styles.ringSmall]} />
    </>
  );
}

/**
 * 知识库首页。
 *
 * 两张主卡固定同高（200）：花样卡的信息行数比速度卡少，靠内部间距吸收差额，
 * 不能一张用 minHeight 一张用 height —— 那样任何一边文案换行都会把两张卡拉得一高一低。
 *
 * 速度卡的两个段位来自 totals 的两个最高成绩：换脚 30 秒、并脚 1 分钟。
 * 没有成绩时就是 0 段，不是示例值 —— 首页和地图读的是同一份数据。
 */
function ContentScreen({
  stats, best, onOpenMap, onOpenSpeedMap, onPlan, onSoon,
}: Props) {
  const total = STAGES.length;
  const speedTotal = SPEED_STAGES.length;
  const states = stageStates(stats);
  const litCount = stats.filter(isLit).length;

  const [speedMode, setSpeedMode] = useState<SpeedMode>('alternate');
  const speedLv = speedLevel(best[speedMode], speedMode);

  // 当前该看哪一段：第一个还没通关的段；全部通关时停在最后一段
  const firstOpen = states.findIndex((s) => s !== 'done');
  const focusIdx = firstOpen === -1 ? total - 1 : firstOpen;
  const allDone = firstOpen === -1;
  const focusStat = stats[focusIdx];
  const nextStage = STAGES[focusIdx + 1];
  const need = focusStat ? Math.max(0, unlockNeed(focusStat.total) - focusStat.got) : 0;

  let stageNote: string;
  if (allDone) {
    stageNote = '九段全部点亮';
  } else if (nextStage) {
    stageNote = need > 0
      ? `${STAGES[focusIdx].lv}进行中 · 还差 ${need} 个动作到${nextStage.lv}`
      : `${STAGES[focusIdx].lv}进行中 · 可以挑战${nextStage.lv}`;
  } else {
    stageNote = `${STAGES[focusIdx].lv}进行中`;
  }

  const modeWord = speedMode === 'alternate' ? '换脚' : '并脚';

  return (
    <View style={styles.screen}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.header}>
          <Text style={styles.cap}>EXPLORE · 探索</Text>
          <Text style={styles.title}>知识库</Text>
          <Text style={styles.sub}>为你的每一次运动 Find 灵感</Text>
        </View>

        {/* ================= 花样跳绳 ================= */}
        <TouchableOpacity
          style={styles.cardShadow}
          activeOpacity={0.94}
          onPress={onOpenMap}
          accessibilityRole="button"
          accessibilityLabel={`花样跳绳段位制，已点亮 ${litCount} 段，进入地图`}
        >
          <View style={styles.card}>
            <CardGradient
              id="flowerGrad"
              from="#153E82"
              mid="#2F6FD0"
              to="#6AAEF2"
            />
            <Rings />

            <View style={styles.cardTop}>
              <View style={styles.iconBox}>
                <Svg width={14} height={14} viewBox="0 0 24 24" fill="none">
                  <Path
                    d="M4.5 8.5 8.2 11l3.8-5.6L15.8 11l3.7-2.5-1.9 9.3H6.4L4.5 8.5Z"
                    stroke="rgba(255,255,255,.96)"
                    strokeWidth={1.7}
                    strokeLinejoin="round"
                  />
                </Svg>
              </View>
              <Text style={styles.badgeText}>花样跳绳 · 段位体系</Text>
              <View style={styles.pill}>
                <Text style={styles.pillText}>已点亮 {litCount} / {total} 段</Text>
              </View>
            </View>

            <Text style={styles.cardTitle}>花样跳绳段位制</Text>
            <Text style={styles.cardSub}>九段进阶 · 从并脚跳到四摇</Text>

            <View style={styles.ladder}>
              <Text style={styles.ladderCap}>一段</Text>
              <View style={styles.bars}>
                {STAGES.map((s, i) => {
                  // 点亮 = 这一段剩下的未掌握动作 ≤ 2 个，不要求全部清完
                  const on = isLit(stats[i]);
                  // 没点亮但已解锁 / 已经动手：半透明白，和完全没碰过的灰分开
                  const cur = !on && states[i] !== 'lock';
                  return (
                    <View
                      key={s.lv}
                      style={[
                        styles.bar,
                        { height: 6 + i * 2.5 },
                        on ? styles.barOn : cur ? styles.barCur : null,
                      ]}
                    />
                  );
                })}
              </View>
              <Text style={styles.ladderCap}>九段</Text>
            </View>

            <View style={styles.cardFoot}>
              <Text style={styles.footNote} numberOfLines={1}>{stageNote}</Text>
              <View style={styles.enter}>
                <Text style={styles.enterText}>进入地图</Text>
              </View>
            </View>
          </View>
        </TouchableOpacity>

        {/* ================= 速度跳绳 ================= */}
        <View style={[styles.cardShadow, styles.cardGap]}>
          <View style={styles.card}>
            <CardGradient
              id="speedGrad"
              from="#123A72"
              mid="#2A5FAE"
              to="#4C8BD9"
            />
            <Rings />

            <View style={styles.cardTop}>
              <View style={styles.iconBox}>
                <Svg width={13} height={14} viewBox="0 0 24 24">
                  <Path
                    d="M13.2 2 5 14h5.2l-1.4 8 8.2-12h-5.2l1.4-8Z"
                    fill="rgba(255,255,255,.96)"
                  />
                </Svg>
              </View>
              <Text style={styles.badgeText}>速度跳绳 · 段位体系</Text>
              <View style={styles.pill}>
                <Text style={styles.pillText}>{modeWord} {speedLv} / {speedTotal} 段</Text>
              </View>
            </View>

            <Text style={styles.cardTitle}>速度跳绳段位制</Text>
            <Text style={styles.cardSub}>计时挑战 · 速度进阶</Text>

            {/* 左换脚、右并脚；按钮里只有动作图标和名称 */}
            <View style={styles.modes}>
              <TouchableOpacity
                style={[styles.mode, speedMode === 'alternate' ? styles.modeOn : styles.modeOff]}
                activeOpacity={0.9}
                onPress={() => setSpeedMode('alternate')}
                accessibilityRole="button"
                accessibilityState={{ selected: speedMode === 'alternate' }}
                accessibilityLabel="换脚跳"
              >
                <AlternateIcon color={speedMode === 'alternate' ? '#2A5FAE' : 'rgba(255,255,255,.92)'} />
                <Text style={[styles.modeText, speedMode === 'alternate' ? styles.modeTextOn : styles.modeTextOff]}>
                  换脚跳
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.mode, speedMode === 'together' ? styles.modeOn : styles.modeOff]}
                activeOpacity={0.9}
                onPress={() => setSpeedMode('together')}
                accessibilityRole="button"
                accessibilityState={{ selected: speedMode === 'together' }}
                accessibilityLabel="并脚跳"
              >
                <TogetherIcon color={speedMode === 'together' ? '#2A5FAE' : 'rgba(255,255,255,.92)'} />
                <Text style={[styles.modeText, speedMode === 'together' ? styles.modeTextOn : styles.modeTextOff]}>
                  并脚跳
                </Text>
              </TouchableOpacity>
            </View>

            {/* 段位进度独立成行，不嵌进跳法按钮；阶梯样式与花样卡一致，按行内空间缩放 */}
            <View style={styles.speedFoot}>
              <Text style={styles.progText}>{modeWord}跳 {speedLv}/{speedTotal} 段</Text>
              <View style={styles.speedBars}>
                {Array.from({ length: speedTotal }, (_, i) => (
                  <View
                    key={i}
                    style={[
                      styles.speedBar,
                      { height: 5 + i * 1.875 },
                      i < speedLv ? styles.barOn : i === speedLv ? styles.barCur : null,
                    ]}
                  />
                ))}
              </View>
              <TouchableOpacity
                style={styles.enter}
                activeOpacity={0.86}
                onPress={() => onOpenSpeedMap(speedMode)}
                accessibilityRole="button"
                accessibilityLabel={`进入${modeWord}跳速度段位地图，当前 ${speedLv} 段`}
              >
                <Text style={styles.enterText}>进入地图</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>

        {/* ================= 更多板块 ================= */}
        <TouchableOpacity
          style={styles.more}
          activeOpacity={0.88}
          onPress={() => onSoon('更多知识板块正在整理')}
          accessibilityRole="button"
          accessibilityLabel="更多知识板块，持续扩展"
        >
          <Ionicons name="add" size={13} color={C.primary} />
          <Text style={styles.moreText}>更多知识板块 · 持续扩展</Text>
        </TouchableOpacity>
      </ScrollView>

      {/* 吸底规划入口：大小不变，固定在这里，不随上面的内容滚动 */}
      <View style={styles.dock}>
        <TouchableOpacity
          style={styles.planPill}
          activeOpacity={0.9}
          onPress={onPlan}
          accessibilityRole="button"
          accessibilityLabel="点我做规划，按基础计划安排训练日程"
        >
          <Ionicons name="sparkles-outline" size={19} color={C.white} />
          <View style={styles.aiText}>
            <Text style={styles.aiTitle}>点我做规划</Text>
            <Text style={styles.aiSub}>先按基础排，再按自己的感觉调</Text>
          </View>
          <Text style={styles.aiGo}>→</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.bg },
  scroll: { flex: 1 },
  content: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 20 },

  header: { paddingTop: 2, paddingBottom: 12 },
  cap: { fontSize: 9.5, letterSpacing: 2.4, color: C.primary, fontWeight: '800' },
  title: {
    fontSize: 28, lineHeight: 34, marginTop: 6, marginBottom: 5,
    color: C.text, fontWeight: '800', letterSpacing: -0.4,
  },
  sub: { fontSize: 11.5, lineHeight: 16, color: C.gray },

  // 阴影和裁切分两层：overflow:hidden 会把阴影一起裁掉。
  // 不用 elevation：安卓的 elevation 是有方向的硬阴影，白底上右/下会压出黑边。
  cardShadow: {
    borderRadius: 26,
    backgroundColor: '#1E539C',
    boxShadow: '0 9px 22px rgba(30, 75, 150, 0.20)',
  },
  cardGap: { marginTop: 24 },
  card: {
    height: 200,
    borderRadius: 26,
    paddingHorizontal: 20,
    paddingVertical: 14,
    overflow: 'hidden',
    backgroundColor: '#1E539C',
  },
  // 比卡片四边各多出 1px：SVG 量到的尺寸偶尔比卡片小半个像素，深蓝底会沿边露出来
  grad: { position: 'absolute', left: -1, right: -1, top: -1, bottom: -1 },

  ring: { position: 'absolute', borderRadius: 999 },
  ringBig: {
    width: 176, height: 176, borderWidth: 22,
    borderColor: 'rgba(255,255,255,.06)', right: -58, top: -54,
  },
  ringSmall: {
    width: 120, height: 120, borderWidth: 14,
    borderColor: 'rgba(255,255,255,.09)', right: -20, bottom: -46,
  },

  cardTop: { flexDirection: 'row', alignItems: 'center', height: 24 },
  iconBox: {
    width: 24, height: 24, borderRadius: 8,
    backgroundColor: 'rgba(255,255,255,.14)',
    borderWidth: 1, borderColor: 'rgba(255,255,255,.14)',
    alignItems: 'center', justifyContent: 'center',
  },
  badgeText: {
    marginLeft: 8, fontSize: 9.5, lineHeight: 13, letterSpacing: 1.5,
    fontWeight: '800', color: 'rgba(255,255,255,.94)',
  },
  pill: {
    marginLeft: 'auto',
    borderWidth: 1, borderColor: 'rgba(255,255,255,.38)',
    borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3,
  },
  pillText: { fontSize: 10, lineHeight: 13, fontWeight: '800', color: 'rgba(255,255,255,.94)' },

  cardTitle: {
    fontSize: 24, lineHeight: 29, marginTop: 7,
    color: C.white, fontWeight: '800', letterSpacing: -0.4,
  },
  cardSub: { fontSize: 11.5, lineHeight: 15, color: 'rgba(255,255,255,.88)', marginTop: 3 },

  // 阶梯：9 根竖条等距铺满整行，高度递增表示难度往上走
  ladder: { flexDirection: 'row', alignItems: 'flex-end', gap: 10, marginTop: 16 },
  ladderCap: {
    fontSize: 8.5, lineHeight: 11, fontWeight: '700',
    color: 'rgba(255,255,255,.58)', paddingBottom: 2,
  },
  bars: {
    flex: 1, height: 26, flexDirection: 'row',
    alignItems: 'flex-end', justifyContent: 'space-between',
  },
  bar: { width: 17, borderRadius: 5, backgroundColor: 'rgba(255,255,255,.28)' },
  barOn: { backgroundColor: C.white },
  barCur: { backgroundColor: 'rgba(255,255,255,.72)' },

  cardFoot: { flexDirection: 'row', alignItems: 'center', marginTop: 18, height: 26 },
  footNote: {
    flexShrink: 1, marginRight: 10,
    fontSize: 9.5, lineHeight: 13, fontWeight: '600', color: 'rgba(255,255,255,.74)',
  },
  enter: {
    marginLeft: 'auto',
    height: 26,
    backgroundColor: C.white, borderRadius: 999,
    paddingHorizontal: 14,
    justifyContent: 'center', alignItems: 'center',
  },
  // 行高 14 而不是 12：10px 中文的自然行高约 14，压到 12 会把字底裁掉。
  // includeFontPadding 关掉：安卓默认会在行高外再塞上下留白，靠高度居中的文字会偏一两像素。
  enterText: {
    fontSize: 10, lineHeight: 14, fontWeight: '800', color: '#2F6FD0',
    includeFontPadding: false, textAlignVertical: 'center',
  },

  modes: { flexDirection: 'row', gap: 10, marginTop: 6 },
  mode: {
    flex: 1, height: 46, borderRadius: 18,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
  },
  modeOn: {
    backgroundColor: C.white,
    boxShadow: '0 4px 10px rgba(9, 33, 70, 0.14)',
  },
  modeOff: {
    backgroundColor: 'rgba(255,255,255,.10)',
    borderWidth: 1, borderColor: 'rgba(255,255,255,.24)',
  },
  modeText: { fontSize: 12.5, lineHeight: 17, fontWeight: '700' },
  modeTextOn: { color: '#2A5FAE' },
  modeTextOff: { color: 'rgba(255,255,255,.92)' },

  speedFoot: { flexDirection: 'row', alignItems: 'center', marginTop: 10, height: 26 },
  progText: {
    fontSize: 9.5, lineHeight: 13, fontWeight: '600',
    color: 'rgba(255,255,255,.84)',
  },
  // 速度和花样共用“阶梯”语言：这行空间窄，竖条缩到 12×20，仍按段位递增
  speedBars: {
    flex: 1, height: 20, marginHorizontal: 10,
    flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between',
  },
  speedBar: { width: 12, borderRadius: 4, backgroundColor: 'rgba(255,255,255,.28)' },

  more: {
    marginTop: 24, height: 44, borderRadius: 22,
    borderWidth: 1, borderStyle: 'dashed', borderColor: '#C9D6EA',
    backgroundColor: C.white,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
  },
  moreText: { fontSize: 10.5, lineHeight: 14, fontWeight: '700', color: C.primary },

  // 吸底区：左右 20、底部 20，和屏幕边框的距离一致；只包这一个入口，不挡上面的滚动
  dock: { paddingHorizontal: 20, paddingBottom: 20, backgroundColor: C.bg },
  planPill: {
    height: 52, borderRadius: 26,
    flexDirection: 'row', alignItems: 'center', gap: 11,
    backgroundColor: '#2F6FD0', paddingHorizontal: 17,
    boxShadow: '0 7px 18px rgba(47, 111, 208, 0.20)',
  },
  aiText: { flex: 1 },
  aiTitle: { fontSize: 12.5, lineHeight: 17, color: C.white, fontWeight: '700' },
  aiSub: { fontSize: 9.5, lineHeight: 13, color: 'rgba(255,255,255,.82)', marginTop: 1 },
  aiGo: { fontSize: 18, lineHeight: 22, color: C.white, fontWeight: '300' },
});

/** memo：常驻 tab 页，props（stats / onOpenMap / onSoon）都是稳定引用，父级重渲染时整页可以跳过 */
export default memo(ContentScreen);
