import { useEffect, useRef, useState } from 'react'
import { Captions, Scissors } from 'lucide-react'
import { clip, ripple, parseSubtitles, subtitles, type Clip, type Project, type Word } from '../model'
import { assetOf, edit, newTrack, notify, seek, select, selected, state, trackOf, useStore } from '../store'
function captioned(p: Project) {
  const track = p.tracks.find((t) => t.name === 'Auto captions')
  const { tracks, track: row } = track ? { tracks: p.tracks, track } : newTrack('text', p)
  const clips = p.clips.filter((c) => !c.caption || c.track !== row.id)
  for (const c of p.clips) {
    if (!c.words || c.caption) continue
    let group: Word[] = []
    const flush = () => {
      if (!group.length) return
      const start = group[0].start
      clips.push(
        clip(row.id, c.start + start, group.at(-1)!.end - start, {
          text: group.map((w) => w.text).join(' '),
          size: p.ratio === '9:16' ? 48 : 80,
          y: 330,
          outline: true,
          caption: true,
          wordStyle: true,
          words: group.map((w) => ({ ...w, start: w.start - start, end: w.end - start })),
        }),
      )
      group = []
    }
    for (const w of c.words) {
      if (
        group.length &&
        (group.length >= 4 ||
          group.map((g) => g.text).join(' ').length + w.text.length > 19 ||
          w.start - group.at(-1)!.end > 0.4)
      )
        flush()
      group.push(w)
    }
    flush()
  }
  return { tracks: [row, ...tracks.filter((t) => t !== row)], clips }
}
const filler = (w: Word) => /^(um+|uh+|erm+|ah+|hmm+)[,.!?]*$/i.test(w.text.trim())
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
export function Speech() {
  const p = useStore((s) => s.p),
    c = useStore(selected),
    a = assetOf(c)
  const [status, message] = useState(''),
    [threshold, db] = useState(-38),
    [minimum, ms] = useState(0.5),
    [ranges, set] = useState<number[][]>([])
  const worker = useRef<Worker | null>(null)
  const stop = () => {
    worker.current?.terminate()
    message('')
  }
  useEffect(() => {
    set([])
    return () => worker.current?.terminate()
  }, [c?.id])
  useEffect(() => {
    message('')
  }, [c?.id])
  if (!c || !a?.audio || c.freeze != null || trackOf(c)?.locked)
    return (
      <>
        <SubtitleFiles />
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
        set(data.ranges)
        if (!data.ranges.length) notify('No long pauses detected.')
        return
      }
      if (!data.words.length) {
        notify('No speech detected')
        return
      }
      edit(captioned({ ...p, clips: p.clips.map((x) => (x === source ? { ...x, words: data.words } : x)) }))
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
    const offset = absolute ? 0 : c.start
    let next = p
    for (const [from, to] of [...cuts].reverse()) next = ripple(next, offset + from, offset + to)
    edit(c.words ? { ...next, ...captioned(next) } : next)
    set([])
    seek(offset + cuts[0][0])
    select(
      state().p.clips.find((x) => x.id === c.id) ??
        state().p.clips.find((x) => x.asset === c.asset && x.track === c.track),
    )
  }
  const fillers = transcript.filter(filler)
  return (
    <>
      <SubtitleFiles />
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
            set([])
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
            set([])
            ms(+e.target.value)
          }}
        />
      </label>
      <button className="outline" disabled={!!status} onClick={() => run(c, 'silence')}>
        Detect pauses
      </button>
      {!!ranges.length && (
        <>
          <p>Remove {ranges.reduce((n, r) => n + r[1] - r[0], 0).toFixed(2)}s from all unlocked tracks.</p>
          <button className="dark" onClick={() => cut(ranges)}>
            <Scissors />
            Cut {ranges.length} pauses
          </button>
        </>
      )}
    </>
  )
}
