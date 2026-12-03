/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMigratedTestDb } from '../../../tests/migrated-test-db'
import { decrypt } from '@/lib/crypto'
import { createSession } from '@/lib/auth'
import { completeSetup } from './actions'

vi.mock('@/lib/db', () => ({ get prisma() { return fixture.db } }))
vi.mock('@/lib/auth', () => ({ createSession: vi.fn() }))
vi.mock('next/cache', () => ({ updateTag: vi.fn(), revalidatePath: vi.fn() }))

let fixture: Awaited<ReturnType<typeof createMigratedTestDb>>
const setup = {
  username: 'first-owner',
  password: 'test-password',
  storageType: 'bunny' as const,
  bunnyZoneName: 'media',
  bunnyApiKey: 'test-storage-credential',
}

beforeEach(async () => {
  fixture = await createMigratedTestDb()
  vi.stubEnv('ENCRYPTION_KEY', 'test-encryption-key')
  vi.resetAllMocks()
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await fixture?.close()
})

describe('completeSetup', () => {
  it('commits one owner with defaults and encrypted storage settings', async () => {
    expect(await completeSetup(setup)).toEqual({ success: true })
    const settings = await fixture.db.siteSettings.findUniqueOrThrow({ where: { id: 'singleton' } })
    expect(settings).toMatchObject({ title: 'ExploreCMS', bunnyStorageEnabled: true, bunnyStorageZoneName: 'media' })
    expect(settings.bunnyStorageApiKey).toMatch(/^enc:/)
    expect(decrypt(settings.bunnyStorageApiKey)).toBe(setup.bunnyApiKey)
    expect(createSession).toHaveBeenCalledOnce()
    expect(await completeSetup({ ...setup, username: 'second-owner' })).toEqual({ error: 'Instance already set up' })
    expect(await fixture.db.user.count({ where: { role: 'OWNER' } })).toBe(1)
  })

  it('rolls back an interrupted settings write and supports retry', async () => {
    await fixture.sql.execute(`CREATE TRIGGER interrupt_setup BEFORE INSERT ON SiteSettings
      BEGIN SELECT RAISE(ABORT, 'test interruption'); END`)
    expect(await completeSetup(setup)).toHaveProperty('error')
    expect(await fixture.db.user.count()).toBe(0)
    expect(await fixture.db.siteSettings.count()).toBe(0)
    expect(createSession).not.toHaveBeenCalled()

    await fixture.sql.execute('DROP TRIGGER interrupt_setup')
    expect(await completeSetup(setup)).toEqual({ success: true })
  })

  it('directs the owner to sign in if the committed setup could not create a session', async () => {
    vi.mocked(createSession).mockRejectedValueOnce(new Error('cookie unavailable'))
    expect(await completeSetup({ ...setup, storageType: 'none' })).toEqual({
      success: true, signInRequired: true,
    })
    expect(await fixture.db.user.count({ where: { role: 'OWNER' } })).toBe(1)
    expect(await fixture.db.siteSettings.count()).toBe(1)
  })
})
