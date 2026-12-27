'use client'
// A coin drops into a pool of dust and the ripples spread. Drawn by the graphics card. Decoration only.
import { useEffect, useRef } from 'react'

const N = 60_000
const VERTEX = `attribute vec4 s; uniform float t; uniform vec2 v; varying float a;
void main(){
  float m=fract(floor(s.x*5.)/5.+t*.05), g=s.y*6.28318, wob=.02+.1*m;
  float r=.12+1.75*m+wob*sin(g*8.+t*.3)*.6+.5*wob*sin(g*3.-t*.35);
  float far=pow(s.z,5.), side=s.w>.5?1.:-1.; r+=side*(abs(s.w-.5)*.035+far*.16);
  float z=.09*(1.-far)*(1.-.5*m), glow=smoothstep(0.,.08,m)*(1.-smoothstep(.75,1.,m));
  if(s.x>.95){r=.1+s.z*1.8;g=s.w*6.28318;z=0.;glow=.7;}
  float x=cos(g)*r, y=sin(g)*r, d=1./(1.-.16*y);
  d=1./(1.+.22*y); gl_Position=vec4(vec2(x,y*.66+z)*d*v,0,1); gl_PointSize=(1.+1.3*s.w)*d; a=(.85-.6*far)*glow;}`
const FRAGMENT = 'precision mediump float; varying float a; void main(){gl_FragColor=vec4(vec3(1),1)*a;}'

export function Particles() {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const el = ref.current!, g = el.getContext('webgl', { antialias: false })
    if (!g) return
    const p = g.createProgram()!
    for (const [type, src] of [[g.VERTEX_SHADER, VERTEX], [g.FRAGMENT_SHADER, FRAGMENT]] as const) {
      const s = g.createShader(type)!; g.shaderSource(s, src); g.compileShader(s); g.attachShader(p, s)
    }
    g.linkProgram(p); g.useProgram(p)
    g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer())
    g.bufferData(g.ARRAY_BUFFER, Float32Array.from({ length: N * 4 }, Math.random), g.STATIC_DRAW)
    g.enableVertexAttribArray(0); g.bindAttribLocation(p, 0, 's'); g.vertexAttribPointer(g.getAttribLocation(p, 's'), 4, g.FLOAT, false, 0, 0)
    g.enable(g.BLEND); g.blendFunc(g.ONE, g.ONE)
    const time = g.getUniformLocation(p, 't'), view = g.getUniformLocation(p, 'v')
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches
    let id = 0
    const draw = (ms: number) => {
      const d = Math.min(1.5, devicePixelRatio), w = Math.round(el.clientWidth * d), h = Math.round(el.clientHeight * d)
      if (el.width !== w || el.height !== h) { el.width = w; el.height = h }
      g.viewport(0, 0, w, h); g.clearColor(0, 0, 0, 1); g.clear(g.COLOR_BUFFER_BIT)
      g.uniform1f(time, ms / 1000); g.uniform2f(view, 1.25 * h / w * 1.25, 1.55)
      g.drawArrays(g.POINTS, 0, Math.min(N, Math.round(w * h / 18))) // fewer on small screens
      if (!still) id = requestAnimationFrame(draw)
    }
    // Draw once now, so the graphics card prepares during the intro and not mid-scroll.
    draw(0); g.finish(); cancelAnimationFrame(id)
    const io = new IntersectionObserver(([e]) => { cancelAnimationFrame(id); if (e.isIntersecting) id = requestAnimationFrame(draw) })
    io.observe(el)
    return () => { cancelAnimationFrame(id); io.disconnect() }
  }, [])
  return <div className="dust"><canvas ref={ref} aria-hidden="true" /><i /><p>One person leaves.<br />Everyone feels it.</p></div>
}
