/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import SearchPage from './page'

const findMany = vi.hoisted(() => vi.fn())

vi.mock('@/lib/bunnyDb', () => ({ getPostDb: async () => ({ post: { findMany } }) }))
vi.mock('@/lib/settings-cache', () => ({ getSettings: async () => ({ title: 'Example Blog' }) }))
vi.mock('@/components/SiteHeader', () => ({ SiteHeader: () => null }))
vi.mock('@/components/SiteFooter', () => ({ SiteFooter: () => null }))

const post = {
  id: 'one', title: 'The Search Story', slug: 'the-search-story',
  content: '<p>A useful article</p>', contentFormat: 'html',
  createdAt: new Date('2026-01-01'),
  author: { username: 'writer', firstName: null },
}

describe('search page', () => {
  it('shows matching article links for a submitted query', async () => {
    findMany.mockResolvedValue([post])
    const html = renderToStaticMarkup(await SearchPage({ searchParams: Promise.resolve({ q: 'Search' }) }))

    expect(html).toContain('The Search Story')
    expect(html).toContain('href="/post/the-search-story"')
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { published: true, OR: [
        { title: { contains: 'Search' } },
        { content: { contains: 'Search' } },
      ] },
    }))
  })
})
