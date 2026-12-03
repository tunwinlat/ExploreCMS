/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createMigratedTestDb } from '../../../../tests/migrated-test-db'
import { GET } from './route'

vi.mock('@/lib/bunnyDb', () => ({ getPostDb: async () => fixture.db }))

let fixture: Awaited<ReturnType<typeof createMigratedTestDb>>

beforeAll(async () => {
  fixture = await createMigratedTestDb()
  const author = await fixture.db.user.create({
    data: { username: 'author', firstName: 'Alice', password: 'test' },
  })
  const paragraph = 'A practical tutorial on testing database-backed search for a blog. '
  await fixture.db.post.createMany({ data: [
    {
      title: 'Database tutorial', slug: 'html', authorId: author.id, published: true,
      content: `<p>${paragraph}</p>`.repeat(180),
      contentFormat: 'html',
    },
    {
      title: 'Markdown walkthrough', slug: 'markdown', authorId: author.id, published: true,
      content: `## Testing\n\n**${paragraph}**\n\n`.repeat(100),
      contentFormat: 'markdown',
    },
    {
      title: 'Unpublished tutorial', slug: 'draft', authorId: author.id, published: false,
      content: paragraph, contentFormat: 'html',
    },
  ] })
})

afterAll(async () => {
  await fixture?.close()
})

describe('GET /api/search', () => {
  it('returns compact, plain-text results without changing the default API response', async () => {
    const url = 'http://localhost/api/search?q=tutorial'
    const legacyResponse = await GET(new Request(url))
    const compactResponse = await GET(new Request(`${url}&format=compact`))
    expect(legacyResponse.status).toBe(200)
    expect(compactResponse.status).toBe(200)

    const legacyJson = await legacyResponse.text()
    const compactJson = await compactResponse.text()
    const legacy = JSON.parse(legacyJson)
    const compact = JSON.parse(compactJson)
    expect(legacy.query).toBe('tutorial')
    expect(compact.query).toBe(legacy.query)
    expect(compact.posts).toHaveLength(2)
    expect(compact.posts.map((post: { slug: string }) => post.slug).sort()).toEqual(['html', 'markdown'])
    for (const post of compact.posts) {
      expect(Object.keys(post).sort()).toEqual(['author', 'createdAt', 'excerpt', 'id', 'slug', 'title'])
      expect(post.author).toEqual({ username: 'author', firstName: 'Alice' })
      expect(post.excerpt).toContain('A practical tutorial')
      expect(post.excerpt).not.toMatch(/<p>|\*\*|##/)
      expect(post.excerpt.length).toBeLessThanOrEqual(153)
    }
    for (const post of legacy.posts) {
      expect(post.content.length).toBeGreaterThan(7_000)
      expect(post).toHaveProperty('tags')
      expect(post).toHaveProperty('views')
    }
    const legacyBytes = Buffer.byteLength(legacyJson)
    const compactBytes = Buffer.byteLength(compactJson)
    console.info(`Search fixture payload: ${legacyBytes} bytes default, ${compactBytes} bytes compact`)
    expect(compactBytes).toBeLessThan(legacyBytes / 10)
  })
})
