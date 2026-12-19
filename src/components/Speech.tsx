import { useEffect, useRef, useState } from 'react'
import { Captions, Scissors } from 'lucide-react'
import {
  ripple,
  parseSubtitles,
  projectCaptions,
  subtitles,
  timecode,
  type Clip,
  type Word,
} from '../model'
import {
  assetOf,
  edit,
  newTrack,
  notify,
  previewMatches,
  seek,
  select,
  selected,
  state,
  trackOf,
  ui,
  update,
  useStore,
} from '../store'
const filler = (w: Word) => /^(um+|uh+|erm+|ah+|hmm+)[,.!?]*$/i.test(w.text.trim())
function applyPadding(raw: [number, number][], paddingMs: number): [number, number][] {
  const pad = Math.max(0, paddingMs) / 1000
  return raw.map(([a, b]) => [a + pad, b - pad] as [number, number]).filter(([a, b]) => b > a)
}
function SubtitleFiles() {
  const p = useStore((s) => s.p)
  const input = useRef<HTMLInputElement>(null)
  const download = () => {
    const url = URL.createObjectURL(new Blob([subtitles(p)], { type: 'application/x-subrip' }))
    const a = document.createElement('a')
    a.href = url
    a.download = p.name + '.srt'
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 15000)
  }
  const read = async (f: File) => {
    const source = await f.text()
    const { track, tracks } = newTrack('text')
    const cues = parseSubtitles(source, track.id, p.ratio)
    if (!cues.length) {
      notify('No timed cues found in the file.')
      return
    }
    if (state().p !== p) return
    edit({ tracks, clips: [...p.clips, ...cues] })
    select(cues[0])
    seek(cues[0].start)
  }
  return (
    <div className="row">
      <input
        ref={input}
        hidden
        type="file"
        accept=".srt,.vtt"
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) void read(f)
          e.target.value = ''
        }}
      />
      <button className="outline grow" onClick={() => input.current?.click()}>
        Import SRT
      </button>
      <button className="outline grow" disabled={!p.clips.some((c) => c.caption)} onClick={download}>
        Save SRT
      </button>
    </div>
  )
}
function CaptionList() {
  const p = useStore((s) => s.p)
  const id = useStore((s) => s.selected)
  const cues = p.clips.filter((c) => c.caption).sort((a, b) => a.start - b.start)
  if (!cues.length) return null
  return (
    <div>
      <h4>Captions · {cues.length}</h4>
      <div className="captionlist">
        {cues.map((cue) => (
          <div
            key={cue.id}
            className={'captioncue' + (cue.id === id ? ' selected' : '')}
          >
            <button
              type="button"
              className="captioncue-time"
              onClick={() => {
                select(cue)
                seek(cue.start)
              }}
            >
              {timecode(cue.start, p.fps, true)}
            </button>
            <input
              aria-label="Caption text"
              value={cue.text || ''}
              onChange={(e) =>
                update(
                  cue,
                  { text: e.target.value, wordStyle: false, edited: true, words: undefined },
                  'captiontext',
                )
              }
            />
          </div>
        ))}
      </div>
    </div>
  )
}
export function Speech() {
  const p = useStore((s) => s.p),
    c = useStore(selected),
    preview = useStore((s) => s.silencePreview),
    a = assetOf(c)
  const [status, message] = useState(''),
    [threshold, db] = useState(-38),
    [minimum, ms] = useState(0.5),
    [paddingMs, setPaddingMs] = useState(() =>
      preview && previewMatches(preview, c) ? preview.paddingMs : 100,
    )
  const worker = useRef<Worker | null>(null)
  const stop = () => {
    worker.current?.terminate()
    message('')
  }
  useEffect(() => {
    return () => worker.current?.terminate()
  }, [c?.id])
  useEffect(() => {
    message('')
  }, [c?.id])
  useEffect(() => {
    if (preview && previewMatches(preview, c)) setPaddingMs(preview.paddingMs)
  }, [preview, c])
  if (!c || !a?.audio || c.freeze != null || trackOf(c)?.locked)
    return (
      <>
        <SubtitleFiles />
        <CaptionList />
        <p>
          Select an unlocked video or audio clip with sound to transcribe speech, cut filler words or remove
          pauses.
        </p>
      </>
    )
  function run(source: Clip, mode: string) {
    const w = (worker.current = new Worker(new URL('../workers/speech.worker.ts', import.meta.url), {
      type: 'module',
    }))
    message('Reading audio…')
    w.onmessage = ({ data }) => {
      if (data.message) {
        message(data.message)
        return
      }
      stop()
      if (data.error) {
        notify(data.error)
        return
      }
      if (state().p !== p) {
        notify('Clip changed. Run analysis again.')
        return
      }
      if (data.ranges) {
        const raw = data.ranges as [number, number][]
        if (!raw.length) {
          notify('No long pauses detected.')
          ui({ silencePreview: null })
          return
        }
        ui({
          silencePreview: {
            clipId: source.id,
            rawRanges: raw,
            ranges: applyPadding(raw, paddingMs),
            paddingMs,
            offset: source.offset,
            duration: source.duration,
            speed: source.speed,
            reverse: source.reverse,
          },
        })
        return
      }
      if (!data.words.length) {
        notify('No speech detected')
        return
      }
      const next = { ...p, clips: p.clips.map((x) => (x === source ? { ...x, words: data.words } : x)) }
      edit(projectCaptions(next, { adoptLegacy: true }))
    }
    w.onerror = (e) => {
      stop()
      notify(e.message)
    }
    const input = {
      ...p,
      tracks: p.tracks.map((t) => ({ ...t, muted: false, solo: false, gain: 100 })),
      clips: [{ ...source, muted: false, volume: 100, fadeIn: 0, fadeOut: 0, keys: {} }],
    }
    w.postMessage({ p: input, threshold, min: minimum, mode })
  }
  const transcript = p.clips
    .filter((x) => x.asset === c.asset && x.track === c.track && x.words && !x.caption)
    .sort((a, b) => a.start - b.start)
    .flatMap((x) => x.words!.map((w) => ({ ...w, start: x.start + w.start, end: x.start + w.end })))
  const cut = (cuts: number[][], absolute = false) => {
    if (!cuts.length) return
    const offset = absolute ? 0 : c.start
    let next = p
    for (const [from, to] of [...cuts].sort((a, b) => b[0] - a[0]))
      next = ripple(next, offset + from, offset + to)
    const cutRanges = cuts.map(([from, to]) => [offset + from, offset + to] as const)
    const affected =
      !!c.words ||
      p.clips.some(
        (x) =>
          x.words &&
          !x.caption &&
          cutRanges.some(([from, to]) => x.start < to && x.start + x.duration > from),
      )
    edit(affected ? { ...next, ...projectCaptions(next) } : next)
    ui({ silencePreview: null })
    const first = [...cuts].sort((a, b) => a[0] - b[0])[0]
    seek(offset + first[0])
    select(
      state().p.clips.find((x) => x.id === c.id) ??
        state().p.clips.find((x) => x.asset === c.asset && x.track === c.track),
    )
  }
  const updatePadding = (value: number) => {
    setPaddingMs(value)
    if (preview && previewMatches(preview, c))
      ui({ silencePreview: { ...preview, paddingMs: value, ranges: applyPadding(preview.rawRanges, value) } })
  }
  const fillers = transcript.filter(filler)
  const mine = preview && previewMatches(preview, c) ? preview : null
  return (
    <>
      <SubtitleFiles />
      <CaptionList />
      <strong>{a.name}</strong>
      <p>English speech recognition runs locally. Whisper downloads on first use.</p>
      {status ? (
        <>
          <p>{status}</p>
          <button className="outline" onClick={stop}>
            Cancel
          </button>
        </>
      ) : (
        <button className="dark" onClick={() => run(c, 'words')}>
          <Captions />
          Generate captions
        </button>
      )}
      {c.words && (
        <>
          <h4>Transcript</h4>
          <p>Click a word to cut its time from all unlocked tracks.</p>
          <div>
            {transcript.map((w, i) => (
              <button
                key={i}
                className={'word ' + (filler(w) ? 'red' : '')}
                onClick={() => cut([[w.start, w.end]], true)}
              >
                {w.text}
              </button>
            ))}
          </div>
          {fillers.length > 0 && (
            <button
              className="outline"
              onClick={() =>
                cut(
                  fillers.map((w) => [w.start, w.end]),
                  true,
                )
              }
            >
              Cut {fillers.length} filler words
            </button>
          )}
        </>
      )}
      <h4>Remove silence</h4>
      <label>
        Threshold · {threshold} dB
        <input
          type="range"
          min="-60"
          max="-12"
          value={threshold}
          onChange={(e) => {
            db(+e.target.value)
          }}
        />
      </label>
      <label>
        Minimum pause · {minimum}s
        <input
          type="range"
          min=".2"
          max="3"
          step=".1"
          value={minimum}
          onChange={(e) => {
            ms(+e.target.value)
          }}
        />
      </label>
      <label>
        Padding · {paddingMs} ms
        <input
          type="range"
          min="0"
          max="300"
          step="5"
          value={paddingMs}
          onChange={(e) => updatePadding(+e.target.value)}
        />
      </label>
      <button className="outline" disabled={!!status} onClick={() => run(c, 'silence')}>
        Detect pauses
      </button>
      {mine && (
        <>
          <p>
            {mine.ranges.length
              ? 'Pause preview: ' +
                mine.ranges.length +
                ' pauses · ' +
                mine.ranges.reduce((n, r) => n + r[1] - r[0], 0).toFixed(2) +
                's to cut from all unlocked tracks.'
              : 'Padding removes every pause. Lower the padding to preview cuts.'}
          </p>
          <button className="dark" disabled={!mine.ranges.length} onClick={() => cut(mine.ranges)}>
            <Scissors />
            Apply Cuts ({mine.ranges.length})
          </button>
          <button className="outline" onClick={() => ui({ silencePreview: null })}>
            Clear
          </button>
        </>
      )}
    </>
  )
}
