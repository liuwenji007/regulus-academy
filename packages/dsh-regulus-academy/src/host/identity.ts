import type { Academy } from './academy.ts'

export interface LearnerBinding {
  learnerId: string
  displayName: string
  listening: boolean
}

export class IdentityStore {
  private current: LearnerBinding = {
    learnerId: 'dsh-unbound',
    displayName: '本地学习者',
    listening: false,
  }

  constructor(private readonly academy: Academy) {}

  bind(next: LearnerBinding): void {
    this.current = next
    this.academy.ensureUser(next.learnerId, next.displayName)
  }

  learnerId(): string {
    return this.current.learnerId
  }

  listening(): boolean {
    return this.current.listening
  }

  snapshot(): LearnerBinding {
    return { ...this.current }
  }
}

export function learnerIdForAccount(userId: string): string {
  return `dsh-account-${userId}`
}
