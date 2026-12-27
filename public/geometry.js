const STRIDE = 9;

class MeshBuilder {
  constructor() {
    this.data = [];
  }

  vertex(point, normal, color) {
    this.data.push(
      point[0], point[1], point[2],
      normal[0], normal[1], normal[2],
      color[0], color[1], color[2]
    );
  }

  triangle(a, b, c, color) {
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const vx = c[0] - a[0];
    const vy = c[1] - a[1];
    const vz = c[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const length = Math.hypot(nx, ny, nz) || 1;
    nx /= length;
    ny /= length;
    nz /= length;
    const normal = [nx, ny, nz];
    this.vertex(a, normal, color);
    this.vertex(b, normal, color);
    this.vertex(c, normal, color);
  }

  quad(a, b, c, d, color) {
    this.triangle(a, c, b, color);
    this.triangle(a, d, c, color);
  }

  box(cx, cy, cz, sx, sy, sz, color) {
    const x0 = cx - sx / 2;
    const x1 = cx + sx / 2;
    const y0 = cy - sy / 2;
    const y1 = cy + sy / 2;
    const z0 = cz - sz / 2;
    const z1 = cz + sz / 2;
    const p = [
      [x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
      [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]
    ];
    this.quad(p[0], p[3], p[2], p[1], color);
    this.quad(p[4], p[5], p[6], p[7], color);
    this.quad(p[0], p[4], p[7], p[3], color);
    this.quad(p[1], p[2], p[6], p[5], color);
    this.quad(p[0], p[1], p[5], p[4], color);
    this.quad(p[3], p[7], p[6], p[2], color);
  }

  cylinderX(cx, cy, cz, radius, width, sides, color) {
    const x0 = cx - width / 2;
    const x1 = cx + width / 2;
    for (let i = 0; i < sides; i++) {
      const a0 = i / sides * Math.PI * 2;
      const a1 = (i + 1) / sides * Math.PI * 2;
      const p0 = [x0, cy + Math.cos(a0) * radius, cz + Math.sin(a0) * radius];
      const p1 = [x1, cy + Math.cos(a0) * radius, cz + Math.sin(a0) * radius];
      const p2 = [x1, cy + Math.cos(a1) * radius, cz + Math.sin(a1) * radius];
      const p3 = [x0, cy + Math.cos(a1) * radius, cz + Math.sin(a1) * radius];
      this.quad(p0, p1, p2, p3, color);
      this.triangle([x0, cy, cz], p3, p0, color);
      this.triangle([x1, cy, cz], p1, p2, color);
    }
  }

  cone(cx, baseY, cz, radius, height, sides, color) {
    const center = [cx, baseY, cz];
    const tip = [cx, baseY + height, cz];
    for (let i = 0; i < sides; i++) {
      const a0 = i / sides * Math.PI * 2;
      const a1 = (i + 1) / sides * Math.PI * 2;
      const p0 = [cx + Math.cos(a0) * radius, baseY, cz + Math.sin(a0) * radius];
      const p1 = [cx + Math.cos(a1) * radius, baseY, cz + Math.sin(a1) * radius];
      this.triangle(p0, p1, tip, color);
      this.triangle(center, p1, p0, color);
    }
  }

  finish() {
    return new Float32Array(this.data);
  }
}

export function readTrack(data) {
  const track = [];
  for (let i = 0; i < data.length / 7; i++) {
    const offset = i * 7;
    track.push({
      x: data[offset],
      z: data[offset + 1],
      tx: data[offset + 2],
      tz: data[offset + 3],
      nx: data[offset + 4],
      nz: data[offset + 5],
      s: data[offset + 6]
    });
  }
  return track;
}

export function buildStatic(track, quality) {
  const mesh = new MeshBuilder();
  const half = 7;
  let seed = 20240613;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  // Patchy muddy ground with darker wet zones.
  for (let gx = -10; gx < 10; gx++) {
    for (let gz = -10; gz < 10; gz++) {
      const cx = gx * 50 + 25;
      const cz = gz * 50 + 25;
      const wet = random();
      const g = [0.26 - wet * 0.07, 0.21 - wet * 0.05, 0.12 - wet * 0.03];
      mesh.quad(
        [cx - 25, -0.08, cz - 25],
        [cx + 25, -0.08, cz - 25],
        [cx + 25, -0.08, cz + 25],
        [cx - 25, -0.08, cz + 25],
        g
      );
    }
  }
  for (let i = 0; i < track.length; i++) {
    const current = track[i];
    const next = track[(i + 1) % track.length];
    const li = [current.x - current.nx * half, 0, current.z - current.nz * half];
    const ri = [current.x + current.nx * half, 0, current.z + current.nz * half];
    const lj = [next.x - next.nx * half, 0, next.z - next.nz * half];
    const rj = [next.x + next.nx * half, 0, next.z + next.nz * half];
    // Wet dirt rally road with ruts: alternating shades.
    const road = i % 2 === 0 ? [0.24, 0.20, 0.15] : [0.27, 0.22, 0.16];
    mesh.quad(li, ri, rj, lj, road);
    const curbColor = Math.floor(i / 4) % 2 === 0 ? [0.62, 0.42, 0.22] : [0.55, 0.50, 0.44];
    const loi = [current.x - current.nx * (half + 0.65), 0.035, current.z - current.nz * (half + 0.65)];
    const roi = [current.x + current.nx * (half + 0.65), 0.035, current.z + current.nz * (half + 0.65)];
    const loj = [next.x - next.nx * (half + 0.65), 0.035, next.z - next.nz * (half + 0.65)];
    const roj = [next.x + next.nx * (half + 0.65), 0.035, next.z + next.nz * (half + 0.65)];
    mesh.quad(loi, li, lj, loj, curbColor);
    mesh.quad(ri, roi, roj, rj, curbColor);
    // Mud puddles near the edges.
    if (random() < 0.35) {
      const side = random() < 0.5 ? -1 : 1;
      const offset = half * (0.3 + random() * 0.55) * side;
      const cx = current.x + current.nx * offset;
      const cz = current.z + current.nz * offset;
      const rx = current.tx * 1.6;
      const rz = current.tz * 1.6;
      const wx = current.nx * (0.5 + random() * 0.8);
      const wz = current.nz * (0.5 + random() * 0.8);
      const puddle = 0.10 + random() * 0.04;
      mesh.quad(
        [cx - rx - wx, puddle, cz - rz - wz],
        [cx + rx - wx, puddle, cz + rz - wz],
        [cx + rx + wx, puddle, cz + rz + wz],
        [cx - rx + wx, puddle, cz - rz + wz],
        [0.15, 0.11, 0.07]
      );
    }
  }
  const start = track[0];
  for (let i = 0; i < 8; i++) {
    const a = -half + i * half * 2 / 8;
    const b = -half + (i + 1) * half * 2 / 8;
    const color = i % 2 === 0 ? [0.78, 0.74, 0.62] : [0.12, 0.10, 0.09];
    const p0 = [start.x + start.nx * a - start.tx * 0.6, 0.05, start.z + start.nz * a - start.tz * 0.6];
    const p1 = [start.x + start.nx * b - start.tx * 0.6, 0.05, start.z + start.nz * b - start.tz * 0.6];
    const p2 = [start.x + start.nx * b + start.tx * 0.6, 0.05, start.z + start.nz * b + start.tz * 0.6];
    const p3 = [start.x + start.nx * a + start.tx * 0.6, 0.05, start.z + start.nz * a + start.tz * 0.6];
    mesh.quad(p0, p1, p2, p3, color);
  }
  const treeCount = quality === 'high' ? 120 : 70;
  for (let i = 0; i < treeCount; i++) {
    const sample = track[Math.floor(i * track.length / treeCount) % track.length];
    const side = i % 2 === 0 ? 1 : -1;
    const offset = half + 5 + random() * 18;
    const x = sample.x + sample.nx * side * offset;
    const z = sample.z + sample.nz * side * offset;
    const scale = 0.8 + random() * 0.8;
    mesh.box(x, 1.2 * scale, z, 0.5 * scale, 2.4 * scale, 0.5 * scale, [0.28, 0.17, 0.08]);
    mesh.cone(x, 2.0 * scale, z, 2.0 * scale, 4.5 * scale, 6, i % 3 === 0 ? [0.14, 0.30, 0.16] : [0.18, 0.36, 0.18]);
  }
  return mesh.finish();
}

// Rally hatchback split into separate damageable parts: body, cabin glass,
// doors and wheels, so each can be tinted/displaced as it takes damage.
// Low-poly Group-B style: boxy cabin, flared arches, roof spoiler, hood
// light pod, hood scoop, mud flaps and a big front splitter. Front = +z.
export function buildCarMeshes() {
  const colors = [
    [0.90, 0.20, 0.15],
    [0.20, 0.45, 0.90],
    [0.95, 0.75, 0.15],
    [0.35, 0.80, 0.35]
  ];
  const dark = [0.07, 0.07, 0.08];
  const trim = [0.12, 0.12, 0.13];
  const carbon = [0.035, 0.045, 0.052];
  const glassColor = [0.20, 0.34, 0.46];
  const lamp = [1.00, 0.94, 0.68];
  const led = [0.92, 0.97, 1.00];
  return colors.map((color) => {
    const body = new MeshBuilder();
    // Sculpted lower shell and chamfered rally silhouette.
    body.box(0, 0.48, 0.05, 1.92, 0.42, 3.82, color);
    body.box(0, 0.72, 0.08, 1.82, 0.18, 3.58, color);
    body.box(0, 0.64, 1.42, 1.78, 0.18, 1.18, color);
    body.box(0, 0.64, -1.38, 1.76, 0.18, 1.00, color);

    // Cabin and roof structure.
    const sx = 0.86;
    const winBase = 0.74;
    const roofY = 1.38;
    const aZ = 1.04, bZ = 0.30, cZ = -0.70, dZ = -1.46;
    for (const side of [-1, 1]) {
      const x = side * sx;
      body.quad(
        [x, winBase, aZ], [x, winBase, dZ], [x, roofY, cZ], [x, roofY, bZ],
        color
      );
      body.box(x, 1.00, bZ + 0.34, 0.055, 0.50, 0.06, carbon);
      body.box(x, 1.00, cZ - 0.34, 0.055, 0.50, 0.06, carbon);
      body.box(x * 0.98, 1.12, -0.20, 0.055, 0.56, 0.06, carbon);
    }
    body.quad(
      [-sx, roofY, bZ], [sx, roofY, bZ], [sx, roofY, cZ], [-sx, roofY, cZ],
      [0.78, 0.80, 0.82]
    );
    body.box(0, 1.44, -0.20, 1.62, 0.09, 1.16, color);
    body.box(0, 1.49, -0.20, 1.46, 0.035, 0.95, [0.68, 0.70, 0.72]);

    // Hood creases, vents and latch.
    body.box(-0.38, 0.83, 1.15, 0.025, 0.028, 1.22, [0.68, 0.16, 0.12]);
    body.box(0.38, 0.83, 1.15, 0.025, 0.028, 1.22, [0.68, 0.16, 0.12]);
    body.box(0, 0.84, 0.58, 0.48, 0.09, 0.68, carbon);
    body.box(0, 0.90, 0.58, 0.34, 0.03, 0.48, trim);
    body.box(0, 0.76, 1.72, 0.18, 0.025, 0.12, dark);

    // Nose and front aero.
    body.box(0, 0.56, 1.86, 1.74, 0.34, 0.18, trim);
    body.box(0, 0.38, 1.98, 1.92, 0.16, 0.24, carbon);
    body.box(0, 0.29, 2.06, 1.98, 0.10, 0.30, carbon);
    body.box(0, 0.56, 1.99, 0.82, 0.15, 0.08, dark);
    for (const x of [-0.58, 0.58]) {
      body.box(x, 0.58, 2.01, 0.34, 0.22, 0.10, trim);
    }

    // Headlights and rally pod.
    body.box(-0.52, 0.78, 1.91, 0.38, 0.13, 0.10, led);
    body.box(0.52, 0.78, 1.91, 0.38, 0.13, 0.10, led);
    body.box(0, 0.94, 1.96, 1.36, 0.12, 0.14, carbon);
    for (const x of [-0.48, -0.16, 0.16, 0.48]) {
      body.cylinderX(x, 0.95, 2.04, 0.105, 0.09, 12, lamp);
    }
    body.box(0, 1.03, 1.98, 1.12, 0.035, 0.07, trim);

    // Rear hatch, diffuser, spoiler and tail lamps.
    body.box(0, 0.53, -1.82, 1.72, 0.28, 0.18, trim);
    body.box(0, 0.35, -1.96, 1.92, 0.14, 0.22, carbon);
    body.box(0, 0.26, -2.03, 1.74, 0.08, 0.18, carbon);
    body.box(-0.58, 0.70, -1.91, 0.38, 0.16, 0.08, [0.78, 0.06, 0.05]);
    body.box(0.58, 0.70, -1.91, 0.38, 0.16, 0.08, [0.78, 0.06, 0.05]);
    body.box(0, 1.42, -1.43, 1.82, 0.08, 0.38, carbon);
    body.box(-0.62, 1.31, -1.43, 0.07, 0.22, 0.12, carbon);
    body.box(0.62, 1.31, -1.43, 0.07, 0.22, 0.12, carbon);

    // Mirrors, side skirts and flared arches.
    body.quad(
      [-sx, winBase, aZ], [sx, winBase, aZ], [sx, winBase, 1.92], [-sx, winBase, 1.92], color);
    body.box(-0.90, 0.30, 0.05, 0.11, 0.15, 2.76, carbon);
    body.box(0.90, 0.30, 0.05, 0.11, 0.15, 2.76, carbon);
    for (const zPos of [1.35, -1.35]) {
      body.box(-0.94, 0.64, zPos, 0.18, 0.42, 1.12, color);
      body.box(0.94, 0.64, zPos, 0.18, 0.42, 1.12, color);
      body.box(-1.04, 0.34, zPos, 0.08, 0.34, 0.90, carbon);
      body.box(1.04, 0.34, zPos, 0.08, 0.34, 0.90, carbon);
    }
    for (const side of [-1, 1]) {
      body.box(side * 1.02, 1.02, 0.52, 0.10, 0.12, 0.34, carbon);
      body.box(side * 1.12, 1.05, 0.52, 0.24, 0.10, 0.17, trim);
      body.box(side * 1.26, 1.05, 0.52, 0.08, 0.14, 0.26, dark);
    }

    const glass = new MeshBuilder();
    glass.quad(
      [-sx + 0.03, winBase + 0.02, aZ], [sx - 0.03, winBase + 0.02, aZ],
      [sx - 0.03, roofY - 0.02, bZ], [-sx + 0.03, roofY - 0.02, bZ],
      glassColor
    );
    glass.quad(
      [sx - 0.03, winBase + 0.02, dZ], [-sx + 0.03, winBase + 0.02, dZ],
      [-sx + 0.03, roofY - 0.02, cZ], [sx - 0.03, roofY - 0.02, cZ],
      glassColor
    );
    for (const side of [-1, 1]) {
      const x = side * (sx + 0.02);
      glass.quad(
        [x, winBase + 0.02, aZ - 0.06], [x, winBase + 0.02, dZ + 0.06],
        [x, roofY - 0.02, cZ + 0.06], [x, roofY - 0.02, bZ + 0.06],
        glassColor
      );
      glass.box(side * (sx + 0.055), 1.02, 0.20, 0.025, 0.05, 1.62, carbon);
      glass.box(side * (sx + 0.055), 1.02, -0.25, 0.025, 0.55, 0.025, carbon);
    }

    const doors = new MeshBuilder();
    for (const side of [-1, 1]) {
      const x = side * 0.92;
      doors.box(x, 0.58, 0.48, 0.12, 0.50, 1.28, color);
      doors.box(x, 0.68, 0.20, 0.07, 0.06, 0.24, trim);
      doors.box(x, 0.58, -0.62, 0.12, 0.48, 0.78, color);
      doors.box(x, 0.88, 0.05, 0.08, 0.045, 0.90, [0.72, 0.72, 0.68]);
      for (const zPos of [1.35, -1.35]) {
        doors.box(side * 0.96, 0.29, zPos, 0.16, 0.26, 0.18, dark);
      }
    }

    const wheels = new MeshBuilder();
    const tire = [0.055, 0.055, 0.060];
    const rim = [0.46, 0.49, 0.52];
    const brake = [0.58, 0.12, 0.08];
    for (const zPos of [1.35, -1.35]) {
      for (const side of [-1, 1]) {
        const x = side * 1.00;
        wheels.cylinderX(x, 0.36, zPos, 0.43, 0.34, 16, tire);
        wheels.cylinderX(x + side * 0.18, 0.36, zPos, 0.25, 0.035, 12, rim);
        wheels.cylinderX(x + side * 0.20, 0.36, zPos, 0.11, 0.045, 10, brake);
        for (let spoke = 0; spoke < 5; spoke++) {
          const angle = spoke * Math.PI * 2 / 5;
          const cy = 0.36 + Math.cos(angle) * 0.16;
          const cz = zPos + Math.sin(angle) * 0.16;
          wheels.box(x + side * 0.225, cy, cz, 0.025, 0.045, 0.22, dark);
        }
      }
    }
    return {
      color,
      parts: [
        { mesh: body.finish(), kind: 'body' },
        { mesh: glass.finish(), kind: 'glass' },
        { mesh: doors.finish(), kind: 'doors' },
        { mesh: wheels.finish(), kind: 'wheels' }
      ]
    };
  });
}

export function dynamicCapacity(carMeshes) {
  let size = 0;
  for (const car of carMeshes) {
    for (const part of car.parts) {
      size += part.mesh.length;
    }
  }
  return new Float32Array(size);
}

const MUD_COLOR = [0.30, 0.22, 0.13];
const DAMAGE_COLOR = [0.30, 0.26, 0.24];

function mixColor(base, target, t) {
  return [
    base[0] + (target[0] - base[0]) * t,
    base[1] + (target[1] - base[1]) * t,
    base[2] + (target[2] - base[2]) * t
  ];
}

// Writes one car part with yaw + pitch/roll body rotation, suspension
// squat, and a damage/mud tint. Wheels never tilt and stay on the ground.
export function writeCar(destination, offset, car, state, part, damage) {
  const yaw = state[2];
  const pitch = part.kind === 'wheels' ? 0 : (state[16] || 0);
  const roll = part.kind === 'wheels' ? 0 : (state[17] || 0);
  const lift = part.kind === 'wheels' ? 0 : ((state[19] || 0.5) - 0.5) * 0.10;
  const sin = Math.sin(yaw);
  const cos = Math.cos(yaw);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const cr = Math.cos(roll);
  const sr = Math.sin(roll);
  const mud = damage.mud || 0;
  let tint = car.color;
  if (part.kind === 'body' || part.kind === 'doors') {
    tint = mixColor(tint, MUD_COLOR, mud * 0.7);
    tint = mixColor(tint, DAMAGE_COLOR, damage.body);
  } else if (part.kind === 'glass') {
    tint = mixColor(tint, [0.04, 0.04, 0.05], damage.glass * 0.9);
  } else if (part.kind === 'wheels') {
    tint = mixColor([0.13, 0.12, 0.12], MUD_COLOR, mud * 0.8);
    tint = mixColor(tint, [0.05, 0.05, 0.05], damage.tire * 0.5);
  }
  let dx = 0;
  let dy = 0;
  let dz = 0;
  if (part.kind === 'doors' && damage.door > 0.5) {
    // Doors blown open, hanging off the side.
    dx = (damage.door - 0.5) * 0.9;
    dy = -(damage.door - 0.5) * 0.15;
  }
  for (let i = 0; i < part.mesh.length; i += STRIDE) {
    let px = part.mesh[i] + dx;
    let py = part.mesh[i + 1] + dy + lift;
    let pz = part.mesh[i + 2] + dz;
    // Roll around local forward (z), then pitch around local x.
    let rx = px * cr - py * sr;
    let ry = px * sr + py * cr;
    let rz = pz;
    let ry2 = ry * cp - rz * sp;
    let rz2 = ry * sp + rz * cp;
    px = rx; py = ry2; pz = rz2;
    let nx = part.mesh[i + 3];
    let ny = part.mesh[i + 4];
    let nz = part.mesh[i + 5];
    let nrx = nx * cr - ny * sr;
    let nry = nx * sr + ny * cr;
    let nrz = nz;
    let nry2 = nry * cp - nrz * sp;
    let nrz2 = nry * sp + nrz * cp;
    nx = nrx; ny = nry2; nz = nrz2;
    destination[offset] = state[0] + px * cos + pz * sin;
    destination[offset + 1] = py;
    destination[offset + 2] = state[1] - px * sin + pz * cos;
    destination[offset + 3] = nx * cos + nz * sin;
    destination[offset + 4] = ny;
    destination[offset + 5] = -nx * sin + nz * cos;
    destination[offset + 6] = tint[0];
    destination[offset + 7] = tint[1];
    destination[offset + 8] = tint[2];
    offset += STRIDE;
  }
  return offset;
}
