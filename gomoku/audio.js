// #region CELL 1: WEB AUDIO SYNTHESIZER FOR SOUND EFFECTS
// Five-in-a-row (Gomoku) sound effects, same style as Chinese Chess audio.js.
class SoundEffects {
  constructor() {
    this.ctx = null;
    this._userInteracted = false;
    this._gestureHandler = null;
  }

  init() {
    // Set up user gesture listener on first init
    if (!this._gestureHandler) {
      this._gestureHandler = () => this._onUserGesture();
      document.addEventListener('click', this._gestureHandler, { once: true, passive: true });
      document.addEventListener('touchstart', this._gestureHandler, { once: true, passive: true });
      document.addEventListener('keydown', this._gestureHandler, { once: true, passive: true });
    }
    if (!this.ctx) {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioContext();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
  }

  // Handle user gesture to resume AudioContext (autoplay policy)
  _onUserGesture() {
    this._userInteracted = true;
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  // Check if audio is ready (user has interacted and context is running)
  isAudioReady() {
    return this._userInteracted && this.ctx && this.ctx.state === 'running';
  }

  // 1. 普通落子聲 (stone placed on board)
  playMove() {
    this.init();
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(700, this.ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(100, this.ctx.currentTime + 0.08);

    gain.gain.setValueAtTime(0.6, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.01, this.ctx.currentTime + 0.08);

    osc.connect(gain);
    gain.connect(this.ctx.destination);

    osc.start();
    osc.stop(this.ctx.currentTime + 0.08);
  }

  // 2. 獲勝音效 (victory fanfare)
  playWin() {
    this.init();
    const now = this.ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.50];

    notes.forEach((freq, idx) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.12);

      gain.gain.setValueAtTime(0.3, now + idx * 0.12);
      gain.gain.exponentialRampToValueAtTime(0.01, now + idx * 0.12 + 0.3);

      osc.connect(gain);
      gain.connect(this.ctx.destination);

      osc.start(now + idx * 0.12);
      osc.stop(now + idx * 0.12 + 0.3);
    });
  }

  // 3. 和局音效 (draw sound) - neutral, slightly descending notes.
  // Gomoku ends in a draw when the board is full with no winner; this gives
  // audio feedback for draw games, matching Chinese Chess playDraw style.
  playDraw() {
    this.init();
    const now = this.ctx.currentTime;
    const notes = [523.25, 440, 392, 349.23]; // C5, A4, G4, F4 - descending

    // CODE GUARD: playDraw must always have notes to play. If notes array is
    // ever emptied (future regression), the draw sound would silently do
    // nothing instead of giving audio feedback. See:
    // "Gomoku: Missing playDraw sound effect in audio.js" (ISSUES.md).
    if (!notes || notes.length === 0) {
      throw new Error('playDraw: notes array is empty — cannot play draw sound');
    }

    notes.forEach((freq, idx) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.15);

      gain.gain.setValueAtTime(0.25, now + idx * 0.15);
      gain.gain.exponentialRampToValueAtTime(0.01, now + idx * 0.15 + 0.25);

      osc.connect(gain);
      gain.connect(this.ctx.destination);

      osc.start(now + idx * 0.15);
      osc.stop(now + idx * 0.15 + 0.25);
    });
  }

  // Cleanup: close AudioContext to prevent memory leaks
  cleanup() {
    if (this.ctx) {
      this.ctx.close();
      this.ctx = null;
    }
  }
}

export const sounds = new SoundEffects();
// #endregion