import { useEffect } from 'react'
import {
  applyCaptionStyleToAll,
  clip,
  dimensions,
  end,
  lengthOf,
  projectCaptions,
  ripple,
  slice,
  uid,
  type Clip,
  type Project,
  type Settings,
  type Transition,
} from './model'
import {
  clock,
  edit,
  newTrack,
  seek,
  select,
  state,
  trackOf,
  ui,
} from './store'

export type ModelContextAnnotations = {
  readOnlyHint?: boolean
  consequentialHint?: boolean
}

export type ModelContextToolResult = {
  content: { type: 'text'; text: string }[]
  isError?: boolean
}

export type ModelContextToolDefinition = {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  annotations?: ModelContextAnnotations
  execute: (
    input: Record<string, unknown>,
  ) => Promise<ModelContextToolResult> | ModelContextToolResult
}

export type ModelContext = {
  registerTool: (tool: ModelContextToolDefinition, options?: { signal?: AbortSignal }) => void
}

declare global {
  interface Document {
    modelContext?: ModelContext
  }
}

export type CutroomWebMCPOptions = {
  modelContext?: ModelContext
  signal?: AbortSignal
  runPauseDetector?: (
    clip: Clip,
    opts: { thresholdDb: number; minPauseSec: number },
  ) => Promise<[number, number][]>
  runExport?: (
    project: Project,
    settings: Settings,
  ) => Promise<{ filename: string; bytes?: number }>
}

const ok = (value: unknown): ModelContextToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(value) }],
})

const fail = (error: unknown): ModelContextToolResult => ({
  content: [
    {
      type: 'text',
      text: JSON.stringify({ error: error instanceof Error ? error.message : String(error) }),
    },
  ],
  isError: true,
})

function guard(
  handler: (input: Record<string, unknown>) => Promise<ModelContextToolResult> | ModelContextToolResult,
): ModelContextToolDefinition['execute'] {
  return async (input = {}) => {
    try {
      return await handler(input)
    } catch (error) {
      return fail(error)
    }
  }
}

function stringValue(value: unknown, name: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(name + ' must be a non-empty string')
  return value
}

function finiteNumber(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value))
    throw new Error(name + ' must be a finite number')
  return value
}

function optionalNumber(value: unknown, name: string): number | undefined {
  if (value === undefined) return undefined
  return finiteNumber(value, name)
}

function optionalBoolean(value: unknown, name: string): boolean | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'boolean') throw new Error(name + ' must be a boolean')
  return value
}

function lockedTrack(p: Project, clip: Clip): boolean {
  return !!p.tracks.find((t) => t.id === clip.track)?.locked
}

function assetFor(p: Project, c: Clip) {
  return p.assets.find((a) => a.id === c.asset)
}

function filenameFor(p: Project, format: Settings['format']) {
  return (p.name || 'Untitled').replace(/[\\/:*?"<>|]/g, '-') + '.' + format
}

async function defaultPauseDetector(
  source: Clip,
  opts: { thresholdDb: number; minPauseSec: number },
): Promise<[number, number][]> {
  const p = state().p
  const input = {
    ...p,
    tracks: p.tracks.map((t) => ({ ...t, muted: false, solo: false, gain: 100 })),
    clips: [{ ...source, muted: false, volume: 100, fadeIn: 0, fadeOut: 0, keys: {} }],
  }
  return new Promise<[number, number][]>((resolve, reject) => {
    const worker = new Worker(new URL('./workers/speech.worker.ts', import.meta.url), {
      type: 'module',
    })
    const finish = () => worker.terminate()
    worker.onmessage = ({ data }: MessageEvent) => {
      if (data?.message) return
      if (data?.error) {
        finish()
        reject(new Error(String(data.error)))
        return
      }
      if (data?.ranges) {
        finish()
        resolve(data.ranges as [number, number][])
        return
      }
      finish()
      reject(new Error('Pause detection failed'))
    }
    worker.onerror = (event: ErrorEvent) => {
      finish()
      reject(new Error(event.message || 'Speech worker failed'))
    }
    worker.postMessage({
      p: input,
      threshold: opts.thresholdDb,
      min: opts.minPauseSec,
      mode: 'silence',
    })
  })
}

async function defaultExport(
  project: Project,
  settings: Settings,
): Promise<{ filename: string; bytes?: number }> {
  const filename = filenameFor(project, settings.format)
  const temp = 'export-' + uid()
  return new Promise<{ filename: string; bytes?: number }>((resolve, reject) => {
    const worker = new Worker(new URL('./workers/export.worker.ts', import.meta.url), {
      type: 'module',
    })
    const finish = () => worker.terminate()
    worker.onmessage = ({ data }: MessageEvent) => {
      if (data?.error) {
        finish()
        reject(new Error(String(data.error)))
        return
      }
      if (data?.progress !== undefined) return
      if (data?.done) {
        finish()
        if (data.file) {
          const mime = settings.format === 'wav' ? 'audio/wav' : 'video/' + settings.format
          if (typeof document !== 'undefined' && typeof URL.createObjectURL === 'function') {
            const url = URL.createObjectURL(new Blob([data.file], { type: mime }))
            const anchor = document.createElement('a')
            anchor.href = url
            anchor.download = filename
            anchor.click()
            setTimeout(() => URL.revokeObjectURL(url), 15000)
          }
          resolve({ filename, bytes: data.file.size })
          return
        }
        resolve({ filename })
      }
    }
    worker.onerror = (event: ErrorEvent) => {
      finish()
      reject(new Error(event.message || 'Export worker failed'))
    }
    worker.postMessage({ p: project, s: settings, temp })
  })
}

function buildTools(options: CutroomWebMCPOptions): ModelContextToolDefinition[] {
  const runPauseDetector = options.runPauseDetector ?? defaultPauseDetector
  const runExport = options.runExport ?? defaultExport

  return [
    {
      name: 'get_timeline_state',
      description:
        'Read the current Cutroom project state: timeline settings, tracks, assets, clips, and optionally captions and transcripts.',
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: 'object',
        properties: {
          includeTranscript: {
            type: 'boolean',
            description: 'Include transcript words and caption cues.',
          },
        },
      },
      execute: guard((input) => {
        const p = state().p
        const includeTranscript = optionalBoolean(input.includeTranscript, 'includeTranscript') ?? false
        const payload: Record<string, unknown> = {
          name: p.name,
          duration: lengthOf(p),
          fps: p.fps,
          ratio: p.ratio,
          size: dimensions(p.ratio),
          playheadSec: clock.time,
          selectedClipId: state().selected ?? null,
          tracks: p.tracks.map((t) => ({
            id: t.id,
            name: t.name,
            type: t.type,
            muted: !!t.muted,
            solo: !!t.solo,
            locked: !!t.locked,
            hidden: !!t.hidden,
            autoDuck: !!t.autoDuck,
          })),
          assets: p.assets.map((a) => ({
            id: a.id,
            name: a.name,
            type: a.type,
            duration: a.duration,
            audio: !!a.audio,
          })),
          clips: p.clips.map((c) => {
            const asset = p.assets.find((a) => a.id === c.asset)
            return {
              id: c.id,
              trackId: c.track,
              assetId: c.asset ?? null,
              name: asset?.name ?? c.text ?? '',
              start: c.start,
              duration: c.duration,
              offset: c.offset,
              speed: c.speed,
              caption: !!c.caption,
              text: c.text == null ? null : c.text.slice(0, 60),
              zoomKeysCount: c.zoomKeys?.length ?? 0,
              fadeIn: c.fadeIn,
              fadeOut: c.fadeOut,
            }
          }),
        }
        if (includeTranscript) {
          payload.captions = p.clips
            .filter((c) => c.caption)
            .map((c) => ({
              id: c.id,
              start: c.start,
              end: end(c),
              text: c.text ?? '',
              edited: !!c.edited,
            }))
          payload.transcripts = p.clips
            .filter((c) => c.words?.length)
            .map((c) => ({
              clipId: c.id,
              words: c.words!.map((w, index) => ({
                index,
                text: w.text,
                start: w.start,
                end: w.end,
              })),
            }))
        }
        return ok(payload)
      }),
    },
    {
      name: 'split_and_trim_clip',
      description:
        'Split a clip at a timeline time and/or trim seconds off its start or end. Optionally ripple-shift later clips.',
      inputSchema: {
        type: 'object',
        properties: {
          clipId: { type: 'string', description: 'ID of the clip to edit.' },
          splitAt: {
            type: 'number',
            description: 'Timeline timestamp in seconds to split the clip.',
          },
          trimStart: { type: 'number', description: 'Seconds to trim off the start of the clip.' },
          trimEnd: { type: 'number', description: 'Seconds to trim off the end of the clip.' },
          ripple: {
            type: 'boolean',
            description: 'Shift subsequent clips on unlocked tracks when trimming.',
          },
        },
        required: ['clipId'],
      },
      execute: guard((input) => {
        const p = state().p
        const clipId = stringValue(input.clipId, 'clipId')
        const c = p.clips.find((x) => x.id === clipId)
        if (!c) throw new Error('Clip not found: ' + clipId)
        if (lockedTrack(p, c)) throw new Error('Track is locked')
        const splitAt = optionalNumber(input.splitAt, 'splitAt')
        const trimStart = optionalNumber(input.trimStart, 'trimStart') ?? 0
        const trimEnd = optionalNumber(input.trimEnd, 'trimEnd') ?? 0
        const shouldRipple = optionalBoolean(input.ripple, 'ripple') ?? false
        if (trimStart < 0) throw new Error('trimStart must be >= 0')
        if (trimEnd < 0) throw new Error('trimEnd must be >= 0')
        if (!(trimStart + trimEnd < c.duration - 1 / p.fps))
          throw new Error('trimStart + trimEnd must be less than the clip duration minus one frame')
        if (
          splitAt !== undefined &&
          !(splitAt > c.start && splitAt < end(c))
        )
          throw new Error('splitAt must be strictly inside the clip range')

        let next = p
        let target = c
        if (trimStart > 0 || trimEnd > 0) {
          const trimmed = {
            ...slice(c, trimStart, c.duration - trimEnd),
            id: c.id,
          }
          next = {
            ...next,
            clips: next.clips.map((x) => (x.id === c.id ? trimmed : x)),
          }
          target = trimmed
          if (shouldRipple) {
            if (trimEnd > 0) next = ripple(next, end(c) - trimEnd, end(c))
            if (trimStart > 0) next = ripple(next, c.start, c.start + trimStart)
            target = next.clips.find((x) => x.id === c.id) ?? target
          }
        }

        let clipIds: string[] = [target.id]
        if (splitAt !== undefined) {
          const local = splitAt - target.start
          if (!(local > 0 && local < target.duration))
            throw new Error('splitAt must be strictly inside the trimmed clip range')
          const left = { ...slice(target, 0, local), id: uid() }
          const right = { ...slice(target, local, target.duration), id: uid() }
          next = {
            ...next,
            clips: next.clips.flatMap((x) => (x.id === target.id ? [left, right] : x)),
          }
          clipIds = [left.id, right.id]
        }

        if (c.words?.length) {
          const projected = projectCaptions(next)
          next = { ...next, tracks: projected.tracks, clips: projected.clips }
        }
        edit({ clips: next.clips, tracks: next.tracks, markers: next.markers })
        return ok({ ok: true, clipIds, duration: lengthOf(state().p) })
      }),
    },
    {
      name: 'ripple_delete_range',
      description:
        'Delete a timeline range and pull later clips on unlocked tracks left to close the gap.',
      inputSchema: {
        type: 'object',
        properties: {
          startSec: { type: 'number', description: 'Start of the range in seconds.' },
          endSec: { type: 'number', description: 'End of the range in seconds.' },
        },
        required: ['startSec', 'endSec'],
      },
      execute: guard((input) => {
        const startSec = finiteNumber(input.startSec, 'startSec')
        const endSec = finiteNumber(input.endSec, 'endSec')
        if (!(startSec >= 0 && startSec < endSec))
          throw new Error('Range must satisfy 0 <= startSec < endSec')
        const p = state().p
        const affected = p.clips.some(
          (x) => x.words?.length && !x.caption && x.start < endSec && end(x) > startSec,
        )
        let next = ripple(p, startSec, endSec)
        if (affected) {
          const projected = projectCaptions(next)
          next = { ...next, tracks: projected.tracks, clips: projected.clips }
        }
        edit({ clips: next.clips, tracks: next.tracks, markers: next.markers })
        return ok({
          ok: true,
          removedSec: endSec - startSec,
          duration: lengthOf(state().p),
        })
      }),
    },
    {
      name: 'remove_pauses',
      description:
        'Detect silent pauses in a clip with audio and remove them with ripple cuts.',
      inputSchema: {
        type: 'object',
        properties: {
          clipId: { type: 'string', description: 'ID of the clip to process.' },
          minPauseSec: {
            type: 'number',
            description: 'Minimum silence duration in seconds (default 0.5).',
          },
          thresholdDb: {
            type: 'number',
            description: 'Silence threshold in dB (default -38).',
          },
          paddingMs: {
            type: 'number',
            description: 'Padding in milliseconds preserved around speech (default 100).',
          },
        },
        required: ['clipId'],
      },
      execute: guard(async (input) => {
        const p = state().p
        const clipId = stringValue(input.clipId, 'clipId')
        const c = p.clips.find((x) => x.id === clipId)
        if (!c) throw new Error('Clip not found: ' + clipId)
        if (lockedTrack(p, c)) throw new Error('Track is locked')
        if (c.freeze != null) throw new Error('Cannot remove pauses from a frozen clip')
        if (!assetFor(p, c)?.audio) throw new Error('Clip has no audio')
        const minPauseSec = optionalNumber(input.minPauseSec, 'minPauseSec') ?? 0.5
        const thresholdDb = optionalNumber(input.thresholdDb, 'thresholdDb') ?? -38
        const paddingMs = optionalNumber(input.paddingMs, 'paddingMs') ?? 100
        if (minPauseSec <= 0) throw new Error('minPauseSec must be > 0')
        if (paddingMs < 0) throw new Error('paddingMs must be >= 0')

        const raw = await runPauseDetector(c, { thresholdDb, minPauseSec })
        const pad = Math.max(0, paddingMs) / 1000
        const ranges = raw
          .map(
            ([s, e]) =>
              [Math.max(0, s + pad), Math.min(e - pad, c.duration)] as [number, number],
          )
          .filter(([s, e]) => Number.isFinite(s) && Number.isFinite(e) && s < e)
        if (!ranges.length)
          return ok({
            ok: true,
            pausesRemoved: 0,
            secondsCut: 0,
            duration: lengthOf(p),
          })

        const cuts = ranges
          .map(([s, e]) => [c.start + s, c.start + e] as [number, number])
          .sort((a, b) => b[0] - a[0])
        let next = p
        for (const [from, to] of cuts) next = ripple(next, from, to)
        const affected =
          !!c.words?.length ||
          p.clips.some(
            (x) =>
              x.words?.length &&
              !x.caption &&
              cuts.some(([from, to]) => x.start < to && end(x) > from),
          )
        if (affected) {
          const projected = projectCaptions(next)
          next = { ...next, tracks: projected.tracks, clips: projected.clips }
        }
        edit({ clips: next.clips, tracks: next.tracks, markers: next.markers })
        ui({ silencePreview: null })
        return ok({
          ok: true,
          pausesRemoved: ranges.length,
          secondsCut: ranges.reduce((sum, [s, e]) => sum + (e - s), 0),
          duration: lengthOf(state().p),
        })
      }),
    },
    {
      name: 'edit_captions',
      description:
        'Update caption text, delete transcript words with ripple cuts, or apply caption styles to all unlocked caption clips.',
      inputSchema: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['update_text', 'delete_words', 'style_all'],
            description: 'Caption edit operation.',
          },
          clipId: { type: 'string', description: 'Target or base clip ID.' },
          text: { type: 'string', description: 'New caption text for update_text.' },
          wordIndices: {
            type: 'array',
            items: { type: 'number' },
            description: 'Transcript word indices to delete.',
          },
          style: {
            type: 'object',
            properties: {
              font: { type: 'string' },
              size: { type: 'number' },
              color: { type: 'string' },
              pill: { type: 'boolean' },
              shadow: { type: 'boolean' },
              outline: { type: 'boolean' },
              align: { type: 'string', enum: ['left', 'center', 'right'] },
              y: { type: 'number' },
              captionPreset: { type: 'string', enum: ['static', 'pill', 'pop', 'fill'] },
              highlightColor: { type: 'string' },
            },
          },
        },
        required: ['action'],
      },
      execute: guard((input) => {
        const p = state().p
        const action = stringValue(input.action, 'action')
        if (action === 'update_text') {
          const clipId = stringValue(input.clipId, 'clipId')
          const text = stringValue(input.text, 'text')
          const c = p.clips.find((x) => x.id === clipId)
          if (!c) throw new Error('Clip not found: ' + clipId)
          if (lockedTrack(p, c)) throw new Error('Track is locked')
          if (!c.caption && c.text == null && trackOf(c, p)?.type !== 'text')
            throw new Error('Clip is not a caption or text clip')
          edit({
            clips: p.clips.map((x) =>
              x.id === c.id
                ? { ...x, text, edited: true, words: undefined, wordStyle: false }
                : x,
            ),
          })
          return ok({
            ok: true,
            clipId: c.id,
            text,
            edited: true,
            start: c.start,
            end: end(c),
          })
        }
        if (action === 'delete_words') {
          const clipId = stringValue(input.clipId, 'clipId')
          const c = p.clips.find((x) => x.id === clipId)
          if (!c) throw new Error('Clip not found: ' + clipId)
          if (lockedTrack(p, c)) throw new Error('Track is locked')
          if (c.caption || !c.words?.length)
            throw new Error('Clip is not a transcribed clip with words')
          if (!Array.isArray(input.wordIndices) || !input.wordIndices.length)
            throw new Error('wordIndices must be a non-empty array')
          const indices = [
            ...new Set(
              input.wordIndices.map((value) => {
                if (typeof value !== 'number' || !Number.isInteger(value))
                  throw new Error('wordIndices must contain integers')
                if (value < 0 || value >= c.words!.length)
                  throw new Error('Word index out of range: ' + value)
                return value
              }),
            ),
          ]
          const cuts = indices
            .map((index) => {
              const w = c.words![index]
              return [c.start + w.start, c.start + w.end] as [number, number]
            })
            .filter(([from, to]) => to > from)
            .sort((a, b) => b[0] - a[0])
          let next = p
          for (const [from, to] of cuts) next = ripple(next, from, to)
          const projected = projectCaptions(next)
          next = { ...next, tracks: projected.tracks, clips: projected.clips }
          edit({ clips: next.clips, tracks: next.tracks, markers: next.markers })
          return ok({
            ok: true,
            deletedWords: indices.length,
            duration: lengthOf(state().p),
          })
        }
        if (action === 'style_all') {
          const style = input.style
          if (!style || typeof style !== 'object' || Array.isArray(style))
            throw new Error('style must be an object')
          const raw = style as Record<string, unknown>
          const allowed = [
            'font',
            'size',
            'color',
            'pill',
            'shadow',
            'outline',
            'align',
            'y',
            'captionPreset',
            'highlightColor',
          ] as const
          const patch: Record<string, unknown> = {}
          for (const key of allowed) {
            if (raw[key] === undefined) continue
            const value = raw[key]
            if (key === 'size' || key === 'y') {
              if (typeof value !== 'number' || !Number.isFinite(value))
                throw new Error('style.' + key + ' must be a finite number')
            } else if (key === 'pill' || key === 'shadow' || key === 'outline') {
              if (typeof value !== 'boolean') throw new Error('style.' + key + ' must be a boolean')
            } else if (key === 'align') {
              if (value !== 'left' && value !== 'center' && value !== 'right')
                throw new Error('style.align must be left, center or right')
            } else if (key === 'captionPreset') {
              if (value !== 'static' && value !== 'pill' && value !== 'pop' && value !== 'fill')
                throw new Error('style.captionPreset must be static, pill, pop or fill')
            } else if (typeof value !== 'string') {
              throw new Error('style.' + key + ' must be a string')
            }
            patch[key] = value
          }
          if (!Object.keys(patch).length)
            throw new Error('style must include at least one supported property')
          let base: Clip | undefined
          if (input.clipId !== undefined) {
            const clipId = stringValue(input.clipId, 'clipId')
            base = p.clips.find((x) => x.id === clipId)
            if (!base) throw new Error('Clip not found: ' + clipId)
            if (lockedTrack(p, base)) throw new Error('Track is locked')
          } else {
            base = p.clips.find((x) => x.caption && !lockedTrack(p, x))
          }
          if (!base) throw new Error('No unlocked caption clip found')
          const source: Clip = { ...base, ...(patch as Partial<Clip>) }
          const clips = applyCaptionStyleToAll(p, source)
          const locked = new Set(p.tracks.filter((t) => t.locked).map((t) => t.id))
          edit({ clips })
          return ok({
            ok: true,
            styledCount: clips.filter((c) => c.caption && !locked.has(c.track)).length,
          })
        }
        throw new Error('Unknown action: ' + action)
      }),
    },
    {
      name: 'add_overlay_or_broll',
      description:
        'Add a text overlay or an asset clip (b-roll) to an unlocked track with an optional motion preset.',
      inputSchema: {
        type: 'object',
        properties: {
          assetId: { type: 'string', description: 'Asset ID for b-roll or an overlay clip.' },
          text: { type: 'string', description: 'Text for a title or caption overlay.' },
          trackId: { type: 'string', description: 'Target track ID.' },
          start: { type: 'number', description: 'Timeline start in seconds.' },
          duration: { type: 'number', description: 'Clip duration in seconds.' },
          motionPreset: {
            type: 'string',
            enum: ['none', 'fade', 'slide-up', 'zoom'],
            description: 'Optional transition/motion preset.',
          },
        },
        required: ['start', 'duration'],
      },
      execute: guard((input) => {
        const p = state().p
        const hasAsset = input.assetId !== undefined
        const hasText = input.text !== undefined
        if (!hasAsset && !hasText) throw new Error('Provide either assetId or text')
        const start = finiteNumber(input.start, 'start')
        const duration = finiteNumber(input.duration, 'duration')
        if (start < 0) throw new Error('start must be >= 0')
        if (duration <= 0) throw new Error('duration must be > 0')
        const asset = hasAsset
          ? p.assets.find((a) => a.id === stringValue(input.assetId, 'assetId'))
          : undefined
        if (hasAsset && !asset) throw new Error('Asset not found: ' + String(input.assetId))
        const text = hasText ? stringValue(input.text, 'text') : undefined
        const mediaType: 'text' | 'audio' | 'video' = asset
          ? asset.type === 'audio'
            ? 'audio'
            : 'video'
          : 'text'
        const preset = input.motionPreset === undefined ? 'none' : stringValue(input.motionPreset, 'motionPreset')
        const transitionsMap: Record<string, Transition> = {
          none: 'None',
          fade: 'Dissolve',
          'slide-up': 'Slide up',
          zoom: 'Zoom',
        }
        if (!(preset in transitionsMap))
          throw new Error('motionPreset must be none, fade, slide-up or zoom')
        let tracks = p.tracks
        let track = tracks.find((t) => t.id === input.trackId)
        if (input.trackId !== undefined) {
          const trackId = stringValue(input.trackId, 'trackId')
          track = tracks.find((t) => t.id === trackId)
          if (!track) throw new Error('Track not found: ' + trackId)
          if (track.type !== mediaType)
            throw new Error('Track type does not match the media type ' + mediaType)
          if (track.locked) throw new Error('Track is locked')
        } else {
          track = tracks.find((t) => t.type === mediaType && !t.locked)
          if (!track) {
            const created = newTrack(mediaType, p)
            track = created.track
            tracks = created.tracks
          }
        }
        const newClip = clip(track.id, start, duration, {
          ...(asset ? { asset: asset.id } : {}),
          ...(text !== undefined ? { text } : {}),
          transition: transitionsMap[preset],
        })
        edit({ clips: [...p.clips, newClip], tracks })
        select(newClip)
        return ok({
          ok: true,
          clipId: newClip.id,
          trackId: track.id,
          start,
          duration,
        })
      }),
    },
    {
      name: 'seek_and_preview',
      description: 'Move the playhead to a timeline position in seconds, clamped to the project.',
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: 'object',
        properties: {
          timeSec: { type: 'number', description: 'Target timeline position in seconds.' },
        },
        required: ['timeSec'],
      },
      execute: guard((input) => {
        const timeSec = finiteNumber(input.timeSec, 'timeSec')
        const duration = lengthOf(state().p)
        const clamped = Math.max(0, Math.min(timeSec, duration))
        seek(clamped)
        return ok({ ok: true, playheadSec: clock.time, duration })
      }),
    },
    {
      name: 'export_video',
      description: 'Export the current project to MP4, WebM or WAV and start a browser download.',
      annotations: { consequentialHint: true },
      inputSchema: {
        type: 'object',
        properties: {
          format: {
            type: 'string',
            enum: ['mp4', 'webm', 'wav'],
            description: 'Output container format (default mp4).',
          },
          quality: {
            type: 'string',
            enum: ['low', 'medium', 'high'],
            description: 'Encoding quality preset (default medium).',
          },
        },
      },
      execute: guard(async (input) => {
        const p = state().p
        if (!(lengthOf(p) > 0)) throw new Error('Project is empty')
        const format = input.format === undefined ? 'mp4' : stringValue(input.format, 'format')
        if (format !== 'mp4' && format !== 'webm' && format !== 'wav')
          throw new Error('format must be mp4, webm or wav')
        const quality = input.quality === undefined ? 'medium' : stringValue(input.quality, 'quality')
        if (quality !== 'low' && quality !== 'medium' && quality !== 'high')
          throw new Error('quality must be low, medium or high')
        const qualityValue = { low: 0.5, medium: 1, high: 1.5 }[quality]
        const settings: Settings = {
          format,
          quality: qualityValue,
          resolution: 1080,
          fps: p.fps,
        }
        const result = await runExport(p, settings)
        return ok({
          ok: true,
          format,
          quality,
          filename: result.filename,
          bytes: result.bytes ?? null,
        })
      }),
    },
  ]
}

export function registerCutroomWebMCP(options?: CutroomWebMCPOptions): AbortController | null {
  const modelContext =
    options?.modelContext ??
    (typeof document !== 'undefined' ? document.modelContext : undefined)
  if (!modelContext?.registerTool) return null
  const controller = new AbortController()
  const external = options?.signal
  if (external) {
    if (external.aborted) controller.abort()
    else {
      const onAbort = () => controller.abort()
      external.addEventListener('abort', onAbort, { once: true })
      controller.signal.addEventListener('abort', () => external.removeEventListener('abort', onAbort), {
        once: true,
      })
    }
  }
  for (const tool of buildTools(options ?? {})) {
    modelContext.registerTool(tool, { signal: controller.signal })
  }
  return controller
}

export function useCutroomWebMCP() {
  useEffect(() => {
    const controller = registerCutroomWebMCP()
    return () => controller?.abort()
  }, [])
}
