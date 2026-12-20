import { createStore, get, set, del, entries } from 'idb-keyval'
export type Grant = {
  key: CryptoKey
  deviceId: string
  project: string
  port: number
  expires: number
  remember: boolean
}
const slot = 'cutroom-live-v2'
let db: ReturnType<typeof createStore> | undefined
function database() {
  return (db ??= createStore('cutroom-local-devices', 'grants'))
}
const temporary = (id: string) => 'session/' + id
export async function readGrant(project: string) {
  const g = await get<Grant>(project, database())
  if (g && g.expires > Date.now() && g.project === project) return g
}
export async function saveGrant(g: Grant, frames: boolean, end: number) {
  await set(g.remember ? g.project : temporary(g.deviceId), g, database())
  sessionStorage.setItem(
    slot,
    JSON.stringify({ project: g.project, deviceId: g.deviceId, remember: g.remember, frames, end }),
  )
}
export function clearResume() {
  try {
    sessionStorage.removeItem(slot)
  } catch {
    /* Browser storage disabled. */
  }
}
export async function forgetGrant(project: string, sessionId?: string) {
  clearResume()
  await del(sessionId ? temporary(sessionId) : project, database())
}
export async function resumeGrant(project: string) {
  const data = JSON.parse(sessionStorage.getItem(slot) ?? 'null')
  const db = database()
  for (const [key, g] of await entries<string, Grant>(db)) if (g.expires <= Date.now()) await del(key, db)
  if (data?.project !== project || data.end <= Date.now()) return
  const g = data.remember ? await readGrant(project) : await get<Grant>(temporary(data.deviceId), database())
  if (g && g.project === project && g.expires > Date.now() && data.deviceId === g.deviceId)
    return { grant: g, frames: !!data.frames }
}
