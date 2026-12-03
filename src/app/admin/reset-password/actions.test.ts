/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { resetPassword } from './actions'

const { findFirst, updateMany } = vi.hoisted(() => ({
  findFirst: vi.fn(), updateMany: vi.fn(),
}))
vi.mock('@/lib/db', () => ({ prisma: { user: { findFirst, updateMany } } }))
vi.mock('next/headers', () => ({ headers: async () => new Headers() }))
vi.mock('@/lib/rateLimit', () => ({
  checkRateLimit: () => ({ success: true }),
  getClientIPFromHeaders: () => 'local',
  RATE_LIMITS: { auth: {} },
}))
vi.mock('bcryptjs', () => ({ default: { hash: async () => 'new-hash' } }))

describe('password recovery', () => {
  beforeEach(() => vi.resetAllMocks())

  function submitReset() {
    const form = new FormData()
    form.set('token', 'reset-token')
    form.set('password', 'new password')
    form.set('confirmPassword', 'new password')
    return resetPassword(form)
  }

  it('changes the password and consumes the reset request together', async () => {
    findFirst.mockResolvedValue({ id: 'user' })
    updateMany.mockResolvedValue({ count: 1 })

    expect(await submitReset()).toEqual({ success: true })
    expect(updateMany).toHaveBeenCalledWith({
      where: {
        id: 'user', passwordResetToken: 'reset-token',
        passwordResetExpiry: { gt: expect.any(Date) },
      },
      data: { password: 'new-hash', passwordResetToken: null, passwordResetExpiry: null },
    })
  })

  it('rejects a request invalidated before the password update', async () => {
    findFirst.mockResolvedValue({ id: 'user' })
    updateMany.mockResolvedValue({ count: 0 })

    expect(await submitReset()).toEqual({
      error: 'This reset link has expired or is invalid. Please request a new one.',
    })
  })
})
