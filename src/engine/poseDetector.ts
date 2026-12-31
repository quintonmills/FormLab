import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision'
import type { Landmark } from './poseTracker'
import { VisionFrame } from './visionFrame.ts'

type Message = { type: 'ready' } | { type: 'result'; timestamp: number; landmarks: Landmark[] | undefined } | { type: 'error'; message: string }

export class PoseDetector {
  private worker: Worker | null = null
  private detector: PoseLandmarker | null = null
  private readonly frame = new VisionFrame()
  private busy = false
  private closed = false
  private lastFrame = -Infinity
  private failure: Error | null = null
  private onResult: ((landmarks: readonly Landmark[] | undefined, timestamp: number) => void) | null = null
  private onError: ((error: Error) => void) | null = null

  async initialize() {
    try {
      if (typeof Worker === 'undefined' || typeof createImageBitmap !== 'function') throw new Error('Pose worker is unsupported.')
      const worker = new Worker(new URL('./poseDetector.worker.ts', import.meta.url), { type: 'module' })
      this.worker = worker
      await new Promise<void>((resolve, reject) => {
        let ready = false
        const fail = (error: Error) => {
          this.busy = false
          if (!ready) reject(error)
          else { this.failure = error; this.onError?.(error) }
        }
        worker.onmessage = (event: MessageEvent<Message>) => {
          const message = event.data
          if (message.type === 'ready') { ready = true; resolve() }
          else if (message.type === 'error') fail(new Error(message.message))
          else {
            this.busy = false
            this.onResult?.(message.landmarks, message.timestamp)
          }
        }
        worker.onerror = event => fail(new Error(event.message || 'Pose worker failed.'))
        worker.postMessage({ type: 'init' })
      })
      if (this.closed) worker.terminate()
      return
    } catch (error) {
      this.worker?.terminate(); this.worker = null
      if (this.closed) throw error
      console.warn('Pose worker unavailable; using main-thread inference:', error)
    }
    const files = await FilesetResolver.forVisionTasks('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/wasm')
    const detector = await PoseLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task' },
      runningMode: 'VIDEO', numPoses: 1,
    })
    if (this.closed) detector.close()
    else this.detector = detector
  }

  submit(video: HTMLVideoElement, timestamp: number, onResult: (landmarks: readonly Landmark[] | undefined, timestamp: number) => void, onError: (error: Error) => void) {
    if (this.closed) return
    if (this.failure) { onError(this.failure); return }
    if (this.busy || timestamp - this.lastFrame + .1 < 1000 / 30 || (!this.worker && !this.detector)) return
    this.lastFrame = timestamp
    this.onResult = onResult; this.onError = onError
    if (this.detector) {
      try { onResult(this.detector.detectForVideo(this.frame.capture(video), timestamp).landmarks[0], timestamp) }
      catch (error) { onError(error instanceof Error ? error : new Error('Pose detection failed.')) }
      return
    }
    this.busy = true
    let frame: HTMLCanvasElement
    try { frame = this.frame.capture(video) }
    catch (error) {
      this.busy = false
      onError(error instanceof Error ? error : new Error('Unable to resize pose frame.'))
      return
    }
    createImageBitmap(frame).then(bitmap => {
      if (this.closed || !this.worker) { bitmap.close(); return }
      this.worker.postMessage({ type: 'frame', timestamp, bitmap }, [bitmap])
    }).catch(error => {
      this.busy = false
      if (!this.closed) onError(error instanceof Error ? error : new Error('Unable to capture pose frame.'))
    })
  }

  close() {
    this.closed = true
    this.worker?.terminate(); this.worker = null
    this.detector?.close(); this.detector = null
  }
}
