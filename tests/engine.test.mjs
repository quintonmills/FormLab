import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { demoPose } from '../src/engine/demo.ts'
import { advancePhase, smoothPose, solve } from '../src/engine/jsFallback.ts'
import { PoseTracker } from '../src/engine/poseTracker.ts'
import { fallbackContext } from '../src/engine/context.ts'
import { BallTrail, drawSkeleton, FrameGate, VisualBall } from '../src/engine/rendering.ts'
import { createBloodEngine } from '../src/engine/wasm.ts'
import { PoseDetector } from '../src/engine/poseDetector.ts'
import { BasketballDetector } from '../src/engine/detector.ts'
import { VisionFrame } from '../src/engine/visionFrame.ts'

test('skeleton segments share one path while respecting framing and visibility', () => {
  const calls = []
  const ctx = {
    beginPath() { calls.push(['begin']) },
    moveTo(x, y) { calls.push(['move', x, y]) },
    lineTo(x, y) { calls.push(['line', x, y]) },
    stroke() { calls.push(['stroke']) },
  }
  const pose = new Float32Array(132)
  for (const i of [11, 12, 13, 15, 23, 25, 27, 31]) {
    pose[i * 4] = i; pose[i * 4 + 1] = i * 2; pose[i * 4 + 3] = 1
  }
  drawSkeleton(ctx, pose, 1, 10, 20, 2, 3)
  assert.deepEqual(calls, [
    ['begin'],
    ['move', 32, 86], ['line', 34, 92],
    ['move', 32, 86], ['line', 36, 98],
    ['move', 36, 98], ['line', 40, 110],
    ['stroke'],
  ])
  calls.length = 0
  drawSkeleton(ctx, pose, 2, 10, 20, 2, 3)
  assert.equal(calls.filter(call => call[0] === 'begin').length, 1)
  assert.equal(calls.filter(call => call[0] === 'stroke').length, 1)
  assert.equal(calls.filter(call => call[0] === 'line').length, 7)
  assert.deepEqual(calls.slice(-3), [['move', 64, 182], ['line', 72, 206], ['stroke']])
  calls.length = 0
  pose.fill(0)
  drawSkeleton(ctx, pose, 2, 10, 20, 2, 3)
  assert.deepEqual(calls, [['begin'], ['stroke']])
})

test('render gate targets 60 fps across refresh rates and recovers after a pause', () => {
  for (const refresh of [30, 60, 120, 144]) {
    const gate = new FrameGate(1000 / 60)
    let frames = 0
    for (let i = 0; i < refresh * 10; i++) if (gate.ready(i * 1000 / refresh)) frames++
    assert.ok(Math.abs(frames - Math.min(refresh, 60) * 10) <= 1, `${refresh} Hz: ${frames}`)
    assert.equal(gate.ready(20000), true)
    assert.equal(gate.ready(20001), false)
  }
})

test('visual ball smooths between observations and resets on loss or reacquisition', () => {
  const ball = new VisualBall()
  ball.observe({ x: .2, y: .3 }, 0)
  assert.ok(Math.abs(ball.update(0, 1 / 60, smoothPose).x - .2) < .00001)
  ball.observe({ x: .8, y: .6 }, 33)
  const first = ball.update(33, 1 / 60, smoothPose).x
  const next = ball.update(50, 1 / 60, smoothPose)
  assert.ok(first > .2 && first < .8)
  assert.ok(next.x > first && next.x < .8)
  assert.equal(next, ball.update(66, 1 / 60, smoothPose))
  assert.equal(ball.update(2034, 1 / 60, smoothPose), null)
  ball.observe({ x: .4, y: .5 }, 2100)
  assert.ok(Math.abs(ball.update(2100, 1 / 60, smoothPose).x - .4) < .00001)
  ball.observe(null, 2133)
  assert.equal(ball.update(2133, 1 / 60, smoothPose), null)
})

test('ball trail reuses bounded storage, expires points and preserves order', () => {
  const trail = new BallTrail()
  for (let i = 0; i < 111; i++) trail.add(i, i + 1, i * 10)
  assert.equal(trail.length, 110)
  assert.equal(trail.get(0).x, 1)
  assert.equal(trail.get(109).x, 110)
  const reused = trail.get(0)
  trail.expire(1811)
  assert.equal(trail.get(0).x, 2)
  trail.add(111, 112, 1811)
  assert.equal(trail.get(109), reused)
  trail.clear()
  assert.equal(trail.length, 0)
})

test('Blood bridge reuses all views and rebinds them on memory growth', async () => {
  const { instance } = await WebAssembly.instantiate(await readFile('public/biomechanics.wasm'), {})
  const exports = instance.exports
  let growDuringSmooth = false
  const engine = createBloodEngine({
    ...exports,
    smooth_pose(...args) {
      exports.smooth_pose(...args)
      if (growDuringSmooth) { growDuringSmooth = false; exports.memory.grow(1) }
    },
  })
  const raw = new Float32Array(132).fill(.5), output = new Float32Array(132)
  const previous = new Float32Array(132), velocity = new Float32Array(132)
  const expected = new Float32Array(132), expectedPrevious = new Float32Array(132), expectedVelocity = new Float32Array(132)
  const state = new Float32Array(3), pose = new Float32Array(99), posePrevious = new Float32Array(99)
  const form = new Float32Array(8), rim = new Float32Array(7), candidate = new Float32Array([.5, .4, .1, .03, .9])
  const ballState = new Float32Array(6), ball = new Float32Array([.5, .3, .9]), activity = new Float32Array(21)
  const drill = new Float32Array(14)
  engine.drill.start(drill, 2)
  const OriginalFloat32Array = globalThis.Float32Array
  let allocations = 0
  globalThis.Float32Array = new Proxy(OriginalFloat32Array, {
    construct(target, args) { allocations++; return Reflect.construct(target, args) },
  })
  try {
    const step = () => {
      smoothPose(raw, expected, expectedPrevious, expectedVelocity, 1 / 60)
      engine.smooth(raw, output, previous, velocity, 1 / 60)
      assert.ok(Math.abs(output[0] - expected[0]) < .00001)
      engine.advance(state, 90, .016, 145, true)
      assert.equal(engine.context.bodyMode(pose), 0)
      assert.equal(engine.context.formFrame(pose, posePrevious, form, .033, 1), 0)
      engine.context.trackRim(rim, candidate, .1)
      engine.context.trackBall(ballState, rim, ball, .1)
      engine.context.trackActivity(activity, pose, ball, false, .1, 1)
      engine.drill.step(drill, .1, 0, 0, false, 1)
    }
    step(); step()
    assert.equal(allocations, 0)
    exports.memory.grow(1)
    step()
    assert.equal(allocations, 14)
    assert.equal(state[0], 1)
    assert.equal(rim[0], 1)
    assert.ok(Math.abs(rim[3] - candidate[0]) < .00001)
    step()
    assert.equal(allocations, 14)
    growDuringSmooth = true
    step()
    assert.equal(allocations, 28)
    step()
    assert.equal(allocations, 28)
  } finally {
    globalThis.Float32Array = OriginalFloat32Array
  }
})

test('Blood drill bridge measures spatial hits, expiration, and a single timed finish', async () => {
  const { instance } = await WebAssembly.instantiate(await readFile('public/biomechanics.wasm'), {})
  const { drill } = createBloodEngine(instance.exports)
  const state = new Float32Array(14)
  drill.start(state, 2)
  assert.equal(drill.step(state, .1, .30, .65, true, 2), 0)
  assert.equal(drill.step(state, .5, .25, .65, false, 1), 0)
  assert.equal(drill.step(state, .5, .25, .65, true, 1), 1)
  assert.equal(state[8], 1)
  assert.equal(state[9], 500)
  assert.equal(state[4], .75)
  assert.equal(drill.step(state, 3.5, 0, 0, false, 1), 0)
  assert.equal(state[10], 0)
  assert.equal(state[4], .25)
  state[12] = .1
  assert.equal(drill.step(state, 4, .4, .65, true, 1), 1)
  assert.ok(Math.abs(state[4] - .6) < .00001)
  assert.equal(drill.step(state, 30, .25, .65, true, 1), 2)
  assert.equal(state[8], 2)
  assert.equal(drill.step(state, 31, .25, .65, true, 1), 0)
  drill.start(state, 1)
  assert.equal(drill.step(state, 59, .25, .65, true, 1), 0)
  assert.equal(drill.step(state, 60, .25, .65, true, 1), 2)
})

test('pose smoothing advances on render frames between vision observations', () => {
  const raw = new Float32Array(132), filtered = new Float32Array(132)
  const previous = new Float32Array(132), velocity = new Float32Array(132)
  const tracker = new PoseTracker()
  tracker.update([{ x: .2, y: .5, z: 0 }], raw, filtered, 0)
  previous.set(raw)
  tracker.update([{ x: .8, y: .5, z: 0 }], raw, filtered, 33)
  smoothPose(raw, filtered, previous, velocity, 1 / 60)
  const first = filtered[0]
  smoothPose(raw, filtered, previous, velocity, 1 / 60)
  assert.ok(first > .2 && filtered[0] > first && filtered[0] < .8)
  tracker.update(undefined, raw, filtered, 334)
  assert.equal(raw[3], 0)
})

test('vision frames preserve aspect ratio, avoid upscaling and reuse their canvas', t => {
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
  const calls = []
  const canvas = { width: 300, height: 150, getContext: () => ({ drawImage: (...args) => calls.push(args) }) }
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: () => canvas } })
  t.after(() => {
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument)
    else delete globalThis.document
  })
  const source = new VisionFrame()
  for (const [videoWidth, videoHeight, width, height] of [
    [1920, 1080, 384, 216], [1080, 1920, 384, 683], [320, 240, 320, 240],
  ]) {
    const video = { videoWidth, videoHeight }
    assert.equal(source.capture(video), canvas)
    assert.deepEqual([canvas.width, canvas.height], [width, height])
    assert.deepEqual(calls.at(-1), [video, 0, 0, width, height])
  }
  assert.throws(() => source.capture({ videoWidth: 0, videoHeight: 0 }), /dimensions/)
})

test('vision workers receive downscaled frames, throttle submissions and never queue inference', async t => {
  const workers = []
  class MockWorker {
    messages = []
    constructor() { workers.push(this) }
    postMessage(message) {
      this.messages.push(message)
      if (message.type === 'init') queueMicrotask(() => this.onmessage({ data: { type: 'ready' } }))
    }
    terminate() { this.terminated = true }
    result(data) { this.onmessage({ data }) }
  }
  const originalWorker = Object.getOwnPropertyDescriptor(globalThis, 'Worker')
  const originalBitmap = Object.getOwnPropertyDescriptor(globalThis, 'createImageBitmap')
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
  const sizes = []
  Object.defineProperty(globalThis, 'Worker', { configurable: true, value: MockWorker })
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: () => ({ width: 0, height: 0, getContext: () => ({ drawImage() {} }) }) } })
  Object.defineProperty(globalThis, 'createImageBitmap', { configurable: true, value: async canvas => {
    sizes.push([canvas.width, canvas.height])
    return { close() {} }
  } })
  t.after(() => {
    if (originalWorker) Object.defineProperty(globalThis, 'Worker', originalWorker)
    else delete globalThis.Worker
    if (originalBitmap) Object.defineProperty(globalThis, 'createImageBitmap', originalBitmap)
    else delete globalThis.createImageBitmap
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument)
    else delete globalThis.document
  })
  const video = { videoWidth: 1920, videoHeight: 1080 }
  const pose = new PoseDetector()
  await pose.initialize()
  const frames = []
  const onError = error => { throw error }
  pose.submit(video, 0, (landmarks, timestamp) => frames.push(timestamp), onError)
  pose.submit(video, 34, () => {}, onError)
  await Promise.resolve()
  assert.equal(workers[0].messages.filter(message => message.type === 'frame').length, 1)
  workers[0].result({ type: 'result', timestamp: 0, landmarks: [] })
  pose.submit(video, 16, () => {}, onError)
  pose.submit(video, 33.3, (landmarks, timestamp) => frames.push(timestamp), onError)
  await Promise.resolve()
  assert.equal(workers[0].messages.filter(message => message.type === 'frame').length, 2)
  workers[0].result({ type: 'result', timestamp: 33.3, landmarks: [] })
  assert.deepEqual(frames, [0, 33.3])
  pose.close()

  const fallbackPose = new PoseDetector()
  let fallbackSize
  fallbackPose.detector = {
    detectForVideo(frame) { fallbackSize = [frame.width, frame.height]; return { landmarks: [[]] } },
    close() {},
  }
  fallbackPose.submit(video, 0, () => {}, onError)
  assert.deepEqual(fallbackSize, [384, 216])
  fallbackPose.close()

  const failedPose = new PoseDetector()
  await failedPose.initialize()
  workers[1].result({ type: 'error', message: 'worker stopped' })
  let failure
  failedPose.submit(video, 0, () => {}, error => { failure = error })
  assert.equal(failure.message, 'worker stopped')
  failedPose.close()

  const basketball = new BasketballDetector(() => {}, onError, () => {})
  await Promise.resolve()
  basketball.submit(video, 0)
  basketball.submit(video, 34)
  await Promise.resolve()
  assert.equal(workers[2].messages.filter(message => message.type === 'frame').length, 1)
  workers[2].result({ type: 'result', frame: { timestamp: 0, ball: null, rim: null } })
  basketball.submit(video, 16)
  basketball.submit(video, 33.3)
  await Promise.resolve()
  assert.equal(workers[2].messages.filter(message => message.type === 'frame').length, 2)
  assert.deepEqual(sizes, [[384, 216], [384, 216], [384, 216], [384, 216]])
  basketball.close()
})

async function bloodContext() {
  const { instance } = await WebAssembly.instantiate(await readFile('public/biomechanics.wasm'), {})
  const e = instance.exports
  e.__wasm_call_ctors?.()
  const sizes = [99, 99, 8, 7, 5, 6, 3, 21]
  const pointers = sizes.map(size => e.blood_alloc(size * 4, 16))
  const views = pointers.map((pointer, index) => new Float32Array(e.memory.buffer, pointer, sizes[index]))
  return {
    bodyMode(pose) { views[0].set(pose); return e.body_mode(pointers[0], 99) },
    formFrame(pose, previous, output, dt, aspect) {
      views[0].set(pose); views[1].set(previous)
      const result = e.form_frame(pointers[0], 99, pointers[1], 99, pointers[2], 8, dt, aspect)
      if (result) output.set(views[2])
      return result
    },
    trackRim(state, candidate, dt) {
      views[3].set(state); views[4].set(candidate)
      const result = e.track_rim(pointers[3], 7, pointers[4], 5, dt)
      state.set(views[3]); return Boolean(result)
    },
    trackBall(state, rim, ball, dt) {
      views[5].set(state); views[3].set(rim); views[6].set(ball)
      const result = e.track_ball(pointers[5], 6, pointers[3], 7, pointers[6], 3, dt)
      state.set(views[5]); return result
    },
    trackActivity(state, pose, ball, hoop, dt, aspect) {
      views[7].set(state); views[0].set(pose); views[6].set(ball)
      const result = e.track_activity(pointers[7], 21, pointers[0], 99, pointers[6], 3, hoop ? 1 : 0, dt, aspect)
      state.set(views[7]); return result
    },
  }
}

test('Blood smoothing agrees with the JavaScript fallback', async () => {
  const { instance } = await WebAssembly.instantiate(await readFile('public/biomechanics.wasm'), {})
  const e = instance.exports
  e.__wasm_call_ctors?.()
  const size = 132
  const pointers = Array.from({ length: 4 }, () => e.blood_alloc(size * 4, 16))
  const [input, output, previous, velocity] = pointers.map(ptr => new Float32Array(e.memory.buffer, ptr, size))
  for (let i = 0; i < size; i++) { input[i] = Math.sin(i); output[i] = Math.cos(i) }
  const expected = new Float32Array(output)
  const expectedPrevious = new Float32Array(size), expectedVelocity = new Float32Array(size)
  for (let frame = 0; frame < 10; frame++) {
    for (let i = 0; i < size; i++) input[i] = Math.sin(i + frame / 3)
    const dt = frame % 2 ? 1 / 30 : 1 / 60
    smoothPose(input, expected, expectedPrevious, expectedVelocity, dt)
    e.smooth_pose(pointers[0], size, pointers[1], size, pointers[2], size, pointers[3], size, dt)
    for (let i = 0; i < size; i++) {
      assert.ok(Math.abs(output[i] - expected[i]) < 0.00001)
      assert.ok(Math.abs(velocity[i] - expectedVelocity[i]) < 0.00001)
      assert.equal(previous[i], expectedPrevious[i])
    }
  }
})

for (const mode of ['shot', 'squat']) {
  test(`synthetic ${mode} motion produces complete reps`, () => {
    const raw = new Float32Array(132), filtered = new Float32Array(132)
    const state = new Float32Array(3), previous = new Float32Array(132), velocity = new Float32Array(132)
    for (let time = 0; time < 10000; time += 16) {
      demoPose(time, mode, raw)
      if (time === 0) { filtered.set(raw); previous.set(raw) }
      smoothPose(raw, filtered, previous, velocity, .016)
      const m = solve(filtered, mode, 48)
      const value = mode === 'shot' ? m.elbow : m.knee
      advancePhase(state, value ?? 0, .016, mode === 'shot' ? 145 : 155, value !== null && m.score !== null)
    }
    assert.ok(state[1] >= 2, `only ${state[1]} reps`)
  })
}

test('one-euro smoothing adapts to faster motion', () => {
  const slow = new Float32Array([0]), fast = new Float32Array([0])
  smoothPose(new Float32Array([.1]), slow, new Float32Array([0]), new Float32Array([0]), 1 / 60)
  smoothPose(new Float32Array([1]), fast, new Float32Array([0]), new Float32Array([0]), 1 / 60)
  assert.ok(fast[0] > slow[0] * 10)
  assert.ok(fast[0] < 1)
})

test('upper-body tracking supports shot scoring without visible legs', () => {
  const raw = new Float32Array(132), filtered = new Float32Array(132)
  demoPose(500, 'shot', raw)
  const landmarks = Array.from({ length: 33 }, (_, i) => ({
    x: raw[i * 4], y: raw[i * 4 + 1], z: raw[i * 4 + 2],
    visibility: [11, 12, 13, 14, 15, 16].includes(i) ? 1 : 0,
  }))
  const tracker = new PoseTracker()
  tracker.update(landmarks, raw, filtered, 1000)
  const shot = solve(filtered, 'shot', 48, 1, tracker.observed)
  assert.notEqual(shot.score, null)
  assert.notEqual(shot.elbow, null)
  assert.equal(shot.knee, null)
  assert.equal(solve(filtered, 'squat', 48, 1, tracker.observed).score, null)
  assert.equal(raw[14 * 4 + 3], 1)
  assert.equal(raw[28 * 4 + 3], 0)
})

test('briefly holds only previously seen joints and never scores stale joints', () => {
  const tracker = new PoseTracker(), raw = new Float32Array(132), filtered = new Float32Array(132)
  const landmarks = Array.from({ length: 33 }, () => ({ x: .5, y: .5, z: 0, visibility: 1 }))
  tracker.update(landmarks, raw, filtered, 1000)
  tracker.update(undefined, raw, filtered, 1100)
  assert.equal(raw[14 * 4 + 3], 1)
  assert.equal(solve(filtered, 'shot', 48, 1, tracker.observed).score, null)
  tracker.update(undefined, raw, filtered, 1301)
  assert.equal(raw[14 * 4 + 3], 0)
  landmarks[14].x = .8
  tracker.update(landmarks, raw, filtered, 1400)
  assert.ok(Math.abs(filtered[14 * 4] - .8) < .00001)
  tracker.reset()
  tracker.update(undefined, raw, filtered, 1450)
  assert.equal(raw[14 * 4 + 3], 0)
})

test('cancelling an incomplete rep prevents a false count', () => {
  const state = new Float32Array(3)
  advancePhase(state, 90, .016, 145, true)
  advancePhase(state, 0, .016, 145, false)
  for (let i = 0; i < 80; i++) advancePhase(state, 160, .016, 145, true)
  assert.equal(state[1], 0)
  assert.equal(state[0], 0)
})

test('Blood phase detection agrees with JavaScript across reps and tracking loss', async () => {
  const { instance } = await WebAssembly.instantiate(await readFile('public/biomechanics.wasm'), {})
  const e = instance.exports
  e.__wasm_call_ctors?.()
  const pointer = e.blood_alloc(12, 16)
  const wasmState = new Float32Array(e.memory.buffer, pointer, 3)
  const jsState = new Float32Array(3)
  for (let i = 0; i < 800; i++) {
    const value = i % 200 < 100 ? 100 : 165
    const valid = i !== 410
    const jsResult = advancePhase(jsState, value, .016, 145, valid)
    const wasmResult = e.advance_phase(pointer, 3, value, .016, 145, valid ? 1 : 0)
    assert.equal(wasmResult !== 0, jsResult)
    assert.deepEqual([...wasmState], [...jsState])
  }
  assert.ok(jsState[1] > 0)
})

test('body framing honors actual confidence and switches between upper and full body', async () => {
  const blood = await bloodContext(), pose = new Float32Array(99)
  for (const i of [11, 12, 13, 14, 15, 16]) pose[i * 3 + 2] = .5
  assert.equal(blood.bodyMode(pose), 1)
  for (const i of [23, 24, 25, 26, 27, 28]) pose[i * 3 + 2] = .5
  assert.equal(blood.bodyMode(pose), 2)
  pose[28 * 3 + 2] = .49
  assert.equal(blood.bodyMode(pose), 1)
  pose[14 * 3 + 2] = .49
  assert.equal(blood.bodyMode(pose), 0)
  assert.equal(fallbackContext.bodyMode(pose), 0)
})

test('Blood and fallback form scores agree for partial and full-body frames', async () => {
  const blood = await bloodContext(), raw = new Float32Array(132), pose = new Float32Array(99)
  demoPose(700, 'shot', raw)
  for (let i = 0; i < 33; i++) {
    pose[i * 3] = raw[i * 4]; pose[i * 3 + 1] = raw[i * 4 + 1]; pose[i * 3 + 2] = 1
  }
  const previous = new Float32Array(pose); previous[16 * 3 + 1] += .02
  for (const full of [false, true]) {
    for (const i of [23, 24, 25, 26, 27, 28]) pose[i * 3 + 2] = full ? 1 : 0
    const wasm = new Float32Array(8), js = new Float32Array(8)
    assert.equal(blood.formFrame(pose, previous, wasm, .033, 1), full ? 2 : 1)
    assert.equal(fallbackContext.formFrame(pose, previous, js, .033, 1), full ? 2 : 1)
    for (let i = 0; i < 8; i++) assert.ok(Math.abs(wasm[i] - js[i]) < .02, `output ${i}: ${wasm[i]} vs ${js[i]}`)
  }
})

test('Blood and fallback lock stable rims and unlock on loss or camera movement', async () => {
  const blood = await bloodContext(), wasm = new Float32Array(7), js = new Float32Array(7)
  const frames = [
    [.5, .4, .1, .03, .9], [.5, .4, .1, .03, .9], [.5, .4, .1, .03, .9],
    [.54, .4, .1, .03, .9], [.54, .4, .1, .03, .9], [.54, .4, .1, .03, .9],
    [0, 0, 0, 0, 0],
  ]
  const expected = [false, false, true, false, false, true, false]
  frames.forEach((frame, i) => {
    const candidate = new Float32Array(frame), dt = i === 6 ? 1 : .1
    assert.equal(blood.trackRim(wasm, candidate, dt), expected[i])
    assert.equal(fallbackContext.trackRim(js, candidate, dt), expected[i])
  })
})

test('Blood and fallback guess a make or miss when a ball crosses a locked rim', async () => {
  const blood = await bloodContext(), rim = new Float32Array([1, 3, 0, .5, .5, .1, .03])
  for (const [x, expected] of [[.5, 1], [.62, 2]]) {
    const wasm = new Float32Array(6), js = new Float32Array(6)
    for (const [y, result] of [[.42, 0], [.55, expected], [.56, 0]]) {
      const ball = new Float32Array([x, y, .9])
      assert.equal(blood.trackBall(wasm, rim, ball, .1), result)
      assert.equal(fallbackContext.trackBall(js, rim, ball, .1), result)
    }
    assert.ok(wasm[5] > 80)
  }
})

test('activity tracking counts observed bounces and crossovers, with hoop priority', async () => {
  const blood = await bloodContext(), pose = new Float32Array(99)
  for (const [i, x, y] of [[11,.4,.3],[12,.6,.3],[15,.35,.5],[16,.65,.5],[23,.45,.5],[24,.55,.5],[27,.35,.9],[28,.65,.9]]) {
    pose[i * 3] = x; pose[i * 3 + 1] = y; pose[i * 3 + 2] = 1
  }
  const wasm = new Float32Array(21), js = new Float32Array(21)
  const step = (x, y, confidence = 1, hoop = false, dt = .1) => {
    const ball = new Float32Array([x, y, confidence])
    const actual = blood.trackActivity(wasm, pose, ball, hoop, dt, 1)
    assert.equal(fallbackContext.trackActivity(js, pose, ball, hoop, dt, 1), actual)
    for (let i = 0; i < 21; i++) assert.ok(Math.abs(wasm[i] - js[i]) < .02, `state ${i}: ${wasm[i]} vs ${js[i]}`)
    return actual
  }
  for (const y of [.6,.75,.85,.75,.65,.75,.85,.75]) step(.44, y)
  assert.equal(wasm[0], 2)
  assert.equal(wasm[5], 2)
  assert.ok(Math.abs(wasm[6] - 150) < .1)
  assert.ok(wasm[15] >= 0 && wasm[15] <= 100)
  assert.equal(step(.56, .7), 2)
  assert.equal(wasm[9], 1)
  step(.5, .8, 1, true)
  assert.equal(wasm[0], 1)
  assert.equal(wasm[5], 2)
  for (const y of [.6,.8,.9,.7,.6,.8,.9,.7]) step(.5, y, 1, true)
  assert.equal(wasm[0], 1)
  assert.equal(wasm[5], 2)
  step(.5, .8, 1, false, .8)
  assert.equal(wasm[0], 0)
  step(.5, .7, 0)
  assert.equal(wasm[5], 2)
  pose[27 * 3 + 2] = 0
  step(.5, .2)
  assert.equal(wasm[0], 1)
  assert.equal(wasm[15], -1)
})
