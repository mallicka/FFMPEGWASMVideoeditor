import { mix } from '../engine/audio'
import type { Project } from '../model'
let project: Project
self.onmessage = async ({ data: { id, t, n, speed, p } }) => {
  if (p) project = p
  try {
    const samples = await mix(project, t, n, speed)
    self.postMessage({ samples, id }, { transfer: [samples.buffer] })
  } catch (error) {
    self.postMessage({ error: String(error), id })
  }
}
