import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert, Modal, ScrollView, StyleSheet, Switch, Text, TextInput,
  TouchableOpacity, View,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { C, WEEK_DAYS } from '../theme';
import {
  ITEM_NAME, ItemType, JumpMode, Repeat, Schedule, ScheduleType, TrainingItem,
  describeItem, normalizeScheduleType, resolveItems,
} from '../data';
import { dateKey, parseDateKey, weekdayIndex, repeatDates } from '../utils/date';
import { MAX_SECONDS, MIN_SECONDS } from '../components/DurationPickerSheet';
import { MAX_COUNT, MIN_COUNT, STANDARD } from '../workout';
import { JUMP_STYLES, type JumpStyle } from '../jumpStyle';

type Props = {
  /** 是否可见：页面常驻不卸载，靠它判断"重新打开了"从而重置表单 */
  visible?: boolean;
  onClose: () => void;
  /** 默认日期：日历当前选中的那天（新建时用） */
  initialDate: { y: number; m: number; d: number };
  /** 编辑目标：非空时本页进入「修改」分支，表单从这条日程回填 */
  editItem?: Schedule | null;
  /**
   * 快捷新建的预设时长（分钟）。从首页空状态「先动三分钟」进来时传 3，
   * 让表单默认就是一小段，而不是 90 分钟 —— 否则文案说三分钟、表单一开是一个半小时，
   * 用户第一反应就是「算了」。普通新建 / 编辑不传，走原来的默认值。
   */
  presetMinutes?: number;
  onOpenDate: (
    init: { y: number; m: number; d: number },
    onPick: (y: number, m: number, d: number) => void,
  ) => void;
  /** 打开跳绳时长面板（分/秒滚轮，和训练页同一个） */
  onEditDuration: (currentSeconds: number, onPick: (totalSeconds: number) => void) => void;
  onOpenTime: (
    title: string,
    init: { h: number; m: number },
    onPick: (h: number, m: number) => void,
  ) => void;
  /** 保存：把草稿交给上层 —— 新建走追加，编辑走覆盖（id / completed 由上层保留） */
  onSave: (draft: Omit<Schedule, 'id'>) => void;
};

/**
 * 日程只有两类：训练 / 休息。
 *
 * 跳绳、体能、跑步不再是日程类型 —— 它们是「训练清单」里每一项的运动种类。
 * 一条 12:00 的日程可以既跳绳又练体能，日程层的 type 回答不了这件事。
 */
const types: { key: ScheduleType; label: string; dot: string }[] = [
  { key: 'train', label: '训练', dot: C.typeDot.train },
  { key: 'rest', label: '休息', dot: C.typeDot.rest },
];

/** 清单项的运动种类：决定展开态显示哪组字段、能不能直接开练 */
const ITEM_TYPES: { key: ItemType; label: string }[] = [
  { key: 'rope', label: '跳绳' },
  { key: 'fitness', label: '体能' },
  { key: 'run', label: '跑步' },
];

/**
 * 跳绳的训练内容。左边用图标而不是颜色点：
 * 日程类型靠颜色区分，训练内容挨在下面再用颜色会混；图标还能直接说明内容是什么。
 */
const ROPE_MODES: {
  key: JumpMode;
  label: string;
  icon: React.ComponentProps<typeof Ionicons>['name'];
  color: string;
  soft: string;
  /** 还没做的项目：可选、能保存，但进不了训练页，所以显示成灰的 */
  ready: boolean;
}[] = [
  { key: 'timer', label: '定时跳', icon: 'timer-outline', color: '#2E9A6B', soft: '#EAF8F1', ready: true },
  { key: 'count', label: '定数跳', icon: 'flag-outline', color: '#3B78D0', soft: '#ECF3FF', ready: true },
  { key: 'trick', label: '花样跳', icon: 'sparkles-outline', color: '#AAB2BF', soft: '#F4F5F8', ready: false },
  { key: 'free', label: '自由跳', icon: 'infinite-outline', color: '#AAB2BF', soft: '#F4F5F8', ready: false },
];

/**
 * 重复选项。文案都短，是为了四个能在一行里放下（窄屏也不会换行）。
 * 「不重复」放第一个：多数人就是排一次，默认值也是它。
 */
const repeats: { key: Repeat; label: string }[] = [
  { key: 'none', label: '不重复' },
  { key: 'daily', label: '每天' },
  { key: 'weekly', label: '每周' },
  { key: 'monthly', label: '每月' },
];

const pad2 = (n: number) => (n < 10 ? `0${n}` : `${n}`);
const timeText = (t: { h: number; m: number }) => `${pad2(t.h)}:${pad2(t.m)}`;

/** 'HH:mm' -> { h, m }；脏值（空串 / 非数字）退化成 0，不让表单崩 */
const parseTime = (t: string): { h: number; m: number } => {
  const [h, m] = t.split(':').map((n) => Number.parseInt(n, 10));
  return {
    h: Number.isFinite(h) ? Math.min(23, Math.max(0, h)) : 0,
    m: Number.isFinite(m) ? Math.min(59, Math.max(0, m)) : 0,
  };
};

/**
 * 标题长度上限：按「视觉宽度」算，不是字符数。
 * 中文/全角算 2、英文/数字/半角算 1，总宽 40 —— 等价于 20 个汉字、或 40 个字母。
 */
const TITLE_UNITS = 40;
const TITLE_MAX_HAN = TITLE_UNITS / 2;

const isWide = (ch: string) => {
  const c = ch.codePointAt(0) ?? 0;
  return (
    (c >= 0x1100 && c <= 0x115f)
    || (c >= 0x2e80 && c <= 0xa4cf)
    || (c >= 0xac00 && c <= 0xd7a3)
    || (c >= 0xf900 && c <= 0xfaff)
    || (c >= 0xfe30 && c <= 0xfe6f)
    || (c >= 0xff00 && c <= 0xff60)
    || (c >= 0xffe0 && c <= 0xffe6)
  );
};

const unitsOf = (text: string) => {
  let w = 0;
  for (const ch of text) w += isWide(ch) ? 2 : 1;
  return w;
};

const clampTitle = (text: string) => {
  let w = 0;
  let out = '';
  for (const ch of text) {
    const cw = isWide(ch) ? 2 : 1;
    if (w + cw > TITLE_UNITS) break;
    w += cw;
    out += ch;
  }
  return out;
};

const DEFAULT_SECONDS = STANDARD.together.timerTarget;
const DEFAULT_COUNT = STANDARD.together.countTarget;

/** 秒数说成人话：30 秒 / 1 分 30 秒 / 30 分 */
function formatSeconds(sec: number) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  if (m === 0) return `${s} 秒`;
  if (s === 0) return `${m} 分`;
  return `${m} 分 ${s} 秒`;
}

/** 组数与组间休息的边界：组数 1~20，休息 0~600 秒、15 秒一档 */
const MIN_SETS = 1;
const MAX_SETS = 20;
const REST_STEP = 15;
const MAX_REST = 600;
/** 清单最多几项：再多就排不进一屏，也没人真的按 10 项去练 */
const MAX_ITEMS = 8;

const BLANK = {
  title: '跳绳训练',
  type: 'train' as ScheduleType,
  note: '',
  remind: true,
  start: { h: 14, m: 0 },
  end: { h: 15, m: 30 },
};

let itemSeq = 0;
/**
 * 造一个清单项。
 *
 * `base` 有值时是「添加一项」—— 继承上一项的跳法、内容、时长，
 * 只把组数重置成 1、进度清零。真实场景多是「再来三组同样的」，
 * 每次都从空白重配会让人放弃加项。
 */
function makeItem(base?: TrainingItem): TrainingItem {
  itemSeq += 1;
  return {
    id: `it-${Date.now().toString(36)}-${itemSeq}`,
    type: base?.type ?? 'rope',
    ropeMode: base?.ropeMode ?? 'timer',
    ropeTarget: base?.ropeTarget ?? DEFAULT_SECONDS,
    jumpStyle: base?.jumpStyle ?? 'together',
    title: base?.title,
    sets: MIN_SETS,
    restSec: base?.restSec ?? 30,
    doneSets: 0,
    source: 'manual',
  };
}

function AddScheduleScreen({
  visible = true, onClose, initialDate, editItem = null, presetMinutes,
  onOpenDate, onEditDuration, onOpenTime, onSave,
}: Props) {
  const [title, setTitle] = useState(BLANK.title);
  const [type, setType] = useState<ScheduleType>(BLANK.type);
  /**
   * 训练清单。
   *
   * 一项 = 一个动作 + 组数 + 组间休息；「组」是项上的数字，不是单独的项 ——
   * 30 秒换脚跳做 3 组是 1 项，不是 3 项。
   */
  const [items, setItems] = useState<TrainingItem[]>(() => [makeItem()]);
  /** 展开的是哪一项（同一时间只展开一个，避免整页控件堆成一片） */
  const [openId, setOpenId] = useState<string | null>(null);
  const [note, setNote] = useState(BLANK.note);
  const [remind, setRemind] = useState(BLANK.remind);

  const [date, setDate] = useState(initialDate);
  const [start, setStart] = useState(BLANK.start);
  const [end, setEnd] = useState(BLANK.end);
  /** 重复：只在新建时可选；编辑针对的是某一天的那一条，给「重复」会让人误以为能改整串 */
  const [repeat, setRepeat] = useState<Repeat>('none');
  const [titleFull, setTitleFull] = useState(false);

  /** 个数编辑小窗：修改的是「哪一项」 */
  const [targetEditing, setTargetEditing] = useState(false);
  const [targetDraft, setTargetDraft] = useState('');
  const targetItemRef = useRef<string | null>(null);

  const prevVisible = useRef(false);
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);

  /**
   * 这个页面常驻在屏幕外（为了开页不卡），
   * 所以每次重新打开时手动把表单重置一遍：新建回默认值，编辑按 editItem 回填。
   */
  useEffect(() => {
    if (visible && !prevVisible.current) {
      if (editItem) {
        setTitle(editItem.title);
        // 旧数据里 type 可能是 rope/fitness/run，必须归一化 ——
        // 否则「训练/休息」两个胶囊都不会高亮，清单区也会被整块隐藏
        setType(normalizeScheduleType(editItem.type));
        // 旧日程没有 items，resolveItems 用顶层字段现场合成一项
        const draft = resolveItems(editItem);
        const list = draft.length > 0 ? draft.map((it) => ({ ...it })) : [makeItem()];
        setItems(list);
        setOpenId(list[0].id);
        setNote(editItem.note ?? '');
        setRemind(editItem.remind ?? false);
        setDate(parseDateKey(editItem.date));
        setStart(parseTime(editItem.start));
        setEnd(parseTime(editItem.end));
      } else {
        const first = makeItem();
        setTitle(BLANK.title);
        setType(BLANK.type);
        setItems([first]);
        // 第一项默认展开：新建进来就能看到「跳法/内容/时长/组数/休息」，
        // 不用猜这一块能不能点
        setOpenId(first.id);
        setNote(BLANK.note);
        setRemind(BLANK.remind);
        setDate(initialDate);
        setStart(BLANK.start);
        setRepeat('none');
        if (presetMinutes && presetMinutes > 0) {
          const total = BLANK.start.h * 60 + BLANK.start.m + presetMinutes;
          setEnd({ h: Math.floor(total / 60) % 24, m: total % 60 });
        } else {
          setEnd(BLANK.end);
        }
      }
      scrollRef.current?.scrollTo({ y: 0, animated: false });
      setTitleFull(false);
    }
    prevVisible.current = visible;
  }, [visible, initialDate, editItem, presetMinutes]);

  const dateText = `${date.y}年${date.m + 1}月${date.d}日 星期${
    WEEK_DAYS[weekdayIndex(new Date(date.y, date.m, date.d))]
  }`;

  const titleOver = unitsOf(title) > TITLE_UNITS;

  const repeatTotal = useMemo(
    () => (repeat === 'none'
      ? 1
      : 1 + repeatDates(dateKey(date.y, date.m, date.d), repeat).length),
    [repeat, date.y, date.m, date.d],
  );

  const openDate = () => onOpenDate(date, (y, m, d) => setDate({ y, m, d }));

  const pickType = (key: ScheduleType) => {
    if (title === BLANK.title) {
      setTitle(key === 'rest' ? '休息日' : '跳绳训练');
    }
    setType(key);
  };

  const openStart = () => onOpenTime('开始时间', start, (h, m) => setStart({ h, m }));
  const openEnd = () => onOpenTime('结束时间', end, (h, m) => setEnd({ h, m }));

  const onTitleChange = (t: string) => {
    const clamped = clampTitle(t);
    setTitleFull(clamped !== t);
    setTitle(clamped);
  };

  /* ---------- 清单操作 ---------- */

  const patchItem = (id: string, patch: Partial<TrainingItem>) => {
    setItems((list) => list.map((it) => (it.id === id ? { ...it, ...patch } : it)));
  };

  /**
   * 切运动种类。不清空组数与休息 ——
   * 做 3 组开合跳和 3 组跳绳是同一个概念，清了还得重填。
   */
  const pickItemType = (it: TrainingItem, key: ItemType) => {
    patchItem(it.id, { type: key });
  };

  /**
   * 切跳法时把目标同步成该跳法的标准档。
   * 两种跳法的标准档不一样（并脚 1 分钟 / 换脚 30 秒），
   * 切完还留着上一档的数字，很容易练出一堆进不了榜的成绩。
   */
  const pickItemStyle = (it: TrainingItem, k: JumpStyle) => {
    const mode = it.ropeMode ?? 'timer';
    patchItem(it.id, {
      jumpStyle: k,
      ropeTarget: mode === 'count' ? STANDARD[k].countTarget : STANDARD[k].timerTarget,
    });
  };

  /** 切内容：目标值跟着换单位，也回到该跳法的标准档 */
  const pickItemMode = (it: TrainingItem, mode: JumpMode) => {
    const style = it.jumpStyle ?? 'together';
    patchItem(it.id, {
      ropeMode: mode,
      ropeTarget: mode === 'timer'
        ? STANDARD[style].timerTarget
        : mode === 'count'
          ? STANDARD[style].countTarget
          : undefined,
    });
  };

  const openTargetEditor = (it: TrainingItem) => {
    targetItemRef.current = it.id;
    if ((it.ropeMode ?? 'timer') === 'timer') {
      onEditDuration(it.ropeTarget ?? DEFAULT_SECONDS, (total) => {
        const clamped = Math.min(MAX_SECONDS, Math.max(MIN_SECONDS, total));
        patchItem(it.id, { ropeTarget: clamped });
        if (clamped !== total) {
          Alert.alert('超出范围', '跳绳时长只能在 1 秒 ~ 60 分钟之间，已按边界设定。');
        }
      });
      return;
    }
    if (it.ropeMode === 'count') {
      setTargetDraft(String(it.ropeTarget ?? DEFAULT_COUNT));
      setTargetEditing(true);
    }
  };

  const applyTarget = () => {
    const id = targetItemRef.current;
    const n = parseInt(targetDraft.replace(/[^0-9]/g, ''), 10);
    if (!Number.isFinite(n)) {
      Alert.alert('数字不对', '请填一个数字。');
      return;
    }
    const clamped = Math.min(MAX_COUNT, Math.max(MIN_COUNT, n));
    if (clamped !== n) {
      Alert.alert(
        '超出范围',
        `个数只能在 ${MIN_COUNT} ~ ${MAX_COUNT} 之间，已按 ${clamped} 设定。`,
      );
    }
    if (id) patchItem(id, { ropeTarget: clamped });
    setTargetEditing(false);
  };

  const stepSets = (it: TrainingItem, delta: number) => {
    patchItem(it.id, {
      sets: Math.min(MAX_SETS, Math.max(MIN_SETS, it.sets + delta)),
      // 计划组数调小到已练组数以下时，把进度一起压回去，避免「3/2 组」
      doneSets: Math.min(it.doneSets, Math.min(MAX_SETS, Math.max(MIN_SETS, it.sets + delta))),
    });
  };

  const stepRest = (it: TrainingItem, delta: number) => {
    const rest = it.restSec ?? 0;
    patchItem(it.id, {
      restSec: Math.min(MAX_REST, Math.max(0, rest + delta * REST_STEP)),
    });
  };

  const addItem = () => {
    if (items.length >= MAX_ITEMS) {
      Alert.alert('清单满了', `一次最多排 ${MAX_ITEMS} 项，再多就练不完了。`);
      return;
    }
    const next = makeItem(items[items.length - 1]);
    setItems((list) => [...list, next]);
    // 新加的那项直接展开 —— 加完一定是要改点什么的
    setOpenId(next.id);
  };

  const removeItem = (id: string) => {
    if (items.length <= 1) {
      Alert.alert('至少要留一项', '训练计划里得有一项，不然这条日程就没有内容了。');
      return;
    }
    setItems((list) => list.filter((it) => it.id !== id));
    if (openId === id) setOpenId(null);
  };

  const moveItem = (id: string, dir: -1 | 1) => {
    setItems((list) => {
      const i = list.findIndex((it) => it.id === id);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= list.length) return list;
      const next = [...list];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  };

  const save = () => {
    if (end.h * 60 + end.m <= start.h * 60 + start.m) {
      Alert.alert('时间设置不对', '结束时间要晚于开始时间，改一下再保存吧。', [
        { text: '知道了' },
      ]);
      return;
    }

    /*
     * 落库前收一遍清单：
     * - 非跳绳项必须有名字（用户没填就用类型名兜底）
     * - 跳绳项不写 title
     * - 已练组数不能超过计划组数（编辑时把组数调小过就会超）
     */
    const clean = items.map((it) => ({
      ...it,
      title: it.type === 'rope' ? undefined : (it.title?.trim() || ITEM_NAME[it.type]),
      doneSets: Math.min(Math.max(0, it.doneSets), it.sets),
      ...(it.type === 'rope' ? {} : { ropeMode: undefined, ropeTarget: undefined, jumpStyle: undefined }),
    }));

    const lead = clean[0];
    onSave({
      date: dateKey(date.y, date.m, date.d),
      title: clampTitle(title.trim()) || '未命名日程',
      start: timeText(start),
      end: timeText(end),
      type,
      note: note.trim() || undefined,
      remind,
      /*
       * 训练类才写清单。
       * 顶层那三个字段仍然跟着首项写一份 —— 它是「只有一项」时的快捷写法，
       * 也是兼容层 resolveItems 的兜底来源，老逻辑（成绩评比、报告页）还能照常用。
       */
      ...(type === 'train' ? {
        items: clean,
        ...(lead.type === 'rope' ? {
          ropeMode: lead.ropeMode,
          jumpStyle: lead.jumpStyle,
          ...(lead.ropeMode === 'timer' || lead.ropeMode === 'count'
            ? { ropeTarget: lead.ropeTarget }
            : {}),
        } : {}),
      } : {
        /*
         * 从训练改成休息：必须显式清空清单。
         * 编辑走的是对象合并，不写这一句的话旧 items 会留在日程上，
         * 详情页就会给一个「休息日」列出三条训练项。
         * completed 同理 —— 留着它，日后改回训练会莫名其妙显示「已完成」。
         */
        items: undefined,
        completed: undefined,
      }),
      ...(editItem || repeat === 'none' ? {} : { repeat }),
    });
  };

  const totalSets = items.reduce((n, it) => n + it.sets, 0);

  return (
    <View style={styles.root}>
      <ScrollView
        ref={scrollRef}
        style={styles.screen}
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {/* 顶部 */}
        <View style={styles.header}>
          <TouchableOpacity
            style={styles.circle}
            onPress={onClose}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel="关闭"
          >
            <Ionicons name="close-outline" size={18} color={C.text} />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>{editItem ? '编辑日程' : '新建训练计划'}</Text>
          {/* 占位：撑住 header 的 space-between，让标题保持居中（原来这里是个点了没反应的「⋯」） */}
          <View style={styles.circleGhost} />
        </View>
        <Text style={styles.subtitle}>
          {editItem ? '修改' : '为'} {date.y}年{date.m + 1}月{date.d}日 {editItem ? '的安排' : '创造新的安排'}
        </Text>

        {/* 标题 */}
        <View style={styles.labelRow}>
          <Text style={[styles.label, styles.labelInRow]}>标题</Text>
          <Text style={[styles.titleCount, (titleFull || titleOver) && styles.titleCountOver]}>
            {Math.ceil(unitsOf(title) / 2)}/{TITLE_MAX_HAN}
          </Text>
        </View>
        <TextInput
          style={styles.titleInput}
          value={title}
          onChangeText={onTitleChange}
          placeholder="输入日程标题"
          placeholderTextColor={C.gray}
          maxLength={TITLE_UNITS}
        />
        {(titleFull || titleOver) && (
          <Text style={styles.titleHint}>
            {titleFull ? '已到字数上限：' : '标题超出上限：'}中文 {TITLE_MAX_HAN} 字 / 英文 {TITLE_UNITS} 个字母
          </Text>
        )}

        {/* 日程类型：先定「这天练还是歇」，下面的清单才有意义 */}
        <Text style={[styles.label, styles.labelGap]}>日程类型</Text>
        <View style={styles.typeRow}>
          {types.map((t) => {
            const on = t.key === type;
            return (
              <TouchableOpacity
                key={t.key}
                style={[styles.typePill, on && styles.typePillOn]}
                onPress={() => pickType(t.key)}
                activeOpacity={0.7}
              >
                <View style={[styles.typeDot, { backgroundColor: t.dot }]} />
                <Text style={[styles.typeText, on && styles.typeTextOn]}>{t.label}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {/* 日期与时间 */}
        <Text style={[styles.label, styles.labelGap]}>日期与时间</Text>
        <View style={styles.fieldCard}>
          <TouchableOpacity style={styles.fieldBlock} onPress={openDate} activeOpacity={0.6}>
            <Text style={styles.fieldLabel}>日期</Text>
            <View style={styles.fieldRow}>
              <Ionicons name="calendar-outline" size={17} color={C.primary} />
              <Text style={styles.fieldText}>{dateText}</Text>
              <Ionicons name="chevron-down-outline" size={16} color={C.gray} />
            </View>
          </TouchableOpacity>

          <View style={styles.divider} />

          <View style={styles.timeRow}>
            <TouchableOpacity style={styles.timeCell} onPress={openStart} activeOpacity={0.6}>
              <Text style={styles.fieldLabel}>开始时间</Text>
              <View style={styles.fieldRow}>
                <Ionicons name="time-outline" size={17} color={C.primary} />
                <Text style={styles.fieldText}>{timeText(start)}</Text>
                <Ionicons name="chevron-down-outline" size={16} color={C.gray} />
              </View>
            </TouchableOpacity>

            <View style={styles.vDivider} />

            <TouchableOpacity style={styles.timeCell} onPress={openEnd} activeOpacity={0.6}>
              <Text style={styles.fieldLabel}>结束时间</Text>
              <View style={styles.fieldRow}>
                <Ionicons name="time-outline" size={17} color={C.primary} />
                <Text style={styles.fieldText}>{timeText(end)}</Text>
                <Ionicons name="chevron-down-outline" size={16} color={C.gray} />
              </View>
            </TouchableOpacity>
          </View>

          {!editItem && (
            <>
              <View style={styles.divider} />
              <View style={styles.repeatRow}>
                <Text style={styles.repeatLabel}>重复</Text>
                <View style={styles.repeatChips}>
                  {repeats.map((r) => {
                    const on = r.key === repeat;
                    return (
                      <TouchableOpacity
                        key={r.key}
                        style={[styles.repeatChip, on && styles.repeatChipOn]}
                        onPress={() => setRepeat(r.key)}
                        activeOpacity={0.7}
                      >
                        <Text style={[styles.repeatText, on && styles.repeatTextOn]}>{r.label}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>
            </>
          )}
        </View>

        {/* 训练清单：只有训练类日程才有，休息日整块不显示 */}
        {type === 'train' && (
          <>
            <View style={styles.listHead}>
              <Text style={[styles.label, styles.labelInRow]}>训练清单</Text>
              <Text style={styles.listCount}>{items.length} 项 · 共 {totalSets} 组</Text>
            </View>

            {items.map((it, i) => {
              const open = openId === it.id;
              const mode = it.ropeMode ?? 'timer';
              const style = it.jumpStyle ?? 'together';
              const rest = it.restSec ?? 0;
              const [before, after] = [
                it.sets > 1 ? `${it.sets} 组` : '1 组',
                rest > 0 ? `组间休息 ${formatSeconds(rest)}` : '不休息',
              ];
              return (
                <View key={it.id} style={[styles.itemCard, open && styles.itemCardOpen]}>
                  {/* 摘要行：不收起来也能看清「几项、第几项、练什么、几组」 */}
                  <TouchableOpacity
                    style={styles.itemHead}
                    activeOpacity={0.7}
                    onPress={() => setOpenId(open ? null : it.id)}
                  >
                    <View style={styles.itemIdx}>
                      <Text style={styles.itemIdxText}>{i + 1}</Text>
                    </View>
                    <View style={styles.itemMain}>
                      <Text style={styles.itemTitle} numberOfLines={1}>
                        {describeItem(it)}
                      </Text>
                      <Text style={styles.itemSub}>{before} · {after}</Text>
                    </View>
                    {/* 写「展开 / 收起」而不是只给一个箭头：箭头有人认不出是能点的 */}
                    <View style={styles.itemToggle}>
                      <Text style={styles.itemToggleText}>{open ? '收起' : '展开'}</Text>
                      <Ionicons
                        name={open ? 'chevron-up' : 'chevron-down'}
                        size={13}
                        color={C.primary}
                      />
                    </View>
                  </TouchableOpacity>

                  {open && (
                    <View style={styles.itemBody}>
                      {/* 项目：跳绳 / 体能 / 跑步 */}
                      <View style={styles.line}>
                        <Text style={styles.lineLabel}>项目</Text>
                        <View style={styles.pillRow}>
                          {ITEM_TYPES.map((t) => {
                            const on = it.type === t.key;
                            return (
                              <TouchableOpacity
                                key={t.key}
                                style={[styles.pill, on && styles.pillOn]}
                                onPress={() => pickItemType(it, t.key)}
                                activeOpacity={0.7}
                              >
                                <Text style={[styles.pillText, on && styles.pillTextOn]}>
                                  {t.label}
                                </Text>
                              </TouchableOpacity>
                            );
                          })}
                        </View>
                      </View>

                      {it.type === 'rope' ? (
                        <>
                          {/* 跳法先定：后面的标准档说明才立得住 */}
                          <View style={styles.line}>
                            <Text style={styles.lineLabel}>跳法</Text>
                            <View style={styles.pillRow}>
                              {JUMP_STYLES.map((j) => {
                                const on = style === j.key;
                                return (
                                  <TouchableOpacity
                                    key={j.key}
                                    style={[styles.pill, on && styles.pillOn]}
                                    onPress={() => pickItemStyle(it, j.key)}
                                    activeOpacity={0.7}
                                  >
                                    <Ionicons
                                      name={j.key === 'together' ? 'footsteps-outline' : 'swap-horizontal-outline'}
                                      size={13}
                                      color={on ? C.primary : C.sub}
                                    />
                                    <Text style={[styles.pillText, on && styles.pillTextOn]}>
                                      {j.label}
                                    </Text>
                                  </TouchableOpacity>
                                );
                              })}
                            </View>
                          </View>

                          <View style={styles.line}>
                            <Text style={styles.lineLabel}>内容</Text>
                            <View style={styles.pillRow}>
                              {ROPE_MODES.map((m) => {
                                const on = mode === m.key;
                                return (
                                  <TouchableOpacity
                                    key={m.key}
                                    onPress={() => pickItemMode(it, m.key)}
                                    style={[
                                      styles.pill,
                                      on && { borderColor: m.color, backgroundColor: m.soft },
                                    ]}
                                    activeOpacity={0.7}
                                  >
                                    <Ionicons
                                      name={m.icon}
                                      size={13}
                                      color={on ? m.color : (m.ready ? C.sub : '#C2C8D2')}
                                    />
                                    <Text
                                      style={[
                                        styles.pillText,
                                        on && { color: m.color, fontWeight: '600' },
                                        !on && !m.ready && { color: '#C2C8D2' },
                                      ]}
                                    >
                                      {m.label}
                                    </Text>
                                  </TouchableOpacity>
                                );
                              })}
                            </View>
                          </View>

                          {/* 目标值：定时=时长，定数=个数。花样/自由没有目标 */}
                          {(mode === 'timer' || mode === 'count') && (
                            <TouchableOpacity
                              style={styles.line}
                              activeOpacity={0.7}
                              onPress={() => openTargetEditor(it)}
                            >
                              <Text style={styles.lineLabel}>
                                {mode === 'timer' ? '时长' : '个数'}
                              </Text>
                              <View style={styles.valueRow}>
                                <Text style={styles.valueText}>
                                  {mode === 'timer'
                                    ? formatSeconds(it.ropeTarget ?? DEFAULT_SECONDS)
                                    : `${it.ropeTarget ?? DEFAULT_COUNT} 个`}
                                </Text>
                                <Text style={styles.valueHint}>点一下修改</Text>
                              </View>
                            </TouchableOpacity>
                          )}
                        </>
                      ) : (
                        <View style={styles.line}>
                          <Text style={styles.lineLabel}>名称</Text>
                          <TextInput
                            style={styles.nameInput}
                            value={it.title ?? ''}
                            onChangeText={(v) => patchItem(it.id, { title: v.slice(0, 12) })}
                            placeholder={it.type === 'run' ? '如：慢跑 3 公里' : '如：开合跳'}
                            placeholderTextColor="#C4C9D2"
                            maxLength={12}
                          />
                        </View>
                      )}

                      {/* 组数与组间休息：步进器，一点就到，不用滚轮 */}
                      <View style={styles.line}>
                        <Text style={styles.lineLabel}>组数</Text>
                        <View style={styles.stepper}>
                          <TouchableOpacity
                            style={[styles.stepBtn, it.sets <= MIN_SETS && styles.stepBtnOff]}
                            onPress={() => stepSets(it, -1)}
                            activeOpacity={0.7}
                          >
                            <Ionicons name="remove" size={15} color={it.sets <= MIN_SETS ? '#C2C8D2' : C.primary} />
                          </TouchableOpacity>
                          <Text style={styles.stepValue}>{it.sets}</Text>
                          <TouchableOpacity
                            style={[styles.stepBtn, it.sets >= MAX_SETS && styles.stepBtnOff]}
                            onPress={() => stepSets(it, 1)}
                            activeOpacity={0.7}
                          >
                            <Ionicons name="add" size={15} color={it.sets >= MAX_SETS ? '#C2C8D2' : C.primary} />
                          </TouchableOpacity>
                        </View>
                      </View>

                      <View style={styles.line}>
                        <Text style={styles.lineLabel}>休息</Text>
                        <View style={styles.stepper}>
                          <TouchableOpacity
                            style={[styles.stepBtn, rest <= 0 && styles.stepBtnOff]}
                            onPress={() => stepRest(it, -1)}
                            activeOpacity={0.7}
                          >
                            <Ionicons name="remove" size={15} color={rest <= 0 ? '#C2C8D2' : C.primary} />
                          </TouchableOpacity>
                          <Text style={[styles.stepValue, styles.restValue]}>
                            {rest > 0 ? formatSeconds(rest) : '不休息'}
                          </Text>
                          <TouchableOpacity
                            style={[styles.stepBtn, rest >= MAX_REST && styles.stepBtnOff]}
                            onPress={() => stepRest(it, 1)}
                            activeOpacity={0.7}
                          >
                            <Ionicons name="add" size={15} color={rest >= MAX_REST ? '#C2C8D2' : C.primary} />
                          </TouchableOpacity>
                        </View>
                      </View>

                      {/* 标准档说明放最底下：解释性内容，不该排在跳法之前抢位置 */}
                      {it.type === 'rope' && (mode === 'timer' || mode === 'count') && (
                        <Text style={styles.standardHint}>
                          最好成绩按标准档评比：{style === 'together' ? '并脚跳' : '换脚跳'}
                          {' '}
                          {mode === 'timer'
                            ? formatSeconds(STANDARD[style].timerTarget)
                            : `${STANDARD[style].countTarget} 个`}
                        </Text>
                      )}

                      {/* 排序与删除：直接摆在展开态底部，不用再点一次「⋯」 */}
                      <View style={styles.ops}>
                        {i > 0 && (
                          <TouchableOpacity onPress={() => moveItem(it.id, -1)} activeOpacity={0.6}>
                            <Text style={styles.opText}>上移</Text>
                          </TouchableOpacity>
                        )}
                        {i < items.length - 1 && (
                          <TouchableOpacity onPress={() => moveItem(it.id, 1)} activeOpacity={0.6}>
                            <Text style={styles.opText}>下移</Text>
                          </TouchableOpacity>
                        )}
                        <TouchableOpacity onPress={() => removeItem(it.id)} activeOpacity={0.6}>
                          <Text style={[styles.opText, styles.opDanger]}>删除</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  )}
                </View>
              );
            })}

            <TouchableOpacity style={styles.addBtn} onPress={addItem} activeOpacity={0.7}>
              <Ionicons name="add" size={16} color={C.primary} />
              <Text style={styles.addText}>添加一项</Text>
            </TouchableOpacity>
            <Text style={styles.addHint}>
              新加的一项会沿用上一项的跳法和时长，只把组数从 1 开始
            </Text>
          </>
        )}

        {/* 备注 */}
        <View style={styles.noteHeader}>
          <Text style={styles.label}>备注</Text>
          <Text style={styles.counter}>{note.length}/200</Text>
        </View>
        <TextInput
          style={styles.noteInput}
          value={note}
          onChangeText={(v) => setNote(v.slice(0, 200))}
          placeholder="写下会议目标、参与者或需要准备的材料…"
          placeholderTextColor={C.gray}
          multiline
          textAlignVertical="top"
        />

        {/* 提醒开关 */}
        <View style={styles.remindRow}>
          <View style={styles.remindLeft}>
            <Ionicons name="notifications-outline" size={17} color={C.primary} />
            <Text style={styles.remindText}>提前 15 分钟提醒</Text>
          </View>
          <Switch
            value={remind}
            onValueChange={setRemind}
            trackColor={{ false: '#D8DCE3', true: C.primary }}
            thumbColor={C.white}
          />
        </View>
      </ScrollView>

      {/* 保存按钮 */}
      <View style={styles.footer}>
        <TouchableOpacity style={styles.saveBtn} onPress={save} activeOpacity={0.85}>
          <Text style={styles.saveText}>
            {editItem
              ? '保存修改'
              : repeat === 'none'
                ? '保存日程'
                : `保存日程 · 一年内 ${repeatTotal} 次`}
          </Text>
        </TouchableOpacity>
      </View>

      {/* 个数编辑小窗（时长走全 App 同一个滚轮面板，不用这里） */}
      <Modal
        visible={targetEditing}
        transparent
        animationType="fade"
        onRequestClose={() => setTargetEditing(false)}
      >
        <View style={styles.targetMask}>
          <View style={styles.targetCard}>
            <Text style={styles.targetTitle}>目标个数</Text>
            <TextInput
              style={styles.targetInput}
              value={targetDraft}
              onChangeText={(t) => setTargetDraft(t.replace(/[^0-9]/g, ''))}
              keyboardType="number-pad"
              maxLength={5}
              autoFocus
              selectTextOnFocus
              returnKeyType="done"
              onSubmitEditing={applyTarget}
              placeholder={String(DEFAULT_COUNT)}
              placeholderTextColor="#C4C9D2"
            />
            <Text style={styles.targetRangeText}>
              {MIN_COUNT} – {MAX_COUNT} 个
            </Text>
            <View style={styles.targetBtns}>
              <TouchableOpacity
                style={styles.targetBtn}
                activeOpacity={0.8}
                onPress={() => setTargetEditing(false)}
              >
                <Text style={styles.targetBtnText}>取消</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.targetBtn, styles.targetBtnMain]}
                activeOpacity={0.85}
                onPress={applyTarget}
              >
                <Text style={[styles.targetBtnText, styles.targetBtnMainText]}>确定</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  screen: { flex: 1, backgroundColor: C.bg },
  scroll: { paddingHorizontal: 20, paddingTop: 14, paddingBottom: 30 },

  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  circle: {
    width: 34, height: 34, borderRadius: 17,
    backgroundColor: C.soft, alignItems: 'center', justifyContent: 'center',
  },
  // 不可点的占位：尺寸和左边的关闭圆钮一致，只为把标题顶在正中
  circleGhost: { width: 34, height: 34 },
  headerTitle: { fontSize: 16, fontWeight: '600', color: C.text },
  subtitle: { fontSize: 12, color: C.gray, textAlign: 'center', marginTop: 8, marginBottom: 22 },

  label: { fontSize: 12, color: C.gray, marginBottom: 8 },
  labelGap: { marginTop: 20 },
  labelInRow: { marginBottom: 0 },
  labelRow: {
    flexDirection: 'row', alignItems: 'center',
    justifyContent: 'space-between', marginBottom: 8,
  },
  titleCount: { fontSize: 11, color: C.gray },
  titleCountOver: { color: C.danger },

  titleInput: {
    borderWidth: 1.5, borderColor: C.primary,
    borderRadius: 12, paddingHorizontal: 14, paddingVertical: 13,
    fontSize: 14, color: C.text, backgroundColor: C.bg,
  },
  titleHint: { fontSize: 11, color: C.danger, marginTop: 6 },

  fieldCard: {
    borderWidth: 1, borderColor: C.line, borderRadius: 12,
    backgroundColor: C.bg, paddingHorizontal: 14,
  },
  fieldBlock: { paddingVertical: 12 },
  fieldLabel: { fontSize: 11, color: C.gray, marginBottom: 8 },
  fieldRow: { flexDirection: 'row', alignItems: 'center', height: 24 },
  fieldText: { flex: 1, fontSize: 13, color: C.text, marginLeft: 10 },
  divider: { height: 1, backgroundColor: C.line },

  timeRow: { flexDirection: 'row', alignItems: 'stretch' },
  timeCell: { flex: 1, paddingVertical: 12 },
  vDivider: { width: 1, backgroundColor: C.line, marginVertical: 12, marginHorizontal: 10 },

  repeatRow: {
    flexDirection: 'row', alignItems: 'center',
    paddingVertical: 12, gap: 10,
  },
  repeatLabel: { fontSize: 11, color: C.gray },
  repeatChips: { flexDirection: 'row', gap: 6, flex: 1, justifyContent: 'flex-end' },
  repeatChip: {
    paddingHorizontal: 10, paddingVertical: 6,
    borderRadius: 999, borderWidth: 1, borderColor: C.line, backgroundColor: C.bg,
  },
  repeatChipOn: { borderColor: C.primary, backgroundColor: '#F0F5FF' },
  repeatText: { fontSize: 12, color: C.sub },
  repeatTextOn: { color: C.primary, fontWeight: '500' },

  typeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  typePill: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    flexGrow: 1, flexBasis: 0,
    paddingHorizontal: 13, paddingVertical: 8,
    borderRadius: 999, borderWidth: 1, borderColor: C.line, backgroundColor: C.bg,
  },
  typePillOn: { borderColor: C.primary, backgroundColor: '#F0F5FF' },
  typeDot: { width: 7, height: 7, borderRadius: 4 },
  typeText: { fontSize: 12, color: C.gray },
  typeTextOn: { color: C.primary, fontWeight: '500' },

  /* ---------- 训练清单 ---------- */
  listHead: {
    flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between',
    marginTop: 20, marginBottom: 10,
  },
  listCount: { fontSize: 11, color: C.sub },

  /*
   * 项卡片：和日期卡一样是 1px 描边。
   * 展开时边框转成主色 —— 一眼看出「正在改的是这一项」，
   * 不用再加一个选中态的小圆点。
   */
  itemCard: {
    borderWidth: 1, borderColor: C.line, borderRadius: 14,
    backgroundColor: C.bg, marginBottom: 10, overflow: 'hidden',
  },
  itemCardOpen: { borderColor: '#BCD2FA' },
  itemHead: {
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: 14, paddingVertical: 12,
  },
  itemIdx: {
    width: 20, height: 20, borderRadius: 10,
    backgroundColor: C.soft, alignItems: 'center', justifyContent: 'center',
    marginRight: 10,
  },
  itemIdxText: { fontSize: 11, fontWeight: '600', color: C.sub },
  itemMain: { flex: 1, paddingRight: 8 },
  itemTitle: { fontSize: 14, fontWeight: '600', color: C.text },
  itemSub: { fontSize: 11.5, color: C.sub, marginTop: 4 },
  itemToggle: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  itemToggleText: { fontSize: 11.5, color: C.primary, fontWeight: '500' },

  itemBody: {
    paddingHorizontal: 14, paddingBottom: 12,
    borderTopWidth: 1, borderTopColor: C.line, paddingTop: 12,
  },
  // 每一行：左标签 42 + 右侧控件。行距 10，靠 paddingVertical 撑开，不用 margin 叠
  line: {
    flexDirection: 'row', alignItems: 'center',
    minHeight: 38, paddingVertical: 3,
  },
  lineLabel: { width: 42, fontSize: 11.5, color: C.gray },
  pillRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, flex: 1 },
  pill: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    paddingHorizontal: 10, paddingVertical: 6,
    borderRadius: 999, borderWidth: 1, borderColor: C.line, backgroundColor: C.bg,
  },
  pillOn: { borderColor: C.primary, backgroundColor: '#F0F5FF' },
  pillText: { fontSize: 11.5, color: C.sub },
  pillTextOn: { color: C.primary, fontWeight: '600' },

  valueRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 },
  valueText: { fontSize: 13, fontWeight: '600', color: C.text },
  valueHint: { fontSize: 10.5, color: C.gray },

  nameInput: {
    flex: 1, height: 34, borderRadius: 9,
    backgroundColor: C.soft, paddingHorizontal: 10,
    fontSize: 12.5, color: C.text,
  },

  // 步进器：两个 28 圆按钮夹一个数值。不做滚轮 —— 1~20 的范围滚轮要滑半天
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 6, marginLeft: 'auto' },
  stepBtn: {
    width: 28, height: 28, borderRadius: 14,
    backgroundColor: '#EEF3FE', alignItems: 'center', justifyContent: 'center',
  },
  stepBtnOff: { backgroundColor: C.soft },
  stepValue: {
    minWidth: 24, textAlign: 'center',
    fontSize: 14, fontWeight: '600', color: C.text,
    fontVariant: ['tabular-nums'],
  },
  // 休息的数值带单位，宽度要够「2 分 30 秒」这种，不然数字一变就左右跳
  restValue: { minWidth: 74 },

  standardHint: { fontSize: 10, color: C.gray, marginTop: 8, lineHeight: 15 },

  ops: {
    flexDirection: 'row', gap: 16,
    marginTop: 12, paddingTop: 10,
    borderTopWidth: 1, borderTopColor: C.line,
  },
  opText: { fontSize: 12, color: C.sub },
  opDanger: { color: C.danger },

  // 添加一项：虚线胶囊，和「还没配内容」的语义一致
  addBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5,
    height: 44, borderRadius: 12,
    borderWidth: 1, borderColor: '#C6CDDA', borderStyle: 'dashed',
    backgroundColor: C.bg,
  },
  addText: { fontSize: 13, color: C.primary, fontWeight: '500' },
  addHint: { fontSize: 10.5, color: C.gray, marginTop: 8, lineHeight: 15 },

  targetMask: {
    flex: 1, backgroundColor: 'rgba(20,24,36,0.4)',
    alignItems: 'center', justifyContent: 'center', paddingHorizontal: 40,
  },
  targetCard: {
    width: '100%', borderRadius: 18, padding: 20, gap: 10,
    backgroundColor: C.white,
  },
  targetTitle: { fontSize: 14, fontWeight: '700', color: C.text, textAlign: 'center' },
  targetInput: {
    height: 52, borderRadius: 14, textAlign: 'center',
    backgroundColor: C.soft, color: C.text,
    fontSize: 24, fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  targetRangeText: { fontSize: 11, color: C.gray, textAlign: 'center' },
  targetBtns: { flexDirection: 'row', gap: 10, marginTop: 4 },
  targetBtn: {
    flex: 1, height: 44, borderRadius: 22,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: C.soft,
  },
  targetBtnText: { fontSize: 13, color: C.sub, fontWeight: '600' },
  targetBtnMain: { backgroundColor: C.primary },
  targetBtnMainText: { color: C.white },

  noteHeader: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 20 },
  counter: { fontSize: 11, color: C.gray },
  noteInput: {
    minHeight: 92, borderWidth: 1, borderColor: C.line,
    borderRadius: 12, padding: 13, fontSize: 13, color: C.text,
    backgroundColor: C.soft,
  },

  remindRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    marginTop: 18, paddingVertical: 12,
  },
  remindLeft: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  remindText: { fontSize: 13, color: C.text },

  footer: { paddingHorizontal: 20, paddingBottom: 20, paddingTop: 8, borderTopWidth: 1, borderTopColor: C.line },
  saveBtn: {
    backgroundColor: C.primary, borderRadius: 12,
    paddingVertical: 15, alignItems: 'center',
  },
  saveText: { color: C.white, fontSize: 15, fontWeight: '600' },
});

// 父级（App）每次重渲染都会重建元素，memo 让本页在 props 没变时直接跳过重渲染
export default memo(AddScheduleScreen);
