const VERTEX_STRIDE = 36;

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    throw new Error(gl.getShaderInfoLog(shader));
  }
  return shader;
}

export function createWebGLRenderer(canvas) {
  const gl = canvas.getContext('webgl2', {
    alpha: false,
    antialias: true,
    powerPreference: 'high-performance'
  });
  if (!gl) {
    throw new Error('WebGL2 is not available');
  }
  const vertexSource = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPosition;
layout(location=1) in vec3 aNormal;
layout(location=2) in vec3 aColor;
uniform mat4 uViewProj;
uniform vec3 uCameraPos;
uniform vec4 uFog;
out vec3 vColor;
out vec3 vWorld;
void main() {
  vWorld = aPosition;
  vColor = aColor;
  gl_Position = uViewProj * vec4(aPosition, 1.0);
}`;
  const fragmentSource = `#version 300 es
precision mediump float;
in vec3 vColor;
in vec3 vWorld;
uniform vec3 uCameraPos;
uniform vec4 uFog;
out vec4 outColor;
void main() {
  float distanceToCamera = length(uCameraPos - vWorld);
  vec3 viewDir = normalize(uCameraPos - vWorld);
  vec3 lightDir = normalize(vec3(-0.45, 0.82, 0.38));
  vec3 n = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
  float diffuse = 0.38 + 0.62 * max(dot(n, lightDir), 0.0);
  float specular = pow(max(dot(reflect(-lightDir, n), viewDir), 0.0), 28.0) * 0.10;
  vec3 lit = vColor * diffuse + vec3(specular);
  float fog = clamp((distanceToCamera - uFog.x) / max(uFog.y - uFog.x, 1.0), 0.0, 1.0);
  outColor = vec4(mix(lit, uFog.zww, fog), 1.0);
}`;
  const vertexShader = compileShader(gl, gl.VERTEX_SHADER, vertexSource);
  const fragmentShader = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSource);
  const program = gl.createProgram();
  gl.attachShader(program, vertexShader);
  gl.attachShader(program, fragmentShader);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(program));
  }
  const viewProjLocation = gl.getUniformLocation(program, 'uViewProj');
  const cameraPosLocation = gl.getUniformLocation(program, 'uCameraPos');
  const fogLocation = gl.getUniformLocation(program, 'uFog');
  let staticMesh = null;
  let dynamicMesh = null;

  function makeMesh(data, usage) {
    const vao = gl.createVertexArray();
    const buffer = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, usage);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, VERTEX_STRIDE, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, VERTEX_STRIDE, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 3, gl.FLOAT, false, VERTEX_STRIDE, 24);
    gl.bindVertexArray(null);
    return { vao, buffer, count: data.length / 9 };
  }

  function updateMesh(mesh, data, usage) {
    if (!mesh) {
      return makeMesh(data, usage);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, usage);
    mesh.count = data.length / 9;
    return mesh;
  }

  function resize() {
    const width = Math.max(1, Math.floor(canvas.clientWidth));
    const height = Math.max(1, Math.floor(canvas.clientHeight));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      gl.viewport(0, 0, width, height);
    }
  }

  gl.enable(gl.DEPTH_TEST);
  gl.disable(gl.CULL_FACE);

  return {
    resize,
    render(staticData, dynamicData, viewProj, cameraPos, fogNear, fogFar) {
      resize();
      gl.clearColor(0.50, 0.68, 0.82, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.useProgram(program);
      gl.uniformMatrix4fv(viewProjLocation, false, viewProj);
      gl.uniform3fv(cameraPosLocation, cameraPos);
      gl.uniform4f(fogLocation, fogNear, fogFar, 0.58, 0.56);
      staticMesh = updateMesh(staticMesh, staticData, gl.STATIC_DRAW);
      dynamicMesh = updateMesh(dynamicMesh, dynamicData, gl.DYNAMIC_DRAW);
      gl.bindVertexArray(staticMesh.vao);
      gl.drawArrays(gl.TRIANGLES, 0, staticMesh.count);
      gl.bindVertexArray(dynamicMesh.vao);
      gl.drawArrays(gl.TRIANGLES, 0, dynamicMesh.count);
      gl.bindVertexArray(null);
    },
    dispose() {
      if (staticMesh) {
        gl.deleteBuffer(staticMesh.buffer);
        gl.deleteVertexArray(staticMesh.vao);
      }
      if (dynamicMesh) {
        gl.deleteBuffer(dynamicMesh.buffer);
        gl.deleteVertexArray(dynamicMesh.vao);
      }
      gl.deleteProgram(program);
    }
  };
}

export async function createWebGPURenderer(canvas) {
  if (!navigator.gpu) {
    throw new Error('WebGPU is not available');
  }
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) {
    throw new Error('No WebGPU adapter is available');
  }
  const device = await adapter.requestDevice();
  const context = canvas.getContext('webgpu');
  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format, alphaMode: 'opaque' });
  const shader = device.createShaderModule({
    code: `
struct Uniforms {
  viewProj: mat4x4<f32>,
  cameraPos: vec4<f32>,
  lightDir: vec4<f32>,
  fogColor: vec4<f32>,
  params: vec4<f32>,
};
@group(0) @binding(0) var<uniform> u: Uniforms;
struct VertexInput {
  @location(0) position: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) color: vec3<f32>,
};
struct VertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) world: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) color: vec3<f32>,
};
@vertex
fn vs(input: VertexInput) -> VertexOutput {
  var out: VertexOutput;
  out.position = u.viewProj * vec4<f32>(input.position, 1.0);
  out.world = input.position;
  out.normal = input.normal;
  out.color = input.color;
  return out;
}
@fragment
fn fs(input: VertexOutput) -> @location(0) vec4<f32> {
  let n = normalize(input.normal);
  let l = normalize(u.lightDir.xyz);
  let diffuse = 0.35 + 0.65 * abs(dot(n, l));
  let viewDir = normalize(u.cameraPos.xyz - input.world);
  let specular = pow(max(dot(reflect(-l, n), viewDir), 0.0), 24.0) * 0.15;
  var color = vec4<f32>(input.color * diffuse + vec3<f32>(specular), 1.0);
  let distanceToCamera = length(u.cameraPos.xyz - input.world);
  let fogRange = max(u.lightDir.w - u.cameraPos.w, 1.0);
  let fogFactor = clamp((distanceToCamera - u.cameraPos.w) / fogRange, 0.0, 1.0) * u.fogColor.a;
  color = vec4<f32>(mix(color.rgb, u.fogColor.rgb, fogFactor), 1.0);
  return color;
}`
  });
  const pipeline = device.createRenderPipeline({
    layout: 'auto',
    vertex: {
      module: shader,
      entryPoint: 'vs',
      buffers: [{
        arrayStride: VERTEX_STRIDE,
        attributes: [
          { shaderLocation: 0, offset: 0, format: 'float32x3' },
          { shaderLocation: 1, offset: 12, format: 'float32x3' },
          { shaderLocation: 2, offset: 24, format: 'float32x3' }
        ]
      }]
    },
    fragment: {
      module: shader,
      entryPoint: 'fs',
      targets: [{ format }]
    },
    primitive: {
      topology: 'triangle-list',
      cullMode: 'none'
    },
    depthStencil: {
      format: 'depth24plus',
      depthWriteEnabled: true,
      depthCompare: 'less'
    }
  });
  const uniformBuffer = device.createBuffer({
    size: 128,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
  });
  const bindGroup = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [{ binding: 0, resource: { buffer: uniformBuffer } }]
  });
  const uniformData = new Float32Array(32);
  let depthTexture = null;
  let staticBuffer = null;
  let dynamicBuffer = null;
  let staticSize = 0;
  let dynamicSize = 0;

  function resize() {
    const ratio = 1.5;
    const width = Math.max(1, Math.floor(canvas.clientWidth * ratio));
    const height = Math.max(1, Math.floor(canvas.clientHeight * ratio));
    if (canvas.width !== width || canvas.height !== height || !depthTexture) {
      canvas.width = width;
      canvas.height = height;
      if (depthTexture) {
        depthTexture.destroy();
      }
      depthTexture = device.createTexture({
        size: [width, height],
        format: 'depth24plus',
        usage: GPUTextureUsage.RENDER_ATTACHMENT
      });
    }
  }

  function makeBuffer(data) {
    const buffer = device.createBuffer({
      size: Math.max(4, data.byteLength),
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST
    });
    device.queue.writeBuffer(buffer, 0, data);
    return buffer;
  }

  return {
    resize,
    render(staticData, dynamicData, viewProj, cameraPos, fogNear, fogFar) {
      resize();
      uniformData.set(viewProj, 0);
      uniformData.set([cameraPos[0], cameraPos[1], cameraPos[2], fogNear], 16);
      uniformData.set([0.40, 0.78, 0.42, fogFar], 20);
      uniformData.set([0.58, 0.56, 0.51, 1], 24);
      uniformData.set([0, 1, 1, 1], 28);
      device.queue.writeBuffer(uniformBuffer, 0, uniformData);
      if (!staticBuffer || staticSize !== staticData.byteLength) {
        if (staticBuffer) {
          staticBuffer.destroy();
        }
        staticBuffer = makeBuffer(staticData);
        staticSize = staticData.byteLength;
      }
      if (!dynamicBuffer || dynamicSize !== dynamicData.byteLength) {
        if (dynamicBuffer) {
          dynamicBuffer.destroy();
        }
        dynamicBuffer = makeBuffer(dynamicData);
        dynamicSize = dynamicData.byteLength;
      } else {
        device.queue.writeBuffer(dynamicBuffer, 0, dynamicData);
      }
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginRenderPass({
        colorAttachments: [{
          view: context.getCurrentTexture().createView(),
          clearValue: { r: 0.58, g: 0.56, b: 0.51, a: 1 },
          loadOp: 'clear',
          storeOp: 'store'
        }],
        depthStencilAttachment: {
          view: depthTexture.createView(),
          depthClearValue: 1,
          depthLoadOp: 'clear',
          depthStoreOp: 'store'
        }
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bindGroup);
      pass.setVertexBuffer(0, staticBuffer);
      pass.draw(staticData.length / 9);
      pass.setVertexBuffer(0, dynamicBuffer);
      pass.draw(dynamicData.length / 9);
      pass.end();
      device.queue.submit([encoder.finish()]);
    },
    dispose() {
      if (staticBuffer) {
        staticBuffer.destroy();
      }
      if (dynamicBuffer) {
        dynamicBuffer.destroy();
      }
      if (depthTexture) {
        depthTexture.destroy();
      }
      uniformBuffer.destroy();
      device.destroy();
    }
  };
}

export async function createRenderer(canvas, quality) {
  if (quality === 'high') {
    return createWebGPURenderer(canvas);
  }
  return createWebGLRenderer(canvas);
}
