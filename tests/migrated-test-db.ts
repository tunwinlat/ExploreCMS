/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { createClient } from '@libsql/client'
import { PrismaLibSql } from '@prisma/adapter-libsql'
import { PrismaClient } from '@prisma/client'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export async function createMigratedTestDb() {
  const dir = await mkdtemp(join(tmpdir(), 'explorecms-test-'))
  const file = join(dir, 'test.db')
  const url = `file:${file}`
  const sqlite = new DatabaseSync(file, { enableDoubleQuotedStringLiterals: true })
  try {
    const path = 'prisma/migrations'
    const migrations = await readdir(path, { withFileTypes: true })
    for (const name of migrations.filter(entry => entry.isDirectory()).map(entry => entry.name).sort()) {
      sqlite.exec(await readFile(join(path, name, 'migration.sql'), 'utf8'))
    }
  } catch (error) {
    sqlite.close()
    await rm(dir, { recursive: true, force: true })
    throw error
  }
  sqlite.close()
  const sql = createClient({ url })
  const db = new PrismaClient({ adapter: new PrismaLibSql({ url }) })
  return {
    db,
    sql,
    async close() {
      await db.$disconnect()
      sql.close()
      await rm(dir, { recursive: true, force: true })
    },
  }
}
