/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import type { Metadata } from 'next'
import Link from 'next/link'
import { SiteHeader } from '@/components/SiteHeader'
import { SiteFooter } from '@/components/SiteFooter'
import { PageHero } from '@/components/PageHero'
import { getPostDb } from '@/lib/bunnyDb'
import { getSettings } from '@/lib/settings-cache'
import { parseComponentConfig, COMPONENTS } from '@/lib/components-config'
import { getExcerpt } from '@/lib/renderContent'
import { buildPageMetadata } from '@/lib/seo'
import './search.css'

interface SearchPageProps {
  searchParams: Promise<{ q?: string }>
}

export async function generateMetadata(): Promise<Metadata> {
  const settings = await getSettings()
  return buildPageMetadata({ title: 'Search', path: '/search' }, settings)
}

export default async function SearchPage({ searchParams }: SearchPageProps) {
  const { q } = await searchParams
  const query = typeof q === 'string' ? q.trim() : ''
  const settings = await getSettings()
  const { enabledComponents, defaultComponent } = parseComponentConfig(settings)
  const enabledMeta = COMPONENTS.filter(component => enabledComponents.includes(component.id))

  const posts = query.length >= 2 && query.length <= 200
    ? await (await getPostDb()).post.findMany({
        where: {
          published: true,
          OR: [
            { title: { contains: query } },
            { content: { contains: query } },
          ],
        },
        take: 20,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          title: true,
          slug: true,
          content: true,
          contentFormat: true,
          createdAt: true,
          author: { select: { username: true, firstName: true } },
        },
      })
    : []

  return (
    <div className="main-content fade-in-up search-page">
      <SiteHeader
        title={settings?.title || 'ExploreCMS'}
        enabledComponents={enabledMeta}
        defaultComponent={defaultComponent}
      />
      <PageHero eyebrow="Search" title="Search results" description={query ? `Results for “${query}”` : 'Find an article by title or content.'} />
      <main className="container search-page-results">
        {!query ? (
          <p className="empty-state">Enter a search term to find articles.</p>
        ) : query.length < 2 ? (
          <p className="empty-state">Enter at least 2 characters to search.</p>
        ) : query.length > 200 ? (
          <p className="empty-state">Search terms must be 200 characters or fewer.</p>
        ) : posts.length === 0 ? (
          <p className="empty-state">No posts found matching “{query}”.</p>
        ) : (
          <div className="search-page-list">
            <p className="meta">{posts.length} result{posts.length === 1 ? '' : 's'} found</p>
            {posts.map(post => (
              <article className="card search-page-card" key={post.id}>
                <h2><Link href={`/post/${post.slug}`}>{post.title}</Link></h2>
                <p>{getExcerpt(post.content, post.contentFormat, 200)}</p>
                <p className="meta">{post.author.firstName || post.author.username} · {post.createdAt.toLocaleDateString()}</p>
              </article>
            ))}
          </div>
        )}
      </main>
      <SiteFooter title={settings?.title} footerText={settings?.footerText} />
    </div>
  )
}
