import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const SCALE = 0.84;
const AXLE_PIVOT = 0.40;
const WHEEL_NAMES = ['FL', 'FR', 'RL', 'RR'];
const AX = new THREE.Vector3(1, 0, 0);
const AY = new THREE.Vector3(0, 1, 0);
const AZ = new THREE.Vector3(0, 0, 1);

// Linear RGB body paints for car 1..6 (car 0 keeps the model's Rally Red).
const BODY_PAINTS = [
  null,
  [0.055, 0.16, 0.58],
  [0.86, 0.62, 0.05],
  [0.06, 0.34, 0.12],
  [0.86, 0.87, 0.89],
  [0.88, 0.30, 0.05],
  [0.34, 0.12, 0.58]
];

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

// Draws the detailed rally car fleet (the same GLB as the garage viewer) on a
// transparent canvas layered above the game canvas, using the game's camera.
// Heavy devices get every car in the detailed model; software GL only the
// player's, leaving the rivals to the light procedural meshes.
export function createCarFleet(canvas, totalCars = 7) {
  const software = detectSoftwareGL();
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  const detailedCount = software || coarse ? 1 : Math.min(totalCars, BODY_PAINTS.length);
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
  const camera = new THREE.PerspectiveCamera(75, 1, 0.1, 700);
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

  const instances = [];
  let ready = false;

  const buildInstance = (gltfScene, paint) => {
    const model = gltfScene;
    model.scale.setScalar(SCALE);
    const nodes = {};
    model.traverse((object) => {
      if (object.isMesh) {
        object.frustumCulled = false;
        if (paint && object.material && object.material.name === 'Rally Red') {
          object.material = object.material.clone();
          object.material.color.setRGB(paint[0], paint[1], paint[2]);
        }
      }
      if (object.name) nodes[object.name] = object;
    });
    const root = new THREE.Group();
    const pivot = new THREE.Group();
    pivot.position.y = AXLE_PIVOT;
    root.add(pivot);
    model.position.y = -AXLE_PIVOT;
    pivot.add(model);
    const box = new THREE.Box3().setFromObject(model);
    model.position.y += 0.02 - box.min.y;
    scene.add(root);
    root.visible = false;
    return {
      root,
      pivot,
      nodes,
      engineBase: nodes.Engine ? nodes.Engine.position.clone() : null,
      wheelAngle: 0,
      engineAngle: 0,
      shakeTime: 0
    };
  };

  new GLTFLoader().load(
    './rally_car_detailed.glb',
    (gltf) => {
      const source = gltf.scene;
      for (let i = 0; i < detailedCount; i++) {
        const model = i === 0 ? source : source.clone(true);
        instances.push(buildInstance(model, BODY_PAINTS[i]));
      }
      ready = true;
    },
    undefined,
    (error) => {
      console.error('Gagal memuat model mobil detail:', error);
    }
  );

  const setSpin = (nodes, name, axis, angle) => {
    const node = nodes[name];
    if (node) node.quaternion.setFromAxisAngle(axis, angle);
  };

  function updateState(car, state, dt, visible) {
    car.root.visible = visible;
    if (!visible) return;
    const { nodes } = car;
    car.shakeTime += dt;
    const lift = ((state[19] ?? 0.5) - 0.5) * 0.10;
    const roadY = state[27] || 0;
    const grade = state[28] || 0;
    car.root.position.set(state[0], roadY + lift, state[1]);
    car.root.rotation.y = state[2] || 0;
    // Pitch: body dive (S_PITCH, positive = nose down) minus uphill grade.
    car.pivot.rotation.x = (state[16] || 0) - grade;
    car.pivot.rotation.z = state[17] || 0;

    // S_WHEEL is wheel angular velocity in rad/s.
    car.wheelAngle += (state[6] || 0) * dt;
    const rpm = Math.max(700, state[7] || 900);
    car.engineAngle += dt * (1.2 + rpm * 0.004);

    setSpin(nodes, 'CrankPulley', AX, car.engineAngle);
    setSpin(nodes, 'CamGear_Intake', AX, car.engineAngle * 0.5);
    setSpin(nodes, 'CamGear_Exhaust', AX, car.engineAngle * 0.5);
    setSpin(nodes, 'AlternatorPulley', AX, car.engineAngle * 1.5);
    setSpin(nodes, 'WaterPumpPulley', AX, car.engineAngle);
    setSpin(nodes, 'PropShaft', AZ, car.wheelAngle);
    for (const corner of WHEEL_NAMES) {
      setSpin(nodes, 'Wheel_' + corner, AX, car.wheelAngle);
      setSpin(nodes, 'HalfShaft_' + corner, AX, car.wheelAngle);
    }

    if (nodes.Engine && car.engineBase) {
      const amp = 0.001 + (state[14] || 0) * 0.0022;
      nodes.Engine.position.set(
        car.engineBase.x + Math.sin(car.shakeTime * 31) * amp * 0.4,
        car.engineBase.y + Math.sin(car.shakeTime * 46) * amp,
        car.engineBase.z
      );
    }

    // S_STEER is the road wheel angle in radians; positive turns left (+x).
    const steer = state[13] || 0;
    for (const mount of ['WheelMount_FL', 'WheelMount_FR']) {
      const node = nodes[mount];
      if (node) node.quaternion.setFromAxisAngle(AY, steer);
    }
    setSpin(nodes, 'SteeringWheel', AZ, -steer * 4.5);
  }

  function update(states, dt, cameraMode) {
    if (!ready) return;
    for (let i = 0; i < instances.length; i++) {
      const visible = !(i === 0 && cameraMode !== 'third');
      updateState(instances[i], states[i], dt, visible);
    }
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
    get detailedCount() {
      return detailedCount;
    },
    update,
    render
  };
}
