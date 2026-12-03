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
  await expect(search.getByRole('link', { name: /CI E2E Test Post/ })).toBeVisible()
  await search.getByRole('textbox', { name: 'Search posts' }).press('Enter')

  await expect(page).toHaveURL('/search?q=CI%20E2E%20Test%20Post')
  await expect(page.getByRole('heading', { name: 'Search results' })).toBeVisible()
  await page.getByRole('link', { name: 'CI E2E Test Post' }).click()
  await expect(page).toHaveURL('/post/ci-e2e-test-post')
  await expect(page.getByRole('heading', { name: 'CI E2E Test Post', exact: true })).toBeVisible()
})

test('keyboard submission shows an empty results page for an unmatched query', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Open search' }).click()

  const search = page.getByRole('dialog', { name: 'Search posts' })
  const input = search.getByRole('textbox', { name: 'Search posts' })
  const query = 'no-such-ci-article'
  await input.fill(query)
  await input.press('Enter')

  await expect(page).toHaveURL(`/search?q=${query}`)
  await expect(page.getByText(`No posts found matching “${query}”.`)).toBeVisible()
})
