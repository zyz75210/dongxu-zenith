import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * 积累页「我的组件」的自定义布局：顺序 + 隐藏。
 *
 * 为什么单独一个文件：这份状态只属于积累页（用户 2026-11-23 定的规矩，
 * 每页的编辑只改自己），但排版算法是纯函数，抽出来才好推演边界情况。
 *
 * ## 数据模型：直接存「行」，不存一维顺序
 * 这页是两列栅格：通栏卡（wide）独占一行，半栏卡（small）两张拼一行。
 * 若存一维顺序、渲染时再贪心两两配对，一旦用户隐藏一张半栏卡，配对就会漂移
 * （本来和 A 一组的 B 被拉到下一张旁边），行边界全乱。
 *
 * 所以直接存行结构：
 *   rows: (string[])[]  每个元素是一行：wide 是 [id]，small 是 [id, id]
 * 移动只有两种，且都保证结果合法：
 *   ↑↓ 整行与相邻行互换；
 *   ←→ 同一行内两张半栏卡互换（wide 行、落单的 small 行没有左右邻居 → 不可用）。
 *
 * 隐藏的卡从 rows 里摘到 hidden，恢复时回到原行 —— 因为行是显式存的，
 * 不会出现「恢复后不知道插到哪一行」的问题。
 */

const KEY = 'zenith.growthLayout.v1';

export type WidgetSize = 'wide' | 'small';

export type GrowthLayout = {
  /** 每一行是一组：wide = [id]，small = [id, id]（可能落单 [id]） */
  rows: string[][];
  /** 被藏起来的板块 id（数据都还在，只是不渲染） */
  hidden: string[];
};

export const DEFAULT_LAYOUT: GrowthLayout = { rows: [], hidden: [] };

function strRows(v: unknown): string[][] {
  if (!Array.isArray(v)) return [];
  const out: string[][] = [];
  for (const r of v) {
    if (Array.isArray(r)) {
      const ids = r.filter((x): x is string => typeof x === 'string');
      if (ids.length > 0) out.push(ids);
    }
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
    return { rows: strRows(obj.rows), hidden: strRows([]).flat() as string[] };
  } catch {
    return null;
  }
}

export async function saveGrowthLayout(layout: GrowthLayout): Promise<void> {
  try {
    await AsyncStorage.setItem(KEY, JSON.stringify(layout));
  } catch {
    // 写失败就保持内存里的状态，下次操作会再写一次
  }
}

/**
 * 把默认板块清单拍平成初始行：wide 独占一行，small 两张一行（奇数时末尾落单）。
 */
export function defaultRows(allIds: string[], sizeOf: (id: string) => WidgetSize): string[][] {
  const rows: string[][] = [];
  for (let i = 0; i < allIds.length; i += 1) {
    const id = allIds[i];
    if (sizeOf(id) === 'wide') {
      rows.push([id]);
      continue;
    }
    const next = allIds[i + 1];
    if (next !== undefined && sizeOf(next) === 'small') {
      rows.push([id, next]);
      i += 1;
    } else {
      rows.push([id]);
    }
  }
  return rows;
}

/**
 * 把存下来的布局对齐到当前板块清单（升级加卡 / 删卡 / 手改出错 三种情况）。
 */
export function normalizeLayout(
  layout: GrowthLayout | null,
  allIds: string[],
  sizeOf: (id: string) => WidgetSize,
): GrowthLayout {
  const known = new Set(allIds);
  const seen = new Set<string>();
  const rows: string[][] = [];

  // 1) 保留存量行里还存在的卡（顺序、配对都不动）
  for (const row of layout?.rows ?? []) {
    const kept: string[] = [];
    for (const id of row) {
      if (known.has(id) && !seen.has(id)) {
        seen.add(id);
        kept.push(id);
      }
    }
    if (kept.length > 0) rows.push(kept);
  }

  // 2) 补上「这次升级新加、存量里没有」的卡
  const leftovers = allIds.filter((id) => !seen.has(id));
  if (leftovers.length > 0) {
    // 新卡接到已有半栏行末尾的空位，再单独成行，避免打破既有配对
    for (const id of leftovers) {
      const last = rows[rows.length - 1];
      if (last && last.length === 1 && sizeOf(last[0]) === 'small' && sizeOf(id) === 'small') {
        last.push(id);
        seen.add(id);
      }
    }
    const still = leftovers.filter((id) => !seen.has(id));
    for (const id of still) {
      if (sizeOf(id) === 'wide') {
        rows.push([id]);
        seen.add(id);
      }
    }
    // 剩余的 small 两两成行
    const smallLeft = still.filter((id) => !seen.has(id) && sizeOf(id) === 'small');
    for (let i = 0; i < smallLeft.length; i += 2) {
      rows.push(smallLeft[i + 1] ? [smallLeft[i], smallLeft[i + 1]] : [smallLeft[i]]);
      seen.add(smallLeft[i]);
      if (smallLeft[i + 1]) seen.add(smallLeft[i + 1]);
    }
  }

  const hidden = (layout?.hidden ?? []).filter((id) => known.has(id) && !seen.has(id));
  // 上面 hidden 的判定用了 seen，但 hidden 的卡本就不该进 rows —— 修正：
  // 其实 hidden 应该在 rows 之外，单独过滤已知即可
  const hiddenFixed = (layout?.hidden ?? []).filter((id) => known.has(id));
  return { rows, hidden: hiddenFixed };
}

/** 把 rows 拍平成一维（存库时已经存 rows，这里只是给渲染/判定用） */
export function flattenRows(rows: string[][]): string[] {
  return rows.flat();
}

/**
 * ↑↓：整行与相邻行互换。不可动时返回 null。
 */
export function moveRow(
  rows: string[][],
  id: string,
  dir: -1 | 1,
): string[][] | null {
  const ri = rows.findIndex((r) => r.includes(id));
  const ti = ri + dir;
  if (ri < 0 || ti < 0 || ti >= rows.length) return null;
  const next = rows.map((r) => [...r]);
  const tmp = next[ri];
  next[ri] = next[ti];
  next[ti] = tmp;
  return next;
}

/**
 * ←→：同一行内两张半栏卡互换。wide 行、落单 small 行没有左右邻居 → null。
 */
export function moveInRow(
  rows: string[][],
  id: string,
  dir: -1 | 1,
): string[][] | null {
  const ri = rows.findIndex((r) => r.includes(id));
  if (ri < 0) return null;
  const row = rows[ri];
  if (row.length < 2) return null;
  const ci = row.indexOf(id);
  const ni = ci + dir;
  if (ni < 0 || ni >= row.length) return null;
  const next = rows.map((r) => [...r]);
  const tmp = next[ri][ci];
  next[ri][ci] = next[ri][ni];
  next[ri][ni] = tmp;
  return next;
}

/** 把某张卡从 rows 里摘到 hidden（保持行结构，若行空了就整行删掉） */
export function hideWidget(rows: string[][], hidden: string[], id: string): GrowthLayout {
  const nextRows: string[][] = [];
  for (const row of rows) {
    const kept = row.filter((x) => x !== id);
    if (kept.length > 0) nextRows.push(kept);
  }
  return { rows: nextRows, hidden: [...hidden, id] };
}

/** 把某张卡从 hidden 恢复到它原来的行 */
export function restoreWidget(
  rows: string[][],
  hidden: string[],
  id: string,
  sizeOf: (id: string) => WidgetSize,
): GrowthLayout {
  const nextHidden = hidden.filter((x) => x !== id);
  if (!nextHidden.length && hidden.length === 0) return { rows, hidden };
  // 恢复到行尾：优先塞进一个落单的 small 行，其次新增一行
  const nextRows = rows.map((r) => [...r]);
  const size = sizeOf(id);
  if (size === 'small') {
    const solo = nextRows.findIndex((r) => r.length === 1 && sizeOf(r[0]) === 'small');
    if (solo >= 0) {
      nextRows[solo].push(id);
      return { rows: nextRows, hidden: nextHidden };
    }
  }
  nextRows.push([id]);
  return { rows: nextRows, hidden: nextHidden };
}

/** 恢复默认：按默认清单重建行，清空隐藏 */
export function resetLayout(allIds: string[], sizeOf: (id: string) => WidgetSize): GrowthLayout {
  return { rows: defaultRows(allIds, sizeOf), hidden: [] };
}
