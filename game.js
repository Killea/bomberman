/* ================================================================
   BOMBERMAN — pure front-end web game
   Grid movement · bombs · chain explosions · items · enemy AI
   ================================================================ */
"use strict";

// ---------------- Constants ----------------
const TILE = 48, COLS = 15, ROWS = 15;
const CANVAS_W = COLS * TILE, CANVAS_H = ROWS * TILE;
const EMPTY = 0, WALL = 1, BLOCK = 2;
const DIRS = { up: { x: 0, y: -1 }, down: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } };
const DIR_LIST = [DIRS.up, DIRS.down, DIRS.left, DIRS.right];

const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");
ctx.imageSmoothingEnabled = false;

// ---------------- Tiny WebAudio SFX ----------------
let audioCtx = null;
function sfx(freq, dur = 0.15, type = "square", vol = 0.12) {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(vol, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + dur);
    o.connect(g); g.connect(audioCtx.destination);
    o.start(); o.stop(audioCtx.currentTime + dur);
  } catch (e) { /* audio unsupported — ignore */ }
}

// ---------------- Input ----------------
const keys = new Set();
const KEYMAP = {
  ArrowUp: "up", KeyW: "up", ArrowDown: "down", KeyS: "down",
  ArrowLeft: "left", KeyA: "left", ArrowRight: "right", KeyD: "right",
  Space: "bomb"
};
window.addEventListener("keydown", e => {
  const act = KEYMAP[e.code];
  if (act) { keys.add(act); e.preventDefault(); }
  if (e.code === "Space") e.preventDefault();
  if (e.code === "KeyP" && (game.state === "playing" || game.state === "paused")) togglePause();
  if (e.code === "KeyR" && game.state !== "menu") startGame();
  if ((e.code === "Enter" || e.code === "Space") && game.state !== "playing") overlayAction();
  else if (e.code === "Space" && game.state === "playing" && !e.repeat) tryPlaceBomb();
});
window.addEventListener("keyup", e => { const a = KEYMAP[e.code]; if (a) keys.delete(a); });
window.addEventListener("blur", () => keys.clear());

// ---------------- Game state ----------------
const game = {
  state: "menu",          // menu | playing | paused | levelclear | gameover
  level: 1,
  score: 0,
  lives: 3,
  tiles: [],
  player: null,
  enemies: [],
  bombs: [],
  explosions: [],
  items: [],
  particles: [],
  time: 0,
  spawnTile: { tx: 1, ty: 1 }
};

function resetPlayerStats() {
  game.player = {
    x: (game.spawnTile.tx + 0.5) * TILE,
    y: (game.spawnTile.ty + 0.5) * TILE,
    r: 17,
    bombLvl: 1,      // max bombs = bombLvl
    powerLvl: 1,     // blast radius cells
    speedLvl: 1,     // move speed
    inv: 0           // invincibility timer
  };
}
const playerSpeed = () => 130 + game.player.speedLvl * 30;          // px / s
const maxBombs = () => game.player.bombLvl;
const blastRange = () => game.player.powerLvl;
const activeBombs = () => game.bombs.filter(b => !b.exploded).length;

// ---------------- Map generation (procedural) ----------------
const tileAt = (tx, ty) =>
  (tx < 0 || ty < 0 || tx >= COLS || ty >= ROWS) ? WALL : game.tiles[ty * COLS + tx];
const solid = (tx, ty) => tileAt(tx, ty) !== EMPTY;

// Open just enough blocks so every EMPTY cell is reachable from the spawn.
function repairConnectivity(t) {
  const at = (x, y) =>
    (x < 0 || y < 0 || x >= COLS || y >= ROWS) ? WALL : t[y * COLS + x];
  for (let iter = 0; iter < 300; iter++) {
    // BFS over walkable cells from (1,1)
    const seen = new Set([COLS + 1]);
    const q = [[1, 1]];
    while (q.length) {
      const [x, y] = q.shift();
      for (const d of DIR_LIST) {
        const nx = x + d.x, ny = y + d.y;
        if (at(nx, ny) !== EMPTY) continue;
        const k = ny * COLS + nx;
        if (seen.has(k)) continue;
        seen.add(k); q.push([nx, ny]);
      }
    }
    // first unreachable EMPTY cell -> open one adjacent block to connect it
    let target = null;
    for (let y = 1; y < ROWS - 1 && !target; y++)
      for (let x = 1; x < COLS - 1; x++)
        if (t[y * COLS + x] === EMPTY && !seen.has(y * COLS + x)) { target = [x, y]; break; }
    if (!target) return;                       // fully connected
    const [tx, ty] = target;
    for (const d of DIR_LIST) {
      const nx = tx + d.x, ny = ty + d.y;
      if (at(nx, ny) === BLOCK) { t[ny * COLS + nx] = EMPTY; break; }
    }
  }
}

function genMap() {
  const t = new Array(COLS * ROWS).fill(EMPTY);
  // border walls
  for (let x = 0; x < COLS; x++) { t[x] = WALL; t[(ROWS - 1) * COLS + x] = WALL; }
  for (let y = 0; y < ROWS; y++) { t[y * COLS] = WALL; t[y * COLS + COLS - 1] = WALL; }
  // classic indestructible pillars on even/even cells (keeps maze connected)
  for (let y = 1; y < ROWS - 1; y++)
    for (let x = 1; x < COLS - 1; x++)
      if (x % 2 === 0 && y % 2 === 0) t[y * COLS + x] = WALL;
  // random destructible blocks, density grows slightly with level
  const blockRate = Math.min(0.5 + game.level * 0.03, 0.68);
  for (let y = 1; y < ROWS - 1; y++)
    for (let x = 1; x < COLS - 1; x++)
      if (t[y * COLS + x] === EMPTY && Math.random() < blockRate) t[y * COLS + x] = BLOCK;
  // clear the spawn corner, then guarantee no sealed-off pockets
  for (const [x, y] of [[1, 1], [2, 1], [1, 2], [3, 1], [1, 3]]) t[y * COLS + x] = EMPTY;
  repairConnectivity(t);
  return t;
}

function carveSpawn() {
  // clear the player's corner + a little runway
  for (const [x, y] of [[1, 1], [2, 1], [1, 2], [3, 1], [1, 3]])
    if (!solid(x, y) || tileAt(x, y) === BLOCK) game.tiles[y * COLS + x] = EMPTY;
}

function spawnEnemies() {
  const count = 3 + game.level;                       // progressive difficulty
  const speed = 55 + game.level * 8 + Math.random() * 20;
  const candidates = [];
  for (let y = 1; y < ROWS - 1; y++)
    for (let x = 1; x < COLS - 1; x++) {
      if (tileAt(x, y) !== EMPTY) continue;
      if (Math.max(Math.abs(x - 1), Math.abs(y - 1)) < 6) continue;  // keep away from spawn
      candidates.push([x, y]);
    }
  // shuffle & pick
  for (let i = candidates.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
  }
  game.enemies = [];
  for (let i = 0; i < Math.min(count, candidates.length); i++) {
    const [tx, ty] = candidates[i];
    game.tiles[ty * COLS + tx] = EMPTY;               // make sure spot is walkable
    game.enemies.push({
      x: (tx + 0.5) * TILE, y: (ty + 0.5) * TILE,
      dir: DIR_LIST[Math.floor(Math.random() * 4)],
      speed, turnIn: 0.5 + Math.random(),
      wob: Math.random() * 10                          // cosmetic phase
    });
  }
}

// ---------------- Level / game flow ----------------
function startLevel() {
  game.tiles = genMap();
  carveSpawn();
  game.bombs = []; game.explosions = []; game.items = []; game.particles = [];
  spawnEnemies();
  respawnPlayer();
  updateHUD();
}

function startGame() {
  game.level = 1; game.lives = 3; game.score = 0;
  resetPlayerStats();
  startLevel();
  game.state = "playing";
  hideOverlay();
}

function respawnPlayer() {
  const p = game.player;
  p.x = (game.spawnTile.tx + 0.5) * TILE;
  p.y = (game.spawnTile.ty + 0.5) * TILE;
  p.inv = 2.5;                                        // invincibility frames
  p.moving = null;
}

function playerHit() {
  const p = game.player;
  if (p.inv > 0) return;
  game.lives--;
  sfx(140, 0.35, "sawtooth", 0.2);
  burst(p.x, p.y, "#ff6b6b", 26);
  updateHUD();
  if (game.lives <= 0) {
    game.state = "gameover";
    showOverlay("GAME OVER", `You reached level ${game.level} — score ${game.score}. Press R or the button to try again.`, "Restart");
  } else {
    respawnPlayer();
  }
}

function levelClear() {
  game.state = "levelclear";
  game.score += 500 * game.level;
  const bonus = 500 * game.level;
  showOverlay("LEVEL CLEAR! 💥",
    `All enemies destroyed. +${bonus} points.\nGet ready for level ${game.level + 1} — more enemies, faster!`,
    "Next Level");
  updateHUD();
}

function nextLevel() {
  game.level++;
  startLevel();
  game.state = "playing";
  hideOverlay();
}

function togglePause() {
  if (game.state === "playing") game.state = "paused";
  else if (game.state === "paused") game.state = "playing";
}

// ---------------- Bombs & explosions ----------------
function tryPlaceBomb() {
  if (game.state !== "playing") return;
  const p = game.player;
  const tx = Math.floor(p.x / TILE), ty = Math.floor(p.y / TILE);
  if (activeBombs() >= maxBombs()) return;
  if (game.bombs.some(b => !b.exploded && b.tx === tx && b.ty === ty)) return;
  game.bombs.push({ tx, ty, fuse: 2.4, exploded: false });
  sfx(320, 0.1, "triangle", 0.1);
}

function explodeBomb(bomb) {
  if (bomb.exploded) return;
  bomb.exploded = true;
  sfx(70, 0.4, "sawtooth", 0.25);

  const range = blastRange();
  const flameCells = [{ tx: bomb.tx, ty: bomb.ty }];
  const chain = [];

  for (const d of DIR_LIST) {
    for (let i = 1; i <= range; i++) {
      const tx = bomb.tx + d.x * i, ty = bomb.ty + d.y * i;
      const t = tileAt(tx, ty);
      if (t === WALL) break;
      if (t === BLOCK) {
        destroyBlock(tx, ty);
        flameCells.push({ tx, ty });
        break;
      }
      flameCells.push({ tx, ty });
      const hitBomb = game.bombs.find(b => !b.exploded && b.tx === tx && b.ty === ty);
      if (hitBomb) chain.push(hitBomb);
    }
  }

  game.explosions.push({ cells: flameCells, t: 0.45 });
  for (const c of flameCells) burst((c.tx + 0.5) * TILE, (c.ty + 0.5) * TILE, "#feca57", 4);

  // chain reaction: other bombs caught in the blast go off immediately
  for (const cb of chain) explodeBomb(cb);

  // kill enemies in the blast
  for (const e of game.enemies) {
    if (flameCells.some(c => Math.floor(e.x / TILE) === c.tx && Math.floor(e.y / TILE) === c.ty)) {
      e.dead = true;
      game.score += 100;
      burst(e.x, e.y, "#a29bfe", 22);
      sfx(520, 0.2, "square", 0.12);
    }
  }
  game.enemies = game.enemies.filter(e => !e.dead);

  // hit player standing in the blast
  const ptx = Math.floor(game.player.x / TILE), pty = Math.floor(game.player.y / TILE);
  if (flameCells.some(c => c.tx === ptx && c.ty === pty)) playerHit();

  updateHUD();
  if (game.enemies.length === 0 && game.state === "playing") levelClear();
}

function destroyBlock(tx, ty) {
  if (tileAt(tx, ty) !== BLOCK) return;
  game.tiles[ty * COLS + tx] = EMPTY;
  game.score += 10;
  burst((tx + 0.5) * TILE, (ty + 0.5) * TILE, "#b39ddb", 14);
  sfx(200, 0.08, "square", 0.08);
  // item drop chance
  if (Math.random() < 0.22) {
    const roll = Math.random();
    const type = roll < 0.3 ? "bomb" : roll < 0.6 ? "power" : roll < 0.85 ? "speed" : "life";
    game.items.push({ tx, ty, type });
  }
  updateHUD();
}

// ---------------- Items ----------------
const ITEM_META = {
  bomb:  { icon: "💣", color: "#ff9f43", label: "Bomb +1" },
  power: { icon: "🔥", color: "#ff6b6b", label: "Power +1" },
  speed: { icon: "⚡", color: "#feca57", label: "Speed +1" },
  life:  { icon: "❤", color: "#ff6b9d", label: "Life +1" }
};

function pickupItems() {
  const p = game.player;
  const tx = Math.floor(p.x / TILE), ty = Math.floor(p.y / TILE);
  for (let i = game.items.length - 1; i >= 0; i--) {
    const it = game.items[i];
    if (it.tx !== tx || it.ty !== ty) continue;
    game.items.splice(i, 1);
    applyItem(it.type);
    burst(p.x, p.y, ITEM_META[it.type].color, 18);
    toast(`${ITEM_META[it.type].icon} ${ITEM_META[it.type].label}`);
    sfx(660, 0.12, "sine", 0.14);
  }
}

function applyItem(type) {
  const p = game.player;
  game.score += 50;
  if (type === "bomb")  p.bombLvl = Math.min(p.bombLvl + 1, 6);
  if (type === "power") p.powerLvl = Math.min(p.powerLvl + 1, 7);
  if (type === "speed") p.speedLvl = Math.min(p.speedLvl + 1, 6);
  if (type === "life")  game.lives = Math.min(game.lives + 1, 5);
  updateHUD();
}

// ---------------- Particles ----------------
function burst(x, y, color, n) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, s = 40 + Math.random() * 140;
    game.particles.push({
      x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 30,
      life: 0.4 + Math.random() * 0.4, color, size: 2 + Math.random() * 4
    });
  }
}

// ---------------- Player movement (grid-based) ----------------
function updatePlayer(dt) {
  const p = game.player;
  if (p.inv > 0) p.inv -= dt;

  if (p.moving) {
    p.moving.t += dt;
    const k = Math.min(p.moving.t / p.moving.dur, 1);
    p.x = p.moving.fx + (p.moving.tx2 - p.moving.fx) * k;
    p.y = p.moving.fy + (p.moving.ty2 - p.moving.fy) * k;
    if (k >= 1) p.moving = null;
  }

  if (!p.moving) {
    let dir = null;
    for (const k of ["up", "down", "left", "right"]) if (keys.has(k)) { dir = DIRS[k]; break; }
    if (dir) {
      const tx = Math.round((p.x - TILE / 2) / TILE), ty = Math.round((p.y - TILE / 2) / TILE);
      const nx = tx + dir.x, ny = ty + dir.y;
      if (!solid(nx, ny)) {
        p.moving = {
          fx: p.x, fy: p.y,
          tx2: (nx + 0.5) * TILE, ty2: (ny + 0.5) * TILE,
          t: 0, dur: TILE / playerSpeed()
        };
      }
    }
  }
  pickupItems();
}

// ---------------- Enemy AI (random pathfinding) ----------------
function enemyDirs(e) {
  const tx = Math.round((e.x - TILE / 2) / TILE), ty = Math.round((e.y - TILE / 2) / TILE);
  return DIR_LIST.filter(d => !solid(tx + d.x, ty + d.y));
}

function updateEnemy(e, dt) {
  e.turnIn -= dt;

  // choose a new direction: at a junction, when blocked, or on a random timer
  const tx = Math.round((e.x - TILE / 2) / TILE), ty = Math.round((e.y - TILE / 2) / TILE);
  const blocked = solid(tx + e.dir.x, ty + e.dir.y);
  if (e.turnIn <= 0 || blocked) {
    const options = enemyDirs(e);
    if (options.length) {
      // bias toward continuing straight, then random turns
      const straight = options.find(d => d === e.dir);
      e.dir = (straight && Math.random() < 0.5) ? straight : options[Math.floor(Math.random() * options.length)];
      e.turnIn = 0.6 + Math.random() * 1.4;
    }
  }

  e.x += e.dir.x * e.speed * dt;
  e.y += e.dir.y * e.speed * dt;

  // snap the perpendicular axis toward the corridor centre so turns look clean
  if (e.dir.x !== 0) e.y += ((Math.floor(e.y / TILE) + 0.5) * TILE - e.y) * Math.min(1, dt * 14);
  else e.x += ((Math.floor(e.x / TILE) + 0.5) * TILE - e.x) * Math.min(1, dt * 14);
}

function updateEnemies(dt) {
  const p = game.player;
  for (const e of game.enemies) {
    updateEnemy(e, dt);
    // touch = player hit (unless invincible)
    if (p.inv <= 0 && Math.hypot(e.x - p.x, e.y - p.y) < TILE * 0.8) playerHit();
  }
}

// ---------------- Drawing ----------------
function drawTiles() {
  // floor
  for (let y = 0; y < ROWS; y++)
    for (let x = 0; x < COLS; x++) {
      ctx.fillStyle = (x + y) % 2 ? "#23233f" : "#1d1d36";
      ctx.fillRect(x * TILE, y * TILE, TILE, TILE);
    }
  for (let y = 0; y < ROWS; y++)
    for (let x = 0; x < COLS; x++) {
      const t = tileAt(x, y);
      if (t === WALL) {
        const g = ctx.createLinearGradient(x * TILE, y * TILE, x * TILE, y * TILE + TILE);
        g.addColorStop(0, "#5f6d8c"); g.addColorStop(1, "#3a4358");
        ctx.fillStyle = g;
        ctx.fillRect(x * TILE + 1, y * TILE + 1, TILE - 2, TILE - 2);
      } else if (t === BLOCK) {
        const g = ctx.createLinearGradient(x * TILE, y * TILE, x * TILE, y * TILE + TILE);
        g.addColorStop(0, "#8d6b4f"); g.addColorStop(1, "#5d4433");
        ctx.fillStyle = g;
        ctx.fillRect(x * TILE + 2, y * TILE + 2, TILE - 4, TILE - 4);
        ctx.strokeStyle = "rgba(0,0,0,0.25)";
        ctx.strokeRect(x * TILE + 6.5, y * TILE + 6.5, TILE - 13, TILE - 13);
      }
    }
}

function drawItems() {
  for (const it of game.items) {
    const cx = (it.tx + 0.5) * TILE, cy = (it.ty + 0.5) * TILE;
    const bob = Math.sin(game.time * 4 + it.tx) * 3;
    ctx.save();
    ctx.shadowColor = ITEM_META[it.type].color;
    ctx.shadowBlur = 12;
    ctx.font = "26px serif";
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(ITEM_META[it.type].icon, cx, cy + bob);
    ctx.restore();
  }
}

function drawBombs() {
  for (const b of game.bombs) {
    if (b.exploded) continue;
    const cx = (b.tx + 0.5) * TILE, cy = (b.ty + 0.5) * TILE;
    const pulse = 1 + Math.sin(game.time * 10) * 0.08;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(pulse, pulse);
    ctx.fillStyle = "#111";
    ctx.beginPath(); ctx.arc(0, 2, 15, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,0.35)";
    ctx.beginPath(); ctx.arc(-5, -4, 4, 0, Math.PI * 2); ctx.fill();
    // fuse spark
    ctx.strokeStyle = "#feca57"; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(6, -10); ctx.quadraticCurveTo(12, -16, 9, -20); ctx.stroke();
    ctx.restore();
  }
}

function drawExplosions() {
  for (const ex of game.explosions) {
    const a = ex.t / 0.45;
    for (const c of ex.cells) {
      const g = ctx.createRadialGradient(
        (c.tx + 0.5) * TILE, (c.ty + 0.5) * TILE, 4,
        (c.tx + 0.5) * TILE, (c.ty + 0.5) * TILE, TILE * 0.6);
      g.addColorStop(0, `rgba(255,240,150,${0.95 * a})`);
      g.addColorStop(0.5, `rgba(255,140,60,${0.85 * a})`);
      g.addColorStop(1, `rgba(255,60,40,0)`);
      ctx.fillStyle = g;
      ctx.fillRect(c.tx * TILE - 6, c.ty * TILE - 6, TILE + 12, TILE + 12);
    }
  }
}

function drawPlayer() {
  const p = game.player;
  if (p.inv > 0 && Math.floor(game.time * 10) % 2 === 0) return; // blink while invincible
  const cx = p.x, cy = p.y;
  ctx.save();
  ctx.shadowColor = "rgba(72,219,251,0.7)"; ctx.shadowBlur = 14;
  // body
  ctx.fillStyle = "#f5f6fa";
  ctx.beginPath(); ctx.ellipse(cx, cy + 3, 14, 16, 0, 0, Math.PI * 2); ctx.fill();
  // helmet
  ctx.fillStyle = "#48dbfb";
  ctx.beginPath(); ctx.arc(cx, cy - 6, 12, Math.PI, 0); ctx.fill();
  ctx.fillRect(cx - 12, cy - 7, 24, 5);
  // eyes
  ctx.fillStyle = "#111";
  ctx.fillRect(cx - 5, cy - 4, 3, 5);
  ctx.fillRect(cx + 2, cy - 4, 3, 5);
  ctx.restore();
}

function drawEnemies() {
  for (const e of game.enemies) {
    const wob = Math.sin(game.time * 6 + e.wob) * 2;
    ctx.save();
    ctx.shadowColor = "rgba(162,155,254,0.8)"; ctx.shadowBlur = 12;
    ctx.fillStyle = "#a29bfe";
    ctx.beginPath(); ctx.arc(e.x, e.y + wob, 15, 0, Math.PI * 2); ctx.fill();
    // skirt
    ctx.beginPath();
    ctx.moveTo(e.x - 15, e.y + 6 + wob);
    for (let i = 0; i < 4; i++)
      ctx.arc(e.x - 11 + i * 7.5, e.y + 6 + wob, 3.8, Math.PI, 0, true);
    ctx.fill();
    // eyes
    ctx.fillStyle = "#fff";
    ctx.beginPath(); ctx.arc(e.x - 5, e.y - 3 + wob, 4, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(e.x + 5, e.y - 3 + wob, 4, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#111";
    ctx.beginPath(); ctx.arc(e.x - 5, e.y - 3 + wob, 2, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(e.x + 5, e.y - 3 + wob, 2, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
}

function drawParticles() {
  for (const pt of game.particles) {
    ctx.globalAlpha = Math.max(0, pt.life * 2);
    ctx.fillStyle = pt.color;
    ctx.fillRect(pt.x - pt.size / 2, pt.y - pt.size / 2, pt.size, pt.size);
  }
  ctx.globalAlpha = 1;
}

// ---------------- HUD / overlay / toast ----------------
function updateHUD() {
  const p = game.player || { bombLvl: 1, powerLvl: 1, speedLvl: 1 };
  document.getElementById("hud-level").textContent = game.level;
  document.getElementById("hud-lives").textContent = "❤".repeat(Math.max(0, game.lives));
  document.getElementById("hud-bombs").textContent = p.bombLvl;
  document.getElementById("hud-power").textContent = p.powerLvl;
  document.getElementById("hud-speed").textContent = p.speedLvl;
  document.getElementById("hud-enemies").textContent = game.enemies.length;
}

const overlayEl = document.getElementById("overlay");
function showOverlay(title, msg, btn) {
  document.getElementById("ov-title").textContent = title;
  document.getElementById("ov-msg").innerHTML = msg.replace(/\n/g, "<br>");
  document.getElementById("ov-btn").textContent = btn;
  overlayEl.classList.remove("hidden");
}
function hideOverlay() { overlayEl.classList.add("hidden"); }

function overlayAction() {
  const btn = document.getElementById("ov-btn").textContent;
  if (btn === "Next Level") nextLevel();
  else if (game.state === "menu" || game.state === "gameover") startGame();
}
document.getElementById("ov-btn").addEventListener("click", overlayAction);

let toastTimer = null;
function toast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 1400);
}

// ---------------- Main loop ----------------
let lastT = performance.now();
function loop(now) {
  const dt = Math.min((now - lastT) / 1000, 0.05);
  lastT = now;
  game.time += dt;

  if (game.state === "playing") {
    updatePlayer(dt);
    updateEnemies(dt);
    // bombs
    for (const b of game.bombs) {
      if (b.exploded) continue;
      b.fuse -= dt;
      if (b.fuse <= 0) explodeBomb(b);
    }
    game.bombs = game.bombs.filter(b => !b.exploded);
    // explosions & particles
    for (const ex of game.explosions) ex.t -= dt;
    game.explosions = game.explosions.filter(ex => ex.t > 0);
    for (const pt of game.particles) {
      pt.x += pt.vx * dt; pt.y += pt.vy * dt; pt.vy += 220 * dt; pt.life -= dt;
    }
    game.particles = game.particles.filter(pt => pt.life > 0);
  }

  // draw
  ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);
  drawTiles();
  drawItems();
  drawBombs();
  drawExplosions();
  drawEnemies();
  if (game.player) drawPlayer();
  drawParticles();

  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

// initial overlay
showOverlay("💣 BOMBERMAN",
  "Arrow Keys / WASD — move &nbsp;·&nbsp; Space — place bomb<br>R — restart<br><br>" +
  "Destroy blocks, grab power-ups and blow up every enemy to clear the level.",
  "Start Game");