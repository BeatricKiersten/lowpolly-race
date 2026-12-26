#![allow(static_mut_refs)]

use core::f32::consts::PI;
use core::mem::MaybeUninit;

pub const MAX_CARS: usize = 4;
pub const STATE_FLOATS: usize = 20;
pub const TRACK_SAMPLES: usize = 256;
pub const TRACK_FLOATS: usize = 7;
pub const TRACK_HALF_WIDTH: f32 = 7.0;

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

const TAU: f32 = 2.0 * PI;
const MASS: f32 = 1800.0;
const INERTIA: f32 = 3400.0;
const AXLE_A: f32 = 1.3;
const AXLE_B: f32 = 1.4;
const WHEEL_RADIUS: f32 = 0.32;
const FINAL_DRIVE: f32 = 3.4;
const GRAVITY: f32 = 9.81;
const MU: f32 = 1.45;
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
}

pub struct Simulation {
    cars: [Car; MAX_CARS],
    track: [TrackSample; TRACK_SAMPLES],
    track_length: f32,
    time: f32,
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
        }; TRACK_SAMPLES];
        for i in 0..TRACK_SAMPLES {
            let t = i as f32 / TRACK_SAMPLES as f32 * TAU;
            track[i].x = 150.0 * t.sin() + 22.0 * (2.0 * t).sin();
            track[i].z = 105.0 * t.cos() + 12.0 * (2.0 * t).cos();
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
        let empty = Car {
            state: [0.0; STATE_FLOATS],
            track_index: 0,
            lap_start: 0.0,
            last_lap: 0.0,
            best_lap: 0.0,
            reverse_timer: 0.0,
        };
        let mut cars = [empty; MAX_CARS];
        for i in 0..MAX_CARS {
            let index = (i * 8) % TRACK_SAMPLES;
            let sample = track[index];
            let lateral = if i % 2 == 0 { -2.0 } else { 2.0 };
            let mut state = [0.0; STATE_FLOATS];
            state[S_X] = sample.x + sample.nx * lateral;
            state[S_Z] = sample.z + sample.nz * lateral;
            state[S_YAW] = sample.tx.atan2(sample.tz);
            state[S_RPM] = 1000.0;
            state[S_GEAR] = 1.0;
            state[S_PROGRESS] = sample.s;
            cars[i] = Car {
                state,
                track_index: index,
                lap_start: 0.0,
                last_lap: 0.0,
                best_lap: 0.0,
                reverse_timer: 0.0,
            };
        }
        Self {
            cars,
            track,
            track_length: length,
            time: 0.0,
        }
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
        let steer_input = if (input & INPUT_RIGHT) != 0 {
            -1.0
        } else if (input & INPUT_LEFT) != 0 {
            1.0
        } else {
            0.0
        };
        let max_steer = 0.48 / (1.0 + s[S_U].abs() * 0.065);
        let steer_target = steer_input * max_steer;
        s[S_STEER] += (steer_target - s[S_STEER]) * (dt * 5.0).min(1.0);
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
        let torque = torque_curve(s[S_RPM]) * 1.25;
        let mut drive = 0.0;
        if s[S_SHIFT] <= 0.0 && s[S_RPM] < 6500.0 {
            if gear > 0 {
                drive = throttle_f * torque * ratio * FINAL_DRIVE * 0.9 / WHEEL_RADIUS;
            } else if gear < 0 {
                drive = -brake_f * 3600.0;
            }
        }
        let mut brake_force = 0.0;
        if gear > 0 && brake && s[S_U] > 0.3 {
            brake_force = 14000.0 * brake_f;
        }
        if gear < 0 && throttle && s[S_U] < -0.3 {
            brake_force = 10000.0;
        }
        if handbrake {
            brake_force += 5000.0;
        }
        brake_force = brake_force.min(MASS * s[S_U].abs() / dt);
        let slip = s[S_SLIP].clamp(0.0, 1.0);
        let drag = 0.5 * 1.2 * 0.42 * s[S_U] * s[S_U].abs() * (1.0 - 0.35 * slip);
        let rolling = (180.0 + if s[S_OFF_TRACK] > 0.5 { 700.0 } else { 0.0 }) * s[S_U].signum();
        let engine_brake = if !throttle && gear > 0 && s[S_U].abs() > 1.0 {
            450.0 * s[S_U].signum()
        } else {
            0.0
        };
        let mut fx = drive - drag - rolling - engine_brake - brake_force * s[S_U].signum();
        fx = fx.clamp(-12000.0, 12000.0);
        let slip_speed = s[S_U].abs().max(2.0);
        let alpha_f = (s[S_V] + AXLE_A * s[S_R]).atan2(slip_speed) - s[S_STEER];
        let alpha_r = (s[S_V] - AXLE_B * s[S_R]).atan2(slip_speed);
        let low_speed = (s[S_U].abs() / 4.0).min(1.0);
        let fz_f = MASS * GRAVITY * AXLE_B / (AXLE_A + AXLE_B);
        let fz_r = MASS * GRAVITY * AXLE_A / (AXLE_A + AXLE_B);
        let max_f = MU * fz_f;
        let max_r = MU * fz_r;
        let long_f = (drive.abs() * 0.35 + brake_force * 0.35).min(max_f * 0.95);
        let long_r = (drive.abs() * 0.45 + brake_force * 0.45).min(max_r * 0.95);
        let lat_cap_f = max_f * (1.0 - (long_f / max_f).powi(2)).sqrt().max(0.15);
        let lat_cap_r = max_r * (1.0 - (long_r / max_r).powi(2)).sqrt().max(0.15);
        // Speed-sensitive grip: keeps the car planted at high speed so it no
        // longer snaps into a drift, while still allowing deliberate slides.
        let grip_boost = 1.0 + 0.22 * (s[S_U].abs() / 30.0).min(1.0);
        let lat_cap_f = (lat_cap_f * grip_boost).min(max_f * 1.35);
        let lat_cap_r = (lat_cap_r * grip_boost).min(max_r * 1.35);
        let fyf = (-105000.0 * alpha_f).clamp(-lat_cap_f, lat_cap_f) * low_speed;
        let mut fyr = (-125000.0 * alpha_r).clamp(-lat_cap_r, lat_cap_r) * low_speed;
        if handbrake {
            fyr *= 0.5;
        }
        let u_dot = fx / MASS + s[S_V] * s[S_R];
        let v_dot = (fyf * s[S_STEER].cos() + fyr) / MASS - s[S_U] * s[S_R];
        let r_dot = (AXLE_A * fyf * s[S_STEER].cos() - AXLE_B * fyr) / INERTIA
            - s[S_R] * (0.85 + 0.006 * s[S_U].abs());
        s[S_U] += u_dot * dt;
        s[S_V] += v_dot * dt;
        s[S_R] += r_dot * dt;
        if s[S_U].abs() > 88.0 {
            s[S_U] = 88.0 * s[S_U].signum();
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
        s[S_THROTTLE] = throttle_f;
        s[S_BRAKE] = brake_f;
        s[S_PITCH] = (-u_dot * 0.010).clamp(-0.09, 0.09);
        s[S_ROLL] = (v_dot * 0.016).clamp(-0.14, 0.14);
        s[S_SHIFT] = (s[S_SHIFT] - dt).max(0.0);
        self.cars[index].state = s;
        self.cars[index].reverse_timer = reverse_timer;
    }

    fn ai_input(&self, index: usize) -> u32 {
        let car = &self.cars[index];
        let s = &car.state;
        let look = (car.track_index + 10) % TRACK_SAMPLES;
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
        let current = &self.track[car.track_index];
        let lateral = (s[S_X] - current.x) * current.nx + (s[S_Z] - current.z) * current.nz;
        error -= lateral * 0.035;
        let mut input = 0;
        if error > 0.01 {
            input |= INPUT_LEFT;
        } else if error < -0.01 {
            input |= INPUT_RIGHT;
        }
        let ahead = &self.track[(car.track_index + 20) % TRACK_SAMPLES];
        let dot = (current.tx * ahead.tx + current.tz * ahead.tz).clamp(-1.0, 1.0);
        let curvature = dot.acos();
        let mut target_speed = (28.0 - curvature * 40.0).clamp(12.0, 28.0);
        if s[S_OFF_TRACK] > 0.5 || error.abs() > 0.25 {
            target_speed = target_speed.min(10.0);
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
        for i in 0..MAX_CARS {
            for j in (i + 1)..MAX_CARS {
                let a = self.cars[i].state;
                let b = self.cars[j].state;
                let dx = b[S_X] - a[S_X];
                let dz = b[S_Z] - a[S_Z];
                let dist = (dx * dx + dz * dz).sqrt();
                if dist > 0.0001 && dist < 2.8 {
                    let nx = dx / dist;
                    let nz = dz / dist;
                    let overlap = (2.8 - dist) * 0.5;
                    self.cars[i].state[S_X] -= nx * overlap;
                    self.cars[i].state[S_Z] -= nz * overlap;
                    self.cars[j].state[S_X] += nx * overlap;
                    self.cars[j].state[S_Z] += nz * overlap;
                    self.cars[i].state[S_U] *= 0.88;
                    self.cars[j].state[S_U] *= 0.88;
                    self.cars[i].state[S_R] *= 0.5;
                    self.cars[j].state[S_R] *= 0.5;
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
}
