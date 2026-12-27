import { perspective, lookAt, multiply } from './math.js';
import { readTrack, readObstacles, buildStatic, buildCarMeshes, dynamicCapacity, writeCar } from './geometry.js';
import { createRenderer } from './renderer.js';
import { createCarFleet } from './car_model.js';

const STATE_FLOATS = 30;
const STEP = 1 / 60;
const KEY_INPUTS = {
  KeyW: 1,
  ArrowUp: 1,
  KeyS: 2,
  ArrowDown: 2,
  KeyA: 4,
  ArrowLeft: 4,
  KeyD: 8,
  ArrowRight: 8,
  Space: 16,
  KeyQ: 64,
  KeyE: 32
};

let canvas = document.getElementById('game-canvas');
let playerCar = null;
try {
  playerCar = createCarFleet(document.getElementById('car-canvas'), 7);
} catch (error) {
  console.warn('Model mobil detail tidak aktif:', error);
}
const speedElement = document.getElementById('speed');
const rpmElement = document.getElementById('rpm');
const gearElement = document.getElementById('gear');
const lapElement = document.getElementById('lap');
const timeElement = document.getElementById('time');
const lastLapElement = document.getElementById('last-lap');
const bestLapElement = document.getElementById('best-lap');
const slipElement = document.getElementById('slipstream');
const dmgBodyElement = document.getElementById('dmg-body');
const dmgTireElement = document.getElementById('dmg-tire');
const dmgSuspElement = document.getElementById('dmg-susp');
const dmgDoorElement = document.getElementById('dmg-door');
const dmgGlassElement = document.getElementById('dmg-glass');
const mudElement = document.getElementById('mud');
const graphicsElement = document.getElementById('graphics');
const statusElement = document.getElementById('status');

let exports;
let memory;
let stateView;
let trackView;
let stateMemoryStride = STATE_FLOATS;
let carCount = 0;
let currentState;
let previousState;
let renderStates;
let track;
let obstacles = [];
let carMeshes;
let staticData;
let dynamicData;
let renderer;
let quality = localStorage.getItem('lowpolly-quality') || 'low';
let cameraMode = localStorage.getItem('lowpolly-camera') === 'first' ? 'first' : 'third';
let paused = false;
let edgeMask = 0;
let accumulator = 0;
let cameraY = 0;
let lastFrame = performance.now();
let lastHud = 0;
let lookYaw = 0;
let lookPitch = 0;
let dragging = false;
let lastPointerX = 0;
let lastPointerY = 0;
const held = new Set();

async function loadWasm() {
  const response = await fetch('./lowpoly_race.wasm.base64');
  const base64 = (await response.text()).trim();
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const result = await WebAssembly.instantiate(bytes, {});
  exports = result.instance.exports;
  memory = exports.memory;
}

function refreshViews() {
  carCount = exports.lp_car_count();
  stateMemoryStride = exports.lp_state_stride();
  const trackCount = exports.lp_track_count();
  const trackStride = exports.lp_track_stride();
  stateView = new Float32Array(memory.buffer, exports.lp_state_ptr(), carCount * stateMemoryStride);
  trackView = new Float32Array(memory.buffer, exports.lp_track_ptr(), trackCount * trackStride);
  const obstacleCount = exports.lp_obstacle_count();
  const obstacleStride = exports.lp_obstacle_stride();
  const obstacleView = new Float32Array(memory.buffer, exports.lp_obstacle_ptr(), obstacleCount * obstacleStride);
  obstacles = readObstacles(obstacleView.slice(), obstacleCount, obstacleStride);
}

function copyStates(destination) {
  for (let car = 0; car < carCount; car++) {
    const source = car * stateMemoryStride;
    const target = car * STATE_FLOATS;
    for (let field = 0; field < STATE_FLOATS; field++) {
      destination[target + field] = stateView[source + field];
    }
  }
}

function replaceCanvas() {
  const replacement = canvas.cloneNode(false);
  canvas.replaceWith(replacement);
  canvas = replacement;
  return canvas;
}

function attachPointer() {
  canvas.addEventListener('pointerdown', (event) => {
    dragging = true;
    lastPointerX = event.clientX;
    lastPointerY = event.clientY;
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!dragging) {
      return;
    }
    lookYaw -= (event.clientX - lastPointerX) * 0.005;
    lookPitch = Math.max(-0.5, Math.min(0.5, lookPitch - (event.clientY - lastPointerY) * 0.005));
    lastPointerX = event.clientX;
    lastPointerY = event.clientY;
  });
  canvas.addEventListener('pointerup', () => {
    dragging = false;
  });
  canvas.addEventListener('pointercancel', () => {
    dragging = false;
  });
}

function heldMask() {
  let mask = edgeMask;
  for (const code of held) {
    mask |= KEY_INPUTS[code] || 0;
  }
  return mask;
}

function resetRace() {
  exports.lp_reset();
  copyStates(currentState);
  previousState.set(currentState);
  accumulator = 0;
  cameraY = currentState[27] || 0;
  edgeMask = 0;
}

function toggleCamera() {
  cameraMode = cameraMode === 'third' ? 'first' : 'third';
  localStorage.setItem('lowpolly-camera', cameraMode);
  lookYaw = 0;
  lookPitch = 0;
}

function lerpAngle(a, b, t) {
  let difference = b - a;
  while (difference > Math.PI) {
    difference -= Math.PI * 2;
  }
  while (difference < -Math.PI) {
    difference += Math.PI * 2;
  }
  return a + difference * t;
}

function updateRenderStates(alpha) {
  for (let car = 0; car < renderStates.length; car++) {
    const offset = car * STATE_FLOATS;
    const target = renderStates[car];
    for (let field = 0; field < STATE_FLOATS; field++) {
      if (field === 2) {
        target[field] = lerpAngle(previousState[offset + field], currentState[offset + field], alpha);
      } else if (field === 8 || field === 10 || field === 12) {
        target[field] = currentState[offset + field];
      } else {
        target[field] = previousState[offset + field] +
          (currentState[offset + field] - previousState[offset + field]) * alpha;
      }
    }
  }
  let offset = 0;
  for (let car = 0; car < carMeshes.length; car++) {
    const carDef = carMeshes[car];
    const st = renderStates[car];
    if ((cameraMode === 'first' && car === 0) ||
        (playerCar && playerCar.ready && car < playerCar.detailedCount)) {
      for (const part of carDef.parts) {
        dynamicData.fill(0, offset, offset + part.mesh.length);
        offset += part.mesh.length;
      }
      continue;
    }
    const damage = {
      body: st[21] || 0,
      tire: st[22] || 0,
      susp: st[23] || 0,
      door: st[24] || 0,
      glass: st[25] || 0,
      mud: st[20] || 0
    };
    for (const part of carDef.parts) {
      offset = writeCar(dynamicData, offset, carDef, st, part, damage);
    }
  }
}

function formatTime(seconds) {
  if (!seconds || seconds <= 0) {
    return '--:--.---';
  }
  const minutes = Math.floor(seconds / 60);
  const remaining = seconds - minutes * 60;
  return `${minutes}:${remaining.toFixed(3).padStart(6, '0')}`;
}

function updateHud(now) {
  if (now - lastHud < 100) {
    return;
  }
  lastHud = now;
  const player = currentState;
  const kmh = Math.round(Math.abs(player[3]) * 3.6);
  speedElement.innerHTML = `${kmh} <small>km/h</small>`;
  rpmElement.textContent = `${Math.round(player[7])} rpm`;
  gearElement.textContent = player[8] < 0 ? 'R' : String(player[8]);
  lapElement.textContent = String(Math.max(0, player[10]));
  timeElement.textContent = formatTime(exports.lp_race_time());
  lastLapElement.textContent = formatTime(exports.lp_last_lap());
  bestLapElement.textContent = formatTime(exports.lp_best_lap());
  slipElement.textContent = player[9] > 0.05 ? `Slipstream ${Math.round(player[9] * 100)}%` : '';
  const pct = (v) => `${Math.round((v || 0) * 100)}%`;
  dmgBodyElement.textContent = pct(player[21]);
  dmgTireElement.textContent = pct(player[22]);
  dmgSuspElement.textContent = pct(player[23]);
  dmgDoorElement.textContent = pct(player[24]);
  dmgGlassElement.textContent = pct(player[25]);
  mudElement.textContent = pct(player[20]);
  graphicsElement.textContent = quality === 'high' ? 'High · WebGPU' : 'Low · WebGL2';
}

function frame(now) {
  const delta = Math.min(0.1, (now - lastFrame) / 1000);
  lastFrame = now;
  if (!paused) {
    accumulator += delta;
    let steps = 0;
    while (accumulator >= STEP && steps < 5) {
      previousState.set(currentState);
      exports.lp_step(STEP, heldMask());
      edgeMask = 0;
      copyStates(currentState);
      accumulator -= STEP;
      steps++;
    }
    if (steps === 5) {
      accumulator = 0;
    }
  } else {
    accumulator = 0;
  }
  const alpha = Math.min(1, accumulator / STEP);
  updateRenderStates(alpha);
  const player = renderStates[0];
  const roadY = player[27] || 0;
  const grade = player[28] || 0;
  cameraY += (roadY - cameraY) * Math.min(1, delta * 9);
  const yaw = player[2] + lookYaw;
  const pitch = lookPitch + player[16] * 0.5 + grade * 0.35;
  const viewPitch = cameraMode === 'third' ? Math.max(-0.55, Math.min(0.3, pitch - 0.16)) : pitch;
  const cosPitch = Math.cos(viewPitch);
  const forward = [Math.sin(yaw) * cosPitch, Math.sin(viewPitch), Math.cos(yaw) * cosPitch];
  let eye;
  let target;
  if (cameraMode === 'third') {
    target = [player[0], 0.9 + cameraY, player[1]];
    eye = [
      target[0] - forward[0] * 6.5,
      Math.max(cameraY + 0.55, target[1] - forward[1] * 6.5),
      target[2] - forward[2] * 6.5
    ];
  } else {
    eye = [player[0] + Math.sin(player[2]) * 0.15, 1.15 + roadY, player[1] + Math.cos(player[2]) * 0.15];
    target = [eye[0] + forward[0], eye[1] + forward[1], eye[2] + forward[2]];
  }
  const fov = (75 + Math.min(15, Math.abs(player[3]) * 0.18)) * Math.PI / 180;
  // Camera shake on impacts, decays with the physics flash.
  const shake = Math.min(0.4, player[26] || 0) * 0.5;
  if (shake > 0.001) {
    eye[0] += (Math.random() - 0.5) * shake;
    eye[1] += (Math.random() - 0.5) * shake * 0.6;
    eye[2] += (Math.random() - 0.5) * shake;
  }
  const aspect = Math.max(0.1, canvas.clientWidth / Math.max(1, canvas.clientHeight));
  const projection = perspective(fov, aspect, 0.1, 900);
  const view = lookAt(eye, target, [0, 1, 0]);
  const viewProj = multiply(projection, view);
  renderer.render(staticData, dynamicData, viewProj, eye, 80, 450);
  if (playerCar) {
    playerCar.update(renderStates, delta, cameraMode);
    playerCar.render(eye, target, fov, aspect, canvas.clientWidth, canvas.clientHeight);
  }
  updateHud(now);
  requestAnimationFrame(frame);
}

async function changeQuality(next) {
  if (next === 'high' && !navigator.gpu) {
    statusElement.textContent = 'WebGPU tidak tersedia di browser ini.';
    return;
  }
  const nextCanvas = canvas.cloneNode(false);
  try {
    const nextRenderer = await createRenderer(nextCanvas, next);
    const nextStatic = buildStatic(track, next, obstacles);
    const previousRenderer = renderer;
    renderer = nextRenderer;
    staticData = nextStatic;
    quality = next;
    localStorage.setItem('lowpolly-quality', quality);
    previousRenderer.dispose();
    canvas.replaceWith(nextCanvas);
    canvas = nextCanvas;
    attachPointer();
    statusElement.textContent = '';
  } catch (error) {
    statusElement.textContent = `Graphics mode gagal: ${error.message}`;
  }
}

window.addEventListener('keydown', (event) => {
  if (KEY_INPUTS[event.code]) {
    event.preventDefault();
    if (!held.has(event.code)) {
      if (event.code === 'KeyQ') {
        edgeMask |= 64;
      }
      if (event.code === 'KeyE') {
        edgeMask |= 32;
      }
    }
    held.add(event.code);
  }
  if (event.code === 'KeyR') {
    event.preventDefault();
    resetRace();
  }
  if (event.code === 'KeyP') {
    event.preventDefault();
    paused = !paused;
    statusElement.textContent = paused ? 'Paused' : '';
  }
  if (event.code === 'KeyG') {
    event.preventDefault();
    changeQuality(quality === 'low' ? 'high' : 'low');
  }
  if (event.code === 'KeyC') {
    event.preventDefault();
    toggleCamera();
  }
});

window.addEventListener('keyup', (event) => {
  held.delete(event.code);
});

window.addEventListener('blur', () => {
  held.clear();
});

graphicsElement.addEventListener('click', () => {
  changeQuality(quality === 'low' ? 'high' : 'low');
});

document.getElementById('reset').addEventListener('click', resetRace);

async function init() {
  await loadWasm();
  exports.lp_init();
  refreshViews();
  track = readTrack(trackView.slice());
  carMeshes = buildCarMeshes();
  dynamicData = dynamicCapacity(carMeshes);
  renderStates = Array.from({ length: carCount }, () => new Float32Array(STATE_FLOATS));
  currentState = new Float32Array(carCount * STATE_FLOATS);
  previousState = new Float32Array(carCount * STATE_FLOATS);
  copyStates(currentState);
  previousState.set(currentState);
  staticData = buildStatic(track, quality, obstacles);
  try {
    renderer = await createRenderer(canvas, quality);
  } catch (error) {
    if (quality !== 'high') {
      throw error;
    }
    quality = 'low';
    localStorage.setItem('lowpolly-quality', quality);
    replaceCanvas();
    renderer = await createRenderer(canvas, 'low');
    staticData = buildStatic(track, quality, obstacles);
    statusElement.textContent = `WebGPU tidak tersedia, menggunakan WebGL2: ${error.message}`;
  }
  attachPointer();
  requestAnimationFrame(frame);
}

init().catch((error) => {
  statusElement.textContent = `Gagal memulai game: ${error.message}`;
});
