const MAX_WIDTH = 384

export class VisionFrame {
  private canvas: HTMLCanvasElement | null = null

  capture(video: HTMLVideoElement) {
    const { videoWidth, videoHeight } = video
    if (!videoWidth || !videoHeight) throw new Error('Camera dimensions are unavailable.')
    const scale = Math.min(1, MAX_WIDTH / videoWidth)
    const width = Math.max(1, Math.round(videoWidth * scale))
    const height = Math.max(1, Math.round(videoHeight * scale))
    const canvas = this.canvas ??= document.createElement('canvas')
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width; canvas.height = height
    }
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Unable to resize vision frame.')
    ctx.drawImage(video, 0, 0, width, height)
    return canvas
  }
}
