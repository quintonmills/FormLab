import { JOINTS, STRIDE } from './jsFallback.ts'
import type { Smoother } from './jsFallback.ts'
import type { BodyMode } from './context.ts'

const EDGES = [[11,12],[11,13],[13,15],[12,14],[14,16],[11,23],[12,24],[23,24],[23,25],[25,27],[24,26],[26,28],[27,31],[28,32]]

export function drawSkeleton(ctx: CanvasRenderingContext2D, pose: Float32Array, bodyMode: BodyMode, left: number, top: number, width: number, height: number) {
  ctx.beginPath()
  for (let i = 0; i < EDGES.length; i++) {
    const a = EDGES[i][0], b = EDGES[i][1]
    if (bodyMode !== 2 && (a > 16 || b > 16)) continue
    if (!(pose[a * STRIDE + 3] >= .35) || !(pose[b * STRIDE + 3] >= .35)) continue
    ctx.moveTo(left + pose[a * STRIDE] * width, top + pose[a * STRIDE + 1] * height)
    ctx.lineTo(left + pose[b * STRIDE] * width, top + pose[b * STRIDE + 1] * height)
  }
  ctx.stroke()
}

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
  private readonly position = { x: 0, y: 0 }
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
    this.position.x = this.filtered[0]; this.position.y = this.filtered[1]
    return this.position
  }

  reset() { this.visible = false; this.timestamp = -Infinity }
}

export class BallTrail {
  private readonly points = Array.from({ length: 110 }, () => ({ x: 0, y: 0, time: 0 }))
  private start = 0
  length = 0

  clear() { this.start = 0; this.length = 0 }

  expire(now: number) {
    while (this.length && now - this.points[this.start].time > 1800) {
      this.start = (this.start + 1) % this.points.length
      this.length--
    }
  }

  add(x: number, y: number, time: number) {
    if (this.length === this.points.length) {
      this.start = (this.start + 1) % this.points.length
      this.length--
    }
    const point = this.points[(this.start + this.length) % this.points.length]
    point.x = x; point.y = y; point.time = time
    this.length++
  }

  get(index: number) { return this.points[(this.start + index) % this.points.length] }
}
