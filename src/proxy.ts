/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { verifySessionToken } from '@/lib/auth'

export async function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname
  const token = request.cookies.get('session')?.value

  if (path.startsWith('/admin/dashboard')) {
    return await verifySessionToken(token)
      ? NextResponse.next()
      : NextResponse.redirect(new URL('/admin/login', request.url))
  }

  if (path === '/admin/login' || path === '/admin') {
    if (await verifySessionToken(token)) {
      return NextResponse.redirect(new URL('/admin/dashboard', request.url))
    }
    if (path === '/admin') {
      return NextResponse.redirect(new URL('/admin/login', request.url))
    }
  }

  return NextResponse.next()
}

export const config = {
  matcher: ['/admin/:path*'],
}
