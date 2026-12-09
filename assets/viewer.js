(() => {
  'use strict';

  const scene = document.querySelector('#scene');
  const config = {
    ...JSON.parse(document.querySelector('#scene-config')?.textContent || '{}'),
    ...JSON.parse(document.querySelector('#measurement-config')?.textContent || '{}'),
  };
  const viewport = scene.parentElement;
  const status = document.querySelector('#status');
  const controls = document.querySelector('#controls');
  const zoomIn = document.querySelector('#zoom-in');
  const zoomOut = document.querySelector('#zoom-out');
  const zoomValue = document.querySelector('#zoom-value');
  const frame = document.querySelector('#viewer-frame');
  const expandButton = document.querySelector('#expand');
  const guideNote = document.querySelector('#view-note');
  const dimensionToggle = document.querySelector('#dimension-toggle');
  const dimensionControls = document.querySelector('#dimension-controls');
  const dimensionResult = document.querySelector('#dimension-result');
  const dimensionOverlay = document.querySelector('#dimension-overlay');
  const dimensionChoices = [...document.querySelectorAll('[data-dimension]')];
  const scaleBar = document.querySelector('#scale-bar');
  const measureButton = document.querySelector('#measure-points');
  const clearMeasure = document.querySelector('#clear-measure');
  const parallelButton = document.querySelector('#parallel-view');
  const dimensionUnit = document.querySelector('#dimension-unit');
  const scaleLabel = scaleBar?.querySelector('span');
  const scaleLine = scaleBar?.querySelector('i');
  const backgrounds = document.querySelectorAll('[data-viewer-background]');
  const presets = [...document.querySelectorAll('[data-view]')];
  const saveViewer = document.querySelector('#save-viewer');
  if (saveViewer) saveViewer.href = window.location.href.split('#', 1)[0];
  const views = config.views ?? {
    front: { azimuth: -1.89, elevation: 0.48, zoom: 1, target: [0, 0, -0.16] },
    rear: { azimuth: 0.64, elevation: 0.50, zoom: 1, target: [0, 0, -0.16] },
    top: { azimuth: -1.89, elevation: 1.54, zoom: 1, target: [0, 0, 0] },
    doorway: { azimuth: -2.71, elevation: 0.24, zoom: 3.85, target: [0.22, 0.09, 0.025] },
  };
  const sanctumSize = document.querySelector('#sanctum-size')?.textContent ?? '';
  const entranceSize = document.querySelector('#entrance-size')?.textContent ?? '';
  // Anchors are approximate points on the normalized cleaned mesh. Labels come from the sources on the page.
  const dimensions = config.dimensions ?? {
    sanctum: {
      view: 'top', camera: { azimuth: -2.72, elevation: 1.54, zoom: 1.65, target: [0.51, 0.19, -0.10] },
      description: `Sanctuary exterior · ${sanctumSize}`,
      label: sanctumSize.split(' × ')[0],
      name: 'Sanctuary exterior', valueMetres: 20.1,
      edges: [
        [[0.555, 0.514, 0.257], [0.753, 0.052, 0.257]],
        [[0.753, 0.052, 0.257], [0.304, -0.141, 0.257]],
      ],
    },
    entrance: {
      view: 'doorway', camera: { ...views.doorway, zoom: 2.85 },
      description: `Doorway width · ${entranceSize}`, label: entranceSize,
      name: 'Doorway width', valueMetres: 15 * 0.3048,
      edges: [[[0.185, 0.144, 0.08], [0.234, 0.026, 0.08]]],
    },
  };
  const scaleReference = config.scale ?? { unitsPerCoordinate: 20.1 / 0.495 };
  const numberFormats = [0, 1, 2].map(maximumFractionDigits =>
    new Intl.NumberFormat('en-IN', { maximumFractionDigits }));
  const camera = { ...views.front };
  const zoomRange = [0.5, 5.5];
  const fov = 38 * Math.PI / 180;
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  let distance = 3;
  let draw;
  let activeDimension;
  let dimensionsOpen = false;
  let measuring = false;
  let parallel = false;
  let measurePoints = [];
  let pickPoint;

  function markView(selected) {
    for (const preset of presets) preset.setAttribute('aria-pressed', String(preset.dataset.view === selected));
    const active = presets.find(preset => preset.dataset.view === selected);
    const note = active?.dataset.note ?? 'Free view. Select a viewpoint to return to a landmark.';
    if (guideNote.textContent !== note) guideNote.textContent = note;
  }

  function chooseView(name) {
    if (scaleBar) {
      setMeasurementMode(false);
      chooseDimension(null);
    } else {
      chooseDimension(null);
    }
    Object.assign(camera, views[name]);
    markView(name);
    draw();
  }

  function chooseDimension(name) {
    if (!dimensionToggle) return;
    activeDimension = dimensions[name];
    const enabled = Boolean(activeDimension);
    if (!scaleBar) {
      dimensionToggle.setAttribute('aria-expanded', String(enabled));
      dimensionControls.hidden = dimensionOverlay.hidden = !enabled;
    }
    for (const choice of dimensionChoices) {
      choice.setAttribute('aria-pressed', String(choice.dataset.dimension === name));
    }
    if (enabled) {
      setMeasurementMode(false);
      Object.assign(camera, activeDimension.camera);
      markView(activeDimension.view);
      updateDimensionResult();
      draw();
    } else if (scaleBar) {
      updateDimensionResult();
    }
  }

  function setDimensionsOpen(open) {
    dimensionsOpen = open;
    dimensionToggle.setAttribute('aria-expanded', String(open));
    dimensionControls.hidden = dimensionOverlay.hidden = !open;
    if (!open) {
      setMeasurementMode(false);
      chooseDimension(null);
      setParallel(false);
    }
    draw();
  }

  function unit() {
    return dimensionUnit?.value ?? 'm';
  }

  function unitsPerCoordinate() {
    return scaleReference.unitsPerCoordinate * (unit() === 'cm' ? 100 : 1);
  }

  function formatLength(value, precision = value < 1 ? 2 : value < 10 ? 1 : 0) {
    return `${numberFormats[precision].format(value)} ${unit()}`;
  }

  function guideLabel(guide) {
    if (unit() !== 'cm') return guide.label;
    const converted = formatLength(guide.valueMetres * 100);
    return guide.edges.length === 1 ? `≈ ${converted}` : converted;
  }

  function updateDimensionResult() {
    let message;
    if (activeDimension) {
      const label = guideLabel(activeDimension);
      const size = activeDimension.edges.length === 2 ? `${label} × ${label}` : label;
      message = unit() === 'cm' ? `${activeDimension.name} · ${size}` : activeDimension.description;
    } else if (measurePoints.length === 2) {
      message = `Straight-line span · ${measurementText()} · approximate`;
    } else if (measuring) {
      message = measurePoints.length === 1
        ? 'First point set. Pick a second point on the stone.'
        : 'Pick two points on the stone. Use Enter to pick at the centre crosshair.';
    } else {
      message = 'Approximate scale · published sanctuary reference';
    }
    dimensionResult.textContent = message;
  }

  function setMeasurementMode(enabled) {
    if (!measureButton) return;
    measuring = enabled;
    measureButton.setAttribute('aria-pressed', String(enabled));
    scene.classList.toggle('is-measuring', enabled);
    measurePoints = [];
    clearMeasure.hidden = !enabled;
    if (enabled) {
      chooseDimension(null);
      scene.focus({ preventScroll: true });
    }
    updateDimensionResult();
    draw();
  }

  function setParallel(enabled) {
    parallel = enabled;
    parallelButton.setAttribute('aria-pressed', String(enabled));
    draw();
  }

  function addMeasurePoint(x, y) {
    const point = pickPoint(x, y);
    if (!point) {
      dimensionResult.textContent = 'Choose a point on the visible stone.';
      return;
    }
    if (measurePoints.length === 2) measurePoints = [];
    measurePoints.push(point);
    updateDimensionResult();
    draw();
  }

  function spanLength(start, end) {
    return Math.hypot(...end.map((value, axis) => value - start[axis]));
  }

  function measurementText() {
    return formatLength(spanLength(...measurePoints) * unitsPerCoordinate());
  }

  function changeZoom(factor) {
    camera.zoom = clamp(camera.zoom * factor, ...zoomRange);
    draw();
  }

  function basis() {
    const sinA = Math.sin(camera.azimuth), cosA = Math.cos(camera.azimuth);
    const sinE = Math.sin(camera.elevation), cosE = Math.cos(camera.elevation);
    return {
      right: [-sinA, cosA, 0],
      up: [-sinE * cosA, -sinE * sinA, cosE],
      back: [cosE * cosA, cosE * sinA, sinE],
    };
  }

  function cameraMatrices(aspect) {
    // Keep the site footprint in view on both wide screens and narrow phones.
    const [wide, narrow] = config.framing ?? [2.93, 3.63];
    distance = Math.max(wide, narrow / aspect) / camera.zoom;
    const { right, up, back } = basis();
    const { target } = camera;
    const projectionY = 1 / Math.tan(fov / 2);
    const near = 0.012, far = 45;
    return {
      view: new Float32Array([
        right[0], up[0], back[0], 0,
        right[1], up[1], back[1], 0,
        right[2], up[2], back[2], 0,
        -dot(right, target), -dot(up, target), -dot(back, target) - distance, 1,
      ]),
      projection: new Float32Array(parallel ? [
        projectionY / (aspect * distance), 0, 0, 0,
        0, projectionY / distance, 0, 0,
        0, 0, -2 / (far - near), 0,
        0, 0, -(far + near) / (far - near), 1,
      ] : [
        projectionY / aspect, 0, 0, 0,
        0, projectionY, 0, 0,
        0, 0, (far + near) / (near - far), -1,
        0, 0, 2 * far * near / (near - far), 0,
      ]),
    };
  }

  function orbit(dx, dy) {
    if (activeDimension && !scaleBar) chooseDimension(null);
    camera.azimuth -= dx * 0.008;
    camera.elevation = clamp(camera.elevation + dy * 0.008, config.minElevation ?? 0.075, 1.54);
    markView(null);
    draw();
  }

  function pan(dx, dy) {
    if (activeDimension && !scaleBar) chooseDimension(null);
    const { right, up } = basis();
    const scale = 2 * distance * Math.tan(fov / 2) / scene.clientHeight;
    camera.target = camera.target.map((value, axis) => value + (-dx * right[axis] + dy * up[axis]) * scale);
    markView(null);
    draw();
  }

  function setExpanded(expanded) {
    frame.classList.toggle('is-expanded', expanded);
    document.body.classList.toggle('viewer-expanded', expanded);
    for (const section of backgrounds) section.inert = expanded;
    if (expanded) {
      frame.setAttribute('role', 'dialog');
      frame.setAttribute('aria-modal', 'true');
    } else {
      frame.removeAttribute('role');
      frame.removeAttribute('aria-modal');
    }
    expandButton.setAttribute('aria-expanded', String(expanded));
    expandButton.textContent = expanded ? 'Exit expanded view' : 'Expand view';
    expandButton.focus({ preventScroll: true });
  }

  function wireControls() {
    zoomIn.addEventListener('click', () => changeZoom(1.25));
    zoomOut.addEventListener('click', () => changeZoom(0.8));
    document.querySelector('#reset').addEventListener('click', () => chooseView('front'));
    dimensionToggle?.addEventListener('click', () => {
      if (scaleBar) setDimensionsOpen(!dimensionsOpen);
      else chooseDimension(activeDimension ? null : 'sanctum');
    });
    measureButton?.addEventListener('click', () => setMeasurementMode(!measuring));
    clearMeasure?.addEventListener('click', () => setMeasurementMode(true));
    parallelButton?.addEventListener('click', () => setParallel(!parallel));
    dimensionUnit?.addEventListener('change', () => {
      updateDimensionResult();
      draw();
    });
    for (const choice of dimensionChoices) {
      choice.addEventListener('click', () => chooseDimension(choice.dataset.dimension));
    }
    expandButton.addEventListener('click', () => setExpanded(!frame.classList.contains('is-expanded')));
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && frame.classList.contains('is-expanded')) {
        event.preventDefault();
        setExpanded(false);
      }
    });
    const pointers = new Map();
    let tap;
    const gap = () => {
      const [a, b] = pointers.values();
      return Math.hypot(a.x - b.x, a.y - b.y);
    };

    scene.addEventListener('pointerdown', event => {
      if (event.button !== 0 && event.button !== 2) return;
      scene.focus({ preventScroll: true });
      scene.setPointerCapture(event.pointerId);
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      tap = measuring && pointers.size === 1 && event.button === 0 && !event.shiftKey
        ? { id: event.pointerId, x: event.clientX, y: event.clientY }
        : null;
    });
    scene.addEventListener('pointermove', event => {
      const previous = pointers.get(event.pointerId);
      if (!previous) return;
      const oldGap = pointers.size === 2 ? gap() : 0;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (tap && Math.hypot(event.clientX - tap.x, event.clientY - tap.y) > 5) tap = null;
      if (tap) return;
      if (oldGap > 0) {
        changeZoom(gap() / oldGap);
      } else if (pointers.size === 1) {
        const move = event.shiftKey || (event.buttons & 2) ? pan : orbit;
        move(event.clientX - previous.x, event.clientY - previous.y);
      }
    });
    scene.addEventListener('pointerup', event => {
      if (tap?.id === event.pointerId && measuring) {
        const rect = scene.getBoundingClientRect();
        addMeasurePoint(event.clientX - rect.left, event.clientY - rect.top);
      }
      tap = null;
    });
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      scene.addEventListener(name, event => {
        pointers.delete(event.pointerId);
        if (tap?.id === event.pointerId) tap = null;
      });
    }
    scene.addEventListener('contextmenu', event => event.preventDefault());
    scene.addEventListener('wheel', event => {
      if (document.activeElement !== scene) return;
      event.preventDefault();
      const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 240 : 1);
      changeZoom(Math.exp(-clamp(pixels, -250, 250) * 0.0015));
    }, { passive: false });

    const keys = {
      '+': () => changeZoom(1.25), '=': () => changeZoom(1.25), '-': () => changeZoom(0.8),
      '0': () => chooseView('front'), ArrowLeft: () => orbit(19, 0), ArrowRight: () => orbit(-19, 0),
      ArrowUp: () => orbit(0, 15), ArrowDown: () => orbit(0, -15),
    };
    scene.addEventListener('keydown', event => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (measuring && event.key === 'Enter') {
        event.preventDefault();
        addMeasurePoint(scene.clientWidth / 2, scene.clientHeight / 2);
        return;
      }
      const action = keys[event.key];
      if (typeof action !== 'function' || !Object.hasOwn(keys, event.key)) return;
      event.preventDefault();
      action();
    });
  }

  function makeProgram(gl) {
    const vertex = `
      attribute vec3 a_position;
      attribute vec2 a_uv;
      uniform mat4 u_view;
      uniform mat4 u_projection;
      varying vec2 v_uv;
      void main() {
        v_uv = a_uv;
        gl_Position = u_projection * u_view * vec4(a_position, 1.0);
      }`;
    const fragment = `
      precision mediump float;
      uniform sampler2D u_texture;
      varying vec2 v_uv;
      void main() {
        vec3 color = texture2D(u_texture, v_uv).rgb;
        gl_FragColor = vec4(pow(color, vec3(${(config.gamma ?? 0.85).toFixed(3)})), 1.0);
      }`;
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    return program;
  }

  async function readGeometry() {
    const element = document.querySelector('#geometry');
    const compressed = Uint8Array.from(atob(element.textContent.trim()), char => char.charCodeAt(0));
    const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'));
    const data = await new Response(stream).arrayBuffer();
    element.remove();
    const header = new DataView(data);
    const vertices = header.getUint32(0, true);
    const indices = header.getUint32(4, true);
    const uvOffset = 8 + vertices * 6;
    const indexOffset = Math.ceil((uvOffset + vertices * 4) / 4) * 4;
    if (!vertices || !indices || indices % 3 || data.byteLength !== indexOffset + 4 * indices) {
      throw new Error('Invalid mesh data');
    }
    return [new Int16Array(data, 8, vertices * 3), new Uint16Array(data, uvOffset, vertices * 2),
      new Uint32Array(data, indexOffset, indices)];
  }

  function makeSurfacePicker(xyz, indices) {
    const unit = 1 / 32767;
    return (x, y) => {
      const { right, up, back } = basis();
      const pixelUnit = 2 * Math.tan(fov / 2) / scene.clientHeight;
      const dx = (x - scene.clientWidth / 2) * pixelUnit;
      const dy = (scene.clientHeight / 2 - y) * pixelUnit;
      const eye = camera.target.map((value, axis) => value + distance * (
        back[axis] + (parallel ? dx * right[axis] + dy * up[axis] : 0)
      ));
      const [rx, ry, rz] = back.map((value, axis) => -value + (parallel ? 0 : dx * right[axis] + dy * up[axis]));
      let nearest = Infinity;
      // Möller–Trumbore intersection against the same indexed triangles used by WebGL.
      for (let offset = 0; offset < indices.length; offset += 3) {
        const a = indices[offset] * 3, b = indices[offset + 1] * 3, c = indices[offset + 2] * 3;
        const ax = (xyz[b] - xyz[a]) * unit, ay = (xyz[b + 1] - xyz[a + 1]) * unit, az = (xyz[b + 2] - xyz[a + 2]) * unit;
        const bx = (xyz[c] - xyz[a]) * unit, by = (xyz[c + 1] - xyz[a + 1]) * unit, bz = (xyz[c + 2] - xyz[a + 2]) * unit;
        const px = ry * bz - rz * by, py = rz * bx - rx * bz, pz = rx * by - ry * bx;
        const det = ax * px + ay * py + az * pz;
        if (Math.abs(det) < 1e-12) continue;
        const inv = 1 / det;
        const tx = eye[0] - xyz[a] * unit, ty = eye[1] - xyz[a + 1] * unit, tz = eye[2] - xyz[a + 2] * unit;
        const u = (tx * px + ty * py + tz * pz) * inv;
        if (u < 0 || u > 1) continue;
        const qx = ty * az - tz * ay, qy = tz * ax - tx * az, qz = tx * ay - ty * ax;
        const v = (rx * qx + ry * qy + rz * qz) * inv;
        if (v < 0 || u + v > 1) continue;
        const t = (bx * qx + by * qy + bz * qz) * inv;
        if (t > 0.012 && t < nearest) nearest = t;
      }
      return Number.isFinite(nearest) ? [eye[0] + rx * nearest, eye[1] + ry * nearest, eye[2] + rz * nearest] : null;
    };
  }

  function readTexture() {
    return new Promise((resolve, reject) => {
      const element = document.querySelector('#texture');
      const picture = new Image();
      picture.onload = () => resolve(picture);
      picture.onerror = () => reject(new Error('The model texture could not be decoded'));
      picture.src = `data:image/jpeg;base64,${element.textContent.trim()}`;
      element.remove();
    });
  }

  function initRenderer(gl, [xyz, uv, indices], picture) {
    if (measureButton) pickPoint = makeSurfacePicker(xyz, indices);
    const program = makeProgram(gl);
    gl.useProgram(program);
    for (const [name, size, type, values] of [
      ['a_position', 3, gl.SHORT, xyz], ['a_uv', 2, gl.UNSIGNED_SHORT, uv],
    ]) {
      const attribute = gl.getAttribLocation(program, name);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, values, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(attribute);
      gl.vertexAttribPointer(attribute, size, type, true, 0, 0);
    }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    const textureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    let textureSource = picture;
    if (picture.width > textureSize) {
      textureSource = document.createElement('canvas');
      textureSource.width = textureSource.height = textureSize;
      textureSource.getContext('2d').drawImage(picture, 0, 0, textureSize, textureSize);
    }
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, textureSource);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.generateMipmap(gl.TEXTURE_2D);
    const anisotropy = gl.getExtension('EXT_texture_filter_anisotropic');
    if (anisotropy) {
      const value = Math.min(8, gl.getParameter(anisotropy.MAX_TEXTURE_MAX_ANISOTROPY_EXT));
      gl.texParameterf(gl.TEXTURE_2D, anisotropy.TEXTURE_MAX_ANISOTROPY_EXT, value);
    }
    gl.uniform1i(gl.getUniformLocation(program, 'u_texture'), 0);
    gl.enable(gl.DEPTH_TEST);
    const viewLocation = gl.getUniformLocation(program, 'u_view');
    const projectionLocation = gl.getUniformLocation(program, 'u_projection');
    const indexCount = indices.length;
    let pending = false;

    return () => {
      zoomValue.value = `${Math.round(camera.zoom * 100)}%`;
      zoomOut.disabled = camera.zoom <= zoomRange[0];
      zoomIn.disabled = camera.zoom >= zoomRange[1];
      if (pending) return;
      pending = true;
      requestAnimationFrame(() => {
        pending = false;
        const ratio = Math.min(window.devicePixelRatio || 1, 1.75);
        const width = Math.max(1, Math.round(scene.clientWidth * ratio));
        const height = Math.max(1, Math.round(scene.clientHeight * ratio));
        if (scene.width !== width || scene.height !== height) {
          scene.width = width;
          scene.height = height;
        }
        gl.viewport(0, 0, width, height);
        const { view, projection } = cameraMatrices(width / height);
        gl.uniformMatrix4fv(viewLocation, false, view);
        gl.uniformMatrix4fv(projectionLocation, false, projection);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.drawElements(gl.TRIANGLES, indexCount, gl.UNSIGNED_INT, 0);
        if (scaleBar) updateScale(height / ratio, width / ratio);
        if (dimensionsOpen || activeDimension) drawDimensions(view, width, height, ratio);
      });
    };
  }

  function updateScale(height, width) {
    const pixelsPerUnit = height / (2 * Math.tan(fov / 2) * distance * unitsPerCoordinate());
    const ideal = Math.min(138, width * 0.3) / pixelsPerUnit;
    const power = 10 ** Math.floor(Math.log10(ideal));
    const length = (ideal >= 5 * power ? 5 : ideal >= 2 * power ? 2 : 1) * power;
    scaleLine.style.width = `${(length * pixelsPerUnit).toFixed(2)}px`;
    const label = `≈ ${formatLength(length)}`;
    if (scaleLabel.textContent !== label) scaleLabel.textContent = label;
  }

  function drawDimensions(view, width, height, ratio) {
    const context = dimensionOverlay.getContext('2d');
    if (!context) return;
    if (dimensionOverlay.width !== width || dimensionOverlay.height !== height) {
      dimensionOverlay.width = width;
      dimensionOverlay.height = height;
    }
    const w = width / ratio, h = height / ratio;
    const project = ([x, y, z]) => {
      const depth = -(view[2] * x + view[6] * y + view[10] * z + view[14]);
      if (depth <= 0.012) return null;
      const scale = h / (2 * Math.tan(fov / 2) * (parallel ? distance : depth));
      return [w / 2 + scale * (view[0] * x + view[4] * y + view[8] * z + view[12]),
        h / 2 - scale * (view[1] * x + view[5] * y + view[9] * z + view[13])];
    };
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, w, h);
    context.font = '600 14px "Segoe UI", sans-serif';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    if (measuring) {
      const middle = [w / 2, h / 2];
      context.beginPath();
      context.moveTo(middle[0] - 7, middle[1]);
      context.lineTo(middle[0] + 7, middle[1]);
      context.moveTo(middle[0], middle[1] - 7);
      context.lineTo(middle[0], middle[1] + 7);
      dimensionStroke(context);
      for (const point of measurePoints) {
        const pixel = project(point);
        if (!pixel) continue;
        context.beginPath();
        context.arc(...pixel, 4, 0, Math.PI * 2);
        context.fillStyle = '#fedb94';
        context.fill();
        context.strokeStyle = '#25271f';
        context.lineWidth = 2;
        context.stroke();
      }
    }
    const hasSpan = measurePoints.length === 2;
    const edges = hasSpan ? [measurePoints] : activeDimension?.edges ?? [];
    if (!edges.length) return;
    const label = hasSpan ? measurementText() : guideLabel(activeDimension);
    const labelWidth = context.measureText(label).width + 16;
    for (const [start, end] of edges) {
      const a = project(start), b = project(end);
      if (!a || !b) continue;
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const length = Math.hypot(dx, dy);
      if (length < 8) continue;
      const normalX = dy / length, normalY = -dx / length;
      const offset = (point, amount) => [point[0] + normalX * amount, point[1] + normalY * amount];
      context.beginPath();
      context.moveTo(...offset(a, 3));
      context.lineTo(...offset(a, 22));
      context.moveTo(...offset(b, 3));
      context.lineTo(...offset(b, 22));
      context.moveTo(...offset(a, 17));
      context.lineTo(...offset(b, 17));
      dimensionStroke(context);
      const labelOffset = labelWidth + 24 > length ? 34 : 17;
      const [cx, cy] = offset([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], labelOffset);
      if (cx < 0 || cx > w || cy < 0 || cy > h) continue;
      const left = clamp(cx - labelWidth / 2, 4, w - labelWidth - 4);
      const top = clamp(cy - 11, 4, h - 26);
      context.fillStyle = '#29281f';
      context.fillRect(left, top, labelWidth, 22);
      context.fillStyle = '#ffebc3';
      context.fillText(label, left + labelWidth / 2, top + 11);
    }
  }

  function dimensionStroke(context) {
    context.lineWidth = 4;
    context.strokeStyle = '#25271f';
    context.stroke();
    context.lineWidth = 1.7;
    context.strokeStyle = '#fedb94';
    context.stroke();
  }

  function showStill(name) {
    const preset = document.querySelector(`[data-view="${name}"]`);
    const still = document.querySelector('#still');
    const image = preset.querySelector('img');
    still.src = image.dataset?.preview ?? image.src;
    still.alt = `${preset.querySelector('strong').textContent} at ${config.subject ?? 'Bhojeshwar Temple'}`;
    still.hidden = false;
    markView(name);
  }

  function fallback() {
    if (scaleBar && draw && dimensionsOpen) setDimensionsOpen(false);
    if (scaleBar) scaleBar.hidden = true;
    chooseDimension(null);
    if (frame.classList.contains('is-expanded')) setExpanded(false);
    viewport.dataset.state = 'fallback';
    scene.hidden = true;
    controls.hidden = true;
    status.hidden = false;
    status.textContent = 'Interactive 3D is unavailable in this browser.';
    document.querySelector('#help').textContent = 'Select a view to see a still image.';
    showStill('front');
  }

  for (const preset of presets) {
    preset.addEventListener('click', () => {
      if (viewport.dataset.state === 'ready') chooseView(preset.dataset.view);
      if (viewport.dataset.state === 'fallback') showStill(preset.dataset.view);
    });
  }
  scene.addEventListener('webglcontextlost', fallback);

  async function start() {
    const gl = scene.getContext('webgl', { alpha: true, antialias: true });
    if (!gl || !gl.getExtension('OES_element_index_uint')) throw new Error('WebGL indexed geometry unavailable');
    const [geometry, texture] = await Promise.all([readGeometry(), readTexture()]);
    draw = initRenderer(gl, geometry, texture);
    if (gl.getError() !== gl.NO_ERROR) throw new Error('Could not upload the 3D assets');
    viewport.dataset.state = 'ready';
    controls.hidden = false;
    status.hidden = true;
    if (scaleBar) scaleBar.hidden = false;
    wireControls();
    new ResizeObserver(draw).observe(viewport);
    draw();
  }

  start().catch(error => {
    console.error(error);
    fallback();
  });
})();
