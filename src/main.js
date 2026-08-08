import "./styles.css";

const W = 1280;
const H = 720;
const DT = 1 / 120;
const PADDLE_W = 16;
const PADDLE_H = 110;
const PADDLE_HALF = PADDLE_H / 2;
const PADDLE_SPEED = 720;
const AI_SPEED = 560;
const BALL_R = 11;
const SERVE_SPEED = 520;
const MAX_SPEED = 980;
const COUNTDOWN = 1;
const COLORS = {
  bg: "#0b0e14",
  p1: "#3ae7c4",
  p2: "#ff5c8a",
  ball: "#f2f5f7",
  obstacle: "#ffb454",
  net: "#243044",
  text: "#e6edf3",
  secondary: "#8a94a6",
};

const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function roundedRect(c, x, y, w, h, r) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

class AudioBus {
  constructor() {
    this.ctx = null;
    this.muted = false;
  }
  ensure() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) this.ctx = new AC();
    }
    if (this.ctx?.state === "suspended") this.ctx.resume().catch(() => {});
  }
  blip(kind) {
    if (this.muted) return;
    this.ensure();
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    const freq = kind === "score" ? 130 : kind === "paddle" ? 440 : 260;
    osc.type = kind === "score" ? "sawtooth" : "triangle";
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(freq * (kind === "score" ? 0.55 : 1.4), now + 0.09);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(kind === "score" ? 0.16 : 0.08, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + (kind === "score" ? 0.22 : 0.08));
    osc.connect(gain).connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.25);
  }
}

class Game {
  constructor() {
    this.audio = new AudioBus();
    this.keys = new Set();
    this.debug = false;
    this.autoStep = true;
    this.driverControl = false;
    this.aiDriverControl = false;
    this.reset({ auto: true });
  }

  reset(options = {}) {
    this.rng = mulberry32(Number.isFinite(options.seed) ? options.seed : 0x5eedcafe);
    this.screen = "title";
    this.mode = "solo";
    this.score = { p1: 0, p2: 0 };
    this.winner = null;
    this.menu = 0;
    this.pauseMenu = 0;
    this.overMenu = 0;
    this.simTime = 0;
    this.countdown = COUNTDOWN;
    this.serveToward = "left";
    this.trail = [];
    this.aiSamples = [];
    this.driverControl = false;
    this.aiDriverControl = false;
    this.paddles = {
      left: { cy: 360, vy: 0 },
      right: { cy: 360, vy: 0 },
    };
    this.ball = { x: 640, y: 360, vx: 0, vy: 0, spin: 0, held: true };
    this.autoStep = options.auto === true;
  }

  startMatch(mode, driverControl = false) {
    if (!["solo", "versus"].includes(mode)) throw new Error("mode must be solo or versus");
    this.mode = mode;
    this.screen = "countdown";
    this.score = { p1: 0, p2: 0 };
    this.winner = null;
    this.simTime = 0;
    this.serveToward = "left";
    this.countdown = COUNTDOWN;
    this.trail = [];
    this.driverControl = driverControl;
    this.aiDriverControl = false;
    this.paddles.left = { cy: 360, vy: 0 };
    this.paddles.right = { cy: 360, vy: 0 };
    this.holdBall();
  }

  holdBall() {
    this.ball.x = 640;
    this.ball.y = 360;
    this.ball.vx = 0;
    this.ball.vy = 0;
    this.ball.spin = 0;
    this.ball.held = true;
    this.trail = [];
  }

  serve() {
    const sign = this.serveToward === "left" ? -1 : 1;
    let angle = ((this.rng() * 60 - 30) * Math.PI) / 180;
    if (Math.abs(angle) < 0.08) angle += angle < 0 ? -0.12 : 0.12;
    this.ball.held = false;
    this.ball.vx = sign * SERVE_SPEED * Math.cos(angle);
    this.ball.vy = SERVE_SPEED * Math.sin(angle);
    this.ball.spin = 0;
    this.screen = "playing";
    this.trail = [{ x: this.ball.x, y: this.ball.y, age: 0 }];
  }

  setScore(p1, p2) {
    this.driverControl = true;
    this.aiDriverControl = false;
    this.score.p1 = Number(p1) || 0;
    this.score.p2 = Number(p2) || 0;
  }

  setPaddle(side, state) {
    const p = this.paddles[side];
    if (!p) throw new Error("side must be left or right");
    this.driverControl = true;
    this.aiDriverControl = false;
    if (Number.isFinite(state.cy)) p.cy = clamp(state.cy, PADDLE_HALF, H - PADDLE_HALF);
    if (Number.isFinite(state.vy)) p.vy = state.vy;
  }

  setBall(index, state) {
    if (index !== 0) throw new Error("Carom has exactly one ball at index 0");
    this.driverControl = true;
    this.aiDriverControl = false;
    for (const k of ["x", "y", "vx", "vy", "spin"]) {
      if (Number.isFinite(state[k])) this.ball[k] = state[k];
    }
    this.ball.held = Math.hypot(this.ball.vx, this.ball.vy) === 0;
    this.trail = [{ x: this.ball.x, y: this.ball.y, age: 0 }];
  }

  setAiControl(enabled) {
    this.aiDriverControl = !!enabled && this.mode === "solo";
  }

  stepMany(ticks) {
    if (!Number.isInteger(ticks) || ticks < 0) throw new Error("ticks must be a non-negative integer");
    this.autoStep = false;
    for (let i = 0; i < ticks; i++) this.step();
  }

  step() {
    if (!["countdown", "playing"].includes(this.screen)) return;
    this.simTime += DT;
    this.updatePaddles();
    if (this.screen === "countdown") {
      this.countdown -= DT;
      this.holdBall();
      if (this.countdown <= 1e-9) this.serve();
      return;
    }
    this.updateBall();
  }

  updatePaddles() {
    const left = this.paddles.left;
    const right = this.paddles.right;
    if (!this.driverControl) {
      let ldir = 0;
      if (this.keys.has("KeyW") || (this.mode === "solo" && this.keys.has("ArrowUp"))) ldir -= 1;
      if (this.keys.has("KeyS") || (this.mode === "solo" && this.keys.has("ArrowDown"))) ldir += 1;
      left.vy = ldir * PADDLE_SPEED;
      if (this.mode === "versus") {
        let rdir = 0;
        if (this.keys.has("ArrowUp")) rdir -= 1;
        if (this.keys.has("ArrowDown")) rdir += 1;
        right.vy = rdir * PADDLE_SPEED;
      } else {
        this.updateAi();
      }
    } else if (this.aiDriverControl) {
      this.updateAi();
    }
    for (const p of [left, right]) {
      p.cy = clamp(p.cy + p.vy * DT, PADDLE_HALF, H - PADDLE_HALF);
      if ((p.cy === PADDLE_HALF && p.vy < 0) || (p.cy === H - PADDLE_HALF && p.vy > 0)) p.vy = 0;
    }
  }

  updateAi() {
    const right = this.paddles.right;
    this.aiSamples.push({ y: this.ball.y, vx: this.ball.vx, t: this.simTime });
    while (this.aiSamples.length > 1 && this.simTime - this.aiSamples[1].t > 0.12) this.aiSamples.shift();
    const sample = this.aiSamples[0] || { y: 360, vx: 0 };
    const target = sample.vx > 0 && !this.ball.held ? sample.y : 360;
    const delta = target - right.cy;
    right.vy = Math.abs(delta) <= 10 ? 0 : Math.sign(delta) * AI_SPEED;
  }

  updateBall() {
    const b = this.ball;
    const speed = Math.hypot(b.vx, b.vy) || 1;
    const nx = -b.vy / speed;
    const ny = b.vx / speed;
    b.vx += nx * b.spin * DT;
    b.vy += ny * b.spin * DT;
    b.spin *= Math.pow(0.5, DT / 0.8);
    b.x += b.vx * DT;
    b.y += b.vy * DT;
    this.resolveWalls();
    this.resolveRect(48, this.paddles.left.cy - PADDLE_HALF, PADDLE_W, PADDLE_H, "left");
    this.resolveRect(1216, this.paddles.right.cy - PADDLE_HALF, PADDLE_W, PADDLE_H, "right");
    this.resolveObstacle(480, 150, 20, 140);
    this.resolveObstacle(780, 430, 20, 140);
    if (b.x < 0) this.scorePoint("right");
    if (b.x > W) this.scorePoint("left");
    this.trail.unshift({ x: b.x, y: b.y, age: 0 });
    for (const p of this.trail) p.age += DT;
    this.trail = this.trail.filter((p) => p.age <= 0.15).slice(0, 26);
  }

  resolveWalls() {
    const b = this.ball;
    if (b.y - BALL_R < 0) {
      b.y = BALL_R;
      b.vy = Math.abs(b.vy);
      this.audio.blip("wall");
    } else if (b.y + BALL_R > H) {
      b.y = H - BALL_R;
      b.vy = -Math.abs(b.vy);
      this.audio.blip("wall");
    }
  }

  resolveObstacle(x, y, w, h) {
    if (this.resolveCircleRect(x, y, w, h)) this.audio.blip("wall");
  }

  resolveRect(x, y, w, h, side) {
    const b = this.ball;
    const wasToward = side === "left" ? b.vx < 0 : b.vx > 0;
    if (!wasToward || !this.circleOverlapsRect(x, y, w, h)) return;
    const p = this.paddles[side];
    const offset = clamp((b.y - p.cy) / PADDLE_HALF, -1, 1);
    const theta = (offset * 55 * Math.PI) / 180;
    const newSpeed = Math.min(Math.hypot(b.vx, b.vy) * 1.04, MAX_SPEED);
    const sign = side === "left" ? 1 : -1;
    b.vx = sign * newSpeed * Math.cos(theta);
    b.vy = newSpeed * Math.sin(theta);
    b.spin = clamp(b.spin + p.vy * 0.85, -900, 900);
    b.x = side === "left" ? x + w + BALL_R : x - BALL_R;
    this.audio.blip("paddle");
  }

  circleOverlapsRect(x, y, w, h) {
    const b = this.ball;
    const cx = clamp(b.x, x, x + w);
    const cy = clamp(b.y, y, y + h);
    return (b.x - cx) ** 2 + (b.y - cy) ** 2 <= BALL_R ** 2;
  }

  resolveCircleRect(x, y, w, h) {
    if (!this.circleOverlapsRect(x, y, w, h)) return false;
    const b = this.ball;
    const cx = clamp(b.x, x, x + w);
    const cy = clamp(b.y, y, y + h);
    let dx = b.x - cx;
    let dy = b.y - cy;
    if (dx === 0 && dy === 0) {
      const left = Math.abs(b.x - x);
      const right = Math.abs(x + w - b.x);
      const top = Math.abs(b.y - y);
      const bottom = Math.abs(y + h - b.y);
      const m = Math.min(left, right, top, bottom);
      if (m === left) dx = -1;
      else if (m === right) dx = 1;
      else if (m === top) dy = -1;
      else dy = 1;
    }
    const ax = Math.abs(dx);
    const ay = Math.abs(dy);
    if (ax > ay) {
      b.x += Math.sign(dx) * (BALL_R - ax);
      b.vx = Math.sign(dx) * Math.abs(b.vx);
    } else {
      b.y += Math.sign(dy) * (BALL_R - ay);
      b.vy = Math.sign(dy) * Math.abs(b.vy);
    }
    return true;
  }

  scorePoint(side) {
    if (side === "left") this.score.p1 += 1;
    else this.score.p2 += 1;
    this.audio.blip("score");
    if (this.hasWinner()) {
      this.winner = side;
      this.screen = "matchover";
      this.overMenu = 0;
      this.ball.held = true;
      this.ball.vx = 0;
      this.ball.vy = 0;
      return;
    }
    this.serveToward = side === "left" ? "right" : "left";
    this.countdown = COUNTDOWN;
    this.screen = "countdown";
    this.holdBall();
  }

  hasWinner() {
    const hi = Math.max(this.score.p1, this.score.p2);
    const diff = Math.abs(this.score.p1 - this.score.p2);
    return hi >= 11 && diff >= 2;
  }

  keyDown(code) {
    this.audio.ensure();
    if (!this.keys.has(code)) this.handlePress(code);
    this.keys.add(code);
  }

  keyUp(code) {
    this.keys.delete(code);
  }

  press(code) {
    this.keyDown(code);
    this.keyUp(code);
  }

  handlePress(code) {
    if (code === "Backquote") this.debug = !this.debug;
    if (code === "KeyM") this.audio.muted = !this.audio.muted;
    if (this.screen === "title") this.handleMenu(code, ["SOLO", "VERSUS", "HOW TO PLAY"], (item) => {
      if (item === 0) this.startMatch("solo");
      if (item === 1) this.startMatch("versus");
      if (item === 2) this.screen = "howto";
    });
    else if (this.screen === "howto" && ["Escape", "Enter", "Space"].includes(code)) this.screen = "title";
    else if (["playing", "countdown"].includes(this.screen) && (code === "Escape" || code === "KeyP")) {
      this.screen = "paused";
      this.pauseMenu = 0;
    } else if (this.screen === "paused") this.handleMenu(code, ["RESUME", "RESTART", "QUIT TO MENU"], (item) => {
      if (item === 0) this.screen = this.ball.held ? "countdown" : "playing";
      if (item === 1) this.startMatch(this.mode);
      if (item === 2) this.reset({ auto: this.autoStep });
    }, "pauseMenu");
    else if (this.screen === "matchover") this.handleMenu(code, ["PLAY AGAIN", "MENU"], (item) => {
      if (item === 0) this.startMatch(this.mode);
      if (item === 1) this.reset({ auto: this.autoStep });
    }, "overMenu");
  }

  handleMenu(code, items, confirm, prop = "menu") {
    if (code === "ArrowUp" || code === "KeyW") this[prop] = (this[prop] + items.length - 1) % items.length;
    if (code === "ArrowDown" || code === "KeyS") this[prop] = (this[prop] + 1) % items.length;
    if (code === "Enter" || code === "Space") confirm(this[prop]);
    if (code === "Escape" && this.screen !== "title") this.screen = "title";
  }

  snapshot() {
    const speed = Math.hypot(this.ball.vx, this.ball.vy);
    return {
      version: 1,
      screen: this.screen,
      mode: this.mode,
      score: { ...this.score },
      winner: this.winner,
      muted: this.audio.muted,
      paddles: {
        left: { cy: this.paddles.left.cy, vy: this.paddles.left.vy },
        right: { cy: this.paddles.right.cy, vy: this.paddles.right.vy },
      },
      ball: { x: this.ball.x, y: this.ball.y, vx: this.ball.vx, vy: this.ball.vy, speed, spin: this.ball.spin, held: this.ball.held },
      simTime: this.simTime,
    };
  }
}

const game = new Game();
let last = performance.now();
let acc = 0;

function render() {
  draw();
  requestAnimationFrame(loop);
}

function loop(now) {
  const elapsed = Math.min(0.08, (now - last) / 1000);
  last = now;
  if (game.autoStep) {
    acc += elapsed;
    while (acc >= DT) {
      game.step();
      acc -= DT;
    }
  }
  render();
}

function draw() {
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, W, H);
  drawField();
  if (game.screen === "title") drawTitle();
  if (game.screen === "howto") drawHowto();
  if (["countdown", "playing", "paused", "matchover"].includes(game.screen)) drawHud();
  if (game.screen === "countdown") drawCountdown();
  if (game.screen === "paused") drawPause();
  if (game.screen === "matchover") drawMatchOver();
  if (game.debug) drawDebug();
}

function drawField() {
  ctx.save();
  ctx.globalAlpha = ["title", "howto"].includes(game.screen) ? 0.42 : 1;
  ctx.strokeStyle = COLORS.net;
  ctx.lineWidth = 5;
  ctx.setLineDash([16, 20]);
  ctx.beginPath();
  ctx.moveTo(640, 28);
  ctx.lineTo(640, 692);
  ctx.stroke();
  ctx.setLineDash([]);
  drawGlowRect(48, game.paddles.left.cy - PADDLE_HALF, PADDLE_W, PADDLE_H, 8, COLORS.p1, 18);
  drawGlowRect(1216, game.paddles.right.cy - PADDLE_HALF, PADDLE_W, PADDLE_H, 8, COLORS.p2, 18);
  drawGlowRect(480, 150, 20, 140, 10, COLORS.obstacle, 16);
  drawGlowRect(780, 430, 20, 140, 10, COLORS.obstacle, 16);
  drawTrail();
  drawBall();
  ctx.restore();
}

function drawGlowRect(x, y, w, h, r, color, blur) {
  ctx.save();
  ctx.shadowColor = color;
  ctx.shadowBlur = blur;
  ctx.fillStyle = color;
  roundedRect(ctx, x, y, w, h, r);
  ctx.fill();
  ctx.restore();
}

function drawTrail() {
  if (game.trail.length < 2 || game.ball.held) return;
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (let i = game.trail.length - 1; i > 0; i--) {
    const a = game.trail[i];
    const b = game.trail[i - 1];
    const t = 1 - a.age / 0.15;
    ctx.strokeStyle = `rgba(242,245,247,${0.5 * t})`;
    ctx.lineWidth = 2 + 18 * t;
    ctx.shadowColor = COLORS.ball;
    ctx.shadowBlur = 10 * t;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
  ctx.restore();
}

function drawBall() {
  ctx.save();
  ctx.shadowColor = COLORS.ball;
  ctx.shadowBlur = 20;
  ctx.fillStyle = COLORS.ball;
  ctx.beginPath();
  ctx.arc(game.ball.x, game.ball.y, BALL_R, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawHud() {
  ctx.save();
  ctx.font = "76px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
  ctx.fillStyle = COLORS.text;
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.fillText(String(game.score.p1), 520, 36);
  ctx.fillText(String(game.score.p2), 760, 36);
  ctx.font = "18px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
  ctx.fillStyle = COLORS.secondary;
  ctx.textAlign = "left";
  ctx.fillText(game.mode.toUpperCase(), 30, 26);
  ctx.textAlign = "right";
  ctx.fillText(game.audio.muted ? "MUTED" : "SOUND", 1250, 26);
  ctx.restore();
}

function drawTitle() {
  drawPanelShade();
  ctx.save();
  ctx.textAlign = "center";
  ctx.fillStyle = COLORS.text;
  ctx.font = "104px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
  ctx.shadowColor = COLORS.p1;
  ctx.shadowBlur = 24;
  ctx.fillText("CAROM", 640, 188);
  ctx.shadowBlur = 0;
  ctx.font = "24px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
  ctx.fillStyle = COLORS.secondary;
  ctx.fillText("NEON PADDLE DUEL", 640, 238);
  drawMenu(["SOLO", "VERSUS", "HOW TO PLAY"], game.menu, 304);
  ctx.restore();
}

function drawHowto() {
  drawPanelShade();
  ctx.save();
  ctx.textAlign = "center";
  ctx.fillStyle = COLORS.text;
  ctx.font = "48px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
  ctx.fillText("HOW TO PLAY", 640, 140);
  ctx.font = "22px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
  ctx.fillStyle = COLORS.secondary;
  const lines = [
    "SOLO: W/S or UP/DOWN move the left paddle.",
    "VERSUS: W/S move left. UP/DOWN move right.",
    "Swipe as you strike to add spin and curve the shot.",
    "Use bank shots around the two amber obstacles.",
    "First to 11 wins by 2. ESC or P pauses. M mutes.",
    "ENTER, SPACE, or ESC returns to the menu.",
  ];
  lines.forEach((line, i) => ctx.fillText(line, 640, 220 + i * 42));
  ctx.restore();
}

function drawCountdown() {
  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = "86px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
  ctx.fillStyle = COLORS.text;
  ctx.shadowColor = COLORS.obstacle;
  ctx.shadowBlur = 22;
  ctx.fillText(Math.max(1, Math.ceil(game.countdown)).toString(), 640, 360);
  ctx.restore();
}

function drawPause() {
  drawPanelShade();
  ctx.save();
  ctx.textAlign = "center";
  ctx.fillStyle = COLORS.text;
  ctx.font = "54px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
  ctx.fillText("PAUSED", 640, 190);
  drawMenu(["RESUME", "RESTART", "QUIT TO MENU"], game.pauseMenu, 282);
  ctx.restore();
}

function drawMatchOver() {
  drawPanelShade();
  ctx.save();
  ctx.textAlign = "center";
  ctx.fillStyle = COLORS.text;
  ctx.font = "58px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
  ctx.fillText(`${game.winner === "left" ? "LEFT" : "RIGHT"} WINS`, 640, 170);
  ctx.font = "32px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
  ctx.fillStyle = COLORS.secondary;
  ctx.fillText(`FINAL ${game.score.p1} - ${game.score.p2}`, 640, 228);
  drawMenu(["PLAY AGAIN", "MENU"], game.overMenu, 306);
  ctx.restore();
}

function drawPanelShade() {
  ctx.save();
  ctx.fillStyle = "rgba(11,14,20,0.72)";
  ctx.fillRect(0, 0, W, H);
  ctx.restore();
}

function drawMenu(items, selected, y) {
  ctx.save();
  ctx.textAlign = "center";
  ctx.font = "32px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
  items.forEach((item, i) => {
    const active = selected === i;
    ctx.fillStyle = active ? COLORS.p1 : COLORS.text;
    ctx.shadowColor = active ? COLORS.p1 : "transparent";
    ctx.shadowBlur = active ? 16 : 0;
    ctx.fillText(`${active ? "> " : "  "}${item}${active ? " <" : "  "}`, 640, y + i * 56);
  });
  ctx.restore();
}

function drawDebug() {
  const s = game.snapshot();
  const lines = [
    `screen=${s.screen} mode=${s.mode} score=${s.score.p1}-${s.score.p2} muted=${s.muted}`,
    `ball x=${s.ball.x.toFixed(1)} y=${s.ball.y.toFixed(1)} vx=${s.ball.vx.toFixed(1)} vy=${s.ball.vy.toFixed(1)} speed=${s.ball.speed.toFixed(1)} spin=${s.ball.spin.toFixed(1)} held=${s.ball.held}`,
    `left cy=${s.paddles.left.cy.toFixed(1)} vy=${s.paddles.left.vy.toFixed(1)}`,
    `right cy=${s.paddles.right.cy.toFixed(1)} vy=${s.paddles.right.vy.toFixed(1)}`,
    `simTime=${s.simTime.toFixed(3)}`,
  ];
  ctx.save();
  ctx.fillStyle = "rgba(0,0,0,0.68)";
  ctx.fillRect(16, 560, 760, 136);
  ctx.font = "16px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
  ctx.fillStyle = COLORS.text;
  lines.forEach((line, i) => ctx.fillText(line, 28, 586 + i * 22));
  ctx.restore();
}

window.__carom = {
  version: 1,
  reset: (options) => game.reset(options),
  step: (ticks) => game.stepMany(ticks),
  setAutoStep: (enabled) => {
    game.autoStep = !!enabled;
    last = performance.now();
    acc = 0;
  },
  snapshot: () => game.snapshot(),
  startMatch: (mode) => game.startMatch(mode, true),
  serve: () => {
    game.driverControl = true;
    game.aiDriverControl = false;
    game.serve();
  },
  setScore: (p1, p2) => game.setScore(p1, p2),
  setPaddle: (side, state) => game.setPaddle(side, state || {}),
  setBall: (index, state) => game.setBall(index, state || {}),
  setAiControl: (enabled) => game.setAiControl(enabled),
  keyDown: (code) => game.keyDown(code),
  keyUp: (code) => game.keyUp(code),
  press: (code) => game.press(code),
};

requestAnimationFrame((t) => {
  last = t;
  render();
});
