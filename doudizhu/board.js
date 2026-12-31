// #region Dou Dizhu Card Renderer
const CARD_WIDTH = 80;
const CARD_HEIGHT = 112;
const GOLD = '#ffe098';
const IVORY = '#fffdf5';

export class CardRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.handCards = [];
    this.handSizes = [0, 0, 0];
    this.playerNames = [];
    this.selectedIndices = new Set();
    this.hoverIndex = -1;
    this.bottomCards = [];
    this.lastPlay = null;
    this.currentPlayer = 0;
    this.playerRole = 'farmer';
    this.landlordIndex = -1;
    this.showBottomCards = false;
    this.phase = 'idle';
    this.isHotseat = false;
    this.humanIndex = 0;
    this.onCardSelect = null;
    this.resize();
    this.bindEvents();
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const parent = this.canvas.parentElement;
    this.width = rect.width || this.canvas.clientWidth || parent?.clientWidth || 360;
    this.height = rect.height || this.canvas.clientHeight || parent?.clientHeight || 480;
    this.dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.render();
  }

  // Native clicks cover taps too. Leave vertical scrolling to the browser.
  bindEvents() {
    this.unbindEvents();
    this._click = event => this.handleClick(event);
    this._move = event => this.handleMouseMove(event);
    this._leave = () => this.setHover(-1);
    this.canvas.addEventListener('click', this._click);
    this.canvas.addEventListener('mousemove', this._move);
    this.canvas.addEventListener('mouseleave', this._leave);
    if (window.ResizeObserver) {
      this._observer = new window.ResizeObserver(() => this.resize());
      this._observer.observe(this.canvas);
    }
  }

  unbindEvents() {
    if (!this._click) return;
    this.canvas.removeEventListener('click', this._click);
    this.canvas.removeEventListener('mousemove', this._move);
    this.canvas.removeEventListener('mouseleave', this._leave);
    this._observer?.disconnect();
    this._click = null;
  }

  destroy() {
    this.unbindEvents();
  }

  setHover(index) {
    if (index === this.hoverIndex) return;
    this.hoverIndex = index;
    this.render();
  }

  handleMouseMove(event) {
    this.setHover(this.eventCardIndex(event));
  }

  handleClick(event) {
    const index = this.eventCardIndex(event);
    if (index >= 0) this.onCardSelect?.(index);
  }

  eventCardIndex(event) {
    const rect = this.canvas.getBoundingClientRect();
    return this.getCardIndexAt((event.clientX - rect.left) * this.width / rect.width,
      (event.clientY - rect.top) * this.height / rect.height);
  }

  getCardIndexAt(x, y) {
    // Reverse paint order, including the raised edge of selected cards.
    const hand = this.calculateHandLayout();
    for (let i = hand.length - 1; i >= 0; i--) {
      const c = hand[i];
      if (x >= c.x && x < c.x + CARD_WIDTH * c.scale &&
          y >= c.y && y < c.y + CARD_HEIGHT * c.scale) return i;
    }
    return -1;
  }

  getViewedPlayer() {
    const seat = this.isHotseat ? this.currentPlayer : this.humanIndex;
    return seat >= 0 && seat < 3 ? seat : 0;
  }

  isCurrentPlayerTurn() {
    return this.phase === 'playing' && this.playerRole !== 'spectator' &&
      this.currentPlayer === this.getViewedPlayer();
  }

  seatName(i) {
    const name = this.playerNames[i] || `玩家${i + 1}`;
    return i === this.landlordIndex && !name.endsWith('（地主）') ? `${name}（地主）` : name;
  }

  updateState(state) {
    for (const key of ['handCards', 'handSizes', 'playerNames', 'bottomCards', 'lastPlay',
      'currentPlayer', 'playerRole', 'landlordIndex', 'showBottomCards', 'phase', 'isHotseat', 'humanIndex']) {
      if (state[key] !== undefined) this[key] = state[key];
    }
    if (state.selectedIndices !== undefined) this.selectedIndices = new Set(state.selectedIndices);
    this.canvas.setAttribute('aria-label', this.handSizes.map((count, i) =>
      `${this.seatName(i)}：剩餘 ${count} 張`
    ).join('；'));
    this.render();
  }

  setSelection(indices) {
    this.selectedIndices = new Set(indices);
    this.render();
  }

  // On phones the bottom cards sit above the opponents. Wider tables fit all three across.
  get compact() { return this.width < 560; }
  get topEnd() { return this.height * (this.compact ? 0.35 : 0.28); }
  get countY() { return this.height * (this.compact ? 0.61 : 0.68); }

  render() {
    const { ctx, width, height } = this;
    const felt = ctx.createRadialGradient(width / 2, height / 2, 0, width / 2, height / 2, Math.hypot(width, height) / 2);
    felt.addColorStop(0, '#197452');
    felt.addColorStop(1, '#063a30');
    ctx.fillStyle = felt;
    ctx.fillRect(0, 0, width, height);
    ctx.beginPath();
    ctx.roundRect(5, 5, width - 10, height - 10, 12);
    ctx.strokeStyle = 'rgba(255,224,152,.42)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    this.drawBottomCards();
    this.drawOpponentHands();
    this.drawCurrentPlay();
    if (this.playerRole === 'spectator') {
      const count = this.handSizes[this.getViewedPlayer()];
      this.drawBacks(count, width / 2, this.countY + 28, width - 40, 0.72);
      return;
    }
    this.calculateHandLayout().forEach(({ index, x, y, card, scale, selected }) => {
      this.drawCard(ctx, x, y, card, true, scale, selected, index === this.hoverIndex);
    });
  }

  drawBottomCards() {
    const { ctx, width, height, bottomCards } = this;
    if (!bottomCards.length) return;
    const scale = Math.min(0.8, width / 820, height * 0.17 / CARD_HEIGHT);
    const size = this.compact ? Math.min(0.6, height * 0.115 / CARD_HEIGHT) : scale;
    const step = CARD_WIDTH * size + 6;
    ctx.font = 'bold 14px sans-serif';
    ctx.fillStyle = GOLD;
    ctx.fillText('底牌', width / 2, 18);
    bottomCards.forEach((card, i) => {
      const x = width / 2 + (i - bottomCards.length / 2) * step + 3;
      this.drawCard(ctx, x, 30, card, this.showBottomCards, size);
    });
  }

  drawOpponentHands() {
    const { ctx, width, height } = this;
    const viewed = this.getViewedPlayer();
    const span = width * (this.compact ? 0.42 : 0.25);
    const scale = Math.min(0.56, height * (this.compact ? 0.075 : 0.11) / CARD_HEIGHT);
    const y = this.topEnd - CARD_HEIGHT * scale;
    for (let offset = 1; offset <= 2; offset++) {
      const seat = (viewed + offset) % 3;
      const count = this.handSizes[seat];
      const cx = width * (this.compact ? 0.26 : 0.17);
      const x = offset === 1 ? cx : width - cx;
      ctx.fillStyle = seat === this.landlordIndex ? GOLD : IVORY;
      ctx.font = `bold ${this.compact ? 14 : 18}px sans-serif`;
      ctx.fillText(this.seatName(seat), x, y - (this.compact ? 31 : 40), span);
      ctx.font = `${this.compact ? 14 : 16}px sans-serif`;
      ctx.fillText(`剩餘 ${count} 張`, x, y - 12);
      this.drawBacks(count, x, y, span, scale);
    }
    ctx.fillStyle = viewed === this.landlordIndex ? GOLD : IVORY;
    ctx.font = `bold ${this.compact ? 15 : 18}px sans-serif`;
    ctx.fillText(`${this.seatName(viewed)} · 剩餘 ${this.handSizes[viewed]} 張`, width / 2, this.countY, width - 30);
  }

  drawBacks(count, x, y, span, scale) {
    const step = Math.min(11, (span - CARD_WIDTH * scale) / Math.max(1, count - 1));
    const left = x - (CARD_WIDTH * scale + (count - 1) * step) / 2;
    for (let i = 0; i < count; i++) this.drawCard(this.ctx, left + i * step, y, null, false, scale);
  }

  // Split long combinations and hands evenly so every rank has an exposed corner.
  layoutCards(cards, top, bottom, hand) {
    const available = this.width - 26;
    const rows = (cards.length - 1) * 26 + 80 > available ? 2 : 1;
    const columns = Math.ceil(cards.length / rows);
    const lift = hand ? 10 : 0;
    const rowHeight = (bottom - top) / rows;
    const scale = Math.min(hand ? 1.15 : 0.95, (rowHeight - lift - 4) / CARD_HEIGHT);
    const w = CARD_WIDTH * scale;
    return cards.map((card, index) => {
      const row = Math.floor(index / columns);
      const count = Math.min(columns, cards.length - row * columns);
      const step = Math.min(w * 0.78, (available - w) / Math.max(1, count - 1));
      const selected = hand && this.selectedIndices.has(index);
      const x = (this.width - w - step * (count - 1)) / 2 + (index % columns) * step;
      const y = top + row * rowHeight + (rowHeight - CARD_HEIGHT * scale + lift) / 2 - (selected ? lift : 0);
      return { index, card, x, y, scale, selected };
    });
  }

  drawCurrentPlay() {
    if (!this.lastPlay?.cards?.length) return;
    const play = this.layoutCards(this.lastPlay.cards, this.topEnd + 6, this.countY - 16, false);
    play.forEach(({ x, y, card, scale }) => this.drawCard(this.ctx, x, y, card, true, scale));
  }

  calculateHandLayout() {
    if (this.playerRole === 'spectator') return [];
    return this.layoutCards(this.handCards, this.countY + 15, this.height - 10, true);
  }

  drawCard(ctx, x, y, card, faceUp = true, scale = 1, selected = false, hovered = false) {
    const w = CARD_WIDTH * scale, h = CARD_HEIGHT * scale;
    ctx.save();
    ctx.translate(x, y);
    ctx.beginPath();
    ctx.roundRect(0, 0, w, h, 6 * scale);
    ctx.fillStyle = faceUp ? (selected ? '#fff0bc' : IVORY) : '#193958';
    ctx.fill();
    ctx.lineWidth = selected || hovered ? 2.5 : 1;
    ctx.strokeStyle = selected || hovered ? '#ffbd34' : faceUp ? '#69857a' : '#ede2c3';
    ctx.stroke();
    if (faceUp) {
      const joker = card.rank === 'SJ' || card.rank === 'BJ';
      const red = card.suit === '♥' || card.suit === '♦' || card.rank === 'BJ';
      ctx.fillStyle = red ? '#bc2036' : '#14253a';
      const font = Math.max(15, 24 * scale);
      const corner = Math.min(21, w * 0.54);
      ctx.font = `bold ${font}px Arial, sans-serif`;
      ctx.fillText(joker ? (card.rank === 'BJ' ? '大' : '小') : card.rank, corner / 2 + 2, font * 0.67, corner);
      ctx.font = `bold ${font * 0.9}px sans-serif`;
      ctx.fillText(joker ? '鬼' : card.suit, corner / 2 + 2, font * 1.68, corner);
      if (w >= 43) {
        ctx.font = `${w * 0.52}px sans-serif`;
        ctx.fillText(joker ? '★' : card.suit, w * 0.62, h * 0.72);
      }
    } else {
      ctx.strokeStyle = GOLD;
      ctx.strokeRect(3, 3, w - 6, h - 6);
      ctx.fillStyle = GOLD;
      ctx.font = `${w * 0.56}px sans-serif`;
      ctx.fillText('♦', w / 2, h / 2);
    }
    ctx.restore();
  }
}
// #endregion
