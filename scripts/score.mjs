// Original loop and effects, reproducible with Node.
import { writeFileSync } from 'node:fs'
const rate = 24000,
  sin = (hz, t) => Math.sin(Math.PI * 2 * hz * t)
const waves = []
let seed = 4321
const noise = () => (seed = Math.imul(seed, 16807) >>> 0) / 2147483648 - 1
function sound(name, seconds, sample) {
  const n = rate * seconds,
    b = Buffer.alloc(44 + n * 2)
  b.write('RIFF')
  b.writeUInt32LE(b.length - 8, 4)
  b.write('WAVEfmt ', 8)
  b.writeUInt32LE(16, 16)
  b.writeUInt16LE(1, 20)
  b.writeUInt16LE(1, 22)
  b.writeUInt32LE(rate, 24)
  b.writeUInt32LE(rate * 2, 28)
  b.writeUInt16LE(2, 32)
  b.writeUInt16LE(16, 34)
  b.write('data', 36)
  b.writeUInt32LE(2 * n, 40)
  const wave = Array(1000).fill(0)
  for (let i = 0; i < n; i++) {
    const t = i / rate,
      s = Math.tanh(sample(t)) * Math.min(1, (seconds - t) * 5, t * 150)
    b.writeInt16LE(Math.round(32760 * s), 44 + i * 2)
    const j = Math.floor((i * 1000) / n)
    wave[j] = Math.max(wave[j], Math.round(Math.abs(s) * 100) / 100)
  }
  writeFileSync('public/demo/' + name + '.wav', b)
  waves.push(wave)
}
const chords = [
  [50, 54, 57, 61, 64],
  [45, 52, 56, 59, 61],
  [49, 52, 56, 59, 63],
  [47, 54, 57, 61, 62],
]
const hz = (n) => 440 * 2 ** ((n - 69) / 12)
const pluck = (f, t) =>
  (sin(f, t) + 0.25 * sin(f * 2.001, t) + 0.06 * sin(3 * f, t)) * Math.exp(-3.8 * t) * Math.min(1, t * 180)
sound('pacific', 32, (t) => {
  const beat = t * 2,
    bar = Math.floor(beat / 4),
    ch = chords[bar % 4],
    sub = beat % 1
  let s = 0
  for (const off of [0, 1.5, 2.75]) {
    const age = ((beat % 4) - off) * 0.5
    if (age >= 0)
      ch.forEach((n, i) => {
        if (age >= i * 0.012) s += 0.105 * pluck(hz(n), age - i * 0.012)
      })
  }
  for (let i = 0; i < 3; i++) {
    const a = beat * 2 - i * 0.75
    if (a >= 0)
      s += 0.16 * 0.32 ** i * pluck(hz(ch[[2, 3, 1, 4, 3, 2, 0, 1][Math.floor(a) % 8]] + 12), (a % 1) / 4)
  }
  s += 0.3 * pluck(hz(ch[0] - 12), (beat % 2) / 2)
  if (bar % 8 !== 0) {
    if (beat % 2 < 1 || beat % 4 > 3.5)
      s += 0.55 * sin(26 + 42 * Math.exp(-sub * 12), sub) * Math.exp(-sub * 7)
    else s += 0.22 * noise() * Math.exp(-sub * 12)
    s += 0.09 * noise() * Math.exp(-36 * ((beat * 2) % 1))
  }
  return s * 0.82
})
let smooth = 0
sound('whoosh', 1, (t) => (smooth = 0.89 * smooth + 0.11 * noise()) * Math.sin(Math.PI * t) ** 4 * 2)
sound('pop', 0.35, (t) => sin(280 + 1100 * t, t) * Math.exp(-16 * t))
sound('ding', 1.5, (t) => 0.6 * pluck(1046, t) + 0.3 * pluck(1568, t))
sound('shutter', 0.5, (t) => noise() * (Math.exp(-50 * t) + 0.8 * Math.exp(-65 * Math.abs(t - 0.14))))
sound(
  'impact',
  2,
  (t) => (sin(36 + 52 * Math.exp(-t * 10), t) + 0.28 * noise() * Math.exp(-12 * t)) * Math.exp(-3 * t),
)
sound(
  'rise',
  2,
  (t) => ((0.28 * sin(120 + 170 * t, t) + 0.22 * sin(121 + 180 * t, t) + 0.16 * noise()) * t) / 2,
)
sound('success', 1, (t) =>
  [523, 659, 784, 1046].reduce((s, f, j) => (t > j * 0.09 ? s + 0.45 * pluck(f, t - j * 0.09) : s), 0),
)
sound(
  'glitch',
  0.5,
  (t) => 0.36 * Math.sign(sin(100 + 90 * Math.round((t * 22) % 3), t)) * ((t * 18) % 1 > 0.3),
)

writeFileSync('src/wave.json', JSON.stringify(waves))
