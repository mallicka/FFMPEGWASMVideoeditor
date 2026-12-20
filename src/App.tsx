import { useEffect, useRef, useState } from 'react'
import { useHotkeys } from '@tanstack/react-hotkeys'
import { ChevronDown, CloudCheck, Download, FolderClosed, Keyboard, Redo2, Undo2, Upload } from 'lucide-react'
import {
  clock,
  copyClip,
  pasteClip,
  duplicate,
  erase,
  init,
  marker,
  modal,
  play,
  save,
  seek,
  select,
  split,
  state,
  toggle,
  ui,
  undo,
  useStore,
} from './store'
import { end, lengthOf } from './model'
import { importFiles, proxies } from './engine/import'
import { Button, drag } from './components/common'
import { Rail, Library } from './components/Library'
import { Viewer } from './components/Viewer'
import { resumeAgent } from './agent'
import { AgentButton } from './components/Agent'
import { Review, ReviewButton } from './components/Review'
import { Inspector } from './components/Inspector'
import { Timeline } from './components/Timeline'
import { Dialogs } from './components/Dialogs'
import { InstallButton } from './components/InstallButton'
import { useCutroomWebMCP } from './webmcp'
import '@fontsource-variable/inter/index.css'
import '@fontsource/yesteryear/latin-400.css'
import '@fontsource/anton/latin-400.css'
import './style.css'
export default function App() {
  const { p, review, ready, notice, saved, history, future, modal: dialog, mobile } = useStore()
  const [size, height] = useState(0),
    [over, dragging] = useState(false)
  const depth = useRef(0)
  useCutroomWebMCP()
  useEffect(() => {
    if (ready) void resumeAgent(p.id).catch(() => {})
  }, [ready, p.id])
  const edits = p.clips.flatMap((c) => [c.start, end(c)]).sort((a, b) => a - b)
  const shuttle = (dir: number) =>
    play(dir * Math.min(4, state().rate * dir > 0 ? Math.abs(state().rate) * 2 : 1))
  useHotkeys(
    [
      { hotkey: 'Space', callback: toggle },
      { hotkey: 'J', callback: () => shuttle(-1) },
      { hotkey: 'L', callback: () => shuttle(1) },
      { hotkey: 'K', callback: () => ui({ rate: 0 }) },
      { hotkey: 'Mod+Z', callback: () => undo() },
      { hotkey: 'Mod+Shift+Z', callback: () => undo(true) },
      { hotkey: 'Mod+Y', callback: () => undo(true) },
      { hotkey: 'Mod+B', callback: () => split() },
      { hotkey: 'Mod+C', callback: () => copyClip() },
      { hotkey: 'Mod+X', callback: () => copyClip(true) },
      { hotkey: 'Mod+V', callback: pasteClip },
      { hotkey: 'Mod+D', callback: () => duplicate() },
      {
        hotkey: 'Mod+S',
        callback: () => {
          void save()
        },
      },
      { hotkey: 'Mod+E', callback: () => modal('export') },
      { hotkey: 'Backspace', callback: () => erase() },
      { hotkey: 'Delete', callback: () => erase() },
      { hotkey: 'Shift+Backspace', callback: () => erase(true) },
      { hotkey: 'Shift+Delete', callback: () => erase(true) },
      { hotkey: 'ArrowLeft', callback: () => seek(clock.time - 1 / p.fps) },
      { hotkey: 'ArrowRight', callback: () => seek(clock.time + 1 / p.fps) },
      { hotkey: 'ArrowUp', callback: () => seek(edits.findLast((x) => x < clock.time - 0.001) ?? 0) },
      { hotkey: 'ArrowDown', callback: () => seek(edits.find((x) => x > clock.time + 0.001) ?? lengthOf(p)) },
      { hotkey: 'Home', callback: () => seek(0) },
      { hotkey: 'End', callback: () => seek(lengthOf(p)) },
      { hotkey: 'Shift+Z', callback: () => ui({ zoom: 1 }) },
      { hotkey: 'A', callback: () => ui({ blade: false }) },
      { hotkey: 'B', callback: () => ui({ blade: true }) },
      { hotkey: 'M', callback: marker },
      { hotkey: 'N', callback: () => ui({ snap: !state().snap }) },
      { hotkey: '?', callback: () => modal('shortcuts') },
    ],
    { enabled: ready && !dialog, preventDefault: true, ignoreInputs: true },
  )
  useHotkeys([
    {
      hotkey: 'Escape',
      callback: () => {
        if (dialog && dialog !== 'record') modal(null)
        else {
          select()
          ui({ blade: false })
        }
      },
    },
  ])
  useEffect(() => {
    void init()
    return useStore.subscribe((s, prev) => {
      if (s.ready && s.p.assets !== prev.p.assets) proxies()
    })
  }, [])
  if (!ready) return null
  return (
    <div
      className={'app show-' + mobile}
      style={size ? { gridTemplateRows: 'var(--header) minmax(0,1fr) ' + size + 'px' } : {}}
      onDragEnter={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          depth.current++
          dragging(true)
        }
      }}
      onDragLeave={() => {
        if (--depth.current <= 0) {
          depth.current = 0
          dragging(false)
        }
      }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault()
        depth.current = 0
        dragging(false)
        void importFiles(Array.from(e.dataTransfer.files))
      }}
    >
      <header className="row">
        <div className="brand">
          <img src="/cutroom.svg" alt="" />
          Cutroom
        </div>
        <i className="sep" />
        <button className="projects row" onClick={() => modal('projects')}>
          <FolderClosed />
          Projects
        </button>
        <div className="projecttitle row">
          <button onClick={() => modal('projects')}>
            <span>{p.name}</span>
            <ChevronDown size={15} />
          </button>
          <span
            title={saved ? 'Saved on this device' : 'Saving…'}
            className={'saved ' + (saved ? '' : 'saving')}
          >
            <CloudCheck />
          </span>
        </div>
        <div className="grow" />
        <InstallButton />
        <AgentButton />
        <ReviewButton />
        <Button label="Undo (⌘ Z)" disabled={!history.length} onClick={() => undo()}>
          <Undo2 />
        </Button>
        <Button label="Redo (⌘ Shift Z)" disabled={!future.length} onClick={() => undo(true)}>
          <Redo2 />
        </Button>
        <i className="sep" />
        <Button label="Keyboard shortcuts (?)" cls="shortcuts" onClick={() => modal('shortcuts')}>
          <Keyboard size={20} />
        </Button>
        <button className="primary export" onClick={() => modal('export')} disabled={!p.clips.length}>
          <Download />
          Export
        </button>
      </header>
      <div className="workspace">
        <Rail />
        <Library />
        <Viewer />
        {!review && <Inspector />}
        <Review key={p.id} />
        <div className="mobile-tabs">
          {(['library', 'preview', 'inspector'] as const).map((t) => (
            <button key={t} className={mobile === t ? 'on' : ''} onClick={() => ui({ mobile: t })}>
              {t}
            </button>
          ))}
        </div>
      </div>
      <div className="bottom">
        <div
          className="divider"
          title="Resize timeline"
          onDoubleClick={() => height(0)}
          onPointerDown={(e) => {
            const h = e.currentTarget.parentElement!.clientHeight
            drag(e, (_, dy) => height(Math.min(innerHeight * 0.65, Math.max(132, h - dy))))
          }}
        />
        <Timeline />
      </div>
      <Dialogs />
      {notice && (
        <div role="status" className="toast" onClick={() => ui({ notice: '' })}>
          {notice}
        </div>
      )}
      {over && (
        <div className="dropzone">
          <Upload />
          Drop files to import
        </div>
      )}
    </div>
  )
}
