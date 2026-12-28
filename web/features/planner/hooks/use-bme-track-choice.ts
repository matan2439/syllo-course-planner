import { useCallback, useEffect, useRef, useState } from 'react'
import {
  BME_TRACK_CATALOG_KEY, isBmeTrackChoiceScope,
  type BmeTrackId, type BmeTrackChoice, type BmeTrackChoiceSnapshot,
} from '../../../../shared/planner/bme-track-choice'
import { loadBmeTrackChoiceDocument, saveBmeTrackChoiceDocument } from '../lib/student-workspace-client'

/** Explicit save only. Never treat a draft checkbox or a failed write as an
 * authoritative choice, and never overwrite a newer revision on conflict. */
export function useBmeTrackChoice(programId: string, hasRule: boolean, onEdit: () => void,
  transport: {
    load: (id: string) => Promise<BmeTrackChoiceSnapshot>
    save: (id: string, revision: number, data: BmeTrackChoice) => Promise<BmeTrackChoiceSnapshot>
  } = { load: loadBmeTrackChoiceDocument, save: saveBmeTrackChoiceDocument },
) {
  const enabled = hasRule && isBmeTrackChoiceScope(programId)
  const [snapshot, setSnapshot] = useState<BmeTrackChoiceSnapshot | null>(null)
  const [draft, setDraft] = useState<BmeTrackId[]>([])
  const [phase, setPhase] = useState<'loading' | 'ready' | 'saving' | 'error'>('loading')
  const [error, setError] = useState<string | null>(null)
  const generation = useRef(0)
  const lastRevision = useRef<number | null>(null)
  const editRef = useRef(onEdit)
  editRef.current = onEdit
  const transportRef = useRef(transport)
  transportRef.current = transport
  const reload = useCallback(async () => {
    if (!enabled) return
    const run = ++generation.current
    setPhase('loading'); setError(null); setSnapshot(null)
    try {
      const value = await transportRef.current.load(programId)
      if (run !== generation.current) return
      if (lastRevision.current !== null && lastRevision.current !== value.revision) editRef.current()
      lastRevision.current = value.revision
      setSnapshot(value); setDraft(value.data?.track_ids ?? []); setPhase('ready')
    } catch {
      if (run !== generation.current) return
      setPhase('error'); setError('WORKSPACE_UNAVAILABLE')
    }
  }, [enabled, programId])
  useEffect(() => {
    if (enabled) void reload()
    return () => { generation.current += 1 }
  }, [enabled, reload])
  const toggle = useCallback((id: BmeTrackId) => {
    if (!enabled || phase !== 'ready') return
    onEdit()
    setDraft(old => old.includes(id) ? old.filter(x => x !== id)
      : old.length < 2 ? [...old, id].sort() : old)
  }, [enabled, phase, onEdit])
  const save = useCallback(async () => {
    if (!enabled || phase !== 'ready' || !snapshot || (draft.length !== 0 && draft.length !== 2)) return
    const run = ++generation.current
    setPhase('saving'); setError(null)
    try {
      const next = await transportRef.current.save(programId, snapshot.revision,
        { catalog_key: BME_TRACK_CATALOG_KEY, track_ids: draft })
      if (run !== generation.current) return
      lastRevision.current = next.revision
      setSnapshot(next); setDraft(next.data?.track_ids ?? []); setPhase('ready'); onEdit()
    } catch (e) {
      if (run !== generation.current) return
      setPhase('error'); setError((e as { code?: string })?.code ?? 'WORKSPACE_UNAVAILABLE')
      // The previous saved snapshot is now uncertain; do not display it as current.
      setSnapshot(null); onEdit()
    }
  }, [enabled, phase, snapshot, draft, programId, onEdit])
  if (!enabled) return null
  const dirty = JSON.stringify(draft) !== JSON.stringify(snapshot?.data?.track_ids ?? [])
  return { snapshot, draft, phase, error, toggle, save, reload, dirty }
}
