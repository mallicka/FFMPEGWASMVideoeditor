import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'

// Only an explicit "Remember" request writes to disk. Separate records per editor origin.
export class TrustStore {
  constructor(origin, root = process.env.CUTROOM_AGENT_DIR || join(homedir(), '.config', 'cutroom-agent')) {
    this.root = root
    this.file = join(root, createHash('sha256').update(origin).digest('hex') + '.json')
  }
  read() {
    let records
    try {
      records = JSON.parse(readFileSync(this.file, 'utf8'))
    } catch (e) {
      if (e.code === 'ENOENT') return []
      throw e
    }
    return records.filter((d) => d.expires > Date.now())
  }
  save(records) {
    mkdirSync(this.root, { recursive: true, mode: 0o700 })
    const temp = this.file + '.' + randomUUID()
    writeFileSync(temp, JSON.stringify(records), { mode: 0o600, flag: 'wx' })
    renameSync(temp, this.file)
  }
  add(device) {
    this.save([
      ...this.read()
        .filter((d) => d.id !== device.id)
        .slice(-15),
      device,
    ])
  }
  forget(id) {
    if (id) {
      this.save(this.read().filter((d) => d.id !== id))
    } else rmSync(this.file, { force: true })
  }
}
