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
  mesh.quad(
    [-500, -0.08, -500],
    [500, -0.08, -500],
    [500, -0.08, 500],
    [-500, -0.08, 500],
    [0.20, 0.34, 0.18]
  );
  for (let i = 0; i < track.length; i++) {
    const current = track[i];
    const next = track[(i + 1) % track.length];
    const li = [current.x - current.nx * half, 0, current.z - current.nz * half];
    const ri = [current.x + current.nx * half, 0, current.z + current.nz * half];
    const lj = [next.x - next.nx * half, 0, next.z - next.nz * half];
    const rj = [next.x + next.nx * half, 0, next.z + next.nz * half];
    const road = i % 2 === 0 ? [0.16, 0.17, 0.19] : [0.18, 0.19, 0.21];
    mesh.quad(li, ri, rj, lj, road);
    const curbColor = Math.floor(i / 4) % 2 === 0 ? [0.85, 0.18, 0.14] : [0.9, 0.9, 0.86];
    const loi = [current.x - current.nx * (half + 0.65), 0.035, current.z - current.nz * (half + 0.65)];
    const roi = [current.x + current.nx * (half + 0.65), 0.035, current.z + current.nz * (half + 0.65)];
    const loj = [next.x - next.nx * (half + 0.65), 0.035, next.z - next.nz * (half + 0.65)];
    const roj = [next.x + next.nx * (half + 0.65), 0.035, next.z + next.nz * (half + 0.65)];
    mesh.quad(loi, li, lj, loj, curbColor);
    mesh.quad(ri, roi, roj, rj, curbColor);
  }
  const start = track[0];
  for (let i = 0; i < 8; i++) {
    const a = -half + i * half * 2 / 8;
    const b = -half + (i + 1) * half * 2 / 8;
    const color = i % 2 === 0 ? [0.92, 0.92, 0.88] : [0.08, 0.08, 0.09];
    const p0 = [start.x + start.nx * a - start.tx * 0.6, 0.05, start.z + start.nz * a - start.tz * 0.6];
    const p1 = [start.x + start.nx * b - start.tx * 0.6, 0.05, start.z + start.nz * b - start.tz * 0.6];
    const p2 = [start.x + start.nx * b + start.tx * 0.6, 0.05, start.z + start.nz * b + start.tz * 0.6];
    const p3 = [start.x + start.nx * a + start.tx * 0.6, 0.05, start.z + start.nz * a + start.tz * 0.6];
    mesh.quad(p0, p1, p2, p3, color);
  }
  let seed = 1337;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const treeCount = quality === 'high' ? 120 : 70;
  for (let i = 0; i < treeCount; i++) {
    const sample = track[Math.floor(i * track.length / treeCount) % track.length];
    const side = i % 2 === 0 ? 1 : -1;
    const offset = half + 5 + random() * 18;
    const x = sample.x + sample.nx * side * offset;
    const z = sample.z + sample.nz * side * offset;
    const scale = 0.8 + random() * 0.8;
    mesh.box(x, 1.2 * scale, z, 0.5 * scale, 2.4 * scale, 0.5 * scale, [0.28, 0.17, 0.08]);
    mesh.cone(x, 2.0 * scale, z, 2.0 * scale, 4.5 * scale, 6, i % 3 === 0 ? [0.12, 0.38, 0.18] : [0.16, 0.46, 0.22]);
  }
  return mesh.finish();
}

export function buildCarMeshes() {
  const colors = [
    [0.90, 0.20, 0.15],
    [0.20, 0.45, 0.90],
    [0.95, 0.75, 0.15],
    [0.35, 0.80, 0.35]
  ];
  return colors.map((color) => {
    const mesh = new MeshBuilder();
    mesh.box(0, 0.55, 0, 1.8, 0.55, 3.8, color);
    mesh.box(0, 1.0, -0.25, 1.45, 0.5, 1.7, [0.08, 0.10, 0.14]);
    mesh.box(-0.95, 0.35, 1.25, 0.25, 0.6, 0.7, [0.05, 0.05, 0.06]);
    mesh.box(0.95, 0.35, 1.25, 0.25, 0.6, 0.7, [0.05, 0.05, 0.06]);
    mesh.box(-0.95, 0.35, -1.25, 0.25, 0.6, 0.7, [0.05, 0.05, 0.06]);
    mesh.box(0.95, 0.35, -1.25, 0.25, 0.6, 0.7, [0.05, 0.05, 0.06]);
    return mesh.finish();
  });
}

export function dynamicCapacity(carMeshes) {
  let size = 0;
  for (let i = 1; i < carMeshes.length; i++) {
    size += carMeshes[i].length;
  }
  return new Float32Array(size);
}

export function writeCar(destination, offset, local, state) {
  const yaw = state[2];
  const sin = Math.sin(yaw);
  const cos = Math.cos(yaw);
  for (let i = 0; i < local.length; i += STRIDE) {
    const px = local[i];
    const py = local[i + 1];
    const pz = local[i + 2];
    const nx = local[i + 3];
    const ny = local[i + 4];
    const nz = local[i + 5];
    destination[offset] = state[0] + px * cos + pz * sin;
    destination[offset + 1] = py;
    destination[offset + 2] = state[1] - px * sin + pz * cos;
    destination[offset + 3] = nx * cos + nz * sin;
    destination[offset + 4] = ny;
    destination[offset + 5] = -nx * sin + nz * cos;
    destination[offset + 6] = local[i + 6];
    destination[offset + 7] = local[i + 7];
    destination[offset + 8] = local[i + 8];
    offset += STRIDE;
  }
  return offset;
}
