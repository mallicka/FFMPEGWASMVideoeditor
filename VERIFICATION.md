# Cutroom verification

Tested locally in gstack Chromium using both Vite and the built static application. The test browser profile was separate from the user's normal browser. No personal recordings or media were used.

| Check | Observed result |
| --- | --- |
| [Development editor](http://127.0.0.1:5173/) | Created and switched projects, reloaded the timeline, imported MP4, JPEG and WAV, and checked vertical framing, clip trims, playback, split, undo, speed, freeze, keyframes, canvas transforms, audio detachment, track insertion, and media removal. |
| [Built editor](http://127.0.0.1:4173/) | Checked the first-run project, clipboard operations, 4K export and English speech transcription. |
| [Synthetic capture checks](http://127.0.0.1:5173/tests/browser.html) | All 18 assertions passed, including two concurrent video tracks, microphone audio, OPFS readback, thumbnails, waveforms, timeline insertion, decoded pixels and signal in exported audio. |
| [Speech and editing](http://127.0.0.1:5173/) | Whisper returned eight timed words from generated speech. Removing one word cut the overlapping video and reduced the transcript to seven words. Undo restored the edit. A one-second gap in a separate tone fixture yielded 0.86 seconds of removable silence with margins. |
| [Responsive layout](http://127.0.0.1:5173/) | Inspected 1440 × 900, 1366 × 768, 1280 × 800, 1280 × 720 and 390 × 844. Fixed timeline overflow and automatic title fitting for portrait videos. |
| WebGPU | The headless browser returned no WebGPU adapter, so the browser tests exercised the Canvas fallback. Ran the same WGSL pipeline separately with Dawn on Metal. Compilation returned zero messages. Green and red test pixels produced transparent black and opaque red. |
| Automated model checks | All 12 tests passed, including sparse keyframes after resetting transforms and millisecond subtitle round trips. |

Final browser console errors on the editor and the synthetic capture page were `[]`. Earlier checks caught a missing Whisper attention output, a timestamp outside the audio duration, and a reset crash with missing keyframe arrays. Each was corrected and retested.

## Files inspected independently

| Render | Evidence |
| --- | --- |
| Full sample | FFprobe reported 900 H.264 frames, 1280 × 720 at 30 fps, 30 seconds with stereo AAC. An extracted filmstrip showed all five scenes, titles and slide transition. |
| Vertical MP4 | 90 H.264 frames, 720 × 1280 at 30 fps, stereo AAC. |
| Vertical WebM | 540 × 960 VP9 at 30 fps, stereo Opus. Extracted a frame to check the burned-in captions. |
| 4K fixture | 3840 × 2160 H.264 at 60 fps, 60 frames in one second. The media bin also reported a ready proxy. |

## Scope of testing

Native camera, microphone, screen-sharing consent dialogs and the operating system's save picker still need a physical-device pass. The native picker did not complete in headless Chromium. The browser download route was exercised end to end. Browser WebGPU compositing, sustained 60 fps on slower devices, very long source files and other browser families remain unverified.

Local run artifacts are in `.gstack/browse-reports/studio/`, including `screenshots/final.png` and `Pacific-Coast-Road-Trip.mp4`. They are intentionally excluded from source control.


## PWA and offline operation

Built the production PWA and ran it through gstack Chromium on a temporary loopback origin. Confirmed a controlling service worker and 51 unique precache entries. Requested the speech WASM once online to populate its separate on-demand cache.

Stopped the server completely and reloaded. The editor and sample playback worked. A request for bytes 4–19 of the sample WAV returned HTTP 206 and exactly 16 bytes. The manifest, full video and cached WASM were available. Importing a new MP4 and exporting it at 720p succeeded offline. FFprobe confirmed 90 H.264 frames at 30 fps and two AAC channels. No console errors appeared. The native OS install dialog and offline Whisper inference were outside this test.
