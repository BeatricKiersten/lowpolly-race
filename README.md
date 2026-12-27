# Lowpolly Race

Prototype arcade racer low-poly dengan simulasi Rust yang dikompilasi ke WebAssembly. Physics berjalan pada fixed step 60 Hz dan rendering dapat mengikuti refresh rate layar.

## Fitur

- Bicycle-model vehicle physics dengan grip lateral, drag, rolling resistance, off-track resistance, downforce berbasis kecepatan, dan assist handling arcade.
- Manual 6-speed transmission dengan reverse, rev limiter, dan engine braking.
- Slipstream berbasis jarak dan sudut antar mobil.
- Tiga mobil AI serta car-to-car collisions.
- First- dan third-person camera dengan mouse look dan speed FOV.
- Track spline, curbs, start line, trees, dan low-poly cars.
- Empat mobil rally dengan livery (racing stripe, number roundel) serta detail aero: canard, roof scoop, exhaust, tow strap, hood pins, dan side intake.
- WebGL2 untuk mode Low dan WebGPU untuk mode High dengan lighting, specular, dan fog.

## Kontrol

- `W` / `↑`: throttle
- `S` / `↓`: brake; di gear R menjadi throttle reverse
- `A D` / `← →`: steering
- `Space`: handbrake
- `Q` / `E`: downshift / upshift, termasuk masuk dan keluar reverse
- `C`: toggle first-person / third-person camera
- Drag mouse: camera look
- `P`: pause
- `R`: reset
- `G`: toggle WebGL2 / WebGPU

## Build dan test

Butuh Rust dengan target `wasm32-unknown-unknown`, Node.js, dan Python 3 untuk server lokal.

```sh
rustup target add wasm32-unknown-unknown
npm test
npm run check
npm run serve
```

Buka `http://127.0.0.1:8080`. File `public/lowpoly_race.wasm.base64` digenerate oleh build agar prototype bisa dijalankan dari static host tanpa install toolchain. File binary `.wasm` tetap di-generate lokal dan tidak di-commit.

## Arsitektur

- `src/lib.rs`: simulasi, track, AI, physics, dan export Wasm.
- `public/main.js`: fixed-step loop, input, camera, dan HUD.
- `public/geometry.js`: mesh low-poly dan transformasi mobil.
- `public/renderer.js`: renderer WebGL2 dan WebGPU.
- `tests/sim.test.mjs`: smoke test terhadap WASM yang benar-benar diinstantiate.

Mode High hanya mengubah renderer dan density scenery; simulasi tetap identik.
