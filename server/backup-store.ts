/**
 * 백업 파일 저장소.
 * 로컬·테스트는 디스크(BACKUP_DIR). Vercel 처럼 디스크가 지워지는 환경에서는
 * DATABASE_URL 이 있을 때 Postgres `backup_objects` 테이블에 둡니다.
 */
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Config } from './config.js'
import type { Sql } from './db.js'

export interface BackupFileInfo {
  name: string
  size: number
  mtimeMs: number
}

export interface BackupStore {
  /** 화면에 보여 줄 위치. 파일 저장소는 절대 경로, DB 저장소는 테이블 설명입니다. */
  label(): string
  list(): BackupFileInfo[]
  exists(name: string): boolean
  stat(name: string): BackupFileInfo | null
  read(name: string): string
  readEdges(name: string, headBytes: number, tailBytes: number): { head: string; tail: string }
  write(name: string, body: string): number
  remove(name: string): void
}

const stores = new WeakMap<Config, BackupStore>()

export function attachBackupStore(config: Config, store: BackupStore): void {
  stores.set(config, store)
}

export function backupStore(config: Config): BackupStore {
  return stores.get(config) ?? fileBackupStore(config.backupDir)
}

export function fileBackupStore(dir: string): BackupStore {
  const root = resolve(dir)
  return {
    label: () => root,
    list() {
      let names: string[]
      try {
        names = readdirSync(root)
      } catch {
        return []
      }
      const out: BackupFileInfo[] = []
      for (const name of names) {
        try {
          const st = statSync(join(root, name))
          if (st.isFile()) out.push({ name, size: st.size, mtimeMs: st.mtimeMs })
        } catch {
          /* 읽는 사이 지워진 파일 */
        }
      }
      return out
    },
    exists(name) {
      return existsSync(join(root, name))
    },
    stat(name) {
      try {
        const st = statSync(join(root, name))
        if (!st.isFile()) return null
        return { name, size: st.size, mtimeMs: st.mtimeMs }
      } catch {
        return null
      }
    },
    read(name) {
      return readFileSync(join(root, name), 'utf8')
    },
    readEdges(name, headBytes, tailBytes) {
      const path = join(root, name)
      const size = statSync(path).size
      const fd = openSync(path, 'r')
      try {
        const headLen = Math.min(size, headBytes)
        const headBuf = Buffer.alloc(headLen)
        const n = readSync(fd, headBuf, 0, headLen, 0)
        const tailLen = Math.min(size, tailBytes)
        const tailBuf = Buffer.alloc(tailLen)
        const t = readSync(fd, tailBuf, 0, tailLen, Math.max(0, size - tailLen))
        return { head: headBuf.subarray(0, n).toString('utf8'), tail: tailBuf.subarray(0, t).toString('utf8') }
      } finally {
        closeSync(fd)
      }
    },
    write(name, body) {
      mkdirSync(root, { recursive: true })
      const path = join(root, name)
      const tmp = `${path}.${process.pid}.tmp`
      try {
        writeFileSync(tmp, body, { encoding: 'utf8', flag: 'wx' })
        renameSync(tmp, path)
      } catch (err) {
        try {
          rmSync(tmp, { force: true })
        } catch {
          /* 임시 파일 정리 실패는 무시 */
        }
        throw err
      }
      return Buffer.byteLength(body, 'utf8')
    },
    remove(name) {
      unlinkSync(join(root, name))
    },
  }
}

export function pgBackupStore(db: Sql, label = 'PostgreSQL backup_objects 테이블'): BackupStore {
  const rowOf = (name: string, bytes: number, updatedAt: string): BackupFileInfo => ({
    name,
    size: Number(bytes) || 0,
    mtimeMs: Date.parse(updatedAt) || 0,
  })
  return {
    label: () => label,
    list() {
      return db
        .all<{ name: string; bytes: number; updated_at: string }>('SELECT name, bytes, updated_at FROM backup_objects')
        .map((r) => rowOf(r.name, r.bytes, r.updated_at))
    },
    exists(name) {
      return !!db.get('SELECT 1 AS x FROM backup_objects WHERE name = ?', [name])
    },
    stat(name) {
      const row = db.get<{ name: string; bytes: number; updated_at: string }>('SELECT name, bytes, updated_at FROM backup_objects WHERE name = ?', [name])
      return row ? rowOf(row.name, row.bytes, row.updated_at) : null
    },
    read(name) {
      const row = db.get<{ body: string }>('SELECT body FROM backup_objects WHERE name = ?', [name])
      if (!row) {
        const err = new Error('ENOENT')
        ;(err as { code?: string }).code = 'ENOENT'
        throw err
      }
      return row.body
    },
    readEdges(name, headBytes, tailBytes) {
      const body = this.read(name)
      const buf = Buffer.from(body, 'utf8')
      return {
        head: buf.subarray(0, Math.min(buf.length, headBytes)).toString('utf8'),
        tail: buf.subarray(Math.max(0, buf.length - tailBytes)).toString('utf8'),
      }
    },
    write(name, body) {
      const bytes = Buffer.byteLength(body, 'utf8')
      db.run(
        `INSERT INTO backup_objects (name, body, bytes, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT (name) DO UPDATE SET body = EXCLUDED.body, bytes = EXCLUDED.bytes, updated_at = EXCLUDED.updated_at`,
        [name, body, bytes, new Date().toISOString()],
      )
      return bytes
    },
    remove(name) {
      db.run('DELETE FROM backup_objects WHERE name = ?', [name])
    },
  }
}
