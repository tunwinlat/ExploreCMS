/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { createHmac, timingSafeEqual } from 'node:crypto'
import { SignJWT, jwtVerify } from 'jose'
import { cookies } from 'next/headers'
import { prisma } from './db'

const getSecret = () => {
  const secret = process.env.JWT_SECRET
  if (!secret) {
    throw new Error('JWT_SECRET environment variable is not set. This is a critical security risk.')
  }
  return new TextEncoder().encode(secret)
}

interface SessionAccount {
  id: string
  password: string
}

interface Session {
  userId: string
  username: string
  role: string
}

function credentialStamp(account: SessionAccount): Buffer {
  return createHmac('sha256', getSecret())
    .update(JSON.stringify(['session-credential', account.id, account.password]))
    .digest()
}

export async function createSession(account: SessionAccount): Promise<void> {
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
  const session = await new SignJWT({ userId: account.id, credential: credentialStamp(account).toString('hex') })
    .setProtectedHeader({ alg: 'HS256' })
    .setExpirationTime('7d')
    .sign(getSecret())

  const cookieStore = await cookies()
  cookieStore.set('session', session, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    expires: expiresAt,
    sameSite: 'lax',
    path: '/',
  })
}

export async function verifySessionToken(token?: string): Promise<Session | null> {
  if (!token) return null

  try {
    const { payload } = await jwtVerify(token, getSecret(), {
      algorithms: ['HS256'],
      requiredClaims: ['exp'],
    })
    if (typeof payload.userId !== 'string' || typeof payload.credential !== 'string' ||
        !/^[a-f0-9]{64}$/.test(payload.credential)) return null

    const account = await prisma.user.findUnique({
      where: { id: payload.userId },
      select: { id: true, username: true, role: true, password: true },
    })
    if (!account || !timingSafeEqual(credentialStamp(account), Buffer.from(payload.credential, 'hex'))) {
      return null
    }

    return { userId: account.id, username: account.username, role: account.role }
  } catch {
    return null
  }
}

export async function verifySession(): Promise<Session | null> {
  const cookieStore = await cookies()
  return verifySessionToken(cookieStore.get('session')?.value)
}

export async function destroySession() {
  const cookieStore = await cookies()
  cookieStore.delete('session')
}
