import { useEffect, useRef, useState } from 'react'
import { Check, Circle, Download, Film, Mic, Monitor, Plus, Square, Trash2, Video, X } from 'lucide-react'
import {
  blank,
  clip,
  dimensions,
  lengthOf,
  timecode,
  uid,
  type Project,
  type Ratio,
  type Settings,
} from '../model'
import { capture } from '../engine/import'
import { remove } from '../engine/files'
import {
  deleteProject,
  edit,
  modal,
  notify,
  projects,
  reclaim,
  save,
  switchProject,
  useStore,
} from '../store'
import { demo } from '../demo'
import { Button } from './common'
import { AgentDialog } from './Agent'
import { ratios } from './Viewer'
function Projects() {
  const { p, busy, gpu } = useStore()
  const [list, set] = useState<Project[]>([]),
    [name, title] = useState(''),
    [ratio, select] = useState<Ratio>('16:9'),
    [confirm, ask] = useState('')
  const refresh = () => save().then(projects).then(set).catch(notify)
  useEffect(() => {
    void refresh()
  }, [])
  return (
    <>
      <h2>Projects</h2>
      <label className="field">
        Current project
        <input
          aria-label="Project name"
          value={p.name}
          onChange={(e) => edit({ name: e.target.value }, 'rename')}
          onBlur={() => {
            if (!p.name.trim()) edit({ name: 'Untitled project' })
          }}
        />
      </label>
      <div className="row">
        <label className="row grow">
          Timeline
          <select
            aria-label="Timeline frame rate"
            value={p.fps}
            onChange={(e) => edit({ fps: +e.target.value })}
          >
            {[24, 25, 30, 60].map((n) => (
              <option key={n} value={n}>
                {n} fps
              </option>
            ))}
          </select>
        </label>
        <label className="row">
          Background
          <input type="color" value={p.bg} onChange={(e) => edit({ bg: e.target.value }, 'background')} />
        </label>
      </div>
      <div className="projectlist">
        {list.map((o) => (
          <div className="row project" key={o.id}>
            <button
              className="grow row"
              disabled={!!busy}
              onClick={() => switchProject(o.id === p.id ? p : o)}
            >
              <span
                style={{ backgroundImage: 'url(' + (o.assets.find((a) => a.thumb)?.thumb || '') + ')' }}
              />
              <div className="grow">
                {p.id === o.id ? p.name : o.name}
                <small>
                  {o.ratio} · {timecode(lengthOf(o), o.fps, true)} · {o.assets.length} files
                </small>
              </div>
              {p.id === o.id && <Check />}
            </button>
            {confirm === o.id ? (
              <button
                disabled={!!busy}
                className="red"
                onClick={async () => {
                  await deleteProject(o)
                  ask('')
                  await refresh()
                }}
              >
                Delete permanently
              </button>
            ) : (
              <Button label={'Delete ' + o.name} onClick={() => ask(o.id)}>
                <Trash2 />
              </Button>
            )}
          </div>
        ))}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void switchProject(blank(name.trim() || 'Untitled project', ratio))
        }}
      >
        <h4>New project</h4>
        <div className="row">
          <input
            placeholder="Untitled project"
            aria-label="New project name"
            className="grow"
            value={name}
            onChange={(e) => title(e.target.value)}
          />
          <select
            value={ratio}
            aria-label="Project aspect ratio"
            onChange={(e) => select(e.target.value as Ratio)}
          >
            {ratios.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
          <button disabled={!!busy} className="primary">
            <Plus />
            Create
          </button>
        </div>
      </form>
      <div className="row">
        <button
          className="outline"
          disabled={!!busy}
          onClick={() => switchProject({ ...p, id: uid(), name: p.name + ' copy' })}
        >
          Duplicate project
        </button>
        <button disabled={!!busy} onClick={() => switchProject(demo())}>
          Open sample
        </button>
      </div>
      {!!p.removed?.length && (
        <button className="outline" onClick={reclaim}>
          Clear {p.removed.length} removed files and undo history
        </button>
      )}
      <small>
        Color processing · {gpu ? 'WebGPU' : 'Canvas'}
        <br />
        Projects live in this browser. Clearing site data removes your projects and media.
      </small>
    </>
  )
}
function Export({ convert }: { convert: boolean }) {
  const { p: project, convert: a } = useStore()
  const p =
    convert && a
      ? {
          ...blank(
            a.name.replace(/\.[^.]+$/, ''),
            a.width === a.height
              ? ('1:1' as const)
              : a.width > a.height
                ? ('16:9' as const)
                : ('9:16' as const),
          ),
          assets: [a],
          clips: [
            clip(a.type === 'audio' ? 'audio' : 'video', 0, a.duration, { asset: a.id, fit: 'contain' }),
          ],
        }
      : project
  const [picker, usePicker] = useState(typeof window.showSaveFilePicker === 'function')
  const [s, settings] = useState<Settings>({
    format: convert && a?.type === 'audio' ? 'wav' : 'mp4',
    resolution: 1080,
    quality: 1,
    fps: p.fps,
  })
  const [progress, set] = useState(-1),
    [error, fail] = useState(''),
    [done, finish] = useState(false),
    [url, link] = useState('')
  const worker = useRef<Worker | null>(null),
    temp = useRef(''),
    download = useRef('')
  const name = (p.name || 'Untitled').replace(/[\\/:*?"<>|]/g, '-') + '.' + s.format
  const stop = () => {
    worker.current?.terminate()
    if (download.current) URL.revokeObjectURL(download.current)
    if (temp.current) void remove(temp.current)
  }
  useEffect(() => stop, [])
  async function start() {
    fail('')
    finish(false)
    let dest: FileSystemFileHandle | undefined
    const mime = s.format === 'wav' ? 'audio/wav' : 'video/' + s.format
    if (picker) {
      try {
        dest = await window.showSaveFilePicker({
          suggestedName: name,
          types: [{ description: s.format.toUpperCase(), accept: { [mime]: [`.${s.format}` as const] } }],
        })
      } catch (e) {
        if ((e as Error).name === 'AbortError') return
      }
    }
    set(0)
    const w = (worker.current = new Worker(new URL('../workers/export.worker.ts', import.meta.url), {
      type: 'module',
    }))
    temp.current = dest ? '' : 'export-' + uid()
    w.onmessage = ({ data }) => {
      if (data.error) {
        fail(data.error)
        set(-1)
        stop()
        return
      }
      if (data.done) {
        w.terminate()
        if (data.file) {
          const href = (download.current = URL.createObjectURL(new Blob([data.file], { type: mime })))
          link(href)
          const el = document.createElement('a')
          el.href = href
          el.download = name
          el.click()
        }
        finish(true)
      } else set(data.progress)
    }
    w.onerror = (e) => {
      fail(e.message || 'Encoder could not start')
      set(-1)
      stop()
    }
    w.postMessage({ p, s, temp: temp.current, dest })
  }
  const len = lengthOf(p),
    wav = s.format === 'wav'
  return (
    <>
      <h2>{done ? 'Export complete' : convert ? 'Convert & compress' : 'Export video'}</h2>
      <div className="exportinfo row">
        <Film />
        <div className="grow">
          {name}
          <small>
            {timecode(len, p.fps, true)} ·{' '}
            {wav ? 'Stereo · 48 kHz' : dimensions(p.ratio, s.resolution).join(' × ') + ' · ' + s.fps + ' fps'}
          </small>
        </div>
      </div>
      {done ? (
        <>
          {url ? (
            <a className="primary" href={url} download={name}>
              Download again
            </a>
          ) : (
            <p>Saved to your chosen location.</p>
          )}
          <button className="outline" onClick={() => modal(null)}>
            Done
          </button>
        </>
      ) : progress < 0 ? (
        <>
          <label className="field">
            Format
            <select
              value={s.format}
              onChange={(e) => settings({ ...s, format: e.target.value as Settings['format'] })}
            >
              <option value="mp4">MP4 · H.264</option>
              <option value="webm">WebM · VP9</option>
              <option value="wav">WAV · Audio only</option>
            </select>
          </label>
          {!wav && (
            <>
              <div className="row">
                <label className="field grow">
                  Resolution
                  <select
                    value={s.resolution}
                    onChange={(e) => settings({ ...s, resolution: +e.target.value })}
                  >
                    {[540, 720, 1080, 2160].map((n) => (
                      <option key={n} value={n}>
                        {n === 2160 ? '4K' : n + 'p'}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field grow">
                  Frame rate
                  <select value={s.fps} onChange={(e) => settings({ ...s, fps: +e.target.value })}>
                    {[24, 25, 30, 60].map((n) => (
                      <option value={n} key={n}>
                        {n} fps
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <label className="field">
                Quality
                <select value={s.quality} onChange={(e) => settings({ ...s, quality: +e.target.value })}>
                  <option value=".35">Compact · smaller files</option>
                  <option value="1">Standard · recommended</option>
                  <option value="2">High · more detail</option>
                </select>
              </label>
            </>
          )}
          {typeof window.showSaveFilePicker === 'function' && (
            <label className="row">
              <input type="checkbox" checked={picker} onChange={() => usePicker(!picker)} />
              Choose save location
            </label>
          )}
          {error && <p className="red">{error}</p>}
          <button className="primary" disabled={!len} onClick={start}>
            <Download />
            Export {s.format.toUpperCase()}
          </button>
        </>
      ) : (
        <>
          <div className="row">
            Rendering on this device
            <span className="grow" />
            {Math.floor(progress * 100)}%
          </div>
          <progress max="1" value={progress} />
          <button className="outline" onClick={() => modal(null)}>
            Cancel export
          </button>
        </>
      )}
    </>
  )
}
function Record() {
  const [mode, choose] = useState<'Screen' | 'Camera' | 'Microphone'>('Screen'),
    [mic, toggle] = useState(false),
    [webcam, include] = useState(false),
    [live, set] = useState(false),
    [busy, wait] = useState(false),
    [elapsed, time] = useState(0)
  const recording = useRef<Awaited<ReturnType<typeof capture>> | null>(null)
  const video = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    if (!live) return
    if (video.current) video.current.srcObject = recording.current!.stream
    const timer = setInterval(() => time((n) => n + 1), 1000)
    return () => clearInterval(timer)
  }, [live])
  async function end() {
    if (!recording.current) return
    const rec = recording.current
    recording.current = null
    wait(true)
    set(false)
    try {
      await rec.stop()
      modal(null)
    } catch (e) {
      notify(e)
    } finally {
      wait(false)
    }
  }
  async function start() {
    wait(true)
    try {
      recording.current = await capture(mode, mic, end, webcam)
      set(true)
    } catch (e) {
      notify(e)
    } finally {
      wait(false)
    }
  }
  return (
    <>
      <h2>Record</h2>
      {!live ? (
        <>
          <div className="row">
            {[Monitor, Video, Mic].map((Icon, i) => {
              const type = (['Screen', 'Camera', 'Microphone'] as const)[i]
              return (
                <button
                  className={'outline grow ' + (mode === type ? 'active' : '')}
                  key={type}
                  onClick={() => choose(type)}
                >
                  <Icon />
                  {type}
                </button>
              )
            })}
          </div>
          {mode !== 'Microphone' && (
            <label className="row">
              <input type="checkbox" checked={mic} onChange={() => toggle(!mic)} />
              Include microphone
            </label>
          )}
          {mode === 'Screen' && (
            <label className="row">
              <input type="checkbox" checked={webcam} onChange={() => include(!webcam)} />
              Add camera as a separate overlay
            </label>
          )}
          <p>Recordings go directly to local storage and are added to your timeline.</p>
          <button className="primary" disabled={busy} onClick={start}>
            <Circle />
            {busy ? 'Preparing…' : 'Start recording'}
          </button>
          <button disabled={busy} onClick={() => modal(null)}>
            Cancel
          </button>
        </>
      ) : (
        <>
          {mode !== 'Microphone' && <video autoPlay muted playsInline ref={video} />}
          <button className="primary" onClick={end}>
            <Square fill="white" />
            Stop & save · {timecode(elapsed, 30, true)}
          </button>
        </>
      )}
    </>
  )
}
export function Dialogs() {
  const current = useStore((s) => s.modal)
  if (!current) return null
  const close = () => {
    if (current !== 'record') modal(null)
  }
  return (
    <div className="backdrop" onPointerDown={close}>
      <section role="dialog" aria-modal="true" className="dialog" onPointerDown={(e) => e.stopPropagation()}>
        {current !== 'record' && (
          <Button label="Close dialog" cls="close" onClick={close}>
            <X />
          </Button>
        )}
        {current === 'agent' ? (
          <AgentDialog />
        ) : current === 'projects' ? (
          <Projects />
        ) : current === 'record' ? (
          <Record />
        ) : current === 'shortcuts' ? (
          <>
            <h2>Keyboard shortcuts</h2>
            {Object.entries({
              'Play / pause': 'Space',
              'Reverse / stop / forward': 'J  K  L',
              'Step one frame': '←  →',
              'Previous / next edit': '↑  ↓',
              'Selection / blade': 'A  B',
              'Split at playhead': 'Mod B',
              Duplicate: 'Mod D',
              'Cut / copy / paste': 'Mod X  /  Mod C  /  Mod V',
              'Delete / ripple delete': '⌫  /  Shift ⌫',
              'Toggle snapping': 'N',
              'Add or remove marker': 'M',
              'Fit timeline': 'Shift Z',
              'Zoom to cursor': 'Ctrl + wheel',
              'Undo / redo': 'Mod Z  /  Mod Shift Z',
              Export: 'Mod E',
            }).map(([name, key]) => (
              <div key={key} className="row">
                <span className="grow">{name}</span>
                <kbd>{key.replaceAll('Mod', /Mac/.test(navigator.platform) ? '⌘' : 'Ctrl')}</kbd>
              </div>
            ))}
          </>
        ) : (
          <Export convert={current === 'convert'} />
        )}
      </section>
    </div>
  )
}
