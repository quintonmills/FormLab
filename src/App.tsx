import { useCallback, useEffect, useRef, useState } from 'react'
import { Activity, ArrowLeftRight, Clapperboard, Copy, Crosshair, Dumbbell, Info, Mic, MicOff, Share2, Sparkles, Square, Upload, X } from 'lucide-react'
import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision'
import { drawCameraRecording } from './engine/composite'
import { demoPose } from './engine/demo'
import { advancePhase, JOINTS, PHASES, solve, STRIDE } from './engine/jsFallback'
import type { Metrics, Mode, Phase, PhaseAdvance, Smoother } from './engine/jsFallback'
import { PoseTracker } from './engine/poseTracker'
import { beginRecording } from './engine/recordings'
import type { RecordingCapture } from './engine/recordings'
import { createSmoother, smoothPose } from './engine/wasm'
import { RecordingHistory } from './components/RecordingHistory'
import './App.css'

type Choice = 'shot' | 'squat' | 'demo'
type Source = 'demo' | 'camera' | 'video'
type Blueprint = { name: string; mode: Mode; arc: number }
type SessionStats = { count: number; scoreSum: number; angleSum: number; angleCount: number; elbowSum: number; elbowCount: number }
type Summary = { blueprint: Blueprint; source: Source; count: number; score: number | null; angle: number | null; elbow: number | null }
const BLUEPRINTS: Blueprint[] = [
  { name: 'Pro Guard', mode: 'shot', arc: 48 },
  { name: 'High-Arc Shooter', mode: 'shot', arc: 52 },
  { name: 'Combine Squat', mode: 'squat', arc: 48 },
]
const EDGES = [[11,12],[11,13],[13,15],[12,14],[14,16],[11,23],[12,24],[23,24],[23,25],[25,27],[24,26],[26,28],[27,31],[28,32]]
const newStats = (): SessionStats => ({ count: 0, scoreSum: 0, angleSum: 0, angleCount: 0, elbowSum: 0, elbowCount: 0 })
const newSession = () => BLUEPRINTS.map(() => newStats())
const formatAngle = (value: number | null) => value === null ? '—' : `${Math.round(value)}°`
const average = (sum: number, count: number) => count ? Math.round(sum / count) : null

function makeSummary(stats: SessionStats, blueprint: Blueprint, source: Source): Summary {
  return { blueprint, source, count: stats.count, score: average(stats.scoreSum, stats.count), angle: average(stats.angleSum, stats.angleCount), elbow: average(stats.elbowSum, stats.elbowCount) }
}

function draw(ctx: CanvasRenderingContext2D, p: Float32Array, width: number, height: number, demo: boolean, mode: Mode, aspect: number) {
  ctx.clearRect(0, 0, width, height)
  let imageWidth: number, imageHeight: number
  if (demo) {
    imageHeight = Math.min(height * .76, width * 1.65)
    imageWidth = imageHeight
    const glow = ctx.createRadialGradient(width * .5, height * .44, 0, width * .5, height * .5, height * .7)
    glow.addColorStop(0, '#273b2e'); glow.addColorStop(.55, '#101b15'); glow.addColorStop(1, '#080d0a')
    ctx.fillStyle = glow; ctx.fillRect(0, 0, width, height)
    ctx.strokeStyle = 'rgba(190,255,140,.035)'; ctx.lineWidth = 1
    for (let i = 0; i < width; i += width / 8) { ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, height); ctx.stroke() }
  } else {
    imageWidth = Math.max(width, height * aspect)
    imageHeight = imageWidth / aspect
  }
  const left = (width - imageWidth) / 2, top = (height - imageHeight) / 2
  const x = (i: number) => left + p[i * STRIDE] * imageWidth
  const y = (i: number) => top + p[i * STRIDE + 1] * imageHeight
  const seen = (i: number) => p[i * STRIDE + 3] >= .35
  if (demo) {
    ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#637367'; ctx.lineWidth = imageHeight * .055
    for (const [a, b] of EDGES) { ctx.beginPath(); ctx.moveTo(x(a), y(a)); ctx.lineTo(x(b), y(b)); ctx.stroke() }
    ctx.fillStyle = '#75877a'; ctx.beginPath(); ctx.arc(x(0), y(0), imageHeight * .043, 0, Math.PI * 2); ctx.fill()
  }
  const line = Math.max(2, width / 260)
  ctx.lineWidth = line; ctx.lineCap = 'round'; ctx.lineJoin = 'round'
  ctx.strokeStyle = '#a8ff76'; ctx.shadowColor = '#8aff5b'; ctx.shadowBlur = 12
  for (const [a, b] of EDGES) {
    if (!seen(a) || !seen(b)) continue
    ctx.beginPath(); ctx.moveTo(x(a), y(a)); ctx.lineTo(x(b), y(b)); ctx.stroke()
  }
  ctx.shadowBlur = 0
  for (const i of [11,12,13,14,15,16,23,24,25,26,27,28]) {
    if (!seen(i)) continue
    ctx.fillStyle = '#d7ffc1'; ctx.beginPath(); ctx.arc(x(i), y(i), line * 1.35, 0, Math.PI * 2); ctx.fill()
  }
  const joint = mode === 'shot' ? 14 : 26
  const a = mode === 'shot' ? 12 : 24, b = mode === 'shot' ? 16 : 28
  if (seen(a) && seen(joint) && seen(b)) {
    const start = Math.atan2(y(a) - y(joint), x(a) - x(joint))
    const end = Math.atan2(y(b) - y(joint), x(b) - x(joint))
    let delta = (end - start + Math.PI * 3) % (Math.PI * 2) - Math.PI
    ctx.strokeStyle = '#d4ffc4'; ctx.lineWidth = Math.max(1.5, line * .65)
    ctx.beginPath(); ctx.arc(x(joint), y(joint), imageHeight * .035, start, start + delta, delta < 0); ctx.stroke()
  }
  // This is an illustrative arm-direction guide, not a tracked ball trajectory.
  if (mode === 'shot' && seen(14) && seen(16)) {
    const dx = x(16) - x(14), dy = y(16) - y(14), length = Math.hypot(dx, dy)
    if (length > 2) {
      const ux = dx / length, uy = dy / length, reach = imageHeight * .19
      ctx.strokeStyle = 'rgba(186,255,142,.75)'; ctx.lineWidth = Math.max(1.5, line * .55)
      ctx.shadowColor = '#9bff6d'; ctx.shadowBlur = 12; ctx.setLineDash([line * 2, line * 2.5])
      ctx.beginPath(); ctx.moveTo(x(16), y(16))
      ctx.quadraticCurveTo(x(16) + ux * reach * .55, y(16) + uy * reach - reach * .22, x(16) + ux * reach, y(16) + uy * reach + reach * .2)
      ctx.stroke(); ctx.setLineDash([]); ctx.shadowBlur = 0
    }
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
  const [choice, setChoice] = useState<Choice>('demo')
  const [blueprintIndex, setBlueprintIndex] = useState(0)
  const blueprint = BLUEPRINTS[blueprintIndex]
  const [source, setSource] = useState<Source>('demo')
  const [running, setRunning] = useState(false)
  const [facing, setFacing] = useState<'user' | 'environment'>('user')
  const [status, setStatus] = useState('Choose a drill, then tap start.')
  const [fps, setFps] = useState<number | null>(null)
  const [engine, setEngine] = useState('Loading Blood Wasm')
  const [timing, setTiming] = useState({ blood: 0, js: 0 })
  const [voice, setVoice] = useState(false)
  const [infoOpen, setInfoOpen] = useState(false)
  const [summary, setSummary] = useState<Summary | null>(null)
  const [card, setCard] = useState<File | null>(null)
  const [shareMessage, setShareMessage] = useState('')
  const [recordingMessage, setRecordingMessage] = useState('')
  const [toast, setToast] = useState<{ score: number; text: string } | null>(null)
  const [loading, setLoading] = useState(false)
  const [recordingActive, setRecordingActive] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [challengeDismissed, setChallengeDismissed] = useState(false)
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
  const phaseStateRef = useRef(new Float32Array(3))
  const advanceRef = useRef<PhaseAdvance>(advancePhase)
  const rawRef = useRef(new Float32Array(JOINTS * STRIDE))
  const filteredRef = useRef(new Float32Array(JOINTS * STRIDE))
  const previousRef = useRef(new Float32Array(JOINTS * STRIDE))
  const velocityRef = useRef(new Float32Array(JOINTS * STRIDE))
  const initializedRef = useRef(false)
  const statsRef = useRef(newSession())
  const releaseRef = useRef<Metrics | null>(null)
  const depthRef = useRef<Metrics | null>(null)
  const toastTimerRef = useRef<number | null>(null)
  const challenge = new URLSearchParams(window.location.search).get('score')?.replace(/[^0-9]/g, '').slice(0, 3)

  useEffect(() => {
    let active = true
    createSmoother().then(e => { if (active) { smootherRef.current = e.smooth; advanceRef.current = e.advance; setEngine('Blood Wasm · One-Euro') } })
      .catch(error => { console.error('Blood Wasm unavailable:', error); if (active) setEngine('JavaScript · One-Euro fallback') })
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
    if (urlRef.current) URL.revokeObjectURL(urlRef.current)
    urlRef.current = null
  }, [])

  useEffect(() => () => {
    requestRef.current++
    const recording = recordingRef.current; recordingRef.current = null
    if (recording) void recording.stop().catch(error => console.error('Could not save recording on exit:', error))
    stopMedia(); detectorRef.current?.close(); window.speechSynthesis?.cancel()
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current)
  }, [stopMedia])

  const resetTracking = useCallback(() => {
    trackerRef.current.reset(); phaseStateRef.current[0] = 0; phaseStateRef.current[2] = 0
    initializedRef.current = false; releaseRef.current = null; depthRef.current = null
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
    try { const detector = await detectorPromiseRef.current; detectorRef.current = detector; return detector }
    catch (error) { detectorPromiseRef.current = null; throw error }
  }, [])

  const start = useCallback(async (nextSource: Source = choice === 'demo' ? 'demo' : 'camera', direction = facing, file?: File, preserveStats = false) => {
    const request = ++requestRef.current
    setRunning(false); setRecordingActive(false); setSummary(null); setCard(null); setToast(null); setFps(null); setLoading(true)
    if (!preserveStats) { statsRef.current = newSession(); phaseStateRef.current.fill(0) }
    try {
      const previousRecording = recordingRef.current; recordingRef.current = null
      const finishing = previousRecording?.stop()
      stopMedia()
      if (finishing) await finishing
      if (request !== requestRef.current) return
      resetTracking()
      const onRecordingFailure = (error: Error) => {
        console.error('Recording failed:', error)
        if (request !== requestRef.current) return
        requestRef.current++; recordingRef.current = null; stopMedia()
        setRunning(false); setRecordingActive(false); setLoading(false); setFps(null)
        setStatus(`Recording failed: ${error.message}`)
      }
      if (nextSource === 'demo') {
        const canvas = canvasRef.current
        if (!canvas) throw new Error('Demo canvas unavailable.')
        const rect = canvas.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2)
        canvas.width = Math.round(rect.width * dpr); canvas.height = Math.round(rect.height * dpr)
        const ctx = canvas.getContext('2d')
        if (!ctx) throw new Error('Demo canvas unavailable.')
        demoPose(performance.now(), blueprint.mode, rawRef.current)
        draw(ctx, rawRef.current, canvas.width, canvas.height, true, blueprint.mode, 1)
        if (typeof canvas.captureStream === 'function' && typeof MediaRecorder !== 'undefined') {
          const stream = canvas.captureStream(30)
          let recording: RecordingCapture
          try { recording = await beginRecording(stream, 'demo', blueprint.name, onRecordingFailure) }
          catch (error) { stream.getTracks().forEach(track => track.stop()); throw error }
          if (request !== requestRef.current) { await recording.stop(); return }
          recordingRef.current = recording; setRecordingActive(true)
        }
        setSource('demo'); setStatus(recordingRef.current ? '' : 'Demo preview only: this browser cannot record the demo.')
        setRunning(true); setLoading(false); return
      }
      setStatus('Loading pose tracking…')
      await loadDetector()
      if (request !== requestRef.current) return
      const video = videoRef.current
      if (!video) throw new Error('Video element unavailable.')
      if (nextSource === 'camera') {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera access requires HTTPS or localhost.')
        const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: direction }, audio: false })
        if (request !== requestRef.current) { stream.getTracks().forEach(t => t.stop()); return }
        stream.getVideoTracks().forEach(track => track.addEventListener('ended', () => {
          if (request !== requestRef.current) return
          const currentRequest = ++requestRef.current
          const recording = recordingRef.current; recordingRef.current = null
          const finishing = recording?.stop()
          stopMedia(); setRunning(false); setRecordingActive(false); setFps(null); setLoading(Boolean(finishing))
          setStatus('Camera stopped unexpectedly.')
          if (finishing) void finishing.then(() => {
            if (requestRef.current === currentRequest) setStatus('Camera stopped unexpectedly. The recording was saved.')
          }).catch(error => {
            if (requestRef.current === currentRequest) setStatus(`Camera stopped and recording could not be saved: ${error instanceof Error ? error.message : 'unknown error'}`)
          }).finally(() => { if (requestRef.current === currentRequest) setLoading(false) })
        }, { once: true }))
        streamRef.current = stream; video.srcObject = stream
      } else {
        if (!file) throw new Error('Choose a video to analyze.')
        urlRef.current = URL.createObjectURL(file); video.src = urlRef.current; video.loop = true
      }
      await video.play()
      if (request !== requestRef.current) return
      if (nextSource === 'camera' && streamRef.current) {
        const overlay = canvasRef.current
        if (!overlay) throw new Error('Pose overlay unavailable.')
        const rect = overlay.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2)
        overlay.width = Math.round(rect.width * dpr); overlay.height = Math.round(rect.height * dpr)
        const output = document.createElement('canvas')
        output.width = overlay.width; output.height = overlay.height
        const ctx = output.getContext('2d')
        if (!ctx || typeof output.captureStream !== 'function') throw new Error('Recording with the pose overlay is not supported by this browser.')
        drawCameraRecording(ctx, video, overlay)
        const captureStream = output.captureStream(30)
        recordingCanvasRef.current = ctx
        let recording: RecordingCapture
        try { recording = await beginRecording(captureStream, 'camera', blueprint.name, onRecordingFailure) }
        catch (error) { captureStream.getTracks().forEach(track => track.stop()); throw error }
        if (request !== requestRef.current) { await recording.stop(); return }
        recordingRef.current = recording; setRecordingActive(true)
      }
      setFacing(direction); setSource(nextSource)
      setStatus(nextSource === 'video' ? 'Video analysis only; imported clips are not recorded.' : preserveStats ? 'Camera flipped. The previous clip was saved separately.' : '')
      setRunning(true); setLoading(false)
    } catch (error) {
      if (request === requestRef.current) {
        stopMedia(); setLoading(false); setStatus(`${nextSource === 'camera' ? 'Camera' : nextSource === 'demo' ? 'Demo' : 'Video'} unavailable: ${error instanceof Error ? error.message : 'unknown error'}`)
      }
    }
  }, [blueprint, choice, facing, loadDetector, resetTracking, stopMedia])

  const stop = useCallback(async () => {
    const request = ++requestRef.current
    const recording = recordingRef.current; recordingRef.current = null
    const finishing = recording?.stop()
    stopMedia(); setRunning(false); setRecordingActive(false); setLoading(true); setFps(null); setToast(null)
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current)
    window.speechSynthesis?.cancel()
    let message = source === 'video' ? 'Imported video was analyzed, not saved as a recording.' : 'No video was saved.'
    try { if (finishing) { await finishing; message = 'Recording saved on this device.' } }
    catch (error) { message = `Recording could not be saved: ${error instanceof Error ? error.message : 'unknown error'}` }
    if (request !== requestRef.current) return
    setLoading(false); setRecordingMessage(message)
    setCard(null); setSummary(makeSummary(statsRef.current[blueprintIndex], blueprint, source)); setShareMessage('')
    setStatus('Session complete. Tap start for a new session.')
  }, [blueprint, blueprintIndex, source, stopMedia])

  const selectBlueprint = (index: number) => {
    if (index === blueprintIndex) return
    resetTracking(); setBlueprintIndex(index)
    if (choice !== 'demo') setChoice(BLUEPRINTS[index].mode)
  }
  const selectChoice = (next: Choice) => {
    if (next === choice) return
    if (loading) {
      requestRef.current++; stopMedia(); setLoading(false); setRunning(false); setStatus('Tap start to begin.')
    }
    const switchingSource = (next === 'demo') !== (source === 'demo') || source === 'video'
    if (running && switchingSource) void stop()
    resetTracking(); setChoice(next)
    if (next !== 'demo' && BLUEPRINTS[blueprintIndex].mode !== next) setBlueprintIndex(next === 'shot' ? 0 : 2)
    if (!running) setStatus('Tap start to begin.')
  }

  useEffect(() => {
    if (!running) return
    let frame = 0, lastVideo = -1, lastFrame = 0, rateStart = 0, frames = 0, lastUi = 0, lastStatus = ''
    let previousPhase: Phase = 'Set'
    const raw = rawRef.current, filtered = filteredRef.current, previous = previousRef.current, velocity = velocityRef.current
    const jsOut = new Float32Array(JOINTS * STRIDE), jsPrevious = new Float32Array(JOINTS * STRIDE), jsVelocity = new Float32Array(JOINTS * STRIDE)
    const failFrame = (label: string, error: unknown) => {
      console.error(label, error)
      const request = ++requestRef.current
      const recording = recordingRef.current; recordingRef.current = null
      const finishing = recording?.stop()
      stopMedia(); setRunning(false); setRecordingActive(false); setLoading(true); setFps(null)
      void (async () => {
        try { if (finishing) await finishing; if (request === requestRef.current) setStatus(`${label} Start the session again.`) }
        catch (reason) { if (request === requestRef.current) setStatus(`${label} Recording could not be saved: ${reason instanceof Error ? reason.message : 'unknown error'}`) }
        finally { if (request === requestRef.current) setLoading(false) }
      })()
    }
    const tick = (now: number) => {
      const video = videoRef.current
      let haveFrame = false, visible = JOINTS
      if (source === 'demo') { demoPose(now, blueprint.mode, raw); haveFrame = true }
      else if (video && detectorRef.current && video.readyState >= 2 && video.currentTime !== lastVideo) {
        lastVideo = video.currentTime
        try { visible = trackerRef.current.update(detectorRef.current.detectForVideo(video, now).landmarks[0], raw, filtered, now); haveFrame = true }
        catch (error) {
          failFrame('Tracking failed.', error)
          return
        }
      }
      if (haveFrame) {
        if (!initializedRef.current) { filtered.set(raw); previous.set(raw); velocity.fill(0); initializedRef.current = true }
        const dt = lastFrame ? Math.max(1 / 120, Math.min(.1, (now - lastFrame) / 1000)) : 1 / 60
        lastFrame = now
        jsOut.set(filtered); jsPrevious.set(previous); jsVelocity.set(velocity)
        const before = performance.now()
        try { smootherRef.current(raw, filtered, previous, velocity, dt) }
        catch (error) {
          console.error('Blood smoothing failed; using JavaScript:', error)
          smootherRef.current = smoothPose; advanceRef.current = advancePhase; setEngine('JavaScript · One-Euro fallback')
          smoothPose(raw, filtered, previous, velocity, dt)
        }
        const bloodTime = performance.now() - before
        const jsBefore = performance.now(); smoothPose(raw, jsOut, jsPrevious, jsVelocity, dt); const jsTime = performance.now() - jsBefore
        if (source !== 'demo') for (let i = 0; i < JOINTS; i++) filtered[i * STRIDE + 3] = raw[i * STRIDE + 3]
        const aspect = source === 'demo' || !video?.videoHeight ? 1 : video.videoWidth / video.videoHeight
        const metrics = solve(filtered, blueprint.mode, blueprint.arc, aspect, source === 'demo' ? undefined : trackerRef.current.observed)
        const value = blueprint.mode === 'shot' ? metrics.elbow : metrics.knee
        const valid = metrics.score !== null && value !== null
        if (!valid) { releaseRef.current = null; depthRef.current = null }
        let completed: boolean
        try { completed = advanceRef.current(phaseStateRef.current, value ?? 0, dt, blueprint.mode === 'shot' ? 145 : 155, valid) }
        catch (error) {
          console.error('Blood phase detection failed; using JavaScript:', error)
          smootherRef.current = smoothPose; advanceRef.current = advancePhase; setEngine('JavaScript · One-Euro fallback')
          completed = advancePhase(phaseStateRef.current, value ?? 0, dt, blueprint.mode === 'shot' ? 145 : 155, valid)
        }
        const phase = PHASES[phaseStateRef.current[0]] ?? 'Set'
        if (blueprint.mode === 'squat' && phase === 'Load' && metrics.knee !== null && (depthRef.current?.knee == null || metrics.knee < depthRef.current.knee)) depthRef.current = metrics
        if (phase === 'Release' && previousPhase !== 'Release') releaseRef.current = blueprint.mode === 'squat' ? depthRef.current ?? metrics : metrics
        previousPhase = phase
        if (completed) {
          const sample = releaseRef.current
          if (sample?.score !== null && sample?.score !== undefined) {
            const stats = statsRef.current[blueprintIndex]; stats.count++; stats.scoreSum += sample.score
            const angle = blueprint.mode === 'shot' ? sample.arc : sample.knee
            if (angle !== null) { stats.angleSum += angle; stats.angleCount++ }
            if (sample.elbow !== null) { stats.elbowSum += sample.elbow; stats.elbowCount++ }
            const text = sample.score >= 85 ? 'Nice form' : sample.score >= 70 ? 'Good rep' : 'Keep practicing'
            setToast({ score: sample.score, text })
            if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current)
            toastTimerRef.current = window.setTimeout(() => setToast(null), 1500)
            if (voice && 'speechSynthesis' in window) { window.speechSynthesis.cancel(); window.speechSynthesis.speak(new SpeechSynthesisUtterance(sample.cue)) }
          }
          releaseRef.current = null; depthRef.current = null
        }
        const nextStatus = source === 'demo' ? '' : visible === 0 ? 'Step into view to start tracking.' : metrics.score === null ? metrics.cue : source === 'video' ? 'Video analysis only; imported clips are not recorded.' : ''
        if (nextStatus !== lastStatus) { setStatus(nextStatus); lastStatus = nextStatus }
        const canvas = canvasRef.current
        if (canvas) {
          const rect = canvas.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2)
          const w = Math.round(rect.width * dpr), h = Math.round(rect.height * dpr)
          if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h }
          const ctx = canvas.getContext('2d'); if (ctx) draw(ctx, filtered, w, h, source === 'demo', blueprint.mode, aspect)
          if (source === 'camera' && video && recordingCanvasRef.current) {
            try { drawCameraRecording(recordingCanvasRef.current, video, canvas) }
            catch (error) { failFrame('Overlay recording failed.', error); return }
          }
        }
        if (!rateStart) rateStart = now
        frames++
        if (now - rateStart >= 1000) { setFps(Math.round(frames * 1000 / (now - rateStart))); rateStart = now; frames = 0 }
        if (now - lastUi >= 300) { setTiming({ blood: bloodTime, js: jsTime }); lastUi = now }
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [running, source, blueprint, blueprintIndex, voice, stopMedia])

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

  return <main className="hud">
    <video ref={videoRef} className={`camera-feed ${source === 'demo' ? 'hidden' : ''}`} muted playsInline />
    <canvas ref={canvasRef} className="pose-canvas" aria-label="Pose tracking overlay" />
    <div className="vignette" aria-hidden="true"/>

    <header className="top-zone">
      <div className="top-pill">
        <div className="mode-toggle" role="group" aria-label="Drill mode">
          {(['shot', 'squat', 'demo'] as const).map(item => <button key={item} disabled={loading} className={choice === item ? 'active' : ''} aria-pressed={choice === item} onClick={() => selectChoice(item)}>{item === 'shot' ? 'Shot' : item === 'squat' ? 'Squat' : 'Demo'}</button>)}
        </div>
        <div className="top-actions">
          <button className="fps-pill" aria-label="Tracking information" aria-expanded={infoOpen} onClick={() => setInfoOpen(!infoOpen)}><span className={running && fps ? 'live-dot' : 'idle-dot'}/>{fps === null ? '— fps' : `${fps} fps`}</button>
          <button className="flip-btn" aria-label="Flip camera" disabled={source !== 'camera' || !running || loading} onClick={() => void start('camera', facing === 'user' ? 'environment' : 'user', undefined, true)}><ArrowLeftRight size={19}/></button>
        </div>
      </div>
      {infoOpen && <div className="info-popover">
        <div className="info-title"><span><Info size={15}/> TRACKING INFO</span><button aria-label="Close information" onClick={() => setInfoOpen(false)}><X size={16}/></button></div>
        <p>{engine} · {fps === null ? 'waiting for frames' : `${fps} processed frames/sec`}</p>
        <p>Smoothing: {timing.blood.toFixed(3)} ms active · {timing.js.toFixed(3)} ms JS. Times include buffer copies; pose inference is separate.</p>
        <p>Scores are rough 2D estimates. The dotted path is an arm-direction guide, not ball flight. Tracking speed varies by device.</p>
        <p>Camera videos are saved on this device with the visible pose overlay and without audio.</p>
        <button className="info-action" onClick={() => setVoice(!voice)}>{voice ? <Mic size={16}/> : <MicOff size={16}/>} Voice cues <span>{voice ? 'ON' : 'OFF'}</span></button>
      </div>}
      {challenge && !challengeDismissed && !running && <button className="challenge" onClick={() => setChallengeDismissed(true)}>A friend scored {challenge}% · your turn <X size={13}/></button>}
    </header>

    {toast && <div className="rep-toast" role="status"><span>✦</span> <strong>{toast.score}</strong><i>•</i>{toast.text}</div>}

    <div className="bottom-zone">
      {status && <div className="status-message" role="status">{status}</div>}
      <div className="blueprint-heading">CHOOSE A BLUEPRINT</div>
      <div className="blueprint-strip" role="group" aria-label="Choose a blueprint">
        {BLUEPRINTS.map((item, index) => <button key={item.name} disabled={loading} aria-pressed={blueprintIndex === index} className={`blueprint-pill ${blueprintIndex === index ? 'selected' : ''}`} onClick={() => selectBlueprint(index)}><span className={`lens-orb lens-${index}`}>{index === 0 ? <Crosshair size={22}/> : index === 1 ? <Sparkles size={22}/> : <Dumbbell size={22}/>}</span><span className="lens-label">{item.name}</span></button>)}
      </div>
      <div className="session-controls">
        <button className="footer-button" aria-label="Past recordings" title={running ? 'Stop the session to view recordings' : 'Past recordings'} disabled={running || loading} onClick={() => setHistoryOpen(true)}><Clapperboard size={21}/></button>
        <div className="start-wrap"><button className={`start-button ${running ? 'stop-button' : ''}`} disabled={loading} aria-label={running ? recordingActive ? 'Stop recording' : 'Stop analysis' : 'Start recording'} onClick={() => running ? void stop() : void start()}>{loading ? <span className="spinner"/> : running ? <Square size={23} fill="currentColor"/> : <span className="record-dot"/>}</button><span>{loading ? 'SAVING / LOADING' : running ? recordingActive ? 'STOP RECORDING' : 'STOP ANALYSIS' : 'RECORD'}</span></div>
        <button className="footer-button" aria-label="Analyze video clip" title={running ? 'Stop the session to analyze a video' : 'Analyze video clip'} disabled={running || loading} onClick={() => fileRef.current?.click()}><Upload size={21}/></button>
      </div>
      <input ref={fileRef} type="file" accept="video/mp4,video/quicktime,video/*" hidden onChange={event => {
        const file = event.target.files?.[0]; event.target.value = ''
        if (file) { setInfoOpen(false); setChoice(blueprint.mode); void start('video', facing, file) }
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
        <p className="sheet-subtitle">{summary.blueprint.name} · {summary.count} {summary.blueprint.mode === 'shot' ? summary.count === 1 ? 'shot' : 'shots' : summary.count === 1 ? 'rep' : 'reps'}{summary.source === 'demo' ? ' · demo' : ''}</p>
        <p className="recording-result" role="status">{recordingMessage}</p>
        <div className="summary-score"><div><span>OVERALL FORM SCORE</span><strong>{summary.score === null ? '—' : <>{summary.score}<small>%</small></>}</strong></div><div className="score-orbit"><Activity size={29}/></div></div>
        <div className="summary-grid"><div><span>PRO MATCH</span><strong>{summary.score === null ? '—' : `${summary.score}%`}</strong><small>Same heuristic as form score</small></div><div><span>AVG. {summary.blueprint.mode === 'shot' ? 'ARM ANGLE' : 'KNEE ANGLE'}</span><strong>{formatAngle(summary.angle)}</strong><small>{summary.blueprint.mode === 'shot' ? 'Arm direction, not ball flight' : 'At deepest detected position'}</small></div></div>
        <p className="summary-note">{summary.count ? 'Averages use detected reps for this blueprint. Estimates are not professional advice.' : 'Complete a detected rep to see your session score.'}</p>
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
