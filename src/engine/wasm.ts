import { JOINTS, STRIDE, smoothPose } from './jsFallback'
import type { PhaseAdvance, Smoother } from './jsFallback'

type BloodExports = WebAssembly.Exports & {
  memory: WebAssembly.Memory
  blood_alloc: (size: number, align: number) => number
  smooth_pose: (raw: number, rawLen: number, out: number, outLen: number, previous: number, previousLen: number, velocity: number, velocityLen: number, dt: number) => void
  advance_phase: (state: number, stateLen: number, value: number, dt: number, threshold: number, valid: number) => number
  __wasm_call_ctors?: () => void
}

export async function createSmoother() {
  const size = JOINTS * STRIDE
  const response = await fetch(`${import.meta.env.BASE_URL}biomechanics.wasm`)
  if (!response.ok) throw new Error(`Wasm request failed (${response.status})`)
  const { instance } = await WebAssembly.instantiate(await response.arrayBuffer(), {})
  const e = instance.exports as BloodExports
  e.__wasm_call_ctors?.()
  const pointers = Array.from({ length: 4 }, () => e.blood_alloc(size * 4, 16) >>> 0)
  const statePointer = e.blood_alloc(3 * 4, 16) >>> 0
  if (pointers.some(pointer => !pointer) || !statePointer) throw new Error('Blood memory allocation failed')
  let views = pointers.map(pointer => new Float32Array(e.memory.buffer, pointer, size))
  let stateView = new Float32Array(e.memory.buffer, statePointer, 3)
  const smooth: Smoother = (input, output, previous, velocity, dt) => {
    if (views[0].buffer !== e.memory.buffer) views = pointers.map(pointer => new Float32Array(e.memory.buffer, pointer, size))
    views[0].set(input); views[1].set(output); views[2].set(previous); views[3].set(velocity)
    e.smooth_pose(pointers[0], size, pointers[1], size, pointers[2], size, pointers[3], size, dt)
    output.set(views[1]); previous.set(views[2]); velocity.set(views[3])
  }
  const advance: PhaseAdvance = (state, value, dt, threshold, valid) => {
    if (stateView.buffer !== e.memory.buffer) stateView = new Float32Array(e.memory.buffer, statePointer, 3)
    stateView.set(state)
    const completed = e.advance_phase(statePointer, 3, value, dt, threshold, valid ? 1 : 0) !== 0
    state.set(stateView)
    return completed
  }
  return { smooth, advance }
}

export { smoothPose }
