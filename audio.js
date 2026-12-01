/**
 * Procedural Web Audio synthesizer for Air Hockey sound effects.
 * Avoids external audio file dependencies so the app works reliably anywhere.
 */
export class SoundEffects {
  constructor() {
    this.ctx = null;
  }

  unlock() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  playTone(freqStart, freqEnd, duration, type = 'triangle', gainPeak = 0.18) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + duration);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(gainPeak, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  playPaddleHit(intensity = 1) {
    const clamped = Math.min(1.5, Math.max(0.25, intensity));
    this.playTone(320 + clamped * 140, 120, 0.09, 'triangle', 0.16 * clamped);
  }

  playWallHit(intensity = 1) {
    const clamped = Math.min(1.3, Math.max(0.2, intensity));
    this.playTone(210, 85, 0.07, 'sine', 0.11 * clamped);
  }

  playGoal(isPlayerGoal) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const notes = isPlayerGoal ? [523.25, 659.25, 783.99] : [330, 261.63, 196];
    notes.forEach((freq, idx) => {
      setTimeout(() => {
        this.playTone(freq, freq * 0.96, 0.16, 'sawtooth', 0.11);
      }, idx * 95);
    });
  }
}
