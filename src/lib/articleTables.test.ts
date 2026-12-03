import { describe, expect, it } from 'vitest'
import { formatArticleTables } from './articleTables'
import { renderPostContent } from './renderContent'

describe('article comparison tables', () => {
  it('uses the sanitized Markdown headers as plain text labels', async () => {
    const html = await renderPostContent(
      '| Question | **Sync** &amp; support | &lt;Event&gt; |\n|---|---|---|\n| Status | [Monitoring](/status) | Pending |',
      'markdown',
    )
    const result = formatArticleTables(html)
    expect(result).toContain('data-comparison')
    expect(result).toContain('aria-hidden="true">Sync &amp; support</span>')
    expect(result).toContain('aria-hidden="true">&lt;Event&gt;</span>')
    expect(result).toContain('<a href="/status">Monitoring</a>')
  })

  it('keeps merged cells in a scrollable table', () => {
    const html = '<table><thead><tr><th>Question</th><th>A</th><th>B</th></tr></thead><tbody><tr><td>Fix?</td><td colspan="2">Pending</td></tr></tbody></table>'
    expect(formatArticleTables(html)).toBe('<div class="article-table">' + html + '</div>')
  })
})
