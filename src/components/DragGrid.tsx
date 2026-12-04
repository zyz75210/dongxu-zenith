import React, { useRef, useState } from 'react';
import {
  Animated, PanResponder, StyleSheet, View,
} from 'react-native';

/**
 * 可拖拽排序的网格（积累页「我的组件」专用，编辑模式）。
 *
 * 只负责「拖拽排序」，手势用 PanResponder 自研（项目没装拖拽库）。
 *
 * ## 拖拽语义（半卡成对）
 * 拖一张 small 卡 = 带动同行的另一张一起走；拖 wide 卡 = 单张走。
 * 落点按「行」对齐：位移换算目标行，松手整组插入目标行前。不会半张悬空。
 *
 * ## 手势（长按判定在 PanResponder 里，可靠）
 * 拖柄按下 → 300ms 内不移动 = 判定长按，进入拖拽（浮起）；
 * 手指移动 → 跟手（translateY），目标行画高亮线；松手 → 落位。
 * 300ms 内移动则视为普通滚动/点击，不进入拖拽。
 */

export type DragRow = { key: string; ids: string[]; wide: boolean };
export type DragHandlers = {
  onLongPress: () => void;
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

const LONG_PRESS_MS = 300;

export default function DragGrid({
  rows, renderCard, onDragEnd, editing, rowHeight, gap,
}: Props) {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [targetRow, setTargetRow] = useState<number | null>(null);
  const pan = useRef(new Animated.ValueXY()).current;
  const info = useRef<{ id: string; fromRow: number } | null>(null);
  const rowStep = rowHeight + gap;

  // responder 闭包读最新值，用 ref 中转
  const rowsLen = useRef(rows.length);
  rowsLen.current = rows.length;
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const onDragEndRef = useRef(onDragEnd);
  onDragEndRef.current = onDragEnd;
  const activeRef = useRef<null | { id: string; fromRow: number }>(null);
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const activate = (id: string) => {
    // 实时查当前行索引，不能用创建 responder 时缓存的 ri（行顺序会变）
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

  /** 为一张卡的拖柄造一个 responder：按下计时，300ms 判定长按 */
  const makeHandleResponder = (id: string) => {
    return PanResponder.create({
      onStartShouldSetPanResponder: () => editing,
      onPanResponderGrant: () => {
        if (longPressTimer.current) clearTimeout(longPressTimer.current);
        longPressTimer.current = setTimeout(() => activate(id), LONG_PRESS_MS);
      },
      onPanResponderMove: (_, g) => {
        // 长按前就移动了 → 取消计时，当作普通滚动
        if (longPressTimer.current && !activeRef.current) {
          clearTimeout(longPressTimer.current);
          longPressTimer.current = null;
        }
        if (!activeRef.current) return;
        pan.setValue({ x: 0, y: g.dy });
        const cur = activeRef.current;
        const delta = Math.round(g.dy / rowStep);
        setTargetRow(Math.max(0, Math.min(rowsLen.current - 1, cur.fromRow + delta)));
      },
      onPanResponderRelease: (_, g) => {
        if (longPressTimer.current) {
          clearTimeout(longPressTimer.current);
          longPressTimer.current = null;
        }
        const cur = activeRef.current;
        if (!cur) return; // 没进入拖拽就松手 = 普通点击
        const delta = Math.round(g.dy / rowStep);
        const t = Math.max(0, Math.min(rowsLen.current - 1, cur.fromRow + delta));
        deactivate();
        onDragEndRef.current(cur.id, t);
      },
      onPanResponderTerminate: () => {
        if (longPressTimer.current) {
          clearTimeout(longPressTimer.current);
          longPressTimer.current = null;
        }
        deactivate();
      },
    });
  };

  const respondersRef = useRef<Record<string, ReturnType<typeof PanResponder.create>>>({});

  return (
    <View style={{ gap }}>
      {rows.map((row, ri) => (
        <View key={row.key}>
          {editing && draggingId && targetRow === ri && (
            <View style={styles.dropLine} />
          )}
          <View style={[styles.row, { gap }]}>
            {row.ids.map((id) => {
              const dragging = draggingId === id;
              // 每张卡的拖柄 responder（按 id 缓存，始终挂同一个，拖拽全程不换）
              if (!respondersRef.current[id]) {
                respondersRef.current[id] = makeHandleResponder(id);
              }
              const h = respondersRef.current[id];
              const handlers: DragHandlers = {
                onLongPress: () => {},
                panHandlers: h.panHandlers,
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
