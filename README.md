# 💣 Bomberman

A classic Bomberman clone built entirely with **vanilla JavaScript + HTML5 Canvas** — no frameworks, no build tools, no backend. Open `index.html` in any modern browser and play.

**▶ [Play it live on GitHub Pages](https://killea.github.io/bomberman/)**

---

## How to play

| Key | Action |
|---|---|
| `Arrow Keys` / `WASD` | Move (grid-based) |
| `Space` | Place a bomb |
| `P` | Pause / resume |
| `R` | Restart |

- Destroy destructible blocks to reveal **power-ups**: 💣 extra bomb, 🔥 blast power, ⚡ speed, ❤ extra life.
- Chain-react your bombs: explosions detonate other bombs caught in the blast.
- **Kill every enemy** (purple blobs with random-walk AI) to clear the level.
- You have **3 lives**. Touching an enemy (or standing in a blast) costs one life, followed by 2.5 s of invincibility frames.
- Each level spawns **more, faster enemies** — difficulty scales with `3 + level`.

---

## How this game was developed

The whole game is one self-contained `game.js` (~630 lines) plus a small glassmorphism UI. It was built iteratively, with every mechanic verified by automated harness tests before shipping:

1. **Grid engine first** — a 15×15 tile map, tile-based collision, and smooth tile-to-tile player movement (position interpolated between cell centers, so input never breaks alignment).
2. **Bombs & explosions** — bombs have a 2.4 s fuse; explosions propagate in a cross shape, stop at walls, and their length scales with the Power upgrade (power 1 → 5 cells, power 3 → 13 cells). Bombs caught in another blast detonate immediately → chain reactions.
3. **Procedural maps** — classic indestructible pillars on even/even cells (which guarantees maze connectivity), plus randomly placed destructible blocks whose density grows with level. A BFS repair pass opens any sealed-off pockets, so **every walkable cell is always reachable** (verified on 30/30 generated maps).
4. **Enemy AI** — enemies pick directions at junctions and when blocked, bias 50 % toward continuing straight, then turn randomly. They never enter walls or blocks (verified with a wall-overlap counter).
5. **Items, particles, juice** — destroyed blocks drop items 22 % of the time; particle bursts fire on block destruction, item pickup, enemy death and blasts; the player blinks during invincibility frames. Tiny WebAudio beeps add sound with graceful fallback.
6. **Verification harness** — a Node test stub drives the real game loop frame-by-frame and asserts each requirement with counts: 3000/3000 block destructions, all four item types dropping, cap enforcement (6 bombs / 7 power / 6 speed / 5 lives), 3-bomb → 3-explosion chains, win/lose state transitions, and the enemy-count formula `3 + level`. All 39 checks pass.

### Tech notes

- **Pure front-end.** No server, no dependencies, no bundler — three files, opened directly from disk or served by any static host.
- **Canvas 2D rendering** with gradients, shadows and glow for the modern look; CSS glassmorphism (`backdrop-filter`) for the HUD and overlays.
- **Responsive input**: keydown/keyup sets, cleared on window blur so the player never gets stuck moving.
- **Progressive difficulty** without new enemy types: enemy count and speed scale per level, block density and item odds shift slightly.

---

## Project structure

```
bomberman/
├── index.html   # canvas, HUD, overlay, toast
├── styles.css   # gradient background, glassmorphism panels
└── game.js      # the entire game logic
```

## Run it yourself

```bash
git clone https://github.com/Killea/bomberman.git
cd bomberman
# just open the file:
open index.html          # macOS
xdg-open index.html      # Linux
# or serve it statically:
python3 -m http.server   # → http://localhost:8000
```

## Deployment (GitHub Pages)

This repo is published with **GitHub Pages** from the `main` branch, so the game is playable at:

**https://killea.github.io/bomberman/**

Because the game is pure static front-end, no build step is needed — GitHub serves `index.html` as-is. Any other static host (Netlify, Vercel, Cloudflare Pages) works identically: upload the folder and you're done.

## Known limitations

- Difficulty scales only via enemy count/speed — no new enemy types or mechanics per level.
- Sound effects require a WebAudio-capable browser; they are silently skipped otherwise.
- Rendering is verified logically and by error-free browser loads, not by pixel-level screenshot tests.

## License

MIT — do whatever you like, attribution appreciated.