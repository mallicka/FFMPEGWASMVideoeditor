import { useEffect, useState } from 'react'
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ChevronDown,
  Crop,
  Crosshair,
  Diamond,
  FlipHorizontal2,
  FlipVertical2,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react'
import {
  animate,
  applyCaptionStyleToAll,
  clamp,
  clampFade,
  end,
  keyAt,
  keyTimes,
  looks,
  retime,
  transitions,
  uid,
  valueAt,
  type CaptionPreset,
  type Clip,
  type Property,
  type ZoomKey,
} from '../model'
import {
  assetOf,
  clock,
  detach,
  edit,
  notify,
  observe,
  seek,
  selected,
  setTrack,
  split,
  state,
  trackOf,
  ui,
  update,
  useStore,
} from '../store'
import { Button, NumberBox, Section, Slider } from './common'
export function Inspector() {
  const { p, inspect, zoomFocus, pickZoomFocus } = useStore(),
    c = selected(),
    a = assetOf(c)
  const [, refresh] = useState(0)
  useEffect(
    () =>
      observe(() => {
        if (!state().rate || Object.values(selected()?.keys || {}).some((a) => a?.length))
          refresh((x) => x + 1)
      }),
    [],
  )
  if (!c || trackOf(c)?.locked)
    return (
      <aside className="inspector">
        <div className="empty">
          <SlidersHorizontal size={27} />
          <h3>{c ? 'Track locked' : 'Inspector'}</h3>
          <p>{c ? 'Unlock the track to edit this clip.' : 'Select a clip to edit its properties.'}</p>
        </div>
      </aside>
    )
  const visual = trackOf(c)?.type !== 'audio' && a?.type !== 'audio',
    text = c.text != null
  const tabs = text ? ['Text', 'Style'] : visual ? ['Video', 'Audio', 'Speed'] : ['Audio', 'Speed']
  const tab = tabs.includes(inspect) ? inspect : tabs[0]
  const local = clamp(clock.time - c.start, 0, c.duration)
  const patch = (changes: Partial<Clip>, batch = '') => update(c, changes, batch)
  const v = (k: Property) => valueAt(c, k, local)
  const set = (k: Property, n: number) => patch(animate(c, { [k]: n }, clock.time), k)
  function diamond(...props: Property[]) {
    const here = props.some((k) => c!.keys[k]?.some((a) => Math.abs(a.time - local) < 0.012))
    const enabled = props.some((k) => c!.keys[k]?.length)
    return (
      <Button
        label={(here ? 'Remove' : 'Add') + ' keyframe · ' + props.join(', ')}
        cls={enabled ? 'key enabled' : 'key'}
        onClick={() => {
          let keys = c!.keys
          for (const k of props) keys = keyAt({ ...c!, keys }, k, local, here ? undefined : v(k))
          patch({ keys, ...Object.fromEntries(props.map((k) => [k, v(k)])) })
        }}
      >
        <Diamond size={13} fill={here ? 'currentColor' : 'none'} />
      </Button>
    )
  }
  const control = (k: Property, label: string, min: number, max: number, suffix: string) => (
    <Slider
      label={label}
      value={v(k)}
      min={min}
      max={max}
      suffix={suffix}
      onChange={(n) => set(k, n)}
      extra={diamond(k)}
    />
  )
  const keys = keyTimes(c)
  const track = trackOf(c)
  const addZoom = (scale: number) => {
    const key: ZoomKey = {
      id: uid(),
      time: local,
      duration: Math.min(2, Math.max(0.2, c.duration - local)),
      scale,
      x: zoomFocus[0],
      y: zoomFocus[1],
      follow: false,
    }
    patch({ zoomKeys: [...(c.zoomKeys ?? []), key] })
  }
  const updateZoom = (id: string, changes: Partial<ZoomKey>) =>
    patch(
      { zoomKeys: (c.zoomKeys ?? []).map((k) => (k.id === id ? { ...k, ...changes } : k)) },
      'zoom-' + id,
    )
  const timing = (speed: number, reverse = c.reverse) => {
    const next = retime(c, speed, reverse)
    edit({
      clips: p.clips.map((x) =>
        x === c
          ? next
          : x.track === c.track && x.start >= end(c) - 0.00001
            ? { ...x, start: x.start + next.duration - c.duration }
            : x,
      ),
    })
  }
  return (
    <aside className="inspector">
      <div className="tabs">
        {tabs.map((t) => (
          <button key={t} className={t === tab ? 'on' : ''} onClick={() => ui({ inspect: t })}>
            {t}
          </button>
        ))}
      </div>
      <div className="scroll grow">
        {tab === 'Text' && (
          <Section title="Text">
            <textarea
              aria-label="Edit text"
              value={c.text}
              onChange={(e) =>
                patch({ text: e.target.value, wordStyle: false, edited: true, words: undefined }, 'text')
              }
            />
            <div className="row">
              <select
                aria-label="Font"
                className="grow"
                value={c.font}
                onChange={(e) => patch({ font: e.target.value })}
              >
                {[
                  'Montserrat',
                  'Yesteryear',
                  'Anton',
                  'Playfair',
                  'Marker',
                  'Arial',
                  'Georgia',
                  'Courier New',
                ].map((f) => (
                  <option key={f}>{f}</option>
                ))}
              </select>
              <NumberBox
                label="Text size"
                min={8}
                max={600}
                value={c.size}
                onChange={(size) => patch({ size }, 'size')}
              />
            </div>
            <div className="row">
              <input
                type="color"
                aria-label="Text color"
                value={c.color}
                onChange={(e) => patch({ color: e.target.value }, 'color')}
              />
              <span className="grow">{c.color}</span>
              {[AlignLeft, AlignCenter, AlignRight].map((I, i) => (
                <Button
                  key={i}
                  label={['Left', 'Center', 'Right'][i]}
                  active={c.align === ['left', 'center', 'right'][i]}
                  onClick={() => patch({ align: (['left', 'center', 'right'] as const)[i] })}
                >
                  <I />
                </Button>
              ))}
            </div>
            <Slider
              label="Spacing"
              min={-5}
              max={40}
              value={c.tracking || 0}
              onChange={(tracking) => patch({ tracking }, 'tracking')}
            />
            {(['shadow', 'pill', 'outline'] as const).map((k, i) => (
              <label key={k} className="row">
                <input type="checkbox" checked={!!c[k]} onChange={() => patch({ [k]: !c[k] })} />
                {['Drop shadow', 'Background pill', 'Outline'][i]}
              </label>
            ))}
            <label className="row">
              Caption preset
              <select
                aria-label="Caption preset"
                className="grow"
                value={c.captionPreset ?? 'static'}
                onChange={(e) => patch({ captionPreset: e.target.value as CaptionPreset })}
              >
                <option value="static">Static</option>
                <option value="pill">Highlight Pill</option>
                <option value="pop">Pop-In Scale</option>
                <option value="fill">Color-Fill</option>
              </select>
            </label>
            <div className="row">
              <span>Highlight color</span>
              <input
                type="color"
                aria-label="Highlight color"
                value={c.highlightColor ?? '#ffdf36'}
                onChange={(e) => patch({ highlightColor: e.target.value }, 'highlight')}
              />
              <span className="grow">{c.highlightColor ?? '#ffdf36'}</span>
            </div>
            <button
              className="outline"
              disabled={!p.clips.some((x) => x.caption)}
              onClick={() => {
                edit({ clips: applyCaptionStyleToAll(p, c) })
                notify('Caption style applied to all captions')
              }}
            >
              Apply to all captions
            </button>
          </Section>
        )}
        {(tab === 'Video' || tab === 'Style' || tab === 'Text') && (
          <>
            <Section
              title="Transform"
              reset={() =>
                patch({
                  x: 0,
                  y: 0,
                  scale: 100,
                  rotation: 0,
                  flipX: false,
                  flipY: false,
                  keys: { volume: c.keys.volume ?? [], opacity: c.keys.opacity ?? [] },
                })
              }
            >
              {control('scale', 'Scale', 1, 300, '%')}
              <div className="row slider position">
                <span>Position</span>
                {(['x', 'y'] as const).map((k) => (
                  <NumberBox
                    key={k}
                    prefix={k.toUpperCase()}
                    label={'Position ' + k}
                    value={v(k)}
                    onChange={(n) => set(k, n)}
                  />
                ))}
                {diamond('x', 'y')}
              </div>
              {control('rotation', 'Rotation', -180, 180, '°')}
              <div className="row slider">
                <span>Flip</span>
                <Button
                  cls="soft"
                  label="Flip horizontally"
                  active={c.flipX}
                  onClick={() => patch({ flipX: !c.flipX })}
                >
                  <FlipHorizontal2 />
                </Button>
                <Button
                  cls="soft"
                  label="Flip vertically"
                  active={c.flipY}
                  onClick={() => patch({ flipY: !c.flipY })}
                >
                  <FlipVertical2 />
                </Button>
                {!text && (
                  <label className="selectlabel fit">
                    {c.fit === 'cover' ? 'Fill' : 'Fit'}
                    <ChevronDown size={13} />
                    <select
                      aria-label="Fitting"
                      value={c.fit}
                      onChange={(e) => patch({ fit: e.target.value as Clip['fit'] })}
                    >
                      <option value="cover">Fill</option>
                      <option value="contain">Fit</option>
                    </select>
                  </label>
                )}
              </div>
            </Section>
            <Section
              title="Appearance"
              reset={() => patch({ opacity: 100, keys: { ...c.keys, opacity: [] } })}
            >
              {control('opacity', 'Opacity', 0, 100, '%')}
            </Section>
            {!text && (
              <>
                <Section title="Click-to-Zoom & Cursor Follow">
                  <div className="row wrap">
                    <button className="outline grow" onClick={() => addZoom(1.5)}>
                      Zoom 1.5× to Cursor
                    </button>
                    <button className="outline grow" onClick={() => addZoom(2)}>
                      Zoom 2× to Cursor
                    </button>
                  </div>
                  <div className="row">
                    <Button
                      label="Pick focus on canvas"
                      active={pickZoomFocus}
                      onClick={() => {
                        ui({ pickZoomFocus: !pickZoomFocus, showBox: false, mobile: 'preview' })
                      }}
                    >
                      <Crosshair />
                    </Button>
                    <span className="grow">Pick focus on canvas</span>
                    <small>
                      X {zoomFocus[0].toFixed(2)} · Y {zoomFocus[1].toFixed(2)}
                    </small>
                  </div>
                  {c.zoomKeys?.length ? (
                    c.zoomKeys.map((k) => (
                      <div key={k.id} className="row zoomkey">
                        <button className="soft" onClick={() => seek(c.start + k.time)}>
                          {k.scale.toFixed(1)}× · {k.time.toFixed(2)}s
                        </button>
                        <NumberBox
                          label="Zoom duration"
                          min={0.1}
                          max={Math.max(0.1, c.duration)}
                          step={0.1}
                          suffix="s"
                          value={k.duration}
                          onChange={(duration) => updateZoom(k.id, { duration })}
                        />
                        <label className="row">
                          <input
                            type="checkbox"
                            checked={!!k.follow}
                            onChange={() => updateZoom(k.id, { follow: !k.follow })}
                          />
                          Follow
                        </label>
                        <Button
                          label="Delete zoom keyframe"
                          onClick={() => patch({ zoomKeys: (c.zoomKeys ?? []).filter((x) => x.id !== k.id) })}
                        >
                          <Trash2 size={13} />
                        </Button>
                      </div>
                    ))
                  ) : (
                    <p>No zoom keyframes. Pick a focus and add a zoom preset.</p>
                  )}
                </Section>
                <Section title="Crop" open={false} reset={() => patch({ crop: [0, 0, 0, 0] })}>
                  <button
                    className="outline"
                    onClick={() => {
                      seek(c.start + local)
                      ui({ showBox: true, mobile: 'preview' })
                    }}
                  >
                    <Crop />
                    On-canvas controls
                  </button>
                  {c.crop.map((value, i) => (
                    <Slider
                      key={i}
                      label={['Left', 'Top', 'Right', 'Bottom'][i]}
                      value={value}
                      max={99 - c.crop[(i + 2) % 4]}
                      onChange={(x) => patch({ crop: c.crop.map((v, j) => (j === i ? x : v)) }, 'crop')}
                      suffix="%"
                    />
                  ))}
                </Section>
                <Section
                  title="Color"
                  open={false}
                  reset={() =>
                    patch({ look: 'Original', brightness: 0, saturation: 0, contrast: 0, exposure: 0 })
                  }
                >
                  <select
                    aria-label="LUT preset"
                    value={c.look}
                    onChange={(e) => patch({ look: e.target.value as Clip['look'] })}
                  >
                    {looks.map((l) => (
                      <option key={l}>{l}</option>
                    ))}
                  </select>
                  {(['brightness', 'contrast', 'saturation', 'exposure'] as const).map((k, i) => (
                    <Slider
                      key={k}
                      label={['Brightness', 'Contrast', 'Saturation', 'Exposure'][i]}
                      value={c[k]}
                      min={i === 3 ? -3 : -100}
                      max={i === 3 ? 3 : 100}
                      step={i === 3 ? 0.1 : 1}
                      onChange={(n) => patch({ [k]: n }, k)}
                    />
                  ))}
                </Section>
                <Section
                  title="Chroma key"
                  open={false}
                  reset={() => patch({ chroma: 0, keyColor: '#00ff00' })}
                >
                  <label className="row">
                    Key color
                    <input
                      type="color"
                      value={c.keyColor}
                      onChange={(e) => patch({ keyColor: e.target.value }, 'keyColor')}
                    />
                  </label>
                  <Slider
                    label="Strength"
                    value={c.chroma}
                    onChange={(chroma) => patch({ chroma }, 'chroma')}
                    suffix="%"
                  />
                </Section>
              </>
            )}
            <Section title="Transition" open={false}>
              <select
                aria-label="Transition"
                value={c.transition}
                onChange={(e) => patch({ transition: e.target.value as Clip['transition'] })}
              >
                {transitions.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
              <Slider
                label="Duration"
                min={0.05}
                max={Math.min(5, c.duration)}
                step={0.05}
                value={c.transitionTime}
                onChange={(transitionTime) => patch({ transitionTime }, 'transitionTime')}
                suffix="s"
              />
            </Section>
          </>
        )}
        {tab === 'Audio' &&
          (a?.audio && c.freeze == null ? (
            <Section
              title="Clip audio"
              reset={() =>
                patch({ volume: 100, fadeIn: 0, fadeOut: 0, muted: false, keys: { ...c.keys, volume: [] } })
              }
            >
              {control('volume', 'Volume', 0, 200, '%')}
              {(['fadeIn', 'fadeOut'] as const).map((k, i) => (
                <Slider
                  key={k}
                  label={i ? 'Fade out' : 'Fade in'}
                  value={c[k]}
                  max={Math.min(c.duration, 15)}
                  step={0.05}
                  suffix="s"
                  onChange={(n) =>
                    patch(
                      k === 'fadeIn'
                        ? clampFade(n, c.fadeOut, c.duration, 'in')
                        : clampFade(c.fadeIn, n, c.duration, 'out'),
                      k,
                    )
                  }
                />
              ))}
              <label className="row">
                <input type="checkbox" checked={!!c.muted} onChange={() => patch({ muted: !c.muted })} />
                Mute clip
              </label>
              {a.type === 'video' && (
                <button className="outline" onClick={() => detach(c)}>
                  Detach audio to track
                </button>
              )}
              {track && track.type !== 'text' && (
                <>
                  <label className="row">
                    <input
                      type="checkbox"
                      checked={!!track.autoDuck}
                      onChange={() => setTrack(track, { autoDuck: !track.autoDuck })}
                    />
                    Auto-duck under speech
                  </label>
                  {track.autoDuck && (
                    <Slider
                      label="Duck depth"
                      min={-18}
                      max={-12}
                      step={1}
                      suffix=" dB"
                      value={track.duckDb ?? -15}
                      onChange={(duckDb) => setTrack(track, { duckDb }, track.id + 'duck')}
                    />
                  )}
                </>
              )}
              <button className="outline" onClick={() => ui({ panel: 'Captions', mobile: 'library' })}>
                Captions & silence removal
              </button>
            </Section>
          ) : (
            <p className="empty">This clip has no audio.</p>
          ))}
        {tab === 'Speed' && (
          <Section title="Playback speed" reset={() => timing(1, false)}>
            <div className="row speeds">
              {[0.5, 1, 1.5, 2, 4].map((s) => (
                <button className={s === c.speed ? 'active' : ''} key={s} onClick={() => timing(s)}>
                  {s}×
                </button>
              ))}
            </div>
            <Slider
              label="Speed"
              min={0.5}
              max={4}
              step={0.05}
              suffix="×"
              value={c.speed}
              onChange={(n) => timing(n)}
            />
            <label className="row">
              <input type="checkbox" checked={c.reverse} onChange={() => timing(c.speed, !c.reverse)} />
              Reverse playback
            </label>
            {a?.type === 'video' && (
              <button className="outline" onClick={() => split(c, clock.time, true)}>
                Insert freeze frame · 2s
              </button>
            )}
          </Section>
        )}
        {!!keys.length && (
          <Section title="Keyframes" reset={() => patch({ keys: {} })}>
            <label className="row">
              <input type="checkbox" checked={c.ease} onChange={() => patch({ ease: !c.ease })} />
              Ease in and out
            </label>
            <div className="row wrap">
              {keys.map((t) => (
                <button key={t} className="soft" onClick={() => seek(t + c.start)}>
                  {t.toFixed(2)}s
                </button>
              ))}
            </div>
          </Section>
        )}
      </div>
    </aside>
  )
}
