import { CanvasSink, type WrappedCanvas, type Input } from 'mediabunny'
import {
  clamp,
  end,
  fitSize,
  lengthOf,
  sourceAt,
  trackVisible,
  valueAt,
  wordAnimState,
  zoomTransformAt,
  type Project,
  type Clip,
  type Asset,
  type Word,
  type CaptionPreset,
} from '../model'
import { readFile } from './files'
import { openInput } from './containers'
import { gpuGrader, grade } from './grade'
import script from '@fontsource/yesteryear/files/yesteryear-latin-400-normal.woff2?url'
import sans from '@fontsource-variable/montserrat/files/montserrat-latin-wght-normal.woff2?url'
import serif from '@fontsource-variable/playfair-display/files/playfair-display-latin-wght-normal.woff2?url'
import marker from '@fontsource/permanent-marker/files/permanent-marker-latin-400-normal.woff2?url'
import anton from '@fontsource/anton/files/anton-latin-400-normal.woff2?url'
const fonts: Record<string, string> = {
  Yesteryear: script,
  Montserrat: sans,
  Playfair: serif,
  Marker: marker,
  Anton: anton,
}
async function loadFonts() {
  await Promise.all(
    Object.entries(fonts).map(async ([name, url]) => {
      const font = await new FontFace(name, 'url(' + url + ')', {
        weight: ['Montserrat', 'Playfair'].includes(name) ? '100 900' : '400',
      }).load()
      ;(self as unknown as { fonts: FontFaceSet }).fonts.add(font)
    }),
  )
}
type Source = {
  bmp?: ImageBitmap
  input?: Input
  sink?: CanvasSink
  current?: WrappedCanvas
  iterator?: AsyncGenerator<WrappedCanvas, void, unknown>
  first?: number
}
async function getFrame(s: Source, time: number) {
  if (s.bmp) return s.bmp
  const t = Math.max(s.first!, time)
  let frame = s.current
  if (!frame || frame.timestamp > t + 0.000001 || t > frame.timestamp + 0.45) {
    await s.iterator?.return()
    s.iterator = s.sink!.canvases(t)
    frame = undefined
  }
  while (!frame || frame.timestamp + Math.max(frame.duration, 0.001) <= t + 0.000001) {
    const next = await s.iterator!.next()
    if (next.done) break
    frame = next.value
  }
  if (!frame) frame = (await s.sink!.getCanvas(t)) ?? undefined
  s.current = frame
  return frame?.canvas as OffscreenCanvas | undefined
}
type Ctx = OffscreenCanvasRenderingContext2D
function synthWords(text: string, duration: number): Word[] {
  const tokens = text.trim().split(/\s+/).filter(Boolean)
  if (!tokens.length) return []
  const each = Math.max(0.001, duration / tokens.length)
  return tokens.map((token, i) => ({ text: token, start: i * each, end: (i + 1) * each }))
}
function wordsMatchText(words: Word[], text: string): boolean {
  const tokens = words.map((w) => w.text.trim()).filter(Boolean),
    expected = text.trim().split(/\s+/).filter(Boolean)
  return tokens.length === expected.length && tokens.every((t, i) => t === expected[i])
}
function title(ctx: Ctx, c: Clip, t: number, w: number, h: number) {
  const size = (c.size * h) / 1080
  ctx.font =
    (['Montserrat', 'Playfair', 'Arial'].includes(c.font) ? '800 ' : '400 ') +
    size +
    'px ' +
    c.font +
    ', sans-serif'
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'center'
  ctx.letterSpacing = ((c.tracking || 0) * h) / 1080 + 'px'
  const lines = (c.text || '').split('\n')
  const preset: CaptionPreset = c.captionPreset ?? (c.wordStyle ? 'pop' : 'static')
  const words =
    c.words?.length && wordsMatchText(c.words, c.text || '')
      ? c.words
      : preset !== 'static' && c.text?.trim()
        ? synthWords(c.text, c.duration)
        : undefined
  const wordMode = !!words?.length && (!!c.wordStyle || preset !== 'static')
  const widths = lines.map((s) => ctx.measureText(s).width)
  const width = Math.max(...widths)
  // Keep title presets readable when switching from landscape to a short.
  const shrink = Math.min(1, (w * 0.9) / (width + (c.pill ? size * 0.64 : 0) || 1))
  ctx.scale(shrink, shrink)
  if (c.pill) {
    ctx.fillStyle = 'rgba(12,12,15,.85)'
    ctx.beginPath()
    ctx.roundRect(
      -width / 2 - size * 0.32,
      -size * 0.63 * lines.length,
      width + size * 0.64,
      size * 1.26 * lines.length,
      size * 0.26,
    )
    ctx.fill()
  }
  if (c.shadow) {
    ctx.shadowColor = 'rgba(0,0,0,.35)'
    ctx.shadowBlur = size * 0.085
    ctx.shadowOffsetY = size * 0.036
  }
  ctx.lineJoin = 'round'
  ctx.lineWidth = size * 0.09
  ctx.strokeStyle = 'black'
  const highlight = c.highlightColor || '#ffdf36'
  if (wordMode && words) {
    const lineTokens = lines.map((line) => line.trim().split(/\s+/).filter(Boolean))
    const matches = lineTokens.reduce((n, l) => n + l.length, 0) === words.length
    const rows: Word[][] = []
    if (matches) {
      let at = 0
      for (const tokens of lineTokens) {
        rows.push(words.slice(at, at + tokens.length))
        at += tokens.length
      }
    } else rows.push(words)
    const space = ctx.measureText(' ').width
    for (const [i, row] of rows.entries()) {
      if (!row.length) continue
      const y = (i - (rows.length - 1) / 2) * size * 1.15
      const len = row.map((word) => ctx.measureText(word.text.trim()).width)
      const total = len.reduce((n, n2) => n + n2, 0) + space * (row.length - 1)
      let x =
        c.align === 'left'
          ? -width / 2
          : c.align === 'right'
            ? width / 2 - total
            : -total / 2
      for (const [j, word] of row.entries()) {
        const text = word.text.trim(),
          st = wordAnimState(preset, t, word),
          cx = x + len[j] / 2
        if (preset === 'pill' && st.pillAlpha > 0) {
          ctx.save()
          ctx.globalAlpha *= st.pillAlpha * 0.85
          ctx.fillStyle = highlight
          const padX = size * 0.16,
            padY = size * 0.12
          ctx.beginPath()
          ctx.roundRect(
            cx - len[j] / 2 - padX,
            y - size * 0.55 - padY,
            len[j] + padX * 2,
            size * 1.1 + padY * 2,
            size * 0.24,
          )
          ctx.fill()
          ctx.restore()
        }
        ctx.save()
        ctx.translate(cx, y)
        if (st.scale !== 1) ctx.scale(st.scale, st.scale)
        let fill = c.color
        if (preset === 'fill' && (st.spoken || st.active)) fill = highlight
        else if (preset === 'pop' && st.active) fill = highlight
        ctx.fillStyle = fill
        if (c.outline) ctx.strokeText(text, 0, 0)
        ctx.fillText(text, 0, 0)
        ctx.restore()
        x += len[j] + space
      }
    }
    return [width * shrink, size * rows.length * 1.22 * shrink]
  }
  for (const [i, line] of lines.entries()) {
    const y = (i - (lines.length - 1) / 2) * size * 1.15
    const x = (width - widths[i]) * (c.align === 'left' ? -0.5 : c.align === 'right' ? 0.5 : 0)
    ctx.fillStyle = c.color
    if (c.outline) ctx.strokeText(line, x, y)
    ctx.fillText(line, x, y)
  }
  return [width * shrink, size * lines.length * 1.22 * shrink]
}
export async function renderer(canvas: OffscreenCanvas, preview = false) {
  const ctx = canvas.getContext('2d', { alpha: false })!
  const sources = new Map<string, Source>()
  const gpu = await gpuGrader().catch(() => undefined)
  await loadFonts()
  async function source(a: Asset) {
    const key = a.id + (a.proxy && preview ? '-proxy' : '')
    let s = sources.get(key)
    if (!s) {
      const file = await readFile(a, preview)
      if (a.type === 'image') s = { bmp: await createImageBitmap(file) }
      else {
        const input = openInput(file),
          v = (await input.getPrimaryVideoTrack())!
        s = {
          input,
          first: await v.getFirstTimestamp(),
          sink: new CanvasSink(v, {
            width: preview ? Math.min(1440, a.width) : a.width,
            alpha: true,
            poolSize: 2,
          }),
        }
      }
    }
    sources.delete(key)
    sources.set(key, s)
    if (sources.size > 5) {
      const [old, entry] = sources.entries().next().value!
      await entry.iterator?.return()
      entry.input?.dispose()
      entry.bmp?.close()
      sources.delete(old)
    }
    return s
  }
  return {
    gpu: !!gpu,
    async draw(p: Project, at: number) {
      const w = canvas.width,
        h = canvas.height,
        t = Math.max(0, Math.min(at, lengthOf(p) - 0.00001))
      const boxes: Record<string, number[]> = {}
      async function layer(c: Clip, local: number, alpha = 1, dx = 0, dy = 0, zoom = 1) {
        const a = p.assets.find((a) => a.id === c.asset)
        const v = (k: Parameters<typeof valueAt>[1]) => valueAt(c, k, local)
        ctx.save()
        try {
          ctx.globalAlpha = v('opacity') * 0.01 * alpha
          ctx.translate(w / 2 + (v('x') * h) / 1080 + dx * w, h / 2 + (v('y') * h) / 1080 + dy * h)
          ctx.rotate((v('rotation') * Math.PI) / 180)
          const scale = (v('scale') / 100) * zoom
          ctx.scale(scale * (c.flipX ? -1 : 1), scale * (c.flipY ? -1 : 1))
          if (c.text != null) boxes[c.id] = title(ctx, c, local, w, h)
          else if (a && a.type !== 'audio') {
            const src = await getFrame(await source(a), clamp(sourceAt(c, local), 0, a.duration - 0.0001))
            if (!src) return
            const [cw, ch] = fitSize(c, a, w, h)
            const zoom = zoomTransformAt(c, local)
            if (zoom.scale > 1) {
              const fx = (zoom.focusX - 0.5) * cw,
                fy = (zoom.focusY - 0.5) * ch
              ctx.translate(-fx * zoom.scale, -fy * zoom.scale)
              ctx.scale(zoom.scale, zoom.scale)
            }
            const [l, top, r, b] = c.crop.map((n) => n / 100)
            ctx.beginPath()
            ctx.rect(cw * (l - 0.5), ch * (top - 0.5), cw * (1 - l - r), ch * (1 - top - b))
            ctx.clip()
            ctx.drawImage(grade(src, c, gpu), -cw / 2, -ch / 2, cw, ch)
          }
        } finally {
          ctx.restore()
        }
      }
      // Stage into a complete frame. The viewer receives a single bitmap per render.
      ctx.fillStyle = p.bg
      ctx.fillRect(0, 0, w, h)
      for (const tr of [...p.tracks].reverse()) {
        if (!trackVisible(p, tr)) continue
        const row = p.clips.filter((c) => c.track === tr.id)
        for (const c of row) {
          if (t < c.start || t >= end(c)) continue
          const local = t - c.start,
            transition = c.transition
          if (transition === 'None' || local >= c.transitionTime) {
            await layer(c, local)
            continue
          }
          const f = local / c.transitionTime,
            prev = row.find((o) => o !== c && Math.abs(end(o) - c.start) < 0.002)
          const dx = transition === 'Slide left' ? 1 : 0,
            dy = transition === 'Slide up' ? 1 : 0
          if (prev) {
            // Extend into unused source handles when possible. For a source at its
            // out point, hold the last frame for the transition.
            const a = p.assets.find((a) => a.id === prev.asset)
            const available = prev.reverse ? prev.offset : (a?.duration ?? 0) - sourceAt(prev, prev.duration)
            const extra = a?.type === 'video' ? Math.max(0, available / prev.speed) : 0
            await layer(prev, prev.duration + Math.min(extra, local) - 0.0001, 1, -dx * f, -dy * f)
          }
          if (transition === 'Dip to black') {
            if (f >= 0.5) await layer(c, local)
            ctx.save()
            ctx.globalAlpha = 1 - Math.abs(2 * f - 1)
            ctx.fillStyle = '#000'
            ctx.fillRect(0, 0, w, h)
            ctx.restore()
          } else {
            ctx.save()
            try {
              if (transition === 'Wipe') {
                ctx.beginPath()
                ctx.rect(0, 0, w * f, h)
                ctx.clip()
              }
              await layer(
                c,
                local,
                transition === 'Dissolve' || transition === 'Zoom' ? f : 1,
                dx * (1 - f),
                dy * (1 - f),
                transition === 'Zoom' ? 1 + (1 - f) * 0.45 : 1,
              )
            } finally {
              ctx.restore()
            }
          }
        }
      }
      return boxes
    },
  }
}
