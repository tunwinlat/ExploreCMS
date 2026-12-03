/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { expect, test } from '@playwright/test'
import { createClient } from '@libsql/client'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'

const username = 'ci-setup-owner'

test.afterEach(async () => {
  const db = createClient({ url: `file:${join(process.cwd(), 'prisma', 'ci.db')}` })
  try {
    await db.execute({ sql: 'DELETE FROM "User" WHERE username = ?', args: [username] })
  } finally {
    db.close()
  }
})

test('first-run setup signs in the owner and admin routes recognize the session', async ({ page }) => {
  const password = randomUUID()
  await page.goto('/admin/dashboard')
  await expect(page).toHaveURL('/setup')
  await page.getByRole('button', { name: /Get Started/ }).click()
  await page.getByPlaceholder('admin', { exact: true }).fill(username)
  const passwordFields = page.locator('input[type=password]')
  await passwordFields.nth(0).fill(password)
  await passwordFields.nth(1).fill(password)
  await page.getByRole('button', { name: /Continue/ }).click()
  await page.getByRole('button', { name: /Skip for now/ }).click()
  await page.getByRole('button', { name: /Continue/ }).click()
  await page.getByRole('button', { name: /Complete Setup/ }).click()
  await expect(page).toHaveURL('/admin/dashboard')

  await page.goto('/admin/login')
  await expect(page).toHaveURL('/admin/dashboard')
  await page.getByRole('button', { name: 'Sign Out' }).click()
  await expect(page).toHaveURL('/admin/login')
  await page.getByLabel('Username').fill(username)
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Sign In' }).click()
  await expect(page).toHaveURL('/admin/dashboard')
})
