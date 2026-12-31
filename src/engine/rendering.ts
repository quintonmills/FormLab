import { JOINTS, STRIDE } from './jsFallback.ts'
import type { Smoother } from './jsFallback.ts'

export class FrameGate {
  private next = -Infinity
  private readonly interval: number

  constructor(interval: number) { this.interval = interval }

  ready(now: number) {
    if (now + .1 < this.next) return false
    this.next = !Number.isFinite(this.next) || now >= this.next + this.interval
      ? now + this.interval : this.next + this.interval
    return true
  }
}

export class VisualBall {
  private readonly raw = new Float32Array(JOINTS * STRIDE)
  private readonly filtered = new Float32Array(JOINTS * STRIDE)
  private readonly previous = new Float32Array(JOINTS * STRIDE)
  private readonly velocity = new Float32Array(JOINTS * STRIDE)
  private timestamp = -Infinity
  private visible = false

  observe(ball: { x: number; y: number } | null, timestamp: number) {
    if (!ball) { this.visible = false; return }
    this.raw[0] = ball.x; this.raw[1] = ball.y
    if (!this.visible || timestamp - this.timestamp > 500) {
      this.filtered.set(this.raw); this.previous.set(this.raw); this.velocity.fill(0)
    }
    this.timestamp = timestamp; this.visible = true
  }

  update(now: number, dt: number, smoother: Smoother) {
    if (!this.visible || now - this.timestamp > 2000) { this.visible = false; return null }
    smoother(this.raw, this.filtered, this.previous, this.velocity, dt)
    return { x: this.filtered[0], y: this.filtered[1] }
  }

  reset() { this.visible = false; this.timestamp = -Infinity }
}
