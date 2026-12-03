/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createClient } from '@libsql/client'

const dir = mkdtempSync(join(tmpdir(), 'explorecms-migrations-'))
const url = `file:${join(dir, 'upgrade.db')}`
const config = join(dir, 'prisma.config.ts')

function prisma(args, expectedError) {
  const result = spawnSync(process.execPath, [resolve('node_modules/prisma/build/index.js'), ...args], {
    encoding: 'utf8',
    env: { ...process.env, DATABASE_URL: url },
  })
  if (result.error) throw result.error
  const output = result.stdout + result.stderr
  if (expectedError) {
    assert.notEqual(result.status, 0, output)
    assert.match(output, expectedError)
  } else {
    assert.equal(result.status, 0, output)
  }
}

try {
  const migrations = join(dir, 'migrations')
  cpSync('prisma/migrations', migrations, { recursive: true })
  const laterMigrations = readdirSync(migrations, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && entry.name >= '20260720203945_add_seo_fields')
    .map(entry => entry.name)
  for (const name of laterMigrations) rmSync(join(migrations, name), { recursive: true })

  writeFileSync(config, `export default ${JSON.stringify({
    schema: resolve('prisma/schema.prisma'),
    migrations: { path: join(dir, 'migrations') },
    datasource: { url },
  })}\n`)

  prisma(['migrate', 'deploy', '--config', config])

  const db = createClient({ url })
  try {
    await db.execute(`INSERT INTO "SiteSettings" (id, title, updatedAt)
      VALUES ('pre-seo', 'Early settings', CURRENT_TIMESTAMP)`)
    for (const name of laterMigrations) {
      if (name === '20260803000000_add_profile') continue
      cpSync(join('prisma/migrations', name), join(migrations, name), { recursive: true })
    }
    writeFileSync(join(migrations, 'add_dynamic_pattern', 'migration.sql'),
      'ALTER TABLE "SiteSettings" ADD COLUMN "dynamicPattern" BOOLEAN DEFAULT true;\n')
    prisma(['migrate', 'deploy', '--config', config], /P3018[\s\S]*duplicate column name: dynamicPattern/)
    await db.execute(`INSERT INTO "SiteSettings" (id, title, dynamicPattern, updatedAt)
      VALUES ('singleton', 'Existing site', false, CURRENT_TIMESTAMP)`)
    prisma(['migrate', 'resolve', '--rolled-back', 'add_dynamic_pattern'])
    prisma(['migrate', 'deploy'])
    prisma(['migrate', 'status'])

    const settings = await db.execute('SELECT title, dynamicPattern FROM "SiteSettings" ORDER BY id')
    assert.deepEqual(settings.rows.map(row => [row.title, Number(row.dynamicPattern)]), [
      ['Early settings', 1], ['Existing site', 0],
    ])
    await db.execute('SELECT id FROM "Profile"')
    assert.equal((await db.execute('PRAGMA foreign_key_check')).rows.length, 0)
    console.log('Upgrade from the legacy failed migration preserved settings and applied the current schema.')
  } finally {
    db.close()
  }
} finally {
  rmSync(dir, { recursive: true, force: true })
}
