import { clamp, type Clip, type Look } from '../model'
// Each channel gets a 256-entry transfer curve, shared by both rendering paths.
function lut(look: Look) {
  const table = new Uint8Array(1024)
  const ramps: Record<Look, number[]> = {
    Original: [0, 255, 0, 255, 0, 255],
    Golden: [12, 280, 3, 260, 0, 221],
    Cinema: [-24, 284, 2, 259, 28, 227],
    Cool: [-8, 223, 5, 251, 18, 278],
    Noir: [-24, 274, -24, 274, -24, 274],
    Fade: [43, 241, 34, 235, 48, 234],
    Punch: [-36, 292, -25, 278, -31, 284],
    Sepia: [38, 285, 24, 245, 10, 188],
  }
  const r = ramps[look]
  for (let i = 0; i < 256; i++) {
    for (let j = 0; j < 3; j++)
      table[i * 4 + j] = clamp(r[j * 2] + (i / 255) * (r[j * 2 + 1] - r[j * 2]), 0, 255)
    table[i * 4 + 3] = 255
  }
  return table
}
export const shader = `
struct Grade { adj: vec4f, key:vec4f }
@group(0) @binding(0) var tex:texture_2d<f32>;
@group(0) @binding(1) var curve:texture_2d<f32>;
@group(0) @binding(2) var<uniform> g:Grade;
@vertex fn vs(@builtin(vertex_index) i:u32)->@builtin(position) vec4f{
 let p=array<vec2f,3>(vec2f(-1,-1),vec2f(3,-1),vec2f(-1,3));
 return vec4f(p[i],0,1);
}
@fragment fn fs(@builtin(position) pos:vec4f)->@location(0) vec4f{
 let s=textureLoad(tex,vec2i(pos.xy),0);
 let l=dot(s.rgb,vec3f(.2126,.7152,.0722));
 let rgb=mix(vec3f(l),s.rgb,g.adj.z);
 let v=vec3i(clamp(((rgb*g.adj.w-0.5)*g.adj.y+0.5+g.adj.x)*255.,vec3f(0),vec3f(255)));
 let graded=vec3f(textureLoad(curve,vec2i(v.r,0),0).r,textureLoad(curve,vec2i(v.g,0),0).g,textureLoad(curve,vec2i(v.b,0),0).b);
 let a=s.a*select(1.,smoothstep(g.key.w-.07,g.key.w+.07,distance(g.key.rgb,s.rgb)),g.key.w>0.);
 return vec4f(graded*a,a);
}`
export async function gpuGrader() {
  const device = await (await navigator.gpu?.requestAdapter())?.requestDevice()
  if (!device) return
  const canvas = new OffscreenCanvas(1, 1)
  const context = canvas.getContext('webgpu')!
  const format = navigator.gpu.getPreferredCanvasFormat()
  context.configure({
    device,
    format,
    alphaMode: 'premultiplied',
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
  })
  const module = device.createShaderModule({ code: shader })
  const pipeline = await device.createRenderPipelineAsync({
    layout: 'auto',
    vertex: { module, entryPoint: 'vs' },
    fragment: { module, entryPoint: 'fs', targets: [{ format }] },
  })
  const usage = GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT
  const curve = device.createTexture({ size: [256, 1], format: 'rgba8unorm', usage })
  const uniform = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST })
  let tex: GPUTexture
  return (image: OffscreenCanvas | ImageBitmap, params: Float32Array<ArrayBuffer>, look: Look) => {
    const { width, height } = image
    if (!tex || canvas.width !== width || canvas.height !== height) {
      tex?.destroy()
      canvas.width = width
      canvas.height = height
      tex = device.createTexture({ size: [width, height], format: 'rgba8unorm', usage })
    }
    device.queue.copyExternalImageToTexture({ source: image }, { texture: tex }, [width, height])
    device.queue.writeTexture({ texture: curve }, lut(look), { bytesPerRow: 1024 }, [256, 1])
    device.queue.writeBuffer(uniform, 0, params)
    const group = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: tex.createView() },
        { binding: 1, resource: curve.createView() },
        { binding: 2, resource: { buffer: uniform } },
      ],
    })
    const encoder = device.createCommandEncoder()
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: context.getCurrentTexture().createView(),
          loadOp: 'clear',
          storeOp: 'store',
          clearValue: [0, 0, 0, 0],
        },
      ],
    })
    pass.setPipeline(pipeline)
    pass.setBindGroup(0, group)
    pass.draw(3)
    pass.end()
    device.queue.submit([encoder.finish()])
    return canvas
  }
}
export function grade(
  src: OffscreenCanvas | ImageBitmap,
  c: Clip,
  gpu?: Awaited<ReturnType<typeof gpuGrader>>,
) {
  if (!c.brightness && !c.contrast && !c.saturation && !c.exposure && !c.chroma && c.look === 'Original')
    return src
  const sat = ['Noir', 'Sepia'].includes(c.look) ? 0 : 1 + c.saturation / 100
  const rgb = [1, 3, 5].map((i) => parseInt(c.keyColor.slice(i, i + 2), 16) / 255)
  const p = new Float32Array([
    c.brightness / 100,
    1 + c.contrast / 100,
    sat,
    2 ** c.exposure,
    ...rgb,
    c.chroma / 100,
  ])
  if (gpu)
    try {
      return gpu(src, p, c.look)
    } catch {
      /* Canvas fallback for oversized textures */
    }
  const { width: w, height: h } = src,
    canvas = new OffscreenCanvas(w, h),
    ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(src, 0, 0)
  const frame = ctx.getImageData(0, 0, w, h),
    d = frame.data,
    table = lut(c.look)
  for (let i = 0; i < d.length; i += 4) {
    const l = d[i] * 0.2126 + d[i + 1] * 0.7152 + d[i + 2] * 0.0722
    if (c.chroma) {
      const f = clamp(
        (Math.hypot(d[i] / 255 - p[4], d[i + 1] / 255 - p[5], d[i + 2] / 255 - p[6]) - p[7] + 0.07) / 0.14,
        0,
        1,
      )
      d[i + 3] *= f * f * (3 - 2 * f)
    }
    for (let j = 0; j < 3; j++) {
      const v = (l + (d[i + j] - l) * sat) * p[3]
      d[i + j] = table[4 * Math.floor(clamp((v - 127.5) * p[1] + 127.5 + p[0] * 255, 0, 255)) + j]
    }
  }
  ctx.putImageData(frame, 0, 0)
  return canvas
}
