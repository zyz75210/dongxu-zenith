import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * 积累页「我的组件」的自定义布局：顺序 + 尺寸 + 隐藏。
 *
 * 单独一个文件：这份状态只属于积累页（用户 2026-11-23 定的规矩，每页的编辑只改自己），
 * 但排版是纯函数，抽出来才好推演边界。
 *
 * ## 数据模型：一维顺序 + 每张卡独立尺寸
 * 每个板块有自己的 `size`（wide 通栏 / small 半栏），且**用户可以改**。
 * 所以不能存「行」结构（行把两张半栏焊死了，改尺寸会破坏配对），
 * 改为存一维顺序，渲染时按尺寸流式排：
 *   wide 独占一行；small 两张一行；奇数时末尾落单占半行。
 *
 * 拖拽时「半卡成对」：拖动一张半栏，自动带动同一行的另一张一起走，
 * 落点永远对齐到行首，不会出现半张悬空、更不会破坏配对。
 */

const KEY = 'zenith.growthLayout.v2';

export type WidgetSize = 'wide' | 'small';

export type GrowthLayout = {
  /** 板块 id 的顺序（不含隐藏的） */
  order: string[];
  /** 每张卡用户选的尺寸（缺省时用板块默认尺寸） */
  sizes: Record<string, WidgetSize>;
  /** 被彻底隐藏的板块 id */
  hidden: string[];
};

export const DEFAULT_LAYOUT: GrowthLayout = { order: [], sizes: {}, hidden: [] };

function strList(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.filter((x): x is string => typeof x === 'string');
}

function strMap(v: unknown): Record<string, WidgetSize> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const out: Record<string, WidgetSize> = {};
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    if (val === 'wide' || val === 'small') out[k] = val;
  }
  return out;
}

/** 读一次。返回 null 表示没存过 / 读坏了，调用方用默认布局 */
export async function loadGrowthLayout(): Promise<GrowthLayout | null> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const obj = parsed as Record<string, unknown>;
    return { order: strList(obj.order), sizes: strMap(obj.sizes), hidden: strList(obj.hidden) };
  } catch {
    return null;
  }
}

export async function saveGrowthLayout(layout: GrowthLayout): Promise<void> {
  try {
    await AsyncStorage.setItem(KEY, JSON.stringify(layout));
  } catch {
    // 写失败就保持内存状态，下次操作会再写
  }
}

/**
 * 把存下来的布局对齐到当前板块清单（升级加卡 / 删卡 / 手改出错）。
 *
 * 尺寸约束：只有「允许变尺寸」的卡才接受用户的 size 覆盖，
 * 内容复杂、只能保持一种尺寸的卡（跳绳积累 / 本周执行）强制回默认。
 * 这个「谁可调」由调用方通过 canResize 传入，数据层不硬编码板块名。
 */
export function normalizeLayout(
  layout: GrowthLayout | null,
  allIds: string[],
  defaultSize: (id: string) => WidgetSize,
  canResize: (id: string) => boolean,
): GrowthLayout {
  const known = new Set(allIds);
  const seen = new Set<string>();
  const order: string[] = [];
  for (const id of layout?.order ?? []) {
    if (!known.has(id) || seen.has(id)) continue;
    seen.add(id);
    order.push(id);
  }
  for (const id of allIds) {
    if (!seen.has(id)) {
      seen.add(id);
      order.push(id);
    }
  }

  const sizes: Record<string, WidgetSize> = {};
  for (const id of allIds) {
    const over = layout?.sizes?.[id];
    sizes[id] = over && canResize(id) ? over : defaultSize(id);
  }

  const hidden = (layout?.hidden ?? []).filter((id) => known.has(id));
  return { order, sizes, hidden };
}

/** 某张卡当前生效的尺寸 */
export function sizeOf(layout: GrowthLayout, id: string, defaultSize: (id: string) => WidgetSize): WidgetSize {
  return layout.sizes[id] ?? defaultSize(id);
}

/**
 * 把一维顺序按尺寸切成「行」，供渲染和拖拽落点计算用。
 * 每行是 { ids, size }：wide 行 [id]，small 行 [id, id]（可能落单 [id]）。
 */
export type LayoutRow = { ids: string[]; size: WidgetSize };

export function rowsOf(
  order: string[],
  getSize: (id: string) => WidgetSize,
): LayoutRow[] {
  const rows: LayoutRow[] = [];
  for (let i = 0; i < order.length; i += 1) {
    const id = order[i];
    if (getSize(id) === 'wide') {
      rows.push({ ids: [id], size: 'wide' });
      continue;
    }
    const next = order[i + 1];
    if (next !== undefined && getSize(next) === 'small') {
      rows.push({ ids: [id, next], size: 'small' });
      i += 1;
    } else {
      rows.push({ ids: [id], size: 'small' });
    }
  }
  return rows;
}

/**
 * 拖拽：把「一组卡片」从一个位置挪到另一个位置。
 *
 * 拖拽单位是「组」：
 *   wide 卡 → 单张一组
 *   small 卡 → 同行的两张一组（成对拖）
 * 拖到目标行后，整体插入到那个位置，其它卡片顺移。
 *
 * 返回新的 order；不能动（如拖到自己身上）返回 null。
 */
export function dragRows(
  order: string[],
  draggingId: string,
  targetIndex: number,
  getSize: (id: string) => WidgetSize,
): string[] | null {
  const rows = rowsOf(order, getSize);
  const fromIdx = rows.findIndex((r) => r.ids.includes(draggingId));
  if (fromIdx < 0) return null;
  if (targetIndex < 0 || targetIndex >= rows.length) return null;

  const moving = rows[fromIdx];
  const rest = rows.filter((_, i) => i !== fromIdx);
  // 目标位置（在移除 moving 之后的行序列里）
  const insertAt = Math.min(targetIndex, rest.length);
  const nextRows = [...rest.slice(0, insertAt), moving, ...rest.slice(insertAt)];
  return nextRows.flatMap((r) => r.ids);
}

/** 切换某张卡的尺寸（wide ↔ small）。返回新 sizes，若该卡不可调则原样返回。 */
export function toggleSize(
  sizes: Record<string, WidgetSize>,
  id: string,
  defaultSize: (id: string) => WidgetSize,
  canResize: (id: string) => boolean,
): Record<string, WidgetSize> | null {
  if (!canResize(id)) return null;
  const cur = sizes[id] ?? defaultSize(id);
  const flipped: WidgetSize = cur === 'wide' ? 'small' : 'wide';
  const next = { ...sizes, [id]: flipped };
  return next;
}

/** 隐藏一张卡：从 order 移除、加入 hidden（彻底消失，不占位） */
export function hideCard(layout: GrowthLayout, id: string): GrowthLayout {
  if (layout.hidden.includes(id)) return layout;
  return {
    ...layout,
    order: layout.order.filter((x) => x !== id),
    hidden: [...layout.hidden, id],
  };
}

/** 恢复一张卡：从 hidden 移除，插回 order 末尾（用户可再拖动定位） */
export function restoreCard(layout: GrowthLayout, id: string): GrowthLayout {
  if (!layout.hidden.includes(id)) return layout;
  return {
    ...layout,
    order: [...layout.order, id],
    hidden: layout.hidden.filter((x) => x !== id),
  };
}

/** 恢复默认布局 */
export function resetLayout(
  allIds: string[],
  defaultSize: (id: string) => WidgetSize,
): GrowthLayout {
  const sizes: Record<string, WidgetSize> = {};
  for (const id of allIds) sizes[id] = defaultSize(id);
  return { order: allIds, sizes, hidden: [] };
}
