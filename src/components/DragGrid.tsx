import React, { useRef, useState } from 'react';
import {
  Animated, PanResponder, StyleSheet, View,
} from 'react-native';

/**
 * 可拖拽排序的网格（积累页「我的组件」专用，编辑模式）。
 *
 * 核心矛盾：拖拽（上下）和滚动（上下）同向。解法：拖柄的 PanResponder 用
 * `onStartShouldSetPanResponderCapture` 在 ScrollView 之前抢先接管手势，
 * 但**只有按住超过阈值才真正进入拖拽**；没进入拖拽前，手指一移动就放手势给滚动。
 *
 * ## 流程
 * 1. 手指按在拖柄上 → capture 抢到手势；
 * 2. 按住不动 250ms → 进入拖拽态（卡片浮起），之后手指移动 = 拖拽；
 * 3. 250ms 内手指移动 → 视为想滚动，主动放手势（返回 false 给滚动）；
 * 4. 松手 → 落位。
 *
 * 关键：`onStartShouldSetPanResponderCapture: true` 让拖柄一定抢到「按下」，
 * 但用「是否已激活拖拽」区分「拖拽」和「滚动」，两者不再同时争。
 */

export type DragRow = { key: string; ids: string[]; wide: boolean };
export type DragHandlers = {
  panHandlers: Record<string, unknown>;
  dragging: boolean;
};

type Props = {
  rows: DragRow[];
  renderCard: (id: string, handlers: DragHandlers) => React.ReactNode;
  onDragEnd: (draggingId: string, targetRowIndex: number) => void;
  editing: boolean;
  rowHeight: number;
  gap: number;
};

const HOLD_MS = 250;

export default function DragGrid({
  rows, renderCard, onDragEnd, editing, rowHeight, gap,
}: Props) {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [targetRow, setTargetRow] = useState<number | null>(null);
  const pan = useRef(new Animated.ValueXY()).current;

  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const onDragEndRef = useRef(onDragEnd);
  onDragEndRef.current = onDragEnd;
  const rowStepRef = useRef(rowHeight + gap);
  rowStepRef.current = rowHeight + gap;
  const editingRef = useRef(editing);
  editingRef.current = editing;

  const activeRef = useRef<null | { id: string; fromRow: number }>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimer = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  const activate = (id: string) => {
    const fromRow = rowsRef.current.findIndex((r) => r.ids.includes(id));
    if (fromRow < 0) return;
    activeRef.current = { id, fromRow };
    setDraggingId(id);
    setTargetRow(fromRow);
    pan.setValue({ x: 0, y: 0 });
  };
  const deactivate = () => {
    activeRef.current = null;
    setDraggingId(null);
    setTargetRow(null);
    pan.setValue({ x: 0, y: 0 });
  };

  /** 拖柄 responder：capture 抢按下，250ms 判定长按，期间移动则放手势给滚动 */
  const makeHandle = (id: string) => PanResponder.create({
    // 只在编辑模式抢手势（非编辑态不渲染拖柄，恒 true 即可）
    onStartShouldSetPanResponderCapture: () => editingRef.current,
    onPanResponderGrant: () => {
      clearTimer();
      timerRef.current = setTimeout(() => activate(id), HOLD_MS);
    },
    onPanResponderMove: (_, g) => {
      // 还没激活拖拽：手指动了 → 用户想滚动，取消计时、放手势
      if (!activeRef.current) {
        clearTimer();
        return;
      }
      // 已激活：跟手拖拽
      pan.setValue({ x: 0, y: g.dy });
      const cur = activeRef.current;
      const delta = Math.round(g.dy / rowStepRef.current);
      setTargetRow(Math.max(0, Math.min(rowsRef.current.length - 1, cur.fromRow + delta)));
    },
    onPanResponderRelease: (_, g) => {
      clearTimer();
      const cur = activeRef.current;
      if (!cur) return; // 没进入拖拽就松手 = 只是点了一下
      const delta = Math.round(g.dy / rowStepRef.current);
      const t = Math.max(0, Math.min(rowsRef.current.length - 1, cur.fromRow + delta));
      deactivate();
      onDragEndRef.current(cur.id, t);
    },
    onPanResponderTerminate: () => {
      clearTimer();
      deactivate();
    },
  });

  const handlesRef = useRef<Record<string, ReturnType<typeof PanResponder.create>>>({});

  return (
    <View style={{ gap }}>
      {rows.map((row, ri) => (
        <View key={row.key}>
          {editing && draggingId && targetRow === ri && (
            <View style={styles.dropLine} />
          )}
          <View style={[styles.row, { gap }]}>
            {row.ids.map((id) => {
              if (!handlesRef.current[id]) handlesRef.current[id] = makeHandle(id);
              const dragging = draggingId === id;
              const handlers: DragHandlers = {
                panHandlers: handlesRef.current[id].panHandlers,
                dragging,
              };
              return (
                <View key={id} style={[styles.cell, dragging && styles.cellLift]}>
                  {renderCard(id, handlers)}
                </View>
              );
            })}
          </View>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row' },
  cell: { flex: 1 },
  cellLift: {
    transform: [{ scale: 1.03 }],
    shadowColor: '#1E539C', shadowOpacity: 0.22, shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 }, elevation: 8, zIndex: 10,
  },
  dropLine: {
    height: 3, borderRadius: 2, backgroundColor: '#5B8DEF',
    marginBottom: 6, marginTop: 2,
  },
});
