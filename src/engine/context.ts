export type BodyMode = 0 | 1 | 2
export interface ContextEngine {
  bodyMode(pose: Float32Array): BodyMode
  formFrame(pose: Float32Array, previous: Float32Array, output: Float32Array, dt: number, aspect: number): BodyMode
  trackRim(state: Float32Array, candidate: Float32Array, dt: number): boolean
  trackBall(state: Float32Array, rim: Float32Array, ball: Float32Array, dt: number): number
}

function angleDegrees(y: number, x: number) {
  const ay = Math.abs(y), ax = Math.abs(x)
  if (ax + ay < .000001) return 0
  const ratio = ax > ay ? ay / ax : ax / ay
  const part = ratio * (45 + (1 - ratio) * (14.163 + 3.8 * ratio))
  const angle = ax > ay ? part : 90 - part
  return x < 0 ? 180 - angle : angle
}

function jointAngle(p: Float32Array, a: number, b: number, c: number, aspect: number) {
  const ax = (p[a * 3] - p[b * 3]) * aspect, ay = p[a * 3 + 1] - p[b * 3 + 1]
  const cx = (p[c * 3] - p[b * 3]) * aspect, cy = p[c * 3 + 1] - p[b * 3 + 1]
  return angleDegrees(ax * cy - ay * cx, ax * cx + ay * cy)
}

export const fallbackContext: ContextEngine = {
  bodyMode(pose) {
    if (pose.length < 99 || [11, 12, 13, 14, 15, 16].some(i => pose[i * 3 + 2] < .5)) return 0
    return [23, 24, 25, 26, 27, 28].every(i => pose[i * 3 + 2] >= .5) ? 2 : 1
  },
  formFrame(p, previous, output, dt, aspect) {
    if (output.length < 8 || previous.length < 99 || aspect <= 0) return 0
    const mode = this.bodyMode(p)
    if (!mode) return 0
    const left = p[15 * 3 + 1] < p[16 * 3 + 1]
    const shoulder = left ? 11 : 12, elbow = left ? 13 : 14, wrist = left ? 15 : 16
    const hand = left ? 19 : 20, hip = left ? 23 : 24, knee = left ? 25 : 26, ankle = left ? 27 : 28
    const width = Math.abs(p[11 * 3] - p[12 * 3]) * aspect
    if (width < .001 || previous[shoulder * 3 + 2] < .5 || previous[elbow * 3 + 2] < .5 || previous[wrist * 3 + 2] < .5 || dt <= 0) return 0
    const elbowAngle = jointAngle(p, shoulder, elbow, wrist, aspect)
    const shoulderAngle = angleDegrees((p[elbow * 3] - p[shoulder * 3]) * aspect, p[shoulder * 3 + 1] - p[elbow * 3 + 1])
    let wristSpeed: number
    if (p[hand * 3 + 2] >= .5 && previous[hand * 3 + 2] >= .5) {
      wristSpeed = Math.abs(jointAngle(p, elbow, wrist, hand, aspect) - jointAngle(previous, elbow, wrist, hand, aspect)) / dt
    } else {
      const dx = ((p[wrist * 3] - previous[wrist * 3]) - (p[shoulder * 3] - previous[shoulder * 3])) * aspect
      const dy = (p[wrist * 3 + 1] - previous[wrist * 3 + 1]) - (p[shoulder * 3 + 1] - previous[shoulder * 3 + 1])
      wristSpeed = (Math.abs(dx) + Math.abs(dy)) * 90 / width / dt
    }
    const tuck = Math.abs(p[elbow * 3] - p[shoulder * 3]) * aspect / width
    const upper = 100 - tuck * 20 - Math.abs(shoulderAngle - 45) * .25 - Math.max(0, 150 - wristSpeed) * .04
    const kneeAngle = mode === 2 ? jointAngle(p, hip, knee, ankle, aspect) : -1
    const lift = mode === 2 ? Math.abs(p[shoulder * 3] - p[hip * 3]) * aspect / width : 0
    output.set([Math.max(0, Math.min(100, mode === 2 ? upper - Math.abs(kneeAngle - 130) * .12 - lift * 10 : upper)), elbowAngle, shoulderAngle, wristSpeed, kneeAngle, lift, tuck, left ? 0 : 1])
    return mode
  },
  trackRim(state, candidate, dt) {
    if (state.length < 7 || candidate.length < 5) return false
    if (candidate[4] < .5 || candidate[2] <= 0 || candidate[3] <= 0) {
      state[2] += dt
      if (state[2] > Math.fround(.8)) { state[0] = 0; state[1] = 0 }
      return state[0] >= 1
    }
    state[2] = 0
    const tolerance = state[5] > Math.fround(.043) ? state[5] * .35 : .015
    const shift = Math.abs(candidate[0] - state[3]) + Math.abs(candidate[1] - state[4])
    if (state[1] === 0 || shift > tolerance || Math.abs(candidate[2] - state[5]) > tolerance) {
      state[0] = 0; state[1] = 1
      state.set(candidate.subarray(0, 4), 3)
      return false
    }
    state[1]++
    for (let i = 0; i < 4; i++) state[3 + i] = state[3 + i] * .7 + candidate[i] * .3
    if (state[1] >= 3) state[0] = 1
    return state[0] >= 1
  },
  trackBall(state, rim, ball, dt) {
    if (state.length < 6 || rim.length < 7 || ball.length < 3) return 0
    if (rim[0] < 1) { state[2] = 0; state[3] = 0; return 0 }
    if (state[4] > 0) { state[4] -= dt; return 0 }
    state[2] += dt
    if (ball[2] < Math.fround(.4)) {
      if (state[3] === 1 && state[2] > Math.fround(1.2)) { state[3] = 0; state[4] = 1; state[5] = -1; return 2 }
      return 0
    }
    const range = Math.max(rim[5] * 3, .12)
    if (state[3] === 0) {
      if (ball[1] < rim[4] && Math.abs(ball[0] - rim[3]) < range && rim[4] - ball[1] < range) { state[3] = 1; state[2] = 0 }
    } else {
      const dx = ball[0] - state[0], dy = ball[1] - state[1]
      if (state[1] < rim[4] && ball[1] >= rim[4] && dy > 0) {
        const crossing = state[0] + dx * (rim[4] - state[1]) / dy
        state[5] = angleDegrees(dy, Math.abs(dx)); state[3] = 0; state[4] = 1; state[2] = 0
        return Math.abs(crossing - rim[3]) <= rim[5] * .5 ? 1 : 2
      }
      if (state[2] > 3 || Math.abs(ball[0] - rim[3]) > range * 1.5) { state[3] = 0; state[4] = 1; state[5] = -1; return 2 }
    }
    state[0] = ball[0]; state[1] = ball[1]
    return 0
  },
}
