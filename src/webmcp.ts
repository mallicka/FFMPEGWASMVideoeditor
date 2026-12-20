import { record } from './activity'
import { compareVersion } from './review'
import { sounds } from './demo'
import {
  revision,
  requireRevision,
  commit,
  checkpoint,
  restore,
  postNote,
  notePosition,
  resolveNote,
} from './review'
import { useEffect } from 'react'
import {
  transitions,
  type Word,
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
import { clock, edit, newTrack, seek, select, state, trackOf, ui } from './store'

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
  execute: (input: Record<string, unknown>) => Promise<ModelContextToolResult> | ModelContextToolResult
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
  runExport?: (project: Project, settings: Settings) => Promise<{ filename: string; bytes?: number }>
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
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(name + ' must be a finite number')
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
            downloadExport(new Blob([data.file], { type: mime }), filename)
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

const live = { state, edit, select, ui }
function buildTools(options: CutroomWebMCPOptions, scope = live): ModelContextToolDefinition[] {
  const { state, edit, select, ui } = scope
  const runPauseDetector = options.runPauseDetector ?? defaultPauseDetector
  const runExport = options.runExport ?? defaultExport

  return [
    ...productionTools(scope),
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
          revision: revision(p),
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
              transition: c.transition,
              transitionTime: c.transitionTime,
              volume: c.volume,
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
        if (splitAt !== undefined && !(splitAt > c.start && splitAt < end(c)))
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
      description: 'Delete a timeline range and pull later clips on unlocked tracks left to close the gap.',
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
      description: 'Detect silent pauses in a clip with audio and remove them with ripple cuts.',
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
          .map(([s, e]) => [Math.max(0, s + pad), Math.min(e - pad, c.duration)] as [number, number])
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
            (x) => x.words?.length && !x.caption && cuts.some(([from, to]) => x.start < to && end(x) > from),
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
              x.id === c.id ? { ...x, text, edited: true, words: undefined, wordStyle: false } : x,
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
          if (c.caption || !c.words?.length) throw new Error('Clip is not a transcribed clip with words')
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
        const preset =
          input.motionPreset === undefined ? 'none' : stringValue(input.motionPreset, 'motionPreset')
        const transitionsMap: Record<string, Transition> = {
          none: 'None',
          fade: 'Dissolve',
          'slide-up': 'Slide up',
          zoom: 'Zoom',
        }
        if (!(preset in transitionsMap)) throw new Error('motionPreset must be none, fade, slide-up or zoom')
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
    options?.modelContext ?? (typeof document !== 'undefined' ? document.modelContext : undefined)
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
  for (const tool of editorTools(options ?? {})) {
    modelContext.registerTool(tool, { signal: controller.signal })
  }
  return controller
}

export function useCutroomWebMCP() {
  useEffect(() => {
    const controller = registerCutroomWebMCP()
    if (!controller) return
    const stage = document.createElement('input')
    stage.type = 'file'
    stage.multiple = true
    stage.hidden = true
    stage.id = 'cutroom-webmcp-files'
    document.body.append(stage)
    return () => {
      stage.remove()
      controller.abort()
    }
  }, [])
}

function bounded(v: unknown, name: string, min: number, max: number) {
  const n = finiteNumber(v, name)
  if (n < min || n > max) throw Error(name + ' outside ' + min + '..' + max)
  return n
}

function productionTools({ state, edit }: typeof live): ModelContextToolDefinition[] {
  const str = { type: 'string' },
    num = { type: 'number' },
    clipId = str
  const xy = { x: num, y: num }
  const word = { text: str, start: num, end: num }
  const zoom = { time: num, duration: num, scale: num, ...xy }
  const list = (properties: Record<string, unknown>) => ({
    type: 'array',
    items: { type: 'object', properties, required: Object.keys(properties) },
  })
  const tool = (
    name: string,
    description: string,
    properties: Record<string, unknown>,
    required: string[],
    handler: ModelContextToolDefinition['execute'],
  ): ModelContextToolDefinition => ({
    name,
    description,
    inputSchema: { type: 'object', properties, required },
    execute: guard(handler),
    annotations: { consequentialHint: true },
  })
  function target(input: Record<string, unknown>) {
    const p = state().p,
      c = p.clips.find((c) => c.id === input.clipId)
    if (!c || lockedTrack(p, c)) throw Error('Clip missing or locked')
    function update(patch: Partial<Clip>) {
      if (state().p !== p) throw Error('Timeline changed during analysis')
      edit({ clips: p.clips.map((x) => (x === c ? { ...x, ...patch } : x)) })
      return ok({ clipId: c!.id, ...patch })
    }
    return { p, c, update }
  }
  return [
    tool(
      'add_sound_effect',
      'Place a built-in effect on an unlocked audio layer. See get_review_state for names. Volume is a percentage.',
      { name: { ...str, enum: sounds.slice(1).map((a) => a.name.slice(0, -4)) }, start: num, volume: num },
      ['name', 'start'],
      (input) => {
        const p = state().p
        const a = sounds
          .slice(1)
          .find((x) => x.name.toLowerCase() === String(input.name).toLowerCase() + '.wav')
        if (!a) throw Error('Unknown sound')
        const start = bounded(input.start, 'start', 0, lengthOf(p))
        const row = p.tracks.find(
          (t) =>
            t.type === 'audio' &&
            !t.locked &&
            !t.muted &&
            !p.clips.some((c) => c.track === t.id && c.start < start + a.duration && end(c) > start),
        )
        const { track, tracks } = row ? { track: row, tracks: p.tracks } : newTrack('audio', p)
        const c = clip(track.id, start, a.duration, {
          asset: a.id,
          volume: bounded(input.volume ?? 35, 'volume', 0, 100),
        })
        edit({
          tracks,
          assets: p.assets.some((x) => x.id === a.id) ? p.assets : [...p.assets, a],
          clips: [...p.clips, c],
        })
        return ok({ clipId: c.id })
      },
    ),
    tool(
      'import_media',
      'Stage local files on input#cutroom-webmcp-files first. Append media by default or open one .cutroom archive as a new project.',
      { append: { type: 'boolean' } },
      [],
      async (input) => {
        const el = document.querySelector<HTMLInputElement>('#cutroom-webmcp-files')
        if (!el?.files?.length) throw Error('No staged files')
        const append = optionalBoolean(input.append, 'append') ?? true
        const files = Array.from(el.files)
        el.value = ''
        const { importFiles } = await import('./engine/import')
        const assets = await importFiles(files, undefined, append, undefined, !append)
        if (!assets) throw Error('Import failed')
        if (!files[0].name.endsWith('.cutroom') && assets.length !== files.length)
          throw Error(
            'Imported ' + assets.length + ' of ' + files.length + ' files. Check timeline before retrying.',
          )
        return ok({
          projectId: state().p.id,
          assets: assets?.map(({ id, name }) => ({ id, name })),
          requested: files.length,
        })
      },
    ),
    tool(
      'generate_captions',
      'Generate editable captions via on-device English Whisper or supply ordered clip-local words in seconds. Replaces this clip transcript.',
      { clipId, words: list(word) },
      ['clipId'],
      async (input) => {
        const { p, c } = target(input)
        if (
          c.caption ||
          !assetFor(p, c)?.audio ||
          p.tracks.some((t) => t.name === 'Auto captions' && t.locked)
        )
          throw Error('Need audio and an unlocked caption track')
        const raw = input.words === undefined ? await transcribe(p, c) : input.words
        if (!Array.isArray(raw) || !raw.length) throw Error('No words')
        let previous = 0
        const words: Word[] = raw.map((w) => {
          const start = bounded(w.start, 'start', previous, c.duration),
            end = bounded(w.end, 'end', start, c.duration + 0.001)
          if (end <= start) throw Error('Empty word span')
          previous = start
          return { text: stringValue(w.text, 'text').trim(), start, end: Math.min(end, c.duration) }
        })
        if (state().p !== p) throw Error('Timeline changed during transcription')
        const next = projectCaptions({ ...p, clips: p.clips.map((x) => (x === c ? { ...c, words } : x)) })
        edit(next)
        return ok({ words: words.length, captions: next.clips.filter((x) => x.caption).length })
      },
    ),
    tool(
      'add_zoom_keyframes',
      'Add clip-local zooms in seconds with scale 1–8 and normalized x/y 0–1. Set replace to replace all keys.',
      { clipId, keyframes: list(zoom), replace: { type: 'boolean' } },
      ['clipId', 'keyframes'],
      (input) => {
        const { p, c, update } = target(input)
        if (!Array.isArray(input.keyframes) || p.tracks.find((t) => t.id === c.track)?.type !== 'video')
          throw Error('Need visual media and keyframes')
        const keys = input.keyframes.map((k) => {
          const time = bounded(k.time, 'time', 0, c.duration)
          return {
            id: uid(),
            time,
            duration: bounded(k.duration, 'duration', 0.001, c.duration - time + 1e-8),
            scale: bounded(k.scale, 'scale', 1, 8),
            x: bounded(k.x, 'x', 0, 1),
            y: bounded(k.y, 'y', 0, 1),
          }
        })
        return update({
          zoomKeys: [...(optionalBoolean(input.replace, 'replace') ? [] : (c.zoomKeys ?? [])), ...keys].sort(
            (a, b) => a.time - b.time,
          ),
        })
      },
    ),
    tool(
      'apply_transition',
      'Set the incoming visual transition and duration in seconds.',
      { clipId, transition: { ...str, enum: transitions }, duration: num },
      ['clipId', 'transition'],
      (input) => {
        const { c, p, update } = target(input)
        const transition = input.transition as Transition
        if (!transitions.includes(transition) || p.tracks.find((t) => t.id === c.track)?.type === 'audio')
          throw Error('Invalid visual transition')
        return update({
          transition,
          transitionTime: bounded(
            input.duration ?? Math.min(0.35, c.duration),
            'duration',
            0.001,
            c.duration,
          ),
        })
      },
    ),
    tool(
      'add_motion_graphic',
      'Animate text or an imported image on a new layer. x/y are center offsets in 1080 design units, scale is percent.',
      {
        text: str,
        assetId: str,
        start: num,
        duration: num,
        ...xy,
        scale: num,
        color: str,
        size: num,
        motion: { ...str, enum: ['pop', 'rise', 'fade'] },
      },
      ['start', 'duration'],
      (input) => {
        const p = state().p
        const asset =
          input.assetId === undefined
            ? undefined
            : p.assets.find((a) => a.id === input.assetId && a.type === 'image')
        if (input.assetId !== undefined && (!asset || input.text !== undefined))
          throw Error('Provide text or an image asset')
        const text = asset ? undefined : stringValue(input.text, 'text')
        const { tracks, track } = newTrack(asset ? 'video' : 'text', p)
        const start = bounded(input.start, 'start', 0, 86400),
          duration = bounded(input.duration, 'duration', 0.1, 86400),
          y = bounded(input.y ?? 0, 'y', -2000, 2000),
          scale = bounded(input.scale ?? 100, 'scale', 1, 500)
        const time = Math.min(0.32, duration / 3),
          motion = input.motion ?? 'pop'
        if (!['pop', 'rise', 'fade'].includes(String(motion))) throw Error('Invalid motion')
        const color = stringValue(input.color ?? '#ffffff', 'color')
        if (!/^#[0-9a-f]{6}$/i.test(color)) throw Error('Use #rrggbb')
        const graphic = clip(track.id, start, duration, {
          asset: asset?.id,
          text,
          color,
          size: bounded(input.size ?? 64, 'size', 8, 400),
          fit: 'contain',
          x: bounded(input.x ?? 0, 'x', -2000, 2000),
          y,
          scale,
          ease: true,
          keys: {
            opacity: [
              { time: 0, value: 0 },
              { time, value: 100 },
              { time: duration - time, value: 100 },
              { time: duration, value: 0 },
            ],
            ...(motion === 'rise'
              ? {
                  y: [
                    { time: 0, value: y + 90 },
                    { time, value: y },
                  ],
                }
              : motion === 'pop'
                ? {
                    scale: [
                      { time: 0, value: scale * 0.7 },
                      { time, value: scale },
                    ],
                  }
                : {}),
          },
        })
        edit({ tracks, clips: [...p.clips, graphic] })
        return ok({ clipId: graphic.id, trackId: track.id })
      },
    ),
    tool(
      'enhance_audio',
      'Measure stereo sample peak and normalize clip volume to targetPeakDb (-24 to 0, default -2), capped at 200%. Optional edge fades in seconds.',
      { clipId, targetPeakDb: num, fadeIn: num, fadeOut: num },
      ['clipId'],
      async (input) => {
        const { p, c, update } = target(input)
        if (!assetFor(p, c)?.audio || c.keys.volume?.length)
          throw Error('Need audio without volume automation')
        const db = bounded(input.targetPeakDb ?? -2, 'targetPeakDb', -24, 0)
        const { mix, rate } = await import('./engine/audio')
        const source = isolated(p, c)
        let peak = 0
        for (let i = 0; i < c.duration; i++) {
          const samples = await mix(source, c.start + i, rate)
          for (const v of samples) peak = Math.max(peak, Math.abs(v))
        }
        if (!peak) throw Error('Silent clip')
        return update({
          volume: Math.min(200, (100 * 10 ** (db / 20)) / peak),
          fadeIn: bounded(input.fadeIn ?? c.fadeIn, 'fadeIn', 0, c.duration),
          fadeOut: bounded(input.fadeOut ?? c.fadeOut, 'fadeOut', 0, c.duration),
        })
      },
    ),
    tool(
      'export_project',
      'Download a portable editable .cutroom file including all original media. Reopen via Import.',
      {},
      [],
      async () => {
        const p = state().p
        const { packProject } = await import('./engine/archive')
        const file = await packProject(p)
        const filename = p.name.replace(/[^a-z0-9_-]/gi, '_') + '.cutroom'
        downloadExport(file, filename)
        return ok({ filename, bytes: file.size })
      },
    ),
  ]
}
function isolated(p: Project, c: Clip): Project {
  return {
    ...p,
    tracks: p.tracks.map((t) => ({ ...t, muted: false, solo: false, gain: 100, autoDuck: false })),
    clips: [{ ...c, muted: false, volume: 100, fadeIn: 0, fadeOut: 0, keys: {} }],
  }
}
function transcribe(p: Project, c: Clip) {
  return new Promise<Word[]>((resolve, reject) => {
    const worker = new Worker(new URL('./workers/speech.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = ({ data }) => {
      if (data.message) return
      worker.terminate()
      if (data.error) reject(Error(data.error))
      else resolve(data.words)
    }
    worker.onerror = (e) => {
      worker.terminate()
      reject(Error(e.message))
    }
    worker.postMessage({ p: isolated(p, c), mode: 'transcribe' })
  })
}

// Keep the most recent export available for browsers that suppress automatic downloads.
function downloadExport(blob: Blob, filename: string) {
  const old = document.getElementById('cutroom-last-export') as HTMLAnchorElement | null
  if (old) {
    URL.revokeObjectURL(old.href)
    old.remove()
  }
  const anchor = document.createElement('a')
  anchor.id = 'cutroom-last-export'
  anchor.hidden = true
  anchor.href = URL.createObjectURL(blob)
  anchor.download = filename
  document.body.append(anchor)
  anchor.click()
  setTimeout(() => {
    URL.revokeObjectURL(anchor.href)
    anchor.remove()
  }, 600000)
}

export type EditStep = { tool: string; args: Record<string, unknown> }
export const batchable: ReadonlySet<string> = new Set([
  'split_and_trim_clip',
  'ripple_delete_range',
  'remove_pauses',
  'edit_captions',
  'add_overlay_or_broll',
  'generate_captions',
  'add_zoom_keyframes',
  'apply_transition',
  'add_motion_graphic',
  'enhance_audio',
  'add_sound_effect',
])

// Private project references isolate asynchronous analysis. Only commit publishes to Zustand.
export async function transaction(
  label: string,
  steps: EditStep[],
  baseRevision: string,
  propose = true,
  options: CutroomWebMCPOptions = {},
) {
  requireRevision(baseRevision)
  if (!Array.isArray(steps) || !steps.length || steps.length > 40) throw Error('Provide 1–40 steps')
  if (propose && state().proposal) throw Error('Review or discard the current proposal first')
  const initial = state(),
    base = initial.p
  let draft = base,
    selection: Clip | undefined
  const scope: typeof live = {
    state: () => ({ ...initial, p: draft }),
    edit: (changes) => {
      draft = { ...draft, ...changes }
    },
    select: (c) => {
      selection = c
    },
    ui: () => {},
  }
  const tools = buildTools(options, scope)
  const results: Record<string, unknown>[] = []
  for (const step of steps) {
    options.signal?.throwIfAborted()
    if (!batchable.has(step.tool)) throw Error('Unsupported transaction step: ' + step.tool)
    const tool = tools.find((t) => t.name === step.tool)!
    if (propose) {
      const clip = base.clips.find((c) => c.id === step.args?.clipId)
      const a = step.args
      const time =
        step.tool === 'add_zoom_keyframes' && clip && Array.isArray(a.keyframes)
          ? clip.start + Number(a.keyframes[0]?.time)
          : (a.start ?? a.startSec ?? clip?.start)
      record(
        'Preparing · ' + step.tool.replaceAll('_', ' '),
        typeof time === 'number' && Number.isFinite(time) && time >= 0 && time <= lengthOf(base)
          ? time
          : clip?.start,
        clip?.id,
        (100 * results.length) / steps.length,
      )
    }
    const result = await tool.execute(step.args)
    const payload = JSON.parse(result.content[0].text)
    if (result.isError) throw Error(step.tool + ': ' + payload.error)
    results.push(payload)
    if (propose && !options.signal?.aborted && state().p === base)
      record(describeStep(step, base), undefined, undefined, (100 * results.length) / steps.length)
  }
  options.signal?.throwIfAborted()
  requireRevision(baseRevision)
  if (draft === base) return { results, unchanged: true }
  if (propose) {
    if (state().proposal) throw Error('A newer proposal is waiting')
    const id = uid()
    ui({
      proposal: { id, label, base, draft, steps: steps.map((s) => describeStep(s, base)) },
      review: 'Assistant',
      mobile: 'inspector',
    })
    return { results, proposalId: id }
  }
  const rollbackId = commit(base, draft, label)
  if (selection) select(selection)
  return { results, rollbackId, revision: revision(state().p) }
}

export function editorTools(options: CutroomWebMCPOptions = {}): ModelContextToolDefinition[] {
  const str = { type: 'string' },
    bool = { type: 'boolean' }
  const reviewTool = (
    name: string,
    description: string,
    properties: Record<string, unknown>,
    required: string[],
    fn: ModelContextToolDefinition['execute'],
  ): ModelContextToolDefinition => ({
    name,
    description,
    inputSchema: { type: 'object', properties, required },
    annotations: name === 'get_review_state' ? { readOnlyHint: true } : { consequentialHint: true },
    execute: guard(fn),
  })
  return [
    ...buildTools(options).map((t) =>
      batchable.has(t.name)
        ? {
            ...t,
            execute: guard(async (args) => {
              const r = await transaction(
                t.name.replaceAll('_', ' '),
                [{ tool: t.name, args }],
                revision(state().p),
                false,
                options,
              )
              return ok(r.results[0])
            }),
          }
        : t,
    ),
    reviewTool(
      'get_review_state',
      'Read revision, timecoded feedback, saved versions, pending proposal and sound names. Pass sinceVersion for a timeline diff.',
      { sinceVersion: str },
      [],
      (input) => {
        const { p, proposal } = state()
        return ok({
          projectId: p.id,
          changes:
            input.sinceVersion === undefined
              ? undefined
              : compareVersion(p, stringValue(input.sinceVersion, 'sinceVersion')),
          lastDecision: state().lastDecision ?? null,
          revision: revision(p),
          notes: p.notes?.map((n) => ({ ...n, position: notePosition(p, n) })) ?? [],
          versions: p.versions?.map(({ id, label, created }) => ({ id, label, created })) ?? [],
          proposal: proposal ? { id: proposal.id, label: proposal.label, stale: proposal.base !== p } : null,
          sounds: sounds.slice(1).map((a) => a.name.slice(0, -4)),
        })
      },
    ),
    reviewTool(
      'review_note',
      'Post a timecoded agent note or resolve/reopen a note by ID. Requires current revision.',
      { revision: str, text: str, time: { type: 'number' }, id: str, resolved: bool },
      ['revision'],
      (input) => {
        requireRevision(input.revision)
        if (input.id !== undefined) {
          if (typeof input.resolved !== 'boolean') throw Error('Specify resolved')
          resolveNote(stringValue(input.id, 'id'), input.resolved)
        } else postNote(stringValue(input.text, 'text'), optionalNumber(input.time, 'time'), 'Agent')
        ui({ review: 'Notes', mobile: 'inspector' })
        return ok({ revision: revision(state().p) })
      },
    ),
    reviewTool(
      'edit_transaction',
      'Stage a named batch for human review by default. Use propose:false to commit as one undo step. Get revision from get_review_state.',
      {
        revision: str,
        label: str,
        propose: bool,
        steps: {
          type: 'array',
          items: {
            type: 'object',
            properties: { tool: { type: 'string', enum: [...batchable] }, args: { type: 'object' } },
            required: ['tool', 'args'],
          },
        },
      },
      ['label', 'revision', 'steps'],
      async (input) =>
        ok(
          await transaction(
            stringValue(input.label, 'label').slice(0, 120),
            input.steps as EditStep[],
            stringValue(input.revision, 'revision'),
            optionalBoolean(input.propose, 'propose') ?? true,
            options,
          ),
        ),
    ),
    reviewTool(
      'timeline_version',
      'Save a named checkpoint or restore a version including a transaction rollbackId. Restore saves the current cut first.',
      { revision: str, label: str, restoreId: str },
      ['revision'],
      (input) => {
        requireRevision(input.revision)
        const id =
          input.restoreId !== undefined
            ? restore(stringValue(input.restoreId, 'restoreId'))
            : checkpoint(stringValue(input.label, 'label'))
        return ok({ id, revision: revision(state().p) })
      },
    ),
  ]
}

function describeStep({ tool, args: a }: EditStep, p: Project) {
  const clip = p.clips.find((c) => c.id === a.clipId)
  const name = p.assets.find((x) => x.id === clip?.asset)?.name ?? clip?.text
  const target = name ? ' · ' + name : ''
  switch (tool) {
    case 'add_sound_effect':
      return String(a.name) + ' at ' + a.start + 's · ' + (a.volume ?? 35) + '% volume'
    case 'add_zoom_keyframes':
      return (
        (a.keyframes as { time: number; duration: number; scale: number }[])
          .map(
            (k) =>
              k.scale + '× zoom at ' + ((clip?.start ?? 0) + k.time).toFixed(2) + 's for ' + k.duration + 's',
          )
          .join(', ') + target
      )
    case 'add_motion_graphic':
      return 'Animate ' + (a.text ?? 'image') + ' at ' + a.start + 's for ' + a.duration + 's'
    case 'apply_transition':
      return String(a.transition) + ' transition' + target
    case 'ripple_delete_range':
      return 'Remove ' + a.startSec + '–' + a.endSec + 's and close gap'
    case 'split_and_trim_clip':
      return (
        (a.splitAt != null ? 'Split at ' + a.splitAt + 's. ' : '') +
        'Trim ' +
        (a.trimStart ?? 0) +
        's from start, ' +
        (a.trimEnd ?? 0) +
        's from end' +
        target
      )
    case 'edit_captions':
      return 'Captions · ' + String(a.action).replaceAll('_', ' ') + target
    default:
      return tool.replaceAll('_', ' ') + target
  }
}
