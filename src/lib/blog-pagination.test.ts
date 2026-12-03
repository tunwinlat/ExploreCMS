/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createMigratedTestDb } from '../../tests/migrated-test-db'
import { GET } from '@/app/api/posts/route'
import { getBlogPageData } from './blog-cache'

vi.mock('@/lib/db', () => ({ get prisma() { return fixture.db } }))
vi.mock('@/lib/bunnyDb', () => ({ getPostDb: async () => fixture.db }))
vi.mock('next/cache', () => ({ unstable_cache: (fn: unknown) => fn }))

let fixture: Awaited<ReturnType<typeof createMigratedTestDb>>

const primaryIds = Array.from({ length: 22 }, (_, i) => `post-${String(i).padStart(2, '0')}`).reverse()
const taggedIds = primaryIds.filter((_, i) => i !== 5 && i !== 9)
const ids = (posts: { id: string }[]) => posts.map(post => post.id)

beforeAll(async () => {
  fixture = await createMigratedTestDb()
  vi.stubEnv('DATABASE_URL', 'file:./test.db')
  const author = await fixture.db.user.create({ data: { username: 'author', password: 'test' } })
  await fixture.db.tag.create({ data: { name: 'Tech', slug: 'tech' } })
  const tagged = { tags: { connect: { slug: 'tech' } } }

  const createPost = (id: string, date: string, translationGroupId: string | null, hasTag: boolean) => (
    fixture.db.post.create({
      data: {
        id, slug: id, title: id, content: '', published: true, authorId: author.id,
        createdAt: new Date(date), translationGroupId, ...(hasTag ? tagged : {}),
      },
    })
  )
  for (const [i, id] of primaryIds.entries()) {
    const group = i % 3 === 0 ? id : i % 3 === 1 ? null : ''
    await createPost(id, '2026-01-01', group, taggedIds.includes(id))
  }
  // Translation variants outnumber both old candidate limits and sort before
  // the primary posts, including on a tag-filtered request.
  await Promise.all(Array.from({ length: 105 }, (_, i) => (
    createPost(`variant-${i}`, '2026-02-01', primaryIds[0], true)
  )))
  await createPost('post-13-translation', '2026-01-01', primaryIds[0], true)
})

afterAll(async () => {
  vi.unstubAllEnvs()
  await fixture?.close()
})

async function fetchPage(cursor?: string, tag?: string) {
  const params = new URLSearchParams()
  if (cursor) params.set('cursor', cursor)
  if (tag) params.set('tag', tag)
  const response = await GET(new Request(`http://localhost/api/posts?${params}`))
  expect(response.status).toBe(200)
  return response.json()
}

describe('primary post pagination', () => {
  it('starts on the blog page and follows API cursors without duplicates or gaps', async () => {
    const first = await getBlogPageData()
    expect(ids(first.latestPosts)).toEqual(primaryIds.slice(0, 9))
    expect(first.nextCursor).toBe(primaryIds[9])

    const second = await fetchPage(first.nextCursor)
    expect(ids(second.posts)).toEqual(primaryIds.slice(9, 18))
    const third = await fetchPage(second.nextCursor)
    expect(ids(third.posts)).toEqual(primaryIds.slice(18))
    expect(third.nextCursor).toBeUndefined()
  })

  it('applies the tag filter before the same stable cursor pagination', async () => {
    const first = await fetchPage(undefined, 'tech')
    expect(ids(first.posts)).toEqual(taggedIds.slice(0, 9))
    expect(first.nextCursor).toBe(taggedIds[9])

    const second = await fetchPage(first.nextCursor, 'tech')
    expect(ids(second.posts)).toEqual(taggedIds.slice(9, 18))
    const third = await fetchPage(second.nextCursor, 'tech')
    expect(ids(third.posts)).toEqual(taggedIds.slice(18))
    expect(third.nextCursor).toBeUndefined()
  })
})
