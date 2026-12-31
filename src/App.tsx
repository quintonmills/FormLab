import { useCallback, useEffect, useRef, useState } from 'react'
import { Activity, Clapperboard, Copy, Share2, Square, Upload, X } from 'lucide-react'
import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision'
import { drawCameraRecording } from './engine/composite'
import { fallbackContext } from './engine/context'
import type { BodyMode, ContextEngine } from './engine/context'
import { BasketballDetector } from './engine/detector'
import type { DetectionFrame } from './engine/detector'
import { advancePhase, JOINTS, PHASES, STRIDE } from './engine/jsFallback'
import type { Metrics, Mode, Phase, PhaseAdvance, Smoother } from './engine/jsFallback'
import { PoseTracker } from './engine/poseTracker'
import { beginRecording } from './engine/recordings'
import type { RecordingCapture, ShotResult } from './engine/recordings'
import { createSmoother, smoothPose } from './engine/wasm'
import { RecordingHistory } from './components/RecordingHistory'
import './App.css'

type Source = 'camera' | 'video'
type Blueprint = { name: string; mode: Mode; arc: number }
type SessionStats = { count: number; scoreSum: number; angleSum: number; angleCount: number; elbowSum: number; elbowCount: number }
type Summary = { blueprint: Blueprint; count: number; score: number | null; angle: number | null; elbow: number | null }
const BLUEPRINT: Blueprint = { name: 'Pro Guard', mode: 'shot', arc: 48 }
const EDGES = [[11,12],[11,13],[13,15],[12,14],[14,16],[11,23],[12,24],[23,24],[23,25],[25,27],[24,26],[26,28],[27,31],[28,32]]
type BallPoint = { x: number; y: number; time: number }
type HoopStats = { made: number; attempted: number; last: { outcome: 'make' | 'miss'; score: number | null; angle: number | null; time: number } | null }
const newStats = (): SessionStats => ({ count: 0, scoreSum: 0, angleSum: 0, angleCount: 0, elbowSum: 0, elbowCount: 0 })
const formatAngle = (value: number | null) => value === null ? '—' : `${Math.round(value)}°`
const average = (sum: number, count: number) => count ? Math.round(sum / count) : null

function makeSummary(stats: SessionStats, blueprint: Blueprint): Summary {
  return { blueprint, count: stats.count, score: average(stats.scoreSum, stats.count), angle: average(stats.angleSum, stats.angleCount), elbow: average(stats.elbowSum, stats.elbowCount) }
}

function draw(ctx: CanvasRenderingContext2D, p: Float32Array, width: number, height: number, mode: Mode, aspect: number, bodyMode: BodyMode, leftHand: boolean, rim: Float32Array, trail: readonly BallPoint[], stats: HoopStats, now: number) {
  ctx.clearRect(0, 0, width, height)
  const imageWidth = Math.max(width, height * aspect)
  const imageHeight = imageWidth / aspect
  const left = (width - imageWidth) / 2, top = (height - imageHeight) / 2
  const x = (i: number) => left + p[i * STRIDE] * imageWidth
  const y = (i: number) => top + p[i * STRIDE + 1] * imageHeight
  const seen = (i: number) => p[i * STRIDE + 3] >= .35
  const line = Math.max(2, width / 260)
  ctx.lineWidth = line; ctx.lineCap = 'round'; ctx.lineJoin = 'round'
  ctx.strokeStyle = '#a8ff76'; ctx.shadowColor = '#8aff5b'; ctx.shadowBlur = 12
  for (const [a, b] of EDGES) {
    if (bodyMode !== 2 && (a > 16 || b > 16)) continue
    if (!seen(a) || !seen(b)) continue
    ctx.beginPath(); ctx.moveTo(x(a), y(a)); ctx.lineTo(x(b), y(b)); ctx.stroke()
  }
  ctx.shadowBlur = 0
  for (const i of [11,12,13,14,15,16,23,24,25,26,27,28]) {
    if (bodyMode !== 2 && i > 16) continue
    if (!seen(i)) continue
    ctx.fillStyle = '#d7ffc1'; ctx.beginPath(); ctx.arc(x(i), y(i), line * 1.35, 0, Math.PI * 2); ctx.fill()
  }
  const joint = mode === 'shot' ? leftHand ? 13 : 14 : leftHand ? 25 : 26
  const a = mode === 'shot' ? leftHand ? 11 : 12 : leftHand ? 23 : 24
  const b = mode === 'shot' ? leftHand ? 15 : 16 : leftHand ? 27 : 28
  if (seen(a) && seen(joint) && seen(b)) {
    const start = Math.atan2(y(a) - y(joint), x(a) - x(joint))
    const end = Math.atan2(y(b) - y(joint), x(b) - x(joint))
    let delta = (end - start + Math.PI * 3) % (Math.PI * 2) - Math.PI
    ctx.strokeStyle = '#d4ffc4'; ctx.lineWidth = Math.max(1.5, line * .65)
    ctx.beginPath(); ctx.arc(x(joint), y(joint), imageHeight * .035, start, start + delta, delta < 0); ctx.stroke()
  }
  if (rim[0] >= 1) {
    ctx.strokeStyle = '#b7ff83'; ctx.lineWidth = line
    ctx.strokeRect(left + (rim[3] - rim[5] / 2) * imageWidth, top + (rim[4] - rim[6] / 2) * imageHeight, rim[5] * imageWidth, rim[6] * imageHeight)
    if (trail.length > 1) {
      ctx.strokeStyle = '#faffc4'; ctx.lineWidth = Math.max(2, line)
      ctx.shadowColor = '#b7ff83'; ctx.shadowBlur = 10
      ctx.beginPath()
      trail.forEach((point, index) => {
        const px = left + point.x * imageWidth, py = top + point.y * imageHeight
        if (index === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py)
      })
      ctx.stroke(); ctx.shadowBlur = 0
    }
    const text = `${stats.made} / ${stats.attempted} · ${stats.attempted ? Math.round(stats.made / stats.attempted * 100) : 0}% FG (est.)`
    ctx.font = `bold ${Math.max(14, width * .035)}px sans-serif`
    const pad = Math.max(12, width * .03), boxWidth = ctx.measureText(text).width + pad * 2
    const boxHeight = Math.max(35, width * .09), bx = (width - boxWidth) / 2, by = Math.max(38, height * .06)
    ctx.fillStyle = 'rgba(0,0,0,.75)'; ctx.fillRect(bx, by, boxWidth, boxHeight)
    ctx.fillStyle = '#d9ffc2'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
    ctx.fillText(text, width / 2, by + boxHeight / 2)
    if (stats.last && now - stats.last.time < 1800) {
      const { outcome, score, angle } = stats.last
      const detail = `${outcome.toUpperCase()}? · FORM ${score === null ? '—' : `${score}%`} · ENTRY ${angle === null ? '—' : `${Math.round(angle)}°`}`
      const detailWidth = ctx.measureText(detail).width + pad * 2
      ctx.fillStyle = 'rgba(0,0,0,.75)'; ctx.fillRect((width - detailWidth) / 2, by + boxHeight + 5, detailWidth, boxHeight)
      ctx.fillStyle = '#d9ffc2'; ctx.fillText(detail, width / 2, by + boxHeight * 1.5 + 5)
    }
    ctx.textAlign = 'start'; ctx.textBaseline = 'alphabetic'
  }
}

function shareUrl(summary: Summary) {
  const url = new URL(window.location.href)
  url.search = ''
  url.searchParams.set('mode', summary.blueprint.mode)
  if (summary.score !== null) url.searchParams.set('score', String(summary.score))
  if (summary.blueprint.mode === 'shot' && summary.angle !== null) url.searchParams.set('arc', String(summary.angle))
  if (summary.elbow !== null) url.searchParams.set('elbow', String(summary.elbow))
  return url.toString()
}

async function createCard(summary: Summary): Promise<File> {
  const canvas = document.createElement('canvas'); canvas.width = 1080; canvas.height = 1920
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Unable to create the score card.')
  const bg = ctx.createLinearGradient(0, 0, 1080, 1920); bg.addColorStop(0, '#18281c'); bg.addColorStop(1, '#080e0a')
  ctx.fillStyle = bg; ctx.fillRect(0, 0, 1080, 1920)
  ctx.fillStyle = '#b7ff83'; ctx.font = 'bold 42px sans-serif'; ctx.fillText('◉  FORMLAB', 80, 130)
  ctx.fillStyle = '#a8b8a9'; ctx.font = '28px sans-serif'; ctx.fillText('FORM IS A SKILL. TRAIN IT.', 80, 205)
  ctx.fillStyle = '#f2f7ef'; ctx.font = 'bold 70px sans-serif'; ctx.fillText(summary.blueprint.name.toUpperCase(), 80, 380)
  ctx.fillStyle = '#9cad9d'; ctx.font = '30px sans-serif'; ctx.fillText('BLUEPRINT MATCH', 80, 580)
  ctx.fillStyle = '#c9ff8d'; ctx.font = 'bold 240px sans-serif'; ctx.fillText(summary.score === null ? '—' : `${summary.score}%`, 65, 835)
  ctx.fillStyle = '#f2f7ef'; ctx.font = '40px sans-serif'
  ctx.fillText(`${summary.blueprint.mode === 'shot' ? 'Arm angle' : 'Knee angle'}  ${formatAngle(summary.angle)}`, 80, 1060)
  ctx.fillText(`Elbow angle  ${formatAngle(summary.elbow)}`, 80, 1160)
  ctx.fillText(`${summary.count} completed ${summary.blueprint.mode === 'shot' ? 'shots' : 'reps'}`, 80, 1260)
  ctx.fillStyle = '#a6b8a6'; ctx.font = '30px sans-serif'; ctx.fillText('CHALLENGE A FRIEND  /  FORMLAB', 80, 1760)
  ctx.font = '23px sans-serif'; ctx.fillText('Heuristic estimates; not professional or medical advice.', 80, 1820)
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error('Unable to create the score card.')
  return new File([blob], 'formlab-score.png', { type: 'image/png' })
}

function App() {
  const blueprint = BLUEPRINT
  const [source, setSource] = useState<Source>('camera')
  const [running, setRunning] = useState(false)
  const [status, setStatus] = useState('')
  const [detectorError, setDetectorError] = useState('')
  const [summary, setSummary] = useState<Summary | null>(null)
  const [card, setCard] = useState<File | null>(null)
  const [shareMessage, setShareMessage] = useState('')
  const [recordingMessage, setRecordingMessage] = useState('')
  const [toast, setToast] = useState<{ score: number; text: string } | null>(null)
  const [loading, setLoading] = useState(true)
  const [recordingActive, setRecordingActive] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const recordingCanvasRef = useRef<CanvasRenderingContext2D | null>(null)
  const sheetRef = useRef<HTMLElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const recordingRef = useRef<RecordingCapture | null>(null)
  const urlRef = useRef<string | null>(null)
  const requestRef = useRef(0)
  const detectorRef = useRef<PoseLandmarker | null>(null)
  const detectorPromiseRef = useRef<Promise<PoseLandmarker> | null>(null)
  const smootherRef = useRef<Smoother>(smoothPose)
  const trackerRef = useRef(new PoseTracker())
  const contextRef = useRef<ContextEngine>(fallbackContext)
  const basketballRef = useRef<BasketballDetector | null>(null)
  const bodyModeRef = useRef<BodyMode>(0)
  const poseRef = useRef(new Float32Array(JOINTS * 3))
  const previousPoseRef = useRef(new Float32Array(JOINTS * 3))
  const formOutputRef = useRef(new Float32Array(8))
  const formScoreRef = useRef<number | null>(null)
  const rimRef = useRef(new Float32Array(7))
  const ballRef = useRef(new Float32Array(6))
  const trailRef = useRef<BallPoint[]>([])
  const hoopStatsRef = useRef<HoopStats>({ made: 0, attempted: 0, last: null })
  const shotResultsRef = useRef<ShotResult[]>([])
  const recordingActiveRef = useRef(false)
  const recordingStartedRef = useRef(0)
  const detectionTimeRef = useRef(0)
  const phaseStateRef = useRef(new Float32Array(3))
  const advanceRef = useRef<PhaseAdvance>(advancePhase)
  const rawRef = useRef(new Float32Array(JOINTS * STRIDE))
  const filteredRef = useRef(new Float32Array(JOINTS * STRIDE))
  const previousRef = useRef(new Float32Array(JOINTS * STRIDE))
  const velocityRef = useRef(new Float32Array(JOINTS * STRIDE))
  const initializedRef = useRef(false)
  const statsRef = useRef(newStats())
  const releaseRef = useRef<Metrics | null>(null)
  const depthRef = useRef<Metrics | null>(null)
  const toastTimerRef = useRef<number | null>(null)
  const challenge = new URLSearchParams(window.location.search).get('score')?.replace(/[^0-9]/g, '').slice(0, 3)

  useEffect(() => {
    let active = true
    createSmoother().then(e => { if (active) { smootherRef.current = e.smooth; advanceRef.current = e.advance; contextRef.current = e.context } })
      .catch(error => { console.error('Blood Wasm unavailable:', error) })
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (!summary || summary.score === null) return
    let active = true
    createCard(summary).then(file => { if (active) setCard(file) })
      .catch(error => { console.error('Score card creation failed:', error); if (active) setShareMessage('Could not create the card. You can still copy the link.') })
    return () => { active = false }
  }, [summary])

  useEffect(() => {
    if (!summary) return
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    sheetRef.current?.focus()
    return () => { previousFocus?.focus() }
  }, [summary])

  const stopMedia = useCallback(() => {
    recordingCanvasRef.current = null
    streamRef.current?.getTracks().forEach(track => track.stop()); streamRef.current = null
    const video = videoRef.current
    if (video) { video.pause(); video.srcObject = null; video.removeAttribute('src'); video.load() }
    const canvas = canvasRef.current
    if (canvas) canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height)
    if (urlRef.current) URL.revokeObjectURL(urlRef.current)
    urlRef.current = null
  }, [])

  useEffect(() => () => {
    requestRef.current++
    const recording = recordingRef.current; recordingRef.current = null
    if (recording) void recording.stop(shotResultsRef.current).catch(error => console.error('Could not save recording on exit:', error))
    stopMedia()
    const detector = detectorRef.current, pending = detectorPromiseRef.current
    detectorRef.current = null; detectorPromiseRef.current = null
    if (detector) detector.close()
    else if (pending) void pending.then(result => result.close(), error => console.error('Pose tracking initialization failed:', error))
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current)
  }, [stopMedia])

  const resetTracking = useCallback(() => {
    trackerRef.current.reset(); phaseStateRef.current[0] = 0; phaseStateRef.current[2] = 0
    initializedRef.current = false; releaseRef.current = null; depthRef.current = null
    poseRef.current.fill(0); previousPoseRef.current.fill(0); bodyModeRef.current = 0; formScoreRef.current = null
    rimRef.current.fill(0); ballRef.current.fill(0); trailRef.current = []; detectionTimeRef.current = 0
  }, [])

  const loadDetector = useCallback(async () => {
    if (detectorRef.current) return detectorRef.current
    if (!detectorPromiseRef.current) detectorPromiseRef.current = (async () => {
      const files = await FilesetResolver.forVisionTasks('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/wasm')
      return PoseLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task' },
        runningMode: 'VIDEO', numPoses: 1,
      })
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
    stopMedia(); resetTracking(); setRunning(false); setLoading(true); setStatus('')
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera access requires HTTPS or localhost.')
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false })
      if (request !== requestRef.current) { stream.getTracks().forEach(track => track.stop()); return false }
      const video = videoRef.current
      if (!video) { stream.getTracks().forEach(track => track.stop()); throw new Error('Video element unavailable.') }
      stream.getVideoTracks().forEach(track => track.addEventListener('ended', () => {
        if (streamRef.current !== stream) return
        const currentRequest = ++requestRef.current
        const recording = recordingRef.current; recordingRef.current = null
        recordingActiveRef.current = false
        const finishing = recording?.stop(shotResultsRef.current)
        stopMedia(); setRunning(false); setRecordingActive(false); setLoading(Boolean(finishing))
        setStatus('Camera stopped unexpectedly. Tap Record to retry.')
        if (finishing) void finishing.then(() => {
          if (requestRef.current === currentRequest) setStatus('Camera stopped unexpectedly. The recording was saved. Tap Record to retry.')
        }).catch(error => {
          if (requestRef.current === currentRequest) setStatus(`Camera stopped and recording could not be saved: ${error instanceof Error ? error.message : 'unknown error'}`)
        }).finally(() => { if (requestRef.current === currentRequest) setLoading(false) })
      }, { once: true }))
      streamRef.current = stream; video.srcObject = stream; video.loop = false
      await video.play()
      if (request !== requestRef.current) return false
      setSource('camera'); setRunning(true)
      await loadDetector()
      if (request !== requestRef.current) return false
      setLoading(false)
      return true
    } catch (error) {
      if (request === requestRef.current) {
        stopMedia(); setRunning(false); setLoading(false)
        const message = error instanceof Error && error.name === 'NotAllowedError' ? 'Camera permission denied. Allow camera access in your browser' : `Camera or tracking unavailable: ${error instanceof Error ? error.message : 'unknown error'}`
        setStatus(`${message}. Tap Record to retry.`)
      }
      return false
    }
  }, [loadDetector, resetTracking, stopMedia])

  useEffect(() => {
    let active = true
    queueMicrotask(() => { if (active) void openCamera() })
    return () => { active = false }
  }, [openCamera])

  const startRecording = useCallback(async () => {
    if (!streamRef.current && !await openCamera()) return
    const request = ++requestRef.current
    setLoading(true); setStatus(''); setToast(null)
    statsRef.current = newStats(); phaseStateRef.current.fill(0)
    releaseRef.current = null; depthRef.current = null
    shotResultsRef.current = []; hoopStatsRef.current = { made: 0, attempted: 0, last: null }; ballRef.current.fill(0)
    try {
      const video = videoRef.current, overlay = canvasRef.current
      if (!video || !overlay || !streamRef.current) throw new Error('Camera or pose overlay unavailable.')
      const rect = overlay.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2)
      const width = Math.round(rect.width * dpr), height = Math.round(rect.height * dpr)
      if (overlay.width !== width || overlay.height !== height) { overlay.width = width; overlay.height = height }
      const output = document.createElement('canvas')
      output.width = overlay.width; output.height = overlay.height
      const ctx = output.getContext('2d')
      if (!ctx || typeof output.captureStream !== 'function') throw new Error('Recording with the pose overlay is not supported by this browser.')
      drawCameraRecording(ctx, video, overlay)
      const captureStream = output.captureStream(30)
      recordingCanvasRef.current = ctx
      const onRecordingFailure = (error: Error) => {
        console.error('Recording failed:', error)
        if (request !== requestRef.current) return
        requestRef.current++; recordingRef.current = null; recordingCanvasRef.current = null; recordingActiveRef.current = false
        setRecordingActive(false); setLoading(false); setStatus(`Recording failed: ${error.message}`)
      }
      let recording: RecordingCapture
      try { recording = await beginRecording(captureStream, 'camera', blueprint.name, onRecordingFailure) }
      catch (error) { captureStream.getTracks().forEach(track => track.stop()); throw error }
      if (request !== requestRef.current) { await recording.stop(); return }
      recordingRef.current = recording; recordingActiveRef.current = true; recordingStartedRef.current = performance.now()
      setRecordingActive(true); setLoading(false)
    } catch (error) {
      if (request === requestRef.current) {
        recordingCanvasRef.current = null; setLoading(false)
        setStatus(`Recording unavailable: ${error instanceof Error ? error.message : 'unknown error'}`)
      }
    }
  }, [blueprint, openCamera])

  const startVideo = useCallback(async (file: File) => {
    const request = ++requestRef.current
    stopMedia(); resetTracking(); setRunning(false); setLoading(true); setStatus('')
    statsRef.current = newStats(); phaseStateRef.current.fill(0)
    shotResultsRef.current = []; hoopStatsRef.current = { made: 0, attempted: 0, last: null }
    try {
      await loadDetector()
      if (request !== requestRef.current) return
      const video = videoRef.current
      if (!video) throw new Error('Video element unavailable.')
      urlRef.current = URL.createObjectURL(file); video.src = urlRef.current; video.loop = true
      await video.play()
      if (request !== requestRef.current) return
      setSource('video'); setRunning(true); setLoading(false)
      setStatus('Video analysis only; imported clips are not recorded.')
    } catch (error) {
      if (request === requestRef.current) {
        stopMedia(); setLoading(false)
        setStatus(`Video unavailable: ${error instanceof Error ? error.message : 'unknown error'}. Tap Record to open the camera.`)
      }
    }
  }, [loadDetector, resetTracking, stopMedia])

  const stop = useCallback(async () => {
    const request = ++requestRef.current
    const recording = recordingRef.current; recordingRef.current = null
    recordingActiveRef.current = false
    const finishing = recording?.stop(shotResultsRef.current)
    recordingCanvasRef.current = null
    if (source === 'video') { stopMedia(); setRunning(false) }
    setRecordingActive(false); setLoading(true); setToast(null)
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current)
    let message = source === 'video' ? 'Imported video was analyzed, not saved as a recording.' : 'No video was saved.'
    try { if (finishing) { await finishing; message = 'Recording saved on this device.' } }
    catch (error) { message = `Recording could not be saved: ${error instanceof Error ? error.message : 'unknown error'}` }
    if (request !== requestRef.current) return
    setLoading(false); setRecordingMessage(message)
    setCard(null); setSummary(makeSummary(statsRef.current, blueprint)); setShareMessage('')
    setStatus('')
    if (source === 'video') void openCamera()
  }, [blueprint, openCamera, source, stopMedia])

  useEffect(() => {
    if (!running) return
    let active = true, lastTimestamp = 0
    const rimState = rimRef.current, ballState = ballRef.current
    const onFrame = (frame: DetectionFrame) => {
      if (!active) return
      const dt = lastTimestamp ? Math.max(.001, Math.min(3, (frame.timestamp - lastTimestamp) / 1000)) : .1
      lastTimestamp = frame.timestamp; detectionTimeRef.current = performance.now()
      const rim = rimRef.current, candidate = frame.rim
        ? new Float32Array([frame.rim.x, frame.rim.y, frame.rim.width, frame.rim.height, frame.rim.confidence])
        : new Float32Array(5)
      const context = contextRef.current
      try {
        const locked = context.trackRim(rim, candidate, dt)
        if (!locked) { ballRef.current.fill(0); trailRef.current = []; return }
        if (frame.ball) {
          trailRef.current = [...trailRef.current.filter(point => frame.timestamp - point.time <= 2500), { x: frame.ball.x, y: frame.ball.y, time: frame.timestamp }].slice(-20)
        } else trailRef.current = trailRef.current.filter(point => frame.timestamp - point.time <= 1200)
        if (!bodyModeRef.current || (recordingActiveRef.current && frame.timestamp < recordingStartedRef.current)) { ballRef.current.fill(0); return }
        const ball = frame.ball ? new Float32Array([frame.ball.x, frame.ball.y, frame.ball.confidence]) : new Float32Array(3)
        const result = context.trackBall(ballRef.current, rim, ball, dt)
        if (result === 1 || result === 2) {
          const stats = hoopStatsRef.current
          stats.attempted++; if (result === 1) stats.made++
          const outcome = result === 1 ? 'make' : 'miss'
          const entryAngle = ballRef.current[5] < 0 ? null : ballRef.current[5]
          stats.last = { outcome, score: formScoreRef.current, angle: entryAngle, time: performance.now() }
          if (recordingActiveRef.current) shotResultsRef.current.push({
            outcome,
            timeMs: Math.max(0, Math.round(frame.timestamp - recordingStartedRef.current)),
            formScore: formScoreRef.current,
            entryAngle,
          })
        }
      } catch (error) {
        console.error('Blood basketball tracking failed:', error)
        contextRef.current = fallbackContext; rim.fill(0); ballRef.current.fill(0); trailRef.current = []
      }
    }
    const onError = (message: string) => {
      if (!active) return
      console.error('Basketball detection unavailable:', message)
      rimRef.current.fill(0); ballRef.current.fill(0); trailRef.current = []; detectionTimeRef.current = 0
      setDetectorError('Ball and hoop detection unavailable. Form tracking is still active.')
    }
    let detector: BasketballDetector | null = null
    try { detector = new BasketballDetector(onFrame, onError, () => { if (active) setDetectorError('') }); basketballRef.current = detector }
    catch (error) { onError(error instanceof Error ? error.message : 'Unable to start basketball detection.') }
    return () => {
      active = false; detector?.close()
      if (basketballRef.current === detector) basketballRef.current = null
      rimState.fill(0); ballState.fill(0); trailRef.current = []; detectionTimeRef.current = 0
    }
  }, [running, source])

  useEffect(() => {
    if (!running) return
    let frame = 0, lastVideo = -1, lastFrame = 0
    let previousPhase: Phase = 'Set'
    const raw = rawRef.current, filtered = filteredRef.current, previous = previousRef.current, velocity = velocityRef.current
    const failFrame = (label: string, error: unknown) => {
      console.error(label, error)
      const request = ++requestRef.current
      const recording = recordingRef.current; recordingRef.current = null
      recordingActiveRef.current = false
      const finishing = recording?.stop(shotResultsRef.current)
      stopMedia(); setRunning(false); setRecordingActive(false); setLoading(true)
      void (async () => {
        try { if (finishing) await finishing; if (request === requestRef.current) setStatus(`${label} Tap Record to retry.`) }
        catch (reason) { if (request === requestRef.current) setStatus(`${label} Recording could not be saved: ${reason instanceof Error ? reason.message : 'unknown error'}`) }
        finally { if (request === requestRef.current) setLoading(false) }
      })()
    }
    const tick = (now: number) => {
      const video = videoRef.current
      let haveFrame = false
      if (video && video.readyState >= 2) basketballRef.current?.submit(video, now)
      if (detectionTimeRef.current && now - detectionTimeRef.current > 2000) {
        rimRef.current.fill(0); ballRef.current.fill(0); trailRef.current = []; detectionTimeRef.current = 0
      }
      if (video && detectorRef.current && video.readyState >= 2 && video.currentTime !== lastVideo) {
        lastVideo = video.currentTime
        try { trackerRef.current.update(detectorRef.current.detectForVideo(video, now).landmarks[0], raw, filtered, now); haveFrame = true }
        catch (error) {
          failFrame('Tracking failed.', error)
          return
        }
      }
      if (haveFrame) {
        if (!initializedRef.current) { filtered.set(raw); previous.set(raw); velocity.fill(0); initializedRef.current = true }
        const dt = lastFrame ? Math.max(1 / 120, Math.min(.1, (now - lastFrame) / 1000)) : 1 / 60
        lastFrame = now
        try { smootherRef.current(raw, filtered, previous, velocity, dt) }
        catch (error) {
          console.error('Blood smoothing failed; using JavaScript:', error)
          smootherRef.current = smoothPose; advanceRef.current = advancePhase
          smoothPose(raw, filtered, previous, velocity, dt)
        }
        for (let i = 0; i < JOINTS; i++) filtered[i * STRIDE + 3] = raw[i * STRIDE + 3]
        const aspect = !video?.videoHeight ? 1 : video.videoWidth / video.videoHeight
        const pose = poseRef.current, previousPose = previousPoseRef.current, output = formOutputRef.current
        for (let i = 0; i < JOINTS; i++) {
          pose[i * 3] = filtered[i * STRIDE]; pose[i * 3 + 1] = filtered[i * STRIDE + 1]
          pose[i * 3 + 2] = trackerRef.current.confidence[i]
        }
        let formMode: BodyMode
        try {
          bodyModeRef.current = contextRef.current.bodyMode(pose)
          formMode = contextRef.current.formFrame(pose, previousPose, output, dt, aspect)
        } catch (error) {
          console.error('Blood form solver failed; using JavaScript:', error)
          contextRef.current = fallbackContext
          bodyModeRef.current = fallbackContext.bodyMode(pose)
          formMode = fallbackContext.formFrame(pose, previousPose, output, dt, aspect)
        }
        previousPose.set(pose)
        formScoreRef.current = formMode ? Math.round(output[0]) : null
        if (recordingActive || source === 'video') {
          const metrics: Metrics = {
            elbow: formMode ? output[1] : null,
            shoulder: formMode ? output[2] : null,
            knee: formMode === 2 ? output[4] : null,
            torso: formMode === 2 ? output[5] : null,
            arc: formMode ? output[2] : null,
            score: formScoreRef.current,
            cue: '',
          }
          const value = blueprint.mode === 'shot' ? metrics.elbow : metrics.knee
          const valid = metrics.score !== null && value !== null
          if (!valid) { releaseRef.current = null; depthRef.current = null }
          let completed: boolean
          try { completed = advanceRef.current(phaseStateRef.current, value ?? 0, dt, blueprint.mode === 'shot' ? 145 : 155, valid) }
          catch (error) {
            console.error('Blood phase detection failed; using JavaScript:', error)
            smootherRef.current = smoothPose; advanceRef.current = advancePhase
            completed = advancePhase(phaseStateRef.current, value ?? 0, dt, blueprint.mode === 'shot' ? 145 : 155, valid)
          }
          const phase = PHASES[phaseStateRef.current[0]] ?? 'Set'
          if (blueprint.mode === 'squat' && phase === 'Load' && metrics.knee !== null && (depthRef.current?.knee == null || metrics.knee < depthRef.current.knee)) depthRef.current = metrics
          if (phase === 'Release' && previousPhase !== 'Release') releaseRef.current = blueprint.mode === 'squat' ? depthRef.current ?? metrics : metrics
          previousPhase = phase
          if (completed) {
            const sample = releaseRef.current
            if (sample?.score !== null && sample?.score !== undefined) {
              const stats = statsRef.current; stats.count++; stats.scoreSum += sample.score
              const angle = blueprint.mode === 'shot' ? sample.arc : sample.knee
              if (angle !== null) { stats.angleSum += angle; stats.angleCount++ }
              if (sample.elbow !== null) { stats.elbowSum += sample.elbow; stats.elbowCount++ }
              const text = sample.score >= 85 ? 'Nice form' : sample.score >= 70 ? 'Good rep' : 'Keep practicing'
              setToast({ score: sample.score, text })
              if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current)
              toastTimerRef.current = window.setTimeout(() => setToast(null), 1500)
            }
            releaseRef.current = null; depthRef.current = null
          }
        }
        const canvas = canvasRef.current
        if (canvas) {
          const rect = canvas.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2)
          const w = Math.round(rect.width * dpr), h = Math.round(rect.height * dpr)
          if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h }
          const ctx = canvas.getContext('2d')
          if (ctx) draw(ctx, filtered, w, h, blueprint.mode, aspect, bodyModeRef.current, pose[15 * 3 + 1] < pose[16 * 3 + 1], rimRef.current, trailRef.current, hoopStatsRef.current, now)
          if (source === 'camera' && video && recordingCanvasRef.current) {
            try { drawCameraRecording(recordingCanvasRef.current, video, canvas) }
            catch (error) { failFrame('Overlay recording failed.', error); return }
          }
        }
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [running, source, blueprint, recordingActive, stopMedia])

  const copyLink = async () => {
    if (!summary) return
    try { await navigator.clipboard.writeText(shareUrl(summary)); setShareMessage('Challenge link copied.') }
    catch { setShareMessage('Copy the link below manually.') }
  }
  const saveCard = () => {
    if (!card) return
    const url = URL.createObjectURL(card)
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = card.name; anchor.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 60000)
  }
  const share = async () => {
    if (!summary || summary.score === null) return
    const url = shareUrl(summary)
    if (!navigator.share) { saveCard(); await copyLink(); return }
    try {
      const data: ShareData = { title: 'FormLab challenge', text: `I scored ${summary.score}% on ${summary.blueprint.name}. Your turn!`, url }
      if (card && navigator.canShare?.({ files: [card] })) data.files = [card]
      await navigator.share(data)
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return
      console.error('Sharing failed:', error); setShareMessage('Sharing failed. Copy the challenge link below.')
    }
  }

  const sessionActive = recordingActive || (running && source === 'video')

  return <main className="hud">
    <video ref={videoRef} className="camera-feed" muted playsInline />
    <canvas ref={canvasRef} className="pose-canvas" aria-label="Pose tracking overlay" />
    <div className="vignette" aria-hidden="true"/>

    {toast && <div className="rep-toast" role="status"><span>✦</span> <strong>{toast.score}</strong><i>•</i>{toast.text}</div>}

    <div className="bottom-zone">
      {(status || detectorError) && <div className="status-message" role="status">{status || detectorError}</div>}
      <div className="session-controls">
        <button className="footer-button" aria-label="Past recordings" title={sessionActive ? 'Stop the session to view recordings' : 'Past recordings'} disabled={sessionActive || loading} onClick={() => setHistoryOpen(true)}><Clapperboard size={21}/></button>
        <div className="start-wrap"><button className={`start-button ${sessionActive ? 'stop-button' : ''}`} disabled={loading} aria-label={sessionActive ? recordingActive ? 'Stop recording' : 'Stop analysis' : 'Start recording'} onClick={() => sessionActive ? void stop() : void startRecording()}>{loading ? <span className="spinner"/> : sessionActive ? <Square size={23} fill="currentColor"/> : <span className="record-dot"/>}</button></div>
        <button className="footer-button" aria-label="Analyze video clip" title={sessionActive ? 'Stop the session to analyze a video' : 'Analyze video clip'} disabled={sessionActive || loading} onClick={() => fileRef.current?.click()}><Upload size={21}/></button>
      </div>
      <input ref={fileRef} type="file" accept="video/mp4,video/quicktime,video/*" hidden onChange={event => {
        const file = event.target.files?.[0]; event.target.value = ''
        if (file) void startVideo(file)
      }}/>
    </div>

    {historyOpen && <RecordingHistory onClose={() => setHistoryOpen(false)}/>}

    {summary && <div className="sheet-backdrop" onClick={() => setSummary(null)}>
      <section ref={sheetRef} tabIndex={-1} className="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title" onClick={event => event.stopPropagation()} onKeyDown={event => {
        if (event.key === 'Escape') setSummary(null)
        if (event.key === 'Tab') {
          const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled)'))
          const first = controls[0], last = controls[controls.length - 1]
          if (event.shiftKey && (document.activeElement === first || document.activeElement === event.currentTarget)) { event.preventDefault(); last?.focus() }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
        }
      }}>
        <div className="sheet-handle"/><button className="sheet-close" aria-label="Close session summary" onClick={() => setSummary(null)}><X size={19}/></button>
        <div className="sheet-eyebrow"><span className="live-dot"/> SESSION COMPLETE</div>
        <h1 id="sheet-title">That’s your <em>work.</em></h1>
        <p className="sheet-subtitle">{summary.blueprint.name} · {summary.count} {summary.blueprint.mode === 'shot' ? summary.count === 1 ? 'shot' : 'shots' : summary.count === 1 ? 'rep' : 'reps'}</p>
        <p className="recording-result" role="status">{recordingMessage}</p>
        <div className="summary-score"><div><span>OVERALL FORM SCORE</span><strong>{summary.score === null ? '—' : <>{summary.score}<small>%</small></>}</strong></div><div className="score-orbit"><Activity size={29}/></div></div>
        <div className="summary-grid"><div><span>PRO MATCH</span><strong>{summary.score === null ? '—' : `${summary.score}%`}</strong><small>Same heuristic as form score</small></div><div><span>AVG. {summary.blueprint.mode === 'shot' ? 'ARM ANGLE' : 'KNEE ANGLE'}</span><strong>{formatAngle(summary.angle)}</strong><small>{summary.blueprint.mode === 'shot' ? 'Arm direction, not ball flight' : 'At deepest detected position'}</small></div></div>
        <p className="summary-note">{summary.count ? 'Averages use detected reps for this blueprint. Estimates are not professional advice.' : 'Complete a detected rep to see your session score.'}</p>
        {challenge && <p className="summary-note">Your friend’s score: {challenge}%.</p>}
        <button className="share-primary" disabled={summary.score === null || !card} onClick={() => void share()}><Share2 size={18}/> Share score card <span>↗</span></button>
        <button className="copy-button" disabled={summary.score === null} onClick={() => void copyLink()}><Copy size={15}/> Copy challenge link</button>
        {summary.score !== null && <button className="copy-button" disabled={!card} onClick={saveCard}>Save score card as PNG</button>}
        {shareMessage && <p className="share-message" role="status">{shareMessage}</p>}
        {summary.score !== null && <input className="share-link" aria-label="Challenge link" readOnly value={shareUrl(summary)} onFocus={event => event.currentTarget.select()}/>}
      </section>
    </div>}
  </main>
}

export default App
