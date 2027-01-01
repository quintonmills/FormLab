import { useEffect, useRef, useState } from 'react'
import { Clapperboard, Trash2, X } from 'lucide-react'
import { deleteSession, listSessions, workoutLabels } from '../engine/sessions'
import type { SessionEntry } from '../engine/sessions'

export function SessionHistory({ onClose, onVideos }: { onClose: () => void; onVideos: () => void }) {
  const [initial] = useState<{ sessions: SessionEntry[]; error: string }>(() => {
    try { return { sessions: listSessions(), error: '' } }
    catch (reason) { return { sessions: [], error: `Could not load sessions: ${reason instanceof Error ? reason.message : 'unknown error'}` } }
  })
  const [sessions, setSessions] = useState(initial.sessions)
  const [error, setError] = useState(initial.error)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const dialogRef = useRef<HTMLElement>(null)

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    dialogRef.current?.focus()
    return () => previousFocus?.focus()
  }, [])

  const remove = (id: string) => {
    try { deleteSession(id); setSessions(listSessions()); setError(''); setConfirmId(null) }
    catch (reason) { setError(`Could not delete session: ${reason instanceof Error ? reason.message : 'unknown error'}`) }
  }

  return <div className="sheet-backdrop" onClick={onClose}>
    <section ref={dialogRef} tabIndex={-1} className="sheet history-sheet" role="dialog" aria-modal="true" aria-labelledby="sessions-title" onClick={event => event.stopPropagation()} onKeyDown={event => {
      if (event.key === 'Escape') onClose()
      if (event.key === 'Tab') {
        const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled)'))
        const first = controls[0], last = controls[controls.length - 1]
        if (event.shiftKey && (document.activeElement === first || document.activeElement === event.currentTarget)) { event.preventDefault(); last?.focus() }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
      }
    }}>
      <div className="sheet-handle"/>
      <button className="sheet-close" aria-label="Close sessions" onClick={onClose}><X size={19}/></button>
      <div className="sheet-eyebrow"><span className="live-dot"/> SAVED ON THIS DEVICE</div>
      <h1 id="sessions-title">Your sessions</h1>
      <p className="sheet-subtitle">New sessions save estimated statistics, not video.</p>
      {error && <p className="history-error" role="alert">{error}</p>}
      {!sessions.length && !error && <p className="history-note">No sessions yet. Start a session to see it here.</p>}
      <div className="recording-list">
        {sessions.map(session => <div key={session.id} className="recording-row">
          <span className="recording-copy">
            <strong>{session.workout ? `${workoutLabels[session.workout.mode]}${session.workout.completed ? '' : ' (stopped early)'}` : `${session.drillType === 'unknown' ? 'Unclassified' : session.drillType} session`}</strong>
            <small>{new Date(session.date).toLocaleString()} · Form {session.formScore === null ? '—' : `${session.formScore}%`}</small>
            <small>Shots {session.made}/{session.attempted} · Dribbles {session.dribbles} · Max {session.maxDpm} DPM</small>
            {session.workout && <small>Targets {session.workout.targets} · Avg Reaction {session.workout.averageReactionMs === null ? '—' : `${session.workout.averageReactionMs}ms`} · Crossovers {session.workout.crossovers}</small>}
            {session.workout?.mode === 'agility' && <small>Slide {session.workout.slideDistance.toFixed(2)} screen heights · Hip drop {session.workout.hipDrop === null ? '—' : `${Math.round(session.workout.hipDrop * 100)}%`}</small>}
            {session.workout?.mode === 'spot-up' && <small>FG {session.attempted ? Math.round(session.made / session.attempted * 100) : 0}% · Fastest estimated release {session.workout.fastestReleaseMs === null ? '—' : `${session.workout.fastestReleaseMs}ms`}</small>}
          </span>
          {confirmId === session.id ? <div className="session-confirm"><span>Delete?</span><button onClick={() => setConfirmId(null)}>Cancel</button><button onClick={() => remove(session.id)}>Delete</button></div>
            : <button className="session-delete" aria-label={`Delete session from ${new Date(session.date).toLocaleString()}`} onClick={() => setConfirmId(session.id)}><Trash2 size={17}/></button>}
        </div>)}
      </div>
      <button className="recording-download legacy-button" onClick={onVideos}><Clapperboard size={16}/> Previously saved videos</button>
    </section>
  </div>
}
