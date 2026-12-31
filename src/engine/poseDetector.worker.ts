import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision'

let detector: PoseLandmarker | null = null

self.addEventListener('message', (event: MessageEvent<{ type: 'init' } | { type: 'frame'; timestamp: number; bitmap: ImageBitmap }>) => {
  void (async () => {
    try {
      if (event.data.type === 'init') {
        if (typeof OffscreenCanvas === 'undefined') throw new Error('OffscreenCanvas is unavailable.')
        const files = await FilesetResolver.forVisionTasks('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/wasm', true)
        detector = await PoseLandmarker.createFromOptions(files, {
          baseOptions: { modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task' },
          canvas: new OffscreenCanvas(1, 1), runningMode: 'VIDEO', numPoses: 1,
        })
        self.postMessage({ type: 'ready' })
      } else {
        const { bitmap, timestamp } = event.data
        try {
          if (!detector) throw new Error('Pose detector is not ready.')
          const landmarks = detector.detectForVideo(bitmap, timestamp).landmarks[0]
          self.postMessage({ type: 'result', timestamp, landmarks })
        } finally { bitmap.close() }
      }
    } catch (error) {
      self.postMessage({ type: 'error', message: error instanceof Error ? error.message : 'Pose detection failed.' })
    }
  })()
})
