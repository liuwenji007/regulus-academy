import { mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'

export type SqlValue = string | number | null

export class AcademyDb {
  readonly sql: DatabaseSync

  constructor(file: string) {
    mkdirSync(dirname(file), { recursive: true })
    this.sql = new DatabaseSync(file)
    this.sql.exec('PRAGMA foreign_keys = ON')
    const schema = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'schema.sql'), 'utf8')
    this.sql.exec(schema)
    this.ensureColumn('domain_build_jobs', 'job_kind', "TEXT NOT NULL DEFAULT 'build'")
    this.ensureColumn('domain_build_jobs', 'domain_id', "TEXT NOT NULL DEFAULT ''")
    this.ensureColumn('domains', 'tree_version', 'INTEGER NOT NULL DEFAULT 1')
    this.ensureColumn('knowledge_gaps', 'matched_domain_id', "TEXT NOT NULL DEFAULT ''")
    this.ensureColumn('knowledge_gaps', 'matched_node_key', "TEXT NOT NULL DEFAULT ''")
  }

  private ensureColumn(table: string, column: string, definition: string): void {
    const rows = this.sql.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]
    if (rows.some((row) => row.name === column)) return
    this.sql.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`)
  }

  run(sql: string, params: SqlValue[] = []): void {
    this.sql.prepare(sql).run(...params)
  }

  get<T>(sql: string, params: SqlValue[] = []): T | undefined {
    return this.sql.prepare(sql).get(...params) as T | undefined
  }

  all<T>(sql: string, params: SqlValue[] = []): T[] {
    return this.sql.prepare(sql).all(...params) as T[]
  }

  close(): void {
    this.sql.close()
  }
}

export function nowIso(): string {
  return new Date().toISOString()
}
