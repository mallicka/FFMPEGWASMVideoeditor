import { blank, clip, type Asset } from './model'
import wave from './wave.json'
export const sounds: Asset[] = [
  'Pacific Drive',
  'Whoosh',
  'Pop',
  'Ding',
  'Shutter',
  'Impact',
  'Rise',
  'Success',
  'Glitch',
  'Click',
  'Toggle',
  'Typing',
  'Knock',
  'Bubble',
  'Error',
  'Send',
  'Incoming',
  'Sparkle',
  'Complete',
  'Rewind',
  'Swipe',
  'Reverse',
  'Drop',
  'Drum',
  'Tape',
].map((name, i) => ({
  id: 'sound' + i,
  name: name + '.wav',
  type: 'audio',
  audio: true,
  width: 0,
  height: 0,
  duration: [
    32, 1, 0.35, 1.5, 0.5, 2, 2, 1, 0.5, 0.24, 0.32, 0.9, 0.8, 0.42, 0.55, 0.52, 1, 1.4, 1.6, 0.7, 0.48, 1.2,
    1.25, 0.72, 0.84,
  ][i],
  wave: wave[i],
  size: 0,
  url: '/demo/' + (i ? name.toLowerCase() : 'pacific') + '.wav',
}))
export function demo() {
  const p = blank('Pacific Coast Road Trip')
  const names = ['Coastal Drive', 'Ocean Waves', 'Palm Trees', 'Big Sur', 'Golden Hour']
  const videos: Asset[] = ['coast', 'waves', 'palms', 'bridge', 'sunset'].map((id, i) => ({
    id,
    name: names[i] + '.webm',
    type: 'video',
    audio: false,
    width: i ? 832 : 1440,
    height: i ? 468 : 810,
    duration: [
      9, 7, 6, 8, 8, 0.24, 0.32, 0.9, 0.8, 0.42, 0.55, 0.52, 1, 1.4, 1.6, 0.7, 0.48, 1.2, 1.25, 0.72, 0.84,
    ][i],
    size: 0,
    url: '/demo/' + id + '.webm',
    thumb: '/demo/' + id + '.jpg',
  }))
  p.assets = [...videos, sounds[0]]
  let t = 0
  p.clips = videos.map((a, i) => {
    const c = clip(
      'video',
      t,
      [
        7.5, 5.5, 4.5, 6.5, 6, 0.24, 0.32, 0.9, 0.8, 0.42, 0.55, 0.52, 1, 1.4, 1.6, 0.7, 0.48, 1.2, 1.25,
        0.72, 0.84,
      ][i],
      {
        asset: a.id,
        transition: (['None', 'Dissolve', 'Slide left', 'Dissolve', 'Dip to black'] as const)[i],
      },
    )
    t += c.duration
    return c
  })
  p.clips.push(
    clip('titles', 0.6, 6.2, { text: 'California', font: 'Yesteryear', size: 255, y: -228, rotation: -5 }),
    clip('titles', 24.8, 4.6, { text: 'Golden Hour', font: 'Yesteryear', size: 202, rotation: -5 }),
    clip('audio', 0, 30, { asset: sounds[0].id, volume: 55, fadeOut: 1.4, fadeIn: 0.3 }),
  )
  return p
}
