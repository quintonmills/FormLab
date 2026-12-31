import { VisionFrame } from './visionFrame.ts'

export interface DetectionBox {
  x: number
  y: number
  width: number
  height: number
  confidence: number
}

export interface DetectionFrame {
  timestamp: number
  ball: DetectionBox | null
  rim: DetectionBox | null
}

type WorkerMessage = { type: 'ready' } | { type: 'result'; frame: DetectionFrame } | { type: 'error'; message: string }

export class BasketballDetector {
  private readonly worker: Worker
  private readonly frame = new VisionFrame()
  private ready = false
  private busy = false
  private closed = false
  private lastFrame = -Infinity
  private readonly onError: (message: string) => void

  constructor(onFrame: (frame: DetectionFrame) => void, onError: (message: string) => void, onReady: () => void) {
    this.onError = onError
    this.worker = new Worker(new URL('./detector.worker.ts', import.meta.url), { type: 'module' })
    this.worker.onmessage = (event: MessageEvent<WorkerMessage>) => {
      if (event.data.type === 'ready') { this.ready = true; onReady() }
      else if (event.data.type === 'result') { this.busy = false; onFrame(event.data.frame) }
      else { this.busy = false; this.ready = false; this.onError(event.data.message) }
    }
    this.worker.onerror = event => { this.ready = false; this.busy = false; this.onError(event.message || 'Basketball detection worker failed.') }
    this.worker.postMessage({ type: 'init' })
  }

  submit(video: HTMLVideoElement, timestamp: number) {
    if (!this.ready || this.busy || timestamp - this.lastFrame + .1 < 1000 / 30) return
    if (typeof createImageBitmap !== 'function') { this.ready = false; this.onError('This browser cannot capture frames for basketball detection.'); return }
    this.busy = true; this.lastFrame = timestamp
    let frame: HTMLCanvasElement
    try { frame = this.frame.capture(video) }
    catch (error) {
      this.busy = false; this.ready = false
      console.error('Unable to resize detector frame:', error)
      this.onError('Unable to resize frames for basketball detection.')
      return
    }
    createImageBitmap(frame).then(bitmap => {
      if (this.closed) { bitmap.close(); return }
      this.worker.postMessage({ type: 'frame', timestamp, bitmap }, [bitmap])
    }).catch(error => {
      this.busy = false; this.ready = false
      this.worker.terminate(); this.closed = true
      console.error('Unable to capture detector frame:', error)
      this.onError('Unable to capture frames for basketball detection.')
    })
  }

  close() {
    this.closed = true; this.ready = false
    this.worker.terminate()
  }
}
