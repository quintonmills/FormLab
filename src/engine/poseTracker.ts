import { JOINTS, STRIDE } from './jsFallback.ts'

export interface Landmark {
  x: number
  y: number
  z: number
  visibility?: number
}

const HOLD_MS = 300
const MIN_VISIBILITY = 0.35

export class PoseTracker {
  readonly observed = new Uint8Array(JOINTS)
  readonly confidence = new Float32Array(JOINTS)
  private lastSeen = new Float64Array(JOINTS).fill(-Infinity)

  reset() {
    this.observed.fill(0); this.confidence.fill(0)
    this.lastSeen.fill(-Infinity)
  }

  update(landmarks: readonly Landmark[] | undefined, raw: Float32Array, filtered: Float32Array, now: number) {
    let visible = 0
    for (let i = 0; i < JOINTS; i++) {
      const point = landmarks?.[i]
      const offset = i * STRIDE
      const seen = !!point && (point.visibility ?? 1) >= MIN_VISIBILITY &&
        Number.isFinite(point.x) && Number.isFinite(point.y) && Number.isFinite(point.z) &&
        point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1
      this.observed[i] = seen ? 1 : 0
      this.confidence[i] = seen ? Math.max(0, Math.min(1, point.visibility ?? 1)) : 0
      if (seen) {
        const reacquired = now - this.lastSeen[i] > HOLD_MS
        raw[offset] = point.x
        raw[offset + 1] = point.y
        raw[offset + 2] = point.z
        if (reacquired) {
          filtered[offset] = point.x
          filtered[offset + 1] = point.y
          filtered[offset + 2] = point.z
        }
        this.lastSeen[i] = now
        visible++
      }
      raw[offset + 3] = now - this.lastSeen[i] <= HOLD_MS ? 1 : 0
    }
    return visible
  }
}
