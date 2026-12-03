/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

'use server'

import { prisma } from '@/lib/db'
import { hash } from 'bcryptjs'
import { createSession } from '@/lib/auth'
import { bunnyStorageSettings, checkBunnyStorage } from '@/lib/bunny-storage-settings'
import { revalidatePath, updateTag } from 'next/cache'

export interface SetupData {
  username: string
  password: string
  firstName?: string
  lastName?: string
  storageType: 'bunny' | 's3' | 'none'
  bunnyRegion?: string
  bunnyZoneName?: string
  bunnyApiKey?: string
  bunnyCdnUrl?: string
}

async function findOwner() {
  return prisma.user.findFirst({ where: { role: 'OWNER' }, select: { id: true } })
}

export async function checkSetupRequired() {
  try {
    return { needsSetup: !(await findOwner()) }
  } catch {
    return { needsSetup: true, error: 'Database not configured' }
  }
}

export async function testBunnyStorageConnection(region: string, zoneName: string, apiKey: string) {
  try {
    if (await findOwner()) return { success: false, error: 'Instance already set up' }
    return await checkBunnyStorage(region, zoneName, apiKey)
  } catch {
    return { success: false, error: 'Unable to check setup status' }
  }
}

export async function completeSetup(data: SetupData) {
  const { username, password, firstName, lastName, storageType } = data
  if (typeof username !== 'string' || !username.trim() || typeof password !== 'string' || password.length < 8) {
    return { error: 'Invalid username or password (min 8 chars)' }
  }
  if (storageType === 'bunny' && (!data.bunnyZoneName?.trim() || !data.bunnyApiKey?.trim())) {
    return { error: 'Zone name and API key are required for Bunny Storage' }
  }

  try {
    if (await findOwner()) return { error: 'Instance already set up' }

    const hashedPassword = await hash(password, 10)
    const storage = storageType === 'bunny' && data.bunnyZoneName
      ? bunnyStorageSettings({
        region: data.bunnyRegion,
        zoneName: data.bunnyZoneName,
        apiKey: data.bunnyApiKey,
        cdnUrl: data.bunnyCdnUrl,
      })
      : {}

    const user = await prisma.$transaction(async tx => {
      const owner = await tx.user.findFirst({ where: { role: 'OWNER' }, select: { id: true } })
      if (owner) return null

      const account = await tx.user.create({
        data: {
          username: username.trim(),
          password: hashedPassword,
          firstName: firstName || null,
          lastName: lastName || null,
          role: 'OWNER',
        },
      })
      await tx.siteSettings.upsert({
        where: { id: 'singleton' },
        update: storage,
        create: {
          id: 'singleton',
          title: 'ExploreCMS',
          headerTitle: 'Explore. Create. Inspire.',
          headerDescription: 'Welcome to my personal corner of the internet. Here I share technical deep-dives and pieces of my life story.',
          sidebarAbout: 'Discover articles on technology, creativity, and personal growth. Use the search or browse by tags to find what interests you.',
          navigationConfig: '[{"id":"latest","type":"latest","label":"Latest"},{"id":"featured","type":"featured","label":"Featured"}]',
          ...storage,
        },
      })
      return account
    })
    if (!user) return { error: 'Instance already set up' }

    updateTag('site-settings')
    revalidatePath('/', 'layout')

    // The account is committed even when the response cannot set a cookie.
    try {
      await createSession(user)
      return { success: true }
    } catch (error) {
      console.error('[Setup] Unable to start admin session:', error)
      return { success: true, signInRequired: true }
    }
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'P2002') {
      return { error: 'That username is already taken.' }
    }
    console.error('[Setup] Failed to complete setup:', error)
    return { error: 'Failed to complete setup. Please try again.' }
  }
}

export async function setupAdmin(formData: FormData) {
  return completeSetup({
    username: formData.get('username') as string,
    password: formData.get('password') as string,
    storageType: 'none',
  })
}
