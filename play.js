'use strict';
const FLOORS = 8;
// World: 1 tile = S units, grid x -> X, grid y -> Z, Y up, yaw/pitch in radians.
const S = 2, WALL_H = 2.6, EYE = 1.5, SENS = 0.0022;
const $ = id => document.getElementById(id);
const cv = $('game'), mapCtx = $('map').getContext('2d'), panel = $('panel');
let yaw = 0, pitch = 0, seen = new Set();

const renderer = new THREE.WebGLRenderer({ canvas: cv, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(800, 544, false);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x03060b);
scene.fog = new THREE.Fog(0x03060b, 2, 12);
const camera = new THREE.PerspectiveCamera(75, 800 / 544, 0.05, 80);
camera.rotation.order = 'YXZ';
const lantern = new THREE.PointLight(0xffb547, 1.6, 12);
scene.add(lantern, new THREE.AmbientLight(0x334466, 0.35));

const lambert = (color, glow = 0) => new THREE.MeshLambertMaterial({ color, emissive: color, emissiveIntensity: glow });
const basic = color => new THREE.MeshBasicMaterial({ color });
const walls = new THREE.InstancedMesh(new THREE.BoxGeometry(S, WALL_H, S), lambert(0x4a6078), COLS * ROWS);
walls.frustumCulled = false;
const ground = new THREE.Mesh(new THREE.PlaneGeometry(COLS * S, ROWS * S), lambert(0x283444));
ground.rotation.x = -Math.PI / 2;
ground.position.set(COLS * S / 2, 0, ROWS * S / 2);
const roof = ground.clone();
roof.rotation.x = Math.PI / 2;
roof.position.y = WALL_H;
const things = new THREE.Group();
scene.add(walls, ground, roof, things);

const GEO = {
  gem: new THREE.OctahedronGeometry(0.22), key: new THREE.TorusGeometry(0.2, 0.06, 8, 20),
  door: new THREE.BoxGeometry(1.2, 2.2, 0.3), body: new THREE.ConeGeometry(0.5, 2, 12),
  eye: new THREE.SphereGeometry(0.07, 8, 8), ring: new THREE.RingGeometry(0.96, 1, 48)
};
const MAT = {
  loot: lambert(0x7fe0c0, 0.5), oil: lambert(0xc58bff, 0.5), key: lambert(0xffe066, 0.7),
  shut: lambert(0x6b5a45, 0.2), open: lambert(0xffb547, 0.7), body: lambert(0x7a1020, 0.3),
  eye: basic(0xff4d5e), pebble: lambert(0xe8dcc4, 0.3),
  ring: new THREE.MeshBasicMaterial({ color: 0xe8dcc4, transparent: true, opacity: 0.2, side: THREE.DoubleSide })
};
let meshes = new WeakMap();

let run, lvl, me, wardens, rings, pebbles, keys = {}, mode = 'menu', last = 0;
let best = 0;
try { best = Number(localStorage.getItem('vaultsBest')) || 0; } catch {}

const centre = c => ({ x: c.x + 0.5, y: c.y + 0.5 });
const cell = p => ({ x: Math.floor(p.x), y: Math.floor(p.y) });
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const weight = () => me.bag.length;

function show(title, text, buttons) {
  panel.hidden = false;
  panel.innerHTML = `<h1>${title}</h1><p>${text}</p>`;
  for (const [label, action, disabled] of buttons) {
    const b = document.createElement('button');
    b.textContent = label; b.onclick = action; b.disabled = !!disabled;
    panel.append(b);
  }
  panel.querySelector('button:enabled')?.focus();
}
function menu() {
  mode = 'menu'; $('hud').textContent = '';
  show('Vaults',
    `Rob ${FLOORS} vaults. Find the key, reach the door. Loot pays for upgrades, but every piece makes you slower and louder, and the Wardens hunt by ear. Best haul: ${best} gold.`,
    [['Start the heist', newRun]]);
}
function newRun() {
  run = { floor: 1, gold: 0, earned: 0, hearts: 3, pebbles: 3, boots: 0, wick: 0, seed: Date.now() >>> 0 };
  startFloor();
}
function startFloor() {
  lvl = generate(run.seed + run.floor * 7919, run.floor);
  me = { ...centre(lvl.spawn), fx: 1, fy: 0, oil: 100, lamp: true, bag: [], hasKey: false, safe: 2, step: 0 };
  wardens = lvl.wardens.map(c => ({ ...centre(c), home: centre(c), tx: c.x + 0.5, ty: c.y + 0.5, mode: 'patrol', goal: null, wait: 0 }));
  rings = []; pebbles = []; keys = {};
  buildWorld(); lock();
  mode = 'play'; panel.hidden = true; document.activeElement.blur();
}
function lock() {
  Promise.resolve(cv.requestPointerLock()).catch(() => {});
}
function buildWorld() {
  const m = new THREE.Matrix4();
  let n = 0;
  lvl.grid.forEach((row, y) => row.forEach((v, x) => {
    if (v) walls.setMatrixAt(n++, m.makeTranslation((x + 0.5) * S, WALL_H / 2, (y + 0.5) * S));
  }));
  walls.count = n;
  walls.instanceMatrix.needsUpdate = true;
  things.clear();
  meshes = new WeakMap();
  seen = new Set();
  yaw = lvl.grid[1][2] ? Math.PI : -Math.PI / 2;
  pitch = 0;
}
function noise(at, radius) {
  rings.push({ x: at.x, y: at.y, r: radius, age: 0 });
  for (const w of wardens)
    if (w.mode !== 'chase' && dist(w, at) <= radius) { w.mode = 'search'; w.goal = cell(at); w.wait = 2; }
}
function solid(x, y) {
  const r = 0.28;
  return [[-r, -r], [r, -r], [-r, r], [r, r]].some(([dx, dy]) => isWall(lvl.grid, Math.floor(x + dx), Math.floor(y + dy)));
}
function movePlayer(dt) {
  const f = !!(keys.KeyW || keys.ArrowUp) - !!(keys.KeyS || keys.ArrowDown);
  const r = !!(keys.KeyD || keys.ArrowRight) - !!(keys.KeyA || keys.ArrowLeft);
  if (!f && !r) return;
  let dx = f * me.fx + r * Math.cos(yaw), dy = f * me.fy - r * Math.sin(yaw);
  const len = Math.hypot(dx, dy); dx /= len; dy /= len;
  const sneak = keys.ShiftLeft || keys.ShiftRight, sprint = !sneak && keys.Space;
  const speed = Math.max(1.2, (sneak ? 1.8 : sprint ? 5 : 3.4) - weight() * 0.2);
  if (!solid(me.x + dx * speed * dt, me.y)) me.x += dx * speed * dt;
  if (!solid(me.x, me.y + dy * speed * dt)) me.y += dy * speed * dt;
  me.step -= dt;
  if (me.step <= 0) {
    me.step = sprint ? 0.25 : sneak ? 0.6 : 0.4;
    noise(me, (sneak ? 1 : sprint ? 7 : 3.5) * (1 + weight() * 0.15) * (1 - run.boots * 0.2));
  }
}
function moveWarden(w, dt) {
  const sees = me.safe <= 0 && dist(w, me) < (me.lamp && me.oil > 0 ? 6 : 1.8) && hasSight(lvl.grid, w, me);
  if (sees) {
    w.mode = 'chase'; w.goal = cell(me); w.wait = 2;
  } else if (w.mode === 'chase') w.mode = 'search';

  const speed = w.mode === 'chase' ? 3 + run.floor * 0.08 : w.mode === 'search' ? 2.4 : 1.6;
  const here = cell(w);
  const direct = sees && here.x === cell(me).x && here.y === cell(me).y;
  const tx = direct ? me.x : w.tx, ty = direct ? me.y : w.ty;
  const d = Math.hypot(tx - w.x, ty - w.y), s = speed * dt;
  if (d > s) { w.x += (tx - w.x) / d * s; w.y += (ty - w.y) / d * s; return; }
  w.x = tx; w.y = ty;
  if (direct) return;
  if (!w.goal) {
    w.mode = 'patrol';
    w.goal = { x: 1 + 2 * Math.floor(Math.random() * 12), y: 1 + 2 * Math.floor(Math.random() * 8) };
  }
  const next = findPath(lvl.grid, cell(w), w.goal)[0];
  if (next) { w.tx = next.x + 0.5; w.ty = next.y + 0.5; }
  else if (w.mode === 'patrol' || (w.wait -= dt) <= 0) { w.goal = null; w.mode = 'patrol'; }
}
function update(dt) {
  me.safe -= dt;
  me.fx = -Math.sin(yaw); me.fy = -Math.cos(yaw);
  movePlayer(dt);
  if (me.lamp) me.oil = Math.max(0, me.oil - dt * 1.6 * (1 - run.wick * 0.25));
  const near = o => dist(me, centre(o)) < 0.55;

  lvl.loot = lvl.loot.filter(o => {
    if (!near(o) || o.wait) { if (!near(o)) o.wait = false; return true; }
    me.bag.push(o.value); return false;
  });
  lvl.oil = lvl.oil.filter(o => {
    if (!near(o)) return true;
    me.oil = 100; return false;
  });
  if (!me.hasKey && near(lvl.key)) { me.hasKey = true; noise(me, 6); }
  if (me.hasKey && near(lvl.exit)) return clearFloor();

  for (const p of pebbles) {
    const nx = p.x + p.dx * 9 * dt, ny = p.y + p.dy * 9 * dt;
    p.left -= 9 * dt;
    if (p.left <= 0 || isWall(lvl.grid, Math.floor(nx), Math.floor(ny))) { p.done = true; noise(p, 8); }
    else { p.x = nx; p.y = ny; }
  }
  pebbles = pebbles.filter(p => !p.done);

  for (const w of wardens) {
    moveWarden(w, dt);
    if (me.safe <= 0 && dist(w, me) < 0.55) {
      run.hearts--; me.safe = 3;
      Object.assign(w, w.home, { tx: w.home.x, ty: w.home.y, goal: null, mode: 'patrol' });
      if (run.hearts <= 0) return finish('Caught');
    }
  }
  rings.forEach(r => r.age += dt);
  rings = rings.filter(r => r.age < 0.6);
}
function clearFloor() {
  const haul = me.bag.reduce((a, b) => a + b, 0);
  run.gold += haul; run.earned += haul;
  if (run.floor === FLOORS) return finish('You got out');
  shop(haul);
}
function shop(haul) {
  mode = 'shop';
  document.exitPointerLock();
  const item = (label, cost, owned, max, buy) =>
    [`${label} (${cost} gold)`, () => { run.gold -= cost; buy(); shop(haul); }, run.gold < cost || owned >= max];
  show(`Vault ${run.floor} cleared`,
    `You carried out ${haul} gold. Purse: ${run.gold}. Hearts: ${run.hearts}. Pebbles: ${run.pebbles}.`,
    [item('Soft boots, quieter steps', 60, run.boots, 2, () => run.boots++),
     item('Slow wick, longer lantern', 50, run.wick, 2, () => run.wick++),
     item('Three pebbles', 25, run.pebbles, 9, () => run.pebbles += 3),
     item('One heart', 80, run.hearts, 5, () => run.hearts++),
     ['Go deeper', () => { run.floor++; startFloor(); }]]);
}
function finish(title) {
  mode = 'over';
  document.exitPointerLock();
  best = Math.max(best, run.earned);
  try { localStorage.setItem('vaultsBest', String(best)); } catch {}
  show(title, `Vault ${run.floor} of ${FLOORS}. Total haul: ${run.earned} gold. Best: ${best}.`,
    [['Run it again', newRun], ['Main menu', menu]]);
}
function place(obj, make, x, h, y) {
  let mesh = meshes.get(obj);
  if (!mesh) { mesh = make(); meshes.set(obj, mesh); things.add(mesh); }
  mesh.visible = true;
  mesh.position.set(x * S, h, y * S);
  return mesh;
}
const solidMesh = (geo, mat) => () => new THREE.Mesh(geo, mat);
function makeWarden() {
  const g = new THREE.Group(), body = new THREE.Mesh(GEO.body, MAT.body);
  body.position.y = 1;
  g.add(body);
  for (const x of [-0.13, 0.13]) {
    const eye = new THREE.Mesh(GEO.eye, MAT.eye);
    eye.position.set(x, 1.6, 0.18);
    g.add(eye);
  }
  return g;
}
function draw(t) {
  things.children.forEach(m => m.visible = false);
  const item = (o, geo, mat) => {
    const c = centre(o), m = place(o, solidMesh(geo, mat), c.x, 0.8 + Math.sin(t * 3 + o.x) * 0.1, c.y);
    m.rotation.y = t * 1.5;
  };
  lvl.loot.forEach(o => item(o, GEO.gem, MAT.loot));
  lvl.oil.forEach(o => item(o, GEO.gem, MAT.oil));
  if (!me.hasKey) item(lvl.key, GEO.key, MAT.key);
  const exit = centre(lvl.exit);
  place(lvl.exit, solidMesh(GEO.door, MAT.shut), exit.x, 1.1, exit.y).material = me.hasKey ? MAT.open : MAT.shut;
  for (const w of wardens) {
    const m = place(w, makeWarden, w.x, 0, w.y);
    m.rotation.y = w.mode === 'chase' ? Math.atan2(me.x - w.x, me.y - w.y) : Math.atan2(w.tx - w.x, w.ty - w.y);
  }
  pebbles.forEach(p => place(p, solidMesh(GEO.eye, MAT.pebble), p.x, 0.9, p.y));
  for (const r of rings) {
    const m = place(r, solidMesh(GEO.ring, MAT.ring), r.x, 0.03, r.y);
    m.rotation.x = -Math.PI / 2;
    m.scale.setScalar(Math.max(0.01, r.r * S * r.age / 0.6));
  }
  const radius = me.lamp && me.oil > 0 ? 2.5 + me.oil * 0.035 : 1.4;
  lantern.distance = radius * S * 1.3;
  lantern.intensity = me.lamp && me.oil > 0 ? 1.6 : 0.5;
  scene.fog.far = radius * S * 1.2;
  scene.fog.color.set(me.safe > 2.6 ? 0x550008 : 0x03060b);
  camera.position.set(me.x * S, keys.ShiftLeft || keys.ShiftRight ? EYE - 0.4 : EYE, me.y * S);
  camera.rotation.set(pitch, yaw, 0);
  lantern.position.copy(camera.position);
  renderer.render(scene, camera);
  drawMap();
  $('hud').innerHTML = [`Vault ${run.floor}/${FLOORS}`, `Hearts ${run.hearts}`, `Oil ${Math.ceil(me.oil)}%`,
    `Pebbles ${run.pebbles}`, `Bag ${weight()} (${me.bag.reduce((a, b) => a + b, 0)} gold)`, me.hasKey ? 'Key found' : 'No key']
    .map(v => `<span>${v}</span>`).join('');
}
// The minimap shows only tiles you have had in sight.
function drawMap() {
  const here = cell(me);
  for (let y = here.y - 3; y <= here.y + 3; y++)
    for (let x = here.x - 3; x <= here.x + 3; x++)
      if (x >= 0 && y >= 0 && x < COLS && y < ROWS && hasSight(lvl.grid, me, { x: x + 0.5, y: y + 0.5 })) seen.add(y * COLS + x);
  mapCtx.clearRect(0, 0, COLS * 6, ROWS * 6);
  const dot = (x, y, colour) => { mapCtx.fillStyle = colour; mapCtx.fillRect(x * 6, y * 6, 6, 6); };
  for (const k of seen) {
    const x = k % COLS, y = Math.floor(k / COLS);
    dot(x, y, lvl.grid[y][x] ? '#4a6078' : '#18232f');
  }
  if (seen.has(lvl.exit.y * COLS + lvl.exit.x)) dot(lvl.exit.x, lvl.exit.y, '#ffb547');
  if (!me.hasKey && seen.has(lvl.key.y * COLS + lvl.key.x)) dot(lvl.key.x, lvl.key.y, '#ffe066');
  dot(me.x - 0.5, me.y - 0.5, '#fff');
}
function pause() {
  if (mode !== 'play') return;
  mode = 'pause'; keys = {};
  document.exitPointerLock();
  show('Paused', 'The Wardens are waiting.',
    [['Resume', () => { mode = 'play'; panel.hidden = true; document.activeElement.blur(); lock(); }], ['Abandon heist', menu]]);
}
addEventListener('keydown', e => {
  if (mode !== 'play') return;
  if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
  keys[e.code] = true;
  if (e.repeat) return;
  if (e.code === 'Escape') pause();
  if (e.code === 'KeyF') me.lamp = !me.lamp;
  if (e.code === 'KeyQ' && run.pebbles > 0) { run.pebbles--; pebbles.push({ x: me.x, y: me.y, dx: me.fx, dy: me.fy, left: 6 }); }
  if (e.code === 'KeyX' && me.bag.length) lvl.loot.push({ ...cell(me), value: me.bag.pop(), wait: true });
});
addEventListener('keyup', e => keys[e.code] = false);
addEventListener('blur', pause);
document.addEventListener('pointerlockchange', () => { if (!document.pointerLockElement) pause(); });
document.addEventListener('mousemove', e => {
  if (mode !== 'play' || document.pointerLockElement !== cv) return;
  yaw -= e.movementX * SENS;
  pitch = Math.max(-1.2, Math.min(1.2, pitch - e.movementY * SENS));
});
cv.addEventListener('click', () => { if (mode === 'play') lock(); });
function frame(now) {
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;
  if (mode === 'play') update(dt);
  if (mode === 'play') draw(now / 1000);
  requestAnimationFrame(frame);
}
menu();
requestAnimationFrame(frame);
