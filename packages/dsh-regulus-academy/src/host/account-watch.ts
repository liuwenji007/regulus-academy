import type { IdentityStore } from './identity.ts'
import { learnerIdForAccount } from './identity.ts'

export interface AccountSnapshot {
  status?: string
  userId?: string | null
}

export interface AccountService {
  getState?: () => Promise<{ status?: string }>
  getDeviceIdentity?: () => Promise<{ userId?: string }>
  watch?: (
    signal: AbortSignal,
    includeIdentityChanges?: boolean,
  ) => AsyncIterable<{ status?: string; userId?: string | null }>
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
  const identity = (await account.getDeviceIdentity?.()) ?? {}
  const userId = identity.userId?.trim()
  if (!userId) {
    return { learnerId: 'dsh-pending', displayName: '本地学习者', listening: false }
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
  onChange: () => void,
): () => void {
  if (!account?.watch) return () => undefined
  const abort = new AbortController()
  void (async () => {
    try {
      const watch = account.watch
      if (!watch) return
      for await (const _update of watch(abort.signal, true)) {
        if (abort.signal.aborted) return
        onChange()
      }
    } catch {
      // 账号观察失败时保持当前学习者，避免把授权细节写进日志
    }
  })()
  return () => abort.abort()
}
