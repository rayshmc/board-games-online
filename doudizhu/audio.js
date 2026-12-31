// TYPE-DEBT: pre-existing checkJs errors (config/{}-typing, DOM casts) - tracked for cleanup; do not add new untyped code here.
// @ts-nocheck
// #region Dou Dizhu Web Audio Sound Effects
// Synthesized sounds using Web Audio API (no external files needed)
// Refactored to class-based pattern (matching chinese-chess/audio.js and
// gomoku/audio.js) so each game instance has its own AudioContext and
// gesture handlers. This fixes the module-level singleton bug where
// cleanup() would close the shared context and gesture handlers added with
// { once: true } would never be re-added (ISSUES.md: Dou Dizhu Audio module-level
// audioContext singleton bug).
export class SoundEffects {
  constructor() {
    this.ctx = null;
    this._userInteracted = false;
    this._gestureHandler = null;
    this._audioEnabled = true;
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
    // Resume context if suspended (browser autoplay policy)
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

  createTone(frequency, duration, type = 'sine', volume = 0.1) {
    const ctx = this.ctx;
    const oscillator = ctx.createOscillator();
    const gainNode = ctx.createGain();

    oscillator.type = type;
    oscillator.frequency.value = frequency;
    gainNode.gain.value = volume;

    oscillator.connect(gainNode);
    gainNode.connect(ctx.destination);

    const now = ctx.currentTime;
    oscillator.start(now);
    gainNode.gain.exponentialRampToValueAtTime(0.001, now + duration);
    oscillator.stop(now + duration);
  }

  createNoise(duration, volume = 0.05) {
    const ctx = this.ctx;
    const bufferSize = ctx.sampleRate * duration;
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);

    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * volume;
    }

    const source = ctx.createBufferSource();
    const gainNode = ctx.createGain();
    source.buffer = buffer;
    gainNode.gain.value = volume;
    source.connect(gainNode);
    gainNode.connect(ctx.destination);
    source.start(ctx.currentTime);
  }

  // Sound effects
  // Enable/disable all sounds
  setEnabled(enabled) {
    this._audioEnabled = enabled;
  }

  // Card deal sound
  playDeal() {
    if (!this._audioEnabled) return;
    this.init();
    this.createTone(440, 0.08, 'sine', 0.08);
    setTimeout(() => this.createTone(550, 0.08, 'sine', 0.06), 50);
  }

  // Bid sound
  playBid() {
    if (!this._audioEnabled) return;
    this.init();
    this.createTone(523, 0.15, 'triangle', 0.1); // C5
  }

  // Pass bid sound
  playPass() {
    if (!this._audioEnabled) return;
    this.init();
    this.createTone(261, 0.1, 'square', 0.08); // C4
  }

  // Play cards sound
  playCards(cardType) {
    if (!this._audioEnabled) return;
    this.init();

    switch (cardType) {
      case 'rocket':
        // Rocket - triumphant ascending chord
        this.createTone(659, 0.1, 'sine', 0.15); // E5
        setTimeout(() => this.createTone(880, 0.1, 'sine', 0.15), 80); // A5
        setTimeout(() => this.createTone(1318, 0.2, 'sine', 0.15), 160); // E6
        break;
      case 'bomb':
        // Bomb - explosive sound
        this.createNoise(0.3, 0.15);
        setTimeout(() => this.createTone(150, 0.2, 'sawtooth', 0.1), 50);
        break;
      case 'straight':
      case 'double_straight':
      case 'triple_straight':
      case 'triple_straight_with_ones':
      case 'triple_straight_with_pairs':
        // Sequence - ascending notes
        this.createTone(440, 0.08, 'sine', 0.1);
        setTimeout(() => this.createTone(554, 0.08, 'sine', 0.1), 60);
        setTimeout(() => this.createTone(659, 0.08, 'sine', 0.1), 120);
        break;
      case 'three_with_pair':
      case 'four_with_two_pairs':
      case 'four_with_two_singles':
        // Complex combination - chord
        this.createTone(440, 0.1, 'triangle', 0.1);
        setTimeout(() => this.createTone(554, 0.1, 'triangle', 0.08), 50);
        break;
      default:
        // Single, pair, three - simple pop
        this.createTone(523, 0.08, 'sine', 0.1);
    }
  }

  // Pass (not playing cards) - during play phase
  playCardPass() {
    if (!this._audioEnabled) return;
    this.init();
    this.createTone(220, 0.15, 'square', 0.08); // A3 low tone
  }

  // Win sound
  playWin() {
    if (!this._audioEnabled) return;
    this.init();
    // Victory fanfare
    const notes = [523, 659, 784, 1047]; // C5, E5, G5, C6
    notes.forEach((freq, i) => {
      setTimeout(() => this.createTone(freq, 0.3, 'sine', 0.15), i * 150);
    });
  }

  // Lose sound
  playLose() {
    if (!this._audioEnabled) return;
    this.init();
    // Sad descending notes
    const notes = [392, 349, 329, 293]; // G4, F4, E4, D4
    notes.forEach((freq, i) => {
      setTimeout(() => this.createTone(freq, 0.4, 'sine', 0.1), i * 200);
    });
  }

  // Button click
  playClick() {
    if (!this._audioEnabled) return;
    this.init();
    this.createTone(800, 0.04, 'sine', 0.05);
  }

  // Error/invalid move
  playError() {
    if (!this._audioEnabled) return;
    this.init();
    this.createTone(200, 0.2, 'square', 0.1);
    setTimeout(() => this.createTone(150, 0.2, 'square', 0.1), 100);
  }

  // Shuffle/start game
  playShuffle() {
    if (!this._audioEnabled) return;
    this.init();
    this.createNoise(0.5, 0.08);
  }

  // Cleanup
  cleanup() {
    if (this.ctx) {
      this.ctx.close();
      this.ctx = null;
    }
    this._userInteracted = false;
    this._gestureHandler = null;
  }
}

// Singleton instance for backward compatibility
export const sounds = new SoundEffects();
// #endregion