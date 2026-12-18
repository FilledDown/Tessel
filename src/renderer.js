import { buildAtlas, TEX } from './atlas.js';
import { LAYERS, WATER_LAYER } from './blocks.js';
import { CHUNK } from './gen.js';
import { frustumPlanes, boxVisible } from './math.js';

const CHUNK_VS = `#version 300 es
layout(location = 0) in uvec2 a_data;
uniform mat4 u_viewProj;
uniform vec3 u_origin;
uniform vec3 u_eye;
uniform uint u_waterLayer;
uniform float u_time;
uniform float u_daylight;
out vec3 v_uv;
out float v_shade;
out float v_dist;

const float FACE[6] = float[6](0.78, 0.78, 1.0, 0.5, 0.88, 0.88);
const float AO[4] = float[4](0.42, 0.62, 0.8, 1.0);

void main() {
  uint a = a_data.x, b = a_data.y;
  vec3 p = vec3(float(a & 63u), float((a >> 6u) & 63u), float((a >> 12u) & 63u)) + u_origin;
  uint face = (a >> 18u) & 7u;
  uint layer = b & 255u;
  v_uv = vec3(float((b >> 8u) & 63u), -float((b >> 14u) & 63u), float(layer));
  if (layer == u_waterLayer) {
    // sit the surface a little low and let it breathe, and drift the texture so it reads as moving
    if (face == 2u) p.y -= 0.14 + 0.05 * sin(u_time * 1.6 + p.x * 0.8 + p.z * 0.55);
    v_uv.xy += vec2(u_time * 0.12, u_time * 0.05);
  }
  float sky = float((a >> 23u) & 15u) / 15.0;
  float light = 0.05 + 0.95 * pow(sky, 1.6) * u_daylight; // caves stay near black even at noon
  v_shade = FACE[int(face)] * AO[int((a >> 21u) & 3u)] * light;
  v_dist = distance(p, u_eye);
  gl_Position = u_viewProj * vec4(p, 1.0);
}`;

const CHUNK_FS = `#version 300 es
precision highp float;
precision highp sampler2DArray;
in vec3 v_uv;
in float v_shade;
in float v_dist;
uniform sampler2DArray u_tex;
uniform vec3 u_fogColor;
uniform float u_fogDensity;
uniform int u_pass;
out vec4 outColor;

void main() {
  vec4 c = texture(u_tex, v_uv);
  if (u_pass == 0) {
    if (c.a < 0.45) discard;
    c.a = 1.0;
  }
  float fog = 1.0 - exp(-pow(v_dist * u_fogDensity, 2.0));
  outColor = vec4(mix(c.rgb * v_shade, u_fogColor, fog), mix(c.a, 1.0, fog * 0.7));
}`;

const LINE_VS = `#version 300 es
layout(location = 0) in vec3 a_pos;
uniform mat4 u_viewProj;
uniform vec3 u_at;
void main() { gl_Position = u_viewProj * vec4(a_pos * 1.004 - 0.002 + u_at, 1.0); }`;

const LINE_FS = `#version 300 es
precision mediump float;
out vec4 outColor;
void main() { outColor = vec4(0.05, 0.05, 0.06, 0.75); }`;

function compile(gl, vs, fs) {
  const prog = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src); gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
    gl.attachShader(prog, sh);
  }
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  const u = {};
  const n = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) { const { name } = gl.getActiveUniform(prog, i); u[name] = gl.getUniformLocation(prog, name); }
  return { prog, u };
}

export class Renderer {
  constructor(canvas) {
    const gl = canvas.getContext('webgl2', { antialias: true, powerPreference: 'high-performance' });
    if (!gl) throw new Error('This needs WebGL2.');
    this.gl = gl;
    this.canvas = canvas;
    this.meshes = new Map();
    this.bytes = 0;
    this.stats = { drawn: 0, calls: 0, tris: 0 };
    this.chunk = compile(gl, CHUNK_VS, CHUNK_FS);
    this.line = compile(gl, LINE_VS, LINE_FS);
    this.planes = new Float32Array(24);

    this.atlas = buildAtlas();
    this.tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.tex);
    gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA8, TEX, TEX, LAYERS.length, 0, gl.RGBA, gl.UNSIGNED_BYTE, this.atlas);
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.NEAREST_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.REPEAT);
    // no anisotropic filtering: on ANGLE it quietly turns NEAREST magnification into linear and the pixels go soft

    // unit cube edges for the block outline
    const e = [];
    const c = [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1], [0, 1, 0], [1, 1, 0], [1, 1, 1], [0, 1, 1]];
    for (const [a, b] of [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]]) e.push(...c[a], ...c[b]);
    this.lineVao = gl.createVertexArray();
    gl.bindVertexArray(this.lineVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(e), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
  }

  resize() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const w = Math.round(this.canvas.clientWidth * dpr), h = Math.round(this.canvas.clientHeight * dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    this.gl.viewport(0, 0, w, h);
    return w / h;
  }

  part(old, data) {
    const gl = this.gl;
    if (old) { gl.deleteVertexArray(old.vao); gl.deleteBuffer(old.vbo); gl.deleteBuffer(old.ibo); this.bytes -= old.bytes; }
    if (!data || !data.idx.length) return null;
    const vao = gl.createVertexArray(), vbo = gl.createBuffer(), ibo = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, data.verts, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribIPointer(0, 2, gl.UNSIGNED_INT, 8, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, data.idx, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    const bytes = data.verts.byteLength + data.idx.byteLength;
    this.bytes += bytes;
    return { vao, vbo, ibo, count: data.idx.length, bytes };
  }

  upload(key, cx, cy, cz, opaque, water) {
    let m = this.meshes.get(key);
    if (!m) { m = { cx, cy, cz, solid: null, water: null, d: 0 }; this.meshes.set(key, m); }
    m.solid = this.part(m.solid, opaque);
    m.water = this.part(m.water, water);
  }

  remove(key) {
    const m = this.meshes.get(key);
    if (!m) return;
    this.part(m.solid, null); this.part(m.water, null);
    this.meshes.delete(key);
  }

  draw(viewProj, eye, sky, fogDensity, outline, daylight = 1, time = 0) {
    const gl = this.gl, { u } = this.chunk;
    gl.clearColor(sky[0], sky[1], sky[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    frustumPlanes(viewProj, this.planes);

    const vis = [];
    for (const m of this.meshes.values()) {
      const x = m.cx * CHUNK, y = m.cy * CHUNK, z = m.cz * CHUNK;
      if (!boxVisible(this.planes, x, y, z, x + CHUNK, y + CHUNK, z + CHUNK)) continue;
      const dx = x + 16 - eye[0], dy = y + 16 - eye[1], dz = z + 16 - eye[2];
      m.d = dx * dx + dy * dy + dz * dz;
      vis.push(m);
    }
    vis.sort((a, b) => a.d - b.d); // front to back helps early-z on the opaque pass

    gl.useProgram(this.chunk.prog);
    gl.uniformMatrix4fv(u.u_viewProj, false, viewProj);
    gl.uniform3fv(u.u_eye, eye);
    gl.uniform3fv(u.u_fogColor, sky);
    gl.uniform1f(u.u_fogDensity, fogDensity);
    gl.uniform1ui(u.u_waterLayer, WATER_LAYER);
    gl.uniform1f(u.u_daylight, daylight);
    gl.uniform1f(u.u_time, time);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.tex);
    gl.uniform1i(u.u_tex, 0);

    let calls = 0, tris = 0;
    gl.uniform1i(u.u_pass, 0);
    gl.enable(gl.CULL_FACE); gl.disable(gl.BLEND); gl.depthMask(true);
    for (const m of vis) {
      if (!m.solid) continue;
      gl.uniform3f(u.u_origin, m.cx * CHUNK, m.cy * CHUNK, m.cz * CHUNK);
      gl.bindVertexArray(m.solid.vao);
      gl.drawElements(gl.TRIANGLES, m.solid.count, gl.UNSIGNED_INT, 0);
      calls++; tris += m.solid.count / 3;
    }

    // water last, back to front, no depth writes so you can see the floor through it
    gl.uniform1i(u.u_pass, 1);
    gl.disable(gl.CULL_FACE); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
    for (let i = vis.length - 1; i >= 0; i--) {
      const m = vis[i];
      if (!m.water) continue;
      gl.uniform3f(u.u_origin, m.cx * CHUNK, m.cy * CHUNK, m.cz * CHUNK);
      gl.bindVertexArray(m.water.vao);
      gl.drawElements(gl.TRIANGLES, m.water.count, gl.UNSIGNED_INT, 0);
      calls++; tris += m.water.count / 3;
    }
    gl.depthMask(true); gl.disable(gl.BLEND); gl.enable(gl.CULL_FACE);

    if (outline) {
      gl.useProgram(this.line.prog);
      gl.uniformMatrix4fv(this.line.u.u_viewProj, false, viewProj);
      gl.uniform3f(this.line.u.u_at, outline.x, outline.y, outline.z);
      gl.enable(gl.BLEND);
      gl.bindVertexArray(this.lineVao);
      gl.drawArrays(gl.LINES, 0, 24);
      gl.disable(gl.BLEND);
    }
    gl.bindVertexArray(null);
    this.stats = { drawn: vis.length, calls, tris };
  }
}
