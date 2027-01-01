export class DrillCues {
  private context: AudioContext | null = null

  async unlock() {
    if (!this.context) this.context = new AudioContext()
    if (this.context.state !== 'running') await this.context.resume()
  }

  play(kind: 'hit' | 'tick' | 'finish') {
    const context = this.context
    if (!context || context.state !== 'running') return
    const oscillator = context.createOscillator(), gain = context.createGain()
    const now = context.currentTime, duration = kind === 'finish' ? .4 : .09
    oscillator.type = kind === 'finish' ? 'sawtooth' : 'sine'
    oscillator.frequency.value = kind === 'hit' ? 880 : kind === 'tick' ? 660 : 220
    gain.gain.setValueAtTime(.0001, now)
    gain.gain.exponentialRampToValueAtTime(.12, now + .01)
    gain.gain.exponentialRampToValueAtTime(.0001, now + duration)
    oscillator.connect(gain); gain.connect(context.destination)
    oscillator.start(now); oscillator.stop(now + duration)
  }

  close() {
    if (this.context) void this.context.close().catch(error => console.error('Could not close audio:', error))
    this.context = null
  }
}
