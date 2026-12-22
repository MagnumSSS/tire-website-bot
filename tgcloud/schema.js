import { table, integer, text, primaryKey, uniqueIndex } from 'sdk/db';

// Публичный список групп (заполняется парсером при обходе страниц).
export const groups = table('groups', {
  groupName: text('group_name').primaryKey(),
  filePath: text('file_path').notNull(),
});

export const distanceCabinets = table('distance_cabinets', {
  subject: text('subject').primaryKey(),
  roomNumber: text('room_number').notNull(),
});

export const distanceCabinetsRaw = table('distance_cabinets_raw', {
  subject: text('subject').primaryKey(),
  roomNumber: text('room_number').notNull(),
});

// Актуальное расписание.
export const schedule = table(
  'schedule',
  {
    runId: integer('run_id'),
    groupName: text('group_name').notNull(),
    pairNumber: integer('pair_number').notNull(),
    dayOfWeek: text('day_of_week').notNull(),
    subject: text('subject'),
    room: text('room'),
  },
  (t) => ({
    scheduleGroupDayPairIdx: uniqueIndex('uq_schedule_group_day_pair').on(
      t.groupName,
      t.dayOfWeek,
      t.pairNumber,
    ),
  }),
);

// Прошлая версия расписания (для сравнения изменившихся дней).
export const scheduleSnapshot = table(
  'schedule_snapshot',
  {
    groupName: text('group_name').notNull(),
    pairNumber: integer('pair_number').notNull(),
    dayOfWeek: text('day_of_week').notNull(),
    subject: text('subject'),
    room: text('room'),
  },
  (t) => ({
    snapshotGroupDayPairIdx: uniqueIndex('uq_schedule_snapshot_group_day_pair').on(
      t.groupName,
      t.dayOfWeek,
      t.pairNumber,
    ),
  }),
);

// Метаданные снапшота: отличает "снапшота не было" от "снапшот был пустым".
export const scheduleSnapshotMeta = table(
  'schedule_snapshot_meta',
  {
    groupName: text('group_name').notNull(),
    dayOfWeek: text('day_of_week').notNull(),
    capturedAt: text('captured_at'),
    runId: integer('run_id'),
  },
  (t) => ({
    snapshotMetaPk: primaryKey({ columns: [t.groupName, t.dayOfWeek] }),
  }),
);

// Временная таблица, куда парсер складывает новое расписание целиком.
export const scheduleStaging = table(
  'schedule_staging',
  {
    runId: integer('run_id'),
    groupName: text('group_name').notNull(),
    pairNumber: integer('pair_number').notNull(),
    dayOfWeek: text('day_of_week').notNull(),
    subject: text('subject'),
    room: text('room'),
  },
  (t) => ({
    stagingGroupDayPairIdx: uniqueIndex('uq_schedule_staging_group_day_pair').on(
      t.groupName,
      t.dayOfWeek,
      t.pairNumber,
    ),
  }),
);

export const parserRuns = table('parser_runs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  startTime: text('start_time').notNull(),
  endTime: text('end_time'),
  status: text('status').notNull(),
});

export const pairTimes = table(
  'pair_times',
  {
    dayType: text('day_type').notNull(),
    pairNumber: integer('pair_number').notNull(),
    startTime: text('start_time').notNull(),
    endTime: text('end_time').notNull(),
  },
  (t) => ({
    pairTimesSlotIdx: uniqueIndex('uq_pair_times_slot').on(
      t.dayType,
      t.pairNumber,
      t.startTime,
      t.endTime,
    ),
  }),
);

export const teachers = table(
  'teachers',
  {
    specialty: text('specialty').notNull(),
    subject: text('subject').notNull(),
    teacherName: text('teacher_name').notNull(),
    position: text('position'),
  },
  (t) => ({
    teachersUniqueIdx: uniqueIndex('uq_teachers_specialty_subject_name').on(
      t.specialty,
      t.subject,
      t.teacherName,
    ),
  }),
);

// Выбранная пользователем группа (user_id — Telegram ID).
export const userGroups = table('user_groups', {
  userId: integer('user_id').primaryKey(),
  groupName: text('group_name').notNull(),
  updatedAt: text('updated_at').notNull(),
});

// Настройки уведомлений об изменениях расписания.
export const notificationSettings = table('notification_settings', {
  userId: integer('user_id').primaryKey(),
  enabled: integer('enabled').notNull().default(1),
  updatedAt: text('updated_at').notNull(),
});
