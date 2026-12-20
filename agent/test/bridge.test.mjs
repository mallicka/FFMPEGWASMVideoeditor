import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createHmac, randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { WebSocket } from 'ws'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { Bridge } from '../bridge.mjs'

const origin = 'https://editor.example'
const open = (code, site = origin) =>
  new WebSocket('ws://127.0.0.1:' + code.split('-')[0] + '/cutroom-v1', { origin: site })
const read = async (socket) => JSON.parse((await once(socket, 'message'))[0].toString())
const write = (socket, payload) => socket.send(JSON.stringify(payload))
async function verify(code) {
  const socket = open(code)
  const nonce = randomBytes(16).toString('hex')
  await once(socket, 'open')
  write(socket, { type: 'hello', nonce })
  const challenge = await read(socket)
  const sign = (role) =>
    createHmac('sha256', code.slice(code.indexOf('-') + 1))
      .update(JSON.stringify(['cutroom/1', role, origin, nonce, challenge.nonce]))
      .digest('hex')
  assert.equal(challenge.proof, sign('agent'))
  write(socket, { type: 'verify', proof: sign('editor') })
  assert.deepEqual(await read(socket), { type: 'paired' })
  return socket
}

test(
  'pairing is limited to one authenticated editor at the exact requested origin',
  { timeout: 5000 },
  async (t) => {
    const b = new Bridge()
    t.after(() => b.stop())
    for (const invalid of ['null', 'http://editor.example', 'https://editor.example/other'])
      await assert.rejects(b.pair(invalid))
    const { code, cursor } = await b.pair(origin)
    assert.equal(b.server.address().address, '127.0.0.1')
    await assert.rejects(b.pair(origin))
    await once(open(code, 'https://different.example'), 'error')
    const bad = open(code)
    await once(bad, 'open')
    write(bad, { type: 'hello', nonce: 'a'.repeat(32) })
    await read(bad)
    write(bad, { type: 'verify', proof: '0'.repeat(64) })
    await once(bad, 'close')
    assert.equal(b.status, 'pairing')
    const editor = await verify(code)
    const change = b.wait(cursor, 2)
    write(editor, { type: 'change', event: { revision: 'r1' } })
    const first = await change
    assert.equal(first.status, 'connected')
    await once(open(code), 'error')
    const wait = b.wait(first.cursor, 2)
    write(editor, { type: 'change', event: { revision: 'r2' } })
    assert.equal((await wait).event.revision, 'r2')
    const outstanding = b.request('snapshot')
    const call = await read(editor)
    assert.equal(call.method, 'snapshot')
    editor.close()
    await assert.rejects(outstanding, /disconnected/)
    assert.equal(b.current, null)
    assert.equal(b.server, null)
    assert.throws(() => b.request('snapshot'), /No paired editor/)
  },
)

test(
  'MCP stdio discovery, pairing, change notification, note, frame and disconnect',
  { timeout: 12000 },
  async (t) => {
    const client = new Client({ name: 'test', version: '1.0.0' })
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [process.env.CUTROOM_BUNDLE ?? fileURLToPath(new URL('../index.mjs', import.meta.url))],
    })
    await client.connect(transport)
    t.after(() => client.close())
    const names = (await client.listTools()).tools.map((t) => t.name)
    assert.equal(names.length, 10)
    const call = (method, args = {}) => client.callTool({ name: 'cutroom_' + method, arguments: args })
    const value = async (method, args) => JSON.parse((await call(method, args)).content[0].text)
    const { code, cursor } = await value('pair', { origin })
    const editor = await verify(code)
    t.after(() => editor.terminate())
    const wait = value('wait', { cursor, seconds: 3 })
    write(editor, { type: 'change', event: { revision: 'one' } })
    const live = await wait
    assert.equal(live.status, 'connected')
    const request = value('note', { revision: 'one', time: 3, text: 'note' })
    const m = await read(editor)
    assert.equal(m.method, 'note')
    assert.equal(m.args.time, 3)
    write(editor, { type: 'result', id: m.id, data: { revision: 'two' } })
    assert.equal((await request).revision, 'two')
    const stop = new AbortController()
    const abandoned = client.callTool(
      {
        name: 'cutroom_propose',
        arguments: {
          revision: 'two',
          label: 'Cancel',
          steps: [{ tool: 'remove_pauses', args: { clipId: 'c' } }],
        },
      },
      undefined,
      { signal: stop.signal },
    )
    const pending = await read(editor)
    assert.equal(pending.method, 'propose')
    const cancelled = read(editor)
    stop.abort()
    await assert.rejects(abandoned)
    assert.deepEqual(await cancelled, { type: 'cancel', id: pending.id })
    write(editor, { type: 'result', id: pending.id, data: { ignored: true } })
    const frame = call('frame', { revision: 'two', time: 2 })
    const image = await read(editor)
    write(editor, { type: 'result', id: image.id, data: { jpeg: 'AA==' } })
    assert.equal((await frame).content[0].type, 'image')
    assert.equal((await value('disconnect')).status, 'disconnected')
    assert.equal((await call('snapshot')).isError, true)
  },
)

test(
  'interactive process exits when disconnected even if its input pipe stays open',
  { timeout: 5000 },
  async (t) => {
    const { spawn } = await import('node:child_process')
    const child = spawn(process.execPath, [
      process.env.CUTROOM_BUNDLE ?? fileURLToPath(new URL('../index.mjs', import.meta.url)),
      '--interactive',
      origin,
    ])
    t.after(() => child.kill())
    const exit = once(child, 'exit')
    const [first] = await once(child.stdout, 'data')
    assert.equal(JSON.parse(first.toString()).origin, origin)
    child.stdin.write(JSON.stringify({ method: 'disconnect' }) + '\n')
    assert.equal((await exit)[0], 0)
  },
)

import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

async function handshake(code, mode, deviceId, key = code.slice(code.indexOf('-') + 1)) {
  const socket = open(code)
  await once(socket, 'open')
  const nonce = randomBytes(16).toString('hex')
  write(socket, { type: 'hello', nonce, mode, deviceId })
  const challenge = await read(socket)
  const sign = (role) =>
    createHmac('sha256', key)
      .update(JSON.stringify(['cutroom/1', [role, mode, deviceId], origin, nonce, challenge.nonce]))
      .digest('hex')
  assert.equal(challenge.proof, sign('agent'))
  write(socket, { type: 'verify', proof: sign('editor') })
  const response = await read(socket)
  assert.equal(response.type, 'paired')
  assert.ok(response.sessionEnd <= response.expires)
  write(socket, { type: 'change', event: { revision: 'r' } })
  return { socket, key: mode === 'resume' ? key : sign('grant') }
}
for (const mode of ['remember', 'session'])
  test(
    mode + ' resumes after interruption, scopes persistence, and revokes access',
    { timeout: 6000 },
    async (t) => {
      const root = mkdtempSync(join(tmpdir(), 'cutroom-'))
      const b = new Bridge(root)
      t.after(() => {
        b.stop()
        rmSync(root, { recursive: true, force: true })
      })
      const { code } = await b.pair(origin)
      const deviceId = randomBytes(16).toString('hex')
      const { socket, key } = await handshake(code, mode, deviceId)
      const change = await b.wait(b.session + ':1', 1)
      assert.equal(change.status, 'connected')
      const waiting = b.wait(b.cursor())
      const pending = b.request('snapshot')
      await read(socket)
      socket.terminate()
      await assert.rejects(pending, /interrupted/)
      assert.equal((await waiting).status, 'reconnecting')
      assert.equal(b.trust.read().length, mode === 'remember' ? 1 : 0)
      const resumed = await handshake(code, 'resume', deviceId, key)
      const closed = once(b.socket, 'close')
      resumed.socket.close(4000)
      await closed
      assert.equal(b.server, null)
      const next = await b.pair(origin)
      if (mode === 'remember') {
        assert.equal(next.trustedDevices, 1)
        assert.equal(statSync(b.trust.file).mode & 0o777, 0o600)
        assert.equal(next.code.split('-')[0], code.split('-')[0])
        const saved = await handshake(next.code, 'resume', deviceId, key)
        const revoked = once(b.socket, 'close')
        saved.socket.close(4001)
        await revoked
        assert.deepEqual(b.trust.read(), [])
      }
      const fresh = b.server ? next : await b.pair(origin)
      const invalid = open(fresh.code)
      await once(invalid, 'open')
      write(invalid, { type: 'hello', mode: 'resume', deviceId, nonce: randomBytes(16).toString('hex') })
      await once(invalid, 'close')
      assert.equal(b.status, 'pairing')
    },
  )
