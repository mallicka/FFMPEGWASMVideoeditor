# Cutroom

A local, single-user video editor built with Vite, React, TypeScript, Zustand, TanStack Hotkeys and Mediabunny. The editor runs in the browser. The web server only serves static files. No API keys, accounts, render servers or FFmpeg installation are needed.

## Run

Use a recent Node release with npm. The tested environment used Node 26.

```sh
npm ci
npm run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

Open [Cutroom](http://127.0.0.1:5173/) in a current desktop Chromium browser. Keep the same browser profile and address, including the port, to see the same projects. Use HTTPS for a remote static host. For a production build, run `npm run build` and serve `dist/` at the site root.

## Install and use offline

Open the production site in Chrome or Edge and choose **Install** when offered in Cutroom or the browser menu. On iPhone or iPad, use **Share → Add to Home Screen**. Installation support and video codec support vary by device.

Let the first visit finish online. The production service worker serves the editor, processing workers, fonts, icons, and sample media from a revisioned cache first. New releases take effect after you close all Cutroom windows and tabs and reopen the app. No active editing session is automatically reloaded.

Run **Generate captions** online once before using transcription offline. The speech runtime uses an on-demand Workbox CacheFirst route and Transformers.js manages its own model cache. Other editing and export features work without the model. The app never adds private imports or exports to its service worker cache.

The service worker is disabled during development. To test installation locally, run `npm run build` followed by `npm run preview -- --host 127.0.0.1`. The preview server, development server and deployed domain each have separate browser storage.

## Make a first cut

1. Press Space to play the built-in road trip project. Use the project name to rename, duplicate, switch or create a project. That dialog also has timeline FPS, background color and the active color-processing backend.
2. Drop files into the window or choose **Media → Import**. The first file in an empty project goes onto the timeline. Click a thumbnail to add another clip or drag it to a compatible lane. The file menu offers source preview and conversion.
3. Drag in the ruler to scrub. Trim the sides of a clip, drag it to another lane, or select **Add track** to stack overlays. Shift temporarily bypasses snapping while dragging. Ripple operations remove the same time range across unlocked tracks. Lock tracks that should stay put.
4. Click a visible layer in the viewer. Corner handles resize it, edge handles crop it and the circular handle rotates it. Center guides help with alignment. Use the inspector for exact values. Tap a diamond, move the playhead, then change the value to animate it. The Keyframes section switches between linear and eased interpolation.
5. Add a title, sound effect or motion preset from the left rail. Apply a transition to the incoming clip. Put neighboring clips edge to edge. If the outgoing shot has no spare source frames, its final frame holds through the transition.
6. Select a clip containing speech and open **Captions**. Generate timed English words, remove fillers or individual words, or detect pauses and review their total length before cutting. Subtitle files can also be imported and exported. Review machine-generated timings before exporting.
7. Use **Audio** in the inspector for volume, fade timing, muting and detaching audio. The mixer in the timeline toolbar changes track gain. The volume next to Play only affects monitoring.
8. For shorts, choose **9:16** above the canvas and reframe each shot. **Fill** covers the canvas, **Fit** shows the whole source. **Record** can save the screen and webcam as independent layers with optional microphone input. For screen capture, microphone audio replaces shared tab audio when enabled.
9. Choose **Export**. MP4 uses H.264 and AAC, WebM uses VP9 and Opus, and WAV uses stereo PCM. The quality setting changes the video bitrate. Use **Choose save location** to write directly to a file, or turn it off for an ordinary browser download using OPFS scratch space.

## Shortcuts

Mod means Command on macOS or Ctrl on Windows and Linux.

| Keys | Action |
| --- | --- |
| Space | Play or pause |
| J / K / L | Reverse, stop or forward. Repeat J or L for faster playback |
| Left / Right | Step one frame |
| Up / Down | Previous or next edit |
| Home / End | Start or end |
| A / B | Select or blade tool |
| Mod B | Split at playhead |
| Mod C / X / V | Copy, cut or paste at playhead within the project |
| Mod D | Duplicate |
| Delete or Backspace | Delete clip |
| Shift Delete | Ripple delete |
| Mod Z / Mod Shift Z | Undo or redo |
| N / M | Toggle snapping or a marker |
| Ctrl, Command or Alt + wheel | Zoom at the cursor |
| Shift Z | Fit timeline |
| Mod S / Mod E | Save or export |
| ? | Show shortcuts |

## Storage and performance

- Projects and thumbnails live in IndexedDB. Imported originals, recordings and proxies live under the browser's origin-private file system. Clearing site data, changing profiles or browser eviction can make projects unavailable. Keep backups of originals and exported work. Undo history is session-only.
- Removing media from the bin keeps it available for undo. In **Projects**, clear the removed files and undo history to reclaim space. Files referenced by other saved projects are retained.
- The preview worker coalesces seeks and transfers completed bitmaps to the viewer. The export worker uses the same OffscreenCanvas compositor with original sources. WebGPU handles color curves, grading and chroma key. A pixel-based fallback runs when a WebGPU adapter is unavailable.
- The media worker generates thumbnails and waveforms. A separate instance builds 540p proxies for high-resolution, high-bitrate or high-frame-rate video. The playback worker mixes bounded PCM windows and Web Audio schedules the result. The UI playhead runs on the display clock. Complex effects, reverse seeking and long projects can still drop preview frames.
- The optional speech worker downloads Xenova/whisper-tiny.en from Hugging Face on first use and uses Transformers.js with a WebGPU or WASM backend. Audio stays in the browser. Model downloads need network access and use browser cache space. Long speech selections require additional memory.
- Actual import and export support depends on the browser's available decoders and encoders. Conversion requires a decodable input. Chroma key handles a chosen background color. The editor does not include a general-purpose person segmentation model or collaborative cloud editing.

## WebMCP (Browser AI Agent Tools)

When the browser provides `document.modelContext`, Cutroom registers fifteen semantic tools for browser AI agents. Registration uses the standard `registerTool` API with an `AbortSignal` and cleans up on unmount. When the API is unavailable, Cutroom does nothing.

| Tool | Annotations | Purpose |
| --- | --- | --- |
| `get_timeline_state` | `readOnlyHint` | Read project settings, tracks, assets, clips, and optional captions and transcripts. |
| `split_and_trim_clip` | | Split a clip and/or trim its start or end, with optional ripple. |
| `ripple_delete_range` | | Delete a timeline range and close the gap on unlocked tracks. |
| `remove_pauses` | | Detect silent pauses in a clip with audio and remove them. |
| `edit_captions` | | Update caption text, delete transcript words, or style all unlocked captions. |
| `add_overlay_or_broll` | | Add a text overlay or asset clip with an optional motion preset. |
| `seek_and_preview` | `readOnlyHint` | Move the playhead to a clamped timeline position. |
| `export_video` | `consequentialHint` | Export the project to MP4, WebM or WAV and download the file. |
| `import_media` | `consequentialHint` | Import files staged on `#cutroom-webmcp-files`. Set `append: false` for gallery only. |
| `generate_captions` | `consequentialHint` | Transcribe a clip locally with English Whisper or pass ordered `words` with text, start and end in clip-local seconds. |
| `add_zoom_keyframes` | `consequentialHint` | Append or replace zooms with local time, duration, 1–8× scale and normalized x/y coordinates. |
| `apply_transition` | `consequentialHint` | Set an incoming transition, such as Wipe, and duration in seconds. |
| `add_motion_graphic` | `consequentialHint` | Animate text or an image asset on a new layer using pop, rise or fade. |
| `enhance_audio` | `consequentialHint` | Set gain from the isolated stereo sample peak (default −2 dB, max 200% gain) and optional fadeIn/fadeOut in seconds. Existing volume automation is protected. |
| `export_project` | `consequentialHint` | Download an editable .cutroom project with original media. |

### Native workflow

Start a blank project. Use the browser's file picker or browser automation to set files on the hidden staging input. A page cannot read arbitrary host paths. Call `import_media`, inspect `get_timeline_state`, and refresh clip IDs after cuts. Clip-local times start at zero after trimming. Overlay start times use the project timeline. Whisper downloads model weights on first use. For other languages, provide your own timed words.

```js
const m = document.modelContext
const tools = await m.getTools()
const run = async (name, args = {}) => {
  const raw = await m.executeTool(tools.find(t => t.name === name), args)
  const result = typeof raw === 'string' ? JSON.parse(raw) : raw
  const data = JSON.parse(result.content[0].text)
  if (result.isError || data.error) throw Error(data.error)
  return data
}
const project = await run('get_timeline_state')
console.table(project.clips)
```

Both export tools trigger a download. The latest file is also available from `a#cutroom-last-export` for ten minutes or until replaced. Keep archives private because they include every asset, even unused footage. Open a trusted .cutroom file alone with Import to restore a new project with fresh media IDs. Version 1 stores a four-byte big-endian manifest length, a UTF-8 JSON manifest (64 MiB maximum) and the concatenated original files. Proxies are regenerated locally.

To test in Chrome 152 or later, enable `chrome://flags/#enable-webmcp-testing`, restart the browser, open Cutroom, then inspect the page with DevTools and open **Application → WebMCP**.

## Checks

```sh
npm test
npm run build
```

With Vite running, open [the browser checks](http://127.0.0.1:5173/tests/browser.html) and click **Run media checks**. That isolated page uses generated media streams to test recording, OPFS, waveform generation and encoding. It requires no physical device. The test page is excluded from the production build.

See [verification notes](VERIFICATION.md) for measured outputs and unverified device paths. [Sample asset notes](ASSETS.md) include image prompts. Run `node scripts/score.mjs` to regenerate the soundtrack and effects.
