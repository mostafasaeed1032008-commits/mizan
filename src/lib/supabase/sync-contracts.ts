const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SYNC_ENTITIES = new Set([
  'user_settings',
  'schedule_blocks',
  'daily_usage_events',
  'study_sessions',
  'habit_logs',
]);
const OP_FIELDS = new Set([
  'opId',
  'entity',
  'entityId',
  'opType',
  'payload',
  'origin',
  'deviceId',
  'revision',
  'clientUpdatedAt',
  'deletedAt',
]);
const BATCH_FIELDS = new Set(['ops']);
const ACK_FIELDS = new Set(['deviceId', 'lastServerSeq']);

export interface SyncOpInput {
  opId: string;
  entity: string;
  entityId: string;
  opType: 'UPSERT' | 'DELETE';
  payload: Record<string, unknown>;
  origin: 'android' | 'web' | 'windows';
  deviceId: string;
  revision: number;
  clientUpdatedAt: string;
  deletedAt: string | null;
}

type Validation<T> = { ok: true; value: T } | { ok: false; error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasOnlyFields(value: Record<string, unknown>, fields: Set<string>): boolean {
  return Object.keys(value).every((key) => fields.has(key));
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

function isDateTime(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

function containsForbiddenKey(value: unknown, depth = 0): boolean {
  if (depth > 12 || value === null || typeof value !== 'object') return false;
  if (Array.isArray(value)) {
    return value.some((item) => containsForbiddenKey(item, depth + 1));
  }
  const record = value as Record<string, unknown>;
  if ('selectedPackages' in record || 'packageName' in record) return true;
  return Object.values(record).some((item) => containsForbiddenKey(item, depth + 1));
}

export function parseSyncPush(input: unknown): Validation<{ ops: SyncOpInput[] }> {
  if (!isRecord(input) || !hasOnlyFields(input, BATCH_FIELDS)) {
    return { ok: false, error: 'Invalid sync push.' };
  }
  if (!Array.isArray(input.ops) || input.ops.length < 1 || input.ops.length > 100) {
    return { ok: false, error: 'A batch must contain between 1 and 100 ops.' };
  }

  const ops: SyncOpInput[] = [];
  for (const raw of input.ops) {
    if (!isRecord(raw) || !hasOnlyFields(raw, OP_FIELDS)) {
      return { ok: false, error: 'Invalid sync op.' };
    }
    const {
      opId,
      entity,
      entityId,
      opType,
      payload,
      origin,
      deviceId,
      revision,
      clientUpdatedAt,
      deletedAt,
    } = raw;
    if (
      !isUuid(opId) ||
      typeof entity !== 'string' ||
      !SYNC_ENTITIES.has(entity) ||
      !isUuid(entityId) ||
      (opType !== 'UPSERT' && opType !== 'DELETE') ||
      !isRecord(payload) ||
      containsForbiddenKey(payload) ||
      (origin !== 'android' && origin !== 'web' && origin !== 'windows') ||
      !isUuid(deviceId) ||
      typeof revision !== 'number' ||
      !Number.isSafeInteger(revision) ||
      revision < 0 ||
      !isDateTime(clientUpdatedAt) ||
      (deletedAt !== null && deletedAt !== undefined && !isDateTime(deletedAt))
    ) {
      return { ok: false, error: 'Invalid sync op.' };
    }
    ops.push({
      opId,
      entity,
      entityId,
      opType,
      payload,
      origin,
      deviceId,
      revision,
      clientUpdatedAt,
      deletedAt: deletedAt ?? null,
    });
  }

  if (new Set(ops.map((op) => op.opId)).size !== ops.length) {
    return { ok: false, error: 'Op IDs must be unique within a batch.' };
  }
  if (new Set(ops.map((op) => op.deviceId)).size > 1) {
    return { ok: false, error: 'A batch must belong to one device.' };
  }
  return { ok: true, value: { ops } };
}

export function parseSyncAck(input: unknown): Validation<{ deviceId: string; lastServerSeq: number }> {
  if (!isRecord(input) || !hasOnlyFields(input, ACK_FIELDS)) {
    return { ok: false, error: 'Invalid sync ack.' };
  }
  const { deviceId, lastServerSeq } = input;
  if (
    !isUuid(deviceId) ||
    typeof lastServerSeq !== 'number' ||
    !Number.isSafeInteger(lastServerSeq) ||
    lastServerSeq < 0
  ) {
    return { ok: false, error: 'Invalid sync ack.' };
  }
  return { ok: true, value: { deviceId, lastServerSeq } };
}

export function parsePullQuery(url: URL): Validation<{ cursor: number; limit: number }> {
  const rawCursor = url.searchParams.get('cursor') ?? '0';
  const rawLimit = url.searchParams.get('limit') ?? '100';
  if (!/^\d+$/.test(rawCursor) || !/^\d+$/.test(rawLimit)) {
    return { ok: false, error: 'Invalid pull query.' };
  }
  const cursor = Number(rawCursor);
  const limit = Number(rawLimit);
  if (!Number.isSafeInteger(cursor) || cursor < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    return { ok: false, error: 'Invalid pull query.' };
  }
  return { ok: true, value: { cursor, limit } };
}
