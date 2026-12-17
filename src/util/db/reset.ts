import { mkdir, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { max } from 'drizzle-orm'
import mysql, { type RowDataPacket } from 'mysql2/promise'
import { DEFAULT_STUDY_LANGUAGE } from '../config/constants'
import { db, pool } from './connection'
import { learningReset } from './schema'

// 되돌릴 때 쓸 SQL 파일을 두는 폴더. data/ 는 git 에 올라가지 않는다
const BACKUP_DIR = 'data/backups'
const BACKUP_FILE = /^reset-\d{8}T\d{9}Z\.sql$/

// 초기화할 때 비우는 테이블. 부모가 먼저라서 백업은 이 순서로 넣고, 지울 때는 거꾸로 지운다.
// 계정(user), 로그인(refresh_token, login_code), 알림 설정(notification_setting)은 남긴다.
// 학습 수준도 비워서 다음에 들어올 때 처음처럼 다시 고르게 한다
const RESET_TABLES = [
  'study_group',
  'group_member',
  'group_join_request',
  'group_integration',
  'document',
  'document_revision',
  'document_review',
  'document_comment',
  'document_bookmark',
  'friend',
  'notification',
  'exp_log',
  'submission',
  'lesson_progress',
  'user_language_level',
] as const

const INSERT_CHUNK = 200

type Cells = (string | null)[]

function insertSql(table: string, columns: string[], rows: Cells[]): string {
  const names = columns.map((name) => mysql.escapeId(name)).join(', ')
  let sql = ''
  for (let i = 0; i < rows.length; i += INSERT_CHUNK) {
    const values = rows.slice(i, i + INSERT_CHUNK).map((row) => `(${mysql.escape(row)})`)
    sql += `INSERT INTO ${mysql.escapeId(table)} (${names}) VALUES\n${values.join(',\n')};\n`
  }
  return sql
}

export const reset = {
  async counts(): Promise<Record<string, number>> {
    const parts = RESET_TABLES.map((t) => `(SELECT COUNT(*) FROM ${mysql.escapeId(t)}) AS ${t}`)
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT (SELECT COUNT(*) FROM user) AS user,
              (SELECT COALESCE(SUM(total_exp), 0) FROM user) AS total_exp, ${parts.join(', ')}`,
    )
    return Object.fromEntries(Object.entries(rows[0]).map(([key, value]) => [key, Number(value)]))
  },

  // 계정만 남기고 비운다. 백업 파일을 다 쓴 뒤에만 지우고, 중간에 실패하면 전부 취소한다
  async run(): Promise<string> {
    const conn = await pool.getConnection()
    try {
      await conn.query("SET time_zone = '+00:00'")
      await conn.beginTransaction()

      // 모든 값을 글자 그대로 읽는다. FOR UPDATE 로 백업한 뒤에 새로 들어오는 행도 막는다
      const read = async (sql: string) => {
        const [rows, fields] = await conn.query<RowDataPacket[][]>({
          sql: `${sql} FOR UPDATE`,
          rowsAsArray: true,
          typeCast: (field) => field.string(),
        })
        return { columns: fields.map((f) => f.name), rows: rows as unknown as Cells[] }
      }

      const accounts = await read(
        'SELECT id, total_exp, study_unit_id, study_language, study_level, onboarded_at FROM user',
      )
      let body = ''
      for (const table of RESET_TABLES) {
        const { columns, rows } = await read(`SELECT * FROM ${mysql.escapeId(table)}`)
        body += insertSql(table, columns, rows)
      }
      for (const [id, ...learning] of accounts.rows) {
        body += mysql.format(
          'UPDATE user SET total_exp = ?, study_unit_id = ?, study_language = ?, study_level = ?, onboarded_at = ?, updated_at = updated_at WHERE id = ?;\n',
          [...learning, id],
        )
      }

      const file = `reset-${new Date().toISOString().replace(/[-:.]/g, '')}.sql`
      await mkdir(BACKUP_DIR, { recursive: true, mode: 0o700 })
      await writeFile(
        join(BACKUP_DIR, file),
        `SET NAMES utf8mb4;\nSET time_zone = '+00:00';\nSTART TRANSACTION;\n${body}COMMIT;\n`,
        { mode: 0o600, flag: 'wx', flush: true },
      )

      for (const table of [...RESET_TABLES].reverse()) {
        await conn.query(`DELETE FROM ${mysql.escapeId(table)}`)
      }
      await conn.query(
        'UPDATE user SET total_exp = 0, study_unit_id = NULL, study_language = ?, study_level = NULL, onboarded_at = NULL, updated_at = updated_at',
        [DEFAULT_STUDY_LANGUAGE],
      )
      await conn.query('INSERT INTO learning_reset () VALUES ()')
      await conn.commit()
      return file
    } catch (error) {
      await conn.rollback().catch(() => {})
      throw error
    } finally {
      // 시간대를 바꾼 연결이라 풀에 돌려주지 않고 끊는다
      conn.destroy()
    }
  },

  // 마지막 초기화 번호. 한 번도 안 했으면 0
  async lastId(): Promise<number> {
    const [row] = await db.select({ id: max(learningReset.id) }).from(learningReset)
    return row.id ?? 0
  },

  // 최근 것이 위
  async backups(): Promise<string[]> {
    const files = await readdir(BACKUP_DIR).catch(() => [])
    return files
      .filter((name) => BACKUP_FILE.test(name))
      .sort()
      .reverse()
  },

  backupPath(name: string): string | null {
    return BACKUP_FILE.test(name) ? join(BACKUP_DIR, name) : null
  },
}
