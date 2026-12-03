/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

'use server'

import { prisma } from '@/lib/db'
import { randomBytes } from 'crypto'
import { sendEmail, getPasswordResetEmailHtml } from '@/lib/email'
import { headers } from 'next/headers'
import { checkRateLimit, getClientIPFromHeaders, RATE_LIMITS } from '@/lib/rateLimit'

export async function requestPasswordReset(formData: FormData) {
  // Rate limiting
  const headersList = await headers()
  const clientIP = getClientIPFromHeaders(headersList)

  const rateLimit = checkRateLimit(clientIP, RATE_LIMITS.auth)
  if (!rateLimit.success) {
    return { error: 'Too many requests. Please try again later.' }
  }

  const email = (formData.get('email') as string)?.trim().toLowerCase()

  if (!email) return { error: 'Email address is required.' }

  // Always return generic success to prevent email enumeration attacks
  const genericSuccess = { success: true }

  try {
    const user = await prisma.user.findUnique({
      where: { email },
      select: { id: true, username: true, email: true, emailVerified: true, passwordResetExpiry: true }
    })

    // Don't reveal if email exists or is unverified
    if (!user || !user.emailVerified || !user.email) {
      return genericSuccess
    }

    // Security: Prevent email spam by rate-limiting password reset emails per user.
    // If a token was requested recently (e.g. less than 15 minutes ago), don't send another.
    // Since expiry is set to 1 hour (60 mins), check if expiry > 45 mins from now.
    if (user.passwordResetExpiry && user.passwordResetExpiry.getTime() > Date.now() + 45 * 60 * 1000) {
      return genericSuccess
    }

    const token = randomBytes(32).toString('hex')
    const expiry = new Date(Date.now() + 60 * 60 * 1000) // 1 hour

    const updated = await prisma.user.updateMany({
      where: {
        id: user.id,
        email,
        emailVerified: true,
        passwordResetExpiry: user.passwordResetExpiry,
      },
      data: {
        passwordResetToken: token,
        passwordResetExpiry: expiry,
      }
    })

    if (updated.count === 0) return genericSuccess

    const baseUrl = process.env.NEXT_PUBLIC_APP_URL || process.env.NEXTAUTH_URL || 'http://localhost:3000'
    const resetUrl = `${baseUrl}/admin/reset-password?token=${token}`

    await sendEmail({
      to: user.email,
      subject: 'Reset your password — ExploreCMS',
      html: getPasswordResetEmailHtml(user.username, resetUrl),
    })

    return genericSuccess
  } catch (error) {
    console.error('[requestPasswordReset] Error:', error)
    // Still return success to prevent info leakage
    return genericSuccess
  }
}
