import React, { useRef, useState } from 'react';
import {
  Animated, PanResponder, StyleSheet, View,
} from 'react-native';

/**
 * 可拖拽排序的网格（积累页「我的组件」专用，编辑模式）。
 *
 * 只负责「拖拽排序」，手势用 PanResponder 自研。
 *
 * ## 拖拽语义（半卡成对）
 * 拖一张 small 卡 = 带动同行的另一张一起走；拖 wide 卡 = 单张走。
 * 落点按「行」对齐：位移换算目标行，松手整组插入目标行前。
 *
 * ## 手势
 * 拖柄只在编辑模式渲染；按下 300ms 判定「按住待拖」，手指移动即跟手，松手落位。
 * 每张卡的拖柄用闭包捕获自己的 id（id 不变，可安全捕获）；
 * 会变的量（行顺序、行高、回调）一律走 ref。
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

export default function DragGrid({
  rows, renderCard, onDragEnd, editing, rowHeight, gap,
}: Props) {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [targetRow, setTargetRow] = useState<number | null>(null);
  const pan = useRef(new Animated.ValueXY()).current;

  // 会变的量用 ref 中转（responder 按 id 缓存只建一次，闭包会过期）
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const onDragEndRef = useRef(onDragEnd);
  onDragEndRef.current = onDragEnd;
  const rowStepRef = useRef(rowHeight + gap);
  rowStepRef.current = rowHeight + gap;

  const activeRef = useRef<null | { id: string; fromRow: number }>(null);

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

  const finishDrag = (id: string, dy: number) => {
    const cur = activeRef.current;
    if (!cur) return;
    const delta = Math.round(dy / rowStepRef.current);
    const t = Math.max(0, Math.min(rowsRef.current.length - 1, cur.fromRow + delta));
    deactivate();
    onDragEndRef.current(id, t);
  };

  /** 为某张卡造拖柄 responder（id 闭包捕获，安全）。
   *  拖柄只在编辑模式渲染，所以按下立即激活拖动，不再叠一层长按判定 ——
   *  长按判定是之前「没反应」的根源：300ms 里手指稍微一动就被判成滚动取消，
   *  用户摸半天拖柄都拖不动。编辑模式下拖柄的唯一职责就是拖，直接按下即拖。 */
  const makeHandle = (id: string) => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onPanResponderGrant: () => {
      activate(id);
    },
    onPanResponderMove: (_, g) => {
      if (!activeRef.current) return;
      pan.setValue({ x: 0, y: g.dy });
      const cur = activeRef.current;
      const delta = Math.round(g.dy / rowStepRef.current);
      setTargetRow(Math.max(0, Math.min(rowsRef.current.length - 1, cur.fromRow + delta)));
    },
    onPanResponderRelease: (_, g) => {
      finishDrag(id, g.dy);
    },
    onPanResponderTerminate: () => {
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
