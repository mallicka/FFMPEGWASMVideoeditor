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
