export const JOINTS = 33
export const STRIDE = 4
export type Mode = 'shot' | 'squat'
export type Phase = 'Set' | 'Load' | 'Release' | 'Follow-through' | 'Complete'

export interface Metrics {
  elbow: number | null
  knee: number | null
  shoulder: number | null
  torso: number | null
  arc: number | null
  score: number | null
  cue: string
}

export type Smoother = (raw: Float32Array, filtered: Float32Array, previous: Float32Array, velocity: Float32Array, dt: number) => void
export type PhaseAdvance = (state: Float32Array, value: number, dt: number, threshold: number, valid: boolean) => boolean

export const smoothPose: Smoother = (raw, filtered, previous, velocity, dt) => {
  const derivativeAlpha = dt / (dt + 0.15915494)
  for (let i = 0; i < raw.length; i++) {
    const derivative = (raw[i] - previous[i]) / dt
    velocity[i] += derivativeAlpha * (derivative - velocity[i])
    const cutoff = 1 + .7 * Math.abs(velocity[i])
    const alpha = dt / (dt + 0.15915494 / cutoff)
    filtered[i] += alpha * (raw[i] - filtered[i])
    previous[i] = raw[i]
  }
}

function angle(p: Float32Array, a: number, b: number, c: number, aspect: number) {
  const ax = (p[a * 4] - p[b * 4]) * aspect
  const ay = p[a * 4 + 1] - p[b * 4 + 1]
  const cx = (p[c * 4] - p[b * 4]) * aspect
  const cy = p[c * 4 + 1] - p[b * 4 + 1]
  const denom = Math.hypot(ax, ay) * Math.hypot(cx, cy)
  if (denom < 0.00001) return 0
  return Math.acos(Math.max(-1, Math.min(1, (ax * cx + ay * cy) / denom))) * 180 / Math.PI
}

export function solve(p: Float32Array, mode: Mode, targetArc: number, aspect = 1, observed?: Uint8Array): Metrics {
  const has = (...indices: number[]) => indices.every(i => observed ? observed[i] === 1 : p[i * STRIDE + 3] >= .35)
  const elbow = has(12, 14, 16) ? angle(p, 12, 14, 16, aspect) : null
  const knee = has(24, 26, 28) ? angle(p, 24, 26, 28, aspect) : null
  const shoulder = has(14, 12, 24) ? angle(p, 14, 12, 24, aspect) : null
  const dx = Math.abs(p[12 * 4] - p[24 * 4]) * aspect
  const dy = Math.abs(p[12 * 4 + 1] - p[24 * 4 + 1])
  const torso = has(12, 24) ? Math.atan2(dx, dy) * 180 / Math.PI : null
  // Arm direction is a visual proxy, not a measured ball trajectory.
  const arc = has(14, 16) ? Math.atan2(p[14 * 4 + 1] - p[16 * 4 + 1], Math.abs(p[16 * 4] - p[14 * 4]) * aspect) * 180 / Math.PI : null
  const score = mode === 'shot'
    ? elbow !== null && arc !== null ? 100 - Math.abs(elbow - 90) * 0.35 - Math.abs(arc - targetArc) * 0.6 : null
    : knee !== null && torso !== null ? 100 - Math.abs(knee - 95) * 0.35 - torso * 0.6 : null
  const cue = mode === 'shot'
    ? score === null ? 'Show your shooting shoulder, elbow and wrist to score your shot.' : arc !== null && arc < targetArc - 7 ? 'Lift your follow-through for a higher arm angle.' : elbow !== null && elbow > 110 ? 'Bring your shooting elbow closer to a right angle.' : 'Nice alignment. Keep your follow-through relaxed.'
    : score === null ? 'Show your shoulder, hip, knee and ankle to score your squat.' : knee !== null && knee > 125 ? 'Sit a little deeper while keeping your heels grounded.' : torso !== null && torso > 30 ? 'Keep your chest lifted as you drive upward.' : 'Strong position. Keep your knees tracking over your toes.'
  return { elbow, knee, shoulder, torso, arc, score: score === null ? null : Math.round(Math.max(0, Math.min(100, score))), cue }
}

export const PHASES: Phase[] = ['Set', 'Load', 'Release', 'Follow-through', 'Complete']
export const advancePhase: PhaseAdvance = (state, value, dt, threshold, valid) => {
  if (!valid) { state[0] = 0; state[2] = 0; return false }
  state[2] += Math.fround(dt)
  value = Math.fround(value); threshold = Math.fround(threshold)
  if (state[0] === 0 && value < 125) { state[0] = 1; state[2] = 0 }
  else if (state[0] === 1 && value > threshold && state[2] > Math.fround(.18)) { state[0] = 2; state[2] = 0 }
  else if (state[0] === 2 && state[2] > .25) { state[0] = 3; state[2] = 0 }
  else if (state[0] === 3 && state[2] > Math.fround(.35)) { state[0] = 4; state[1]++; state[2] = 0; return true }
  else if (state[0] === 4 && state[2] > .5) { state[0] = 0; state[2] = 0 }
  return false
}
