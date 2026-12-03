/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { test, expect } from '@playwright/test'

test('submitting a search opens matching article results', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Open search' }).click()

  const search = page.getByRole('dialog', { name: 'Search posts' })
  await search.getByRole('textbox', { name: 'Search posts' }).fill('CI E2E Test Post')
  await search.getByRole('textbox', { name: 'Search posts' }).press('Enter')

  await expect(page).toHaveURL('/search?q=CI%20E2E%20Test%20Post')
  await expect(page.getByRole('heading', { name: 'Search results' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'CI E2E Test Post' })).toHaveAttribute('href', '/post/ci-e2e-test-post')
})
