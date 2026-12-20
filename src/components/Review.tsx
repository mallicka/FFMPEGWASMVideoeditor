import { useState, useRef, useEffect } from 'react'
import { MessageSquare, X, Sparkles, Clock3, Check, Copy } from 'lucide-react'
import { clock, ui, notify, seek, useStore, select, selected, observe } from '../store'
import { lengthOf, timecode, type Project, type Clip } from '../model'
import { checkpoint, restore, notePosition, postNote, resolveNote, decide, revision } from '../review'
import { transaction, editorTools } from '../webmcp'
import { planSteps } from '../assistant'
import { sounds } from '../demo'

export function ReviewButton() {
  const { p, review, proposal } = useStore()
  const n = p.notes?.filter((n) => !n.resolved).length ?? 0
  return (
    <button
      className={'review-toggle ' + (review ? 'active' : '')}
      aria-label="Review and local AI"
      title="Notes, local AI and version history"
      onClick={() =>
        ui({ review: review ? undefined : proposal ? 'Assistant' : 'Notes', mobile: 'inspector' })
      }
    >
      <MessageSquare size={16} />
      <span>Review</span>
      {n || proposal ? <b>{proposal ? '•' : n}</b> : null}
    </button>
  )
}
function Notes({ p, ask }: { p: Project; ask: (text: string) => void }) {
  const [text, set] = useState(''),
    [time, at] = useState(clock.time)
  useEffect(() => observe(() => at(clock.time)), [])
  const notes = p.notes ?? []
  const copy = async () => {
    const lines = notes
      .filter((n) => !n.resolved)
      .map((n) => {
        const t = notePosition(p, n)
        return (t == null ? 'Detached' : timecode(t, p.fps)) + ' · ' + n.author + ' · ' + n.text
      })
    try {
      await navigator.clipboard.writeText(
        [
          'Review ' +
            p.name +
            ' in Cutroom. Read get_review_state and get_timeline_state before proposing a transaction.',
          ...lines,
        ].join('\n'),
      )
      notify('Review brief copied')
    } catch {
      notify('Clipboard access unavailable')
    }
  }
  return (
    <>
      <div className="review-title">
        <strong>Frame notes</strong>
        <button title="Copy open notes for an agent" onClick={copy}>
          <Copy size={14} /> Copy brief
        </button>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          postNote(text)
          set('')
        }}
      >
        <textarea
          placeholder="What should change here?"
          aria-label="Frame note"
          maxLength={1500}
          value={text}
          onFocus={() => ui({ rate: 0 })}
          onChange={(e) => set(e.target.value)}
        />
        <div className="review-title">
          <code>{timecode(time, p.fps)}</code>
          <button className="primary" disabled={!text.trim()}>
            Pin note
          </button>
        </div>
      </form>
      {!notes.length && (
        <p>Pause on a frame and pin a note. Select its media clip to follow the footage through cuts.</p>
      )}
      {[...notes].reverse().map((n) => {
        const t = notePosition(p, n)
        return (
          <article className={n.resolved ? 'resolved' : ''} key={n.id}>
            <div className="review-title">
              <button disabled={t == null} onClick={() => seek(t!)}>
                {t == null ? 'Detached' : timecode(t, p.fps)}
              </button>
              <small>{n.author}</small>
            </div>
            <p>{n.text}</p>
            {!n.resolved && t != null && (
              <button
                onClick={() => {
                  seek(t)
                  if (n.asset)
                    select(
                      p.clips.find((c) => c.asset === n.asset && t >= c.start && t < c.start + c.duration),
                    )
                  ask(n.text)
                  ui({ review: 'Assistant' })
                }}
              >
                <Sparkles size={13} />
                Ask AI
              </button>
            )}
            <button onClick={() => resolveNote(n.id, !n.resolved)}>
              <Check size={13} />
              {n.resolved ? 'Reopen' : 'Resolve'}
            </button>
          </article>
        )
      })}
    </>
  )
}
function History({ p }: { p: Project }) {
  const [name, set] = useState(''),
    [confirm, ask] = useState('')
  return (
    <>
      <strong>Timeline versions</strong>
      <p>
        Keep up to 20 checkpoints on this device. Each agent edit saves the previous cut. Restoring keeps your
        notes and saves the current cut.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          checkpoint(name.trim() || 'Manual checkpoint')
          set('')
        }}
      >
        <input
          value={name}
          maxLength={100}
          aria-label="Version name"
          placeholder="Name this cut"
          onChange={(e) => set(e.target.value)}
        />
        <button className="primary">Save version</button>
      </form>
      <button
        className="outline"
        onClick={async () => {
          const result = await editorTools()
            .find((t) => t.name === 'export_project')!
            .execute({})
          if (result.isError) notify(JSON.parse(result.content[0].text).error)
        }}
      >
        Download .cutroom
      </button>
      <p>Includes original media and notes. Open with Import in another browser.</p>
      {p.versions?.map((v) => (
        <article key={v.id}>
          <strong>{v.label}</strong>
          <p>
            {new Date(v.created).toLocaleString()} · {v.timeline.clips.length} clips
          </p>
          {confirm === v.id ? (
            <div className="row">
              <button
                className="primary"
                onClick={() => {
                  try {
                    restore(v.id)
                    ask('')
                  } catch (e) {
                    notify(e)
                  }
                }}
              >
                Restore cut
              </button>
              <button onClick={() => ask('')}>Cancel</button>
            </div>
          ) : (
            <button onClick={() => ask(v.id)}>Restore…</button>
          )}
        </article>
      ))}
    </>
  )
}

function DraftFrame({ draft }: { draft: Project }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [time, set] = useState(Math.min(clock.time, lengthOf(draft)))
  const draw = useRef<(t: number) => void>(() => {})
  useEffect(() => {
    const w = new Worker(new URL('../workers/preview.worker.ts', import.meta.url), { type: 'module' })
    const c = canvas.current!,
      ctx = c.getContext('bitmaprenderer')!
    let queued: number | undefined,
      busy = false,
      first = true
    draw.current = (t) => {
      if (busy) {
        queued = t
        return
      }
      busy = true
      w.postMessage({ time: t, project: first ? draft : undefined })
      first = false
    }
    w.onmessage = ({ data }) => {
      busy = false
      if (data.bitmap) {
        c.width = data.bitmap.width
        c.height = data.bitmap.height
        ctx.transferFromImageBitmap(data.bitmap)
      } else notify(data.error)
      if (queued != null) {
        const t = queued
        queued = undefined
        draw.current(t)
      }
    }
    return () => w.terminate()
  }, [draft])
  useEffect(() => draw.current(time), [time, draft])
  return (
    <>
      <canvas ref={canvas} />
      <input
        type="range"
        aria-label="Scrub proposed cut"
        value={time}
        min={0}
        step={1 / draft.fps}
        max={lengthOf(draft)}
        onChange={(e) => set(+e.target.value)}
      />
      <code>{timecode(time, draft.fps)} · Draft</code>
    </>
  )
}
type Chat = { role: 'user' | 'assistant'; content: string }
function Assistant({ p, requestText }: { p: Project; requestText?: { text: string } }) {
  const { proposal: q } = useStore()
  const [backend, setBackend] = useState(''),
    [prompt, set] = useState(''),
    [messages, chat] = useState<Chat[]>([]),
    [busy, status] = useState(''),
    [ready, loaded] = useState(false)
  useEffect(() => {
    if (requestText) set(requestText.text.slice(0, 600))
  }, [requestText])
  const worker = useRef<Worker | null>(null)
  const request = useRef<{ p: Project; c?: Clip; now: number; label: string } | null>(null)
  useEffect(() => () => worker.current?.terminate(), [])
  function respond(content: string) {
    chat((old) => [...old, { role: 'assistant', content }])
    status('')
  }
  async function propose(actions: unknown, label: string, base = p, c = selected(), now = clock.time) {
    try {
      status('Preparing edit…')
      const result = await transaction(label.slice(0, 90), planSteps(actions, c, now), revision(base))
      respond(result.unchanged ? 'No changes needed.' : 'Review the draft before applying.')
    } catch (e) {
      respond(String(e))
    }
  }
  function unload() {
    request.current = null
    worker.current?.terminate()
    worker.current = null
    loaded(false)
    status('')
  }
  function load() {
    status('Loading Qwen…')
    const w = (worker.current = new Worker(new URL('../workers/director.worker.ts', import.meta.url), {
      type: 'module',
    }))
    w.onerror = (e) => {
      unload()
      respond(e.message || 'Could not load model')
    }
    w.onmessage = ({ data }) => {
      if (data.backend) {
        setBackend(data.backend)
        return
      }
      if (data.status) {
        status(data.status)
        return
      }
      if (data.error) {
        if (!request.current) unload()
        respond(data.error)
        return
      }
      if (data.ready) {
        loaded(true)
        status('')
        return
      }
      const r = request.current!
      respond(data.result.reply)
      if (data.result.actions.length) void propose(data.result.actions, r.label, r.p, r.c, r.now)
    }
    w.postMessage({})
  }
  function send() {
    const c = selected(),
      now = clock.time
    request.current = { p, c, now, label: prompt }
    status('Planning locally…')
    worker.current!.postMessage({
      prompt,
      history: messages.slice(-4),
      context: {
        playhead: now,
        duration: lengthOf(p),
        selected: c
          ? { start: c.start, duration: c.duration, type: p.tracks.find((t) => t.id === c.track)?.type }
          : null,
        sounds: sounds.slice(1).map((a) => a.name.slice(0, -4)),
      },
    })
    chat([...messages, { role: 'user', content: prompt }])
    set('')
  }
  return (
    <>
      {q && (
        <article className="proposal">
          <strong>{q.label}</strong>
          <p>
            {lengthOf(q.base).toFixed(2)}s → {lengthOf(q.draft).toFixed(2)}s · {q.steps.length}{' '}
            {q.steps.length === 1 ? 'edit' : 'edits'}
          </p>
          {q.base !== p ? <p>Timeline changed. Discard and plan again.</p> : <DraftFrame draft={q.draft} />}
          <details>
            <summary>Inspect changes</summary>
            {q.steps.map((s, i) => (
              <p key={i}>{s}</p>
            ))}
          </details>
          <div className="review-title">
            <button onClick={() => decide(q.id, false)}>Discard</button>
            <button
              className="primary"
              disabled={q.base !== p}
              onClick={() => {
                decide(q.id, true)
                notify('Applied as one edit · Undo with ⌘Z')
              }}
            >
              Apply edit
            </button>
          </div>
        </article>
      )}
      <strong>Quick edits</strong>
      <p>
        {selected()
          ? (p.assets.find((a) => a.id === selected()?.asset)?.name ?? 'Text selected')
          : 'Select a clip or add a sound at the playhead.'}
      </p>
      <div className="quick">
        {[
          ['Zoom in', 'zoom'],
          ['Clean pauses', 'pauses'],
          ['Level audio', 'normalize'],
          ['Pop captions', 'captions', 'highlight'],
          ['Click sound', 'sound'],
        ].map(([label, ...actions]) => (
          <button
            key={label}
            disabled={!!q || !!busy || (!selected() && actions[0] !== 'sound')}
            onClick={() =>
              propose(
                actions.map((action) => ({ action, name: 'Click' })),
                label,
              )
            }
          >
            {label}
          </button>
        ))}
      </div>
      <div className="review-title">
        <strong>Local chat</strong>
        {(ready || worker.current) && <button onClick={unload}>{ready ? 'Unload' : 'Cancel'}</button>}
      </div>
      {!ready && !busy && (
        <>
          <p>
            Qwen3 downloads once. WebGPU uses 1.7B (1.43 GB), CPU uses 0.6B (618 MB). Your prompts and media
            stay on this device.
          </p>
          <button className="primary" onClick={load}>
            Load local AI
          </button>
        </>
      )}
      {messages.slice(-8).map((m, i) => (
        <article key={i}>
          <small>{m.role === 'user' ? 'You' : 'Assistant'}</small>
          <p>{m.content}</p>
        </article>
      ))}
      {(ready || busy) && <small>{backend}</small>}
      {busy && <p role="status">{busy}</p>}
      {ready && (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            send()
          }}
        >
          <textarea
            aria-label="Ask local AI"
            maxLength={600}
            placeholder="Zoom in here and add a click"
            value={prompt}
            onChange={(e) => set(e.target.value)}
          />
          <button className="primary" disabled={!!busy || !!q || !prompt.trim()}>
            Send
          </button>
        </form>
      )}
    </>
  )
}
export function Review() {
  const [requestText, ask] = useState<{ text: string }>()
  const { p, review } = useStore()
  return (
    <aside className="inspector review-pane" style={!review ? { display: 'none' } : {}}>
      <div className="review-tabs">
        {(
          [
            ['Notes', MessageSquare],
            ['Assistant', Sparkles],
            ['History', Clock3],
          ] as const
        ).map(([name, Icon]) => (
          <button key={name} className={name === review ? 'active' : ''} onClick={() => ui({ review: name })}>
            <Icon size={15} />
            {name}
          </button>
        ))}
        <button title="Close review" onClick={() => ui({ review: undefined })}>
          <X size={15} />
        </button>
      </div>
      <div className="review-body" key={review}>
        {review === 'Notes' && <Notes p={p} ask={(text) => ask({ text })} />}
        {review === 'History' && <History p={p} />}
      </div>
      <div className="review-body" hidden={review !== 'Assistant'}>
        <Assistant p={p} requestText={requestText} />
      </div>
    </aside>
  )
}
