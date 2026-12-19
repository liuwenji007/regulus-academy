import React from 'react'
import type { SessionSnapshot } from '../host/snapshot.ts'

export function RightTab(props: { t: (key: string) => string; snapshot: SessionSnapshot | null }) {
  const snap = props.snapshot
  if (!snap) return <p className="ra-muted">从左侧「Regulus 学习」进入课程、星图和教练页。</p>
  return (
    <div className="ra-side">
      <p>
        {snap.slug} / {snap.nodeKey}
      </p>
      <p>
        {props.t('side.phase')}：{props.t(`phase.${snap.phase}`)}
      </p>
      {snap.exercise ? <pre>{snap.exercise.question}</pre> : null}
    </div>
  )
}

export function ProgressChip(props: {
  t: (key: string) => string
  snapshot: SessionSnapshot | null
  onOpen: () => void
}) {
  const snap = props.snapshot
  return (
    <button type="button" className="ra-chip" onClick={props.onOpen}>
      {snap ? `${snap.nodeKey} · ${props.t(`phase.${snap.phase}`)}` : props.t('chip.open')}
    </button>
  )
}
