import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { demoPose } from '../src/engine/demo.ts'
import { advancePhase, smoothPose, solve } from '../src/engine/jsFallback.ts'
import { PoseTracker } from '../src/engine/poseTracker.ts'
import { fallbackContext } from '../src/engine/context.ts'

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
