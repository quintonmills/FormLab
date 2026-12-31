import { test } from 'node:test'
import assert from 'node:assert/strict'
import { drawCameraRecording } from '../src/engine/composite.ts'

function context(width, height) {
  const calls = []
  return {
    canvas: { width, height }, calls,
    fillRect: (...args) => calls.push(['fillRect', ...args]),
    drawImage: (...args) => calls.push(['drawImage', ...args]),
  }
}

test('camera recording uses the same centered cover crop as the overlay', () => {
  const ctx = context(720, 1280)
  const video = { videoWidth: 1920, videoHeight: 1080 }
  const overlay = { width: 720, height: 1280 }
  drawCameraRecording(ctx, video, overlay)
  assert.deepEqual(ctx.calls[1], ['drawImage', video, 656.25, 0, 607.5, 1080, 0, 0, 720, 1280])
  assert.deepEqual(ctx.calls[2], ['drawImage', overlay, 0, 0, 720, 1280])
})

test('viewport rotation preserves camera and overlay alignment within the recording', () => {
  const ctx = context(720, 1280)
  const video = { videoWidth: 1920, videoHeight: 1080 }
  const overlay = { width: 1280, height: 720 }
  drawCameraRecording(ctx, video, overlay)
  assert.deepEqual(ctx.calls[1], ['drawImage', video, 0, 0, 1920, 1080, 0, 437.5, 720, 405])
  assert.deepEqual(ctx.calls[2], ['drawImage', overlay, 0, 437.5, 720, 405])
})

test('missing camera dimensions fail instead of recording a blank image', () => {
  assert.throws(() => drawCameraRecording(context(720, 1280), { videoWidth: 0, videoHeight: 0 }, { width: 720, height: 1280 }), /dimensions/)
})
