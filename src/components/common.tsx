import { useEffect, useState, type ReactNode, type PointerEvent as ReactPointerEvent } from 'react'
import { ChevronDown, RotateCcw } from 'lucide-react'
import { clamp } from '../model'
export function Button({
  label,
  children,
  active = false,
  onClick,
  disabled = false,
  cls = '',
}: {
  label: string
  children: ReactNode
  active?: boolean
  onClick?: () => void
  disabled?: boolean
  cls?: string
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      className={'icon ' + (active ? 'active ' : '') + cls}
      onClick={onClick}
    >
      {children}
    </button>
  )
}
export function Section({
  title,
  children,
  reset,
  open = true,
}: {
  title: string
  children: ReactNode
  reset?: () => void
  open?: boolean
}) {
  const [expanded, set] = useState(open)
  return (
    <section className="section">
      <div className="row">
        <button className="row grow heading" onClick={() => set(!expanded)}>
          <ChevronDown size={15} style={{ transform: expanded ? '' : 'rotate(-90deg)' }} />
          {title}
        </button>
        {reset && (
          <Button label={'Reset ' + title} onClick={reset}>
            <RotateCcw size={15} />
          </Button>
        )}
      </div>
      {expanded && <div className="fields">{children}</div>}
    </section>
  )
}
export function NumberBox({
  value,
  onChange,
  min = -9999,
  max = 9999,
  step = 1,
  suffix = '',
  prefix = '',
  label,
}: {
  value: number
  onChange: (value: number) => void
  min?: number
  max?: number
  step?: number
  suffix?: string
  prefix?: string
  label: string
}) {
  const [str, set] = useState(''),
    [focus, setFocus] = useState(false)
  const display = +value.toFixed(step < 1 ? 2 : 1)
  return (
    <label className="number">
      {prefix}
      <input
        aria-label={label}
        type="number"
        min={min}
        max={max}
        step={step}
        value={focus ? str : display}
        onFocus={(e) => {
          setFocus(true)
          set(String(display))
          e.target.select()
        }}
        onBlur={() => setFocus(false)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
        }}
        onChange={(e) => {
          set(e.target.value)
          if (e.target.value) onChange(clamp(+e.target.value, min, max))
        }}
      />
      {suffix}
    </label>
  )
}
export function Slider(props: Parameters<typeof NumberBox>[0] & { extra?: ReactNode }) {
  const { label, min = 0, max = 100, value, step, onChange, extra } = props
  return (
    <div className="row slider">
      <span>{label}</span>
      <input
        aria-label={label + ' slider'}
        type="range"
        value={value}
        min={min}
        max={max}
        step={step}
        style={{
          background:
            'linear-gradient(to right,var(--ink) ' + ((value - min) / (max - min)) * 100 + '%,#dddfe3 0)',
        }}
        onChange={(e) => onChange(+e.target.value)}
      />
      <NumberBox {...props} min={min} max={max} />
      {extra}
    </div>
  )
}
export function drag(
  e: ReactPointerEvent,
  move: (dx: number, dy: number, event: PointerEvent) => void,
  up?: () => void,
) {
  e.preventDefault()
  e.stopPropagation()
  const { clientX: x, clientY: y } = e
  const handle = (v: PointerEvent) => move(v.clientX - x, v.clientY - y, v)
  function stop() {
    window.removeEventListener('pointermove', handle)
    window.removeEventListener('pointerup', stop)
    window.removeEventListener('pointercancel', stop)
    up?.()
  }
  window.addEventListener('pointermove', handle)
  window.addEventListener('pointerup', stop)
  window.addEventListener('pointercancel', stop)
}
export function useSize(el: React.RefObject<HTMLElement | null>) {
  const [size, set] = useState({ width: 0, height: 0 })
  useEffect(() => {
    if (!el.current) return
    const o = new ResizeObserver(([entry]) =>
      set({ width: entry.contentRect.width, height: entry.contentRect.height }),
    )
    o.observe(el.current)
    return () => o.disconnect()
  }, [el])
  return size
}
export const mb = (bytes: number) =>
  bytes >= 1073741824 ? (bytes / 1073741824).toFixed(1) + ' GB' : (bytes / 1048576).toFixed(1) + ' MB'
