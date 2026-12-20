import { useFeed } from '../activity'
import { diffClips } from '../diff'
import { useMemo, useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import {
  ArrowLeftRight,
  BetweenVerticalStart,
  ChevronDown,
  Copy,
  Diamond,
  Eye,
  EyeOff,
  Film,
  Flag,
  Lock,
  LockOpen,
  Magnet,
  Maximize2,
  Minus,
  MousePointer2,
  Music2,
  Plus,
  Scissors,
  SlidersVertical,
  SplitSquareHorizontal,
  Trash2,
  Type,
  Video,
  Volume1,
  Volume2,
} from 'lucide-react'
import {
  keyTimes,
  clamp,
  clampFade,
  end,
  firstFree,
  lengthOf,
  minimapRangeToZoomScroll,
  minimapWindow,
  slice,
  timecode,
  type Clip,
  type Track,
} from '../model'
import {
  assetOf,
  clock,
  duplicate,
  edit,
  erase,
  insert,
  marker,
  newTrack,
  notify,
  observe,
  previewMatches,
  seek,
  select,
  selected,
  setTrack,
  split,
  state,
  ui,
  update,
  useStore,
} from '../store'
import { Button, drag, useSize } from './common'
import { notePosition } from '../review'
import { Wave } from './Library'

export function Timeline() {
  const { p, proposal, zoom, snap, blade, selected: id, silencePreview } = useStore(),
    c = selected()
  const focus = useFeed((s) => s.focus)
  const draft = proposal?.base === p ? proposal.draft : undefined
  const { kinds, lanes } = useMemo(() => {
    const changes = draft ? diffClips(p, draft) : []
    const kinds = new Map(changes.map((x) => [x.clip.id, x.kind]))
    const lanes = new Map<string, typeof changes>()
    for (const x of changes) {
      const key = x.clip.track + (x.kind === 'removed' ? '-removed' : '')
      if (!lanes.has(key)) lanes.set(key, [])
      lanes.get(key)!.push(x)
    }
    return { kinds, lanes }
  }, [p, draft])
  const [add, menu] = useState(false),
    [mix, mixer] = useState(false),
    [guide, line] = useState<number>(),
    [drop, setDrop] = useState(''),
    [scrollX, scroll] = useState(0)
  const viewport = useRef<HTMLDivElement>(null),
    playhead = useRef<HTMLDivElement>(null),
    minimap = useRef<HTMLDivElement>(null),
    minimapHead = useRef<HTMLDivElement>(null)
  const { width } = useSize(viewport)
  const gutter = width <= 740 ? 86 : 212
  const len = lengthOf(p)
  const laneWidth = Math.max(1, width - gutter)
  const basePx = Math.max(1, (width - gutter - 34) / Math.max(10, len))
  const px = basePx * zoom
  const total = Math.max(laneWidth, (Math.max(len, draft ? lengthOf(draft) : 0) + 3) * px)
  const baseTotal = Math.max(laneWidth, (len + 3) * basePx)
  const contentWidth = total + gutter
  const map = minimapWindow(scrollX || 0, laneWidth, total)
  const mapDuration = total / px
  const anchor = useRef<[number, number] | undefined>(undefined)
  const time = (x: number) =>
    Math.max(
      0,
      (x - viewport.current!.getBoundingClientRect().left - gutter + viewport.current!.scrollLeft) / px,
    )
  const setZoom = (z: number, x?: number) => {
    const loc = x ?? gutter + clock.time * px - viewport.current!.scrollLeft
    const target = clamp(loc, gutter, width)
    anchor.current = [time(target), target - gutter]
    ui({ zoom: clamp(z, 0.25, 64) })
  }
  useLayoutEffect(() => {
    if (anchor.current) {
      const [t, x] = anchor.current
      viewport.current!.scrollLeft = t * px - x
      anchor.current = undefined
    } else if (zoom === 1) viewport.current!.scrollLeft = 0
    return observe(() => {
      const x = clock.time * px,
        el = viewport.current!
      playhead.current!.style.transform = 'translate3d(' + x + 'px,0,0)'
      if (minimapHead.current)
        minimapHead.current.style.left = (clock.time / Math.max(0.0001, mapDuration)) * 100 + '%'
      if (state().rate && (x - el.scrollLeft > width - gutter - 4 || x < el.scrollLeft))
        el.scrollLeft = x - width * 0.3
    })
  }, [px, width, len, mapDuration])
  useEffect(() => {
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) {
        e.preventDefault()
        setZoom(zoom * Math.exp(-e.deltaY * 0.006), e.clientX)
      }
    }
    const el = viewport.current!
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  })
  function scrub(e: PointerEvent) {
    const set = (x: number) => seek(Math.round(time(x) * p.fps) / p.fps)
    set(e.clientX)
    drag(e, (_, __, ev) => set(ev.clientX))
  }
  function manipulate(e: PointerEvent, x: Clip, tr: Track, kind = 'move') {
    if (tr.locked) return
    select(x)
    ui({ rate: 0 })
    if (blade && kind === 'move') {
      const t = time(e.clientX)
      seek(t)
      split(x, t)
      e.stopPropagation()
      return
    }
    const a = assetOf(x),
      canExtend = !a || a.type === 'image' || x.freeze != null
    const edges = [
      0,
      clock.time,
      ...p.markers,
      ...p.clips.filter((o) => o !== x).flatMap((o) => [o.start, end(o)]),
    ]
    const min = 1 / p.fps,
      others = p.clips.filter((o) => o !== x && o.track === x.track)
    const left = Math.max(0, ...others.filter((o) => end(o) <= x.start + 0.00001).map(end))
    const right = Math.min(Infinity, ...others.filter((o) => o.start >= end(x) - 0.00001).map((o) => o.start))
    let moved = false
    drag(
      e,
      (dx, dy, ev) => {
        if (!moved && Math.hypot(dx, dy) < 3) return
        moved = true
        let d = Math.round((dx / px) * p.fps) / p.fps
        const snapTimes = kind === 'move' ? [x.start, end(x)] : [kind === 'left' ? x.start : end(x)]
        let closest = 8 / px,
          at: number | undefined,
          adjust = 0
        if (snap && !ev.shiftKey)
          for (const t of snapTimes)
            for (const target of edges) {
              const diff = target - (t + d)
              if (Math.abs(diff) < closest) {
                closest = Math.abs(diff)
                at = target
                adjust = diff
              }
            }
        d += adjust
        line(at)
        const extra = canExtend ? Infinity : Math.max(0, (a.duration - x.offset) / x.speed - x.duration)
        const before = canExtend ? Infinity : x.offset / x.speed
        let changes: Partial<Clip>
        if (kind === 'left')
          changes = slice(
            x,
            clamp(d, Math.max(left - x.start, -(x.reverse ? extra : before)), x.duration - min),
            x.duration,
          )
        else if (kind === 'right')
          changes = slice(
            x,
            0,
            clamp(x.duration + d, min, Math.min(right - x.start, x.duration + (x.reverse ? before : extra))),
          )
        else if (kind === 'in' || kind === 'out') {
          line(undefined)
          changes =
            kind === 'in'
              ? clampFade(x.fadeIn + dx / px, x.fadeOut, x.duration, 'in')
              : clampFade(x.fadeIn, x.fadeOut - dx / px, x.duration, 'out')
        } else {
          const row = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>('[data-row]')
            ?.dataset.row
          const target = p.tracks.find((t) => t.id === row && t.type === tr.type && !t.locked) ?? tr
          const start = Math.max(0, x.start + d)
          if (target === tr) changes = { start: clamp(start, left, right - x.duration), track: x.track }
          else if (firstFree(p, target.id, start, x.duration, x.id) === start)
            changes = { start, track: target.id }
          else return
        }
        update(x, changes, kind)
      },
      () => {
        line(undefined)
        if (!moved && kind === 'move' && (clock.time < x.start || clock.time >= end(x)))
          seek(Math.min(end(x) - 0.001, Math.max(x.start, time(e.clientX))))
      },
    )
  }
  function drawClip(x: Clip, tr: Track) {
    const a = assetOf(x),
      audio = tr.type === 'audio',
      text = x.text != null
    const frames = a?.frames?.length ? a.frames : [a?.thumb]
    const count = Math.min(70, Math.max(1, Math.round((x.duration * px) / 67)))
    return (
      <div
        key={x.id}
        role="button"
        aria-label={x.text ?? a?.name}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter') select(x)
        }}
        className={
          'clip ' +
          tr.type +
          (id === x.id ? ' selected' : '') +
          (x.muted ? ' silent' : '') +
          (focus?.clipId === x.id ? ' agent-focus' : '') +
          (kinds.has(x.id) ? ' diff-' + kinds.get(x.id) : '')
        }
        style={{ left: x.start * px, width: Math.max(2, x.duration * px - 2) }}
        onPointerDown={(e) => manipulate(e, x, tr)}
        onDoubleClick={() => {
          select(x, true)
          ui({ mobile: 'inspector' })
        }}
      >
        <div className="clipcontent">
          <div className="clipname">
            {audio ? <Music2 /> : text ? <Type /> : <Film />}
            <span>{x.text ?? a?.name}</span>
            {x.freeze != null ? 'Freeze' : x.speed !== 1 ? x.speed + '×' : x.reverse ? '↤' : ''}
          </div>
          {!text && !audio && (
            <div className="strip">
              {Array.from({ length: count }, (_, i) => (
                <div
                  key={i}
                  style={{
                    backgroundImage:
                      'url("' +
                      frames[Math.floor(((x.reverse ? count - i - 1 : i) / count) * frames.length)] +
                      '")',
                  }}
                />
              ))}
            </div>
          )}
          {a?.audio && (
            <Wave
              wave={a.wave}
              start={x.offset / a.duration}
              duration={(x.duration * x.speed) / a.duration}
              reverse={x.reverse}
            />
          )}
          {keyTimes(x).map((time, i) => (
            <Diamond className="keymark" key={i} style={{ left: (time / x.duration) * 100 + '%' }} />
          ))}
        </div>
        {silencePreview &&
          previewMatches(silencePreview, x) &&
          silencePreview.ranges.map(([s, e], i) => (
            <i
              key={'silence-' + i}
              className="silence-mark"
              style={{
                left: (s / Math.max(0.0001, x.duration)) * 100 + '%',
                width: ((e - s) / Math.max(0.0001, x.duration)) * 100 + '%',
              }}
            />
          ))}
        {a?.audio && (x.fadeIn > 0 || x.fadeOut > 0) && (
          <>
            {x.fadeIn > 0 && (
              <svg
                className="fadecurve in"
                style={{ width: Math.max(2, x.fadeIn * px) }}
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                <path d="M0 100 Q 30 30 100 0 L100 100 Z" />
              </svg>
            )}
            {x.fadeOut > 0 && (
              <svg
                className="fadecurve out"
                style={{ width: Math.max(2, x.fadeOut * px) }}
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                <path d="M0 0 Q 70 30 100 100 L0 100 Z" />
              </svg>
            )}
          </>
        )}
        {!tr.locked && (
          <>
            <i className="trim left" title="Trim start" onPointerDown={(e) => manipulate(e, x, tr, 'left')} />
            <i className="trim right" title="Trim end" onPointerDown={(e) => manipulate(e, x, tr, 'right')} />
            {a?.audio && (
              <>
                <i
                  className="fade in"
                  title="Fade in"
                  style={{ left: 7 }}
                  onPointerDown={(e) => manipulate(e, x, tr, 'in')}
                />
                <i
                  className="fade out"
                  title="Fade out"
                  style={{ right: 7 }}
                  onPointerDown={(e) => manipulate(e, x, tr, 'out')}
                />
                {x.fadeIn > 0 && (
                  <span className="fadebadge in" style={{ left: Math.min(8, x.fadeIn * px) }}>
                    {x.fadeIn.toFixed(2)}s
                  </span>
                )}
                {x.fadeOut > 0 && (
                  <span className="fadebadge out" style={{ right: Math.min(8, x.fadeOut * px) }}>
                    {x.fadeOut.toFixed(2)}s
                  </span>
                )}
              </>
            )}
            {x.transition !== 'None' && (
              <button
                className="transition"
                title={x.transition}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => {
                  select(x)
                  ui({ panel: 'Transitions', mobile: 'library' })
                }}
              >
                <SplitSquareHorizontal size={14} />
              </button>
            )}
          </>
        )}
      </div>
    )
  }
  const interval =
    [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600].find((n) => n * px >= 58) ?? 7200
  const start = Math.floor(scrollX / (px * interval))
  const applyZoomRange = (startFrac: number, endFrac: number) => {
    const { zoom: z, scrollLeft } = minimapRangeToZoomScroll(startFrac, endFrac, laneWidth, baseTotal)
    ui({ zoom: z })
    requestAnimationFrame(() => {
      if (!viewport.current) return
      viewport.current.scrollLeft = scrollLeft
      scroll(viewport.current.scrollLeft)
    })
  }
  const jumpMinimap = (e: PointerEvent) => {
    if (!minimap.current) return
    const rect = minimap.current.getBoundingClientRect(),
      f = clamp((e.clientX - rect.left) / Math.max(1, rect.width), 0, 1)
    const left = clamp(f - map.width / 2, 0, 1 - map.width) * total
    viewport.current!.scrollLeft = left
    scroll(left)
  }
  return (
    <div className="timeline">
      <div className="toolbar row">
        <Button active={!blade} label="Selection (A)" onClick={() => ui({ blade: false })}>
          <MousePointer2 fill="currentColor" />
        </Button>
        <Button label="Blade mode (B)" active={blade} onClick={() => ui({ blade: !blade })}>
          <BetweenVerticalStart />
        </Button>
        <i className="sep" />
        <Button label="Split at playhead (⌘ B)" onClick={() => split()}>
          <Scissors />
        </Button>
        <Button label="Duplicate (⌘ D)" disabled={!c} onClick={() => duplicate()}>
          <Copy />
        </Button>
        <Button label="Delete (Backspace)" disabled={!c} onClick={() => erase()}>
          <Trash2 />
        </Button>
        <Button label="Ripple delete (Shift Delete)" disabled={!c} onClick={() => erase(true)}>
          <ArrowLeftRight />
        </Button>
        <i className="sep" />
        <Button label="Toggle marker (M)" onClick={marker}>
          <Flag />
        </Button>
        <Button label="Audio mixer" active={mix} onClick={() => mixer(!mix)}>
          <SlidersVertical />
        </Button>
        <div className="grow" />
        <Button label="Snapping (N)" active={snap} onClick={() => ui({ snap: !snap })}>
          <Magnet />
        </Button>
        <i className="sep" />
        <Button label="Zoom out" onClick={() => setZoom(zoom / 1.4)}>
          <Minus />
        </Button>
        <input
          aria-label="Timeline zoom"
          type="range"
          min="-2"
          max="6"
          step=".05"
          value={Math.log2(zoom)}
          onChange={(e) => setZoom(2 ** +e.target.value)}
        />
        <Button label="Zoom in" onClick={() => setZoom(zoom * 1.4)}>
          <Plus />
        </Button>
        <Button
          label="Fit timeline (Shift Z)"
          onClick={() => {
            ui({ zoom: 1 })
            viewport.current!.scrollLeft = 0
          }}
        >
          <Maximize2 />
        </Button>
      </div>
      {mix && (
        <div className="popup mixer">
          <strong>Audio mixer</strong>
          {p.tracks
            .filter((t) => t.type !== 'text')
            .map((t) => (
              <div key={t.id} className="mixer-track">
                <label className="row">
                  {t.name}
                  <input
                    type="range"
                    min={0}
                    max={200}
                    value={t.gain ?? 100}
                    onChange={(e) => setTrack(t, { gain: +e.target.value }, t.id)}
                  />
                  {t.gain ?? 100}%
                </label>
                <div className="row">
                  <Button
                    label={'Auto-duck ' + t.name}
                    active={!!t.autoDuck}
                    onClick={() => setTrack(t, { autoDuck: !t.autoDuck })}
                  >
                    <Volume1 />
                  </Button>
                  <span className="grow">{t.autoDuck ? 'Auto-duck' : 'Auto-duck off'}</span>
                  {t.autoDuck && (
                    <>
                      <input
                        aria-label={'Duck depth ' + t.name}
                        type="range"
                        min={-18}
                        max={-12}
                        step={1}
                        value={t.duckDb ?? -15}
                        onChange={(e) => setTrack(t, { duckDb: +e.target.value }, t.id + 'duck')}
                      />
                      <small>{t.duckDb ?? -15} dB</small>
                    </>
                  )}
                </div>
              </div>
            ))}
        </div>
      )}
      {add && (
        <div className="popup addtrack">
          {(['video', 'text', 'audio'] as const).map((type) => (
            <button
              key={type}
              onClick={() => {
                edit({ tracks: newTrack(type).tracks })
                menu(false)
              }}
            >
              Add {type} track
            </button>
          ))}
          {p.tracks
            .filter((t) => !p.clips.some((c) => c.track === t.id))
            .map((t) => (
              <button
                key={t.id}
                onClick={() => {
                  edit({ tracks: p.tracks.filter((o) => o !== t) })
                  menu(false)
                }}
              >
                Remove {t.name}
              </button>
            ))}
        </div>
      )}
      <div
        className={'tracks ' + (blade ? 'blade' : '')}
        ref={viewport}
        onScroll={(e) => scroll(e.currentTarget.scrollLeft)}
      >
        <div className="trackinner" style={{ width: total + gutter }}>
          <div className="ruler track">
            <div className="trackhead">
              <button className="row" onClick={() => menu(!add)}>
                <Plus size={15} />
                Add track
                <ChevronDown size={12} />
              </button>
            </div>
            <div
              className="lane"
              onPointerDown={scrub}
              style={{ backgroundSize: (px * interval) / 5 + 'px 4px' }}
            >
              {Array.from({ length: Math.ceil(width / (px * interval)) + 2 }, (_, i) => {
                const t = (i + start) * interval
                return (
                  <span className="tick" key={t} style={{ left: t * px }}>
                    {interval >= 1 ? timecode(t, 30, true) : t.toFixed(2)}
                  </span>
                )
              })}
              {p.notes
                ?.filter((n) => !n.resolved)
                .map((n) => {
                  const t = notePosition(p, n)
                  return t == null ? null : (
                    <button
                      key={n.id}
                      title={n.text}
                      aria-label={'Review note: ' + n.text}
                      className="note-pin"
                      style={{ left: t * px }}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={() => {
                        seek(t)
                        ui({ review: 'Notes', mobile: 'inspector' })
                      }}
                    >
                      ●
                    </button>
                  )
                })}
              {p.markers.map((m) => (
                <button
                  key={m}
                  title="Remove marker"
                  className="marker"
                  style={{ left: m * px }}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => edit({ markers: p.markers.filter((t) => m !== t) })}
                >
                  <Flag size={13} fill="currentColor" />
                </button>
              ))}
            </div>
          </div>
          {Array.from(lanes, ([key, items]) => (
            <div key={key} className="track diff-track">
              <div className="trackhead row">
                Draft ·{' '}
                {items[0].clip.caption
                  ? 'CC'
                  : (draft?.tracks.find((t) => t.id === items[0].clip.track)?.name ?? items.length)}
              </div>
              <div className="lane">
                {items.flatMap(({ clip, kind, label, fields, segments }) =>
                  segments.map(({ start, duration, title }, i) => {
                    const desc =
                      kind +
                      ' · ' +
                      (title ? title + ' · ' : '') +
                      label +
                      (kind === 'changed' && !title
                        ? ' · ' + fields.map((f) => f.replace(/([A-Z])/g, ' $1').toLowerCase()).join(', ')
                        : '')
                    return (
                      <button
                        className={'diff-block ' + kind}
                        key={clip.id + i}
                        title={desc}
                        style={{
                          left: start * px,
                          width: Math.max(3, duration * px),
                          paddingInline: duration * px < 18 ? 0 : 5,
                        }}
                        onClick={() => {
                          ui({
                            review: 'Assistant',
                            mobile: 'inspector',
                            draftCursor: { id: proposal!.id, time: start + duration / 2 },
                          })
                          seek(start)
                        }}
                      >
                        {duration * px < 32
                          ? kind === 'added'
                            ? '+'
                            : kind === 'removed'
                              ? '−'
                              : '~'
                          : desc}
                      </button>
                    )
                  }),
                )}
              </div>
            </div>
          ))}
          {p.tracks.map((t) => (
            <div
              key={t.id}
              className={
                'track ' + t.type + (t.collapsed ? ' collapsed' : '') + (t.hidden || t.locked ? ' dim' : '')
              }
            >
              <div className="trackhead row">
                {t.type === 'video' ? <Video /> : t.type === 'text' ? <Type /> : <Music2 />}
                <span>{t.name}</span>
                <Button
                  label={(t.locked ? 'Unlock ' : 'Lock ') + t.name}
                  active={t.locked}
                  onClick={() => setTrack(t, { locked: !t.locked })}
                >
                  {t.locked ? <Lock /> : <LockOpen />}
                </Button>
                {t.type !== 'audio' && (
                  <Button
                    label={(t.hidden ? 'Show ' : 'Hide ') + t.name}
                    onClick={() => setTrack(t, { hidden: !t.hidden })}
                  >
                    {t.hidden ? <EyeOff /> : <Eye />}
                  </Button>
                )}
                <Button
                  label={'Mute ' + t.name}
                  active={t.muted}
                  onClick={() => setTrack(t, { muted: !t.muted })}
                >
                  M
                </Button>
                <Button
                  label={'Solo ' + t.name}
                  active={t.solo}
                  onClick={() => setTrack(t, { solo: !t.solo })}
                >
                  S
                </Button>
                {t.type !== 'text' && (
                  <Button
                    label={'Auto-duck ' + t.name}
                    active={!!t.autoDuck}
                    onClick={() => setTrack(t, { autoDuck: !t.autoDuck })}
                  >
                    <Volume1 />
                  </Button>
                )}
                <Button
                  label={(t.collapsed ? 'Expand ' : 'Collapse ') + t.name}
                  active={!!t.collapsed}
                  onClick={() => setTrack(t, { collapsed: !t.collapsed })}
                >
                  <ChevronDown style={{ transform: t.collapsed ? 'rotate(-90deg)' : '' }} />
                </Button>
              </div>
              <div
                className={'lane ' + (drop === t.id ? 'dropping' : '')}
                data-row={t.id}
                onPointerDown={(e) => {
                  select()
                  scrub(e)
                }}
                onDragOver={(e) => {
                  e.preventDefault()
                  setDrop(t.id)
                }}
                onDragLeave={() => setDrop('')}
                onDrop={(e) => {
                  setDrop('')
                  const a = p.assets.find((a) => a.id === e.dataTransfer.getData('asset'))
                  if (!a) return
                  e.stopPropagation()
                  e.preventDefault()
                  if (t.locked || t.type !== (a.type === 'audio' ? 'audio' : 'video')) {
                    notify('Choose an unlocked ' + (a.type === 'audio' ? 'audio' : 'video') + ' track')
                    return
                  }
                  let start = time(e.clientX)
                  if (snap) {
                    const match = [0, clock.time, ...p.clips.map(end)].find(
                      (n) => Math.abs(n - start) * px < 9,
                    )
                    if (match !== undefined) start = match
                  }
                  insert(a, {}, t.id, start)
                }}
              >
                {p.clips.filter((x) => x.track === t.id).map((x) => drawClip(x, t))}
              </div>
            </div>
          ))}
          {focus?.time !== undefined && (
            <div className="agent-line" style={{ left: gutter + px * focus.time }}>
              <span>Agent</span>
            </div>
          )}
          <div className="playhead" ref={playhead}>
            <i onPointerDown={scrub} />
          </div>
          {guide !== undefined && <div className="snapline" style={{ left: gutter + guide * px }} />}
        </div>
      </div>
      <div className="minimap" ref={minimap} onPointerDown={jumpMinimap} aria-label="Timeline overview">
        <div className="minimap-clips" aria-hidden="true">
          {p.tracks.map((tr, ti) =>
            p.clips
              .filter((x) => x.track === tr.id)
              .map((x) => (
                <i
                  key={x.id}
                  className={tr.type}
                  style={{
                    left: (x.start / Math.max(0.0001, mapDuration)) * 100 + '%',
                    width: Math.max(0.4, (x.duration / Math.max(0.0001, mapDuration)) * 100) + '%',
                    top: (ti / Math.max(1, p.tracks.length)) * 100 + '%',
                    height: 100 / Math.max(1, p.tracks.length) - 2 + '%',
                  }}
                />
              )),
          )}
        </div>
        <div
          className="minimap-window"
          style={{ left: map.start * 100 + '%', width: map.width * 100 + '%' }}
          onPointerDown={(e) => {
            const el = minimap.current!
            const initial = viewport.current!.scrollLeft
            drag(e, (dx) => {
              if (dx === 0) return
              const next = clamp(
                initial + (dx / Math.max(1, el.clientWidth)) * total,
                0,
                Math.max(0, total - laneWidth),
              )
              viewport.current!.scrollLeft = next
              scroll(next)
            })
          }}
        >
          <i
            className="minimap-handle left"
            title="Zoom to range start"
            onPointerDown={(e) => {
              const el = minimap.current!
              const s = map.start,
                end = map.start + map.width
              drag(e, (dx) => {
                if (dx === 0) return
                const frac = dx / Math.max(1, el.clientWidth)
                applyZoomRange(clamp(s + frac, 0, end - 0.02), end)
              })
            }}
          />
          <i
            className="minimap-handle right"
            title="Zoom to range end"
            onPointerDown={(e) => {
              const el = minimap.current!
              const s = map.start,
                end = map.start + map.width
              drag(e, (dx) => {
                if (dx === 0) return
                const frac = dx / Math.max(1, el.clientWidth)
                applyZoomRange(s, clamp(end + frac, s + 0.02, 1))
              })
            }}
          />
        </div>
        <div
          className="minimap-playhead"
          ref={minimapHead}
          style={{ left: (clock.time / Math.max(0.0001, mapDuration)) * 100 + '%' }}
        />
      </div>
    </div>
  )
}
