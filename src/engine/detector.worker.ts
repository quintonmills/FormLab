import * as ort from 'onnxruntime-web/wasm'
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import type { DetectionBox } from './detector'

const MODEL_URL = 'https://huggingface.co/subi2288/basketball-dfine-s-640-onnx/resolve/39c20641c07abe53f483e4bc57858e95198f2c08/weights/dfine-s-ball-fp16.onnx'
const SIZE = 640
const input = new Float32Array(SIZE * SIZE * 3)
let session: ort.InferenceSession | null = null
let ctx: OffscreenCanvasRenderingContext2D | null = null

function boxFor(logits: Float32Array, boxes: Float32Array, category: number): DetectionBox | null {
  let best = -1, confidence = 0
  for (let i = 0; i < 300; i++) {
    const score = 1 / (1 + Math.exp(-logits[i * 3 + category]))
    if (score > confidence && boxes[i * 4 + 2] > 0 && boxes[i * 4 + 3] > 0) { best = i; confidence = score }
  }
  if (best < 0 || confidence < (category === 0 ? .4 : .5)) return null
  return { x: boxes[best * 4], y: boxes[best * 4 + 1], width: boxes[best * 4 + 2], height: boxes[best * 4 + 3], confidence }
}

self.addEventListener('message', (event: MessageEvent<{ type: 'init' } | { type: 'frame'; timestamp: number; bitmap: ImageBitmap }>) => {
  void (async () => {
    try {
      if (event.data.type === 'init') {
        if (typeof OffscreenCanvas === 'undefined') throw new Error('This browser does not support background basketball detection.')
        const canvas = new OffscreenCanvas(SIZE, SIZE)
        ctx = canvas.getContext('2d', { willReadFrequently: true })
        if (!ctx) throw new Error('Unable to initialize basketball detection.')
        ort.env.wasm.numThreads = 1
        ort.env.wasm.wasmPaths = { wasm: wasmUrl }
        session = await ort.InferenceSession.create(MODEL_URL, { executionProviders: ['wasm'] })
        self.postMessage({ type: 'ready' })
        return
      }
      const { bitmap, timestamp } = event.data
      if (!session || !ctx) { bitmap.close(); throw new Error('Basketball detector is not ready.') }
      ctx.drawImage(bitmap, 0, 0, SIZE, SIZE); bitmap.close()
      const pixels = ctx.getImageData(0, 0, SIZE, SIZE).data, plane = SIZE * SIZE
      for (let i = 0; i < plane; i++) {
        input[i] = pixels[i * 4] / 255
        input[plane + i] = pixels[i * 4 + 1] / 255
        input[plane * 2 + i] = pixels[i * 4 + 2] / 255
      }
      const outputs = await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, SIZE, SIZE]) })
      const logits = outputs.logits.data, boxes = outputs.pred_boxes.data
      if (!(logits instanceof Float32Array) || !(boxes instanceof Float32Array) || logits.length !== 900 || boxes.length !== 1200) throw new Error('Unexpected basketball detector output.')
      self.postMessage({ type: 'result', frame: { timestamp, ball: boxFor(logits, boxes, 0), rim: boxFor(logits, boxes, 1) } })
    } catch (error) {
      self.postMessage({ type: 'error', message: error instanceof Error ? error.message : 'Basketball detection failed.' })
    }
  })()
})
