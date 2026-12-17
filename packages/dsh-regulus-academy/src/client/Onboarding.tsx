import React, { useState } from 'react'
import { type Catalog, saveWorkspace } from './api.ts'

export function Onboarding(props: {
  t: (key: string) => string
  onReady: (catalog: Catalog) => void
}) {
  const [path, setPath] = useState('~/RegulusLearning')
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const submit = async () => {
    setPending(true)
    setError('')
    try {
      props.onReady(await saveWorkspace(path.trim()))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : props.t('onboarding.failed'))
    } finally {
      setPending(false)
    }
  }
  return (
    <form
      className="ra-onboard"
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <h2>{props.t('onboarding.title')}</h2>
      <p>{props.t('onboarding.body')}</p>
      <input
        value={path}
        onChange={(event) => setPath(event.target.value)}
        aria-label={props.t('onboarding.path')}
      />
      <button type="submit" disabled={pending || path.trim() === ''}>
        {props.t('onboarding.submit')}
      </button>
      {error ? <p className="ra-error">{error}</p> : null}
    </form>
  )
}
