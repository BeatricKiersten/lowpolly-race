import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const SCALE = 0.84;
const WHEEL_NAMES = ['FL', 'FR', 'RL', 'RR'];
const AX = new THREE.Vector3(1, 0, 0);
const AY = new THREE.Vector3(0, 1, 0);
const AZ = new THREE.Vector3(0, 0, 1);

function detectSoftwareGL() {
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2') || c.getContext('webgl');
    if (!gl) return false;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    return /swiftshader|llvmpipe|software|basic render/i.test(String(name));
  } catch (error) {
    return false;
  }
}

// Draws the detailed rally car (the same GLB as the garage viewer) on a
// transparent canvas layered above the game canvas, using the game's camera.
export function createPlayerCar(canvas) {
  const software = detectSoftwareGL();
  const renderer = new THREE.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: !software,
    powerPreference: 'high-performance'
  });
  renderer.setClearColor(0x000000, 0);
  renderer.setPixelRatio(software ? 0.75 : Math.min(devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(75, 1, 0.1, 600);
  scene.add(new THREE.HemisphereLight(0xcfe0ff, 0x3a3530, software ? 1.1 : 0.9));
  const sun = new THREE.DirectionalLight(0xfff4e0, software ? 2.8 : 2.5);
  sun.position.set(-4.5, 8.2, 3.8);
  scene.add(sun);
  const fill = new THREE.DirectionalLight(0x9fb8ff, 0.7);
  fill.position.set(5, 3, -6);
  scene.add(fill);
  const rim = new THREE.DirectionalLight(0xffd2a6, 0.8);
  rim.position.set(4, 2.5, 7);
  scene.add(rim);

  const root = new THREE.Group();
  const body = new THREE.Group();
  body.rotation.order = 'XYZ';
  root.add(body);
  scene.add(root);

  let nodes = {};
  let engineBase = null;
  let ready = false;
  let wheelAngle = 0;
  let engineAngle = 0;
  let shakeTime = 0;

  const setSpin = (name, axis, angle) => {
    const node = nodes[name];
    if (node) node.quaternion.setFromAxisAngle(axis, angle);
  };

  new GLTFLoader().load(
    './rally_car_detailed.glb',
    (gltf) => {
      const model = gltf.scene;
      model.scale.setScalar(SCALE);
      model.traverse((object) => {
        if (object.isMesh) object.frustumCulled = false;
        if (object.name) nodes[object.name] = object;
      });
      body.add(model);
      const box = new THREE.Box3().setFromObject(model);
      model.position.y += 0.02 - box.min.y;
      engineBase = nodes.Engine ? nodes.Engine.position.clone() : null;
      ready = true;
    },
    undefined,
    (error) => {
      console.error('Gagal memuat model mobil detail:', error);
    }
  );

  function update(state, dt, visible) {
    root.visible = ready && visible;
    if (!ready || !visible) return;

    shakeTime += dt;
    const lift = ((state[19] ?? 0.5) - 0.5) * 0.10;
    root.position.set(state[0], lift, state[1]);
    root.rotation.y = state[2] || 0;
    body.rotation.x = state[16] || 0;
    body.rotation.z = state[17] || 0;

    // S_WHEEL is wheel angular velocity in rad/s.
    wheelAngle += (state[6] || 0) * dt;
    const rpm = Math.max(700, state[7] || 900);
    engineAngle += dt * (1.2 + rpm * 0.004);

    setSpin('CrankPulley', AX, engineAngle);
    setSpin('CamGear_Intake', AX, engineAngle * 0.5);
    setSpin('CamGear_Exhaust', AX, engineAngle * 0.5);
    setSpin('AlternatorPulley', AX, engineAngle * 1.5);
    setSpin('WaterPumpPulley', AX, engineAngle);
    setSpin('PropShaft', AZ, wheelAngle);
    for (const corner of WHEEL_NAMES) {
      setSpin('Wheel_' + corner, AX, wheelAngle);
      setSpin('HalfShaft_' + corner, AX, wheelAngle);
    }

    if (nodes.Engine && engineBase) {
      const amp = 0.001 + (state[14] || 0) * 0.0022;
      nodes.Engine.position.set(
        engineBase.x + Math.sin(shakeTime * 31) * amp * 0.4,
        engineBase.y + Math.sin(shakeTime * 46) * amp,
        engineBase.z
      );
    }

    // S_STEER is the road wheel angle in radians; positive turns left (+x).
    const steer = state[13] || 0;
    for (const mount of ['WheelMount_FL', 'WheelMount_FR']) {
      const node = nodes[mount];
      if (node) node.quaternion.setFromAxisAngle(AY, steer);
    }
    setSpin('SteeringWheel', AZ, -steer * 4.5);
  }

  function render(eye, target, fov, aspect, width, height) {
    const pixelRatio = renderer.getPixelRatio();
    if (canvas.width !== Math.round(width * pixelRatio) ||
        canvas.height !== Math.round(height * pixelRatio)) {
      renderer.setSize(width, height, false);
    }
    camera.fov = fov * 180 / Math.PI;
    camera.aspect = aspect;
    camera.position.set(eye[0], eye[1], eye[2]);
    camera.lookAt(target[0], target[1], target[2]);
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
  }

  return {
    get ready() {
      return ready;
    },
    update,
    render
  };
}
