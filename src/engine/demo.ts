import type { Mode } from './jsFallback'

export function demoPose(time: number, mode: Mode, p: Float32Array) {
  p.fill(0)
  const t = (time / 1000) % 4
  const load = Math.max(0, Math.sin(t * Math.PI / 2))
  const set = (i: number, x: number, y: number) => {
    p[i * 4] = x; p[i * 4 + 1] = y; p[i * 4 + 3] = 1
  }
  const hipY = 0.62 + (mode === 'squat' ? load * 0.09 : load * 0.025)
  const shoulderY = hipY - 0.24
  set(0, .48, shoulderY - .15); set(11, .43, shoulderY); set(12, .53, shoulderY)
  set(23, .44, hipY); set(24, .52, hipY)
  set(25, .42 - load * .12, .79); set(26, .53 + load * .13, .79)
  set(27, .40, .96); set(28, .55, .96)
  set(29, .39, .97); set(30, .54, .97); set(31, .44, .98); set(32, .59, .98)
  if (mode === 'shot') {
    set(13, .38, shoulderY + .10); set(15, .41, shoulderY - .02)
    set(14, .59, shoulderY + .08 - (1 - load) * .14)
    set(16, .64, shoulderY - .04 - (1 - load) * .22)
  } else {
    set(13, .38, shoulderY + .09); set(15, .48, shoulderY + .07)
    set(14, .58, shoulderY + .09); set(16, .68, shoulderY + .07)
  }
  set(17, p[15 * 4] - .01, p[15 * 4 + 1]); set(18, p[16 * 4] + .01, p[16 * 4 + 1])
}
