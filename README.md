# FormLab

**Your movement, decoded.** An experimental browser-based movement analyzer powered by **Blood** (compiled to WebAssembly), React, TypeScript, and Vite.

🔗 **Live Demo:** https://5ca796da.formlab-28b.pages.dev

---

## Overview

The camera opens after permission is granted; tap the center button to start or stop a session. The left button opens saved session statistics and previously saved videos. The right button exports a PNG score card. New sessions save only numeric statistics in localStorage; they do not record or persist video. Previously saved videos remain accessible in the Records sheet. Clearing site data or browser storage eviction can remove saved data.

Select **Free Shoot**, **60s Spot-Up**, **30s Crossover Blitz**, or **30s Lateral Agility** from the camera's workout pill before starting. Timed sets finish and save automatically; stopping early saves a session marked as incomplete. The last three seconds and the finish have synthesized audio cues, and target hits have a separate cue. The voice toggle in the score sheet controls spoken feedback, including new target records. Browser audio and speech support may vary.

In the crossover and agility sets, move a visible wrist or ball, or an ankle respectively, into the glowing ring. Rings alternate sides on a hit or after three seconds; a timeout resets the combo. The average reaction time measures elapsed time from a ring appearing to its observed hit. Workout results and reaction times appear in Records and on the exported score card. Timed modes require the Blood Wasm engine. If a browser suspends the camera or page, the countdown uses elapsed time and completes when rendering resumes.

All drill measurements are experimental screen-space estimates. Targets are screen regions, not calibrated court locations; reaction times include tracking and processing delays. Slide distance is reported in image heights, not physical distance, and hip drop is the hip position as a fraction of the shoulder-to-ankle image height. Fastest release is an estimated time for the observed elbow to move from flexed to extended, not a measured ball release. Dribbles and crossovers depend on reliable ball detection; missed detections, occlusion, camera movement, and perspective can affect every metric. New-record callouts compare completed sets of the same target mode on this device only.

The pose overlay adapts to visible upper or full-body joints. A ball/rim detector supplies experimental shot and dribble estimates to the Blood engine, with a JavaScript fallback. A detected hoop takes priority over dribble mode except during Crossover Blitz; otherwise, repeated observed bounces below the hips can select dribble mode. The score, make/miss guesses, ball trajectory, crossover, stance, speed and DPM are screen-space heuristics, not validated measurements. Voice cues are available when supported and can be toggled in the score-card sheet.

**Accuracy and speed limitations:** Pose and ball inference receive camera frames downscaled to at most 384 pixels wide, while the visible video and overlay remain at display resolution. The basketball model still uses its fixed 640×640 tensor, so downscaling does not reduce that model's inference cost. Pose and ball inference are capped at approximately 30 fps; rendering targets 60 fps with Blood's One-Euro smoothing (or a JavaScript fallback). Pose inference runs in a worker where supported and otherwise runs on the main thread; ball inference runs in a worker. Actual rates depend on the device, browser, display, and camera. The detector can miss small, fast, occluded or outdoor balls and hoops. In a limited desktop test it took about 0.9 seconds per frame and detected both ball and rim in only one of 13 sample frames. Dribble detection discards long sampling gaps instead of inventing bounces, so a slow device may register no dribbles. Make/miss results and all scores can be wrong; 60 fps and counting every dribble are not guaranteed. This is not a medical or professional biomechanics tool. The Blood kernel uses preallocated buffers, but browser inference, rendering and data transfers are not zero-copy or allocation-free.

The Blood bridge caches its linear-memory views and recreates them when memory grows. The normal animation callback reuses its application-owned objects and defers inference to a separate task; memory growth, error handling, strings, browser APIs, and inference can still allocate.

Video frames are processed locally and are not uploaded by FormLab. MediaPipe assets are downloaded from jsDelivr and Google, the basketball detector model from Hugging Face, and fonts from Google Fonts. The [basketball detector](https://huggingface.co/subi2288/basketball-dfine-s-640-onnx) is Apache-2.0 and credits the CC-BY-4.0 [Evren indoor basketball dataset](https://huggingface.co/datasets/kenantabak/evren-basketball-court-5class-detection-tr); its indoor training may limit outdoor performance.

---

## Tech Stack

- **Core Compute Engine:** [Blood](https://github.com) (`wasm32-unknown-unknown`)
- **Frontend & UI:** React, TypeScript, Vite, HTML5 `<canvas>`
- **UI:** Independently implemented React components inspired by SerumUI
- **Hosting:** Cloudflare Pages

---

## Project Structure

```text
FormLab/
├── public/                 # Static assets & compiled biomechanics.wasm
├── scripts/
│   └── build-wasm.mjs      # Compiles Blood source to WebAssembly
├── src/
│   ├── blood/              # Blood biomechanics & smoothing engine (.blood)
│   ├── components/         # Session history and previously saved videos
│   ├── engine/             # Wasm bridge, JavaScript fallback and browser tracking
│   └── App.tsx             # Camera HUD and session controls
└── package.json
```

---

## Getting Started

### Prerequisites

- **Node.js** (a version supported by the installed Vite release)
- **Blood CLI** (`blood` toolchain installed and available in your `PATH`)
- A wasm-capable Clang and `wasm-ld`; camera access requires HTTPS or localhost.

### Local Development

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Compile Blood to WebAssembly and start the dev server:**
   ```bash
   npm run build:wasm
   npm run dev
   ```

---

## Building & Deploying (Cloudflare Pages)

1. **Build the production bundle (compiles `.wasm` + TypeScript + Vite):**
   ```bash
   npm run build
   ```

2. **Deploy `dist/` to Cloudflare Pages:**
   ```bash
   npx wrangler pages deploy dist --branch=main
   ```

---

## License

MIT
