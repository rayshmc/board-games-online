// #region CELL 1: WEB AUDIO SYNTHESIZER FOR SOUND EFFECTS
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

  // 1. 普通落子聲 (Wood Block Click)
  playMove() {
    this.init();
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(600, this.ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(80, this.ctx.currentTime + 0.08);

    gain.gain.setValueAtTime(0.8, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.01, this.ctx.currentTime + 0.08);

    osc.connect(gain);
    gain.connect(this.ctx.destination);

    osc.start();
    osc.stop(this.ctx.currentTime + 0.08);
  }

  // 2. 吃子音效 (Capture Impact Sound)
  playCapture() {
    this.init();
    const now = this.ctx.currentTime;

    // 低沉打擊聲
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(280, now);
    osc.frequency.exponentialRampToValueAtTime(40, now + 0.12);

    gain.gain.setValueAtTime(0.9, now);
    gain.gain.exponentialRampToValueAtTime(0.01, now + 0.12);

    osc.connect(gain);
    gain.connect(this.ctx.destination);

    osc.start(now);
    osc.stop(now + 0.12);
  }

  // 3. 將軍警示音 (Warning Alarm)
  playCheck() {
    this.init();
    const now = this.ctx.currentTime;
    
    [523.25, 659.25, 783.99].forEach((freq, idx) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();

      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, now + idx * 0.1);

      gain.gain.setValueAtTime(0.2, now + idx * 0.1);
      gain.gain.exponentialRampToValueAtTime(0.01, now + idx * 0.1 + 0.15);

      osc.connect(gain);
      gain.connect(this.ctx.destination);

      osc.start(now + idx * 0.1);
      osc.stop(now + idx * 0.1 + 0.15);
    });
  }

  // 4. 絕殺/勝負勝利音階 (Victory Fanfare)
  playWin() {
    this.init();
    const now = this.ctx.currentTime;
    const notes = [440, 554.37, 659.25, 880];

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

  // 5. 和局音效 (Draw Sound) - neutral, slightly descending
  playDraw() {
    this.init();
    const now = this.ctx.currentTime;
    const notes = [523.25, 440, 392, 349.23]; // C5, A4, G4, F4 - descending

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