/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import type { Client } from '@libsql/client'

// Mock createClient so runSchemaMigrations (which only runs for remote
// libsql:// URLs) executes against a real temporary file database instead.
vi.mock('@libsql/client', async importOriginal => {
  const original = await importOriginal<typeof import('@libsql/client')>()
  return { ...original, createClient: vi.fn() }
})

import { createClient } from '@libsql/client'
import { ensureMigrations, initializeDatabase, runSchemaMigrations } from './db-init'

const mockCreateClient = createClient as unknown as ReturnType<typeof vi.fn>

type CreateClient = typeof import('@libsql/client').createClient

describe('runSchemaMigrations (production auto-migration)', () => {
  let dir: string
  let db: Client
  let realCreateClient: CreateClient
  const OLD_ENV = process.env

  beforeEach(async () => {
    vi.clearAllMocks()
    // vi.importActual bypasses the module mock so we get the real driver
    realCreateClient = (await vi.importActual<typeof import('@libsql/client')>('@libsql/client')).createClient
    dir = mkdtempSync(join(tmpdir(), 'ecms-dbinit-'))
    db = realCreateClient({ url: `file:${join(dir, 'test.db')}` })
    vi.spyOn(db, 'close').mockImplementation(() => {})
    mockCreateClient.mockReturnValue(db)
    process.env = { ...OLD_ENV, DATABASE_URL: 'libsql://fake.turso.io' }
  })

  afterEach(() => {
    process.env = OLD_ENV
    vi.mocked(db.close).mockRestore()
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })

  const tableExists = async (name: string): Promise<boolean> => {
    const r = await db.execute({
      sql: "SELECT name FROM sqlite_master WHERE type='table' AND name=?",
      args: [name],
    })
    return r.rows.length > 0
  }

  const columnExists = async (table: string, column: string): Promise<boolean> => {
    const r = await db.execute(`PRAGMA table_info("${table}")`)
    return r.rows.some(row => (row as unknown as { name: string }).name === column)
  }

  const indexExists = async (name: string): Promise<boolean> => {
    const r = await db.execute({
      sql: "SELECT name FROM sqlite_master WHERE type='index' AND name=?",
      args: [name],
    })
    return r.rows.length > 0
  }

  it('does nothing when DATABASE_URL is not set', async () => {
    delete process.env.DATABASE_URL
    await runSchemaMigrations()
    expect(mockCreateClient).not.toHaveBeenCalled()
  })

  it('skips local file: databases (handled by prisma CLI in dev)', async () => {
    process.env.DATABASE_URL = 'file:./dev.db'
    await runSchemaMigrations()
    expect(mockCreateClient).not.toHaveBeenCalled()
  })

  // A historical deployment has all three core tables. Each test adds
  // whichever later artifacts are relevant to that upgrade scenario.
  async function fillBaseTables() {
    await db.executeMultiple(`
      CREATE TABLE IF NOT EXISTS "User" ("id" TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS "SiteSettings" ("id" TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS "Post" ("id" TEXT PRIMARY KEY, "createdAt" DATETIME);
    `)
  }

  it('applies migrations including idempotency on an old database', async () => {
    // Simulate a pre-existing production DB: base tables only, no ApiKey
    await db.execute(`CREATE TABLE "User" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "username" TEXT NOT NULL,
      "password" TEXT NOT NULL,
      "role" TEXT NOT NULL DEFAULT 'COLLABORATOR',
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL
    )`)
    await db.execute(`CREATE TABLE "SiteSettings" (
      "id" TEXT NOT NULL PRIMARY KEY DEFAULT 'singleton',
      "title" TEXT NOT NULL DEFAULT 'ExploreCMS',
      "updatedAt" DATETIME NOT NULL
    )`)
    await db.execute(`CREATE TABLE "Post" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "title" TEXT NOT NULL,
      "slug" TEXT NOT NULL,
      "content" TEXT NOT NULL,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL,
      "authorId" TEXT NOT NULL
    )`)

    await runSchemaMigrations()

    expect(await tableExists('ApiKey')).toBe(true)
    expect(await columnExists('SiteSettings', 'dynamicPattern')).toBe(true)
    expect(await columnExists('Post', 'contentFormat')).toBe(true)
    expect(await tableExists('Project')).toBe(true)
    expect(await tableExists('PhotoAlbum')).toBe(true)
    expect(await tableExists('PostIdempotencyKey')).toBe(true)
    expect(await tableExists('BackgroundJobLock')).toBe(true)
    expect(await columnExists('SiteSettings', 'seoLlmsTxtEnabled')).toBe(true)
    expect(await columnExists('Post', 'seoNoIndex')).toBe(true)
    expect(await columnExists('Post', 'craftDocumentId')).toBe(true)
    expect(await columnExists('SiteSettings', 'craftApiToken')).toBe(true)
    expect(await indexExists('Post_published_createdAt_idx')).toBe(true)
    expect(await indexExists('Post_translationGroupId_published_idx')).toBe(true)
  }, 10_000)

  it('does not short-circuit when the DB has an older artifact but lacks the newest tables', async () => {
    // Regression guard: the fast-path probe must check the NEWEST migration
    // artifact. Simulate a DB that has dynamicPattern (old probe) but no ApiKey.
    await db.execute(`CREATE TABLE "User" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "username" TEXT NOT NULL,
      "password" TEXT NOT NULL,
      "role" TEXT NOT NULL DEFAULT 'COLLABORATOR',
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL
    )`)
    await db.execute(`CREATE TABLE "SiteSettings" (
      "id" TEXT NOT NULL PRIMARY KEY DEFAULT 'singleton',
      "dynamicPattern" BOOLEAN NOT NULL DEFAULT true,
      "updatedAt" DATETIME NOT NULL
    )`)

    await fillBaseTables()
    await runSchemaMigrations()

    expect(await tableExists('ApiKey')).toBe(true)
    expect(await tableExists('PostIdempotencyKey')).toBe(true)
    expect(await tableExists('BackgroundJobLock')).toBe(true)
  })

  it('does not short-circuit after a partial newest migration', async () => {
    await db.execute(`CREATE TABLE "PostIdempotencyKey" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "authorId" TEXT NOT NULL,
      "keyHash" TEXT NOT NULL,
      "requestHash" TEXT NOT NULL,
      "postId" TEXT NOT NULL,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`)

    await fillBaseTables()
    await runSchemaMigrations()

    expect(await tableExists('BackgroundJobLock')).toBe(true)
  })

  it('does not short-circuit when the DB has v9 tables but lacks the newest SEO columns', async () => {
    // Regression guard: the fast-path probe must check the NEWEST migration
    // artifact. Simulate a DB fully migrated up to v9 (idempotency + lease
    // tables) but missing the v10 SEO columns.
    await db.execute(`CREATE TABLE "SiteSettings" (
      "id" TEXT NOT NULL PRIMARY KEY DEFAULT 'singleton',
      "title" TEXT NOT NULL DEFAULT 'ExploreCMS',
      "updatedAt" DATETIME NOT NULL
    )`)
    await db.execute(`CREATE TABLE "Post" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "title" TEXT NOT NULL,
      "slug" TEXT NOT NULL,
      "content" TEXT NOT NULL,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL,
      "authorId" TEXT NOT NULL
    )`)
    await db.execute(`CREATE TABLE "PostIdempotencyKey" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "authorId" TEXT NOT NULL,
      "keyHash" TEXT NOT NULL,
      "requestHash" TEXT NOT NULL,
      "postId" TEXT NOT NULL,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`)
    await db.execute(`CREATE TABLE "BackgroundJobLock" (
      "name" TEXT NOT NULL PRIMARY KEY,
      "ownerToken" TEXT NOT NULL,
      "leaseUntil" DATETIME NOT NULL,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL
    )`)

    await fillBaseTables()
    await runSchemaMigrations()

    expect(await columnExists('SiteSettings', 'seoLlmsTxtEnabled')).toBe(true)
    expect(await columnExists('Post', 'seoNoIndex')).toBe(true)
  })

  it('preserves content while keeping legacy columns inert for rolling deployments', async () => {
    await db.execute(`CREATE TABLE "SiteSettings" (
      "id" TEXT NOT NULL PRIMARY KEY DEFAULT 'singleton',
      "title" TEXT NOT NULL DEFAULT 'ExploreCMS',
      "craftApiToken" TEXT,
      "craftEnabled" BOOLEAN NOT NULL DEFAULT false,
      "updatedAt" DATETIME NOT NULL
    )`)
    await db.execute(`CREATE TABLE "Post" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "title" TEXT NOT NULL,
      "slug" TEXT NOT NULL,
      "content" TEXT NOT NULL,
      "craftDocumentId" TEXT,
      "craftLastModifiedAt" TEXT,
      "craftUnlinked" BOOLEAN NOT NULL DEFAULT false,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL,
      "authorId" TEXT NOT NULL
    )`)
    await db.execute(`CREATE TABLE "BackgroundJobLock" (
      "name" TEXT NOT NULL PRIMARY KEY,
      "ownerToken" TEXT NOT NULL,
      "leaseUntil" DATETIME NOT NULL,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL
    )`)
    await db.execute(`INSERT INTO "SiteSettings" (id, title, craftApiToken, craftEnabled, updatedAt)
      VALUES ('singleton', 'My Site', 'enc:legacy-token', true, '2026-01-01')`)
    await db.execute(`INSERT INTO "Post" (id, title, slug, content, craftDocumentId, createdAt, updatedAt, authorId)
      VALUES ('p1', 'Kept post', 'kept-post', '# Content stays', 'craft-doc-1', '2026-01-01', '2026-01-01', 'u1')`)

    await fillBaseTables()
    await runSchemaMigrations()

    expect(await columnExists('Post', 'craftDocumentId')).toBe(true)
    expect(await columnExists('SiteSettings', 'craftApiToken')).toBe(true)
    expect(await tableExists('BackgroundJobLock')).toBe(true)
    const post = await db.execute({ sql: `SELECT title, content, craftDocumentId FROM "Post" WHERE id = 'p1'`, args: [] })
    expect(post.rows[0]).toMatchObject({ title: 'Kept post', content: '# Content stays', craftDocumentId: 'craft-doc-1' })
    const settings = await db.execute({ sql: `SELECT title, craftApiToken FROM "SiteSettings" WHERE id = 'singleton'`, args: [] })
    expect(settings.rows[0]).toMatchObject({ title: 'My Site', craftApiToken: 'enc:legacy-token' })
  })

  it('is idempotent — running twice succeeds and preserves data', async () => {
    await db.execute(`CREATE TABLE "User" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "username" TEXT NOT NULL,
      "password" TEXT NOT NULL,
      "role" TEXT NOT NULL DEFAULT 'COLLABORATOR',
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL
    )`)

    await fillBaseTables()
    await runSchemaMigrations()
    await db.execute({
      sql: `INSERT INTO "User" (id, username, password, role, createdAt, updatedAt)
            VALUES ('u1', 'owner', 'x', 'OWNER', '2026-01-01', '2026-01-01')`,
      args: [],
    })
    await db.execute({
      sql: `INSERT INTO "ApiKey" (id, name, keyHash, prefix, permissions, createdById, createdAt, updatedAt)
            VALUES ('k1', 'test', 'hash', 'ecms_test', '["*"]', 'u1', '2026-01-01', '2026-01-01')`,
      args: [],
    })

    // Second run must not fail or wipe data
    await runSchemaMigrations()

    const r = await db.execute({ sql: 'SELECT COUNT(*) c FROM "ApiKey"', args: [] })
    expect(Number(r.rows[0].c)).toBe(1)
  })

  it('returns early when the schema is already up to date', async () => {
    await db.execute(`CREATE TABLE "User" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "username" TEXT NOT NULL,
      "password" TEXT NOT NULL,
      "role" TEXT NOT NULL DEFAULT 'COLLABORATOR',
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL
    )`)
    await fillBaseTables()
    await runSchemaMigrations()
    expect(await tableExists('ApiKey')).toBe(true)
    expect(await tableExists('PostIdempotencyKey')).toBe(true)
    expect(await tableExists('BackgroundJobLock')).toBe(true)

    // Track subsequent statements: the fast path should use one consolidated
    // probe and no DDL, even on serverless cold starts.
    const statements: string[] = []
    const spy = vi.spyOn(db, 'execute').mockImplementation(async (stmt) => {
      statements.push(typeof stmt === 'string' ? stmt : stmt.sql)
      return { columns: [], columnTypes: [], rows: [], rowsAffected: 0, lastInsertRowid: undefined, toJSON: () => ({}) }
    })

    await runSchemaMigrations()

    expect(statements).toHaveLength(1)
    expect(statements[0]).toContain('PostIdempotencyKey')
    expect(statements[0]).toContain('seoLlmsTxtEnabled')
    expect(statements[0]).toContain('seoNoIndex')
    expect(statements[0]).toContain('craftDocumentId')
    expect(statements[0]).toContain('craftServerUrl')
    expect(statements[0]).toContain('BackgroundJobLock')
    expect(statements[0]).toContain('Post_published_createdAt_idx')
    spy.mockRestore()
  })

  it('installs only the newest indexes as a batch on an otherwise current schema', async () => {
    await initializeDatabase()
    await db.execute('DROP INDEX "Post_published_createdAt_idx"')

    const executeSpy = vi.spyOn(db, 'execute')
    const batchSpy = vi.spyOn(db, 'batch')
    await runSchemaMigrations()

    expect(executeSpy).toHaveBeenCalledTimes(2)
    expect(batchSpy).toHaveBeenCalledTimes(1)
    expect(await indexExists('Post_published_createdAt_idx')).toBe(true)
    executeSpy.mockRestore()
    batchSpy.mockRestore()
  }, 10_000)

  it('logs unexpected hosted errors and retries a shared attempt on the next request', async () => {
    await initializeDatabase()
    const executeSpy = vi.spyOn(db, 'execute').mockRejectedValueOnce(new Error('connection unavailable'))
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const attempt = ensureMigrations()
      expect(ensureMigrations()).toBe(attempt)
      await attempt
      expect(errorSpy).toHaveBeenCalledWith('[DB Migrate] Schema migration failed:', expect.any(Error))

      await ensureMigrations()
      expect(executeSpy).toHaveBeenCalledTimes(2)
    } finally {
      executeSpy.mockRestore()
      errorSpy.mockRestore()
    }
  })

  it('initializes an early hosted schema before creating indexes on new columns', async () => {
    await db.executeMultiple(readFileSync('prisma/migrations/20260315020152_init/migration.sql', 'utf8'))
    expect(await initializeDatabase()).toEqual({ success: true })
    expect(await columnExists('Post', 'translationGroupId')).toBe(true)
    expect(await indexExists('Post_translationGroupId_published_idx')).toBe(true)
  })

  it('includes the newest tables in fresh remote database initialization', async () => {
    const result = await initializeDatabase()

    expect(result.success).toBe(true)
    expect(await tableExists('PostIdempotencyKey')).toBe(true)
    expect(await tableExists('BackgroundJobLock')).toBe(true)
    expect(await columnExists('SiteSettings', 'seoLlmsTxtEnabled')).toBe(true)
    expect(await columnExists('Post', 'seoNoIndex')).toBe(true)
    expect(await columnExists('Post', 'craftDocumentId')).toBe(true)
    expect(await columnExists('SiteSettings', 'craftApiToken')).toBe(true)
    expect(await indexExists('Post_published_createdAt_idx')).toBe(true)
    expect(await indexExists('Photo_albumId_order_idx')).toBe(true)
  })
})
