import { JOINTS, STRIDE, smoothPose } from './jsFallback.ts'
import type { PhaseAdvance, Smoother } from './jsFallback.ts'
import type { BodyMode, ContextEngine } from './context.ts'

type BloodExports = WebAssembly.Exports & {
  memory: WebAssembly.Memory
  blood_alloc: (size: number, align: number) => number
  smooth_pose: (raw: number, rawLen: number, out: number, outLen: number, previous: number, previousLen: number, velocity: number, velocityLen: number, dt: number) => void
  advance_phase: (state: number, stateLen: number, value: number, dt: number, threshold: number, valid: number) => number
  body_mode: (pose: number, len: number) => number
  form_frame: (pose: number, len: number, previous: number, previousLen: number, output: number, outputLen: number, dt: number, aspect: number) => number
  track_rim: (state: number, stateLen: number, candidate: number, candidateLen: number, dt: number) => number
  track_ball: (state: number, stateLen: number, rim: number, rimLen: number, ball: number, ballLen: number, dt: number) => number
  track_activity: (state: number, stateLen: number, pose: number, poseLen: number, ball: number, ballLen: number, hoop: number, dt: number, aspect: number) => number
  drill_start: (state: number, stateLen: number, mode: number) => void
  drill_step: (state: number, stateLen: number, elapsed: number, x: number, y: number, valid: number, aspect: number) => number
  __wasm_call_ctors?: () => void
}

function bodyMode(value: number): BodyMode {
  if (value === 0 || value === 1 || value === 2) return value
  throw new Error(`Unexpected Blood body mode: ${value}`)
}

export async function createSmoother() {
  const response = await fetch(`${import.meta.env.BASE_URL}biomechanics.wasm`)
  if (!response.ok) throw new Error(`Wasm request failed (${response.status})`)
  const { instance } = await WebAssembly.instantiate(await response.arrayBuffer(), {})
  return createBloodEngine(instance.exports as BloodExports)
}

export function createBloodEngine(e: BloodExports) {
  const size = JOINTS * STRIDE
  e.__wasm_call_ctors?.()
  const pointers = Array.from({ length: 4 }, () => e.blood_alloc(size * 4, 16) >>> 0)
  const statePointer = e.blood_alloc(3 * 4, 16) >>> 0
  const contextSizes = [99, 99, 8, 7, 5, 6, 3, 21, 14]
  const contextPointers = contextSizes.map(length => e.blood_alloc(length * 4, 16) >>> 0)
  if (pointers.some(pointer => !pointer) || !statePointer || contextPointers.some(pointer => !pointer)) throw new Error('Blood memory allocation failed')
  const views = pointers.map(pointer => new Float32Array(e.memory.buffer, pointer, size))
  let stateView = new Float32Array(e.memory.buffer, statePointer, 3)
  const contextViews = contextPointers.map((pointer, index) => new Float32Array(e.memory.buffer, pointer, contextSizes[index]))
  let buffer = e.memory.buffer
  const ensureViews = () => {
    if (buffer === e.memory.buffer) return
    buffer = e.memory.buffer
    for (let i = 0; i < pointers.length; i++) views[i] = new Float32Array(buffer, pointers[i], size)
    stateView = new Float32Array(buffer, statePointer, 3)
    for (let i = 0; i < contextPointers.length; i++) contextViews[i] = new Float32Array(buffer, contextPointers[i], contextSizes[i])
  }
  const smooth: Smoother = (input, output, previous, velocity, dt) => {
    ensureViews()
    views[0].set(input); views[1].set(output); views[2].set(previous); views[3].set(velocity)
    e.smooth_pose(pointers[0], size, pointers[1], size, pointers[2], size, pointers[3], size, dt)
    ensureViews()
    output.set(views[1]); previous.set(views[2]); velocity.set(views[3])
  }
  const advance: PhaseAdvance = (state, value, dt, threshold, valid) => {
    ensureViews()
    stateView.set(state)
    const completed = e.advance_phase(statePointer, 3, value, dt, threshold, valid ? 1 : 0) !== 0
    ensureViews()
    state.set(stateView)
    return completed
  }
  const context: ContextEngine = {
    bodyMode(pose) {
      ensureViews(); contextViews[0].set(pose)
      return bodyMode(e.body_mode(contextPointers[0], contextSizes[0]))
    },
    formFrame(pose, previous, output, dt, aspect) {
      ensureViews(); contextViews[0].set(pose); contextViews[1].set(previous)
      const mode = bodyMode(e.form_frame(contextPointers[0], 99, contextPointers[1], 99, contextPointers[2], 8, dt, aspect))
      ensureViews()
      if (mode) output.set(contextViews[2])
      return mode
    },
    trackRim(state, candidate, dt) {
      ensureViews(); contextViews[3].set(state); contextViews[4].set(candidate)
      const locked = e.track_rim(contextPointers[3], 7, contextPointers[4], 5, dt) !== 0
      ensureViews()
      state.set(contextViews[3]); return locked
    },
    trackBall(state, rim, ball, dt) {
      ensureViews(); contextViews[5].set(state); contextViews[3].set(rim); contextViews[6].set(ball)
      const result = e.track_ball(contextPointers[5], 6, contextPointers[3], 7, contextPointers[6], 3, dt)
      ensureViews()
      state.set(contextViews[5]); return result
    },
    trackActivity(state, pose, ball, hoop, dt, aspect) {
      ensureViews(); contextViews[7].set(state); contextViews[0].set(pose); contextViews[6].set(ball)
      const result = e.track_activity(contextPointers[7], 21, contextPointers[0], 99, contextPointers[6], 3, hoop ? 1 : 0, dt, aspect)
      ensureViews()
      state.set(contextViews[7]); return result
    },
  }
  const drill = {
    start(state: Float32Array, mode: number) {
      ensureViews()
      e.drill_start(contextPointers[8], 14, mode)
      ensureViews(); state.set(contextViews[8])
    },
    step(state: Float32Array, elapsed: number, x: number, y: number, valid: boolean, aspect: number) {
      ensureViews(); contextViews[8].set(state)
      const event = e.drill_step(contextPointers[8], 14, elapsed, x, y, valid ? 1 : 0, aspect)
      ensureViews(); state.set(contextViews[8])
      return event
    },
  }
  return { smooth, advance, context, drill }
}

export { smoothPose }
