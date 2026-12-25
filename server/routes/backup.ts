/**
 * 053-F07 백업·복원 API — /api/admin/backups (운영자 전용)
 *  GET    /                    → { items, dir, keep, last_drill, schema_version, tables, current_counts, paths }
 *  POST   /         {note?}    → 201 만든 백업 항목 (+ pruned: 보관 개수 정리로 지운 파일)
 *  GET    /:name/download      → 백업 파일 (attachment, application/json)
 *  DELETE /:name               → { ok }
 *  POST   /preview             multipart "file" 또는 JSON {name} → { ok, item, counts_backup, counts_current, problems }
 *  POST   /restore             multipart "file"+"confirm"(+"expected_checksum") 또는 JSON {name, confirm, expected_checksum?}
 *                              — confirm 은 '복원' 이어야 함(아니면 422). expected_checksum 은 미리 보기의 current_checksum:
 *                                그사이 데이터가 바뀌었으면 409 RESTORE_STALE. 메일 발송·자동화 실행 중이면 409 RESTORE_BUSY.
 *                              → { restored_from, pre_restore_backup, pruned, counts, … } (복원 전 자동 백업을 먼저 만듭니다)
 *  POST   /drill               → 복원 리허설 결과 (샘플 데이터 · 임시 메모리 DB, 운영 DB 는 그대로)
 * 파일 이름은 백업 폴더 안의 [A-Za-z0-9._-]+.json 만 허용합니다(경로 조작 차단).
 */
import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import { BACKUP_MAX_UPLOAD_BYTES, BACKUP_NOTE_MAX, RESTORE_CONFIRM_WORD, isRestoreConfirmed } from '../../shared/backup.js'
import { optionalText } from '../../shared/schemas.js'
import type { AppContext } from '../context.js'
import { AppError, badRequest, readJson, validate } from '../http.js'
import {
  backupOverview,
  createBackup,
  deleteBackup,
  previewBackup,
  readBackupFile,
  restoreBackup,
  runDrill,
  type BackupSource,
} from '../services/backup.js'

const createSchema = z.object({
  note: optionalText('메모', BACKUP_NOTE_MAX),
})

const nameField = z.string({ error: '복원할 백업을 골라 주세요.' }).trim().min(1, '복원할 백업을 골라 주세요.')

const confirmSchema = z.object({
  confirm: z.preprocess(
    // 앞뒤 공백·자모가 나뉜 한글(NFD)은 같은 글자로 봅니다.
    (v) => (isRestoreConfirmed(v) ? RESTORE_CONFIRM_WORD : v),
    z.literal(RESTORE_CONFIRM_WORD, { error: `복원하려면 확인란에 '${RESTORE_CONFIRM_WORD}'을 정확히 입력해 주세요.` }),
  ),
  expected_checksum: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z
      .string({ error: '미리 보기 정보가 올바르지 않아요. 미리 보기를 다시 열어 주세요.' })
      .trim()
      .regex(/^[0-9a-f]{64}$/i, '미리 보기 정보가 올바르지 않아요. 미리 보기를 다시 열어 주세요.')
      .optional(),
  ),
})

const previewJsonSchema = z.object({ name: nameField })
const restoreJsonSchema = z.object({ name: nameField }).extend(confirmSchema.shape)

type RestoreRequest = { source: BackupSource; expectedChecksum: string | null }

function tooLarge(): AppError {
  return new AppError(
    413,
    'FILE_TOO_LARGE',
    `백업 파일이 너무 커요. 화면에서는 ${BACKUP_MAX_UPLOAD_BYTES / 1024 / 1024}MB 이하의 파일만 올릴 수 있어요. 더 큰 파일은 서버에서 CLI(npm run restore -- <파일> --yes)로 복원해 주세요.`,
  )
}

/** multipart 경계·필드 몫으로 여유를 조금 두고, 파일 크기는 아래에서 정확히 다시 봅니다. */
const uploadLimit = bodyLimit({
  maxSize: BACKUP_MAX_UPLOAD_BYTES + 512 * 1024,
  onError: () => {
    throw tooLarge()
  },
})

/** 올린 파일(multipart "file") 또는 목록의 파일 이름(JSON {name}) 을 읽습니다. */
async function readSource(c: Context, withConfirm: boolean): Promise<RestoreRequest> {
  const contentType = (c.req.header('content-type') ?? '').toLowerCase()
  if (contentType.includes('multipart/form-data')) {
    let body: Record<string, unknown>
    try {
      body = (await c.req.parseBody()) as Record<string, unknown>
    } catch {
      throw badRequest('INVALID_UPLOAD', '올린 파일을 읽지 못했어요. 백업 파일(.json)을 다시 골라 주세요.')
    }
    const file = body.file
    if (!(file instanceof File)) {
      throw new AppError(422, 'VALIDATION_ERROR', '복원할 백업 파일(.json)을 골라 주세요.', { file: '복원할 백업 파일(.json)을 골라 주세요.' })
    }
    if (file.size > BACKUP_MAX_UPLOAD_BYTES) throw tooLarge()
    const checked = withConfirm ? validate(confirmSchema, { confirm: body.confirm, expected_checksum: body.expected_checksum }) : null
    return {
      source: { type: 'upload', filename: file.name, bytes: new Uint8Array(await file.arrayBuffer()), origin: 'upload' },
      expectedChecksum: checked?.expected_checksum ?? null,
    }
  }
  if (withConfirm) {
    const { name, expected_checksum } = await readJson(c, restoreJsonSchema)
    return { source: { type: 'stored', name }, expectedChecksum: expected_checksum ?? null }
  }
  const { name } = await readJson(c, previewJsonSchema)
  return { source: { type: 'stored', name }, expectedChecksum: null }
}

export function backupRoutes(ctx: AppContext): Hono {
  const r = new Hono()

  r.get('/', (c) => c.json(backupOverview(ctx)))

  r.post('/', async (c) => {
    const { note } = await readJson(c, createSchema)
    return c.json(createBackup(ctx, { kind: 'manual', note, actor: '운영자', via: 'web' }), 201)
  })

  r.post('/preview', uploadLimit, async (c) => c.json(previewBackup(ctx, (await readSource(c, false)).source)))

  r.post('/restore', uploadLimit, async (c) => {
    const { source, expectedChecksum } = await readSource(c, true)
    return c.json(restoreBackup(ctx, source, '운영자', { via: 'web', expectedChecksum }))
  })

  r.post('/drill', async (c) => c.json(await runDrill(ctx)))

  r.get('/:name/download', (c) => {
    const name = c.req.param('name')
    const body = readBackupFile(ctx, name)
    return c.body(body, 200, {
      'content-type': 'application/json; charset=utf-8',
      'content-disposition': `attachment; filename="${name}"`,
      'cache-control': 'no-store',
    })
  })

  r.delete('/:name', (c) => {
    deleteBackup(ctx, c.req.param('name'), '운영자')
    return c.json({ ok: true })
  })

  return r
}
