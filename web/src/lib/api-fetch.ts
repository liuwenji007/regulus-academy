// This module is private to each client bundle. DSH supplies its own transport
// without replacing fetch on the shared host window.
export type ApiFetch = (path: string, init?: RequestInit) => Promise<Response>

export let apiFetch: ApiFetch = (path, init) => fetch(path, init)

export function setApiFetch(transport: ApiFetch): void {
  apiFetch = transport
}
