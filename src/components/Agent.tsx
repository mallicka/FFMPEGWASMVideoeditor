import { useEffect, useState } from 'react'
import { Cable, Check, Copy, LockKeyhole, Unplug } from 'lucide-react'
import { connectAgent, disconnectAgent, useConnection } from '../agent'
import { forgetGrant, readGrant, type Grant } from '../trust'
import { modal, useStore } from '../store'

export function AgentButton() {
  const { status, activity } = useConnection()
  const connected = status === 'connected'
  const text =
    status === 'reconnecting'
      ? 'Reconnecting…'
      : connected
        ? 'Agent connected'
        : status === 'pairing'
          ? 'Pairing…'
          : 'Connect Agent'
  return (
    <button
      type="button"
      className={'agent-toggle outline ' + status}
      title={connected ? activity : text}
      aria-label={text}
      onClick={() => modal('agent')}
    >
      {connected ? <i /> : <Cable size={16} />}
      <span>{text}</span>
    </button>
  )
}
export function AgentDialog() {
  const { id, name } = useStore((s) => s.p)
  const [known, saveKnown] = useState<Grant>()
  const [remember, trust] = useState(false)
  const { status, activity, frames, error, trusted } = useConnection()
  const [code, setCode] = useState(''),
    [visual, setVisual] = useState(false),
    [message, setMessage] = useState(''),
    [copied, setCopied] = useState(false)
  const request =
    'Pair with my open Cutroom tab at ' +
    location.origin +
    ' on this computer. Start cutroom_pair with that exact origin and send me the one-time code. If MCP is unavailable, run the local Cutroom companion with node agent/index.mjs --interactive ' +
    location.origin +
    ' from the Cutroom checkout. Read my notes and propose changes for my approval.'
  useEffect(() => {
    if (status === 'connected') setCode('')
  }, [status])
  useEffect(() => {
    if (status === 'idle')
      void readGrant(id)
        .then((g) => saveKnown(g?.remember ? g : undefined))
        .catch(() => saveKnown(undefined))
  }, [id, status])
  async function copy() {
    try {
      await navigator.clipboard.writeText(request)
      setCopied(true)
      setMessage('')
    } catch {
      setMessage(request)
    }
  }
  if (status !== 'idle')
    return (
      <>
        <h2>
          {status === 'reconnecting'
            ? 'Reconnecting…'
            : status === 'connected'
              ? 'Agent connected'
              : 'Pairing with agent…'}
        </h2>
        <section className="agent-card">
          <strong>{name}</strong>
          <p className="agent-activity" role="status">
            {activity}
          </p>
        </section>
        <p>
          Sharing timeline details, captions, selection and review notes
          {frames ? ' plus rendered frames on request' : '. Frame access is off'}. You approve every proposed
          edit.
        </p>
        <p>
          Reloading this tab resumes the session for up to two hours. Disconnect or switch projects to end it.{' '}
          {trusted && 'This device is remembered for 30 days.'}
        </p>
        {trusted && status === 'connected' && (
          <button
            className="outline"
            onClick={() => {
              disconnectAgent(true)
              modal(null)
            }}
          >
            Disconnect and forget device
          </button>
        )}
        <div className="row">
          <button
            className="outline"
            onClick={() => {
              disconnectAgent()
              modal(null)
            }}
          >
            <Unplug size={15} />
            {status === 'connected' ? 'Disconnect' : 'Cancel pairing'}
          </button>
          {status === 'connected' && (
            <button className="primary" onClick={() => modal(null)}>
              Back to editor
            </button>
          )}
        </div>
      </>
    )
  return (
    <>
      <h2>Connect Agent</h2>
      <section className="agent-card">
        <strong>{name}</strong>
        <p>
          Share this project’s timeline, captions and comments with an agent on this computer. You decide
          which edits to apply.
        </p>
      </section>
      {known && (
        <section className="agent-card">
          <strong>Trusted companion</strong>
          <p>
            Start the same local companion, then reconnect without a code. Expires{' '}
            {new Date(known.expires).toLocaleDateString()}.
          </p>
          <div className="row">
            <button
              className="primary"
              onClick={() => {
                try {
                  connectAgent(known, visual)
                } catch (e) {
                  setMessage(String(e))
                }
              }}
            >
              Reconnect
            </button>
            <button
              className="outline"
              onClick={async () => {
                await forgetGrant(id)
                saveKnown(undefined)
              }}
            >
              Forget here
            </button>
          </div>
        </section>
      )}
      <label>
        <input type="checkbox" checked={visual} onChange={(e) => setVisual(e.target.checked)} /> Allow
        rendered frames on request
      </label>
      <div className="agent-step">
        <strong>1 · Ask your agent for a code</strong>
        <p>
          Paste the request into your local agent chat. The Cutroom companion must be running on this
          computer.
        </p>
        <button className="outline" onClick={copy}>
          {copied ? <Check size={15} /> : <Copy size={15} />}
          {copied ? 'Request copied' : 'Copy connection request'}
        </button>
      </div>
      <form
        className="agent-form"
        onSubmit={(e) => {
          e.preventDefault()
          try {
            setMessage('')
            connectAgent(code, visual, remember)
          } catch (e) {
            setMessage(e instanceof Error ? e.message : 'Connection failed')
          }
        }}
      >
        <label className="field">
          2 · Paste the one-time code
          <input
            aria-label="Pairing code"
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder="Code expires in 3 minutes"
            required
            value={code}
            onChange={(e) => {
              setCode(e.target.value)
              setMessage('')
            }}
          />
        </label>
        <label>
          <input type="checkbox" checked={remember} onChange={(e) => trust(e.target.checked)} /> Remember this
          device for 30 days
        </label>
        <p className="agent-limit">
          <LockKeyhole size={15} />
          The agent may process shared information remotely. Original media files stay in Cutroom.
        </p>
        {(message || error) && <p role="alert">{message || error}</p>}
        <button className="primary" disabled={!code.trim()}>
          Connect to this project
        </button>
      </form>
    </>
  )
}
