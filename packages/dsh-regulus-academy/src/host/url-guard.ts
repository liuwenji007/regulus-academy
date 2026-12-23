import { lookup } from 'node:dns/promises'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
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

function normalizeHost(host: string): string {
  const trimmed = host.trim().toLowerCase()
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) return trimmed.slice(1, -1)
  return trimmed
}

function mappedIpv4(ip: string): string | null {
  const normalized = ip.toLowerCase()
  if (!normalized.startsWith('::ffff:')) return null
  const rest = normalized.slice(7)
  if (isIP(rest) === 4) return rest
  const parts = rest.split(':')
  if (parts.length !== 2) return null
  const hi = Number.parseInt(parts[0] ?? '', 16)
  const lo = Number.parseInt(parts[1] ?? '', 16)
  if (![hi, lo].every((part) => Number.isInteger(part) && part >= 0 && part <= 0xffff)) {
    return null
  }
  return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`
}

function isBlockedIp(ip: string): boolean {
  const mapped = mappedIpv4(ip)
  if (mapped) return isBlockedIp(mapped)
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

async function resolvePublicAddresses(host: string): Promise<string[]> {
  const normalized = normalizeHost(host)
  if (!normalized) throw new Error('URL 主机名无效')
  if (normalized === 'localhost' || normalized.endsWith('.localhost')) {
    throw new Error('不允许访问内网或本机地址')
  }
  if (isIP(normalized)) {
    if (isBlockedIp(normalized)) throw new Error('不允许访问内网或本机地址')
    return [normalized]
  }
  const records = await lookup(normalized, { all: true })
  if (records.length === 0) throw new Error('无法解析域名')
  if (records.some((record) => isBlockedIp(record.address))) {
    throw new Error('不允许访问内网或本机地址')
  }
  return records.map((record) => record.address)
}

export async function assertPublicHttpUrl(raw: string): Promise<URL> {
  const parsed = new URL(raw)
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('只支持 http 或 https 网页')
  }
  await resolvePublicAddresses(parsed.hostname)
  return parsed
}

function headerValue(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value.join(', ')
  return value ?? ''
}

async function fetchPinned(url: URL): Promise<Response> {
  const hostname = normalizeHost(url.hostname)
  const addresses = await resolvePublicAddresses(url.hostname)
  const address = addresses[0]
  if (!address) throw new Error('无法解析域名')
  const family = isIP(address)
  const lib = url.protocol === 'https:' ? httpsRequest : httpRequest
  return await new Promise<Response>((resolve, reject) => {
    const req = lib(
      {
        protocol: url.protocol,
        hostname,
        servername: hostname,
        port: url.port || (url.protocol === 'https:' ? 443 : 80),
        path: `${url.pathname}${url.search}`,
        method: 'GET',
        headers: { host: url.host },
        timeout: 15000,
        lookup: (_host, options, callback) => {
          const fam = family === 6 ? 6 : 4
          const done = typeof options === 'function' ? options : callback
          const all =
            typeof options === 'object' && options !== null && 'all' in options && options.all
          if (all) done(null, [{ address, family: fam }])
          else done(null, address, fam)
        },
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)))
        res.on('end', () => {
          const headers = new Headers()
          for (const [key, value] of Object.entries(res.headers)) {
            if (value !== undefined) headers.set(key, headerValue(value))
          }
          resolve(
            new Response(Buffer.concat(chunks), {
              status: res.statusCode ?? 0,
              headers,
            }),
          )
        })
      },
    )
    req.on('timeout', () => {
      req.destroy(new Error('网页请求超时'))
    })
    req.on('error', reject)
    req.end()
  })
}

export async function fetchPublicPage(raw: string): Promise<Response> {
  let current = await assertPublicHttpUrl(raw)
  for (let hop = 0; hop < 5; hop += 1) {
    const response = await fetchPinned(current)
    if (response.status < 300 || response.status >= 400) return response
    const location = response.headers.get('location')
    if (!location) throw new Error('网页跳转缺少地址')
    current = await assertPublicHttpUrl(new URL(location, current).href)
  }
  throw new Error('网页跳转次数过多')
}
