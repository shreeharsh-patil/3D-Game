export class CoastalAudio {
  private ctx: AudioContext | null = null;
  private osc: OscillatorNode | null = null;
  private gain: GainNode | null = null;
  private muted = false;

  unlock(): void {
    if (this.ctx || typeof window === 'undefined') return;
    try {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      this.ctx = new Ctx();
      this.osc = this.ctx.createOscillator();
      this.osc.type = 'triangle';
      this.osc.frequency.value = 65;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 340;

      this.gain = this.ctx.createGain();
      this.gain.gain.value = 0;

      this.osc.connect(filter);
      filter.connect(this.gain);
      this.gain.connect(this.ctx.destination);
      this.osc.start();
    } catch {
      // Ignore audio errors on restricted environments
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.gain && this.ctx) {
      this.gain.gain.setTargetAtTime(muted ? 0 : 0.02, this.ctx.currentTime, 0.08);
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  updateEngine(speedRatio: number, boosting: boolean, active: boolean): void {
    if (!this.ctx || !this.osc || !this.gain) return;
    if (this.ctx.state === 'suspended' && active && !this.muted) {
      this.ctx.resume().catch(() => {});
    }
    const now = this.ctx.currentTime;
    if (!active || this.muted) {
      this.gain.gain.setTargetAtTime(0, now, 0.12);
      return;
    }
    const clamped = Math.max(0, Math.min(1.4, speedRatio));
    const freq = 58 + clamped * 125 + (boosting ? 35 : 0);
    const vol = 0.015 + Math.min(1, clamped) * 0.045 + (boosting ? 0.02 : 0);
    this.osc.frequency.setTargetAtTime(freq, now, 0.08);
    this.gain.gain.setTargetAtTime(vol, now, 0.08);
  }

  playChime(kind: 'checkpoint' | 'discover' | 'finish'): void {
    if (!this.ctx || this.muted) return;
    try {
      const now = this.ctx.currentTime;
      const notes =
        kind === 'finish' ? [523.25, 659.25, 783.99, 1046.5] : kind === 'discover' ? [440, 554.37, 659.25] : [587.33, 880];
      notes.forEach((hz, idx) => {
        if (!this.ctx) return;
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = hz;
        g.gain.setValueAtTime(0.001, now + idx * 0.08);
        g.gain.exponentialRampToValueAtTime(0.09, now + idx * 0.08 + 0.02);
        g.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.08 + 0.36);
        osc.connect(g);
        g.connect(this.ctx.destination);
        osc.start(now + idx * 0.08);
        osc.stop(now + idx * 0.08 + 0.38);
      });
    } catch {
      // Ignore
    }
  }

  dispose(): void {
    try {
      this.osc?.stop();
      this.ctx?.close();
    } catch {
      // Ignore
    }
    this.ctx = null;
    this.osc = null;
    this.gain = null;
  }
}
