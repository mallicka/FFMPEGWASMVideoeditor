import { useEffect, useRef, useState } from 'react'
import {
  Blend,
  Captions,
  Check,
  ChevronDown,
  Clapperboard,
  CircleDot,
  Ellipsis,
  Film,
  FolderOpen,
  HardDrive,
  Image as Photo,
  LayoutGrid,
  List,
  Music2,
  Palette,
  Pause,
  Play,
  Plus,
  Search,
  Sparkles,
  Type,
  Upload,
  X,
} from 'lucide-react'
import { sounds } from '../demo'
import {
  assetOf,
  edit,
  insert,
  modal,
  notify,
  panels,
  selected,
  trackOf,
  ui,
  update,
  useStore,
} from '../store'
import { type Asset, type Clip, looks, timecode, transitions } from '../model'
import { importFiles } from '../engine/import'
import { readFile } from '../engine/files'
import { Button, mb } from './common'
import { Speech } from './Speech'
export function Rail() {
  const active = useStore((s) => s.panel)
  return (
    <nav>
      {panels.map((name, i) => {
        const Icon = [Clapperboard, Music2, Type, Captions, Blend, Palette, Sparkles][i]
        return (
          <button
            key={name}
            className={name === active ? 'on' : ''}
            onClick={() => ui({ panel: name, mobile: 'library' })}
          >
            <Icon size={21} />
            {name}
          </button>
        )
      })}
    </nav>
  )
}
export function Storage() {
  const size = useStore((s) => s.p.assets)
  const [data, set] = useState<StorageEstimate>({})
  useEffect(() => {
    navigator.storage?.estimate().then(set)
  }, [size])
  return (
    <div
      className="storage row"
      title={'Stored locally in this browser · ' + mb(data.quota || 0) + ' available quota'}
    >
      <HardDrive size={15} />
      <div className="grow">
        <i style={{ width: Math.min(100, ((data.usage || 0) / (data.quota || 1)) * 100) + '%' }} />
      </div>
      {mb(data.usage || 0)} used
    </div>
  )
}
export function Wave({
  wave,
  start = 0,
  duration = 1,
  reverse = false,
}: {
  wave?: number[]
  start?: number
  duration?: number
  reverse?: boolean
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const el = ref.current!
    const observer = new ResizeObserver(() => {
      const width = (el.width = Math.min(8192, Math.round(el.clientWidth * 1.5))),
        height = (el.height = el.clientHeight * 2)
      const ctx = el.getContext('2d')!
      ctx.fillStyle = getComputedStyle(el).color
      const n = wave?.length || 0,
        scale = wave ? Math.max(0.1, ...wave) : 1
      for (let x = 0; x < width; x += 3) {
        const f = start + (reverse ? 1 - x / width : x / width) * duration
        const y = wave
          ? (wave[Math.floor(f * n)] ?? 0) / scale
          : 0.24 + 0.55 * Math.abs(Math.sin(x * 831.1) * Math.cos(x * 2.12))
        const h = Math.max(2, y * height * 0.97)
        ctx.fillRect(x, (height - h) / 2, 2, h)
      }
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [wave, start, duration, reverse])
  return <canvas className="wave" ref={ref} />
}
function Media() {
  const { p, busy } = useStore(),
    [q, set] = useState(''),
    [search, show] = useState(false),
    [list, layout] = useState(false),
    [filter, type] = useState('All media'),
    [menu, more] = useState<Asset>()
  const files = useRef<HTMLInputElement>(null)
  const assets = p.assets.filter(
    (a) =>
      a.name.toLowerCase().includes(q.toLowerCase()) &&
      (filter === 'All media' || filter.toLowerCase().startsWith(a.type)),
  )
  const [preview, setPreview] = useState<Asset>(),
    [url, src] = useState('')
  useEffect(() => {
    if (!preview) return
    let closed = false,
      u = ''
    readFile(preview)
      .then((f) => {
        if (!closed) {
          u = URL.createObjectURL(f)
          src(u)
        }
      })
      .catch(notify)
    return () => {
      closed = true
      URL.revokeObjectURL(u)
      src('')
    }
  }, [preview])
  return (
    <>
      <div className="panelhead row">
        <h2 className="grow">Media</h2>
        <Button
          label="Search media"
          active={search}
          onClick={() => {
            show(!search)
            set('')
          }}
        >
          <Search />
        </Button>
        <Button label={list ? 'Grid view' : 'List view'} onClick={() => layout(!list)}>
          {list ? <LayoutGrid /> : <List />}
        </Button>
      </div>
      <div className="bin-tools row">
        <button className="dark grow" onClick={() => files.current?.click()}>
          <Plus />
          Import
        </button>
        <button className="outline grow" onClick={() => modal('record')}>
          <CircleDot className="red" />
          Record
        </button>
      </div>
      <input
        hidden
        type="file"
        accept="video/*,image/*,audio/*,.mkv,.mov,.m4v,.flac,.m4a,.cutroom"
        multiple
        ref={files}
        onChange={(e) => {
          void importFiles(Array.from(e.target.files || []))
          e.target.value = ''
        }}
      />
      <div className="mediafilter row">
        {search ? (
          <input autoFocus placeholder="Find media…" value={q} onChange={(e) => set(e.target.value)} />
        ) : (
          <>
            <label className="selectlabel">
              {filter}
              <ChevronDown size={13} />
              <select aria-label="Filter media" value={filter} onChange={(e) => type(e.target.value)}>
                {['All media', 'Videos', 'Images', 'Audio'].map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
            <span className="count">{assets.length}</span>
          </>
        )}
      </div>
      <div className="scroll grow">
        {busy && <p className="busy">{busy}</p>}
        {!assets.length && (
          <button className="drop" onClick={() => files.current?.click()}>
            <Upload size={26} />
            {p.assets.length ? 'No matching files' : 'Drop media here'}
            <small>Video, images or audio</small>
          </button>
        )}
        <div className={'media-grid ' + (list ? 'list' : '')}>
          {assets.map((a) => (
            <div className="asset" key={a.id}>
              <button
                className="file"
                draggable
                title={'Add ' + a.name + ' to timeline'}
                onDragStart={(e) => e.dataTransfer.setData('asset', a.id)}
                onClick={() => insert(a)}
              >
                <div
                  className={'thumb ' + a.type}
                  style={a.thumb ? { backgroundImage: 'url("' + a.thumb + '")' } : {}}
                >
                  {a.type === 'audio' && <Wave wave={a.wave} />}
                  {a.type === 'image' ? <Photo /> : a.type === 'video' ? <Film /> : <Music2 />}
                  {a.type !== 'image' && <small>{timecode(a.duration, 30, true)}</small>}
                  {a.needsProxy && <b>Proxy…</b>}
                  <span>
                    <Plus />
                  </span>
                </div>
                <div className="filename">{a.name}</div>
              </button>
              <Button cls="assetmenu" label={'Options for ' + a.name} onClick={() => more(a)}>
                <Ellipsis size={15} />
              </Button>
            </div>
          ))}
        </div>
      </div>
      <Storage />
      {menu && (
        <div className="library-pop" onClick={() => more(undefined)}>
          <div className="popup" onClick={(e) => e.stopPropagation()}>
            <strong>{menu.name}</strong>
            <small>
              {menu.width ? menu.width + ' × ' + menu.height + ' · ' : ''}
              {menu.url ? 'Built-in' : mb(menu.size)}
              {menu.proxy ? ' · Proxy ready' : ''}
            </small>
            <button
              onClick={() => {
                setPreview(menu)
                more(undefined)
              }}
            >
              Preview source
            </button>
            <button
              onClick={() => {
                insert(menu)
                more(undefined)
              }}
            >
              Add to timeline
            </button>
            <button
              onClick={() => {
                ui({ convert: menu })
                modal('convert')
                more(undefined)
              }}
            >
              Convert / compress
            </button>
            <button
              className="red"
              onClick={() => {
                if (p.clips.some((c) => c.asset === menu.id))
                  notify('Remove this file from the timeline first.')
                else
                  edit({
                    assets: p.assets.filter((a) => a !== menu),
                    removed: menu.url ? p.removed : [...(p.removed ?? []), menu.id],
                  })
                more(undefined)
              }}
            >
              Remove from bin
            </button>
          </div>
        </div>
      )}
      {preview && (
        <div className="backdrop" onClick={() => setPreview(undefined)}>
          <div className="dialog" onClick={(e) => e.stopPropagation()}>
            <div className="row">
              <h2 className="grow">{preview.name}</h2>
              <Button label="Close" onClick={() => setPreview(undefined)}>
                <X />
              </Button>
            </div>
            {url && (preview.type === 'image' ? <img src={url} /> : <video src={url} controls autoPlay />)}
          </div>
        </div>
      )}
    </>
  )
}
const styles: Partial<Clip>[] = [
  { text: 'Add a heading', size: 116 },
  { text: 'Road Trip', font: 'Yesteryear', size: 180, rotation: -5 },
  { text: 'BIG MOMENT', size: 158, font: 'Anton', color: '#ffdc44', outline: true },
  { text: 'Chapter One', font: 'Playfair', size: 125 },
  { text: 'Follow for more', pill: true, y: 320, size: 74 },
  { text: 'New drop!', font: 'Marker', size: 105 },
  { text: 'SUBSCRIBE', font: 'Anton', color: '#ff4b31', size: 118, pill: true },
  { text: 'Your Name', y: 335, x: -360, size: 85, pill: true },
  { text: 'V O L .  0 1', size: 65 },
  { text: 'THE END', font: 'Playfair', size: 105 },
]
function Titles() {
  return (
    <>
      <button className="dark" onClick={() => insert(undefined, { text: 'Your text' })}>
        <Plus />
        Add text
      </button>
      <h4>Title presets</h4>
      {styles.map((s) => (
        <button
          className="title-style"
          key={s.text}
          style={{
            fontFamily: s.font || 'Montserrat',
            fontSize: s.font === 'Yesteryear' ? 32 : 21,
            color: s.color || 'white',
            fontWeight: s.font ? 400 : 800,
          }}
          onClick={() => insert(undefined, s)}
        >
          {s.text}
        </button>
      ))}
    </>
  )
}
function Audio() {
  const [query, search] = useState('')
  const [id, set] = useState('')
  const player = useRef<HTMLAudioElement | null>(null)
  useEffect(() => () => player.current?.pause(), [])
  return (
    <>
      <input
        className="sound-search"
        aria-label="Search sounds"
        placeholder="Search music and effects"
        value={query}
        onChange={(e) => search(e.target.value)}
      />
      {!sounds.some((a) => a.name.toLowerCase().includes(query.toLowerCase())) && <p>No matching sounds</p>}
      {sounds.map(
        (a, i) =>
          a.name.toLowerCase().includes(query.toLowerCase()) && (
            <div key={a.id}>
              {!query && [0, 1, 9, 14, 19].includes(i) && (
                <h4>
                  {
                    {
                      0: 'Music',
                      1: 'Essentials',
                      9: 'Tactile',
                      14: 'Notifications',
                      19: 'Transitions & hits',
                    }[i]
                  }
                </h4>
              )}
              <div className="sound row">
                <Button
                  label={'Preview ' + a.name}
                  onClick={() => {
                    player.current?.pause()
                    if (a.id === id) {
                      set('')
                      return
                    }
                    const s = (player.current = new window.Audio(a.url))
                    s.onended = () => set('')
                    void s.play()
                    set(a.id)
                  }}
                >
                  {id === a.id ? <Pause /> : <Play />}
                </Button>
                <div className="grow">
                  {a.name.split('.')[0]}
                  <small>{a.duration}s</small>
                </div>
                <Button label={'Add ' + a.name} onClick={() => insert(a)}>
                  <Plus />
                </Button>
              </div>
            </div>
          ),
      )}
    </>
  )
}
function Presets() {
  const { panel } = useStore()
  const c = selected(),
    a = assetOf(c)
  const transitionsPanel = panel === 'Transitions',
    filters = panel === 'Filters'
  const ok = c && trackOf(c)?.type !== 'audio' && (!filters || a)
  const names = transitionsPanel
    ? transitions
    : filters
      ? looks
      : [
          'Slow zoom',
          'Zoom out',
          'Fade in',
          'Fade out',
          'Drift right',
          'Pop in',
          'Spin in',
          'Slide up',
          'Reset motion',
        ]
  function apply(i: number) {
    if (!c || !ok) {
      notify('Select a visual clip first')
      return
    }
    if (transitionsPanel) update(c, { transition: transitions[i] })
    else if (filters) update(c, { look: looks[i] })
    else {
      const time = Math.min(1, c.duration),
        anim = (a: number, b: number, d = c.duration) => [
          { time: 0, value: a },
          { time: d, value: b },
        ]
      update(c, {
        ease: true,
        keys:
          i === 8
            ? {}
            : {
                ...c.keys,
                ...[
                  { scale: anim(100, 125) },
                  { scale: anim(125, 100) },
                  { opacity: anim(0, 100, time) },
                  { opacity: anim(100, 0).map((k, j) => (j ? k : { ...k, time: c.duration - time })) },
                  { x: anim(-80, 80), scale: anim(120, 120) },
                  { scale: anim(20, 100, time * 0.45) },
                  { rotation: anim(-180, 0, time), scale: anim(5, 100, time) },
                  { y: anim(1080, 0, time) },
                ][i],
              },
      })
    }
  }
  return (
    <>
      <p>
        {ok
          ? transitionsPanel
            ? 'Choose how this clip starts. Place clips edge to edge for a transition.'
            : (a?.name ?? c?.text)
          : 'Select a visual clip in the timeline.'}
      </p>
      <div className="presetgrid">
        {names.map((n, i) => (
          <button key={n} onClick={() => apply(i)}>
            <div
              className={'preset ' + (transitionsPanel ? 'trans' : filters ? 'look' : 'motion') + ' p' + i}
              style={{ backgroundImage: 'url(' + (a?.thumb || '/demo/coast.jpg') + ')' }}
            >
              {!filters && <span />}
              {(filters ? c?.look === n : transitionsPanel && c?.transition === n) && <Check />}
            </div>
            {n}
          </button>
        ))}
      </div>
      {transitionsPanel && c && (
        <label>
          Duration · {c.transitionTime.toFixed(2)}s
          <input
            type="range"
            min=".1"
            max={Math.min(c.duration, 3)}
            step=".05"
            value={c.transitionTime}
            onChange={(e) => update(c, { transitionTime: +e.target.value }, 'transition')}
          />
        </label>
      )}
    </>
  )
}
export function Library() {
  const { panel } = useStore()
  return (
    <aside className="library">
      {panel === 'Media' ? (
        <Media />
      ) : (
        <>
          <div className="panelhead row">
            <h2 className="grow">{panel}</h2>
            <Button label="Return to media" onClick={() => ui({ panel: 'Media' })}>
              <FolderOpen />
            </Button>
          </div>
          <div className="scroll grow stack">
            {panel === 'Text' ? (
              <Titles />
            ) : panel === 'Audio' ? (
              <Audio />
            ) : panel === 'Captions' ? (
              <Speech />
            ) : (
              <Presets />
            )}
          </div>
        </>
      )}
    </aside>
  )
}
