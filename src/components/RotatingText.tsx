import React, { memo, useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo, Animated, StyleProp, Text, TextStyle,
} from 'react-native';

/**
 * 一行文字的定时轮播（淡出 → 换句 → 淡入）。
 *
 * 为什么单独成一个组件：日历页有月历液体滑块、跨行残影、底部导航小球三套动画，
 * 轮播每 5 秒要 setState —— 状态只要落在 CalendarScreen 顶层，就会连带整页重渲染，
 * 三套动画都可能被拖出抖动。关在这里，父级完全不受影响。
 *
 * pool 必须是稳定引用（模块级常量或 useMemo 结果）。每次渲染传新数组会重置计时器，
 * 变成「永远不轮」。
 */
type Props = {
  /** 文案池；长度 ≤ 1 时等同于静态文字 */
  pool: string[];
  /**
   * 起始序号。传「会话种子 + 日期」算出来的值：
   * 同一次运行内稳定，冷启动换一次 —— 用户每次打开 App 看到的开场句都不一样。
   */
  initialIndex?: number;
  /**
   * 循环回到哪个序号。默认 0（整池循环）。
   * 池首是「冷启动招呼语」时传 1：招呼只该在开场说一次，
   * 隔 30 秒又冒一句「嗨，小绳在呢」就像机器在定时打招呼。
   */
  loopStart?: number;
  style?: StyleProp<TextStyle>;
  numberOfLines?: number;
  /** 轮播间隔，默认 5 秒（与话术方案一致） */
  intervalMs?: number;
  /** 单次淡出/淡入时长，默认 300ms */
  fadeMs?: number;
};

/** 把任意序号收敛到池子范围内 */
function wrapIndex(n: number | undefined, len: number): number {
  if (len <= 0) return 0;
  return Math.abs(n ?? 0) % len;
}

function RotatingText({
  pool,
  initialIndex,
  loopStart = 0,
  style,
  numberOfLines = 1,
  intervalMs = 5000,
  fadeMs = 300,
}: Props) {
  const [index, setIndex] = useState(() => wrapIndex(initialIndex, pool.length));

  /** 走到池尾后回到 loopStart，而不是从头再念一遍招呼语 */
  const nextIndex = (i: number) => {
    const next = i + 1;
    return next >= pool.length ? loopStart % Math.max(1, pool.length) : next;
  };
  const opacity = useRef(new Animated.Value(1)).current;
  /**
   * 系统「减少动态效果」。
   *
   * 原先是开着它就不轮播 —— 结果很多人（含开发者选项里把动画缩放、过渡动画都关掉的）
   * 会永远看到第一句，以为轮播坏了。而这条设置本意是躲开位移、视差、缩放这类
   * 容易引发前庭不适的动效，纯文字的定时替换并不在此列。
   * 所以现在改成：减少动效 → 照样换句，只是去掉淡入淡出，直接替换文字。
   */
  const [reduceMotion, setReduceMotion] = useState(false);

  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((v) => { if (mounted) setReduceMotion(v); })
      .catch(() => { /* 读不到就按默认（允许动效）处理 */ });
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion);
    return () => {
      mounted = false;
      // 老版本 RN 返回 undefined，新版本返回可 remove 的订阅
      sub?.remove?.();
    };
  }, []);

  /**
   * 池子换了（切日期、切场景、右栏动作从「去新建」变成「看报告」）→ 回到新的起点。
   * 不回到起点的话，用户从历史切到今天，会接着上一屏的序号继续念，看着像错位。
   */
  useEffect(() => {
    setIndex(wrapIndex(initialIndex, pool.length));
  }, [pool, initialIndex]);

  useEffect(() => {
    // 池子只有一句 → 等同于静态文字，不必挂定时器
    if (pool.length <= 1) return undefined;

    const timer = setInterval(() => {
      // 减少动效：保留文字替换，去掉淡入淡出
      if (reduceMotion) {
        setIndex(nextIndex);
        return;
      }
      Animated.timing(opacity, {
        toValue: 0, duration: fadeMs, useNativeDriver: true,
      }).start(({ finished }) => {
        // 被打断（组件卸载/池子切换）就不要再换句、也不要淡回来
        if (!finished) return;
        setIndex(nextIndex);
        Animated.timing(opacity, {
          toValue: 1, duration: fadeMs, useNativeDriver: true,
        }).start();
      });
    }, intervalMs);

    return () => clearInterval(timer);
    // nextIndex 由 pool.length / loopStart 派生，依赖里列全即可
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pool.length, loopStart, reduceMotion, intervalMs, fadeMs, opacity]);

  // 池子变短（比如阶位回退）时取模兜底，避免取到 undefined
  const text = pool.length > 0 ? pool[index % pool.length] : '';

  return (
    <Animated.Text style={[style, { opacity }]} numberOfLines={numberOfLines}>
      {text}
    </Animated.Text>
  );
}

export default memo(RotatingText);
