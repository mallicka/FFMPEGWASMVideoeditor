import { renderer } from '../engine/render'
import { dimensions, type Project } from '../model'
const canvas = new OffscreenCanvas(1280, 720)
const render = renderer(canvas, true)
let project: Project
self.onmessage = async ({ data }) => {
  if (data.project) project = data.project
  try {
    const [w, h] = dimensions(project.ratio, 720)
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w
      canvas.height = h
    }
    const engine = await render
    const boxes = await engine.draw(project, data.time)
    const bitmap = canvas.transferToImageBitmap()
    self.postMessage({ bitmap, boxes, gpu: engine.gpu }, { transfer: [bitmap] })
  } catch (e) {
    self.postMessage({ error: String(e) })
  }
}
