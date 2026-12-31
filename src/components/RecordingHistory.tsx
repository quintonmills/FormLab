import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, Clapperboard, Download, Trash2, X } from 'lucide-react'
import { deleteRecording, listRecordings, loadRecording } from '../engine/recordings'
import type { RecordingEntry } from '../engine/recordings'

export function RecordingHistory({ onClose }: { onClose: () => void }) {
  const [recordings, setRecordings] = useState<RecordingEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState<RecordingEntry | null>(null)
  const [videoUrl, setVideoUrl] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [busy, setBusy] = useState(false)
  const dialogRef = useRef<HTMLElement>(null)
  const urlRef = useRef('')
  const requestRef = useRef(0)

  useEffect(() => {
    let active = true
    const requests = requestRef
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    dialogRef.current?.focus()
    listRecordings().then(entries => { if (active) setRecordings(entries) })
      .catch(reason => { if (active) setError(`Could not load recordings: ${reason instanceof Error ? reason.message : 'unknown error'}`) })
      .finally(() => { if (active) setLoading(false) })
    return () => {
      active = false; requests.current++
      if (urlRef.current) URL.revokeObjectURL(urlRef.current)
      previousFocus?.focus()
    }
  }, [])

  const back = () => {
    requestRef.current++
    if (urlRef.current) URL.revokeObjectURL(urlRef.current)
    urlRef.current = ''; setVideoUrl(''); setSelected(null); setConfirmDelete(false); setBusy(false); setError('')
  }

  const open = async (entry: RecordingEntry) => {
    const request = ++requestRef.current
    setSelected(entry); setError(''); setBusy(true)
    try {
      const blob = await loadRecording(entry)
      if (request !== requestRef.current) return
      urlRef.current = URL.createObjectURL(blob); setVideoUrl(urlRef.current)
    } catch (reason) {
      if (request === requestRef.current) setError(`Could not open recording: ${reason instanceof Error ? reason.message : 'unknown error'}`)
    } finally { if (request === requestRef.current) setBusy(false) }
  }

  const remove = async () => {
    if (!selected) return
    setBusy(true); setError('')
    try {
      await deleteRecording(selected.id)
      setRecordings(items => items.filter(item => item.id !== selected.id))
      back()
    } catch (reason) {
      setError(`Could not delete recording: ${reason instanceof Error ? reason.message : 'unknown error'}`)
      setBusy(false)
    }
  }

  return <div className="sheet-backdrop" onClick={onClose}>
    <section ref={dialogRef} tabIndex={-1} className="sheet history-sheet" role="dialog" aria-modal="true" aria-labelledby="history-title" onClick={event => event.stopPropagation()} onKeyDown={event => {
      if (event.key === 'Escape') onClose()
      if (event.key === 'Tab') {
        const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], video[controls]'))
        const first = controls[0], last = controls[controls.length - 1]
        if (event.shiftKey && (document.activeElement === first || document.activeElement === event.currentTarget)) { event.preventDefault(); last?.focus() }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
      }
    }}>
      <div className="sheet-handle"/>
      {selected && <button className="history-back" aria-label="Back to recordings" onClick={back}><ArrowLeft size={19}/></button>}
      <button className="sheet-close" aria-label="Close recordings" onClick={onClose}><X size={19}/></button>
      <div className="sheet-eyebrow"><span className="live-dot"/> SAVED ON THIS DEVICE</div>
      <h1 id="history-title">{selected ? 'Your recording' : 'Your recordings'}</h1>
      <p className="sheet-subtitle">Videos stay in this browser and can be removed here.</p>
      {loading && <p className="history-note" role="status">Loading recordings…</p>}
      {error && <p className="history-error" role="alert">{error}</p>}
      {!loading && !selected && !recordings.length && !error && <div className="history-empty"><Clapperboard size={25}/><strong>No recordings yet</strong><span>Record a session to see it here.</span></div>}
      {!selected && recordings.length > 0 && <div className="recording-list">
        {recordings.map(entry => <button key={entry.id} className="recording-row" onClick={() => void open(entry)}>
          <span className="recording-thumb"><Clapperboard size={20}/></span>
          <span className="recording-copy"><strong>{entry.blueprint}</strong><small>{new Date(entry.createdAt).toLocaleString()} · {entry.complete ? entry.source === 'demo' ? 'Demo' : 'Camera' : 'Incomplete or recording'}</small></span>
          <span aria-hidden="true">›</span>
        </button>)}
      </div>}
      {selected && <div className="recording-detail">
        {busy && !videoUrl && <p className="history-note" role="status">Opening video…</p>}
        {videoUrl && <video className="recording-video" controls playsInline src={videoUrl} onError={() => setError('This browser could not play the saved video. Try downloading it.')}/>}
        <p className="history-note">{selected.source === 'camera' && !selected.overlay ? 'This older camera video was saved without audio or the pose overlay.' : 'Video is saved without audio, with the pose overlay when tracking is visible.'}{!selected.complete && ' This recording was not finalized and may not play.'}</p>
        {!!selected.shots?.length && <div className="recording-shots">
          <strong>Estimated shots: {selected.shots.filter(shot => shot.outcome === 'make').length} / {selected.shots.length} ({Math.round(selected.shots.filter(shot => shot.outcome === 'make').length / selected.shots.length * 100)}%)</strong>
          {selected.shots.map((shot, index) => <p key={index}>{index + 1}. {shot.outcome === 'make' ? 'Make' : 'Miss'} · Form {shot.formScore === null ? '—' : `${shot.formScore}%`} · Entry {shot.entryAngle === null ? '—' : `${Math.round(shot.entryAngle)}°`}</p>)}
          <small>Outcomes and angles are camera-based guesses.</small>
        </div>}
        {videoUrl && <a className="recording-download" href={videoUrl} download={`formlab-${selected.createdAt}.${selected.mimeType.includes('mp4') ? 'mp4' : 'webm'}`}><Download size={16}/> Save video</a>}
        {!confirmDelete ? <button className="recording-delete" onClick={() => setConfirmDelete(true)}><Trash2 size={16}/> Delete recording</button>
          : <div className="delete-confirm"><span>Delete this video? This can’t be undone.{!selected.complete && ' It may still be recording in another tab.'}</span><div><button onClick={() => setConfirmDelete(false)}>Cancel</button><button disabled={busy} onClick={() => void remove()}>Delete</button></div></div>}
      </div>}
    </section>
  </div>
}
