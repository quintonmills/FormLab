# FormLab

A browser-based movement-analysis prototype. `npm install`, `npm run build`, then `npm run dev`. Open the URL printed by Vite. Camera access requires HTTPS or localhost. To deploy the static `dist` directory, use `npx wrangler pages deploy dist`.

`npm run build:wasm` builds the Blood 0.0.28 One-Euro smoothing kernel. It finds `blood` on PATH or in `~/.blood/bin`; set `BLOOD` to override. A wasm-capable Clang and `wasm-ld` are required. The app uses a JavaScript One-Euro fallback if Wasm fails to load. `npm test` compares the two smoothing implementations and exercises demo rep transitions.

The camera opens automatically after browser permission is granted; no recording starts until Record is tapped. Camera and uploaded video are processed locally, but the MediaPipe runtime and model are downloaded from jsDelivr and Google on first use; fonts are downloaded from Google Fonts. No video is uploaded by FormLab. Camera permission and model download errors are shown on screen; tap Record to retry.

Visible joints are drawn independently, and a briefly missed joint may remain on screen for up to 300 ms. Scoring uses only currently observed joints: shot scoring needs the shooting shoulder, elbow and wrist; squat scoring needs the shoulder, hip, knee and ankle. Missing joints are shown as unavailable, and a rep in progress is cancelled if its required joints disappear.

Tap Record to start a shot session using the Pro Guard benchmark. The left button opens past recordings; the right button selects a video to analyze. Stop the current session before opening either. Stop opens the session summary; the camera preview remains available. Scores and angles are averaged over detected shots at release. The form score and match are the same heuristic, not two independent measurements. The share action uses a PNG with Web Share where supported; otherwise it shares the challenge link or offers a PNG download and copyable link.

Camera sessions are recorded locally in this browser using MediaRecorder and IndexedDB; they are not uploaded. New camera recordings include the green pose overlay when tracking is visible, but no audio; older recordings remain unchanged. Camera recording requires canvas capture support. Imported clips are analyzed but not recorded again. Past recordings can be played, downloaded, or deleted from the left button; clearing browser site data, private browsing, or browser storage eviction can remove them. Storage limits and video formats vary by browser, and playback of an interrupted recording is not guaranteed.

## Important limitations

This is a prototype, not a validated biomechanics or medical tool. Joint angles are 2D screen-space estimates, subject to camera position, occlusion, landmark quality, and perspective. The dotted arm-direction guide and displayed arm angle are **not** ball trajectory or a measured ball release. The illustrative blueprint score uses instantaneous heuristic targets, not professional athlete motion curves. Automatic phase counting is a simple threshold heuristic. Tracking and processing rates depend on the device; 60 fps is not guaranteed. Blood runs One-Euro smoothing and phase detection; kinematics, scoring and drawing run in JavaScript. No claim is made of zero-copy or zero allocations per frame.

SerumUI's visual language inspired the styling; the React components are independently implemented and are not Blood SerumUI components.
