import { encoder, memory } from './loader.js'
import { ptrToString, allocString } from './utils.js'
import { ctx as gl } from './glue.js'

let nextId = 1;
/** @type {Map<number, {id: number, name: string, location: WebGLUniformLocation}>} */
const uniforms = new Map();

const shaders = [];
const programs = [];
const vaos = [];
const vbos = [];
const textures = [];
const framebuffers = [];

// extension
let extProvokeMode = 0x8E4E;

// TODO check return values, add missing gl funcs, fix performance issue?
export const webgl2 = {
  // non standard
  // https://registry.khronos.org/webgl/extensions/WEBGL_provoking_vertex/
  // gles doesn't have glProvokingVertex just angle and desktop gl
  // function optimizeAssumingFlatsHaveSameFirstAndLastData(gl) {
  glProvokingVertex: (provokeMode) => {
    const epv = gl.getExtension('WEBGL_provoking_vertex');
    if (epv) {
      epv.provokingVertexWEBGL(provokeMode);
      extProvokeMode = provokeMode;
    }
  },
  glPolygonMode: (face, mode) => {
    const polygonMode = gl.getExtension("WEBGL_polygon_mode");
    if (polygonMode) {
      polygonMode.polygonModeWEBGL(face, mode);
    }
  },
  glTexImage2DBitmap: new WebAssembly.Suspending(async (target, level, internalformat, format, type, data, len, width, height, mimetype, flipY) => {
    const bytes = memory.u8.subarray(data, data + len);
    const blob = new Blob([bytes], { type: mimetype ? ptrToString(mimetype) : "image/png" });

    // TODO Promise.all for multiple textures by temp storing bitmaps before calling texImage2D
    const bmp = await createImageBitmap(blob, {
      imageOrientation: flipY ? 'flipY' : 'none',
      colorSpaceConversion: "none",
      premultiplyAlpha: "none",
    });

    if (width && height) {
      memory.u32[width >> 2] = bmp.width;
      memory.u32[height >> 2] = bmp.height;
    }

    gl.texImage2D(target, level, internalformat, format, type, bmp);
    bmp.close();
  }),
  // end non standard
  glClipControlEXT: (origin, depth) => {
    const ext = gl.getExtension("EXT_clip_control");
    if (ext) {
      ext.clipControlEXT(origin, depth);
    }
  },
  glGetString: (name) => {
    const str = gl.getParameter(name);
    return allocString(str);
  },
  glGetStringi: (name, index) => {
    const str = gl.getSupportedExtensions()[index]; // reduce gl calls by caching?
    return allocString(str);
  },
  glClearColor: (r, g, b, a) => gl.clearColor(r, g, b, a),
  glClear: (mask) => gl.clear(mask),
  glCreateProgram: () => {
    const program = gl.createProgram();
    programs[nextId] = program;
    return nextId++;
  },
  glLinkProgram: (id) => {
    const program = programs[id];
    gl.linkProgram(program);
  },
  glUseProgram: (id) => {
    const program = programs[id];
    gl.useProgram(program)
  },
  glCreateShader: (type) => {
    const shader = gl.createShader(type);
    shaders[nextId] = shader;
    return nextId++;
  },
  glShaderSource: (id, count, ptr, lenPtr) => {
    const shader = shaders[id];
    let source = '';

    for (let i = 0; i < count; i++) {
      const strPtr = memory.u32[(ptr >> 2) + i];
      const length = lenPtr ? memory.u32[(lenPtr >> 2) + i] : undefined;
      source += ptrToString(strPtr, length);
    }

    gl.shaderSource(shader, source);
  },
  glAttachShader: (programId, shaderId) => {
    const program = programs[programId];
    const shader = shaders[shaderId];
    gl.attachShader(program, shader);
  },
  glCompileShader: (id) => {
    const shader = shaders[id];
    gl.compileShader(shader);
  },
  glGenVertexArrays: (n, ptr) => {
    glGenObjects(n, ptr, "createVertexArray", vaos);
  },
  glBindVertexArray: (id) => {
    gl.bindVertexArray(vaos[id]);
  },
  glGenBuffers: (n, ptr) => {
    glGenObjects(n, ptr, "createBuffer", vbos);
  },
  glBindBuffer: (target, id) => {
    const vbo = vbos[id];
    gl.bindBuffer(target, vbo);
  },
  glBufferData: (target, size, ptr, usage) => {
    if (ptr) {
      const data = memory.u8.subarray(ptr, ptr + size);
      gl.bufferData(target, data, usage);
    } else {
      gl.bufferData(target, size, usage);
    }
  },
  glGetAttribLocation: (id, ptr) => {
    const name = ptrToString(ptr);
    const program = programs[id];
    return gl.getAttribLocation(program, name);
  },
  glEnableVertexAttribArray: (idx) => gl.enableVertexAttribArray(idx),
  glVertexAttribPointer: (idx, size, type, normalized, stride, offset) => gl.vertexAttribPointer(idx, size, type, normalized, stride, offset),
  glDrawArrays: (mode, first, count) => gl.drawArrays(mode, first, count),

  glDisable: (cap) => gl.disable(cap),
  glEnable: (cap) => gl.enable(cap),
  glBlendFunc: (sfactor, dfactor) => gl.blendFunc(sfactor, dfactor),
  glBlendFuncSeparate: (sfactorRGB, dfactorRGB, sfactorAlpha, dfactorAlpha) => gl.blendFuncSeparate(sfactorRGB, dfactorRGB, sfactorAlpha, dfactorAlpha),
  glDepthFunc: (func) => gl.depthFunc(func),
  glCullFace: (mode) => gl.cullFace(mode),
  glDrawElements: (mode, count, type, indices) => {
    gl.drawElements(mode, count, type, indices);
  },
  glBindAttribLocation: (id, index, name) => {
    const program = programs[id];
    gl.bindAttribLocation(program, index, ptrToString(name));
  },
  glGetProgramiv: (id, pname, params) => {
    const program = programs[id];
    if (params) {
      memory.u32[params >> 2] = gl.getProgramParameter(program, pname);
    }
  },
  glGetShaderiv: (id, pname, params) => {
    const program = shaders[id];
    if (params) {
      memory.u32[params >> 2] = gl.getShaderParameter(program, pname);
    }
  },
  glGetProgramInfoLog: (id, bufSize, lengthPtr, infoLogPtr) => {
    const program = programs[id];
    const str = gl.getProgramInfoLog(program) + "\0";
    const bytes = encoder.encode(str);
    const count = Math.min(bytes.length, bufSize);
    if (infoLogPtr) {
      memory.u8.set(bytes.subarray(0, count), infoLogPtr);
    }
    if (lengthPtr) {
      memory.u32[lengthPtr >> 2] = count - (count === bytes.length ? 1 : 0);
    }
  },
  glGetShaderInfoLog: (id, bufSize, lengthPtr, infoLogPtr) => {
    const shader = shaders[id];
    const str = gl.getShaderInfoLog(shader) + "\0";
    const bytes = encoder.encode(str);
    const count = Math.min(bytes.length, bufSize);
    if (infoLogPtr) {
      memory.u8.set(bytes.subarray(0, count), infoLogPtr);
    }
    if (lengthPtr) {
      memory.u32[lengthPtr >> 2] = count - (count === bytes.length ? 1 : 0);
    }
  },
  glDeleteProgram: (id) => {
    const program = programs[id];
    gl.deleteProgram(program);
    programs[id] = null;
  },
  glDeleteShader: (id) => {
    const program = shaders[id];
    gl.deleteShader(program);
    shaders[id] = null;
  },
  glGetUniformLocation: (id, ptr) => {
    const program = programs[id];
    if (!program) return null;
    const name = ptrToString(ptr);

    for (const [uid, loc] of uniforms) {
      if (loc.id === id && loc.name === name) return uid;
    }

    const location = gl.getUniformLocation(program, name);
    uniforms.set(nextId, { id, name, location });
    return nextId++;
  },
  glUniformMatrix4fv: (id, count, transpose, value) => {
    const uniform = uniforms.get(id) || null;
    const value32 = value >> 2;
    gl.uniformMatrix4fv(uniform.location, transpose, memory.f32.subarray(value32, value32 + count * 16));
  },
  glActiveTexture: (texture) => gl.activeTexture(texture),
  glUniform1i: (id, v0) => {
    const uniform = uniforms.get(id) || null;
    gl.uniform1i(uniform.location, v0);
  },
  glUniform1f: (id, v0) => {
    const uniform = uniforms.get(id) || null;
    gl.uniform1f(uniform.location, v0);
  },
  glUniform2f: (id, v0, v1) => {
    const uniform = uniforms.get(id) || null;
    gl.uniform2f(uniform.location, v0, v1);
  },
  glUniform3f: (id, v0, v1, v2) => {
    const uniform = uniforms.get(id) || null;
    gl.uniform3f(uniform.location, v0, v1, v2);
  },
  glUniform4f: (id, v0, v1, v2, v3) => {
    const uniform = uniforms.get(id) || null;
    gl.uniform4f(uniform.location, v0, v1, v2, v3);
  },
  glGenTextures: (n, ptr) => {
    glGenObjects(n, ptr, "createTexture", textures);
  },
  glBindTexture: (target, id) => gl.bindTexture(target, textures[id]),
  glGetBooleanv: (pname, ptr) => {
    if (pname == 0x8E4F) {
      memory.u8[ptr] = extProvokeMode ? 1 : 0;
      return;
    }
    memory.u8[ptr] = gl.getParameter(pname);
  },
  glGetIntegerv: (pname, ptr) => {
    if (pname == 0x8E4F) {
      memory.u32[ptr >> 2] = extProvokeMode;
      return;
    }
    if (pname == 0x821D) {
      memory.u32[ptr >> 2] = gl.getSupportedExtensions().length;
      return;
    }

    memory.u32[ptr >> 2] = gl.getParameter(pname);
  },
  glGetFloatv: (pname, ptr) => {
    if (pname == 0x8E4F) {
      memory.f32[ptr >> 2] = extProvokeMode;
      return;
    }
    memory.f32[ptr >> 2] = gl.getParameter(pname);
  },
  glGetDoublev: (pname, ptr) => {
    if (pname == 0x8E4F) {
      memory.f64[ptr >> 3] = extProvokeMode;
      return;
    }
    memory.f64[ptr >> 3] = gl.getParameter(pname);
  },
  glTexParameteri: (target, pname, param) => gl.texParameteri(target, pname, param),
  glTexParameterf: (target, pname, param) => gl.texParameterf(target, pname, param),
  glTexImage2D: (target, level, internalformat, width, height, border, format, type, pixelsPtr) => {
    const pixels = getPixels(pixelsPtr, width, height, 1, format, type);
    gl.texImage2D(target, level, internalformat, width, height, border, format, type, pixels);
  },
  glTexImage3D: (target, level, internalformat, width, height, depth, border, format, type, pixelsPtr) => {
    const pixels = getPixels(pixelsPtr, width, height, depth, format, type);
    gl.texImage3D(target, level, internalformat, width, height, depth, border, format, type, pixels);
  },
  glTexSubImage3D: (target, level, xoffset, yoffset, zoffset, width, height, depth, format, type, pixelsPtr) => {
    const pixels = getPixels(pixelsPtr, width, height, depth, format, type);
    gl.texSubImage3D(target, level, xoffset, yoffset, zoffset, width, height, depth, format, type, pixels);
  },
  glDeleteTextures: (n, ptr) => {
    for (let i = 0; i < n; i++) {
      const id = memory.u32[(ptr >> 2) + i];
      const tex = textures[id];
      gl.deleteTexture(tex);
      textures[id] = null;
    }
  },
  glDeleteVertexArrays: (n, ptr) => {
    for (let i = 0; i < n; i++) {
      const id = memory.u32[(ptr >> 2) + i];
      gl.deleteVertexArray(vaos[id]);
      vaos[id] = null;
    }
  },
  glVertexAttribIPointer: (index, size, type, stride, pointer) => {
    gl.vertexAttribIPointer(index, size, type, stride, pointer);
  },
  glDeleteBuffers: (n, ptr) => {
    for (let i = 0; i < n; i++) {
      const id = memory.u32[(ptr >> 2) + i];
      gl.deleteBuffer(vbos[id]);
      vbos[id] = null;
    }
  },
  glDepthMask: (flag) => gl.depthMask(flag),
  glGenerateMipmap: (target) => gl.generateMipmap(target),
  glBindBufferBase: (target, index, id) => {
    const vbo = vbos[id];
    gl.bindBufferBase(target, index, vbo);
  },
  glGenFramebuffers: (n, ptr) => {
    glGenObjects(n, ptr, "createFramebuffer", framebuffers);
  },
  glBindFramebuffer: (target, id) => {
    const framebuffer = framebuffers[id];
    gl.bindFramebuffer(target, framebuffer);
  },
  glFramebufferTexture2D: (target, attachment, textarget, id, level) => {
    const texture = textures[id];
    gl.framebufferTexture2D(target, attachment, textarget, texture, level);
  },
  glDeleteFramebuffers: (n, ptr) => {
    for (let i = 0; i < n; i++) {
      const id = memory.u32[(ptr >> 2) + i];
      const framebuffer = framebuffers[id];
      gl.deleteFramebuffer(framebuffer);
      framebuffers[id] = null;
    }
  },
  glColorMask: (red, green, blue, alpha) => {
    gl.colorMask(red, green, blue, alpha);
  },
  glViewport: (x, y, width, height) => {
    gl.viewport(x, y, width, height);
  },
  glBufferSubData: (target, offset, size, ptr) => {
    if (ptr) {
      const data = memory.u8.subarray(ptr, ptr + size);
      gl.bufferSubData(target, offset, data);
    } else {
      gl.bufferSubData(target, offset, null);
    }
  },
  glBlitFramebuffer: (srcX0, srcY0, srcX1, srcY1, dstX0, dstY0, dstX1, dstY1, mask, filter) => {
    gl.blitFramebuffer(srcX0, srcY0, srcX1, srcY1, dstX0, dstY0, dstX1, dstY1, mask, filter);
  },
  glCopyTexImage2D: (target, level, internalformat, x, y, width, height, border) => {
    gl.copyTexImage2D(target, level, internalformat, x, y, width, height, border);
  },
  glStencilMask: (mask) => {
    gl.stencilMask(mask);
  },
  glClearDepthf: (d) => {
    gl.clearDepth(d);
  },
  glClearStencil: (s) => {
    gl.clearStencil(s);
  },
  glScissor: (x, y, width, height) => {
    gl.scissor(x, y, width, height);
  },
  glDepthRangef: (n, f) => {
    gl.depthRange(n, f);
  },
  glBlendEquationSeparate: (modeRGB, modeAlpha) => {
    gl.blendEquationSeparate(modeRGB, modeAlpha);
  },
  glBlendColor: (red, green, blue, alpha) => {
    gl.blendColor(red, green, blue, alpha);
  },
  glStencilFunc: (func, ref, mask) => {
    gl.stencilFunc(func, ref, mask);
  },
  glStencilOp: (fail, zfail, zpass) => {
    gl.stencilOp(fail, zfail, zpass);
  },
  glUniformBlockBinding: (id, uniformBlockIndex, uniformBlockBinding) => {
    const program = programs[id];
    gl.uniformBlockBinding(program, uniformBlockIndex, uniformBlockBinding);
  },
  glGetUniformBlockIndex: (id, uniformBlockName) => {
    const program = programs[id];
    gl.getUniformBlockIndex(program, ptrToString(uniformBlockName));
  },
  glVertexAttrib4fv: (index, v) => {
    const v32 = v >> 2;
    gl.vertexAttrib4fv(index, memory.f32.subarray(v32, v32 + count * 16));
  },
  glDisableVertexAttribArray: (index) => {
    gl.disableVertexAttribArray(index);
  },
  glGetError: () => {
    return gl.getError();
  },
  glGetBufferParameteriv: (target, pname, ptr) => {
    memory.u32[ptr >> 2] = gl.getBufferParameter(target, pname);
  },
  glGetVertexAttribiv: (index, pname, ptr) => {
    memory.u32[ptr >> 2] = gl.getVertexAttrib(index, pname);
  },
  glDrawArraysInstanced: (mode, first, count, instanceCount) => {
    gl.drawArraysInstanced(mode, first, count, instanceCount);
  },
  glIsEnabled: (cap) => {
    return gl.isEnabled(cap);
  }
};

function getPixels(pixelsPtr, width, height, depth, format, type) {
  if (!pixelsPtr) {
    return null;
  }

  const components = {
    [gl.RGB]: 3,
    [gl.RGBA]: 4,
  }[format];

  if (!components) {
    throw new Error(`Unsupported format: ${format}`);
  }

  const count = width * height * depth * components;

  switch (type) {
    case gl.FLOAT:
      const pixelPtr32 = pixelsPtr >> 2;
      return memory.f32.subarray(pixelPtr32, pixelPtr32 + count);
    case gl.UNSIGNED_BYTE:
      return memory.u8.subarray(pixelsPtr, pixelsPtr + count);
    default:
      throw new Error(`Unsupported type: ${type}`);
  }
}

function glGenObjects(n, ptr, createFunction, objectTable) {
  for (let i = 0; i < n; i++) {
    const buf = gl[createFunction]();
    if (buf) {
      const id = nextId++;
      objectTable[id] = buf;
      memory.u32[(ptr >> 2) + i] = id;
    }
  }
}
