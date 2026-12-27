#![allow(static_mut_refs)]

use core::f32::consts::PI;
use core::mem::MaybeUninit;

pub const MAX_CARS: usize = 7;
pub const STATE_FLOATS: usize = 30;
pub const TRACK_SAMPLES: usize = 256;
pub const TRACK_FLOATS: usize = 8;
pub const TRACK_HALF_WIDTH: f32 = 7.0;
pub const MAX_OBSTACLES: usize = 48;
const JUMP_A_S: f32 = 0.27;
const JUMP_B_S: f32 = 0.63;

pub const INPUT_THROTTLE: u32 = 1;
pub const INPUT_BRAKE: u32 = 2;
pub const INPUT_LEFT: u32 = 4;
pub const INPUT_RIGHT: u32 = 8;
pub const INPUT_HANDBRAKE: u32 = 16;
pub const INPUT_SHIFT_UP: u32 = 32;
pub const INPUT_SHIFT_DOWN: u32 = 64;

pub const S_X: usize = 0;
pub const S_Z: usize = 1;
pub const S_YAW: usize = 2;
pub const S_U: usize = 3;
pub const S_V: usize = 4;
pub const S_R: usize = 5;
pub const S_WHEEL: usize = 6;
pub const S_RPM: usize = 7;
pub const S_GEAR: usize = 8;
pub const S_SLIP: usize = 9;
pub const S_LAP: usize = 10;
pub const S_PROGRESS: usize = 11;
pub const S_OFF_TRACK: usize = 12;
pub const S_STEER: usize = 13;
pub const S_THROTTLE: usize = 14;
pub const S_BRAKE: usize = 15;
pub const S_PITCH: usize = 16;
pub const S_ROLL: usize = 17;
pub const S_SHIFT: usize = 18;
pub const S_SUSP: usize = 19;
pub const S_MUD: usize = 20;
pub const S_DMG_BODY: usize = 21;
pub const S_DMG_TIRE: usize = 22;
pub const S_DMG_SUSP: usize = 23;
pub const S_DMG_DOOR: usize = 24;
pub const S_DMG_GLASS: usize = 25;
pub const S_IMPACT: usize = 26;
pub const S_Y: usize = 27;
pub const S_GRADE: usize = 28;
pub const S_AIR: usize = 29;

const TAU: f32 = 2.0 * PI;
const MASS: f32 = 1800.0;
const INERTIA: f32 = 3400.0;
const AXLE_A: f32 = 1.3;
const AXLE_B: f32 = 1.4;
const WHEEL_RADIUS: f32 = 0.32;
const FINAL_DRIVE: f32 = 3.4;
const GRAVITY: f32 = 9.81;
const MU: f32 = 1.15;
const DOWNFORCE: f32 = 0.80;
const YAW_ASSIST: f32 = 2.6;
const LATERAL_ASSIST: f32 = 0.65;
const MAX_BETA: f32 = 0.88; // ~50° max sideslip before the tires hold the slide
const GEAR_RATIOS: [f32; 6] = [3.4, 2.2, 1.6, 1.25, 1.0, 0.72];

#[repr(C)]
#[derive(Clone, Copy)]
pub struct TrackSample {
    pub x: f32,
    pub z: f32,
    pub tx: f32,
    pub tz: f32,
    pub nx: f32,
    pub nz: f32,
    pub s: f32,
    pub y: f32,
}

#[repr(C)]
#[derive(Clone, Copy)]
struct Obstacle {
    s: f32,
    lateral: f32,
    radius: f32,
    depth: f32,
}

#[repr(C)]
#[derive(Clone, Copy)]
struct Car {
    state: [f32; STATE_FLOATS],
    track_index: usize,
    lap_start: f32,
    last_lap: f32,
    best_lap: f32,
    reverse_timer: f32,
    pitch_vel: f32,
    roll_vel: f32,
    ai_steer: f32,
    rear_slip: f32,
    y: f32,
    vy: f32,
    air: f32,
}

pub struct Simulation {
    cars: [Car; MAX_CARS],
    track: [TrackSample; TRACK_SAMPLES],
    obstacles: [Obstacle; MAX_OBSTACLES],
    obstacle_count: usize,
    track_length: f32,
    time: f32,
}

fn gauss(d: f32, sigma: f32) -> f32 {
    (-(d * d) / (2.0 * sigma * sigma)).exp()
}

// Centreline elevation along the lap: rolling hills plus two sharp crests
// that launch the car at speed.
fn elevation_raw(s: f32, length: f32) -> f32 {
    let phase = TAU * s / length;
    // Keep the launch straight flat, then fade the hills in.
    let ramp = ((s - 80.0) / 140.0).clamp(0.0, 1.0);
    let window = ramp * ramp * (3.0 - 2.0 * ramp);
    let base = window * (
        5.0 * ((2.0 * phase).cos() - 1.0)
        + 2.0 * ((3.0 * phase + 1.2).sin() - 1.2f32.sin())
    );
    let mut d1 = s - JUMP_A_S * length;
    if d1 > length * 0.5 {
        d1 -= length;
    } else if d1 < -length * 0.5 {
        d1 += length;
    }
    let mut d2 = s - JUMP_B_S * length;
    if d2 > length * 0.5 {
        d2 -= length;
    } else if d2 < -length * 0.5 {
        d2 += length;
    }
    base + 0.85 * gauss(d1, 6.5) + 0.65 * gauss(d2, 7.0)
}

impl Simulation {
    pub fn new() -> Self {
        let mut track = [TrackSample {
            x: 0.0,
            z: 0.0,
            tx: 0.0,
            tz: 1.0,
            nx: 1.0,
            nz: 0.0,
            s: 0.0,
            y: 0.0,
        }; TRACK_SAMPLES];
        for i in 0..TRACK_SAMPLES {
            let t = i as f32 / TRACK_SAMPLES as f32 * TAU;
            track[i].x = 132.0 * t.sin() + 36.0 * (2.0 * t + 6.17).sin() + 16.0 * (3.0 * t + 4.29).sin();
            track[i].z = 96.0 * t.cos() + 24.0 * (2.0 * t + 4.57).cos() + 10.0 * (3.0 * t + 6.26).sin();
        }
        for i in 0..TRACK_SAMPLES {
            let prev = (i + TRACK_SAMPLES - 1) % TRACK_SAMPLES;
            let next = (i + 1) % TRACK_SAMPLES;
            let dx = track[next].x - track[prev].x;
            let dz = track[next].z - track[prev].z;
            let len = (dx * dx + dz * dz).sqrt().max(0.0001);
            track[i].tx = dx / len;
            track[i].tz = dz / len;
            track[i].nx = track[i].tz;
            track[i].nz = -track[i].tx;
        }
        let mut length = 0.0;
        for i in 0..TRACK_SAMPLES {
            track[i].s = length;
            let next = (i + 1) % TRACK_SAMPLES;
            let dx = track[next].x - track[i].x;
            let dz = track[next].z - track[i].z;
            length += (dx * dx + dz * dz).sqrt();
        }
        for i in 0..TRACK_SAMPLES {
            track[i].y = elevation_raw(track[i].s, length);
        }
        // Potholes and mud mounds scattered along the stage. Deterministic
        // pseudo-random layout so the renderer shows the exact same spots.
        let mut obstacles = [Obstacle {
            s: 0.0,
            lateral: 0.0,
            radius: 0.0,
            depth: 0.0,
        }; MAX_OBSTACLES];
        let mut obstacle_count = 0usize;
        let mut seed: u32 = 0x1357_9BDF;
        let mut rnd = || {
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            ((seed >> 8) as f32) / 16_777_216.0
        };
        let mut attempts = 0usize;
        while obstacle_count < 34 && attempts < 4000 {
            attempts += 1;
            let s_cand = (0.05 + 0.90 * rnd()) * length;
            let lateral = (rnd() * 2.0 - 1.0) * 4.4;
            let radius = 0.85 + rnd() * 0.65;
            let bump = rnd() < 0.18;
            let depth = if bump {
                -(0.05 + rnd() * 0.06)
            } else {
                0.10 + rnd() * 0.15
            };
            let mut d1 = (s_cand - JUMP_A_S * length).abs();
            if d1 > length * 0.5 {
                d1 = length - d1;
            }
            let mut d2 = (s_cand - JUMP_B_S * length).abs();
            if d2 > length * 0.5 {
                d2 = length - d2;
            }
            let mut ok = s_cand > 170.0 && s_cand < length - 25.0 && d1 > 24.0 && d2 > 24.0;
            if ok {
                for k in 0..obstacle_count {
                    let mut ds = (s_cand - obstacles[k].s).abs();
                    if ds > length * 0.5 {
                        ds = length - ds;
                    }
                    if ds < 13.0 {
                        ok = false;
                        break;
                    }
                }
            }
            if ok {
                obstacles[obstacle_count] = Obstacle {
                    s: s_cand,
                    lateral,
                    radius,
                    depth,
                };
                obstacle_count += 1;
            }
        }
        let empty = Car {
            state: [0.0; STATE_FLOATS],
            track_index: 0,
            lap_start: 0.0,
            last_lap: 0.0,
            best_lap: 0.0,
            reverse_timer: 0.0,
            pitch_vel: 0.0,
            roll_vel: 0.0,
            ai_steer: 0.0,
            rear_slip: 0.0,
            y: 0.0,
            vy: 0.0,
            air: 0.0,
        };
        let mut cars = [empty; MAX_CARS];
        for i in 0..MAX_CARS {
            let index = (i * 5) % TRACK_SAMPLES;
            let sample = track[index];
            let lateral = if i % 2 == 0 { -2.0 } else { 2.0 };
            let mut state = [0.0; STATE_FLOATS];
            state[S_X] = sample.x + sample.nx * lateral;
            state[S_Z] = sample.z + sample.nz * lateral;
            state[S_YAW] = sample.tx.atan2(sample.tz);
            state[S_RPM] = 1000.0;
            state[S_GEAR] = 1.0;
            state[S_PROGRESS] = sample.s;
            state[S_Y] = sample.y;
            cars[i] = Car {
                state,
                track_index: index,
                lap_start: 0.0,
                last_lap: 0.0,
                best_lap: 0.0,
                reverse_timer: 0.0,
                pitch_vel: 0.0,
                roll_vel: 0.0,
                ai_steer: 0.0,
                rear_slip: 0.0,
                y: sample.y,
                vy: 0.0,
                air: 0.0,
            };
        }
        Self {
            cars,
            track,
            obstacles,
            obstacle_count,
            track_length: length,
            time: 0.0,
        }
    }

    fn elevation_at(&self, s: f32) -> f32 {
        let s = s.rem_euclid(self.track_length);
        let mut i = ((s / self.track_length) * TRACK_SAMPLES as f32) as usize;
        if i >= TRACK_SAMPLES {
            i = TRACK_SAMPLES - 1;
        }
        while i + 1 < TRACK_SAMPLES && self.track[i + 1].s <= s {
            i += 1;
        }
        while i > 0 && self.track[i].s > s {
            i -= 1;
        }
        let a = self.track[i];
        let b = self.track[(i + 1) % TRACK_SAMPLES];
        let seg = if i + 1 < TRACK_SAMPLES {
            b.s - a.s
        } else {
            self.track_length - a.s
        };
        let t = ((s - a.s) / seg.max(0.0001)).clamp(0.0, 1.0);
        a.y + (b.y - a.y) * t
    }

    fn ground_height(&self, x: f32, z: f32, hint: usize) -> f32 {
        let mut best = hint;
        let mut best_dist = f32::MAX;
        for offset in -8..=8i32 {
            let idx = (hint as i32 + offset).rem_euclid(TRACK_SAMPLES as i32) as usize;
            let sample = self.track[idx];
            let dx = x - sample.x;
            let dz = z - sample.z;
            let dist = dx * dx + dz * dz;
            if dist < best_dist {
                best_dist = dist;
                best = idx;
            }
        }
        let sample = self.track[best];
        let dx = x - sample.x;
        let dz = z - sample.z;
        let along = dx * sample.tx + dz * sample.tz;
        let lateral = dx * sample.nx + dz * sample.nz;
        let mut s = sample.s + along;
        if s < 0.0 {
            s += self.track_length;
        }
        if s >= self.track_length {
            s -= self.track_length;
        }
        let mut h = self.elevation_at(s);
        for k in 0..self.obstacle_count {
            let ob = self.obstacles[k];
            let mut ds = (s - ob.s).abs();
            if ds > self.track_length * 0.5 {
                ds = self.track_length - ds;
            }
            if ds < ob.radius {
                let dl = lateral - ob.lateral;
                if dl.abs() < ob.radius {
                    let r = (ds * ds + dl * dl).sqrt();
                    if r < ob.radius {
                        h -= ob.depth * 0.5 * (1.0 + (PI * r / ob.radius).cos());
                    }
                }
            }
        }
        h
    }

    pub fn step(&mut self, dt: f32, player_input: u32) {
        let dt = dt.clamp(0.001, 0.05);
        self.time += dt;
        self.update_slipstream();
        for i in 0..MAX_CARS {
            let input = if i == 0 { player_input } else { self.ai_input(i) };
            self.step_car(i, dt, input);
        }
        self.resolve_collisions();
        for i in 0..MAX_CARS {
            self.update_track(i);
        }
    }

    pub fn car_state(&self, index: usize) -> &[f32; STATE_FLOATS] {
        &self.cars[index].state
    }

    pub fn track(&self) -> &[TrackSample; TRACK_SAMPLES] {
        &self.track
    }

    pub fn track_length(&self) -> f32 {
        self.track_length
    }

    pub fn race_time(&self) -> f32 {
        self.time
    }

    pub fn last_lap(&self) -> f32 {
        self.cars[0].last_lap
    }

    pub fn best_lap(&self) -> f32 {
        self.cars[0].best_lap
    }

    fn step_car(&mut self, index: usize, dt: f32, input: u32) {
        let mut s = self.cars[index].state;
        let mut reverse_timer = self.cars[index].reverse_timer;
        let throttle = (input & INPUT_THROTTLE) != 0;
        let brake = (input & INPUT_BRAKE) != 0;
        let handbrake = (input & INPUT_HANDBRAKE) != 0;
        let throttle_f = if throttle { 1.0 } else { 0.0 };
        let brake_f = if brake { 1.0 } else { 0.0 };
        // While airborne the tires are off the road: no drive, grip or brakes.
        let grip = if self.cars[index].air > 0.5 { 0.0 } else { 1.0 };
        // Speed-sensitive steering clamp (bicycle model): a full-lock key
        // request must stay inside tire grip, otherwise both axles saturate
        // and the car walks sideways. delta <= 0.85 * L * mu * g / v^2.
        let speed = s[S_U].abs();
        let wheelbase = AXLE_A + AXLE_B;
        let downforce = aero_downforce(speed);
        let grip_steer = 1.25 * wheelbase * MU * GRAVITY / (speed * speed).max(4.0);
        let max_steer = grip_steer.clamp(0.024, 0.55)
            * (1.0 - 0.30 * s[S_DMG_SUSP].min(1.0));
        // AI cars steer proportionally to the racing-line error; the player
        // steers through the binary input bits.
        let steer_target = if index != 0 {
            self.cars[index].ai_steer.clamp(-max_steer, max_steer)
        } else {
            let steer_input = if (input & INPUT_RIGHT) != 0 {
                -1.0
            } else if (input & INPUT_LEFT) != 0 {
                1.0
            } else {
                0.0
            };
            steer_input * max_steer
        };
        s[S_STEER] += (steer_target - s[S_STEER]) * (dt * 7.0).min(1.0);
        if (input & INPUT_SHIFT_UP) != 0 && s[S_SHIFT] <= 0.0 {
            if s[S_GEAR] < 0.0 {
                s[S_GEAR] = 1.0;
                s[S_SHIFT] = 0.18;
            } else if s[S_GEAR] > 0.0 && (s[S_GEAR] as i32) < 6 {
                s[S_GEAR] += 1.0;
                s[S_SHIFT] = 0.18;
            }
        }
        if (input & INPUT_SHIFT_DOWN) != 0 && s[S_SHIFT] <= 0.0 && s[S_GEAR] >= 1.0 {
            if s[S_GEAR] > 1.0 {
                s[S_GEAR] -= 1.0;
            } else {
                s[S_GEAR] = -1.0;
            }
            s[S_SHIFT] = 0.18;
        }
        if index != 0 {
            if s[S_GEAR] > 0.0 && brake && !throttle && s[S_U].abs() < 0.6 {
                reverse_timer += dt;
                if reverse_timer > 0.55 {
                    s[S_GEAR] = -1.0;
                    s[S_SHIFT] = 0.25;
                    reverse_timer = 0.0;
                }
            } else if s[S_GEAR] > 0.0 {
                reverse_timer = 0.0;
            }
            if s[S_GEAR] < 0.0 && throttle {
                reverse_timer += dt;
                if reverse_timer > 0.35 {
                    s[S_GEAR] = 1.0;
                    s[S_SHIFT] = 0.25;
                    reverse_timer = 0.0;
                }
            } else if s[S_GEAR] < 0.0 {
                reverse_timer = 0.0;
            }
            let gear = s[S_GEAR] as i32;
            if s[S_SHIFT] <= 0.0 && gear > 0 {
                if s[S_RPM] > 6200.0 && gear < 6 {
                    s[S_GEAR] += 1.0;
                    s[S_SHIFT] = 0.18;
                } else if s[S_RPM] < 2100.0 && gear > 1 {
                    s[S_GEAR] -= 1.0;
                    s[S_SHIFT] = 0.18;
                }
            }
        } else {
            reverse_timer = 0.0;
        }
        let gear = s[S_GEAR] as i32;
        let ratio = if gear > 0 {
            GEAR_RATIOS[(gear - 1) as usize]
        } else {
            3.2
        };
        let wheel_rpm = s[S_WHEEL].abs() * ratio * FINAL_DRIVE * 60.0 / TAU;
        let mut target_rpm = wheel_rpm.max(900.0);
        if (throttle && gear > 0 && s[S_WHEEL].abs() < 3.0) || (brake && gear < 0) {
            target_rpm = target_rpm.max(2200.0);
        }
        if s[S_SHIFT] > 0.0 {
            target_rpm = 1400.0;
        }
        s[S_RPM] += (target_rpm - s[S_RPM]) * (dt * 10.0).min(1.0);
        s[S_RPM] = s[S_RPM].clamp(800.0, 7000.0);
        let torque = torque_curve(s[S_RPM]) * 1.45;
        let mut drive = 0.0;
        if s[S_SHIFT] <= 0.0 && s[S_RPM] < 6500.0 {
            if gear > 0 {
                drive = throttle_f * torque * ratio * FINAL_DRIVE * 0.9 / WHEEL_RADIUS;
            } else if gear < 0 {
                drive = -brake_f * 3600.0;
            }
        }
        drive *= grip;
        // Axial load transfer: full throttle unloads the front axle (nose
        // bites, tail goes light and rotates) and loads the rear axle.
        let transfer = (drive.abs() * 0.85 / wheelbase).clamp(-3500.0, 3500.0);
        let fz_f = (MASS * GRAVITY * AXLE_B / wheelbase - transfer + downforce * 0.55)
            .max(400.0);
        let fz_r = (MASS * GRAVITY * AXLE_A / wheelbase + transfer + downforce * 0.45)
            .max(400.0);
        let mu_eff = MU
            * (1.0 - 0.15 * s[S_DMG_TIRE].min(1.0))
            * (1.0 - 0.30 * s[S_MUD])
            * (1.0 - 0.20 * s[S_DMG_SUSP].min(1.0))
            * if s[S_OFF_TRACK] > 0.5 { 0.65 } else { 1.0 };
        let max_f = mu_eff * fz_f;
        let max_r = mu_eff * fz_r;
        let grip_accel = mu_eff * (GRAVITY + downforce / MASS);
        // RWD traction limit: excess torque spins the wheels (wheelspin)
        // instead of adding force — full throttle can now break traction.
        if drive.abs() > max_r {
            drive = max_r * 0.90 * drive.signum();
        }
        // Combined slip: throttle + steer angle + speed kick the tail out
        // (power oversteer). Rate-limited: slip builds progressively, and
        // countersteer restores rear grip -> every slide can be caught.
        let beta_now = s[S_V].atan2(s[S_U].abs().max(0.001));
        let ai_scale = if index != 0 { 0.5 } else { 1.0 };
        let steer_abs = s[S_STEER].abs();
        // Only aggressive inputs break traction: a fraction of available lock
        // at speed. Normal throttle cornering keeps full rear grip.
        let lock = (steer_abs / max_steer).min(1.0);
        let speed_factor = ((s[S_U] - 34.5) / 14.0).clamp(0.0, 1.0);
        let mut slip_target = 0.0;
        if throttle && s[S_U] > 8.0 && drive.abs() > 300.0 {
            slip_target = (speed_factor * lock * throttle_f * ai_scale * 0.78).clamp(0.0, 0.78);
        }
        // Trail braking on loose ground rotates the tail.
        if brake && !handbrake && s[S_U] > 10.0 && lock > 0.25 {
            let brake_rot = ((s[S_U] - 8.0) / 22.0).clamp(0.0, 1.0);
            slip_target = slip_target.max(brake_rot * lock * 0.60 * ai_scale);
        }
        // Countersteer (steer in the direction of the slip) restores rear
        // grip so the slide can be caught; throttle steered into the rotation
        // builds slip.
        if s[S_STEER] * beta_now > 0.0 {
            slip_target *= 0.20;
        }
        if handbrake {
            slip_target = 1.0;
        }
        let rate = if slip_target > self.cars[index].rear_slip { 3.5 } else { 7.0 };
        let rear_slip = (self.cars[index].rear_slip
            + (slip_target - self.cars[index].rear_slip) * (dt * rate).min(1.0))
            .clamp(0.0, 1.0);
        // Brake bias 62/38 front; the handbrake locks only the rear wheels.
        let mut brake_force = 0.0;
        if gear > 0 && brake && s[S_U] > 0.3 {
            brake_force = 23000.0 * brake_f;
        }
        if gear < 0 && throttle && s[S_U] < -0.3 {
            brake_force = 10000.0;
        }
        let brake_f_axle = brake_force * 0.62;
        let mut brake_r = brake_force * 0.38;
        if handbrake {
            brake_r += 9000.0;
        }
        let brake_total = (brake_f_axle + brake_r).min(MASS * s[S_U].abs() / dt) * grip;
        let slip = s[S_SLIP].clamp(0.0, 1.0);
        let drag = 0.5 * 1.2 * 0.42 * s[S_U] * s[S_U].abs() * (1.0 - 0.35 * slip)
            + (260.0 * s[S_DMG_BODY] + 140.0 * s[S_DMG_DOOR]) * s[S_U].signum();
        let rolling = (180.0
            + 500.0 * s[S_DMG_TIRE].min(1.0)
            + if s[S_OFF_TRACK] > 0.5 { 700.0 } else { 0.0 })
            * s[S_U].signum();
        let engine_brake = if !throttle && gear > 0 && s[S_U].abs() > 1.0 {
            450.0 * s[S_U].signum()
        } else {
            0.0
        };
        // Lateral scrub bleeds speed while drifting.
        let scrub = (MASS * GRAVITY * 0.28 * beta_now.abs()).min(4500.0) * s[S_U].signum();
        let gravity_f = -MASS * GRAVITY * s[S_GRADE].sin() * grip;
        let mut fx = drive - drag - (rolling + engine_brake + scrub) * grip
            - brake_total * s[S_U].signum() + gravity_f;
        fx = fx.clamp(-26000.0, 14000.0);
        let slip_speed = s[S_U].abs().max(2.0);
        let alpha_f = (s[S_V] + AXLE_A * s[S_R]).atan2(slip_speed) - s[S_STEER];
        let alpha_r = (s[S_V] - AXLE_B * s[S_R]).atan2(slip_speed);
        // Tires keep authority at low speed (no stuck sideways).
        let low_speed = (s[S_U].abs() / 4.0).min(1.0).max(0.4);
        // Friction circle: front brakes only, rear drive + brakes.
        let long_f = brake_f_axle.min(max_f * 0.88);
        let long_r = (drive + brake_r).abs().min(max_r);
        let lat_cap_f = (max_f * (1.0 - (long_f / max_f).powi(2)).sqrt().max(0.15)).min(max_f);
        let cap_r = (max_r * (1.0 - (long_r / max_r).powi(2)).sqrt().max(0.15)).min(max_r);
        // Handbrake takes 75% of rear grip; power oversteer 55%.
        let grip_loss = if handbrake { 0.88 } else { 0.55 };
        let lat_cap_r = cap_r * (1.0 - grip_loss * rear_slip);
        let fyf = -tire_curve_front(alpha_f) * lat_cap_f * low_speed * grip;
        let fyr = -tire_curve_rear(alpha_r) * lat_cap_r * low_speed * grip;
        let assist_active = index == 0 && !handbrake && rear_slip < 0.18 && s[S_U] > 4.0;
        let assist_grip = (mu_eff / MU).clamp(0.0, 1.0);
        let yaw_limit = grip_accel / speed.max(1.0);
        let yaw_target = (s[S_U] * s[S_STEER] / wheelbase * assist_grip)
            .clamp(-yaw_limit, yaw_limit);
        let yaw_assist = if assist_active { YAW_ASSIST * assist_grip } else { 0.0 };
        let lateral_assist = if assist_active && grip > 0.5 {
            LATERAL_ASSIST * assist_grip
        } else {
            0.0
        };
        let u_dot = fx / MASS + s[S_V] * s[S_R];
        let v_dot = (fyf * s[S_STEER].cos() + fyr) / MASS - s[S_U] * s[S_R]
            - s[S_V] * lateral_assist;
        let yaw_moment = (AXLE_A * fyf * s[S_STEER].cos() - AXLE_B * fyr) / INERTIA;
        // Low damping while sliding (rotation may live), but a progressive
        // catch from ~17° so a slide never becomes a snap spin.
        let beta = beta_now.abs();
        let mut damp = (0.60 + 0.002 * s[S_U].abs()) * (1.0 - 0.35 * (beta / 0.20).min(1.0));
        damp += 2.2 * (beta - 0.30).max(0.0);
        let r_dot = yaw_moment - s[S_R] * damp + (yaw_target - s[S_R]) * yaw_assist;
        s[S_U] += u_dot * dt;
        s[S_V] += v_dot * dt;
        s[S_R] += r_dot * dt;
        if s[S_U].abs() > 88.0 {
            s[S_U] = 88.0 * s[S_U].signum();
        }
        // Sideslip clamp: the tires hold the slide beyond MAX_BETA;
        // excess lateral velocity becomes forward-speed scrub.
        // This is what lets a full drift be held without a 90° spin.
        let beta_new = s[S_V].atan2(s[S_U].abs().max(0.001));
        if beta_new.abs() > MAX_BETA {
            let excess = (beta_new.abs() - MAX_BETA) * s[S_U].abs();
            s[S_V] = MAX_BETA.tan() * s[S_U].abs() * beta_new.signum();
            s[S_U] -= s[S_U].signum() * excess * 0.55;
        }
        if !throttle && !brake && s[S_U].abs() < 0.05 {
            s[S_U] = 0.0;
        }
        s[S_WHEEL] = s[S_U] / WHEEL_RADIUS;
        s[S_YAW] += s[S_R] * dt;
        let sy = s[S_YAW].sin();
        let cy = s[S_YAW].cos();
        s[S_X] += (sy * s[S_U] + cy * s[S_V]) * dt;
        s[S_Z] += (cy * s[S_U] - sy * s[S_V]) * dt;
        // Second-order suspension: the body pitch/roll chases the target
        // through a spring-damper, giving real bounce, dive and body roll.
        let pitch_target = (-u_dot * 0.014).clamp(-0.06, 0.06);
        let roll_target = (v_dot * 0.016).clamp(-0.11, 0.11);
        let susp_soft = 1.0 + 0.8 * s[S_DMG_SUSP].min(1.0);
        // Critically damped springs: the body settles into dive/roll without
        // oscillating (no more wiggle), while keeping real weight transfer.
        let (mut pitch_vel, mut roll_vel) =
            (self.cars[index].pitch_vel, self.cars[index].roll_vel);
        pitch_vel += ((pitch_target - s[S_PITCH]) * 80.0 / susp_soft - pitch_vel * 17.5) * dt;
        roll_vel += ((roll_target - s[S_ROLL]) * 80.0 / susp_soft - roll_vel * 17.5) * dt;
        s[S_PITCH] = (s[S_PITCH] + pitch_vel * dt).clamp(-0.09, 0.09);
        s[S_ROLL] = (s[S_ROLL] + roll_vel * dt).clamp(-0.14, 0.14);
        // Vertical motion: follow the road profile, launch off crests and
        // land back on the road with a suspension kick.
        let hint = self.cars[index].track_index;
        let mut y = self.cars[index].y;
        let mut vy = self.cars[index].vy;
        let mut air = self.cars[index].air;
        let h_here = self.ground_height(s[S_X], s[S_Z], hint);
        let h_front = self.ground_height(s[S_X] + sy * 1.3, s[S_Z] + cy * 1.3, hint);
        let h_rear = self.ground_height(s[S_X] - sy * 1.3, s[S_Z] - cy * 1.3, hint);
        let slope = (h_front - h_rear) / 2.6;
        let mut grade = slope.atan();
        let speed_now = s[S_U].abs();
        if air > 0.5 {
            vy -= GRAVITY * dt;
            y += vy * dt;
            if y <= h_here {
                let impact = (-vy).max(0.0);
                y = h_here;
                air = 0.0;
                let scrub_k = 1.0 - (impact * 0.012).min(0.25);
                s[S_U] *= scrub_k;
                s[S_V] *= scrub_k;
                s[S_IMPACT] = s[S_IMPACT].max((impact * 0.11).min(1.0));
                if impact > 3.0 {
                    pitch_vel -= impact * 0.02;
                }
                if impact > 6.0 {
                    s[S_DMG_SUSP] = (s[S_DMG_SUSP] + (impact - 6.0) * 0.012).min(1.0);
                    s[S_DMG_BODY] = (s[S_DMG_BODY] + (impact - 6.0) * 0.004).min(1.0);
                }
                vy = slope * s[S_U];
                grade = slope.atan();
            } else {
                grade = (vy / speed_now.max(6.0)).atan();
            }
        } else {
            let target_vy = slope * s[S_U];
            vy += (target_vy - vy) * (22.0 * dt).min(1.0);
            let y_ballistic = y + vy * dt - 0.5 * GRAVITY * dt * dt;
            let on_road = s[S_OFF_TRACK] <= 0.5;
            if on_road && y_ballistic > h_here + 0.012 && speed_now > 3.0 {
                air = 1.0;
                vy -= GRAVITY * dt;
                y = y_ballistic;
                grade = (vy / speed_now.max(6.0)).atan();
            } else {
                let dv = (h_here - y) / dt - target_vy;
                if dv.abs() > 1.8 {
                    pitch_vel += dv.clamp(-5.0, 5.0) * 0.012;
                    s[S_IMPACT] = s[S_IMPACT].max((dv.abs() * 0.05).min(0.5));
                }
                y = h_here;
            }
        }
        s[S_Y] = y;
        s[S_GRADE] = grade;
        s[S_AIR] = air;
        self.cars[index].y = y;
        self.cars[index].vy = vy;
        self.cars[index].air = air;
        // Front suspension compression (0 = bottomed out, 1 = extended),
        // read by the renderer to squat the body.
        s[S_SUSP] = (0.5 + s[S_PITCH] * 4.0).clamp(0.0, 1.0);
        // Damaged suspension wobbles the steering at speed.
        let wobble = s[S_DMG_SUSP].min(1.0) * 0.03 * (self.time * 9.0).sin() * low_speed;
        s[S_STEER] += wobble;
        // Tire wear from slip energy and handbrake abuse.
        let slip_energy = (alpha_f.abs() + alpha_r.abs()) * s[S_U].abs();
        let handbrake_abuse = if handbrake && s[S_U].abs() > 2.0 { 0.003 } else { 0.0 };
        let wear = s[S_DMG_TIRE]
            + (slip_energy * 6.0e-4 + handbrake_abuse) * dt;
        s[S_DMG_TIRE] = wear.clamp(0.0, 1.0);
        // Mud sticks to the car off track and slowly washes off on tarmac.
        let mud = if s[S_OFF_TRACK] > 0.5 {
            s[S_MUD] + dt * 0.30
        } else {
            (s[S_MUD] - dt * 0.04).max(0.0)
        };
        s[S_MUD] = mud.clamp(0.0, 1.0);
        // Impact flash decays exponentially for camera shake and FX.
        s[S_IMPACT] *= core::f32::consts::E.powf(-6.0 * dt);
        s[S_THROTTLE] = throttle_f;
        s[S_BRAKE] = brake_f;
        s[S_SHIFT] = (s[S_SHIFT] - dt).max(0.0);
        self.cars[index].state = s;
        self.cars[index].pitch_vel = pitch_vel;
        self.cars[index].roll_vel = roll_vel;
        self.cars[index].reverse_timer = reverse_timer;
        self.cars[index].rear_slip = rear_slip;
    }

    fn ai_input(&mut self, index: usize) -> u32 {
        let car = self.cars[index];
        let s = &car.state;
        let track_index = car.track_index;
        let look = (track_index + 10) % TRACK_SAMPLES;
        let target = &self.track[look];
        let dx = target.x - s[S_X];
        let dz = target.z - s[S_Z];
        let desired_yaw = dx.atan2(dz);
        let mut error = desired_yaw - s[S_YAW];
        while error > PI {
            error -= TAU;
        }
        while error < -PI {
            error += TAU;
        }
        let current = &self.track[track_index];
        let lateral = (s[S_X] - current.x) * current.nx + (s[S_Z] - current.z) * current.nz;
        error -= lateral * 0.025;
        // Proportional steering, tuned for the new tire curve.
        let steer = (error * 1.3 - s[S_V] * 0.045).clamp(-0.5, 0.5);
        self.cars[index].ai_steer = steer;
        let mut input = 0;
        let ahead = &self.track[(track_index + 8) % TRACK_SAMPLES];
        let dot = (current.tx * ahead.tx + current.tz * ahead.tz).clamp(-1.0, 1.0);
        let curvature = dot.acos();
        let mut target_speed = (26.0 - curvature * 45.0).clamp(10.0, 26.0);
        if s[S_OFF_TRACK] > 0.5 || error.abs() > 0.25 {
            target_speed = target_speed.min(8.0);
        }
        if s[S_MUD] > 0.5 {
            target_speed = target_speed.min(12.0);
        }
        if s[S_U] < target_speed {
            input |= INPUT_THROTTLE;
        } else if s[S_U] > target_speed + 3.0 {
            input |= INPUT_BRAKE;
        }
        input
    }

    fn update_slipstream(&mut self) {
        for i in 0..MAX_CARS {
            let car = self.cars[i].state;
            let sy = car[S_YAW].sin();
            let cy = car[S_YAW].cos();
            let mut best = 0.0;
            for j in 0..MAX_CARS {
                if i == j {
                    continue;
                }
                let other = self.cars[j].state;
                let dx = other[S_X] - car[S_X];
                let dz = other[S_Z] - car[S_Z];
                let dist = (dx * dx + dz * dz).sqrt();
                if dist < 1.0 || dist > 25.0 {
                    continue;
                }
                let ahead = (dx * sy + dz * cy) / dist;
                if ahead < 0.75 {
                    continue;
                }
                let lateral = (dx * cy - dz * sy).abs();
                if lateral > 2.5 {
                    continue;
                }
                let slip = ((1.0 - dist / 25.0) * ahead).clamp(0.0, 1.0);
                if slip > best {
                    best = slip;
                }
            }
            self.cars[i].state[S_SLIP] = best;
        }
    }

    fn resolve_collisions(&mut self) {
        const CONTACT_DIST: f32 = 3.1;
        for i in 0..MAX_CARS {
            for j in (i + 1)..MAX_CARS {
                let dx = self.cars[j].state[S_X] - self.cars[i].state[S_X];
                let dz = self.cars[j].state[S_Z] - self.cars[i].state[S_Z];
                let dist = (dx * dx + dz * dz).sqrt();
                if dist < 0.0001 || dist >= CONTACT_DIST {
                    continue;
                }
                let nx = dx / dist;
                let nz = dz / dist;
                let overlap = (CONTACT_DIST - dist) * 0.5;
                self.cars[i].state[S_X] -= nx * overlap;
                self.cars[i].state[S_Z] -= nz * overlap;
                self.cars[j].state[S_X] += nx * overlap;
                self.cars[j].state[S_Z] += nz * overlap;
                let (vax, vaz) = world_velocity(&self.cars[i].state);
                let (vbx, vbz) = world_velocity(&self.cars[j].state);
                let rvn = (vbx - vax) * nx + (vbz - vaz) * nz;
                if rvn >= 0.0 {
                    continue;
                }
                // Equal-mass impulse with restitution, plus tangential
                // friction so glancing hits scrape instead of glue.
                let e = 0.35;
                let jimp = -(1.0 + e) * rvn * 0.5 * MASS;
                let rtx = (vbx - vax) - rvn * nx;
                let rtz = (vbz - vaz) - rvn * nz;
                let rt = (rtx * rtx + rtz * rtz).sqrt().max(0.0001);
                let jt = (rt * 0.5 * MASS).min(0.4 * jimp);
                let ix = jimp * nx + jt * rtx / rt;
                let iz = jimp * nz + jt * rtz / rt;
                apply_world_impulse(&mut self.cars[i].state, -ix, -iz);
                apply_world_impulse(&mut self.cars[j].state, ix, iz);
                self.cars[i].state[S_R] *= 0.7;
                self.cars[j].state[S_R] *= 0.7;
                // Crash damage scales with closing speed.
                let impact = -rvn;
                if impact > 1.0 {
                    let body = impact * 0.018;
                    for k in [i, j] {
                        let st = &mut self.cars[k].state;
                        st[S_DMG_BODY] = (st[S_DMG_BODY] + body * 0.5).min(1.0);
                        if impact > 5.0 {
                            st[S_DMG_GLASS] = (st[S_DMG_GLASS] + impact * 0.012).min(1.0);
                            st[S_DMG_DOOR] = (st[S_DMG_DOOR] + impact * 0.010).min(1.0);
                        }
                        if impact > 8.0 {
                            st[S_DMG_SUSP] = (st[S_DMG_SUSP] + impact * 0.008).min(1.0);
                        }
                        st[S_IMPACT] = (impact * 0.1).min(1.0);
                    }
                }
            }
        }
    }

    fn update_track(&mut self, index: usize) {
        let old_progress = self.cars[index].state[S_PROGRESS];
        let old_index = self.cars[index].track_index;
        let mut best = old_index;
        let mut best_dist = f32::MAX;
        for offset in -16..=16 {
            let idx = (old_index as i32 + offset).rem_euclid(TRACK_SAMPLES as i32) as usize;
            let sample = &self.track[idx];
            let dx = self.cars[index].state[S_X] - sample.x;
            let dz = self.cars[index].state[S_Z] - sample.z;
            let dist = dx * dx + dz * dz;
            if dist < best_dist {
                best_dist = dist;
                best = idx;
            }
        }
        let sample = self.track[best];
        let dx = self.cars[index].state[S_X] - sample.x;
        let dz = self.cars[index].state[S_Z] - sample.z;
        let along = dx * sample.tx + dz * sample.tz;
        let lateral = dx * sample.nx + dz * sample.nz;
        let mut progress = sample.s + along;
        if progress < 0.0 {
            progress += self.track_length;
        }
        if progress >= self.track_length {
            progress -= self.track_length;
        }
        if old_progress > self.track_length * 0.75 && progress < self.track_length * 0.25 {
            self.cars[index].state[S_LAP] += 1.0;
            let lap_time = self.time - self.cars[index].lap_start;
            self.cars[index].last_lap = lap_time;
            if self.cars[index].best_lap <= 0.0 || lap_time < self.cars[index].best_lap {
                self.cars[index].best_lap = lap_time;
            }
            self.cars[index].lap_start = self.time;
        } else if old_progress < self.track_length * 0.25 && progress > self.track_length * 0.75 {
            self.cars[index].state[S_LAP] -= 1.0;
        }
        self.cars[index].state[S_PROGRESS] = progress;
        self.cars[index].state[S_OFF_TRACK] = if lateral.abs() > TRACK_HALF_WIDTH { 1.0 } else { 0.0 };
        self.cars[index].track_index = best;
    }
}

fn aero_downforce(speed: f32) -> f32 {
    DOWNFORCE * speed * speed
}

fn tire_curve_front(slip_angle: f32) -> f32 {
    // Front tires wash out after the peak: at large slip angles the front
    // force drops, so the rear axle can straighten the nose (self-aligning)
    // and slides can be caught instead of locking into a sideways slide.
    tire_curve(slip_angle, 0.50)
}

fn tire_curve_rear(slip_angle: f32) -> f32 {
    // Rear tires keep a long plateau: even at 40° of slip they still make
    // ~80% force, so the drift rotation stays controllable.
    tire_curve(slip_angle, 0.20)
}

fn tire_curve(slip_angle: f32, falloff: f32) -> f32 {
    // Peak ~6°, then a gradual decay — no cliff.
    let a = slip_angle.abs();
    let peak = 0.105;
    if a < peak {
        slip_angle / peak
    } else {
        slip_angle.signum() * (1.0 - falloff * ((a - peak) / 0.90).min(1.0))
    }
}

fn world_velocity(s: &[f32; STATE_FLOATS]) -> (f32, f32) {
    let sy = s[S_YAW].sin();
    let cy = s[S_YAW].cos();
    (sy * s[S_U] + cy * s[S_V], cy * s[S_U] - sy * s[S_V])
}

fn apply_world_impulse(s: &mut [f32; STATE_FLOATS], ix: f32, iz: f32) {
    let sy = s[S_YAW].sin();
    let cy = s[S_YAW].cos();
    let vx = sy * s[S_U] + cy * s[S_V] + ix / MASS;
    let vz = cy * s[S_U] - sy * s[S_V] + iz / MASS;
    s[S_U] = vx * sy + vz * cy;
    s[S_V] = vx * cy - vz * sy;
}

fn torque_curve(rpm: f32) -> f32 {
    let x = (rpm / 7000.0).clamp(0.0, 1.0);
    400.0 * (0.45 + 1.2 * x - 0.65 * x * x).clamp(0.2, 1.0)
}

static mut SIM: MaybeUninit<Simulation> = MaybeUninit::uninit();
static mut READY: bool = false;

unsafe fn sim() -> &'static mut Simulation {
    if !READY {
        SIM.write(Simulation::new());
        READY = true;
    }
    &mut *SIM.as_mut_ptr()
}

#[no_mangle]
pub extern "C" fn lp_init() -> i32 {
    unsafe {
        sim();
    }
    1
}

#[no_mangle]
pub extern "C" fn lp_reset() {
    unsafe {
        *sim() = Simulation::new();
    }
}

#[no_mangle]
pub extern "C" fn lp_step(dt: f32, input: u32) {
    unsafe {
        sim().step(dt, input);
    }
}

#[no_mangle]
pub extern "C" fn lp_state_ptr() -> *const f32 {
    unsafe { sim().cars.as_ptr() as *const f32 }
}

#[no_mangle]
pub extern "C" fn lp_track_ptr() -> *const f32 {
    unsafe { sim().track.as_ptr() as *const f32 }
}

#[no_mangle]
pub extern "C" fn lp_car_count() -> i32 {
    MAX_CARS as i32
}

#[no_mangle]
pub extern "C" fn lp_state_stride() -> i32 {
    (core::mem::size_of::<Car>() / core::mem::size_of::<f32>()) as i32
}

#[no_mangle]
pub extern "C" fn lp_track_count() -> i32 {
    TRACK_SAMPLES as i32
}

#[no_mangle]
pub extern "C" fn lp_track_stride() -> i32 {
    TRACK_FLOATS as i32
}

#[no_mangle]
pub extern "C" fn lp_track_length() -> f32 {
    unsafe { sim().track_length() }
}

#[no_mangle]
pub extern "C" fn lp_obstacle_count() -> i32 {
    unsafe { sim().obstacle_count as i32 }
}

#[no_mangle]
pub extern "C" fn lp_obstacle_stride() -> i32 {
    4
}

#[no_mangle]
pub extern "C" fn lp_obstacle_ptr() -> *const f32 {
    unsafe { sim().obstacles.as_ptr() as *const f32 }
}

#[no_mangle]
pub extern "C" fn lp_race_time() -> f32 {
    unsafe { sim().race_time() }
}

#[no_mangle]
pub extern "C" fn lp_last_lap() -> f32 {
    unsafe { sim().last_lap() }
}

#[no_mangle]
pub extern "C" fn lp_best_lap() -> f32 {
    unsafe { sim().best_lap() }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accelerates_without_auto_shift() {
        let mut sim = Simulation::new();
        for _ in 0..180 {
            sim.step(1.0 / 60.0, INPUT_THROTTLE);
        }
        let state = sim.car_state(0);
        assert!(state[S_U] > 10.0);
        assert_eq!(state[S_GEAR], 1.0);
    }

    #[test]
    fn does_not_auto_shift_at_high_rpm() {
        let mut sim = Simulation::new();
        sim.cars[0].state[S_RPM] = 6300.0;
        sim.step(1.0 / 60.0, INPUT_THROTTLE);
        assert_eq!(sim.car_state(0)[S_GEAR], 1.0);
    }

    #[test]
    fn manual_shifting_includes_reverse() {
        let mut sim = Simulation::new();
        sim.step(1.0 / 60.0, INPUT_SHIFT_UP);
        assert_eq!(sim.car_state(0)[S_GEAR], 2.0);
        sim.cars[0].state[S_SHIFT] = 0.0;
        sim.step(1.0 / 60.0, INPUT_SHIFT_DOWN);
        assert_eq!(sim.car_state(0)[S_GEAR], 1.0);
        sim.cars[0].state[S_SHIFT] = 0.0;
        sim.step(1.0 / 60.0, INPUT_SHIFT_DOWN);
        assert_eq!(sim.car_state(0)[S_GEAR], -1.0);
        sim.cars[0].state[S_SHIFT] = 0.0;
        sim.step(1.0 / 60.0, INPUT_SHIFT_UP);
        assert_eq!(sim.car_state(0)[S_GEAR], 1.0);
    }

    #[test]
    fn steering_matches_input_direction() {
        let mut right = Simulation::new();
        let mut left = Simulation::new();
        let right_yaw = right.car_state(0)[S_YAW];
        let left_yaw = left.car_state(0)[S_YAW];
        for _ in 0..60 {
            right.step(1.0 / 60.0, INPUT_THROTTLE | INPUT_RIGHT);
            left.step(1.0 / 60.0, INPUT_THROTTLE | INPUT_LEFT);
        }
        assert!(right.car_state(0)[S_YAW] < right_yaw);
        assert!(left.car_state(0)[S_YAW] > left_yaw);
    }

    #[test]
    fn off_track_position_is_not_clamped() {
        let mut sim = Simulation::new();
        let sample = sim.track[0];
        let lateral = TRACK_HALF_WIDTH + 5.0;
        let x = sample.x + sample.nx * lateral;
        let z = sample.z + sample.nz * lateral;
        sim.cars[0].state[S_X] = x;
        sim.cars[0].state[S_Z] = z;
        sim.update_track(0);
        assert!((sim.car_state(0)[S_X] - x).abs() < 0.001);
        assert!((sim.car_state(0)[S_Z] - z).abs() < 0.001);
    }

    #[test]
    fn brakes_to_low_speed() {
        let mut sim = Simulation::new();
        for _ in 0..180 {
            sim.step(1.0 / 60.0, INPUT_THROTTLE);
        }
        for _ in 0..180 {
            sim.step(1.0 / 60.0, INPUT_BRAKE);
        }
        assert!(sim.car_state(0)[S_U].abs() < 8.0);
    }

    #[test]
    fn detects_slipstream() {
        let mut sim = Simulation::new();
        let player = sim.cars[0].state;
        let sy = player[S_YAW].sin();
        let cy = player[S_YAW].cos();
        sim.cars[1].state[S_X] = player[S_X] + sy * 8.0;
        sim.cars[1].state[S_Z] = player[S_Z] + cy * 8.0;
        sim.cars[1].state[S_YAW] = player[S_YAW];
        sim.update_slipstream();
        assert!(sim.cars[0].state[S_SLIP] > 0.5);
    }

    #[test]
    fn collision_transfers_momentum_and_damage() {
        let mut sim = Simulation::new();
        let player = sim.cars[0].state;
        // Put car 1 directly in front of the player, stationary.
        let sy = player[S_YAW].sin();
        let cy = player[S_YAW].cos();
        sim.cars[1].state[S_X] = player[S_X] + sy * 2.5;
        sim.cars[1].state[S_Z] = player[S_Z] + cy * 2.5;
        sim.cars[1].state[S_YAW] = player[S_YAW];
        sim.cars[0].state[S_U] = 12.0;
        sim.step(1.0 / 60.0, 0);
        assert!(sim.car_state(0)[S_IMPACT] > 0.0, "impact flash missing");
        assert!(sim.car_state(0)[S_DMG_BODY] > 0.0, "body damage missing");
        assert!(sim.car_state(1)[S_U].abs() > 0.5, "victim did not get pushed");
    }

    #[test]
    fn mud_accumulates_off_track() {
        let mut sim = Simulation::new();
        let sample = sim.track[0];
        let lateral = TRACK_HALF_WIDTH + 6.0;
        sim.cars[0].state[S_X] = sample.x + sample.nx * lateral;
        sim.cars[0].state[S_Z] = sample.z + sample.nz * lateral;
        for _ in 0..120 {
            sim.step(1.0 / 60.0, INPUT_THROTTLE);
        }
        assert!(sim.car_state(0)[S_MUD] > 0.2, "mud not accumulating");
    }

    #[test]
    fn worn_tires_give_less_grip() {
        let fresh_yaw;
        let worn_yaw;
        {
            let mut sim = Simulation::new();
            for _ in 0..120 {
                sim.step(1.0 / 60.0, INPUT_THROTTLE);
            }
            for _ in 0..120 {
                sim.step(1.0 / 60.0, INPUT_THROTTLE | INPUT_LEFT);
            }
            fresh_yaw = sim.car_state(0)[S_YAW];
        }
        {
            let mut sim = Simulation::new();
            sim.cars[0].state[S_DMG_TIRE] = 1.0;
            for _ in 0..120 {
                sim.step(1.0 / 60.0, INPUT_THROTTLE);
            }
            for _ in 0..120 {
                sim.step(1.0 / 60.0, INPUT_THROTTLE | INPUT_LEFT);
            }
            worn_yaw = sim.car_state(0)[S_YAW];
        }
        let fresh_turn = (fresh_yaw - 0.0).abs();
        let worn_turn = (worn_yaw - 0.0).abs();
        assert!(worn_turn < fresh_turn, "worn tires should corner slower");
    }

    #[test]
    fn suspension_bounces_after_brake_release() {
        let mut sim = Simulation::new();
        for _ in 0..120 {
            sim.step(1.0 / 60.0, INPUT_THROTTLE);
        }
        for _ in 0..60 {
            sim.step(1.0 / 60.0, INPUT_BRAKE);
        }
        let pitched = sim.car_state(0)[S_PITCH].abs();
        for _ in 0..30 {
            sim.step(1.0 / 60.0, 0);
        }
        let settled = sim.car_state(0)[S_PITCH].abs();
        assert!(pitched > 0.005, "no brake dive");
        assert!(settled < pitched, "suspension should settle back");
    }

    #[test]
    fn simulation_is_deterministic() {
        let mut a = Simulation::new();
        let mut b = Simulation::new();
        for _ in 0..120 {
            a.step(1.0 / 60.0, INPUT_THROTTLE | INPUT_RIGHT);
            b.step(1.0 / 60.0, INPUT_THROTTLE | INPUT_RIGHT);
        }
        for i in 0..MAX_CARS {
            assert_eq!(a.car_state(i), b.car_state(i));
        }
    }

    fn isolated_sim(speed: f32, gear: f32) -> Simulation {
        let mut sim = Simulation::new();
        for i in 1..MAX_CARS {
            sim.cars[i].state[S_X] = 10000.0 + i as f32 * 100.0;
            sim.cars[i].state[S_Z] = 10000.0;
        }
        sim.cars[0].state[S_U] = speed;
        sim.cars[0].state[S_GEAR] = gear;
        sim.cars[0].state[S_RPM] = 4000.0;
        sim
    }

    fn sideslip(sim: &Simulation) -> f32 {
        let s = sim.car_state(0);
        s[S_V].atan2(s[S_U].abs().max(0.001))
    }

    #[test]
    fn step_steer_stays_planted_at_speed() {
        for speed in [15.0f32, 25.0, 40.0, 60.0, 80.0] {
            let mut sim = isolated_sim(speed, 3.0);
            let mut max_beta = 0.0f32;
            for i in 0..120 {
                sim.step(1.0 / 60.0, INPUT_LEFT);
                max_beta = max_beta.max(sideslip(&sim).abs());
                if i == 60 {
                    assert!(
                        sim.car_state(0)[S_R].abs() > 0.15,
                        "steering unresponsive at {:.0} m/s",
                        speed
                    );
                }
            }
            assert!(
                max_beta < 0.15,
                "step steer slides at {:.0} m/s: beta {:.3}",
                speed,
                max_beta
            );
        }
    }

    #[test]
    fn downforce_grows_with_speed_squared() {
        assert_eq!(aero_downforce(0.0), 0.0);
        assert!((aero_downforce(20.0) - 4.0 * aero_downforce(10.0)).abs() < 0.001);
        assert!(aero_downforce(60.0) > aero_downforce(40.0));
    }

    #[test]
    fn handbrake_flick_rotates_the_car() {
        let mut sim = isolated_sim(22.0, 2.0);
        for _ in 0..60 {
            sim.step(1.0 / 60.0, INPUT_THROTTLE | INPUT_LEFT | INPUT_HANDBRAKE);
        }
        assert!(sideslip(&sim).abs() > 0.15, "handbrake did not rotate the car");
    }

    #[test]
    fn throttle_cornering_stays_planted() {
        let mut sim = isolated_sim(25.0, 3.0);
        let mut max_beta = 0.0f32;
        for _ in 0..180 {
            sim.step(1.0 / 60.0, INPUT_THROTTLE | INPUT_LEFT);
            max_beta = max_beta.max(sideslip(&sim).abs());
        }
        assert!(max_beta < 0.25, "throttle cornering slides too much: {:.3}", max_beta);
        assert!(sideslip(&sim).abs() < 0.20, "car keeps sliding: beta {:.3}", sideslip(&sim));
    }

    #[test]
    fn handbrake_drift_recovers() {
        let mut sim = isolated_sim(22.0, 2.0);
        for _ in 0..60 {
            sim.step(1.0 / 60.0, INPUT_THROTTLE | INPUT_LEFT | INPUT_HANDBRAKE);
        }
        assert!(sideslip(&sim).abs() > 0.15, "handbrake did not rotate the car");
        for _ in 0..240 {
            sim.step(1.0 / 60.0, 0);
        }
        assert!(sideslip(&sim).abs() < 0.10, "drift did not recover: beta {:.3}", sideslip(&sim));
    }

    #[test]
    fn cornering_without_throttle_stays_in_grip() {
        let mut sim = isolated_sim(20.0, 3.0);
        let mut max_beta = 0.0f32;
        for _ in 0..120 {
            sim.step(1.0 / 60.0, INPUT_LEFT);
            max_beta = max_beta.max(sideslip(&sim).abs());
        }
        assert!(max_beta < 0.20, "cornering without throttle slides: {:.3}", max_beta);
    }
}


