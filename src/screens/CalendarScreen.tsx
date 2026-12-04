import React, {
  memo, useCallback, useEffect, useMemo, useRef, useState,
} from 'react';
import {
  Animated, AppState, Dimensions, Easing, Image, Keyboard, PanResponder, ScrollView, StyleSheet,
  Text, TextInput, TouchableOpacity, View,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { C, WEEK_DAYS } from '../theme';
import { Schedule, ScheduleType, ItemType, ITEM_NAME, hasAnySetDone, itemProgress, normalizeScheduleType, resolveItems } from '../data';
import {
  buildMonthCells, Cell, dateKey, dateKeyOf, isFinished, parseDateInput, sameDay,
  timeToMinutes, weekdayIndex,
} from '../utils/date';
import { trainingStreak } from '../utils/streak';
import { weekRangeOf, executionInRange } from '../growth';
import ScheduleCapsule from '../components/ScheduleCapsule';
import StreakFlame, { streakSubPool } from '../components/StreakFlame';
import RotatingText from '../components/RotatingText';

type Props = {
  /** 全部日程（本页按选中日期过滤并排序） */
  schedules: Schedule[];
  /**
   * 所有「真的练过」的日期（YYYY-MM-DD，且至少跳了 1 个）。
   *
   * 首页火焰和历史日期的点亮依据：只要那天运动了就算，不要求把清单上的每一项都勾完 ——
   * 两项做了 1 项也是练了，不能因为剩下 1 项没做就把这一天按成「没练」。
   * 完成率另算（积累页），不用它来否定已经发生的运动。
   */
  trainedDays?: Set<string>;
  /** 初始显示日期，默认今天（新增日程后跳到对应日期用） */
  initialDate?: { y: number; m: number; d: number };
  onOpenProfile: () => void;
  onOpenAdd: () => void;
  onOpenDetail: (item: Schedule) => void;
  /** 点卡片右侧的类型胶囊：切换完成状态 */
  onToggleComplete: (id: string) => void;
  /** 打开底部日期选择器：把当前选中日期和"确认后怎么处理"交给上层 */
  onOpenPicker: (
    init: { y: number; m: number; d: number },
    onPick: (y: number, m: number, d: number) => void,
  ) => void;
  /** 选中日期变化时上报（添加日程页用作默认日期） */
  onSelectDate?: (d: { y: number; m: number; d: number }) => void;
  /** 点右上角齿轮：打开设置页 */
  onOpenSettings: () => void;
  /**
   * 原「全部」入口（顶部标题行右上角）。
   * 已从首页移除：设置页和「我的」页都能进历史日程，这个链接只是快一步，
   * 却一直占着标题行最贵的位置。prop 保留，方便以后想加回来时不用改 App。
   */
  onOpenHistory: () => void;
  /** 头像 uri：改过资料后首页一起更新 */
  avatar?: string;
  /** 点卡片「查看清单」入口：打开这条日程的训练清单页 */
  onGoTrain?: (item: Schedule) => void;
  /** 点数据条右侧的本周进度：进数据报告页看完整统计，并把选中的那天带过去 */
  onOpenReport?: (date?: { y: number; m: number; d: number }) => void;
  /** 空状态「排一条」：快捷新建，表单时长预设成三分钟的一小段 */
  onAddQuick?: () => void;
  /** 长按月历某天：直接在这天新建训练 */
  onAddAt?: (d: { y: number; m: number; d: number }) => void;
  /**
   * 请上层播一次整屏转场（起雾 → 对焦）。
   * 搜索栏的进出不是换页，但视觉上应该和换页是同一件事，
   * 所以直接借上层那套 FrostOverlay，不在这里自己写一份动画。
   */
  onFrost?: () => void;
};

// 月历日期数字统一颜色：比黑色淡一点的深灰
const DAY_TEXT_COLOR = '#2F3239';
// 周末（周六、周日）的活力淡橙
const WEEKEND_COLOR = '#FF9A45';
// 跨月补位日期（上月末尾）的淡化灰
const DIM_COLOR = '#C4C9D2';
/**
 * 「块」这一层的统一底色：日历灰条、日期凸台、数据条全用它。
 * 之前灰条是 #F2F3F6、数据条是 #F7F8FA，一屏两个近似白，看不出层级差别、只觉得脏。
 * 统一到深的那一档——灰条本来就靠这点深度才托得住上面那几个圆点。
 */
const BAND = '#F2F3F6';

/**
 * 本次冷启动的随机种子。
 *
 * 模块只在 App 启动时求值一次，所以它天然满足两个条件：
 *   · 同一次运行内不变 —— 切日期、勾一条都不会让文案乱跳；
 *   · 每次冷启动都不同 —— 用户重开 App，开场那句就换一个。
 * 这就是话术方案里「随机起点」想要的效果，比 hash(userId+日期) 更贴近体感：
 * 后者在同一天永远算出同一个起点，重开多少次都看到同一句。
 */
const SESSION_SEED = Math.floor(Math.random() * 100000);

/** 日期串 + 会话种子 → 落在 [0, len) 的起始序号。同一天内恒定 */
const NO_DAYS: Set<string> = new Set();
function seedIndex(key: string, len: number): number {
  if (len <= 0) return 0;
  let h = SESSION_SEED;
  for (let i = 0; i < key.length; i += 1) {
    h = (h * 31 + key.charCodeAt(i)) | 0;
  }
  return Math.abs(h) % len;
}

/**
 * 冷启动招呼语（两句，拼在每个池的末尾）。
 *
 * 不写「又」「好久不见」这种预设：新人第一次打开也应该是这句话成立的，
 * 不能对着一个从没来过的人说「又见面了」。
 */
const GREETINGS = [
  '嗨，小绳在呢 👋',
  '来啦？今天也动一动',
];

/**
 * 引导句：把用户的注意力往右边引。
 *
 * 分两种，对应右侧两种真实动作：
 *   report → 「本周 X/Y ›」点进数据报告
 *   add    → 「排一条 / 想安排运动就点我 / 点加号安排」点进新建
 * 只在右侧真的能点时才会拼进池子（见 leftView 里的 rightCta 判断）——
 * 往一个点不动的地方引，比不引更伤人。
 * 文案里不写「›」：副行本身不可点，加箭头会让人去点它。
 */
const CTA_REPORT_SUBS = [
  '右边能看这周的成绩',
  '这周练得怎么样，点右边看',
];
const CTA_ADD_SUBS = [
  '右边可以加一条',
  '想跳就在右边排一条',
];

/**
 * 「今天有连击、还没点亮」这一态的副文案池（话术方案 v3.1）。
 *
 * 只收不含天数的句子：主行已经是「连击 N 天」，副行再报一次数字就是啰嗦。
 * 必须是模块级常量 —— 轮播组件靠数组引用判断「池子有没有换」，
 * 每次渲染新建数组会让它每 5 秒重置一次，永远停在第 1 句。
 */
const PENDING_SUBS = [
  '就差今天，跳完这份连击就稳了',
  '跳几下，把连击接上',
  '小绳给你留着位置呢 👀',
];

/**
 * 另外三个「今天」空态的副文案池。
 *
 * 空态本来只有主行一句状态（「第一次来？」「今天还空着」），
 * 一句话摆在那儿像块牌子，没人跟他说第二句。副行补的是「宽慰」而不是「催促」——
 * 动作已经在右侧（想安排运动就点我 / 排一条，点亮今天），副行再喊一遍就啰嗦了。
 *
 * 语气宪法：每 6 句最多出现 1 次「小绳」；不威胁断签、不替用户下结论。
 */
/** 第一次来：一条记录都没有。别一上来就派任务，先给个低到不像任务的门槛 */
const NEW_USER_SUBS = [
  '随便跳几下也算',
  '不用先想好计划',
  '小绳在这儿等你 👀',
];
/** 今天没排，但以前练过：不劝、不追问，给他「空着也合法」的许可 */
const EMPTY_TODAY_SUBS = [
  '今天没排，不勉强',
  '空着也没关系',
  '小绳今天待命，随时喊',
];
/** 今天排了但还没练：主行已经说了「在等你」，副行只补怎样算完成 */
const PLANNED_SUBS = [
  '练完来打个勾',
  '跳完点亮今天，很简单',
  '几分钟就够',
];
/** 今天正好是休息日：恢复日不需要被动，话术只负责「让歇着这件事合法」 */
const TODAY_REST_SUBS = [
  '该歇就歇，才练得久',
  '歇够了才练得动',
  '休息也在计划里',
];

/* ---------------- 其余日期的副文案池 ---------------- */

/** 未来日期、还没排：主行说「还没安排」，副行给个轻推，不催 */
const FUTURE_EMPTY_SUBS = [
  '想好了就加一条',
  '提前排好，到时候省心',
  '小绳先空着等你',
];
/** 未来日期、已排好：只陈述「到时候按计划走」，不提前制造压力 */
const FUTURE_PLANNED_SUBS = [
  '到那天再说',
  '提前排好，心里有数',
  '到时候按计划走',
];
/** 历史空日：不翻旧账（红线①），只说「空着也没什么」 */
const HISTORY_EMPTY_SUBS = [
  '空一天没什么',
  '那天本来就没安排',
  '不用回头看',
];
/** 历史全部完成：这时夸一句具体的，比单纯「已完成」有分量 */
const HISTORY_DONE_SUBS = [
  '这天的都做完了',
  '一条没落，很稳',
  '收工，明天见',
];
/**
 * 历史一项都没勾、也没有训练记录：不追问原因、不替他下结论，只往前看。
 * 「就当休息了」是替他认定那天算什么，犯红线③，撤掉。
 */
const HISTORY_MISS_SUBS = [
  '不影响后面的',
  '不用回头算',
  '计划还在，随时能接着用',
];
/** 历史只排了休息、已打卡：恢复日也值得被承认 */
const REST_DONE_SUBS = [
  '这天本来就不用练',
  '歇够了才练得动',
  '休息也在计划里',
];
/** 历史只排了休息、没打卡：休息日本来就无需操作，责任在产品不在用户 */
const REST_MISS_SUBS = [
  '没事，休息照样算',
  '不影响休息',
  '休息日不用打卡',
];
/**
 * 是不是训练类。休息不算训练，统计口径要分开算：
 * 用户安排了休息日不代表「练了一次」，否则「本周训练 X/Y」会被休息撑虚。
 */
const isTraining = (s: Schedule) => s.type !== 'rest';
// 网格行高与行数（最多 6 行，固定高度避免切换月份时跳动）
// 行高 = 日期数字区(46) + 下方圆点区(DOT_ZONE)，给训练圆点留出空间
const ROW_H = 54;
const MAX_ROWS = 6;
/** 日期数字下方预留的圆点区高度（灰条有训练时才向下延伸到这一段） */
const DOT_ZONE = 12;

/** 选中圆（液体滑块）的直径，和原来 dayBox 一致 */
const BLOB = 34;
/** 选中圆在行内的垂直偏移（距行顶，保持和原 46 行高时一致，蓝圆位置不变） */
const BLOB_TOP = 6;
/** 跨周 / 换月 / 跳转时液滴的起始大小 */
const BLOOM_FROM = 0.45;
/** 旧点溶解的时长：新点在这段时间里同步绽放，两段动作重叠，看着才连贯 */
const GHOST_MS = 185;
/** 数字延后变白：等液滴盖住再亮，避免白字浮在白底上（和底部导航同一套做法） */
const PAINT_DELAY = 130;

/** 网格宽度的初始估算值：屏幕宽 - 左右各 20 的内边距 */
const EST_W = Dimensions.get('window').width - 40;

/**
 * 单个日期格。
 * 之前的写法是整格塞在 MonthGrid 的 map 里，父级一重渲染（哪怕只是某一天变白）
 * 42 个 Text 的 style 数组全部重建 → 42 次文字重排，安卓上一掉就是一帧。
 * 这里拆成 memo：props 全是原始值 + 稳定引用（cell 由 useMemo 产出不会变），
 * 所以一次选中只有"原来的那天"和"新的那天"两格真正重渲染。
 */
const DayCell = memo(function DayCell({
  cell, gy, gm, col, isSel, paint, dots, onPressDay, onLongPressDay,
}: {
  cell: Cell;
  gy: number;
  gm: number;
  /** 列下标 0-6（0=周一 … 6=周日），用来判断周末和跨月淡化 */
  col: number;
  isSel: boolean;
  paint: boolean;
  /** 该日期的训练类型数组（去重后），用来在数字下方画小圆点 */
  dots: ScheduleType[];
  onPressDay: (cell: Cell, gy: number, gm: number) => void;
  /** 长按：直接在这天新建训练 */
  onLongPressDay: (cell: Cell, gy: number, gm: number) => void;
}) {
  // 三种状态用三个静态样式对象，不再每次渲染新建 { color } 对象
  // 选中的数字仍走原来的"变白"逻辑（dayWait/dayOn 不动，液体滑块动画一行不碰）。
  // 只有"非选中"态按 周末橙 / 跨月淡化 / 普通深灰 三种静态样式区分。
  const textStyle = !isSel
    ? (cell.type === 'prev' ? styles.dayDim : (col >= 5 ? styles.dayWeekend : styles.dayOff))
    : paint ? styles.dayOn : styles.dayWait;
  return (
    <TouchableOpacity
      style={styles.cell}
      activeOpacity={0.6}
      onPress={() => onPressDay(cell, gy, gm)}
      onLongPress={() => onLongPressDay(cell, gy, gm)}
      delayLongPress={400}
    >
      <View style={styles.dayBox}>
        <Text style={textStyle}>{cell.day}</Text>
      </View>
      {dots.length > 0 ? (
        <View style={styles.dotRow}>
          {dots.map((t, i) => (
            <View key={i} style={[styles.dot, { backgroundColor: C.typeDot[t] }]} />
          ))}
        </View>
      ) : (
        <View style={styles.dotRowEmpty} />
      )}
    </TouchableOpacity>
  );
});

/** 某一天在月历里的格位：行号、列号，以及滑块要平移到的 x / y */
function blobPosFor(gridW: number, y: number, m: number, d: number) {
  const firstWeekday = (new Date(y, m, 1).getDay() + 6) % 7;
  const idx = firstWeekday + d - 1;
  const col = idx % 7;
  const row = Math.floor(idx / 7);
  const cellW = (gridW || 300) / 7;
  return {
    row,
    col,
    x: col * cellW + (cellW - BLOB) / 2,
    y: row * ROW_H + BLOB_TOP,
  };
}

/**
 * 单个月份的网格，分三层（从下往上）：
 * 1. 浅灰长条层（绝对定位，一次算好每段的 left/width/top）
 * 2. 液体滑块层（整页唯一一个，靠 translateX/translateY 定位）
 * 3. 日期格层（普通流式排布，所以数字永远画在滑块上面）
 *
 * 滑块必须放在"页"这一层、而不是塞进某一行：放进行里的话，跨行选中时
 * React 得先在旧行卸载、再到新行创建，中间会有一帧停在错误坐标上 ——
 * 表现就是斜着点日期时邻格闪一下色块。
 */
const MonthGrid = memo(function MonthGrid({
  y, m, selDay, paint, withBlob,
  blobX, blobY, grow, blobOpacity,
  ghostX, ghostY, ghostScale, ghostOpacity,
  dotsByDay, onPressDay, onLongPressDay,
}: {
  y: number;
  m: number;
  /** 选中日：-1 表示这个网格里没有选中项 */
  selDay: number;
  /** 数字是否已经变白（液滴到位后才变） */
  paint: boolean;
  /** 这个网格要不要显示滑块（只有中间那页要，恒定不变） */
  withBlob: boolean;
  blobX: Animated.Value;
  blobY: Animated.Value;
  grow: Animated.Value;
  blobOpacity: Animated.Value;
  ghostX: Animated.Value;
  ghostY: Animated.Value;
  ghostScale: Animated.Value;
  ghostOpacity: Animated.Value;
  /** 日期键 → 该日训练类型数组（去重），供日期格画圆点 */
  dotsByDay: Map<string, ScheduleType[]>;
  onPressDay: (cell: Cell, gy: number, gm: number) => void;
  onLongPressDay: (cell: Cell, gy: number, gm: number) => void;
}) {
  const cells = useMemo(() => buildMonthCells(y, m), [y, m]);

  const rows = useMemo(() => {
    const out: (Cell | null)[][] = [];
    for (let i = 0; i < cells.length; i += 7) {
      const row = cells.slice(i, i + 7) as (Cell | null)[];
      while (row.length < 7) row.push(null);
      out.push(row);
    }
    return out;
  }, [cells]);

  // 浅灰长条：按行拆成"本月连续日期"的区段，位置一次算好，渲染时不再新建对象
  const bands = useMemo(() => {
    const out: { key: string; top: number; left: number; width: number }[] = [];
    rows.forEach((row, r) => {
      let s = -1;
      const push = (start: number, end: number) => {
        out.push({
          key: `${r}-${start}`,
          top: r * ROW_H + 6,
          left: (start / 7) * 100,
          width: ((end - start + 1) / 7) * 100,
        });
      };
      row.forEach((cell, i) => {
        const isCur = cell !== null && cell.type === 'cur';
        if (isCur && s === -1) s = i;
        if (!isCur && s !== -1) {
          push(s, i - 1);
          s = -1;
        }
      });
      if (s !== -1) push(s, 6);
    });
    return out;
  }, [rows]);

  // 有训练的日期：在底灰条(34)下方多延伸一段(DOT_ZONE)，露出放圆点的空间。
  // 按"连续有训练的日期"合并成段，中间无缝连成一条（顶部直角贴主灰条）。
  // 段端若已经是主灰条的边界（左/右相邻格不是本月日期），需要填充圆角把凹坑填平。
  const tallBands = useMemo(() => {
    const out: {
      key: string; top: number; left: number; width: number;
      roundLeft: boolean; roundRight: boolean;
    }[] = [];
    rows.forEach((row, r) => {
      let s = -1;
      const push = (start: number, end: number) => {
        // 左/右相邻格是否为本月日期：不是 → 这一端就是主灰条边界，需要填平圆角
        const leftCell = start > 0 ? row[start - 1] : null;
        const rightCell = end < 6 ? row[end + 1] : null;
        const leftIsCur = leftCell !== null && leftCell.type === 'cur';
        const rightIsCur = rightCell !== null && rightCell.type === 'cur';
        out.push({
          key: `t-${r}-${start}`,
          top: r * ROW_H + 6 + 34 - 1,
          left: (start / 7) * 100,
          width: ((end - start + 1) / 7) * 100,
          roundLeft: !leftIsCur,
          roundRight: !rightIsCur,
        });
      };
      row.forEach((cell, i) => {
        const has = cell !== null && cell.type === 'cur'
          && (dotsByDay.get(dateKey(y, m, cell.day))?.length ?? 0) > 0;
        if (has && s === -1) s = i;
        if (!has && s !== -1) {
          push(s, i - 1);
          s = -1;
        }
      });
      if (s !== -1) push(s, 6);
    });
    return out;
  }, [rows, dotsByDay, y, m]);

  return (
    <View style={styles.gridPage}>
      {bands.map((b) => (
        <View
          key={b.key}
          style={[
            styles.dayBand,
            { top: b.top, left: `${b.left}%`, width: `${b.width}%` },
          ]}
        />
      ))}

      {tallBands.map((b) => (
        // 主灰条左右端是"向内凹"的圆角(10)，凸出块直角顶在凹弧下会形成 ( 形凹坑。
        // 段端已是主灰条边界时，用直角填充块把凹坑填平，让侧边变成竖直平边（类似 I）。
        // roundLeft / roundRight 已在计算时按"相邻格是否本月日期"判定，
        // 所以月初从中间开始、月末在中间结束都能正确填平。
        <View
          key={b.key}
          style={[
            styles.dayBandTall,
            { top: b.top, left: `${b.left}%`, width: `${b.width}%` },
          ]}
        >
          {b.roundLeft && <View style={styles.edgeFillL} />}
          {b.roundRight && <View style={styles.edgeFillR} />}
        </View>
      ))}

      {withBlob && (
        <>
          {/*
            残影：跨行选中时，旧位置那颗圆在原地缩小 + 淡出（像被吸走），
            新位置那颗同时淡入 + 绽放。两个动作重叠，所以看不到"圆突然消失"的断点。
            只在跨行时出现，平时 opacity 为 0、不参与绘制。
          */}
          <Animated.View
            key="ghost"
            pointerEvents="none"
            style={[
              styles.blob,
              {
                opacity: ghostOpacity,
                transform: [
                  { translateX: ghostX },
                  { translateY: ghostY },
                  { scale: ghostScale },
                ],
              },
            ]}
          />
          {/*
            主滑块：只有位移 + 缩放，始终是正圆 —— 不做任何横向/纵向拉伸，
            液体感靠弹簧的过冲回弹和「旧点溶解 + 新点绽放」的重叠来给。
          */}
          <Animated.View
            key="blob"
            pointerEvents="none"
            style={[
              styles.blob,
              {
                opacity: blobOpacity,
                transform: [
                  { translateX: blobX },
                  { translateY: blobY },
                  { scale: grow },
                ],
              },
            ]}
          />
        </>
      )}

      {rows.map((row, r) => (
        <View key={r} style={styles.gridRow}>
          {row.map((cell, i) => (
            cell === null ? (
              <View key={i} style={styles.cell} />
            ) : (
              <DayCell
                key={i}
                cell={cell}
                gy={y}
                gm={m}
                col={i}
                isSel={cell.type === 'cur' && cell.day === selDay}
                paint={paint}
                dots={cell.type === 'cur' ? (dotsByDay.get(dateKey(y, m, cell.day)) ?? []) : []}
                onPressDay={onPressDay}
                onLongPressDay={onLongPressDay}
              />
            )
          ))}
        </View>
      ))}
    </View>
  );
});

function CalendarScreen({
  onOpenProfile, onOpenAdd, onOpenDetail, onOpenPicker, onSelectDate,
  onOpenSettings, schedules, initialDate, onToggleComplete, avatar,
  onGoTrain, onAddAt, onOpenReport, onAddQuick, onFrost, trainedDays = NO_DAYS,
}: Props) {
  /*
   * 「今天」必须是会走的。
   *
   * 原来写 useMemo(() => new Date(), [])，日期冻结在挂载那一刻：
   * 晚上 11 点打开、过了零点还停在昨天 —— 日历高亮昨天、连「本周」都跟着算错，
   * 只有重启 App 才会对。现在每分钟查一次、每次回到前台查一次，跨天立即翻页。
   * 同一天内 setToday 直接返回原对象，不会引起多余重渲染。
   */
  const [today, setToday] = useState(() => new Date());
  useEffect(() => {
    const sync = () => {
      const now = new Date();
      const k = (d: Date) => dateKey(d.getFullYear(), d.getMonth(), d.getDate());
      setToday((prev) => (k(prev) === k(now) ? prev : now));
    };
    const timer = setInterval(sync, 60 * 1000);
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active') sync();
    });
    return () => { clearInterval(timer); sub.remove(); };
  }, []);

  // 长按新建：用 ref 中转，保持 pressDayLong 的 useCallback 引用稳定
  const addAtRef = useRef(onAddAt);
  addAtRef.current = onAddAt;
  // 首次进入用 initialDate（新日程保存后跳到那天），没传就用今天
  const initDate = useMemo(
    () => initialDate ?? { y: today.getFullYear(), m: today.getMonth(), d: today.getDate() },
    [],
  );

  const [view, setView] = useState({ y: initDate.y, m: initDate.m });
  const [sel, setSel] = useState(initDate);

  /**
   * 跨天时把「停在昨天」的选择推到新的一天。
   *
   * 只推原来正停在「旧今天」的情况：用户主动翻到别的日子（回看上周、看计划），
   * 零点一到就把他弹回来是很粗暴的。月份视图同理，只在还停在旧月份时跟着走。
   */
  const prevTodayKey = useRef(
    dateKey(today.getFullYear(), today.getMonth(), today.getDate()),
  );
  useEffect(() => {
    const cur = dateKey(today.getFullYear(), today.getMonth(), today.getDate());
    const old = prevTodayKey.current;
    if (cur === old) return;
    prevTodayKey.current = cur;
    setSel((s) => (dateKey(s.y, s.m, s.d) === old
      ? { y: today.getFullYear(), m: today.getMonth(), d: today.getDate() }
      : s));
    setView((v) => (v.y === today.getFullYear() && v.m === today.getMonth()
      ? v
      : { y: today.getFullYear(), m: today.getMonth() }));
  }, [today]);

  /* ---------------- 按日期搜索（只用来跳到那一天，不是内容搜索） ---------------- */
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const [searchErr, setSearchErr] = useState<string | null>(null);
  // 边打边判断：合法才亮「跳转」，不合法就让它保持灰（不用等用户按了才报错）
  const parsedQuery = useMemo(() => parseDateInput(query), [query]);

  // 把选中的日期同步给上层（只在日期真正变化时触发，回调保持稳定不会循环）
  useEffect(() => {
    onSelectDate?.(sel);
  }, [sel, onSelectDate]);

  // 网格宽度：先用屏幕宽度估算，onLayout 后取精确值
  const [gridW, setGridW] = useState(EST_W);
  const gridWRef = useRef(gridW);
  gridWRef.current = gridW;

  /** 当前选中日期 / 正在显示的月份，供稳定回调里读取最新值 */
  const selRef = useRef(sel);
  selRef.current = sel;
  const viewRef = useRef(view);
  viewRef.current = view;

  /**
   * 位移值 tx + 一个 epoch 计数：
   * 切月时把月份、tx（换成全新的 0 值）和 epoch 一起提交，让三个网格整棵重挂，
   * 新挂载的视图直接用 0 位移。这样既不会残留旧的 native 位移，
   * 也不会出现"内容先回弹一帧"的闪动。
   */
  const [epoch, setEpoch] = useState(0);
  const [tx, setTx] = useState(() => new Animated.Value(0));
  const txRef = useRef(tx);
  txRef.current = tx;

  // 非滑动方式切月（按钮/选日期）时，顺手把位移归零
  const resetTx = () => txRef.current.setValue(0);

  /* ---------------- 选中态的液体滑块 ---------------- */

  const initPos = useMemo(() => blobPosFor(EST_W, initDate.y, initDate.m, initDate.d), []);
  const [blobX] = useState(() => new Animated.Value(initPos.x));
  const [blobY] = useState(() => new Animated.Value(initPos.y));
  const [grow] = useState(() => new Animated.Value(1));
  /** 主滑块的透明度（跨行绽放时淡入） */
  const [blobOpacity] = useState(() => new Animated.Value(1));
  /** 残影：旧位置那颗圆，跨行时原地溶解 */
  const [ghostX] = useState(() => new Animated.Value(initPos.x));
  const [ghostY] = useState(() => new Animated.Value(initPos.y));
  const [ghostScale] = useState(() => new Animated.Value(1));
  const [ghostOpacity] = useState(() => new Animated.Value(0));

  /** 上一次滑块停在哪：用来判断"同一周可以横move"还是"跨周要溶解 + 绽放" */
  const lastRef = useRef({ month: `${initDate.y}-${initDate.m}`, row: initPos.row });
  /** 滑块当前的目标坐标（残影就从这个点起溶） */
  const posRef = useRef({ x: initPos.x, y: initPos.y });
  /** 本次要播哪种动画 */
  const playQueue = useRef<'slide' | 'cross' | 'bloom' | null>(null);
  /** 横向滑动时滑块要去的 x */
  const pendingX = useRef(initPos.x);
  const animating = useRef(false);

  /** 数字变白的状态：先灰，液滴盖上去之后再变白 */
  const [paint, setPaint] = useState(true);
  const paintTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearPaintTimer = () => {
    if (paintTimer.current) {
      clearTimeout(paintTimer.current);
      paintTimer.current = null;
    }
  };
  useEffect(() => clearPaintTimer, []);

  /**
   * 选中某一天，并决定用哪种液体动画（三种都保持正圆，不做任何拉伸）：
   * 1. 同一周（同一行）→ 滑块横向滑过去，弹簧轻微过冲再停住
   * 2. 同月跨行 → 旧点原地溶解（缩 + 淡出），新点同时淡入 + 绽放，两段重叠没有断点
   * 3. 换月 / 跳转 → 网格整棵重挂，残影没有意义，只在新日期上绽放
   */
  const selectDate = (y: number, m: number, d: number, forceGrow = false) => {
    const cur = selRef.current;
    const v = viewRef.current;
    const monthChanged = y !== v.y || m !== v.m;
    // 日期和月份都没变：什么都没发生，不要白播一次动画
    if (!monthChanged && cur.y === y && cur.m === m && cur.d === d) return;

    // 上一次的动画可能还没停稳（连点），先掐断，新的动画从当前位置接着走
    blobX.stopAnimation();
    blobY.stopAnimation();
    grow.stopAnimation();
    blobOpacity.stopAnimation();
    ghostScale.stopAnimation();
    ghostOpacity.stopAnimation();

    const w = gridWRef.current || 300;
    const p = blobPosFor(w, y, m, d);
    const sameRow = !monthChanged && lastRef.current.row === p.row;
    const slide = sameRow && !forceGrow;

    if (slide) {
      // 横向平移：起点就是当前值，只改目标位置（y 本来就没变，设一次防止漂移）
      blobY.setValue(p.y);
      grow.setValue(1);
      blobOpacity.setValue(1);
      ghostOpacity.setValue(0);
      pendingX.current = p.x;
      playQueue.current = 'slide';
    } else {
      // 先把残影钉在"上一次停留的位置"，让它从那儿溶掉
      const prev = posRef.current;
      ghostX.setValue(prev.x);
      ghostY.setValue(prev.y);
      ghostScale.setValue(1);
      // 同月跨行才需要残影；换月时网格整棵重挂，残影只会错位
      ghostOpacity.setValue(monthChanged ? 0 : 1);

      // 新点：x/y 一次性摆到目标日期的正中心，然后在原地由小变大（不位移、不拉伸）。
      // 起始透明，所以"出现"那一下是无痕的，眼睛只看到它从中心长出来。
      blobX.setValue(p.x);
      blobY.setValue(p.y);
      grow.setValue(BLOOM_FROM);
      blobOpacity.setValue(0);
      playQueue.current = monthChanged ? 'bloom' : 'cross';
    }
    posRef.current = { x: p.x, y: p.y };
    lastRef.current = { month: `${y}-${m}`, row: p.row };

    // 数字先变回深灰，等液滴到位再变白
    setPaint(false);
    clearPaintTimer();
    paintTimer.current = setTimeout(() => setPaint(true), PAINT_DELAY);

    if (monthChanged) setView({ y, m });
    setSel({ y, m, d });
  };
  const selectRef = useRef(selectDate);
  selectRef.current = selectDate;

  // 选中状态提交后播动画：放在 effect 里，保证视图已经按新的位置/大小渲染过一帧
  useEffect(() => {
    const mode = playQueue.current;
    if (!mode) return;
    playQueue.current = null;
    animating.current = true;

    const done = () => { animating.current = false; };

    if (mode === 'slide') {
      // 横向滑行：不加任何形变（始终正圆）。液体感靠弹簧本身 ——
      // damping 比"刚好不甩"低一档，圆的边缘会轻轻冲过目标一两像素再收回来，
      // 像一滴水在台面上滑到位后晃一下停住。
      Animated.spring(blobX, {
        toValue: pendingX.current,
        useNativeDriver: true,
        stiffness: 300,
        damping: 21,
        mass: 0.9,
      }).start(done);
      return;
    }

    /**
     * 新点绽放：纯正圆，在选中日期的**正中心**由小变大，不位移、不拉伸。
     * 液体感全靠弹簧本身：220/15/0.9（约 15% 回弹），
     * 长到满尺寸会轻轻鼓过一点再收回来，像一滴水在格子里摊开又收圆。
     */
    const bloomIn = [
      Animated.timing(blobOpacity, {
        toValue: 1,
        duration: 110,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.spring(grow, {
        toValue: 1,
        useNativeDriver: true,
        stiffness: 220,
        damping: 15,
        mass: 0.9,
      }),
    ];

    if (mode === 'cross') {
      // 旧点溶解 + 新点绽放重叠播放：一颗缩没了，另一颗刚好长出来，中间没有黑场。
      // 旧点的"缩"用 outQuad（一上来就明显变小，像被吸走），
      // 透明度用 inQuad（先保持看得见、最后才消失），两下一配合就不是"闪一下"，而是"化掉"。
      Animated.parallel([
        ...bloomIn,
        Animated.timing(ghostScale, {
          toValue: 0.14,
          duration: GHOST_MS,
          easing: Easing.out(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(ghostOpacity, {
          toValue: 0,
          duration: GHOST_MS,
          easing: Easing.in(Easing.quad),
          useNativeDriver: true,
        }),
      ]).start(done);
    } else {
      Animated.parallel(bloomIn).start(done);
    }
  }, [sel, view, blobX, blobY, grow, blobOpacity, ghostScale, ghostOpacity]);

  // 网格真实宽度到手后，把滑块重新摆正（比如横竖屏、字体缩放造成的差别）
  useEffect(() => {
    if (animating.current) return;
    const p = blobPosFor(gridW, viewRef.current.y, viewRef.current.m, selRef.current.d);
    lastRef.current = { month: `${viewRef.current.y}-${viewRef.current.m}`, row: p.row };
    posRef.current = { x: p.x, y: p.y };
    blobX.setValue(p.x);
    blobY.setValue(p.y);
    grow.setValue(1);
    blobOpacity.setValue(1);
    ghostOpacity.setValue(0);
    pendingX.current = p.x;
  }, [gridW, blobX, blobY, grow, blobOpacity, ghostOpacity]);

  const busy = useRef(false);
  // 动画卡住时的兜底：超过 800ms 还处于 busy，强制解锁，避免整块日历"点不动"
  const busyAt = useRef(0);
  const lock = () => {
    busy.current = true;
    busyAt.current = Date.now();
  };
  const unlock = () => {
    busy.current = false;
    busyAt.current = 0;
  };
  const isBusy = () => {
    if (!busy.current) return false;
    if (Date.now() - busyAt.current > 800) {
      unlock();
      return false;
    }
    return true;
  };

  /**
   * 主界面现在常驻不卸载（为了转场动画），所以新增日程保存后
   * 上层改 initialDate 不会再靠"重挂"生效，这里补一次同步：
   * 只有日期真的变了才跳，用户自己点日期造成的变化会被 key 比对挡掉。
   */
  const initKeyRef = useRef(
    `${initDate.y}-${initDate.m}-${initDate.d}`,
  );
  useEffect(() => {
    if (!initialDate) return;
    const k = `${initialDate.y}-${initialDate.m}-${initialDate.d}`;
    if (k === initKeyRef.current) return;
    initKeyRef.current = k;
    resetTx();
    setEpoch((e) => e + 1);
    selectRef.current(initialDate.y, initialDate.m, initialDate.d, true);
  }, [initialDate]);

  const selDate = new Date(sel.y, sel.m, sel.d);
  const isToday = sameDay(selDate, today);
  const dayKey = dateKey(sel.y, sel.m, sel.d);
  // 今天：用来判断某条日程是否已经"隔天超时"
  const todayKey = dateKey(today.getFullYear(), today.getMonth(), today.getDate());
  /**
   * 今天有没有有效训练记录。
   * 从日期集合里现取，不单独传一个布尔 —— 历史日期要用同一份数据判断，
   * 两个入口各存一份很容易出现「今天亮了、昨天没亮」的不一致。
   */
  const trainedToday = trainedDays.has(todayKey);

  // 选中那天的日程，按开始时间排序
  const daySchedules = useMemo(
    () =>
      schedules
        .filter((s) => s.date === dayKey)
        .sort((a, b) => timeToMinutes(a.start) - timeToMinutes(b.start)),
    [schedules, dayKey],
  );
  const dayCount = daySchedules.length;

  // 日期键 → 该日日程类型（去重、按固定顺序），供月历格画圆点
  const dotsByDay = useMemo(() => {
    const map = new Map<string, ScheduleType[]>();
    // 日程只有两类：训练在前、休息在后（休息是低饱和灰，放边上不抢眼）
    const order: ScheduleType[] = ['train', 'rest'];
    for (const s of schedules) {
      // 旧数据里存的是 rope/fitness/run，这里归一化成 train 再画点，
      // 否则 order.indexOf 找不到会返回 -1，圆点顺序会乱
      const kind = normalizeScheduleType(s.type);
      const arr = map.get(s.date);
      if (!arr) {
        map.set(s.date, [kind]);
      } else if (!arr.includes(kind)) {
        arr.push(kind);
        arr.sort((a, b) => order.indexOf(a) - order.indexOf(b));
      }
    }
    return map;
  }, [schedules]);

  // 连续打卡天数 + 本周训练统计（数据条用），全部由真实日程即时算
  // 「本周」跟随当前选中日期所在的周：点到哪天就统计哪一周。
  // 为什么从「月」收到「周」：一个月一多排，前几天的成绩会被整月分母稀释成个位数，
  // 「完成率 8%」不是结论、只是日历走了多远；而且报告页首屏已经改成本周，
  // 首页写 3/7、报告页写 12/20 的老问题又会回来。
  const statsBar = useMemo(() => {
    /*
     * 连击只有一个标准：那天有没有练。具体来源见 trainingStreak ——
     * 已完成日程 ∪ 有效记录 ∪ 清单里有组进度的日子，两边页面共用同一份实现。
     */
    const streak = trainingStreak(schedules, trainedDays, todayKey);
    const { startKey: weekStart, endKey: weekEnd } = weekRangeOf(selDate);
    /**
     * 分母 = **整周计划**（周一到周日），不再裁到今天。
     *
     * 裁到今天的后果：周六晚上看本周，周日的训练不在分母里 ——
     * 本周明明排了两次训练，数据条写「0/1」，看着就是数据错了；
     * 而且过了零点分母会自己涨一次，比错更难解释。
     * 整周做分母之后，周一「0/16」读作「这周要练 16 组」，是计划不是欠债。
     */
    const isFutureWeek = weekStart > todayKey;
    const exec = isFutureWeek
      // 整周都在未来：还没开始，不能给 0% 这种"没做到"的暗示
      ? { rate: 0, doneSets: 0, totalSets: 0, activeDays: 0, hasPlan: false }
      : executionInRange(schedules, trainedDays, weekStart, weekEnd);
    const weekAll = schedules.filter((s) => s.date >= weekStart && s.date <= weekEnd);
    // 休息天数也按整周算：说「本周休息 3 天」时，用户想的是这一周排了几天休息
    const weekRest = weekAll.filter((s) => !isTraining(s)).length;
    /**
     * 距离「最近一次动」过了几天：用来区分「第一次来」和「断了很久又回来」。
     * 只看今天之前的记录（今天的安排还没完成，不算动过）。
     * 没有任何历史 → -1，代表这是个全新的用户。
     */
    const pastDates = schedules
      .filter((s) => s.date < todayKey)
      .map((s) => s.date)
      .sort();
    const lastActive = pastDates.length > 0 ? pastDates[pastDates.length - 1] : null;
    const daysSinceActive = lastActive
      ? Math.round((new Date(todayKey).getTime() - new Date(lastActive).getTime()) / 86400000)
      : -1;
    return {
      streak,
      weekDone: exec.doneSets,
      weekTotal: exec.totalSets,
      weekRest,
      /** 这一周一共排了几条（含未来的天）：未来那一周没有"已完成"可谈，只能报计划数 */
      weekPlanned: weekAll.length,
      /** 整周都在未来：右侧不该说「还空着」，更不该让人「排一条」 */
      weekIsFuture: isFutureWeek,
      daysSinceActive,
      /** 选中的周是不是「今天所在的周」：决定右边说「本周」还是「当周」 */
      isThisWeek: weekStart <= todayKey && todayKey <= weekEnd,
      /** 选中日期相对今天的位置：左边那句短话的语义完全由它决定 */
      isPastDay: dayKey < todayKey,
      isFutureDay: dayKey > todayKey,
    };
  }, [schedules, sel, todayKey, dayKey, trainedDays]);

  /**
   * 这个人有没有「来过」的痕迹：排过日程，或者练过至少一次。
   *
   * 只看日程会漏掉一类常见用户 —— 从训练页直接开跳、从不建日程。
   * 对他们说「第一次来？」是错的，加号也会一直不出现。
   */
  const hasRecord = useMemo(
    () => schedules.length > 0 || trainedDays.size > 0,
    [schedules, trainedDays],
  );

  /**
   * 右侧那个动作到底是什么，决定副行该怎么引导：
   *   report → 「本月 X/Y ›」进数据报告
   *   add    → 「排一条 / 想安排运动就点我 / 点加号安排」进新建
   *   null   → 只是一行字（本周休息 N 天 / 那周是空的 / 还空着），点了没反应
   * 顺序必须和下面 JSX 里右侧的渲染顺序一致，否则会引导到点不动的地方。
   */
  const rightCta = useMemo((): 'report' | 'add' | null => {
    if (!hasRecord) return 'add';
    if (statsBar.isFutureDay && daySchedules.length === 0) return 'add';
    if (statsBar.weekTotal > 0) return 'report';
    if (statsBar.weekTotal === 0 && statsBar.weekRest === 0 && statsBar.isThisWeek) return 'add';
    return null;
  }, [hasRecord, statsBar, daySchedules]);

  /**
   * 数据条左侧那句短话。
   * 今天 → 说「当下的连续战绩」；历史 → 说「那天的结果」；未来 → 只说「安排」。
   * 三种时间态必须分开，否则会出现「三个月前的那天，你已坚持 12 天」这种驴唇不对马嘴。
   */
  const leftView = useMemo((): {
    icon: React.ComponentProps<typeof Ionicons>['name'];
    color: string;
    prefix?: string;
    num?: string;
    unit?: string;
    text?: string;
    /**
     * 副文案轮播池。有值时每 5 秒换一句（淡出淡入）。
     * 一个字符串也能当池传（长度 1 时等同静态文字），所以不再单设静态的 sub 字段。
     */
    subPool?: string[];
    /** 有值就表示「这一档用自绘火焰」，值即轮廓形态；其余状态仍用 Ionicons */
    flame?: 'solid' | 'linear';
    /**
     * 第一次来：一条日程记录都没有（新用户，或把历史删光了）。
     * 这种时候右侧那句「排一条」太省事、也不像在对人说话，
     * 换成一句更主动的邀请 —— 一个刚打开 App 的人，需要的是被招呼一声。
     */
    firstVisit?: boolean;
  } => {
    /**
     * 组池子的规则（2026-12 定）：
     *   1. 「今天」这一屏，第一句固定是冷启动招呼语（两句里随机一句）——
     *      打开 App 先被招呼一声，比先看到数据像个人。
     *   2. 中间是这一档的基础句。
     *   3. 末尾只放**一句**引导语。两种说法都说一遍会像在念稿，
     *      每轮随机挑一句，重复得没那么机械。
     * rightCta 为 null（右侧只是文字、点不动）时整段引导都不放。
     *
     * 池首有招呼语时，轮播的循环起点要跳过它（父级传 loopStart=1），
     * 否则 30 秒后又冒一句「嗨，小绳在呢」。
     */
    const buildPool = (base: string[]): string[] => {
      const ctas = rightCta === 'report'
        ? CTA_REPORT_SUBS
        : rightCta === 'add' ? CTA_ADD_SUBS : [];
      const parts: string[] = [];
      // 招呼语只在「今天」出现：切到昨天还说「来啦」很怪
      if (dayKey === todayKey) {
        parts.push(GREETINGS[seedIndex(`${todayKey}#greet`, GREETINGS.length)]);
      }
      parts.push(...base);
      if (ctas.length > 0) {
        parts.push(ctas[seedIndex(`${dayKey}#cta`, ctas.length)]);
      }
      return parts;
    };

    const total = daySchedules.length;
    const doneCount = daySchedules.filter((s) => isFinished(s, todayKey)).length;
    // 训练与休息分开：文案要对得上「练了」还是「歇了」，不能混着说
    const trainList = daySchedules.filter(isTraining);
    const trainTotal = trainList.length;
    /*
     * 清单项层面的进度，历史判定用它而不是「日程条数」。
     *
     * 一条日程里常有两项，做完 1 项时这条日程的 completed 仍是 false ——
     * 按条数算会把「练了一半」误判成「没练」，这正是用户最早反馈的那一幕。
     */
    const itemStat = itemProgress(trainList.flatMap((s) => resolveItems(s)));
    /*
     * 有没有「练过一点」：任意一项动过至少一组。
     * 单独算这个是因为 itemStat 只统计练满的项 —— 3 组做了 1 组，
     * 在 itemStat 里仍是 0 项完成，但人确实来过，得算进「完成了一部分」。
     */
    const anySet = trainList.some((s) => hasAnySetDone(resolveItems(s)));

    // 未来：还没发生，只陈述排了几条，不做任何评价
    if (statsBar.isFutureDay) {
      return total > 0
        ? {
          icon: 'calendar-outline', color: C.primary, text: `已安排 ${total} 条`,
          subPool: buildPool(FUTURE_PLANNED_SUBS),
        }
        : {
          icon: 'calendar-outline', color: C.gray, text: '还没安排',
          subPool: buildPool(FUTURE_EMPTY_SUBS),
        };
    }

    // 历史：说那天的结果
    if (statsBar.isPastDay) {
      // 那天压根没排——别说「忙忘啦」，那是在冤枉人
      if (total === 0) {
        return {
          icon: 'remove-outline', color: C.gray, text: '那天空着',
          subPool: buildPool(HISTORY_EMPTY_SUBS),
        };
      }
      // 那天只排了休息：这是计划内的恢复日，不能按「训练完成率」去算
      if (trainTotal === 0) {
        return doneCount === total
          ? {
            icon: 'moon', color: C.typeDot.rest, text: '休息到位',
            subPool: buildPool(REST_DONE_SUBS),
          }
          // 休息日本来就不需要他操作，责任在产品，不在用户
          : {
            icon: 'moon-outline', color: C.gray, text: '休息不受影响',
            subPool: buildPool(REST_MISS_SUBS),
          };
      }
      if (itemStat.total > 0 && itemStat.done === itemStat.total) {
        return {
          icon: 'checkmark-circle', color: C.done, text: '全部完成',
          subPool: buildPool(HISTORY_DONE_SUBS),
        };
      }
      /*
       * 有运动、但清单没全勾完 —— 统一成「完成了一部分」，全套只用这一套话术。
       *
       * 两条路都算这一天动了：
       *   · 清单里至少勾完一项（itemStat.done > 0）
       *   · 那天有有效训练记录（从训练页直接练的，可能一项都没勾）
       *
       * 这里的判断只管「那天动了没有」；完成率是另一件事，留给积累页统计，
       * 不拿完成率来熄灭已经发生的运动。
       *
       * 数字必须就地生成（含当天真实项数），否则会写成写死的示例值。
       */
      if (itemStat.done > 0 || anySet || trainedDays.has(dayKey)) {
        return {
          icon: 'checkmark-circle-outline', color: C.halfUp,
          text: '完成了一部分',
          subPool: buildPool([
            `还差 ${itemStat.total - itemStat.done} 项，不急在这天`,
            '练过的都算数',
            '这天的记录已经留下了',
          ]),
        };
      }
      // 一项没勾、也没有训练记录：只陈述，不追问原因、不替他定性
      return {
        icon: 'ellipse-outline', color: C.gray, text: `勾上 0/${itemStat.total}`,
        subPool: buildPool(HISTORY_MISS_SUBS),
      };
    }

    // 今天：火焰三态，严格对应「今天做到了没有」
    /*
     * ① 今天已经动过 → 实心。
     *
     * 三个入口任意一个成立就算：整条日程完成、清单里至少勾完一项、
     * 或者有有效训练记录。只认第一条会把「两项做完 1 项」判成没动，
     * 火焰灭着、人其实练过了。
     */
    if (doneCount > 0 || itemStat.done > 0 || anySet || trainedToday) {
      // 只有"今天光有休息日程、也没真练"才算纯休息日；真练过就不能说「该歇就歇」
      const restOnlyToday = trainTotal === 0 && total > 0 && !trainedToday;
      return {
        icon: 'flame', color: C.fire, flame: 'solid',
        prefix: '连击', num: String(statsBar.streak), unit: '天',
        // 副文案跟着阶位走：每满 10 天换一档，同一天内恒定、隔天换一句；
        // 休息日不夸跳跃，说句「该歇就歇」才对得上他今天真的没练，也不参与轮播
        subPool: buildPool(
          restOnlyToday ? TODAY_REST_SUBS : streakSubPool(statsBar.streak),
        ),
      };
    }
    // ② 今天还没完成，但有连续记录 → 档位色线性，亮着但没实心：提醒今天还差一次
    if (statsBar.streak > 0) {
      return {
        icon: 'flame-outline', color: C.fire, flame: 'linear',
        prefix: '连击', num: String(statsBar.streak), unit: '天',
        /*
         * 「别断了」是威胁断签（红线②），换成正向的句子池。
         * 今天没排的时候不能说「就差今天」—— 他今天压根没安排，谈不上差；
         * 这时只给一句「想动就动」，右侧自然有「排一条」接着。
         */
        subPool: buildPool(
          total === 0 ? ['今天想动就动，不用等'] : PENDING_SUBS,
        ),
      };
    }
    // ③ 没有连续记录 → 线性灰
    // 今天排了训练只是没勾：他知道自己要练什么，「还没动」就够了
    if (total > 0) {
      return {
        icon: 'flame-outline', color: C.gray, flame: 'linear',
        text: '今天的训练在等你 👀',
        subPool: buildPool(PLANNED_SUBS),
      };
    }
    // 今天一条都没排：这就是空态。数据条只说事实，不劝 ——
    // 一屏只劝一次，劝的活归下方那张空态卡（它有三个训练色块和按钮）
    // 但如果一条日程都没有过（新用户，或把历史都删光了），
    // 「今天还空着」是在陈述一件他不知道怎么改的事，换成「第一次来？」才对得上他现在的处境。
    // 副行补一句宽慰：光一句「第一次来？」摆在那儿像块牌子，没人跟他说第二句。
    return {
      icon: 'flame-outline', color: C.gray, flame: 'linear',
      text: hasRecord ? '今天还空着，想跳吗？' : '第一次来？',
      subPool: buildPool(hasRecord ? EMPTY_TODAY_SUBS : NEW_USER_SUBS),
      firstVisit: !hasRecord,
    };
  }, [daySchedules, statsBar, hasRecord, rightCta, dayKey, todayKey, trainedToday, trainedDays]);

  const prevDate = new Date(view.y, view.m - 1, 1);
  const nextDate = new Date(view.y, view.m + 1, 1);

  // 切换月份：目标月就是"今天"所在的月，就选中今天；否则回到 1 号
  const shiftMonth = (delta: number) => {
    const base = viewRef.current;
    const target = new Date(base.y, base.m + delta, 1);
    const y = target.getFullYear();
    const m = target.getMonth();
    const isTodayMonth = y === today.getFullYear() && m === today.getMonth();
    const d = isTodayMonth ? today.getDate() : 1;
    selectDate(y, m, d, true);
  };

  // 点按钮切月时顺手把位移归零，防止任何残留偏移
  const goShift = (delta: number) => {
    resetTx();
    shiftMonth(delta);
  };

  // PanResponder 里要用最新闭包，用 ref 中转
  const shiftRef = useRef(shiftMonth);
  shiftRef.current = shiftMonth;

  const goToday = () => {
    resetTx();
    const y = today.getFullYear();
    const m = today.getMonth();
    selectDate(y, m, today.getDate(), true);
  };

  /* ---------------- 搜索：输入年月日，跳到那一天 ---------------- */

  const openSearch = () => {
    setQuery('');
    setSearchErr(null);
    setSearching(true);
    onFrost?.();
  };

  const closeSearch = () => {
    Keyboard.dismiss();
    setSearching(false);
    setQuery('');
    setSearchErr(null);
    onFrost?.();
  };

  /**
   * 跳转。
   * 走 selectDate(..., true)：月份变了就整块换页、同月就直接滑动，
   * 和点日期、点「回到今天」是同一条路径，所以选中圆和列表的行为完全一致。
   * 这里不做「找不到」的特殊页：那一天没安排，跳过去自然就是空态 + 「暂无训练」。
   */
  const runSearch = () => {
    const p = parseDateInput(query);
    if (!p) {
      setSearchErr('没认出这个日期，格式是 2025.11.25');
      return;
    }
    Keyboard.dismiss();
    resetTx();
    selectDate(p.y, p.m, p.d, true);
    setSearching(false);
    setQuery('');
    setSearchErr(null);
    // 搜索栏收起也是一次转场：和点「取消」同一个手感
    onFrost?.();
  };

  // 输入框里的文字一变就清掉上一次的报错，别让红字挂在旁边骂人
  const changeQuery = (t: string) => {
    setQuery(t);
    if (searchErr) setSearchErr(null);
  };

  // 稳定的点击回调，配合 memo 避免三个网格无意义重渲染
  const pressDay = useCallback((cell: Cell, gy: number, gm: number) => {
    if (cell.type === 'cur') {
      selectRef.current(gy, gm, cell.day);
      return;
    }
    // 上月补位日期：跳到上月并选中那天
    const p = new Date(gy, gm - 1, 1);
    selectRef.current(p.getFullYear(), p.getMonth(), cell.day, true);
  }, []);

  /**
   * 长按日期：直接在这天新建训练。
   * 用 addAtRef 中转 onAddAt，保持 useCallback 引用稳定（否则三张网格会跟着重渲染）。
   * 跨月补位日期归到相邻月；同时选中那天，返回时日历停在这天。
   */
  const pressDayLong = useCallback((cell: Cell, gy: number, gm: number) => {
    let y = gy;
    let m = gm;
    if (cell.type !== 'cur') {
      const p = new Date(gy, gm - 1, 1);
      y = p.getFullYear();
      m = p.getMonth();
    }
    selectRef.current(y, m, cell.day, cell.type !== 'cur');
    addAtRef.current?.({ y, m, d: cell.day });
  }, []);

  /** 松手确认切月：先平滑滑到相邻页，再整棵重挂（月份 + 归零位移 + epoch 同批提交） */
  const commitPage = (dir: 1 | -1, from: number) => {
    const w = gridWRef.current || 300;
    lock();
    // 剩下的距离越远，动画稍长一点，速度手感保持一致
    const remaining = Math.min(Math.abs(-dir * w - from), w);
    const duration = 130 + Math.round((remaining / w) * 150);

    Animated.timing(txRef.current, {
      toValue: -dir * w,
      duration,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start(() => {
      // 不管动画是否被判为中断，都完成切月，避免卡在半路（选不中、点不动）
      shiftRef.current(dir);
      setTx(new Animated.Value(0));
      setEpoch((e) => e + 1);
      unlock();
    });
  };
  const commitRef = useRef(commitPage);
  commitRef.current = commitPage;

  // 回弹：轻微阻尼，不是硬弹回去
  const springBack = () => {
    Animated.spring(txRef.current, {
      toValue: 0,
      useNativeDriver: true,
      stiffness: 210,
      damping: 24,
      mass: 1,
    }).start();
  };
  const springRef = useRef(springBack);
  springRef.current = springBack;

  // 左右滑动切月：拖动时内容跟手，超出边界后带阻尼，松手按距离/速度判断
  const pan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_, g) =>
        !isBusy() && Math.abs(g.dx) > 6 && Math.abs(g.dx) > Math.abs(g.dy) * 1.2,

      onPanResponderMove: (_, g) => {
        if (isBusy()) return;
        const w = gridWRef.current || 300;
        const abs = Math.abs(g.dx);
        // 一屏之内 1:1 跟手；超出一屏后进入橡皮筋，越拖越沉
        const v = abs <= w
          ? g.dx
          : Math.sign(g.dx) * (w + (abs - w) * 0.25);
        txRef.current.setValue(v);
      },

      onPanResponderRelease: (_, g) => {
        if (isBusy()) return;
        const w = gridWRef.current || 300;
        const goNext = g.dx < -w * 0.18 || g.vx < -0.4;
        const goPrev = g.dx > w * 0.18 || g.vx > 0.4;

        if (goNext || goPrev) {
          commitRef.current(goNext ? 1 : -1, g.dx);
        } else {
          springRef.current();
        }
      },

      onPanResponderTerminate: () => {
        if (isBusy()) return;
        springRef.current();
      },
    }),
  ).current;

  return (
    <View style={styles.root}>
      <ScrollView style={styles.screen} contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {/*
          顶部有两种形态：
          1. 默认：头像 + 月份（点开日期选择器）+ 搜索 / 设置
          2. 搜索中：整条换成输入框。整条替换而不是另起一行，
             是因为这页已经很满，多一行会把日历整体往下推。
          搜索只做一件事：输入年月日，跳到那一天。不是内容搜索，没有结果列表。
        */}
        {searching ? (
          <View>
            <View style={styles.searchRow}>
              <View style={[styles.searchField, searchErr ? styles.searchFieldErr : null]}>
                <Ionicons name="search" size={15} color={C.gray} />
                <TextInput
                  style={styles.searchInput}
                  value={query}
                  onChangeText={changeQuery}
                  placeholder="例如 2025.11.25"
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

              {/* 输入合法才亮起来：灰色时是真的点不动，不是看着能点 */}
              <TouchableOpacity
                activeOpacity={0.6}
                onPress={runSearch}
                disabled={!parsedQuery}
                hitSlop={{ top: 10, bottom: 10, left: 8, right: 8 }}
              >
                <Text style={[styles.searchGo, !parsedQuery && styles.searchGoOff]}>跳转</Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={closeSearch}
                activeOpacity={0.6}
                hitSlop={{ top: 10, bottom: 10, left: 8, right: 8 }}
              >
                <Text style={styles.searchCancel}>取消</Text>
              </TouchableOpacity>
            </View>
            {/* 报错位常驻：有没有错误都占这 18px，否则一报错整页日历会往下弹一下 */}
            <View style={styles.searchErrSlot}>
              {searchErr ? <Text style={styles.searchErr}>{searchErr}</Text> : null}
            </View>
          </View>
        ) : (
        <View style={styles.header}>
          <TouchableOpacity onPress={onOpenProfile} activeOpacity={0.8}>
            <Image
              source={avatar ? { uri: avatar } : require('../../assets/avatar.png')}
              style={styles.avatar}
            />
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.titleBox}
            activeOpacity={0.7}
            onPress={() => onOpenPicker({ ...sel }, (y, m, d) => {
              resetTx();
              selectRef.current(y, m, d, true);
            })}
          >
            <View style={styles.monthRow}>
              <Text style={styles.month}>{view.y}年{view.m + 1}月</Text>
              <Ionicons name="chevron-down" size={14} color={C.text} style={styles.monthCaret} />
            </View>
          </TouchableOpacity>

          <View style={styles.headerIcons}>
            {/*
              图标按钮必须有 label：读屏只念得出「按钮」两个字，
              用户根本不知道点下去是搜索还是设置。
            */}
            <TouchableOpacity
              style={styles.iconCircle}
              activeOpacity={0.7}
              onPress={openSearch}
              accessibilityRole="button"
              accessibilityLabel="搜索日程"
            >
              <Ionicons name="search-outline" size={18} color={C.text} />
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.iconCircle}
              activeOpacity={0.7}
              onPress={onOpenSettings}
              accessibilityRole="button"
              accessibilityLabel="设置"
            >
              <Ionicons name="settings-outline" size={18} color={C.text} />
            </TouchableOpacity>
          </View>
        </View>
        )}

        {/* 月份切换 */}
        <View style={styles.monthSwitch}>
          <TouchableOpacity style={styles.pill} activeOpacity={0.7} onPress={() => goShift(-1)}>
            <Ionicons name="chevron-back-outline" size={14} color={C.gray} />
            <Text style={styles.pillText}>上月</Text>
          </TouchableOpacity>
          {/*
            「今天」按钮兼两个身份：
            - 已经选中今天 → 只是状态标签，写「今天」，禁用（点了也没有可做的事）
            - 选中别的日期 → 变成可点的动作，写「回到今天」，实心主色更显眼
            这样文案自己就说清了「能不能点」，不需要再靠置灰去猜。
          */}
          <TouchableOpacity
            style={[styles.pill, isToday ? styles.pillToday : styles.pillBack]}
            activeOpacity={0.7}
            onPress={goToday}
            disabled={isToday}
          >
            <Text style={isToday ? styles.pillTodayText : styles.pillBackText}>
              {isToday ? '今天' : '回到今天'}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.pill} activeOpacity={0.7} onPress={() => goShift(1)}>
            <Text style={styles.pillText}>下月</Text>
            <Ionicons name="chevron-forward-outline" size={14} color={C.gray} />
          </TouchableOpacity>
        </View>

        {/* 星期标题 */}
        <View style={styles.weekRow}>
          {WEEK_DAYS.map((w, i) => (
            <Text key={i} style={[styles.weekText, i >= 5 && styles.weekTextWeekend]}>{w}</Text>
          ))}
        </View>

        {/* 月历网格：横向排三个月，拖动时整条平移，实现跟手滑动 */}
        <View
          style={styles.gridWrap}
          onLayout={(e) => setGridW(Math.round(e.nativeEvent.layout.width))}
          {...pan.panHandlers}
        >
          <Animated.View
            key={`track-${epoch}`}
            style={[
              styles.gridTrack,
              {
                width: gridW * 3,
                marginLeft: -gridW,
                transform: [{ translateX: tx }],
              },
            ]}
          >
            <View style={{ width: gridW }}>
              <MonthGrid
                y={prevDate.getFullYear()}
                m={prevDate.getMonth()}
                selDay={-1}
                paint={false}
                withBlob={false}
                blobX={blobX}
                blobY={blobY}
                grow={grow}
                blobOpacity={blobOpacity}
                ghostX={ghostX}
                ghostY={ghostY}
                ghostScale={ghostScale}
                ghostOpacity={ghostOpacity}
                dotsByDay={dotsByDay}
                onPressDay={pressDay}
                onLongPressDay={pressDayLong}
              />
            </View>
            <View style={{ width: gridW }}>
              <MonthGrid
                y={view.y}
                m={view.m}
                selDay={sel.d}
                paint={paint}
                withBlob
                blobX={blobX}
                blobY={blobY}
                grow={grow}
                blobOpacity={blobOpacity}
                ghostX={ghostX}
                ghostY={ghostY}
                ghostScale={ghostScale}
                ghostOpacity={ghostOpacity}
                dotsByDay={dotsByDay}
                onPressDay={pressDay}
                onLongPressDay={pressDayLong}
              />
            </View>
            <View style={{ width: gridW }}>
              <MonthGrid
                y={nextDate.getFullYear()}
                m={nextDate.getMonth()}
                selDay={-1}
                paint={false}
                withBlob={false}
                blobX={blobX}
                blobY={blobY}
                grow={grow}
                blobOpacity={blobOpacity}
                ghostX={ghostX}
                ghostY={ghostY}
                ghostScale={ghostScale}
                ghostOpacity={ghostOpacity}
                dotsByDay={dotsByDay}
                onPressDay={pressDay}
                onLongPressDay={pressDayLong}
              />
            </View>
          </Animated.View>
        </View>

        {/* 数据条：左侧说「今天/那天怎么样了」，右侧说「这一周练了几次」 */}
        <View style={styles.statsBar}>
          {/*
            火焰单独占一个固定槽位。
            1) 放大了（17 → 26），成为这一条最亮的东西；
            2) 槽位尺寸写死、内容居中，火焰以后要跳、要长、要冒火星都在这个框里画，
               不会推动右边的文字 —— 这就是「给动画预留空间」的做法。
            非火焰状态（勾/月亮/横线）也走这个槽位，保证图标基线永远一致。
          */}
          <View style={styles.flameSlot}>
            {leftView.flame ? (
              <StreakFlame
                streak={statsBar.streak}
                doneToday={leftView.flame === 'solid'}
                size={26}
              />
            ) : (
              <Ionicons name={leftView.icon} size={22} color={leftView.color} />
            )}
          </View>

          {/*
            文字独立成列：主行在上、副行在下，两者左边缘同一个 x。
            列高写死 47（28 + 3 + 16），有没有副文案都不会让主行上下漂 ——
            换日期、换话术时整条高度和主行位置都不动。
          */}
          <View style={styles.statsTextCol}>
            <View style={styles.statsMainRow}>
              {leftView.num !== undefined ? (
                <View style={styles.statsStreakPair}>
                  {leftView.prefix ? (
                    <Text style={styles.statsStreakPrefix}>{leftView.prefix}</Text>
                  ) : null}
                  <Text style={styles.statsStreakNum}>{leftView.num}</Text>
                  {leftView.unit ? (
                    <Text style={styles.statsStreakLabel}>{leftView.unit}</Text>
                  ) : null}
                </View>
              ) : (
                <Text style={styles.statsStreakStart} numberOfLines={1}>{leftView.text}</Text>
              )}
            </View>
            {leftView.subPool ? (
              <RotatingText
                pool={leftView.subPool}
                /*
                 * 今天 = 冷启动那一屏：固定从第 0 句（招呼语）开始，循环时跳过它。
                 * 历史/未来没有招呼语，就从池子里随机一句开始，并避开末尾的引导句
                 * （一上来就「点右边看报告」像广告）。
                 */
                initialIndex={
                  dayKey === todayKey
                    ? 0
                    : seedIndex(dayKey, leftView.subPool.length - (rightCta ? 1 : 0))
                }
                loopStart={dayKey === todayKey ? 1 : 0}
                style={styles.statsStreakSub}
                numberOfLines={1}
              />
            ) : null}
          </View>

          <View style={styles.statsRight}>
            {leftView.firstVisit ? (
              /*
                第一次来：左边问「第一次来？」，右边给一句能点的回应。
                不用「排一条」那种省事说法 —— 刚打开 App 的人需要被招呼一声，
                而不是被指派一个任务。右侧带 › 是这页的约定：有箭头的都能点。
              */
              <TouchableOpacity
                style={styles.statsWeekRow}
                activeOpacity={0.6}
                onPress={onOpenAdd}
                hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
              >
                <Text style={styles.statsEmpty} numberOfLines={1}>想安排运动就点我</Text>
                <Ionicons
                  name="chevron-forward"
                  size={12}
                  color={C.gray}
                  style={styles.statsWeekCaret}
                />
              </TouchableOpacity>
            ) : statsBar.isFutureDay && dayCount === 0 ? (
              /*
                未来日期、当天还没安排：左边已经说了「还没安排」，
                右边补一句能点的引导，把「怎么安排」说清楚 ——
                点加号（或点这句）都能以这天为默认日期新建。
                和「排一条」是同一副长相（文字 + ›），保持可点击约定一致。
              */
              <TouchableOpacity
                style={styles.statsWeekRow}
                activeOpacity={0.6}
                onPress={onOpenAdd}
                hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
              >
                <Text style={styles.statsEmpty} numberOfLines={1}>点加号安排</Text>
                <Ionicons
                  name="chevron-forward"
                  size={12}
                  color={C.gray}
                  style={styles.statsWeekCaret}
                />
              </TouchableOpacity>
            ) : statsBar.weekTotal === 0 ? (
              /*
                整周都在未来：先说「已经排了几条」。
                这一支必须排在「休息 N 天」前面 —— 休息天数现在也按整周算，
                否则排了两天的未来周会被说成「当周休息 2 天」，把已排的训练盖掉。
              */
              statsBar.weekIsFuture && statsBar.weekPlanned > 0 ? (
                <Text style={styles.statsEmpty}>
                  {`已排 ${statsBar.weekPlanned} 条`}
                </Text>
              ) : statsBar.weekRest > 0 ? (
                <Text style={styles.statsEmpty}>
                  {`${statsBar.isThisWeek ? '本周' : '当周'}休息 ${statsBar.weekRest} 天`}
                </Text>
              ) : statsBar.isThisWeek ? (
                /*
                  本周一条训练都没有。
                  左边那句已经在说「这天没排」，这里不能再陈述一遍「这一周也空」——
                  同一个意思说两遍，而且上一版写的「下滑开始安排运动吧」是句滑不动的指令
                  （空周时内容常常不足一屏，ScrollView 根本不滚）。
                  所以右边只给动作：点一下就以选中的那天为日期新建，和「本周 3/7 ›」同一副长相。
                */
                <TouchableOpacity
                  style={styles.statsWeekRow}
                  activeOpacity={0.6}
                  onPress={onOpenAdd}
                  hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                >
                  <Text style={styles.statsEmpty}>排一条，点亮今天</Text>
                  <Ionicons
                    name="chevron-forward"
                    size={12}
                    color={C.gray}
                    style={styles.statsWeekCaret}
                  />
                </TouchableOpacity>
              ) : (
                <Text style={styles.statsEmpty}>
                  {statsBar.isPastDay ? '那周是空的' : '还空着'}
                </Text>
              )
            ) : (
              /*
                只留一行「本周 3/7 ›」，去掉那条 4px 进度条 ——
                进度条比例要靠它自己算，读起来是第二道算术题；
                而「3/7」本身既是数据，又是进分析页的入口。
                点进去会带着选中的那天一起过去，报告页直接定位到同一周，两个数字必然一致。
              */
              <TouchableOpacity
                style={styles.statsWeekRow}
                activeOpacity={0.6}
                onPress={() => onOpenReport?.({ y: sel.y, m: sel.m, d: sel.d })}
                hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
              >
                {/* 选中的不是本周还说「本周」就是错的，按是否本周切换措辞 */}
                <Text style={styles.statsWeekText}>
                  {statsBar.isThisWeek ? '本周' : '当周'}
                </Text>
                <Text style={styles.statsWeekNum}>
                  {statsBar.weekDone}<Text style={styles.statsWeekTotal}>/{statsBar.weekTotal}</Text>
                </Text>
                <Ionicons
                  name="chevron-forward"
                  size={12}
                  color={C.gray}
                  style={styles.statsWeekCaret}
                />
              </TouchableOpacity>
            )}
          </View>
        </View>

        {/*
          标题行：左边日期，右边一句操作提示（同一行，读起来是一句话）。
          原来右侧挂的「全部」已经去掉：设置页和「我的」页都有历史日程入口，
          首页这个链接只是更快一步，却一直占着最贵的一行右侧。
          「1 个日程」单独占下一行，不跟日期抢宽度。
        */}
        <View style={styles.listHeader}>
          <View style={styles.listTitleRow}>
            <Text style={styles.listTitle}>
              {sel.m + 1}月{sel.d}日 星期{WEEK_DAYS[weekdayIndex(selDate)]}
            </Text>
            {/* 提示只要列表里有条目就常驻：它是这行的操作说明，不是新手引导 */}
            {dayCount > 0 && (
              <Text style={styles.listHint} numberOfLines={1}>
                先点开看详情 · 点标签标完成
              </Text>
            )}
          </View>
          <Text style={styles.listSub}>
            {dayCount > 0 ? `${dayCount} 个日程` : '暂无训练'}
          </Text>
        </View>

        {/* 当天日程：按开始时间排序，没有就显示空状态 */}
        {dayCount > 0 ? (
          daySchedules.map((s) => (
            <ScheduleCapsule
              key={s.id}
              item={s}
              todayKey={todayKey}
              trained={trainedDays.has(s.date)}
              onPress={() => onOpenDetail(s)}
              onToggle={() => onToggleComplete(s.id)}
              onGoTrain={onGoTrain}
            />
          ))
        ) : (
          /*
            空状态不只是「这天没东西」，它还是新用户第一次打开时唯一的落点。
            空月历本身零信息量（可以是日历 / 待办 / 记账），所以这里用三个训练色块
            直接把「这是个练什么的 App」摆出来 —— 视觉，而不是一句说明文字。
            老用户只要有任意一条日程，就永远看不到这块。
          */
          <View style={styles.empty}>
            <View style={styles.emptyTypes}>
              {/*
                空态图例：三种运动各一个色点。
                这里用的是「清单项类型色」(itemDot)，不是日程类型色 ——
                日程只有训练/休息两色，摆三个会摆不出来；这三个点要表达的是
                「这 App 能练跳绳、体能、跑步」，属于清单项层面的事。
              */}
              {(['rope', 'fitness', 'run'] as ItemType[]).map((t) => (
                <View key={t} style={styles.emptyType}>
                  <View style={[styles.emptyTypeDot, { backgroundColor: C.itemDot[t] }]} />
                  <Text style={styles.emptyTypeText}>{ITEM_NAME[t]}</Text>
                </View>
              ))}
            </View>

            <View style={styles.emptyCopy}>
              <Text style={styles.emptyLead}>
                {isToday
                  ? '先走三分钟，不难吧'
                  : (statsBar.isPastDay ? '这天没留下记录' : '这天还是空的')}
              </Text>
              {/* 专门拆掉「今天算了」的借口：要装备、要热身、要练很久 */}
              {isToday && (
                <Text style={styles.emptySub}>不用装备，不用热身，想停就停</Text>
              )}
            </View>

            <TouchableOpacity
              style={styles.emptyCta}
              activeOpacity={0.85}
              onPress={onAddQuick ?? onOpenAdd}
            >
              <Ionicons name="add" size={15} color={C.white} />
              <Text style={styles.emptyCtaText}>{isToday ? '先动三分钟' : '排一条'}</Text>
            </TouchableOpacity>
          </View>
        )}
      </ScrollView>

      {/*
        右下角加号：只要不是「第一次来」就始终显示。
        原来只在「这天已经有日程」时出现（dayCount > 0），
        但那样切到一个空日期时加号会凭空消失，让人以为添加功能没了。
        改成：首次进入（一条日程都没建过）时不显示 —— 那时空态卡里
        已经有自己的主按钮，两个蓝钮会抢同一件事；
        一旦建过哪怕一条日程（hasRecord），加号就常驻，无论当天有没有排。
      */}
      {hasRecord && (
        <TouchableOpacity style={styles.fab} onPress={onOpenAdd} activeOpacity={0.85}>
          <Ionicons name="add" size={28} color={C.white} />
        </TouchableOpacity>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  screen: { flex: 1, backgroundColor: C.bg },
  // 底部留白必须大于「FAB 底距 22 + 自身 52」= 74，否则滚到底时最后一条的状态胶囊会被加号盖住
  scroll: { paddingHorizontal: 20, paddingTop: 14, paddingBottom: 88 },

  header: { flexDirection: 'row', alignItems: 'center', marginBottom: 18 },
  avatar: { width: 40, height: 40, borderRadius: 20 },
  titleBox: { marginLeft: 12 },
  monthRow: { flexDirection: 'row', alignItems: 'center' },
  month: { fontSize: 17, fontWeight: '600', color: C.text },
  monthCaret: { marginLeft: 4, marginTop: 1 },
  headerIcons: { flexDirection: 'row', gap: 10, marginLeft: 'auto' },
  iconCircle: {
    width: 36, height: 36, borderRadius: 18,
    backgroundColor: C.soft, alignItems: 'center', justifyContent: 'center',
  },

  // 搜索态：整块高度必须等于 header（头像 40 + 下方 18 间距 = 58），
  // 否则进出搜索时下面的日历会上下跳 4px。
  // 输入字段本身保持 36（和两个圆钮一样高），多的 2px 用行高居中吃掉。
  searchRow: { flexDirection: 'row', alignItems: 'center', height: 40 },
  searchField: {
    flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6,
    height: 36, borderRadius: 18, paddingHorizontal: 12,
    backgroundColor: C.soft,
  },
  // 认不出日期时换一层极浅的暖底：比红边框轻，也不会闪一下
  searchFieldErr: { backgroundColor: '#FFF4F2' },
  // Android 的 TextInput 自带上下内边距，不清零会让文字在 36 高的框里偏下
  searchInput: { flex: 1, fontSize: 14, color: C.text, paddingVertical: 0 },
  searchGo: { fontSize: 13, fontWeight: '600', color: C.primary, marginLeft: 12 },
  searchGoOff: { color: '#C4C9D2' },
  searchCancel: { fontSize: 13, color: C.sub, marginLeft: 12 },
  // 这 18px 同时充当 header 下方的间距，所以有错没错高度都不变
  searchErrSlot: { height: 18, justifyContent: 'flex-end', paddingBottom: 1 },
  searchErr: { fontSize: 11, color: C.danger, marginLeft: 2 },

  monthSwitch: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 16 },
  pill: {
    flexDirection: 'row', alignItems: 'center', gap: 2,
    paddingHorizontal: 14, paddingVertical: 7,
    borderRadius: 16, backgroundColor: C.soft,
  },
  pillText: { fontSize: 12, color: C.sub },
  pillToday: { backgroundColor: '#EAF1FE' },
  pillTodayText: { fontSize: 12, color: C.primary, fontWeight: '500' },
  // 选中别的日期时：变成实心主色的动作按钮，「回到今天」四个字也放得下
  pillBack: { backgroundColor: C.primary },
  pillBackText: { fontSize: 12, color: C.white, fontWeight: '600' },

  weekRow: { flexDirection: 'row', marginBottom: 6 },
  weekText: { flex: 1, textAlign: 'center', fontSize: 12, color: C.sub },
  weekTextWeekend: { color: WEEKEND_COLOR, fontWeight: 'bold' },

  gridWrap: { height: ROW_H * MAX_ROWS, overflow: 'hidden', marginBottom: 8 },
  gridTrack: { flexDirection: 'row' },
  // 单个月份：长条层 + 滑块层都绝对定位在这一层上，日期格按流式排在最后（画在最上面）
  gridPage: { position: 'relative' },
  gridRow: { flexDirection: 'row', height: ROW_H },
  dayBand: {
    position: 'absolute', height: 34,
    backgroundColor: BAND, borderRadius: 10,
  },
  // 有训练的日期，在底灰条下方延伸的凸台（放圆点用）：
  // 默认（中间段）顶部直角无缝贴主灰条、底部圆角收尾
  // height 比 DOT_ZONE 多 1，补偿 top 上移的 1px，保证底部位置不变
  dayBandTall: {
    position: 'absolute', height: DOT_ZONE + 1,
    backgroundColor: BAND,
    borderBottomLeftRadius: 10, borderBottomRightRadius: 10,
  },
  // 端部填充块：直角块，填平主灰条左右端圆角凹坑，让侧边变成竖直平边（类似 I）
  edgeFillL: {
    position: 'absolute', left: 0, top: -9,
    width: 10, height: 10,
    backgroundColor: BAND,
  },
  edgeFillR: {
    position: 'absolute', right: 0, top: -9,
    width: 10, height: 10,
    backgroundColor: BAND,
  },
  // 选中态的液体滑块：尺寸/圆角显式写死，避免安卓上圆角丢失变成方块
  // 位置完全由 translateX / translateY 决定（left/top 固定 0），方便用 native driver
  blob: {
    position: 'absolute', left: 0, top: 0,
    width: BLOB, height: BLOB, borderRadius: BLOB / 2,
    backgroundColor: C.primary,
  },
  cell: {
    width: '14.2857%',
    alignItems: 'center',
    justifyContent: 'flex-start',
  },
  dayBox: {
    width: BLOB, height: BLOB, borderRadius: BLOB / 2,
    alignItems: 'center', justifyContent: 'center',
    flexShrink: 0, overflow: 'hidden',
    marginTop: BLOB_TOP,
  },
  // 训练圆点：日期数字正下方，横排，同类聚合（每种类型一个点，最多 4 个）
  // 4px → 5px：马卡龙色本身浅，靠尺寸把存在感补回来，同时不会像深色那样在灰条上"砸"出黑点
  // marginTop 3 + 高 5 = 总占位 8，和空行占位(8)一致，有没有点的行不会错位
  // 中心落在凸台(39~52)正中 45.5，不偏下；gap 3 让三点之间透气，不连成一坨
  dotRow: { flexDirection: 'row', alignItems: 'center', gap: 3, marginTop: 3, height: 5 },
  dotRowEmpty: { height: 8 },
  dot: { width: 5, height: 5, borderRadius: 2.5 },
  // 三个静态文字样式：日期数字统一深灰；选中后加粗；液滴到位后再变白
  // （Android 中文对数字字重响应差，用 'bold' 更稳；字号微增让加粗更明显）
  // 非选中态再按 周末橙 / 跨月淡化 区分，选中逻辑（dayWait/dayOn）保持原样
  dayOff: { fontSize: 14, color: DAY_TEXT_COLOR },
  dayWeekend: { fontSize: 14, fontWeight: 'bold', color: WEEKEND_COLOR },
  dayDim: { fontSize: 14, color: DIM_COLOR },
  dayWait: { fontSize: 15, fontWeight: 'bold', color: DAY_TEXT_COLOR },
  dayOn: { fontSize: 15, fontWeight: 'bold', color: C.white },

  empty: {
    alignItems: 'center', justifyContent: 'center',
    paddingVertical: 26, paddingHorizontal: 18, gap: 14,
    borderWidth: 1, borderColor: C.line, borderRadius: 18,
    backgroundColor: C.white,
  },
  // 三个训练色块：新用户第一眼「这是什么 App」的答案，靠视觉不靠文字
  emptyTypes: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  emptyType: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  emptyTypeDot: { width: 8, height: 8, borderRadius: 4 },
  emptyTypeText: { fontSize: 12, color: C.text },
  emptyLead: { fontSize: 13, fontWeight: '500', color: C.text },
  emptyCopy: { alignItems: 'center', gap: 5 },
  emptySub: { fontSize: 12, color: C.sub },
  emptyCta: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    backgroundColor: C.primary, borderRadius: 999,
    paddingHorizontal: 18, paddingVertical: 9,
  },
  emptyCtaText: { fontSize: 13, color: C.white, fontWeight: '500' },

  // 数据条：连续打卡 + 本周训练进度
  // 高度 69 写死，左右中三块内容统一高 47 —— 47 + 上下各 11 = 69。
  // 三块都在 69 里垂直居中，所以：
  //   左边两行组合的顶到边框 11、底到边框 11（上下相等）；
  //   右边单行也在 47 的框里居中，上下同样是 11；
  //   两侧到边框的距离数值一致，不是「左边贴着、右边飘在中间」。
  statsBar: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: BAND, borderRadius: 14,
    paddingHorizontal: 14,
    height: 69,
    marginBottom: 18,
  },
  // 火焰槽位：固定 44 宽 × 47 高、内容居中，和文字列等高。
  // 以后火焰要做跳动/放大/火星，都在这块框里画，框不动，右边文字就不会被推着走。
  flameSlot: {
    width: 44, height: 47,
    alignItems: 'center', justifyContent: 'center',
    marginRight: 8,
  },
  // 文字列：主行在上、副行在下，左边缘同一条竖线。
  // 高度固定 47，没有副文案时下方留空 —— 主行位置才不会上下漂。
  statsTextCol: { flex: 1, height: 47 },
  // 主行占 28：22px 数字（行高约 26）和 15px 文字（行高 20）都在这条线上居中
  statsMainRow: { height: 28, justifyContent: 'center' },
  // 数字和「天」用 baseline 对齐，数字才是视觉重点
  statsStreakPair: { flexDirection: 'row', alignItems: 'baseline' },
  // 「连击」作为前缀小字，和「天」同一层级
  statsStreakPrefix: { fontSize: 12, color: C.sub },
  statsStreakNum: { fontSize: 22, fontWeight: 'bold', color: C.text, marginLeft: 3 },
  statsStreakLabel: { fontSize: 12, color: C.sub, marginLeft: 2 },
  // 0 天时显示的邀请文案，替代「已坚持 0 天」
  // lineHeight 固定：文案里带 emoji 时安卓会把行撑高，切日期时数据条会跟着跳一下
  statsStreakStart: {
    fontSize: 15, lineHeight: 20, fontWeight: '600', color: C.text,
  },
  // 同上：副文案会轮播、且部分句子带 emoji，行高写死才不会一蹦一蹦
  statsStreakSub: { fontSize: 11, lineHeight: 16, color: C.sub, marginTop: 3 },
  // 右侧动作区：和文字列同为 47 高、内容居中。
  // 这样「到边距离」与左边组合完全一致（都是 11），而不是单行自己飘在中间。
  statsRight: {
    height: 47, justifyContent: 'center',
    alignItems: 'flex-end', marginLeft: 8,
  },
  // 本周没排训练时的引导文案
  statsEmpty: { fontSize: 13, color: C.primary, fontWeight: '500' },
  statsWeekRow: { flexDirection: 'row', alignItems: 'baseline' },
  statsWeekText: { fontSize: 12, color: C.sub },
  // 和右侧空态文案同一个主色蓝：同一块区域两种状态用同一套色，视觉连贯
  statsWeekNum: { fontSize: 18, fontWeight: 'bold', color: C.primary, marginLeft: 6 },
  statsWeekTotal: { fontSize: 13, fontWeight: '600', color: C.sub },
  // 箭头告诉用户「这行字能点」，也是唯一说明它是入口的地方
  statsWeekCaret: { marginLeft: 1, alignSelf: 'center' },

  // 标题和提示同一行：提示跟在「星期二」右边，读到它时正好在日期上
  listHeader: { marginBottom: 12 },
  listTitleRow: { flexDirection: 'row', alignItems: 'baseline' },
  listTitle: { fontSize: 15, fontWeight: '600', color: C.text, flexShrink: 0 },
  // 「今天」徽章已移除：上方按钮已经能表达「你在今天」，两处重复只增加视觉噪音
  listSub: { fontSize: 11, color: C.sub, marginTop: 3 },
  // 操作提示跟在标题右侧：窄屏时允许压缩截断，也不许把标题挤歪
  listHint: { fontSize: 11, color: C.sub, marginLeft: 8, flexShrink: 1 },

  fab: {
    position: 'absolute', right: 20, bottom: 22,
    width: 52, height: 52, borderRadius: 26,
    backgroundColor: C.primary,
    alignItems: 'center', justifyContent: 'center',
    shadowColor: C.primary, shadowOpacity: 0.35, shadowRadius: 10, elevation: 5,
  },
});

/**
 * 日历页是常驻底层的，App 每次重渲染（切页面、开关选择器等）都会重建它的元素。
 * memo + 稳定的 props 引用可以让它整页跳过重算 —— 否则三张月历网格会在点下去的
 * 那一帧跟着重渲染，那正是"点开会卡一下"的主因之一。
 */
export default memo(CalendarScreen);
