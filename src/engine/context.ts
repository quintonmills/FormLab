export type BodyMode = 0 | 1 | 2
export interface ContextEngine {
  bodyMode(pose: Float32Array): BodyMode
  formFrame(pose: Float32Array, previous: Float32Array, output: Float32Array, dt: number, aspect: number): BodyMode
  trackRim(state: Float32Array, candidate: Float32Array, dt: number): boolean
  trackBall(state: Float32Array, rim: Float32Array, ball: Float32Array, dt: number): number
  trackActivity(state: Float32Array, pose: Float32Array, ball: Float32Array, hoop: boolean, dt: number, aspect: number): number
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
    if (pose.length < 99) return 0
    for (let i = 11; i <= 16; i++) if (pose[i * 3 + 2] < .5) return 0
    for (let i = 23; i <= 28; i++) if (!(pose[i * 3 + 2] >= .5)) return 1
    return 2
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
    output[0] = Math.max(0, Math.min(100, mode === 2 ? upper - Math.abs(kneeAngle - 130) * .12 - lift * 10 : upper))
    output[1] = elbowAngle; output[2] = shoulderAngle; output[3] = wristSpeed
    output[4] = kneeAngle; output[5] = lift; output[6] = tuck; output[7] = left ? 0 : 1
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
      for (let i = 0; i < 4; i++) state[3 + i] = candidate[i]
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
  trackActivity(state, pose, ball, hoop, dt, aspect) {
    if (state.length < 21 || pose.length < 99 || ball.length < 3 || dt <= 0 || aspect <= 0) return 0
    state[4] += dt
    state[15] = -1
    const shoulders = pose[11 * 3 + 2] >= .5 && pose[12 * 3 + 2] >= .5
    const hips = pose[23 * 3 + 2] >= .5 && pose[24 * 3 + 2] >= .5
    const ankles = pose[27 * 3 + 2] >= .5 && pose[28 * 3 + 2] >= .5
    if (shoulders && hips && ankles) {
      const hipX = (pose[23 * 3] + pose[24 * 3]) * .5
      const hipY = (pose[23 * 3 + 1] + pose[24 * 3 + 1]) * .5
      const shoulderY = (pose[11 * 3 + 1] + pose[12 * 3 + 1]) * .5
      const ankleY = (pose[27 * 3 + 1] + pose[28 * 3 + 1]) * .5
      const shoulderWidth = Math.abs(pose[11 * 3] - pose[12 * 3]) * aspect
      if (shoulderWidth > .01 && ankleY - shoulderY > .05) {
        const speed = state[11] > 0 && dt <= .5 ? Math.abs(hipX - state[10]) * aspect / dt : 0
        const stance = Math.abs(pose[27 * 3] - pose[28 * 3]) * aspect / shoulderWidth
        const drop = (hipY - shoulderY) / (ankleY - shoulderY)
        state[12] = speed; state[13] = stance; state[14] = drop
        state[15] = 30 + Math.min(stance, 2) * 15 + Math.max(0, Math.min(drop, 1)) * 25 + Math.min(speed, 1) * 15
        state[10] = hipX; state[11] = 1
      } else state[11] = 0
    } else state[11] = 0
    const validBall = ball[2] >= Math.fround(.4)
    const highBall = validBall && shoulders && ball[1] < (pose[11 * 3 + 1] + pose[12 * 3 + 1]) * .5
    if (hoop || highBall) {
      state[0] = 1; state[3] = 0; state[8] = 0; state[20] = 0; state[6] = 0
      return 0
    }
    if (!validBall || !hips || dt > .5 || ball[1] <= (pose[23 * 3 + 1] + pose[24 * 3 + 1]) * .5) {
      state[0] = 0; state[3] = 0; state[8] = 0; state[20] = 0; state[6] = 0
      return 0
    }
    let event = 0
    if (state[3] > 0) {
      const velocity = (ball[1] - state[1]) / dt
      if (velocity < -.05 && state[2] > .05 && state[4] >= Math.fround(.18)) {
        state[5]++
        if (state[20] > 0 && state[4] <= 2) {
          state[6] = 60 / state[4]
          if (state[6] > state[7]) state[7] = state[6]
          state[20]++
        } else { state[6] = 0; state[20] = 1 }
        state[4] = 0; state[17] = ball[0]; state[18] = state[1]
        event = 1
      }
      if (Math.abs(velocity) > .05) state[2] = velocity
    }
    state[1] = ball[1]; state[3] = 1
    if (state[4] > 2) { state[20] = 0; state[6] = 0 }
    state[0] = state[20] >= 2 ? 2 : 0
    if (state[0] === 2 && pose[15 * 3 + 2] >= .5 && pose[16 * 3 + 2] >= .5) {
      const mid = (pose[23 * 3] + pose[24 * 3]) * .5
      const left = Math.min(pose[15 * 3], pose[16 * 3]), right = Math.max(pose[15 * 3], pose[16 * 3])
      if (ball[0] >= left && ball[0] <= right) {
        const side = ball[0] < mid - .015 ? -1 : ball[0] > mid + .015 ? 1 : 0
        if (side !== 0) {
          if (state[8] !== 0 && state[8] !== side) { state[9]++; event += 2 }
          state[8] = side
        }
      }
    }
    return event
  },
}
