import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const base64 = readFileSync(new URL('../public/lowpoly_race.wasm.base64', import.meta.url), 'utf8').trim();
const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));

async function createSimulation() {
  const { instance } = await WebAssembly.instantiate(bytes, {});
  const exports = instance.exports;
  exports.lp_init();
  const memory = new Float32Array(exports.memory.buffer, exports.lp_state_ptr(), exports.lp_car_count() * exports.lp_state_stride());
  const stride = exports.lp_state_stride();
  const fields = 30;
  const read = () => {
    const states = [];
    for (let car = 0; car < exports.lp_car_count(); car++) {
      states.push(Array.from(memory.slice(car * stride, car * stride + fields)));
    }
    return states;
  };
  return { exports, read };
}

test('exports track and seven cars', async () => {
  const { exports } = await createSimulation();
  assert.equal(exports.lp_car_count(), 7);
  assert.equal(exports.lp_track_count(), 256);
  assert.equal(exports.lp_track_stride(), 8);
  assert.ok(exports.lp_track_length() > 500);
});

test('throttle accelerates the player', async () => {
  const { exports, read } = await createSimulation();
  for (let i = 0; i < 180; i++) {
    exports.lp_step(1 / 60, 1);
  }
  assert.ok(read()[0][3] > 10);
});

test('steering input turns in the requested direction', async () => {
  const right = await createSimulation();
  const left = await createSimulation();
  const rightYaw = right.read()[0][2];
  const leftYaw = left.read()[0][2];
  for (let i = 0; i < 60; i++) {
    right.exports.lp_step(1 / 60, 1 | 8);
    left.exports.lp_step(1 / 60, 1 | 4);
  }
  assert.ok(right.read()[0][2] < rightYaw);
  assert.ok(left.read()[0][2] > leftYaw);
});

test('player transmission remains manual at high rpm', async () => {
  const { exports, read } = await createSimulation();
  for (let i = 0; i < 300; i++) {
    exports.lp_step(1 / 60, 1);
  }
  const player = read()[0];
  assert.equal(player[8], 1);
  assert.ok(player[7] > 6000);
});

test('reset restores initial state', async () => {
  const { exports, read } = await createSimulation();
  for (let i = 0; i < 60; i++) {
    exports.lp_step(1 / 60, 1);
  }
  exports.lp_reset();
  assert.equal(read()[0][3], 0);
  assert.equal(read()[0][8], 1);
});

test('AI cars stay on track and complete a lap', async () => {
  const { exports, read } = await createSimulation();
  for (let i = 0; i < 3600; i++) {
    exports.lp_step(1 / 60, 0);
  }
  const states = read();
  for (let car = 1; car < states.length; car++) {
    assert.equal(states[car][12], 0);
    assert.ok(states[car][10] >= 1);
  }
});

test('wasm simulation is deterministic', async () => {
  const first = await createSimulation();
  const second = await createSimulation();
  for (let i = 0; i < 120; i++) {
    first.exports.lp_step(1 / 60, 1 | 8);
    second.exports.lp_step(1 / 60, 1 | 8);
  }
  assert.deepEqual(first.read(), second.read());
});
