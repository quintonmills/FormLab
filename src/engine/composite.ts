export function drawCameraRecording(
  ctx: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  overlay: HTMLCanvasElement,
) {
  const { width, height } = ctx.canvas
  const viewportAspect = overlay.width / overlay.height
  const videoAspect = video.videoWidth / video.videoHeight
  if (!width || !height || !Number.isFinite(viewportAspect) || viewportAspect <= 0 ||
      !Number.isFinite(videoAspect) || videoAspect <= 0) {
    throw new Error('Camera or overlay dimensions are unavailable.')
  }

  const scale = Math.min(width / overlay.width, height / overlay.height)
  const targetWidth = overlay.width * scale, targetHeight = overlay.height * scale
  const left = (width - targetWidth) / 2, top = (height - targetHeight) / 2
  const sourceWidth = videoAspect > viewportAspect ? video.videoHeight * viewportAspect : video.videoWidth
  const sourceHeight = videoAspect > viewportAspect ? video.videoHeight : video.videoWidth / viewportAspect
  const sourceLeft = (video.videoWidth - sourceWidth) / 2, sourceTop = (video.videoHeight - sourceHeight) / 2

  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, width, height)
  ctx.drawImage(video, sourceLeft, sourceTop, sourceWidth, sourceHeight, left, top, targetWidth, targetHeight)
  ctx.drawImage(overlay, left, top, targetWidth, targetHeight)
}
