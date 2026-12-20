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

## Connect Agent

Open the project in its original tab or installed Cutroom app. Click **Connect Agent → Copy connection request** and paste into a local agent chat. Paste the agent’s one-time code into the dialog, choose whether to allow individual rendered frames, and click **Connect to this project**. Use the connected indicator to inspect recent activity or disconnect.

A [local companion](agent/README.md) bridges one editor session to an MCP client over loopback. It uses the same editing handlers as WebMCP and works without browser automation or a WebMCP flag. The agent can read the current cut, receive changes, leave notes, and propose draft transactions. Review → Assistant shows the proposal. Only a person in the editor can apply it through this connection. Use **Disconnect** to end a session. The tab reconnects after a refresh or brief interruption. **Remember this device** saves a revocable credential for this project for 30 days. Start the companion again and choose **Reconnect** to skip code entry. Use **Disconnect and forget device** while connected to revoke trust. See the companion guide for offline removal.

**Review → Activity** shows progress, public summaries and decisions for this session. A purple marker identifies the agent’s current position without changing playback. In draft lanes, green means added, amber means changed and red means removed. Click a draft segment to inspect it. **Inspect changes** shows individual fields and before/after values. Notes added while reviewing a draft survive application. Editing the underlying timeline makes the draft stale.

## WebMCP (Browser AI Agent Tools)

When the browser provides `document.modelContext`, Cutroom registers twenty semantic tools for browser AI agents. Registration uses the standard `registerTool` API with an `AbortSignal` and cleans up on unmount. When the API is unavailable, Cutroom does nothing.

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
| `get_review_state` | `readOnlyHint` | Read review notes, revision, versions, pending proposal, last decision and sound names. Optional sinceVersion returns changed clip and track fields. |
| `review_note` | `consequentialHint` | Add a timestamped note or mark one resolved or reopened. |
| `edit_transaction` | `consequentialHint` | Validate up to 40 timeline operations on a draft and propose or commit them together. |
| `timeline_version` | `consequentialHint` | Save a named checkpoint or restore a cut using restoreId. |
| `add_sound_effect` | `consequentialHint` | Place a built-in effect by name and timeline second. Volume defaults to 35%. |

### Human and agent review

Use one visible editor tab for both participants. The installed PWA is optional. An external agent needs access to the actual running tab. A separate browser profile has its own local projects. Avoid simultaneous edits from multiple windows. To switch browsers, download a .cutroom file from Review → History and import it in the other browser.

1. Select a media clip and pin a note in Review → Notes. The source timestamp follows trims, splits and ripple edits. Removed footage can leave detached notes. Repeated uses of the same source can be ambiguous. Without selected media a note stays at its timeline time. Use Ask AI to prefill a local request or Copy brief to share open feedback manually.
2. The agent reads get_review_state and get_timeline_state in the same tab. Use timeline_version with the current revision and a label to checkpoint before a manual pass. Re-read the revision after changes. Pass sinceVersion to compare against that checkpoint.
3. Submit edit_transaction with the revision, label and ordered steps. Example steps are `[{"tool":"add_sound_effect","args":{"name":"Click","start":1}},{"tool":"add_motion_graphic","args":{"text":"Welcome","start":1,"duration":2}}]`. Default proposals show a scrub preview in Review → Assistant. Apply once or discard. Draft preview is visual only. Stale proposals cannot be accepted. A single undo reverses the accepted batch.
4. Poll get_review_state during an active review for lastDecision and notes. No external agent is automatically awakened. Pending proposals, the last decision and local chat are session-only. Notes and the latest 20 timeline checkpoints persist with the project. Restoring a checkpoint replaces the timeline and saves the current cut first. Removed originals must be recovered before restoring dependent checkpoints. Archives skip versions with missing media.
5. For explicitly delegated direct edits, propose:false commits immediately and returns a rollbackId. Individual timeline tools commit directly and create a checkpoint. File imports, downloads, seeking and discussion stay outside the transaction boundary.

### Local assistant

Open Review → Assistant. Quick edits use the same handlers as WebMCP and require no chat model. Speech recognition has its own Whisper download. Try “zoom in 2x for 3 seconds and add a click”, “add pop captions”, “remove pauses” or “normalize audio” before downloading a model. Load local AI defaults to Qwen3 0.6B int8 (about 618 MB) in a single-thread CPU worker. The optional 1.7B WebGPU model (about 1.43 GB) needs shader-f16. If GPU startup fails the editor releases that worker and retries with the CPU model. If memory still runs out, free up memory and retry or keep using the built-in commands. Allow additional working memory. Prompts and inference stay in the browser. The assistant receives selection metadata, playhead, available sound names and recent chat. It cannot see the video or listen to it. Only allowlisted actions reach the draft. Review results before applying, especially on the smaller model. Unload releases the worker.

**Continuous collaboration** opts the open project into local replies. Pin a new note under Notes. The local assistant uses the note’s clip and time, stages a draft for recognized commands and uses the loaded model for free-form requests. Questions and requests for clarification appear as agent notes. A second note waits for the first decision. Existing notes, resolved notes and agent replies do not start another turn. Switching projects or reloading turns the listener off. Keep an external agent service active if you want it to react to companion events instead. Avoid running two automatic responders at once.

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

Both export tools trigger a download. The latest file is also available from `a#cutroom-last-export` for ten minutes or until replaced. Keep archives private because they include every asset, even unused footage. Open a trusted .cutroom file alone with Import to restore a new project with fresh media IDs. New archives use version 2 so older editors cannot silently lose links to saved checkpoints and frame notes. This editor still imports version 1. Both formats use a four-byte big-endian manifest length, a UTF-8 JSON manifest (64 MiB maximum) and the concatenated original files. Proxies are regenerated locally.

To test in Chrome 152 or later, enable `chrome://flags/#enable-webmcp-testing`, restart the browser, open Cutroom, then inspect the page with DevTools and open **Application → WebMCP**.

## Checks

```sh
npm test
npm run build
```

With Vite running, open [the browser checks](http://127.0.0.1:5173/tests/browser.html) and click **Run media checks**. That isolated page uses generated media streams to test recording, OPFS, waveform generation and encoding. It requires no physical device. The test page is excluded from the production build.

See [verification notes](VERIFICATION.md) for measured outputs and unverified device paths. [Sample asset notes](ASSETS.md) include image prompts. Run `node scripts/score.mjs` to regenerate the soundtrack and effects.
