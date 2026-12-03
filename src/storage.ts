/**
 * 本地持久化（1.1 待办 #1）。
 *
 * 只负责「内存对象 <-> AsyncStorage 字符串」这一层：带上 schemaVersion 方便以后迁移，
 * 读回来时逐字段校验，避免被改坏的数据让整个 App 起不来。
 * 什么时候读、什么时候写由 App.tsx 决定，这里不碰 React。
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  initialProfile,
  Profile,
  Schedule,
  ScheduleType,
} from './data';

const STORAGE_KEY = 'zenith.data.v1';

/** 数据结构版本。以后字段不兼容时 +1，并在 loadPersistedData 里加迁移分支。 */
const SCHEMA_VERSION = 1;

type PersistedShape = {
  schemaVersion: number;
  schedules: Schedule[];
  profile: Profile;
};

export type LoadedData = {
  schedules: Schedule[];
  profile: Profile;
};

/**
 * 读盘时认得的类型值。
 *
 * 必须同时包含**新值**（train / rest）和**历史值**（rope / fitness / run）：
 * 老用户盘上存的还是旧值，如果这里只留新值，他们的日程会在读盘时被整条丢掉
 * （parseSchedule 认不出来就返回 null）。旧值读进来之后由
 * normalizeScheduleType 在内存里归一成 train，但不改写盘上的原值。
 */
const SCHEDULE_TYPES: readonly string[] = [
  'train', 'rest',
  'rope', 'fitness', 'run',
];

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * 类型守卫。注意：这里放行旧值，所以返回 true 不代表它一定等于
 * ScheduleType 里的某个新值 —— 调用方拿到后必须过一遍 normalizeScheduleType。
 */
function isScheduleType(v: unknown): v is ScheduleType {
  return typeof v === 'string' && SCHEDULE_TYPES.includes(v);
}

/** 把一条读回来的数据规整成 Schedule；认不出来就丢掉，不让脏数据进内存。 */
function parseSchedule(v: unknown): Schedule | null {
  if (!isRecord(v)) return null;
  const { id, date, title, start, end, type } = v;
  if (typeof id !== 'string' || id.length === 0) return null;
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  if (typeof title !== 'string') return null;
  if (typeof start !== 'string' || typeof end !== 'string') return null;
  if (!isScheduleType(type)) return null;

  const item: Schedule = { id, date, title, start, end, type };
  if (typeof v.tag === 'string') item.tag = v.tag;
  if (typeof v.note === 'string') item.note = v.note;
  if (typeof v.remind === 'boolean') item.remind = v.remind;
  if (typeof v.completed === 'boolean') item.completed = v.completed;
  return item;
}

function parseProfile(v: unknown): Profile | null {
  if (!isRecord(v)) return null;
  const { name, nickname, email, birthday } = v;
  if (typeof name !== 'string') return null;
  if (typeof nickname !== 'string') return null;
  if (typeof email !== 'string') return null;
  if (!isRecord(birthday)) return null;
  const { y, m, d } = birthday;
  if (typeof y !== 'number' || !Number.isFinite(y)) return null;
  if (typeof m !== 'number' || !Number.isFinite(m)) return null;
  if (typeof d !== 'number' || !Number.isFinite(d)) return null;

  const out: Profile = { name, nickname, email, birthday: { y, m, d } };
  if (typeof v.avatar === 'string') out.avatar = v.avatar;
  return out;
}

/**
 * 老数据里，规划排出来的日程标题一律是「跳绳训练」。
 * 排一周之后历史 / 清单里全是同名，光看标题分不清哪天是哪条。
 *
 * 读盘时按日期补上前缀（`12.3跳绳训练`），和 planToSchedules 现在的写法一致。
 * 幂等：已经有前缀的不会再改；只认这个精确标题，用户改成别的名字一律不动。
 */
function withDatedTitle(s: Schedule): Schedule {
  if (s.title !== '跳绳训练') return s;
  const [, m, d] = s.date.split('-').map(Number);
  if (!m || !d) return s;
  return { ...s, title: `${m}.${d}跳绳训练` };
}

/**
 * 启动时读一次。返回 null 表示「没有存过 / 读坏了」，调用方就用初始值。
 * 任何异常都吞掉——存储不可用不应该让 App 起不来。
 */
export async function loadPersistedData(): Promise<LoadedData | null> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (raw === null) return null;

    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return null;

    // 版本不匹配：现在只有 v1，先按「没有数据」处理；以后在这里写迁移再放行。
    if (parsed.schemaVersion !== SCHEMA_VERSION) return null;
    if (!Array.isArray(parsed.schedules)) return null;

    const schedules = parsed.schedules
      .map(parseSchedule)
      .filter((s): s is Schedule => s !== null)
      // 老标题补日期（只改内存，下一次保存自然落盘）
      .map(withDatedTitle);
    const profile = parseProfile(parsed.profile) ?? initialProfile;
    return { schedules, profile };
  } catch {
    return null;
  }
}

/**
 * 写入一份完整快照。覆盖式写入即可（数据量小），不做逐条 diff。
 * 写失败（比如空间不足）也不抛给业务层：内存里的操作照常进行。
 */
export async function savePersistedData(schedules: Schedule[], profile: Profile): Promise<void> {
  const payload: PersistedShape = { schemaVersion: SCHEMA_VERSION, schedules, profile };
  try {
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // 静默失败：下次变更会再试一次
  }
}
