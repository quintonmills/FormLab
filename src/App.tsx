import { useCallback, useEffect, useRef, useState } from 'react'
import { Activity, Clapperboard, Download, Share2, Square, X } from 'lucide-react'
import { RecordingHistory } from './components/RecordingHistory'
import { SessionHistory } from './components/SessionHistory'
import { fallbackContext } from './engine/context'
import type { BodyMode, ContextEngine } from './engine/context'
import { DrillCues } from './engine/cues'
import { BasketballDetector } from './engine/detector'
import type { DetectionFrame } from './engine/detector'
import { JOINTS, STRIDE } from './engine/jsFallback'
import type { Smoother } from './engine/jsFallback'
import { PoseTracker } from './engine/poseTracker'
import { PoseDetector } from './engine/poseDetector'
import { BallTrail, drawSkeleton, FrameGate, VisualBall } from './engine/rendering'
import { listSessions, saveSession, workoutLabels } from './engine/sessions'
import type { SessionEntry, WorkoutMode } from './engine/sessions'
import { createSmoother, smoothPose } from './engine/wasm'
import './App.css'

const DRAW_JOINTS = [11,12,13,14,15,16,23,24,25,26,27,28]
type Pulse = { x: number; y: number; time: number }
type ShotToast = { made: boolean; time: number }
type WorkingStats = { shooting: boolean; dribble: boolean; scoreSum: number; scoreCount: number }

function poseX(pose: Float32Array, i: number, left: number, width: number) { return left + pose[i * STRIDE] * width }
function poseY(pose: Float32Array, i: number, top: number, height: number) { return top + pose[i * STRIDE + 1] * height }
function seen(pose: Float32Array, i: number) { return pose[i * STRIDE + 3] >= .35 }

function draw(ctx: CanvasRenderingContext2D, pose: Float32Array, width: number, height: number, aspect: number, bodyMode: BodyMode, rim: Float32Array, activity: Float32Array, trail: BallTrail, ball: { x: number; y: number } | null, pulse: Pulse | null, crossoverAt: number, shot: ShotToast | null, session: SessionEntry | null, now: number, drill: Float32Array) {
  ctx.clearRect(0, 0, width, height)
  const imageWidth = Math.max(width, height * aspect), imageHeight = imageWidth / aspect
  const left = (width - imageWidth) / 2, top = (height - imageHeight) / 2
  const line = Math.max(2, width / 260)
  ctx.lineWidth = line; ctx.lineCap = 'round'; ctx.lineJoin = 'round'
  ctx.strokeStyle = '#a8ff76'; ctx.shadowColor = '#8aff5b'; ctx.shadowBlur = 12
  drawSkeleton(ctx, pose, bodyMode, left, top, imageWidth, imageHeight)
  ctx.shadowBlur = 0
  if (drill[1] === 1 && drill[0] !== 1) {
    const x = left + drill[4] * imageWidth, y = top + drill[5] * imageHeight, radius = drill[6] * imageHeight
    const remaining = Math.max(0, 1 - (drill[2] - drill[7]) / 3)
    ctx.lineWidth = line * 2; ctx.strokeStyle = '#b7ff83'; ctx.shadowColor = '#8aff5b'; ctx.shadowBlur = 20
    ctx.beginPath(); ctx.arc(x, y, radius, 0, Math.PI * 2); ctx.stroke()
    ctx.shadowBlur = 0; ctx.strokeStyle = '#fff'; ctx.lineWidth = line
    ctx.beginPath(); ctx.arc(x, y, radius + line * 3, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * remaining); ctx.stroke()
  }
  for (let j = 0; j < DRAW_JOINTS.length; j++) {
    const i = DRAW_JOINTS[j]
    if ((bodyMode !== 2 && i > 16) || !seen(pose, i)) continue
    ctx.fillStyle = '#d7ffc1'; ctx.beginPath(); ctx.arc(poseX(pose, i, left, imageWidth), poseY(pose, i, top, imageHeight), line * 1.35, 0, Math.PI * 2); ctx.fill()
  }
  const leftHand = pose[15 * STRIDE + 1] < pose[16 * STRIDE + 1]
  const joint = leftHand ? 13 : 14, shoulder = leftHand ? 11 : 12, wrist = leftHand ? 15 : 16
  if (seen(pose, shoulder) && seen(pose, joint) && seen(pose, wrist)) {
    const jointX = poseX(pose, joint, left, imageWidth), jointY = poseY(pose, joint, top, imageHeight)
    const start = Math.atan2(poseY(pose, shoulder, top, imageHeight) - jointY, poseX(pose, shoulder, left, imageWidth) - jointX)
    const end = Math.atan2(poseY(pose, wrist, top, imageHeight) - jointY, poseX(pose, wrist, left, imageWidth) - jointX)
    const delta = (end - start + Math.PI * 3) % (Math.PI * 2) - Math.PI
    ctx.strokeStyle = '#d4ffc4'; ctx.lineWidth = Math.max(1.5, line * .65)
    ctx.beginPath(); ctx.arc(jointX, jointY, imageHeight * .035, start, start + delta, delta < 0); ctx.stroke()
  }
  if (rim[0] >= 1) {
    ctx.strokeStyle = '#b7ff83'; ctx.lineWidth = line
    ctx.strokeRect(left + (rim[3] - rim[5] / 2) * imageWidth, top + (rim[4] - rim[6] / 2) * imageHeight, rim[5] * imageWidth, rim[6] * imageHeight)
  }
  if ((rim[0] >= 1 || activity[0] === 2) && trail.length > 1) {
    ctx.strokeStyle = now - crossoverAt < 700 ? '#a8ff76' : '#faffc4'
    ctx.lineWidth = now - crossoverAt < 700 ? line * 2 : line
    ctx.shadowColor = '#b7ff83'; ctx.shadowBlur = 10
    ctx.beginPath()
    for (let index = 0; index < trail.length; index++) {
      const point = trail.get(index)
      const px = left + point.x * imageWidth, py = top + point.y * imageHeight
      if (!index) ctx.moveTo(px, py); else ctx.lineTo(px, py)
    }
    ctx.stroke(); ctx.shadowBlur = 0
  }
  if (ball) {
    ctx.fillStyle = '#d7ffc1'; ctx.shadowColor = '#8aff5b'; ctx.shadowBlur = 12
    ctx.beginPath(); ctx.arc(left + ball.x * imageWidth, top + ball.y * imageHeight, line * 2, 0, Math.PI * 2); ctx.fill()
    ctx.shadowBlur = 0
  }
  if (activity[0] === 2 && pulse && now - pulse.time < 600) {
    const age = (now - pulse.time) / 600
    ctx.strokeStyle = `rgba(168,255,118,${1 - age})`; ctx.lineWidth = line
    ctx.shadowColor = '#8aff5b'; ctx.shadowBlur = 15
    ctx.beginPath(); ctx.arc(left + pulse.x * imageWidth, top + pulse.y * imageHeight, line * (4 + age * 10), 0, Math.PI * 2); ctx.stroke()
    ctx.shadowBlur = 0
  }
  let text = ''
  if (rim[0] >= 1) {
    const made = session?.made ?? 0, attempted = session?.attempted ?? 0
    text = `${made}/${attempted} (${attempted ? Math.round(made / attempted * 100) : 0}%) · EST.`
  } else if (activity[0] === 2) {
    text = `${session?.dribbles ?? 0} Dribbles · ${Math.round(activity[6])} DPM · EST.`
  }
  if (text && !session?.workout) {
    ctx.font = `bold ${Math.max(14, width * .035)}px sans-serif`
    const boxWidth = ctx.measureText(text).width + 24, boxHeight = Math.max(35, width * .09)
    const by = Math.max(38, height * .06)
    ctx.fillStyle = 'rgba(0,0,0,.75)'; ctx.fillRect((width - boxWidth) / 2, by, boxWidth, boxHeight)
    ctx.fillStyle = '#d9ffc2'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
    ctx.fillText(text, width / 2, by + boxHeight / 2)
    const detail = rim[0] >= 1 && shot && now - shot.time < 1500 ? `EST. ${shot.made ? 'MAKE' : 'MISS'}`
      : activity[0] === 2 && activity[15] >= 0 ? `${Math.round(activity[15])} AGILITY · ${Math.round(activity[9])} CROSSOVERS` : ''
    if (detail) {
      const detailWidth = ctx.measureText(detail).width + 24
      ctx.fillStyle = 'rgba(0,0,0,.75)'; ctx.fillRect((width - detailWidth) / 2, by + boxHeight + 5, detailWidth, boxHeight)
      ctx.fillStyle = '#d9ffc2'; ctx.fillText(detail, width / 2, by + boxHeight * 1.5 + 5)
    }
    ctx.textAlign = 'start'; ctx.textBaseline = 'alphabetic'
  }
}

async function createCard(session: SessionEntry): Promise<File> {
  const canvas = document.createElement('canvas'); canvas.width = 1080; canvas.height = 1920
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Unable to create the score card.')
  const bg = ctx.createLinearGradient(0, 0, 1080, 1920); bg.addColorStop(0, '#18281c'); bg.addColorStop(1, '#080e0a')
  ctx.fillStyle = bg; ctx.fillRect(0, 0, 1080, 1920)
  ctx.fillStyle = '#b7ff83'; ctx.font = 'bold 42px sans-serif'; ctx.fillText('◉  FORMLAB', 80, 130)
  ctx.fillStyle = '#f2f7ef'; ctx.font = 'bold 70px sans-serif'; ctx.fillText('SESSION SCORE', 80, 380)
  ctx.fillStyle = '#9cad9d'; ctx.font = '30px sans-serif'; ctx.fillText('ESTIMATED FORM / AGILITY', 80, 580)
  ctx.fillStyle = '#c9ff8d'; ctx.font = 'bold 220px sans-serif'; ctx.fillText(session.formScore === null ? '—' : `${session.formScore}%`, 65, 835)
  ctx.fillStyle = '#f2f7ef'; ctx.font = '40px sans-serif'
  ctx.fillText(`Shots  ${session.made} / ${session.attempted}`, 80, 1060)
  ctx.fillText(`Dribbles  ${session.dribbles}`, 80, 1160)
  ctx.fillText(`Max DPM  ${session.maxDpm}`, 80, 1260)
  if (session.workout) {
    const workout = session.workout
    ctx.font = 'bold 42px sans-serif'; ctx.fillStyle = '#c9ff8d'
    ctx.fillText(`${workoutLabels[workout.mode]}${workout.completed ? '' : ' (stopped early)'}`, 80, 1400)
    ctx.font = '34px sans-serif'; ctx.fillStyle = '#f2f7ef'
    if (workout.mode === 'spot-up') {
      ctx.fillText(`FG ${session.attempted ? Math.round(session.made / session.attempted * 100) : 0}%  ·  Fastest release ${workout.fastestReleaseMs === null ? '—' : `${workout.fastestReleaseMs}ms`}`, 80, 1480)
    } else {
      ctx.fillText(`Targets ${workout.targets}  ·  Avg reaction ${workout.averageReactionMs === null ? '—' : `${workout.averageReactionMs}ms`}`, 80, 1480)
      ctx.fillText(workout.mode === 'crossover' ? `Crossovers ${workout.crossovers}  ·  Combo ${workout.combo}` : `Slide ${workout.slideDistance.toFixed(2)} screen heights  ·  Hip drop ${workout.hipDrop === null ? '—' : `${Math.round(workout.hipDrop * 100)}%`}`, 80, 1550)
    }
  }
  ctx.fillStyle = '#a6b8a6'; ctx.font = '25px sans-serif'
  ctx.fillText('Estimates only. Not professional or medical advice.', 80, 1820)
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error('Unable to create the score card.')
  return new File([blob], 'formlab-session.png', { type: 'image/png' })
}

function App() {
  const [running, setRunning] = useState(false)
  const [loading, setLoading] = useState(true)
  const [sessionActive, setSessionActive] = useState(false)
  const [status, setStatus] = useState('')
  const [detectorStatus, setDetectorStatus] = useState('')
  const [history, setHistory] = useState<'sessions' | 'videos' | null>(null)
  const [latest, setLatest] = useState<SessionEntry | null>(null)
  const [summary, setSummary] = useState<SessionEntry | null>(null)
  const [card, setCard] = useState<File | null>(null)
  const [saveMessage, setSaveMessage] = useState('')
  const [shareMessage, setShareMessage] = useState('')
  const [voiceEnabled, setVoiceEnabled] = useState(true)
  const [workoutMode, setWorkoutMode] = useState<WorkoutMode>('free')
  const [drillHud, setDrillHud] = useState('')
  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const sheetRef = useRef<HTMLElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const requestRef = useRef(0)
  const detectorRef = useRef<PoseDetector | null>(null)
  const detectorPromiseRef = useRef<Promise<PoseDetector> | null>(null)
  const basketballRef = useRef<BasketballDetector | null>(null)
  const smootherRef = useRef<Smoother>(smoothPose)
  const contextRef = useRef<ContextEngine>(fallbackContext)
  const trackerRef = useRef(new PoseTracker())
  const rawRef = useRef(new Float32Array(JOINTS * STRIDE))
  const filteredRef = useRef(new Float32Array(JOINTS * STRIDE))
  const previousRef = useRef(new Float32Array(JOINTS * STRIDE))
  const velocityRef = useRef(new Float32Array(JOINTS * STRIDE))
  const poseRef = useRef(new Float32Array(JOINTS * 3))
  const previousPoseRef = useRef(new Float32Array(JOINTS * 3))
  const emptyPoseRef = useRef(new Float32Array(JOINTS * 3))
  const formOutputRef = useRef(new Float32Array(8))
  const rimRef = useRef(new Float32Array(7))
  const rimCandidateRef = useRef(new Float32Array(5))
  const ballRef = useRef(new Float32Array(6))
  const ballCandidateRef = useRef(new Float32Array(3))
  const visualBallRef = useRef(new VisualBall())
  const activityRef = useRef(new Float32Array(21))
  const bodyModeRef = useRef<BodyMode>(0)
  const formScoreRef = useRef<number | null>(null)
  const initializedRef = useRef(false)
  const detectionTimeRef = useRef(0)
  const poseTimeRef = useRef(0)
  const trailRef = useRef(new BallTrail())
  const pulseRef = useRef<Pulse | null>(null)
  const shotToastRef = useRef<ShotToast | null>(null)
  const crossoverAtRef = useRef(0)
  const sessionRef = useRef<SessionEntry | null>(null)
  const workingRef = useRef<WorkingStats>({ shooting: false, dribble: false, scoreSum: 0, scoreCount: 0 })
  const startedRef = useRef(0)
  const lastVoiceRef = useRef(0)
  const voiceRef = useRef(true)
  const bloodDrillRef = useRef<Awaited<ReturnType<typeof createSmoother>>['drill'] | null>(null)
  const drillRef = useRef(new Float32Array(14))
  const cuesRef = useRef(new DrillCues())
  const lastTickRef = useRef(0)
  const hudUpdateRef = useRef(0)
  const slideRef = useRef({ x: 0, timestamp: 0 })
  const releaseRef = useRef(0)

  const finishSession = useCallback((showSummary: boolean) => {
    const entry = sessionRef.current
    if (!entry) return ''
    sessionRef.current = null
    setSessionActive(false)
    let message = 'Session statistics saved on this device.'
    try {
      const previous = listSessions()
      saveSession(entry)
      if (entry.workout?.completed && entry.workout.mode !== 'spot-up' && entry.workout.targets > 0 &&
        previous.filter(item => item.workout?.completed && item.workout.mode === entry.workout?.mode).every(item => (item.workout?.targets ?? 0) < entry.workout!.targets) &&
        voiceRef.current && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined') {
        window.speechSynthesis.speak(new SpeechSynthesisUtterance(`New record — ${entry.workout.targets} targets`))
      }
    }
    catch (error) {
      console.error('Could not save session statistics:', error)
      message = `Could not save session: ${error instanceof Error ? error.message : 'unknown error'}`
    }
    drillRef.current[1] = 0; setDrillHud('')
    setLatest({ ...entry }); setSaveMessage(message)
    if (showSummary) { setCard(null); setSummary({ ...entry }); setShareMessage('') }
    else if (message.startsWith('Could not')) setStatus(message)
    return message.startsWith('Could not') ? message : ''
  }, [])

  useEffect(() => {
    let active = true
    createSmoother().then(engine => { if (active) { smootherRef.current = engine.smooth; contextRef.current = engine.context; bloodDrillRef.current = engine.drill } })
      .catch(error => console.error('Blood Wasm unavailable; using JavaScript:', error))
    return () => { active = false }
  }, [])

  useEffect(() => {
    let active = true
    queueMicrotask(() => {
      if (!active) return
      try { setLatest(listSessions()[0] ?? null) }
      catch (error) { setStatus(`Could not load saved sessions: ${error instanceof Error ? error.message : 'unknown error'}`) }
    })
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (!summary) return
    let active = true
    createCard(summary).then(file => { if (active) setCard(file) })
      .catch(error => { console.error('Score card creation failed:', error); if (active) setShareMessage('Could not create the score card.') })
    return () => { active = false }
  }, [summary])

  useEffect(() => {
    if (!summary) return
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    sheetRef.current?.focus()
    return () => previousFocus?.focus()
  }, [summary])

  const stopMedia = useCallback(() => {
    streamRef.current?.getTracks().forEach(track => track.stop()); streamRef.current = null
    const video = videoRef.current
    if (video) { video.pause(); video.srcObject = null; video.load() }
    const canvas = canvasRef.current
    if (canvas) canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height)
  }, [])

  useEffect(() => {
    const request = requestRef, detectorSlot = detectorRef, pendingSlot = detectorPromiseRef, cues = cuesRef.current
    const pageHide = () => finishSession(false)
    window.addEventListener('pagehide', pageHide)
    return () => {
      window.removeEventListener('pagehide', pageHide)
      finishSession(false); request.current++; stopMedia()
      const detector = detectorSlot.current, pending = pendingSlot.current
      detectorSlot.current = null; pendingSlot.current = null
      if (detector) detector.close()
      else if (pending) void pending.then(result => result.close(), error => console.error('Pose tracking initialization failed:', error))
      if ('speechSynthesis' in window) window.speechSynthesis.cancel()
      cues.close()
    }
  }, [finishSession, stopMedia])

  const loadDetector = useCallback(async () => {
    if (detectorRef.current) return detectorRef.current
    if (!detectorPromiseRef.current) detectorPromiseRef.current = (async () => {
      const detector = new PoseDetector()
      await detector.initialize()
      return detector
    })()
    const pending = detectorPromiseRef.current
    try {
      const detector = await pending
      if (detectorPromiseRef.current !== pending) throw new Error('Pose tracking request was cancelled.')
      detectorRef.current = detector
      return detector
    } catch (error) {
      if (detectorPromiseRef.current === pending) detectorPromiseRef.current = null
      throw error
    }
  }, [])

  const openCamera = useCallback(async () => {
    const request = ++requestRef.current
    stopMedia(); trackerRef.current.reset(); initializedRef.current = false
    poseRef.current.fill(0); previousPoseRef.current.fill(0); poseTimeRef.current = 0
    rimRef.current.fill(0); ballRef.current.fill(0); activityRef.current.fill(0); trailRef.current.clear(); visualBallRef.current.reset()
    setRunning(false); setLoading(true); setStatus('')
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera access requires HTTPS or localhost.')
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false })
      if (request !== requestRef.current) { stream.getTracks().forEach(track => track.stop()); return false }
      const video = videoRef.current
      if (!video) { stream.getTracks().forEach(track => track.stop()); throw new Error('Video element unavailable.') }
      stream.getVideoTracks().forEach(track => track.addEventListener('ended', () => {
        if (streamRef.current !== stream) return
        requestRef.current++; const saveError = finishSession(false); stopMedia()
        setRunning(false); setLoading(false); setStatus(`Camera stopped unexpectedly. ${saveError ? `${saveError} ` : ''}Tap the center button to retry.`)
      }, { once: true }))
      streamRef.current = stream; video.srcObject = stream
      await video.play()
      if (request !== requestRef.current) return false
      setRunning(true)
      await loadDetector()
      if (request !== requestRef.current) return false
      setLoading(false)
      return true
    } catch (error) {
      if (request === requestRef.current) {
        stopMedia(); setRunning(false); setLoading(false)
        const message = error instanceof Error && error.name === 'NotAllowedError' ? 'Camera permission denied. Allow camera access in your browser' : `Camera or tracking unavailable: ${error instanceof Error ? error.message : 'unknown error'}`
        setStatus(`${message}. Tap the center button to retry.`)
      }
      return false
    }
  }, [finishSession, loadDetector, stopMedia])

  useEffect(() => {
    let active = true
    queueMicrotask(() => { if (active) void openCamera() })
    return () => { active = false }
  }, [openCamera])

  const startSession = useCallback(async () => {
    if (sessionRef.current) return
    setStatus('')
    if (workoutMode !== 'free') {
      if (!bloodDrillRef.current) { setStatus('Timed drills require the Blood engine. Reload and try again.'); return }
      try { await cuesRef.current.unlock() }
      catch (error) { console.error('Audio cues unavailable:', error); setStatus('Audio cues unavailable; the drill will continue silently.') }
    }
    if (!streamRef.current && !await openCamera()) return
    if (sessionRef.current) return
    try {
      const entry: SessionEntry = { id: crypto.randomUUID(), date: Date.now(), drillType: 'unknown', made: 0, attempted: 0, dribbles: 0, maxDpm: 0, formScore: null }
      if (workoutMode !== 'free') {
        entry.workout = { mode: workoutMode, completed: false, targets: 0, averageReactionMs: null, combo: 0, crossovers: 0, slideDistance: 0, hipDrop: null, fastestReleaseMs: null }
        bloodDrillRef.current!.start(drillRef.current, workoutMode === 'spot-up' ? 1 : workoutMode === 'crossover' ? 2 : 3)
      } else drillRef.current.fill(0)
      activityRef.current.fill(0); ballRef.current.fill(0); trailRef.current.clear(); visualBallRef.current.reset(); pulseRef.current = null; shotToastRef.current = null
      workingRef.current = { shooting: false, dribble: false, scoreSum: 0, scoreCount: 0 }
      startedRef.current = performance.now(); lastVoiceRef.current = -5000
      lastTickRef.current = 0; hudUpdateRef.current = 0; slideRef.current.timestamp = 0; releaseRef.current = 0
      sessionRef.current = entry; setSessionActive(true); setSaveMessage('')
      if (voiceRef.current && (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined')) setStatus('Voice feedback is not available in this browser.')
    } catch (error) {
      console.error('Could not start session:', error)
      setStatus(`Could not start session: ${error instanceof Error ? error.message : 'unknown error'}`)
    }
  }, [openCamera, workoutMode])

  useEffect(() => {
    if (!running) return
    let active = true, lastTimestamp = 0, slow = false
    const rim = rimRef.current, ballState = ballRef.current, activity = activityRef.current, visualBall = visualBallRef.current, trail = trailRef.current
    const say = (text: string) => {
      if (!voiceRef.current || !('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined' || performance.now() - lastVoiceRef.current < 5000) return
      lastVoiceRef.current = performance.now()
      const utterance = new SpeechSynthesisUtterance(text)
      utterance.onerror = event => {
        if (active && event.error !== 'interrupted' && event.error !== 'canceled') setStatus('Voice feedback is unavailable on this device.')
      }
      window.speechSynthesis.speak(utterance)
    }
    const onFrame = (frame: DetectionFrame) => {
      if (!active) return
      const dt = lastTimestamp ? Math.max(.001, Math.min(3, (frame.timestamp - lastTimestamp) / 1000)) : .1
      if (lastTimestamp && (dt > .5) !== slow) {
        slow = dt > .5
        setDetectorStatus(slow ? 'Ball detection is too slow for reliable dribble counting.' : '')
      }
      lastTimestamp = frame.timestamp; detectionTimeRef.current = performance.now()
      const candidate = rimCandidateRef.current
      if (frame.rim) candidate.set([frame.rim.x, frame.rim.y, frame.rim.width, frame.rim.height, frame.rim.confidence])
      else candidate.fill(0)
      const ball = ballCandidateRef.current
      if (frame.ball) ball.set([frame.ball.x, frame.ball.y, frame.ball.confidence])
      else ball.fill(0)
      try {
        const engine = contextRef.current, locked = engine.trackRim(rim, candidate, dt)
        const entry = sessionRef.current
        if (entry && frame.timestamp < startedRef.current) return
        if (entry?.workout && frame.timestamp >= startedRef.current + drillRef.current[3] * 1000) return
        visualBall.observe(frame.ball, frame.timestamp)
        const pose = performance.now() - poseTimeRef.current < 500 ? poseRef.current : emptyPoseRef.current
        const video = videoRef.current
        const aspect = video?.videoHeight ? video.videoWidth / video.videoHeight : 1
        const event = engine.trackActivity(activity, pose, ball, locked && entry?.workout?.mode !== 'crossover', dt, aspect)
        if (event % 2 === 1) {
          pulseRef.current = { x: activity[17], y: activity[18], time: performance.now() }
          if (entry) {
            entry.dribbles = Math.round(activity[5]); entry.maxDpm = Math.round(activity[7])
            if (entry.dribbles % 10 === 0) say(`${entry.dribbles} estimated dribbles`)
          }
        }
        if (event >= 2) {
          crossoverAtRef.current = performance.now()
          if (entry?.workout) entry.workout.crossovers++
          if (entry && !entry.workout) say('Crossover')
        }
        if (entry) {
          const working = workingRef.current
          if (activity[0] === 1) working.shooting = true
          if (activity[0] === 2) working.dribble = true
          entry.drillType = working.shooting && working.dribble ? 'mixed' : working.shooting ? 'shooting' : working.dribble ? 'dribble' : 'unknown'
        }
        if (!locked || !bodyModeRef.current) { ballState.fill(0); return }
        const result = engine.trackBall(ballState, rim, ball, dt)
        if (entry && (result === 1 || result === 2)) {
          entry.attempted++; if (result === 1) entry.made++
          shotToastRef.current = { made: result === 1, time: performance.now() }
          say(result === 1 ? 'Estimated make' : 'Estimated miss')
        }
      } catch (error) {
        console.error('Blood basketball tracking failed; using JavaScript:', error)
        contextRef.current = fallbackContext; rim.fill(0); ballState.fill(0)
        activity[0] = 0; activity[3] = 0; activity[6] = 0; activity[8] = 0; activity[20] = 0; trail.clear()
        setDetectorStatus('Tracking restarted using the JavaScript fallback.')
      }
    }
    const onError = (message: string) => {
      if (!active) return
      console.error('Basketball detection unavailable:', message)
      rim.fill(0); ballState.fill(0)
      activity[0] = 0; activity[3] = 0; activity[6] = 0; activity[8] = 0; activity[20] = 0
      trail.clear(); visualBall.reset(); detectionTimeRef.current = 0
      setDetectorStatus('Ball and hoop detection unavailable. Form tracking is still active.')
    }
    let detector: BasketballDetector | null = null
    try { detector = new BasketballDetector(onFrame, onError, () => { if (active) setDetectorStatus('') }); basketballRef.current = detector }
    catch (error) { onError(error instanceof Error ? error.message : 'Unable to start basketball detection.') }
    return () => {
      active = false; detector?.close()
      if (basketballRef.current === detector) basketballRef.current = null
      rim.fill(0); ballState.fill(0); activity.fill(0); trail.clear(); visualBall.reset(); detectionTimeRef.current = 0
    }
  }, [running])

  useEffect(() => {
    if (!running) return
    let active = true, frame = 0, inferenceTimer = 0, lastVideo = -1, lastFrame = 0, lastPose = 0, pendingPose = 0
    const renderGate = new FrameGate(1000 / 60)
    const raw = rawRef.current, filtered = filteredRef.current, previous = previousRef.current, velocity = velocityRef.current
    const canvas = canvasRef.current, ctx = canvas?.getContext('2d')
    let canvasWidth = 0, canvasHeight = 0
    const resizeCanvas = () => {
      if (!canvas) return
      const rect = canvas.getBoundingClientRect()
      canvasWidth = rect.width; canvasHeight = rect.height
    }
    resizeCanvas()
    const observer = canvas && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resizeCanvas) : null
    if (canvas) observer?.observe(canvas)
    if (!observer) window.addEventListener('resize', resizeCanvas)
    const fail = (error: Error) => {
      if (!active) return
      active = false
      console.error('Pose tracking failed:', error)
      detectorRef.current?.close(); detectorRef.current = null; detectorPromiseRef.current = null
      requestRef.current++; const saveError = finishSession(false); stopMedia(); setRunning(false); setLoading(false)
      setStatus(`Tracking failed. ${saveError ? `${saveError} ` : ''}Tap the center button to retry.`)
    }
    const onPose = (landmarks: Parameters<PoseTracker['update']>[0], timestamp: number) => {
      if (!active) return
      trackerRef.current.update(landmarks, raw, filtered, timestamp)
      if (!initializedRef.current) { filtered.set(raw); previous.set(raw); velocity.fill(0); initializedRef.current = true }
      pendingPose = timestamp
    }
    const submitInference = () => {
      inferenceTimer = 0
      if (!active) return
      const video = videoRef.current
      if (!video || video.readyState < 2) return
      const now = performance.now()
      basketballRef.current?.submit(video, now)
      if (detectorRef.current && video.currentTime !== lastVideo) {
        lastVideo = video.currentTime
        detectorRef.current.submit(video, now, onPose, fail)
      }
    }
    const tick = (now: number) => {
      if (!active) return
      const video = videoRef.current
      if (video && video.readyState >= 2 && !inferenceTimer) inferenceTimer = window.setTimeout(submitInference, 0)
      if (detectionTimeRef.current && now - detectionTimeRef.current > 2000) {
        rimRef.current.fill(0); ballRef.current.fill(0); activityRef.current[0] = 0; trailRef.current.clear(); visualBallRef.current.reset(); detectionTimeRef.current = 0
      }
      if (!active) return
      if (renderGate.ready(now) && video && video.readyState >= 2) {
        const timedEntry = sessionRef.current
        const drillEngine = bloodDrillRef.current, drill = drillRef.current
        if (timedEntry?.workout && drillEngine && drill[1] === 1) {
          if (canvasWidth > 0 && canvasHeight > 0 && video.videoHeight) {
            const aspect = video.videoWidth / video.videoHeight
            const imageHeight = Math.max(canvasWidth, canvasHeight * aspect) / aspect
            const top = (canvasHeight - imageHeight) / 2
            drill[12] = Math.max(.02, Math.min(.25, (canvasWidth / (2 * imageHeight) - .11) / aspect))
            const minY = (.11 * imageHeight - top) / imageHeight
            const maxY = (canvasHeight - .11 * imageHeight - top) / imageHeight
            drill[13] = Math.max(minY, Math.min(maxY, timedEntry.workout.mode === 'agility' ? .8 : .65))
          }
          const elapsed = Math.max(0, (now - startedRef.current) / 1000)
          const event = drillEngine.step(drill, elapsed, 0, 0, false, 1)
          timedEntry.workout.combo = drill[10]
          const remaining = Math.ceil(drill[3] - drill[2])
          if (remaining > 0 && remaining <= 3 && remaining !== lastTickRef.current) {
            lastTickRef.current = remaining; cuesRef.current.play('tick')
          }
          if (event === 2) {
            timedEntry.workout.completed = true
            cuesRef.current.play('finish'); finishSession(true)
          }
        }
        const dt = lastFrame ? Math.max(1 / 120, Math.min(.1, (now - lastFrame) / 1000)) : 1 / 60
        lastFrame = now
        try {
          let ball: { x: number; y: number } | null
          try {
            if (initializedRef.current) smootherRef.current(raw, filtered, previous, velocity, dt)
            ball = visualBallRef.current.update(now, dt, smootherRef.current)
          } catch (error) {
            if (smootherRef.current === smoothPose) throw error
            console.error('Blood smoothing failed; using JavaScript:', error)
            smootherRef.current = smoothPose
            if (initializedRef.current) smoothPose(raw, filtered, previous, velocity, dt)
            ball = visualBallRef.current.update(now, dt, smoothPose)
          }
          for (let i = 0; i < JOINTS; i++) filtered[i * STRIDE + 3] = now - poseTimeRef.current < 500 || pendingPose ? raw[i * STRIDE + 3] : 0
          const aspect = video.videoHeight ? video.videoWidth / video.videoHeight : 1
          const entry = sessionRef.current, activity = activityRef.current
          if (pendingPose) {
            const pose = poseRef.current, previousPose = previousPoseRef.current, output = formOutputRef.current
            for (let i = 0; i < JOINTS; i++) {
              pose[i * 3] = filtered[i * STRIDE]; pose[i * 3 + 1] = filtered[i * STRIDE + 1]
              pose[i * 3 + 2] = trackerRef.current.confidence[i]
            }
            poseTimeRef.current = pendingPose
            const poseDt = lastPose ? Math.max(.001, Math.min(.5, (pendingPose - lastPose) / 1000)) : 1 / 30
            lastPose = pendingPose; pendingPose = 0
            let formMode: BodyMode
            try {
              bodyModeRef.current = contextRef.current.bodyMode(pose)
              formMode = contextRef.current.formFrame(pose, previousPose, output, poseDt, aspect)
            } catch (error) {
              console.error('Blood form solver failed; using JavaScript:', error)
              contextRef.current = fallbackContext
              bodyModeRef.current = fallbackContext.bodyMode(pose)
              formMode = fallbackContext.formFrame(pose, previousPose, output, poseDt, aspect)
            }
            previousPose.set(pose)
            formScoreRef.current = formMode ? Math.round(output[0]) : null
            if (entry?.workout && drillEngine && drill[1] === 1 && lastPose >= startedRef.current) {
              const workout = entry.workout
              if (workout.mode === 'spot-up') {
                if (!formMode) releaseRef.current = 0
                else if (output[1] < 125 && !releaseRef.current) releaseRef.current = lastPose
                else if (releaseRef.current && (output[1] > 145 || lastPose - releaseRef.current > 3000)) {
                  const duration = lastPose - releaseRef.current
                  if (output[1] > 145 && duration >= 180 && duration <= 3000)
                    workout.fastestReleaseMs = Math.round(Math.min(workout.fastestReleaseMs ?? duration, duration))
                  releaseRef.current = 0
                }
              } else {
                let x = 0, y = 0, best = Infinity, valid = false
                const first = workout.mode === 'agility' ? 27 : 15
                for (let i = first; i <= first + 1; i++) {
                  if (pose[i * 3 + 2] < .5) continue
                  const dx = (pose[i * 3] - drill[4]) * aspect, dy = pose[i * 3 + 1] - drill[5]
                  const distance = dx * dx + dy * dy
                  if (distance < best) { best = distance; x = pose[i * 3]; y = pose[i * 3 + 1]; valid = true }
                }
                if (workout.mode === 'crossover' && ball && now - detectionTimeRef.current < 500) {
                  const dx = (ball.x - drill[4]) * aspect, dy = ball.y - drill[5]
                  if (dx * dx + dy * dy < best) { x = ball.x; y = ball.y; valid = true }
                }
                if (drillEngine.step(drill, Math.max(drill[2], (now - startedRef.current) / 1000), x, y, valid, aspect) === 1) cuesRef.current.play('hit')
                workout.targets = drill[8]; workout.combo = drill[10]
                workout.averageReactionMs = drill[8] ? Math.round(drill[9] / drill[8]) : null
                if (workout.mode === 'agility') {
                  const visible = pose[23 * 3 + 2] >= .5 && pose[24 * 3 + 2] >= .5 && pose[11 * 3 + 2] >= .5 && pose[12 * 3 + 2] >= .5 && pose[27 * 3 + 2] >= .5 && pose[28 * 3 + 2] >= .5
                  if (visible) {
                    const hipX = (pose[23 * 3] + pose[24 * 3]) / 2
                    if (slideRef.current.timestamp && lastPose - slideRef.current.timestamp <= 500)
                      workout.slideDistance += Math.abs(hipX - slideRef.current.x) * aspect
                    slideRef.current.x = hipX; slideRef.current.timestamp = lastPose
                    const hipY = (pose[23 * 3 + 1] + pose[24 * 3 + 1]) / 2
                    const shoulderY = (pose[11 * 3 + 1] + pose[12 * 3 + 1]) / 2
                    const ankleY = (pose[27 * 3 + 1] + pose[28 * 3 + 1]) / 2
                    if (ankleY - shoulderY > .05) {
                      const drop = Math.max(0, Math.min(1, (hipY - shoulderY) / (ankleY - shoulderY)))
                      workout.hipDrop = Math.max(workout.hipDrop ?? 0, drop)
                    }
                  } else slideRef.current.timestamp = 0
                }
              }
            }
            const score = activity[0] === 2 ? activity[15] >= 0 ? activity[15] : null : formScoreRef.current
            if (entry && lastPose >= startedRef.current && score !== null) {
              const working = workingRef.current
              working.scoreSum += score; working.scoreCount++
              entry.formScore = Math.round(working.scoreSum / working.scoreCount)
            }
          }
          if (now - poseTimeRef.current >= 500) bodyModeRef.current = 0
          if (entry?.workout && drill[1] === 1 && now - hudUpdateRef.current >= 200) {
            hudUpdateRef.current = now
            const workout = entry.workout, remaining = Math.ceil(drill[3] - drill[2])
            const metric = workout.mode === 'spot-up' ? `${entry.made}/${entry.attempted} · ${entry.attempted ? Math.round(entry.made / entry.attempted * 100) : 0}% · release ${workout.fastestReleaseMs ?? '—'}ms`
              : workout.mode === 'crossover' ? `${workout.targets} targets · ${workout.crossovers} crossovers · ${Math.round(activity[6])} DPM · ${workout.combo} combo · ${workout.averageReactionMs ?? '—'}ms avg`
              : `${workout.targets} touches · ${workout.slideDistance.toFixed(2)} screen heights · hip drop ${workout.hipDrop === null ? '—' : `${Math.round(workout.hipDrop * 100)}%`} · ${workout.averageReactionMs ?? '—'}ms avg · ${workout.combo} combo`
            setDrillHud(`${remaining}s · ${metric}`)
          }
          const trail = trailRef.current
          trail.expire(now)
          if (ball) trail.add(ball.x, ball.y, now)
          if (canvas && ctx) {
            const dpr = window.devicePixelRatio || 1
            const width = Math.round(canvasWidth * dpr), height = Math.round(canvasHeight * dpr)
            if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height }
            draw(ctx, filtered, width, height, aspect, bodyModeRef.current, rimRef.current, activity, trail, ball, pulseRef.current, crossoverAtRef.current, shotToastRef.current, entry, now, drill)
          }
        } catch (error) {
          fail(error instanceof Error ? error : new Error('Rendering failed.')); return
        }
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => {
      active = false; cancelAnimationFrame(frame); clearTimeout(inferenceTimer)
      observer?.disconnect()
      if (!observer) window.removeEventListener('resize', resizeCanvas)
    }
  }, [running, finishSession, stopMedia])

  const openExport = () => {
    const entry = sessionRef.current ?? latest
    if (!entry) return
    setCard(null); setSummary({ ...entry }); setShareMessage('')
  }
  const downloadCard = () => {
    if (!card) return
    const url = URL.createObjectURL(card), anchor = document.createElement('a')
    anchor.href = url; anchor.download = card.name; anchor.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 60000)
  }
  const share = async () => {
    if (!card) return
    if (!navigator.share || !navigator.canShare?.({ files: [card] })) { downloadCard(); return }
    try { await navigator.share({ title: 'FormLab session', files: [card] }) }
    catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return
      console.error('Sharing failed:', error); setShareMessage('Sharing failed. Use Save PNG instead.')
    }
  }
  const retrySave = () => {
    if (!summary) return
    try { saveSession(summary); setSaveMessage('Session statistics saved on this device.') }
    catch (error) { setSaveMessage(`Could not save session: ${error instanceof Error ? error.message : 'unknown error'}`) }
  }

  return <main className="hud">
    <video ref={videoRef} className="camera-feed" muted playsInline />
    <canvas ref={canvasRef} className="pose-canvas" aria-label="Pose tracking overlay" />
    <div className="vignette" aria-hidden="true"/>
    <div className="drill-controls">
      <label className="drill-picker">Workout
        <select aria-label="Workout mode" value={workoutMode} disabled={sessionActive} onChange={event => setWorkoutMode(event.target.value as WorkoutMode)}>
          {Object.entries(workoutLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      {sessionActive && drillHud && <div className="drill-hud" role="timer">{drillHud}</div>}
    </div>
    <div className="bottom-zone">
      {(status || detectorStatus) && <div className="status-message" role="status">{status || detectorStatus}</div>}
      <div className="session-controls">
        <button className="footer-button" aria-label="Past sessions" disabled={sessionActive || loading} onClick={() => setHistory('sessions')}><Clapperboard size={21}/></button>
        <div className="start-wrap"><button className={`start-button ${sessionActive ? 'stop-button' : ''}`} disabled={loading} aria-label={sessionActive ? 'Stop session' : 'Start session'} onClick={() => sessionActive ? finishSession(true) : void startSession()}>{loading ? <span className="spinner"/> : sessionActive ? <Square size={23} fill="currentColor"/> : <span className="record-dot"/>}</button></div>
        <button className="footer-button" aria-label="Export score card" disabled={!sessionActive && !latest} onClick={openExport}><Download size={21}/></button>
      </div>
    </div>
    {history === 'sessions' && <SessionHistory onClose={() => setHistory(null)} onVideos={() => setHistory('videos')}/>}
    {history === 'videos' && <RecordingHistory onClose={() => setHistory('sessions')}/>}
    {summary && <div className="sheet-backdrop" onClick={() => setSummary(null)}>
      <section ref={sheetRef} tabIndex={-1} className="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title" onClick={event => event.stopPropagation()} onKeyDown={event => {
        if (event.key === 'Escape') setSummary(null)
        if (event.key === 'Tab') {
          const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled)'))
          const first = controls[0], last = controls[controls.length - 1]
          if (event.shiftKey && (document.activeElement === first || document.activeElement === event.currentTarget)) { event.preventDefault(); last?.focus() }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
        }
      }}>
        <div className="sheet-handle"/><button className="sheet-close" aria-label="Close session summary" onClick={() => setSummary(null)}><X size={19}/></button>
        <div className="sheet-eyebrow"><span className="live-dot"/> SESSION ESTIMATES</div>
        <h1 id="sheet-title">That’s your <em>work.</em></h1>
        <p className="sheet-subtitle">{summary.drillType} session · {new Date(summary.date).toLocaleString()}</p>
        {saveMessage && !sessionActive && <p className="recording-result" role="status">{saveMessage}</p>}
        {saveMessage.startsWith('Could not') && !sessionActive && <button className="copy-button" onClick={retrySave}>Retry saving statistics</button>}
        <div className="summary-score"><div><span>FORM / AGILITY SCORE</span><strong>{summary.formScore === null ? '—' : <>{summary.formScore}<small>%</small></>}</strong></div><div className="score-orbit"><Activity size={29}/></div></div>
        <div className="summary-grid"><div><span>SHOTS MADE / ATTEMPTED</span><strong>{summary.made}/{summary.attempted}</strong><small>Estimated outcomes</small></div><div><span>DRIBBLES</span><strong>{summary.dribbles}</strong><small>Max {summary.maxDpm} DPM</small></div></div>
        {summary.workout && <p className="summary-note">{workoutLabels[summary.workout.mode]}{summary.workout.completed ? '' : ' · stopped early'} · Targets {summary.workout.targets} · Avg Reaction {summary.workout.averageReactionMs === null ? '—' : `${summary.workout.averageReactionMs}ms`} · Combo {summary.workout.combo}
          {summary.workout.mode === 'spot-up' && ` · FG ${summary.attempted ? Math.round(summary.made / summary.attempted * 100) : 0}% · Fastest estimated release ${summary.workout.fastestReleaseMs === null ? '—' : `${summary.workout.fastestReleaseMs}ms`}`}
          {summary.workout.mode === 'crossover' && ` · ${summary.workout.crossovers} crossovers`}
          {summary.workout.mode === 'agility' && ` · Slide ${summary.workout.slideDistance.toFixed(2)} screen heights · Hip drop ${summary.workout.hipDrop === null ? '—' : `${Math.round(summary.workout.hipDrop * 100)}%`}`}
        </p>}
        <p className="summary-note">Tracking is experimental. Missed detections and incorrect counts are possible. No new video is saved.</p>
        <button className="share-primary" disabled={!card} onClick={() => void share()}><Share2 size={18}/> Share score card <span>↗</span></button>
        <button className="copy-button" disabled={!card} onClick={downloadCard}>Save score card as PNG</button>
        <button className="copy-button" aria-pressed={voiceEnabled} onClick={() => { voiceRef.current = !voiceRef.current; setVoiceEnabled(voiceRef.current); if (!voiceRef.current && 'speechSynthesis' in window) window.speechSynthesis.cancel() }}>Voice cues: {voiceEnabled ? 'on' : 'off'}</button>
        {shareMessage && <p className="share-message" role="status">{shareMessage}</p>}
      </section>
    </div>}
  </main>
}

export default App
