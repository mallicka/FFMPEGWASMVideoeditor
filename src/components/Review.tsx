import { useMemo, useState, useRef, useEffect } from 'react'
import { Activity, MessageSquare, X, Sparkles, Clock3, Check, Copy } from 'lucide-react'
import { state, clock, ui, notify, seek, useStore, select, selected, observe } from '../store'
import { lengthOf, timecode, type Project, type Clip } from '../model'
import {
  checkpoint,
  restore,
  resolveAnchor,
  notePosition,
  postNote,
  resolveNote,
  decide,
  revision,
} from '../review'
import { transaction, editorTools } from '../webmcp'
import { record, useFeed } from '../activity'
import { watchNotes, noteRequest } from '../collaboration'
import { diffClips } from '../diff'
import { quickPlan, planSteps } from '../assistant'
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
        const anchor = resolveAnchor(p, n),
          t = anchor?.time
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
                  select(anchor?.clip)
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

function DraftFrame({ draft, initial }: { draft: Project; initial: number }) {
  const cursor = useStore((s) => (s.draftCursor?.id === s.proposal?.id ? s.draftCursor : undefined))
  const canvas = useRef<HTMLCanvasElement>(null)
  const [time, set] = useState(Math.min(initial, lengthOf(draft)))
  useEffect(() => {
    if (cursor) set(Math.min(cursor.time, lengthOf(draft)))
  }, [cursor, draft])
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
function Assistant({
  p,
  requestText,
  continuous,
  enable,
}: {
  p: Project
  requestText?: { text: string }
  continuous: boolean
  enable: (on: boolean) => void
}) {
  const { proposal: q } = useStore()
  const [backend, setBackend] = useState(''),
    [prompt, set] = useState(''),
    [messages, chat] = useState<Chat[]>([]),
    [modelStatus, status] = useState(''),
    [preparing, prepare] = useState(false),
    [ready, loaded] = useState(false)
  const busy = preparing ? 'Preparing edit…' : modelStatus
  useEffect(() => {
    if (requestText) set(requestText.text.slice(0, 600))
  }, [requestText])
  type Request = { p: Project; c?: Clip; now: number; label: string; note?: string }
  const worker = useRef<Worker | null>(null)
  const request = useRef<Request | null>(null)
  const active = useRef<AbortController | null>(null)
  const [gpu, chooseGPU] = useState(false)
  useEffect(() => {
    if (q) document.querySelector('.proposal')?.parentElement?.scrollTo({ top: 0 })
  }, [q?.id])
  const [queue, enqueue] = useState<string[]>([])
  useEffect(
    () => () => {
      worker.current?.terminate()
      worker.current = null
      active.current?.abort()
    },
    [],
  )
  useEffect(() => {
    if (!continuous) return
    return watchNotes((id) => enqueue((old) => [...old, id]))
  }, [continuous])
  useEffect(() => {
    if (!continuous || !queue.length || busy || q || request.current) return
    const r = noteRequest(p, queue[0])
    enqueue((old) => old.slice(1))
    if (r) run(r)
    else record('Skipped a resolved or detached note')
  }, [continuous, queue, busy, q, p])
  function respond(content: string) {
    const r = request.current
    request.current = null
    active.current = null
    chat((old) => [...old.slice(-15), { role: 'assistant', content }])
    status('')
    if (r?.note && state().p === r.p && !state().proposal) postNote(content.slice(0, 1000), r.now, 'Agent')
    if (r && !state().proposal) record(content, r.now, r.c?.id)
  }
  async function propose(
    actions: unknown,
    label: string,
    r: Request = { p, c: selected(), now: clock.time, label },
  ) {
    const controller = new AbortController()
    active.current = controller
    request.current = r
    try {
      prepare(true)
      status('')
      const result = await transaction(
        label.slice(0, 90),
        planSteps(actions, r.c, r.now),
        revision(r.p),
        true,
        { signal: controller.signal },
      )
      if (!controller.signal.aborted)
        respond(result.unchanged ? 'No changes needed.' : 'Review the draft before applying.')
    } catch (e) {
      if (!controller.signal.aborted) respond(String(e))
    } finally {
      active.current = null
      request.current = null
      prepare(false)
    }
  }
  function unload() {
    if (!active.current) request.current = null
    worker.current?.terminate()
    worker.current = null
    loaded(false)
    status('')
    setBackend('')
  }
  function load(accelerate: boolean) {
    status('Loading Qwen…')
    function failed(reason: string) {
      if (active.current) {
        unload()
        notify('Local AI stopped. Edit preparation is still running.')
        return
      }
      const pending = request.current
      unload()
      if (accelerate && !pending) {
        chooseGPU(false)
        respond('WebGPU could not start. Retrying with the smaller CPU model.')
        load(false)
        return
      }
      request.current = pending
      respond(
        (/alloc|out of memory|memory access/i.test(reason)
          ? 'The model ran out of memory. Close other tabs and retry.'
          : 'Model unavailable. ' + reason.slice(0, 150)) + ' Quick commands still work here.',
      )
    }
    let w: Worker
    try {
      w = worker.current = new Worker(new URL('../workers/director.worker.ts', import.meta.url), {
        type: 'module',
      })
    } catch (e) {
      failed(String(e))
      return
    }
    w.onerror = (e) => {
      if (worker.current === w) failed(e.message || 'Worker stopped')
    }
    w.onmessage = ({ data }) => {
      if (worker.current !== w) return
      if (data.backend) {
        setBackend(data.backend)
        return
      }
      if (data.status) {
        status(data.status)
        return
      }
      if (data.error) {
        if (data.planning && request.current && !/memory|alloc/i.test(data.error)) respond(data.error)
        else failed(data.error)
        return
      }
      if (data.ready) {
        loaded(true)
        status('')
        return
      }
      const r = request.current
      if (!r) return
      if (data.result.actions.length) void propose(data.result.actions, r.label, r)
      else respond(data.result.reply)
    }
    w.postMessage({ gpu: accelerate })
  }
  function run(r: Request) {
    const { now, c, label } = r
    request.current = r
    record(r.note ? 'Reviewing note · ' + label : 'Planning · ' + label, now, c?.id)
    chat((old) => [...old.slice(-15), { role: 'user', content: label }])
    const actions = quickPlan(label)
    if (actions.length) {
      void propose(actions, label, r)
      return
    }
    if (!ready || !worker.current) {
      respond(
        'Try “zoom in 2x for 3 seconds”, “add a click”, “remove pauses” or “add pop captions”. Load Qwen for free-form requests.',
      )
      return
    }
    status('Planning locally…')
    worker.current.postMessage({
      prompt: label,
      history: r.note ? [] : messages.slice(-2).map((m) => ({ ...m, content: m.content.slice(0, 200) })),
      context: {
        playhead: now,
        duration: lengthOf(r.p),
        selected: c
          ? { start: c.start, duration: c.duration, type: r.p.tracks.find((t) => t.id === c.track)?.type }
          : null,
        sounds: sounds.slice(1).map((a) => a.name.slice(0, -4)),
      },
    })
  }
  const changes = useMemo(() => (q ? diffClips(q.base, q.draft) : []), [q])
  const first = changes[0]?.segments[0]
  return (
    <>
      {q && (
        <article className="proposal">
          <strong>{q.label}</strong>
          <p>
            {lengthOf(q.base).toFixed(2)}s → {lengthOf(q.draft).toFixed(2)}s · {q.steps.length}{' '}
            {q.steps.length === 1 ? 'edit' : 'edits'}
          </p>
          {q.base !== p ? (
            <p>Timeline changed. Discard and plan again.</p>
          ) : (
            <DraftFrame
              key={q.id}
              draft={q.draft}
              initial={first ? first.start + first.duration / 2 : clock.time}
            />
          )}
          <details>
            <summary>
              Inspect changes · {changes.length} {changes.length === 1 ? 'clip' : 'clips'}
            </summary>
            {changes.map(({ clip, kind, label, details, segments: [span] }) => (
              <article className={'change ' + kind} key={clip.id}>
                <button
                  onClick={() => {
                    ui({ draftCursor: { id: q.id, time: span.start + span.duration / 2 } })
                    seek(span.start)
                  }}
                >
                  {timecode(span.start, p.fps)} · {kind}
                </button>
                <p>{label}</p>
                {details.map((d) => (
                  <p key={d}>{d}</p>
                ))}
              </article>
            ))}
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
      <label className="continuous">
        <input
          type="checkbox"
          checked={continuous}
          onChange={(e) => {
            enable(e.target.checked)
            if (!e.target.checked) {
              enqueue([])
              if (request.current?.note) {
                if (active.current) active.current.abort()
                else unload()
              }
            }
            record(e.target.checked ? 'Started listening for new notes' : 'Stopped listening for new notes')
          }}
        />{' '}
        Continuous collaboration
      </label>
      <p>
        {continuous
          ? 'Listening for new notes in this tab. ' + (queue.length ? queue.length + ' waiting. ' : '')
          : 'Respond to new notes while this project is open. '}
        Review each draft before applying.
      </p>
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
          <p>Quick commands work without a download. For free-form chat, load Qwen3 on this device.</p>
          <select
            aria-label="Local model"
            value={gpu ? 'gpu' : 'cpu'}
            onChange={(e) => chooseGPU(e.target.value === 'gpu')}
          >
            <option value="cpu">0.6B · CPU · 618 MB</option>
            <option value="gpu">1.7B · WebGPU · 1.43 GB</option>
          </select>
          <button className="primary" onClick={() => load(gpu)}>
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
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (!busy && !q && prompt.trim()) {
            run({ p, c: selected(), now: clock.time, label: prompt.trim() })
            set('')
          }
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
    </>
  )
}
function LiveActivity({ p }: { p: Project }) {
  const { entries, focus } = useFeed()
  return (
    <>
      <strong>Agent activity</strong>
      <p>{focus?.label ?? 'Activity from this project appears here during this session.'}</p>
      {entries.map((e, i) => (
        <article key={e.at + '-' + i}>
          <small>{new Date(e.at).toLocaleTimeString()}</small>
          {e.time !== undefined && <button onClick={() => seek(e.time!)}>{timecode(e.time, p.fps)}</button>}
          <p>{e.label}</p>
          {e.progress != null && (
            <div className="row">
              <progress value={e.progress} max={100} />
              {Math.round(e.progress)}%
            </div>
          )}
        </article>
      ))}
    </>
  )
}
export function Review() {
  const [continuous, enable] = useState(false)
  const [requestText, ask] = useState<{ text: string }>()
  const { p, review } = useStore()
  return (
    <aside className="inspector review-pane" style={!review ? { display: 'none' } : {}}>
      <div className="review-tabs">
        {(
          [
            ['Notes', MessageSquare],
            ['Assistant', Sparkles],
            ['Activity', Activity],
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
        {review === 'Notes' && continuous && (
          <button className="listening" onClick={() => ui({ review: 'Assistant' })}>
            ● Local assistant listening · Settings
          </button>
        )}
        {review === 'Notes' && <Notes p={p} ask={(text) => ask({ text })} />}
        {review === 'Activity' && <LiveActivity p={p} />}
        {review === 'History' && <History p={p} />}
      </div>
      <div className="review-body" hidden={review !== 'Assistant'}>
        <Assistant p={p} requestText={requestText} continuous={continuous} enable={enable} />
      </div>
    </aside>
  )
}
