import { useEffect, useRef, useState, type PointerEvent } from 'react'
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Maximize,
  Minimize,
  Monitor,
  Pause,
  Play,
  RotateCw,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react'
import {
  animate,
  canvasPointToZoomFocus,
  clamp,
  dimensions,
  end,
  fitSize,
  lengthOf,
  timecode,
  valueAt,
  type Clip,
  type Ratio,
} from '../model'
import {
  assetOf,
  clock,
  edit,
  observe,
  seek,
  select,
  selected,
  state,
  toggle,
  trackOf,
  ui,
  update,
  useStore,
} from '../store'
import { connect, textBoxes } from '../engine/playback'
import { Button, drag, useSize } from './common'
export const ratios: Ratio[] = ['16:9', '9:16', '1:1', '4:5']
function geometry(c: Clip, t: number, w: number, h: number) {
  const local = t - c.start,
    v = (k: Parameters<typeof valueAt>[1]) => valueAt(c, k, local)
  const ref = dimensions(state().p.ratio, 720)
  const [cw, ch] =
    c.text != null && textBoxes[c.id]
      ? textBoxes[c.id].map((n) => (n * h) / ref[1])
      : fitSize(c, assetOf(c), w, h)
  const scale = v('scale') / 100,
    angle = (v('rotation') * Math.PI) / 180
  return {
    x: w / 2 + (v('x') * h) / 1080,
    y: h / 2 + (v('y') * h) / 1080,
    cw: cw * scale,
    ch: ch * scale,
    angle,
    scale,
  }
}
export function Viewer() {
  const { p, fit, rate, showBox, volume, pickZoomFocus, zoomFocus } = useStore(),
    c = selected()
  const canvas = useRef<HTMLCanvasElement>(null),
    area = useRef<HTMLDivElement>(null),
    viewer = useRef<HTMLDivElement>(null),
    counter = useRef<HTMLSpanElement>(null)
  const [full, setFull] = useState(false),
    [guides, setGuides] = useState([false, false])
  const { width, height } = useSize(area)
  const [rw, rh] = dimensions(p.ratio),
    f = Math.min(width / rw, height / rh) * fit,
    w = rw * f,
    h = rh * f
  const [, redraw] = useState(0)
  useEffect(() => connect(canvas.current!), [])
  useEffect(() => {
    const handle = () => setFull(!!document.fullscreenElement)
    const refresh = () => {
      if (state().showBox && !state().rate) redraw((n) => n + 1)
    }
    const el = canvas.current!
    document.addEventListener('fullscreenchange', handle)
    el.addEventListener('rendered', refresh)
    const off = observe(() => {
      counter.current!.textContent = timecode(clock.time, state().p.fps)
      refresh()
    })
    return () => {
      off()
      document.removeEventListener('fullscreenchange', handle)
      el.removeEventListener('rendered', refresh)
    }
  }, [])
  const active = (x: Clip) =>
    clock.time >= x.start &&
    clock.time <= end(x) &&
    trackOf(x)?.type !== 'audio' &&
    !trackOf(x)?.hidden &&
    !trackOf(x)?.locked
  function move(e: PointerEvent, clip: Clip, kind = 'move', index = 0) {
    const start = clock.time
    seek(start)
    select(clip, true)
    const { cw, ch, x, y, scale, angle } = geometry(clip, start, w, h)
    const rect = canvas.current!.getBoundingClientRect()
    const px = e.clientX - rect.left - x,
      py = e.clientY - rect.top - y
    drag(
      e,
      (dx, dy) => {
        let patch: Partial<Clip>
        if (kind === 'move') {
          const a = x + dx - w / 2,
            b = y + dy - h / 2
          const snapX = Math.abs(a) < 5,
            snapY = Math.abs(b) < 5
          setGuides([snapX, snapY])
          patch = { x: snapX ? 0 : Math.round((a * 1080) / h), y: snapY ? 0 : Math.round((b * 1080) / h) }
        } else if (kind === 'scale')
          patch = {
            scale: clamp(
              Math.round((scale * 100 * Math.hypot(px + dx, py + dy)) / Math.max(1, Math.hypot(px, py))),
              1,
              500,
            ),
          }
        else if (kind === 'rotate')
          patch = {
            rotation:
              ((Math.round(((angle + Math.atan2(py + dy, px + dx) - Math.atan2(py, px)) * 180) / Math.PI) +
                540) %
                360) -
              180,
          }
        else {
          const crop = [...clip.crop],
            d =
              index % 2
                ? (dy * Math.cos(angle) - dx * Math.sin(angle)) / ch
                : (dx * Math.cos(angle) + dy * Math.sin(angle)) / cw
          crop[index] = clamp(
            Math.round(crop[index] + (index < 2 ? 1 : -1) * d * 100),
            0,
            99 - crop[(index + 2) % 4],
          )
          patch = { crop }
        }
        update(clip, animate(clip, patch, start), kind)
      },
      () => setGuides([false, false]),
    )
  }
  function hit(e: PointerEvent) {
    if (pickZoomFocus) {
      const rect = canvas.current!.getBoundingClientRect()
      const nx = clamp((e.clientX - rect.left) / Math.max(1, rect.width), 0, 1),
        ny = clamp((e.clientY - rect.top) / Math.max(1, rect.height), 0, 1)
      const clip = selected()
      const local = clip ? clamp(clock.time - clip.start, 0, clip.duration) : 0
      const [x, y] = clip
        ? canvasPointToZoomFocus(clip, assetOf(clip), local, nx, ny, w, h)
        : [nx, ny]
      const key = clip?.zoomKeys
        ?.filter((k) => local >= k.time && local <= k.time + k.duration)
        .sort((a, b) => a.time - b.time)
        .at(-1)
      if (clip && key)
        update(clip, {
          zoomKeys: clip.zoomKeys!.map((k) => (k.id === key.id ? { ...k, x, y } : k)),
        })
      ui({ zoomFocus: [x, y], pickZoomFocus: false })
      e.stopPropagation()
      return
    }
    const rect = canvas.current!.getBoundingClientRect()
    for (const tr of p.tracks)
      for (const clip of p.clips.filter((x) => x.track === tr.id && active(x)).reverse()) {
        const { cw, ch, x, y, angle } = geometry(clip, clock.time, w, h)
        const dx = e.clientX - rect.left - x,
          dy = e.clientY - rect.top - y
        const u = (dx * Math.cos(angle) + dy * Math.sin(angle)) / cw + 0.5,
          v = (dy * Math.cos(angle) - dx * Math.sin(angle)) / ch + 0.5
        const [l, t, r, b] = clip.crop.map((n) => n / 100)
        if (u >= l && v >= t && u <= 1 - r && v <= 1 - b) {
          move(e, clip)
          return
        }
      }
    select()
  }
  function box(clip: Clip) {
    const { cw, ch, x, y, angle } = geometry(clip, clock.time, w, h)
    const [l, t, r, b] = clip.crop.map((n) => n / 100)
    return (
      <div className="bounding" style={{ left: x, top: y, transform: 'rotate(' + angle + 'rad)' }}>
        <div
          className="bounds"
          style={{
            left: (l - 0.5) * cw,
            top: (t - 0.5) * ch,
            width: cw * (1 - l - r),
            height: ch * (1 - t - b),
          }}
          onPointerDown={(e) => move(e, clip)}
        >
          {[0, 1, 2, 3].map((i) => (
            <div key={i}>
              <i title="Resize" className={'corner c' + i} onPointerDown={(e) => move(e, clip, 'scale')} />
              {!clip.text && (
                <i title="Crop" className={'edge c' + i} onPointerDown={(e) => move(e, clip, 'crop', i)} />
              )}
            </div>
          ))}
          <i className="rotate" title="Rotate" onPointerDown={(e) => move(e, clip, 'rotate')}>
            <RotateCw size={14} />
          </i>
        </div>
      </div>
    )
  }
  return (
    <main className="viewer" ref={viewer}>
      <div className="viewtools row">
        <label className="selectlabel">
          <Monitor size={16} />
          {p.ratio}
          <ChevronDown size={14} />
          <select
            aria-label="Aspect ratio"
            value={p.ratio}
            onChange={(e) => edit({ ratio: e.target.value as Ratio })}
          >
            {ratios.map((r, i) => (
              <option key={r} value={r}>
                {r} · {['YouTube', 'Shorts & Reels', 'Square', 'Portrait'][i]}
              </option>
            ))}
          </select>
        </label>
        <div className="grow" />
        <label className="selectlabel">
          {fit === 1 ? 'Fit' : Math.round(100 * fit) + '%'}
          <ChevronDown size={14} />
          <select aria-label="Preview zoom" value={fit} onChange={(e) => ui({ fit: +e.target.value })}>
            {[0.5, 0.75, 1, 1.25, 1.5, 2].map((z) => (
              <option value={z} key={z}>
                {z === 1 ? 'Fit' : z * 100 + '%'}
              </option>
            ))}
          </select>
        </label>
        <Button
          label="Full screen"
          onClick={() => (full ? document.exitFullscreen() : viewer.current?.requestFullscreen())}
        >
          {full ? <Minimize /> : <Maximize />}
        </Button>
      </div>
      <div className="stage" ref={area} onPointerDown={() => ui({ showBox: false })}>
        <div className="frame" style={{ width: w, height: h }}>
          <canvas ref={canvas} aria-label="Video preview" onPointerDown={hit} />
          {pickZoomFocus && (
            <div
              className="zoom-crosshair"
              aria-label="Zoom focus point"
              style={{ left: zoomFocus[0] * 100 + '%', top: zoomFocus[1] * 100 + '%' }}
            >
              <i className="horizontal" />
              <i className="vertical" />
            </div>
          )}
          {showBox && !pickZoomFocus && !rate && c && active(c) && (
            <>
              {box(c)}
              <label className="quick-opacity" onPointerDown={(e) => e.stopPropagation()}>
                Opacity
                <input
                  type="range"
                  aria-label="Canvas opacity"
                  min="0"
                  max="100"
                  value={valueAt(c, 'opacity', clock.time - c.start)}
                  onChange={(e) => update(c, animate(c, { opacity: +e.target.value }, clock.time), 'opacity')}
                />
              </label>
            </>
          )}
          {guides[0] && <div className="guide vertical" />}
          {guides[1] && <div className="guide horizontal" />}
          {!p.clips.length && (
            <button className="emptyFrame" onClick={() => ui({ panel: 'Media', mobile: 'library' })}>
              Add media to start editing
            </button>
          )}
        </div>
      </div>
      <div className="transport row">
        <div className="times">
          <span ref={counter} /> <b>/</b> <span>{timecode(lengthOf(p), p.fps)}</span>
        </div>
        <div className="row controls">
          <Button label="Go to start" onClick={() => seek(0)}>
            <SkipBack fill="currentColor" />
          </Button>
          <Button label="Previous frame (←)" onClick={() => seek(clock.time - 1 / p.fps)}>
            <ChevronLeft />
          </Button>
          <Button cls="play" label={rate ? 'Pause (Space)' : 'Play (Space)'} onClick={toggle}>
            {rate ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
          </Button>
          <Button label="Next frame (→)" onClick={() => seek(clock.time + 1 / p.fps)}>
            <ChevronRight />
          </Button>
          <Button label="Go to end" onClick={() => seek(lengthOf(p))}>
            <SkipForward fill="currentColor" />
          </Button>
        </div>
        <div className="right row">
          {!!rate && rate !== 1 && <small>{rate}×</small>}
          <Button label="Toggle preview audio" onClick={() => ui({ volume: volume ? 0 : 1 })}>
            {volume ? <Volume2 /> : <VolumeX />}
          </Button>
          <input
            aria-label="Preview volume"
            type="range"
            min={0}
            max={1}
            step=".01"
            value={volume}
            onChange={(e) => ui({ volume: +e.target.value })}
          />
        </div>
      </div>
    </main>
  )
}
