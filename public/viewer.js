import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const params = new URLSearchParams(location.search);
const canvas = document.getElementById('c');
function detectSoftwareGL() {
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2') || c.getContext('webgl');
    if (!gl) return false;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    return /swiftshader|llvmpipe|software|basic render/i.test(String(name));
  } catch (e) {
    return false;
  }
}
const lowPower = detectSoftwareGL();
const renderer = new THREE.WebGLRenderer({ canvas, antialias: !lowPower });
renderer.setPixelRatio(lowPower ? 1 : Math.min(devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = !lowPower;
renderer.shadowMap.type = lowPower ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x15181e);
scene.fog = new THREE.Fog(0x15181e, 18, 44);
if (!lowPower) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.6;
}

const camera = new THREE.PerspectiveCamera(38, 1, 0.05, 120);
camera.position.set(4.6, 2.5, 5.6);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 0.82, 0.15);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.minDistance = 1.2;
controls.maxDistance = 16;
controls.maxPolarAngle = Math.PI * 0.96;
controls.update();

// lights
const hemi = new THREE.HemisphereLight(0xcfe0ff, 0x2a2622, lowPower ? 0.85 : 0.55);
scene.add(hemi);
const key = new THREE.DirectionalLight(0xffffff, lowPower ? 3.0 : 2.8);
key.position.set(5.5, 8.5, 6.5);
key.castShadow = !lowPower;
const shadowRes = lowPower ? 1024 : 2048;
key.shadow.mapSize.set(shadowRes, shadowRes);
key.shadow.camera.left = -5;
key.shadow.camera.right = 5;
key.shadow.camera.top = 5;
key.shadow.camera.bottom = -5;
key.shadow.camera.near = 1;
key.shadow.camera.far = 25;
key.shadow.bias = -0.0004;
key.shadow.normalBias = 0.02;
scene.add(key);
const fill = new THREE.DirectionalLight(0x9fb8ff, 0.9);
fill.position.set(-6, 4, -5);
scene.add(fill);
const rim = new THREE.DirectionalLight(0xffd2a6, 1.0);
rim.position.set(-4, 2.5, 7);
scene.add(rim);
const under = new THREE.PointLight(0xbfd4ff, 12, 7, 2);
under.position.set(0, -0.6, 0.2);
scene.add(under);

// floor: grid + shadow catcher
const grid = new THREE.GridHelper(24, 48, 0x3a4250, 0x242a33);
grid.position.y = 0.002;
grid.material.transparent = true;
grid.material.opacity = 0.7;
scene.add(grid);
const shadowPlane = new THREE.Mesh(
  new THREE.PlaneGeometry(24, 24),
  new THREE.ShadowMaterial({ opacity: 0.45 })
);
shadowPlane.rotation.x = -Math.PI / 2;
shadowPlane.position.y = 0.001;
shadowPlane.receiveShadow = true;
scene.add(shadowPlane);

// ---------------------------------------------------------------- state / UI
const state = {
  engineSpeed: 0.0001,   // rad/s on the crank reference (idle)
  targetThrottle: 0.15,
  drive: false,
  steer: 0,
  hoodOpen: false,
  hoodAngle: 0,
  bodyXray: false,
  engineAngle: 0,
  wheelAngle: 0,
  loadTime: 0,
  ready: false,
};

const nodes = {};
let bodyMeshes = [];
let modelRoot = null;

const ui = {
  hoodBtn: document.getElementById('hoodBtn'),
  xrayBtn: document.getElementById('xrayBtn'),
  driveBtn: document.getElementById('driveBtn'),
  throttle: document.getElementById('throttle'),
  steer: document.getElementById('steer'),
  loading: document.getElementById('loading'),
  stats: document.getElementById('stats'),
  camBtns: Array.from(document.querySelectorAll('[data-cam]')),
};

const CAMERAS = {
  hero: { pos: [4.6, 2.5, 5.6], target: [0, 0.82, 0.15], fov: 38 },
  engine: { pos: [1.35, 1.85, 2.60], target: [0.0, 0.95, 1.45], fov: 38 },
  side: { pos: [7.4, 1.45, 0.25], target: [0, 0.86, 0.0], fov: 36 },
  under: { pos: [3.1, -1.75, 3.3], target: [0.0, 0.42, 0.15], fov: 40 },
  interior: { pos: [0.0, 1.45, -0.45], target: [-0.25, 0.98, 0.62], fov: 38 },
  rear: { pos: [3.8, 2.2, -5.2], target: [0, 0.8, -0.2], fov: 38 },
};
let camTween = null;
let xrayAuto = false;
let lastRender = 0;

function setCam(name, instant = false) {
  const c = CAMERAS[name];
  if (!c) return;
  // the closed body shell blocks the interior view: turn x-ray on automatically
  if (name === 'interior' && !state.bodyXray) {
    xrayAuto = true;
    toggleXray(true);
  } else if (name !== 'interior' && xrayAuto) {
    xrayAuto = false;
    toggleXray(false);
  }
  ui.camBtns.forEach((b) => b.classList.toggle('active', b.dataset.cam === name));
  if (instant) {
    camera.position.fromArray(c.pos);
    controls.target.fromArray(c.target);
    camera.fov = c.fov;
    camera.updateProjectionMatrix();
    controls.update();
    camTween = null;
    return;
  }
  camTween = {
    t: 0,
    dur: 0.9,
    p0: camera.position.clone(),
    p1: new THREE.Vector3().fromArray(c.pos),
    t0: controls.target.clone(),
    t1: new THREE.Vector3().fromArray(c.target),
    f0: camera.fov,
    f1: c.fov,
  };
}
controls.addEventListener('start', () => { camTween = null; });

function ease(t) { return t * t * (3 - 2 * t); }

let xrayMats = [];
function toggleXray(on) {
  state.bodyXray = on;
  ui.xrayBtn.classList.toggle('active', on);
  if (!bodyMeshes.length) return;
  if (on) {
    xrayMats = [];
    for (const m of bodyMeshes) {
      if (!m.userData.origMat) {
        m.userData.origMat = m.material;
        const c = m.material.clone();
        c.transparent = true;
        c.opacity = 0.1;
        c.depthWrite = false;
        c.side = THREE.DoubleSide;
        m.material = c;
        xrayMats.push(m);
      }
    }
  } else {
    for (const m of xrayMats) {
      m.material = m.userData.origMat;
    }
    xrayMats = [];
  }
}

function toggleHood() {
  state.hoodOpen = !state.hoodOpen;
  ui.hoodBtn.classList.toggle('active', state.hoodOpen);
  ui.hoodBtn.querySelector('.label').textContent = state.hoodOpen ? 'Tutup Kap' : 'Buka Kap';
  if (state.hoodOpen) setCam('engine');
}

function toggleDrive() {
  state.drive = !state.drive;
  ui.driveBtn.classList.toggle('active', state.drive);
}

ui.hoodBtn.addEventListener('click', toggleHood);
ui.xrayBtn.addEventListener('click', () => {
  xrayAuto = false;
  toggleXray(!state.bodyXray);
});
ui.driveBtn.addEventListener('click', toggleDrive);
ui.throttle.addEventListener('input', () => {
  state.targetThrottle = parseFloat(ui.throttle.value);
});
ui.steer.addEventListener('input', () => {
  state.steer = parseFloat(ui.steer.value);
  if (Math.abs(state.steer) > 0.01 && !state.drive) {
    // steering is independent from the drivetrain
  }
});
ui.steer.addEventListener('dblclick', () => {
  ui.steer.value = '0';
  state.steer = 0;
});
ui.camBtns.forEach((b) => b.addEventListener('click', () => setCam(b.dataset.cam)));

// --------------------------------------------------------------- model load
const modelUrl = params.get('model') || './rally_car_detailed.glb';
const qx = new THREE.Quaternion();
const AX = new THREE.Vector3(1, 0, 0);
const AY = new THREE.Vector3(0, 1, 0);
const AZ = new THREE.Vector3(0, 0, 1);

const loader = new GLTFLoader();
loader.load(
  modelUrl,
  (gltf) => {
    modelRoot = gltf.scene;
    scene.add(gltf.scene);
    let meshes = 0;
    let triangles = 0;
    gltf.scene.traverse((o) => {
      if (o.isMesh) {
        meshes += 1;
        o.castShadow = true;
        o.receiveShadow = true;
        const g = o.geometry;
        triangles += g.index ? g.index.count / 3 : (g.attributes.position ? g.attributes.position.count / 3 : 0);
        if (o.material) {
          o.material.envMapIntensity = 0.9;
          if (o.material.transparent) {
            o.material.depthWrite = false;
            o.renderOrder = 2;
          }
        }
      }
      if (o.name) nodes[o.name] = o;
    });
    const bodyNode = nodes['Body'];
    if (bodyNode) bodyNode.traverse((o) => { if (o.isMesh) bodyMeshes.push(o); });

    window.__names = Object.keys(nodes);
    window.__gltf = gltf;
    window.__nodes = nodes;
    window.__state = state;
    ui.stats.textContent = `${Object.keys(nodes).length} node · ${Math.round(triangles).toLocaleString('id-ID')} segitiga · animasi glTF: ${gltf.animations.map((a) => a.name).join(', ')}`;
    ui.loading.classList.add('hidden');
    setTimeout(() => { ui.loading.style.display = 'none'; }, 450);
    state.ready = true;
    const cam = params.get('cam');
    if (cam) {
      camera.position.fromArray(cam.split(',').map(Number));
      controls.target.fromArray((params.get('target') || '0,0.8,0').split(',').map(Number));
      controls.update();
    } else {
      setCam('hero', true);
    }
    if (params.get('hood') === '1') {
      state.hoodOpen = true;
      state.hoodAngle = -THREE.MathUtils.degToRad(68);
      ui.hoodBtn.classList.add('active');
      ui.hoodBtn.querySelector('.label').textContent = 'Tutup Kap';
    }
    if (params.get('xray') === '1') toggleXray(true);
    if (params.get('steer')) {
      const v = parseFloat(params.get('steer')) || 0;
      ui.steer.value = String(v);
      state.steer = v;
    }
    window.__ready = true;
  },
  undefined,
  (err) => {
    ui.loading.textContent = 'Gagal memuat model: ' + modelUrl;
    console.error(err);
  }
);

// ---------------------------------------------------------------- animation
function damp(cur, target, lambda, dt) {
  return target + (cur - target) * Math.exp(-lambda * dt);
}

const HOOD_OPEN = -THREE.MathUtils.degToRad(68);
let last = performance.now();
let elapsed = 0;

function animate(now) {
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;
  elapsed += dt;

  if (state.ready) {
    // throttle -> engine speed (smooth)
    state.engineSpeed = damp(state.engineSpeed, 0.12 + state.targetThrottle * 1.0, 3.5, dt);
    const eAng = state.engineAngle + dt * state.engineSpeed * 2.4;
    state.engineAngle = eAng;

    // hood
    state.hoodAngle = damp(state.hoodAngle, state.hoodOpen ? HOOD_OPEN : 0, 5.0, dt);
    if (nodes.Hood) nodes.Hood.quaternion.setFromAxisAngle(AX, state.hoodAngle);

    // engine pulleys & cam gears (relative speeds: crank 2, cams 1, alt 3, water pump 2)
    const setSpin = (name, axis, mult, angle) => {
      const n = nodes[name];
      if (n) n.quaternion.setFromAxisAngle(axis, angle * mult);
    };
    setSpin('CrankPulley', AX, 1.0, eAng);
    setSpin('CamGear_Intake', AX, 0.5, eAng);
    setSpin('CamGear_Exhaust', AX, 0.5, eAng);
    setSpin('AlternatorPulley', AX, 1.5, eAng);
    setSpin('WaterPumpPulley', AX, 1.0, eAng);
    setSpin('PropShaft', AZ, 0.0, 0);

    // drivetrain rotation when driving
    const thrust = state.drive ? state.targetThrottle : 0;
    const wheelRate = state.drive ? (0.6 + 2.6 * state.targetThrottle) : 0;
    if (state.drive) state.wheelAngle += dt * wheelRate * 2.4;
    const wAng = state.wheelAngle;

    for (const t of ['FL', 'FR', 'RL', 'RR']) {
      setSpin('Wheel_' + t, AX, 1.0, wAng);
      setSpin('HalfShaft_' + t, AX, 1.0, wAng);
    }
    if (nodes.PropShaft) nodes.PropShaft.quaternion.setFromAxisAngle(AZ, wAng);

    // subtle engine shake at idle/running
    if (nodes.Engine) {
      const amp = 0.0012 + state.targetThrottle * 0.0022;
      nodes.Engine.position.y = Math.sin(elapsed * 46) * amp;
      nodes.Engine.position.x = Math.sin(elapsed * 31) * amp * 0.4;
    }

    // steering: front wheel mounts + steering wheel
    const steerAngle = THREE.MathUtils.degToRad(24) * state.steer * -1;
    for (const m of ['WheelMount_FL', 'WheelMount_FR']) {
      if (nodes[m]) nodes[m].quaternion.setFromAxisAngle(AY, steerAngle);
    }
    if (nodes.SteeringWheel) {
      nodes.SteeringWheel.quaternion.setFromAxisAngle(AZ, -steerAngle * 4.5);
    }

    // camera tween
    if (camTween) {
      camTween.t += dt / camTween.dur;
      const k = ease(Math.min(camTween.t, 1));
      camera.position.lerpVectors(camTween.p0, camTween.p1, k);
      controls.target.lerpVectors(camTween.t0, camTween.t1, k);
      camera.fov = camTween.f0 + (camTween.f1 - camTween.f0) * k;
      camera.updateProjectionMatrix();
      if (camTween.t >= 1) camTween = null;
    }
  }

  controls.update();
  resize();
  if (!document.hidden && now - lastRender >= (lowPower ? 100 : 0)) {
    lastRender = now;
    renderer.render(scene, camera);
  }
  requestAnimationFrame(animate);
}

function resize() {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (!w || !h) return;
  if (canvas.width !== Math.round(w * renderer.getPixelRatio()) || canvas.height !== Math.round(h * renderer.getPixelRatio())) {
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
}
window.addEventListener('resize', resize);

requestAnimationFrame(animate);

window.__scene = scene;
window.__camera = camera;
window.__controls = controls;
window.__renderer = renderer;
window.__setCam = setCam;
window.__toggleHood = toggleHood;
window.__toggleXray = toggleXray;
