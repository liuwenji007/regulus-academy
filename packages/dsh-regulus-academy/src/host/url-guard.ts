import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'

function ipv4Octets(ip: string): number[] | null {
  const parts = ip.split('.').map((part) => Number(part))
  if (
    parts.length !== 4 ||
    parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)
  ) {
    return null
  }
  return parts
}

function isBlockedIp(ip: string): boolean {
  const version = isIP(ip)
  if (version === 4) {
    const octets = ipv4Octets(ip)
    if (!octets) return true
    const [a, b] = octets
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    )
  }
  if (version === 6) {
    const normalized = ip.toLowerCase()
    return (
      normalized === '::' ||
      normalized === '::1' ||
      normalized.startsWith('fc') ||
      normalized.startsWith('fd') ||
      normalized.startsWith('fe80:')
    )
  }
  return true
}

export async function assertPublicHttpUrl(raw: string): Promise<URL> {
  const parsed = new URL(raw)
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('只支持 http 或 https 网页')
  }
  const host = parsed.hostname.trim()
  if (!host) throw new Error('URL 主机名无效')
  if (host === 'localhost' || host.endsWith('.localhost')) {
    throw new Error('不允许访问内网或本机地址')
  }
  if (isIP(host)) {
    if (isBlockedIp(host)) throw new Error('不允许访问内网或本机地址')
    return parsed
  }
  const records = await lookup(host, { all: true })
  if (records.length === 0) throw new Error('无法解析域名')
  if (records.some((record) => isBlockedIp(record.address))) {
    throw new Error('不允许访问内网或本机地址')
  }
  return parsed
}

export async function fetchPublicPage(raw: string): Promise<Response> {
  let current = await assertPublicHttpUrl(raw)
  for (let hop = 0; hop < 5; hop += 1) {
    const response = await fetch(current, {
      signal: AbortSignal.timeout(15000),
      redirect: 'manual',
    })
    if (response.status < 300 || response.status >= 400) return response
    const location = response.headers.get('location')
    if (!location) throw new Error('网页跳转缺少地址')
    current = await assertPublicHttpUrl(new URL(location, current).href)
  }
  throw new Error('网页跳转次数过多')
}
