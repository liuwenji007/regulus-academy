import type { IdentityStore } from './identity.ts'
import { learnerIdForAccount } from './identity.ts'

export interface AccountSnapshot {
  status?: string
  userId?: string | null
  type?: string
}

export interface AccountProfileResult {
  status?: string
  value?: { id?: string | null }
}

export interface AccountClientMetadata {
  version: string
  locale: string
  timezoneOffsetSeconds: number
}

export interface AccountService {
  getState?: () => Promise<{ status?: string }>
  getDeviceIdentity?: () => Promise<{ userId?: string }>
  getProfile?: (client: AccountClientMetadata) => Promise<AccountProfileResult | null>
  watch?: (signal: AbortSignal, includeIdentityChanges?: boolean) => AsyncIterable<AccountSnapshot>
}

let unknownEpoch = 1

export function noteCredentialGeneration(): void {
  unknownEpoch += 1
}

function hostClientMetadata(): AccountClientMetadata {
  return {
    version: '0.1.0',
    locale: 'zh-CN',
    timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60,
  }
}

async function readAccountId(account: AccountService): Promise<string> {
  const identity = (await account.getDeviceIdentity?.()) ?? {}
  const fromDevice = identity.userId?.trim() ?? ''
  if (fromDevice) return fromDevice
  const profile = (await account.getProfile?.(hostClientMetadata())) ?? null
  if (profile?.status === 'ready') return profile.value?.id?.trim() ?? ''
  return ''
}

export async function resolveLearner(account?: AccountService): Promise<{
  learnerId: string
  displayName: string
  listening: boolean
}> {
  if (!account?.getState) {
    return { learnerId: 'dsh-local', displayName: '本地学习者', listening: true }
  }
  const state = await account.getState()
  if (state.status === 'signed-out') {
    return { learnerId: 'dsh-signed-out', displayName: '未登录', listening: false }
  }
  const userId = await readAccountId(account)
  if (!userId) {
    return {
      learnerId: `dsh-gen-${unknownEpoch}`,
      displayName: '本地学习者',
      listening: false,
    }
  }
  return {
    learnerId: learnerIdForAccount(userId),
    displayName: '本地学习者',
    listening: true,
  }
}

export async function bindCurrentLearner(
  store: IdentityStore,
  account?: AccountService,
): Promise<void> {
  store.bind(await resolveLearner(account))
}

export function watchAccount(
  account: AccountService | undefined,
  onChange: (update?: AccountSnapshot) => void,
): () => void {
  if (!account?.watch) return () => undefined
  const abort = new AbortController()
  void (async () => {
    try {
      const watch = account.watch
      if (!watch) return
      for await (const update of watch(abort.signal, true)) {
        if (abort.signal.aborted) return
        if (update.type === 'credentials-changed') noteCredentialGeneration()
        onChange(update)
      }
    } catch {
      // 账号观察失败时保持当前学习者，避免把授权细节写进日志
    }
  })()
  return () => abort.abort()
}
