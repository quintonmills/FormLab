# FormLab

**Your movement, decoded.** Real-time 60fps AI Sports Biomechanics & Workout Form Analyzer powered by the **Blood** programming language (compiled to WebAssembly), **React**, **TypeScript**, and **Vite**.

🔗 **Live Demo:** [https://pages.dev](https://pages.dev)

---

## Overview

FormLab turns any smartphone or laptop camera into a zero-latency personal biomechanics coach—running 100% locally in the browser with **zero cloud video uploads** and **zero garbage-collection stutters**.

- **Blood + WebAssembly Kinematic Engine (`biomechanics.wasm`):** Processes pose keypoints at 60fps in shared linear memory (`Float32Array`), running real-time One-Euro/Kalman smoothing filters, joint-angle calculations, and Pro Blueprint comparison scoring.
- **Mobile-First 3-Tab Camera HUD:**
  - **Train:** Full-screen camera view with a 60fps neon skeletal outline, live release-arc trajectory, hands-free rep/shot detection, and voice feedback.
  - **Film:** Auto-clipped workout replays with toggleable biomechanical overlays, side-by-side Pro Ghost comparisons, and 1-tap social sharing.
  - **Stats:** Local session tracking (`IndexedDB` / `localStorage`) for Form Score consistency and personal bests—no account required.
- **Zero-Server Unit Economics:** All frame smoothing, physics math, and canvas compositing execute client-side directly on the user's device.

---

## Tech Stack

- **Core Compute Engine:** [Blood](https://github.com) (`wasm32-unknown-unknown`)
- **Frontend & UI:** React, TypeScript, Vite, HTML5 `<canvas>`
- **UI Primitives:** [SerumUI](https://pages.dev)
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
│   ├── components/         # Camera HUD, Canvas overlay, Film & Stats views
│   ├── engine/             # Shared Wasm memory bridge & JS fallback benchmark
│   └── App.tsx             # Main 3-tab mobile application shell
└── package.json
```

---

## Getting Started

### Prerequisites

- **Node.js** (v18+)
- **Blood CLI** (`blood` toolchain installed and available in your `PATH`)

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
