/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { encrypt } from './crypto'

interface BunnyStorageConfig {
  region?: string
  zoneName: string
  cdnUrl?: string
  apiKey?: string
}

export function getBunnyStorageBaseUrl(region = ''): string {
  const normalized = region.trim().toLowerCase()
  if (!/^[a-z0-9-]*$/.test(normalized)) throw new Error('Invalid Bunny Storage region')
  return ['', 'fsn1', 'de'].includes(normalized)
    ? 'https://storage.bunnycdn.com'
    : `https://${normalized}.storage.bunnycdn.com`
}

export async function checkBunnyStorage(
  region: string,
  zoneName: string,
  apiKey: string,
): Promise<{ success: boolean; error?: string }> {
  try {
    if (!zoneName.trim() || !apiKey.trim()) {
      return { success: false, error: 'Zone name and API key are required' }
    }
    const response = await fetch(
      `${getBunnyStorageBaseUrl(region)}/${encodeURIComponent(zoneName.trim())}/`,
      {
        headers: { AccessKey: apiKey.trim() },
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      },
    )
    return response.ok ? { success: true } : { success: false, error: `Bunny Storage returned HTTP ${response.status}` }
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : 'Connection test failed' }
  }
}

export function bunnyStorageSettings(config: BunnyStorageConfig) {
  getBunnyStorageBaseUrl(config.region)
  const apiKey = config.apiKey?.trim()
  const encrypted = apiKey ? encrypt(apiKey) : null
  if (apiKey && !encrypted) throw new Error('Unable to encrypt the Bunny Storage API key')
  return {
    bunnyStorageEnabled: true,
    bunnyStorageRegion: config.region?.trim().toLowerCase() ?? '',
    bunnyStorageZoneName: config.zoneName.trim(),
    bunnyStorageUrl: config.cdnUrl?.trim() ?? '',
    ...(encrypted ? { bunnyStorageApiKey: encrypted } : {}),
  }
}
