'use strict';
// Grid units are tiles. 1 = wall, 0 = floor. Pure functions only.
const COLS = 25, ROWS = 17;

function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let z = Math.imul(s ^ (s >>> 15), 1 | s);
    z ^= z + Math.imul(z ^ (z >>> 7), 61 | z);
    return ((z ^ (z >>> 14)) >>> 0) / 4294967296;
  };
}
const isWall = (g, x, y) => x < 0 || y < 0 || x >= COLS || y >= ROWS || g[y][x] === 1;

function findPath(g, from, to) {
  const key = p => p.y * COLS + p.x;
  const prev = new Map([[key(to), null]]), queue = [to];
  for (let i = 0; i < queue.length; i++) {
    const c = queue[i];
    if (c.x === from.x && c.y === from.y) {
      const path = [];
      for (let n = prev.get(key(c)); n; n = prev.get(key(n))) path.push(n);
      return path;
    }
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const n = { x: c.x + dx, y: c.y + dy };
      if (!isWall(g, n.x, n.y) && !prev.has(key(n))) { prev.set(key(n), c); queue.push(n); }
    }
  }
  return [];
}

function hasSight(g, a, b) {
  const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) * 8);
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    if (isWall(g, Math.floor(a.x + (b.x - a.x) * t), Math.floor(a.y + (b.y - a.y) * t))) return false;
  }
  return true;
}

function generate(seed, floor) {
  const rng = makeRng(seed);
  const grid = Array.from({ length: ROWS }, () => Array(COLS).fill(1));
  const stack = [{ x: 1, y: 1 }];
  grid[1][1] = 0;
  while (stack.length) {
    const c = stack[stack.length - 1];
    const next = [[2, 0], [-2, 0], [0, 2], [0, -2]].filter(([dx, dy]) => {
      const x = c.x + dx, y = c.y + dy;
      return x > 0 && y > 0 && x < COLS - 1 && y < ROWS - 1 && grid[y][x] === 1;
    });
    if (!next.length) { stack.pop(); continue; }
    const [dx, dy] = next[Math.floor(rng() * next.length)];
    grid[c.y + dy / 2][c.x + dx / 2] = 0;
    grid[c.y + dy][c.x + dx] = 0;
    stack.push({ x: c.x + dx, y: c.y + dy });
  }
  // Extra openings create loops so a chase can be escaped.
  for (let y = 1; y < ROWS - 1; y++)
    for (let x = 1; x < COLS - 1; x++)
      if ((x + y) % 2 === 1 && rng() < 0.18) grid[y][x] = 0;

  const spawn = { x: 1, y: 1 }, cells = [];
  for (let y = 1; y < ROWS; y += 2)
    for (let x = 1; x < COLS; x += 2)
      if (x + y > 2) cells.push({ x, y, d: findPath(grid, spawn, { x, y }).length });
  cells.sort((a, b) => b.d - a.d);
  const exit = cells.shift(), key = cells.shift();
  const take = pool => pool.splice(Math.floor(rng() * pool.length), 1)[0];
  const far = cells.filter(c => c.d > 8);
  const wardens = Array.from({ length: Math.min(1 + Math.floor(floor / 3), 3) }, () => take(far));
  const free = cells.filter(c => !wardens.includes(c));
  const loot = Array.from({ length: 6 }, () => ({ ...take(free), value: 10 * floor + Math.floor(rng() * 4) * 5 }));
  const oil = [take(free), take(free)];
  return { grid, spawn, exit, key, wardens, loot, oil };
}
if (typeof module !== 'undefined') module.exports = { COLS, ROWS, generate, findPath, hasSight, isWall };
