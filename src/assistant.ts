import type { Clip } from './model'
import type { EditStep } from './webmcp'

// Never accept arbitrary WebMCP methods, clip IDs, or JS from generated text.
export function planSteps(actions: unknown, selected: Clip | undefined, now: number): EditStep[] {
  if (!Array.isArray(actions) || actions.length > 8) throw Error('Expected up to eight actions')
  const clipId = selected?.id
  return actions.map((a) => {
    const start = a.at ?? now
    if (!['sound', 'title'].includes(a.action) && !selected) throw Error('Select a clip first')
    switch (a.action) {
      case 'sound':
        return { tool: 'add_sound_effect', args: { name: a.name, start, volume: a.volume ?? 35 } }
      case 'title':
        return {
          tool: 'add_motion_graphic',
          args: { text: a.text, start, duration: a.duration ?? 2, motion: 'rise' },
        }
      case 'zoom': {
        const time =
          a.at === undefined && (now < selected!.start || now >= selected!.start + selected!.duration)
            ? 0
            : start - selected!.start
        return {
          tool: 'add_zoom_keyframes',
          args: {
            clipId,
            keyframes: [
              {
                time,
                duration: a.duration ?? Math.min(2, selected!.duration - time),
                scale: a.scale ?? 1.5,
                x: a.x ?? 0.5,
                y: a.y ?? 0.5,
              },
            ],
          },
        }
      }
      case 'transition':
        return { tool: 'apply_transition', args: { clipId, transition: a.name, duration: a.duration ?? 0.3 } }
      case 'trim':
        return {
          tool: 'split_and_trim_clip',
          args: { clipId, trimStart: a.head ?? 0, trimEnd: a.tail ?? 0, ripple: true },
        }
      case 'pauses':
        return { tool: 'remove_pauses', args: { clipId, minPauseSec: 0.6, paddingMs: 150 } }
      case 'normalize':
        return { tool: 'enhance_audio', args: { clipId, targetPeakDb: -2, fadeIn: 0.01, fadeOut: 0.01 } }
      case 'captions':
        return { tool: 'generate_captions', args: { clipId } }
      case 'highlight':
        return {
          tool: 'edit_captions',
          args: {
            action: 'style_all',
            style: { captionPreset: 'pop', highlightColor: '#65ffc4', outline: true },
          },
        }
      default:
        throw Error('Unknown edit. Try a simpler request.')
    }
  })
}

// Exact commands work without a model download. Never silently execute a partial match.
export function quickPlan(input: string) {
  const actions = []
  for (const raw of input
    .trim()
    .replace(/[.!]$/, '')
    .split(/\s+and\s+|,\s*/i)) {
    const s = raw.trim().replace(/^please\s+/i, '')
    const zoom =
      /^zoom(?: in)?(?: here)?(?: (\d+(?:\.\d+)?)[x×])?(?: for (\d+(?:\.\d+)?)\s*(?:s|seconds?))?$/i.exec(s)
    const sound =
      /^(?:add |play |put )?(?:a )?(click|pop|whoosh|ding)(?: sound(?: effect)?)?(?: at (\d+(?:\.\d+)?)\s*(?:s|seconds?))?$/i.exec(
        s,
      )
    const title = /^(?:add )?(?:a )?title "(.+)"$/i.exec(s)
    if (zoom)
      actions.push({
        action: 'zoom',
        scale: zoom[1] ? +zoom[1] : 1.5,
        duration: zoom[2] ? +zoom[2] : undefined,
      })
    else if (sound)
      actions.push({
        action: 'sound',
        name: sound[1][0].toUpperCase() + sound[1].slice(1).toLowerCase(),
        at: sound[2] ? +sound[2] : undefined,
      })
    else if (title) actions.push({ action: 'title', text: title[1] })
    else if (/^(?:remove|clean|cut|trim) (?:the )?(?:pauses|silence)$/i.test(s))
      actions.push({ action: 'pauses' })
    else if (/^(?:normalize|level) (?:the )?audio$/i.test(s)) actions.push({ action: 'normalize' })
    else if (/^(?:(?:generate|add) )?(?:pop |kinetic )?captions$/i.test(s)) {
      actions.push({ action: 'captions' })
      if (/pop|kinetic/i.test(s)) actions.push({ action: 'highlight' })
    } else if (/^(?:add )?(?:a )?(?:crossfade|dissolve)(?: transition)?$/i.test(s))
      actions.push({ action: 'transition', name: 'Dissolve' })
    else return []
  }
  return actions
}
