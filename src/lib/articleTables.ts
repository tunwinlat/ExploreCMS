/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { defaultTreeAdapter as dom, parseFragment, serialize } from 'parse5'
import type { DefaultTreeAdapterTypes as Tree } from 'parse5'

function elements(parent: Tree.ParentNode) {
  return parent.childNodes.filter(dom.isElementNode)
}

function textContent(node: Tree.ChildNode): string {
  if (dom.isTextNode(node)) return node.value
  if (dom.isElementNode(node)) return node.childNodes.map(textContent).join('')
  return ''
}

// Only stack rectangular comparisons with a single, unambiguous header row.
function addComparisonLabels(table: Tree.Element, frame: Tree.Element) {
  const sections = elements(table)
  const head = sections.find(section => section.tagName === 'thead')
  if (!head || elements(head).length !== 1 || sections.some(section => section.tagName === 'tfoot')) return

  const headers = elements(elements(head)[0])
  const rows = sections.filter(section => section.tagName === 'tbody').flatMap(elements)
  const labels = headers.map(header => textContent(header).trim())
  if (headers.length !== 3 || !rows.length || labels.some(label => !label)) return
  if (!headers.every(header => header.tagName === 'th')) return

  const cellsByRow = rows.map(elements)
  if (cellsByRow.some(cells => cells.length !== headers.length)) return
  const cells = [...headers, ...cellsByRow.flat()]
  if (cells.some(cell => cell.attrs.some(attr => ['rowspan', 'colspan'].includes(attr.name)))) return

  frame.attrs.push({ name: 'data-comparison', value: '' })
  for (const cells of cellsByRow) {
    cells.slice(1).forEach((cell, index) => {
      const label = dom.createElement('span', table.namespaceURI, [
        { name: 'class', value: 'article-cell-label' },
        { name: 'aria-hidden', value: 'true' },
      ])
      dom.insertText(label, labels[index + 1])
      if (cell.childNodes.length) dom.insertBefore(cell, label, cell.childNodes[0])
      else dom.appendChild(cell, label)
    })
  }
}

/** Add presentation markup to sanitized article HTML, leaving feed output alone. */
export function formatArticleTables(html: string): string {
  if (!html.includes('<table')) return html
  const fragment = parseFragment(html)
  function visit(parent: Tree.ParentNode) {
    for (const element of elements(parent)) {
      visit(element)
      if (element.tagName !== 'table') continue
      const frame = dom.createElement('div', element.namespaceURI, [
        { name: 'class', value: 'article-table' },
      ])
      addComparisonLabels(element, frame)
      dom.insertBefore(parent, frame, element)
      dom.detachNode(element)
      dom.appendChild(frame, element)
    }
  }
  visit(fragment)
  return serialize(fragment)
}
