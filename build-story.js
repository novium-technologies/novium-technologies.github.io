/* Novium landing page | Scroll story: a steel building goes up as the visitor scrolls.
   Static cards and a picture show without JavaScript, without WebGL, or with reduced motion.

   Open-source parts (all free for commercial use):
   - three.js r187 (MIT), trimmed to the parts this scene uses and bundled with esbuild.
   - GSAP 3.15 + ScrollTrigger (GSAP standard no-charge licence) for the scroll timeline.
   - Lenis 1.3 (MIT) for smooth scrolling.
   Lighting uses three.js's own procedural RoomEnvironment, and every texture is drawn in code,
   so no image or model files are downloaded. */
const THREE_URL = new URL('vendor/three-lite.min.js', import.meta.url).href;
const MOTION_URL = new URL('vendor/motion.min.js', import.meta.url).href;

const root = document.querySelector('.build-story');
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

function hasWebGL() {
  try {
    const c = document.createElement('canvas');
    return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl')));
  } catch (e) { return false; }
}

if (root && !reduceMotion.matches && hasWebGL()) {
  // Load the 3D and motion code only when the visitor gets close to the section.
  const io = new IntersectionObserver((entries) => {
    if (entries.some((e) => e.isIntersecting)) {
      io.disconnect();
      Promise.all([import(THREE_URL), import(MOTION_URL).catch(() => null)])
        .then(([THREE, motion]) => start(THREE, motion))
        .catch(() => {});
    }
  }, { rootMargin: '120% 0px' });
  io.observe(root);
}

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
// Catmull-Rom through evenly spaced key values
const spline = (keys, p) => {
  const n = keys.length - 1, x = clamp(p) * n, i = Math.min(n - 1, Math.floor(x)), t = x - i;
  const p0 = keys[Math.max(0, i - 1)], p1 = keys[i], p2 = keys[i + 1], p3 = keys[Math.min(n, i + 2)];
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t);
};

function start(THREE, motion) {
  const stage = root.querySelector('.build-stage');
  const canvas = root.querySelector('.build-canvas');
  const scene3d = root.querySelector('.build-scene');
  const steps = Array.from(root.querySelectorAll('.build-step'));
  const dots = Array.from(root.querySelectorAll('.build-rail i'));
  const header = document.querySelector('.site-header');
  const STEPS = steps.length;
  const small = window.matchMedia('(max-width: 900px)');
  const phone = small.matches;

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: !phone || window.devicePixelRatio < 2, alpha: true, powerPreference: 'high-performance' });
  } catch (e) { return; }
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  root.style.setProperty('--build-steps', STEPS);
  root.classList.add('is-live');

  /* ---------- Scene, light and environment ---------- */
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0xf3ecdf, 120, 330);
  const camera = new THREE.PerspectiveCamera(32, 1, 1, 700);

  // Soft studio reflections for the metal, generated in code (no download).
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new THREE.RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.42;
  pmrem.dispose();

  scene.add(new THREE.HemisphereLight(0xfff6e6, 0x9c8a70, 0.55));
  const sun = new THREE.DirectionalLight(0xffefd6, 3.3);
  sun.position.set(-62, 58, 30);
  sun.castShadow = true;
  sun.shadow.mapSize.set(phone ? 1024 : 2048, phone ? 1024 : 2048);
  Object.assign(sun.shadow.camera, { left: -48, right: 48, top: 42, bottom: -42, near: 10, far: 200 });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.04;
  sun.shadow.radius = 3;
  sun.shadow.camera.updateProjectionMatrix();
  scene.add(sun, sun.target);
  const rim = new THREE.DirectionalLight(0xdbe7f2, 0.55);
  rim.position.set(50, 24, -40);
  scene.add(rim);

  /* ---------- Building size (metres) ---------- */
  const BAYS = 8, BAY = 6, L = BAYS * BAY, SPAN = 20, HALF = SPAN / 2, EAVE = 7, RIDGE = 9;
  const X0 = -L / 2;
  const PITCH = Math.atan2(RIDGE - EAVE, HALF);
  const TAN = Math.tan(PITCH), COS = Math.cos(PITCH);
  const RAFTER = Math.hypot(HALF, RIDGE - EAVE);
  const roofY = (z) => EAVE + (HALF - Math.abs(z)) * TAN; // top of the rafter flange
  const COL_D = 0.6, RAF_D = 0.55, PURLIN = 0.2, SKIN = 0.23, GROUND = -0.32;

  /* ---------- Textures drawn in code ---------- */
  const canvasTex = (w, h, paint, repeat) => {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    paint(c.getContext('2d'), w, h);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat[0], repeat[1]); }
    return t;
  };
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const blotches = (g, w, h, n, colorsRGB, alpha, rMin, rMax) => {
    for (let i = 0; i < n; i++) {
      const x = rnd() * w, y = rnd() * h, r = rMin + rnd() * (rMax - rMin);
      const c = colorsRGB[(rnd() * colorsRGB.length) | 0];
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, `rgba(${c},${alpha})`); gr.addColorStop(1, `rgba(${c},0)`);
      g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2);
    }
  };
  const speckle = (g, w, h, n, colors, size) => {
    for (let i = 0; i < n; i++) {
      g.fillStyle = colors[(rnd() * colors.length) | 0];
      const s = size[0] + rnd() * (size[1] - size[0]);
      g.fillRect(rnd() * w, rnd() * h, s, s);
    }
  };
  // Site ground: fine sand and gravel (tiled), faded out into the page background by an alpha map
  const groundTex = canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = '#d6caaf'; g.fillRect(0, 0, w, h);
    blotches(g, w, h, 60, ['200,186,156', '226,216,194', '188,174,146'], 0.35, 20, 90);
    speckle(g, w, h, 30000, ['#c7b99c', '#e3d9c4', '#b9ab8e', '#cfc2a6', '#a89c84'], [1, 2]);
  }, [14, 14]);
  const groundFade = canvasTex(256, 256, (g, w, h) => {
    const fade = g.createRadialGradient(w / 2, h / 2, w * 0.18, w / 2, h / 2, w * 0.5);
    fade.addColorStop(0, '#fff'); fade.addColorStop(1, '#000');
    g.fillStyle = fade; g.fillRect(0, 0, w, h);
  });
  groundFade.colorSpace = THREE.NoColorSpace;
  // Power-floated concrete slab with saw-cut joints on the grid
  const slabTex = canvasTex(1024, 512, (g, w, h) => {
    g.fillStyle = '#cfcbc2'; g.fillRect(0, 0, w, h);
    blotches(g, w, h, 110, ['186,181,170', '220,216,207', '200,195,184'], 0.5, 15, 70);
    speckle(g, w, h, 9000, ['#bdb8ad', '#dad6cd', '#aaa69c'], [1, 2]);
    g.strokeStyle = 'rgba(120,116,108,.55)'; g.lineWidth = 2;
    for (let i = 1; i < 8; i++) { g.beginPath(); g.moveTo(i * w / 8, 0); g.lineTo(i * w / 8, h); g.stroke(); }
    for (let i = 1; i < 4; i++) { g.beginPath(); g.moveTo(0, i * h / 4); g.lineTo(w, i * h / 4); g.stroke(); }
  });
  const asphaltTex = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#6a6a66'; g.fillRect(0, 0, w, h);
    speckle(g, w, h, 5000, ['#5a5a57', '#7c7b76', '#4f4f4c', '#868580'], [1, 2]);
    g.fillStyle = 'rgba(238,232,214,.8)'; g.fillRect(w / 2 - 2, 0, 4, h * 0.55);
  }, [1, 14]);
  const corrugTex = (base, line) => canvasTex(128, 32, (g, w, h) => {
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 8) { g.fillStyle = line; g.fillRect(x, 0, 3, h); }
  }, [6, 1]);
  const slatTex = canvasTex(256, 32, (g, w, h) => {
    g.fillStyle = '#b3babc'; g.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 8) { g.fillStyle = '#8e9699'; g.fillRect(x, 0, 2, h); g.fillStyle = '#ccd2d3'; g.fillRect(x + 2, 0, 1, h); }
  });

  /* ---------- Materials ---------- */
  const std = (o) => new THREE.MeshStandardMaterial(o);
  const M = {
    frame: std({ color: 0x2b5f86, roughness: 0.42, metalness: 0.45 }),
    galv: std({ color: 0xb4b9bb, roughness: 0.32, metalness: 0.85 }),
    plate: std({ color: 0x24506f, roughness: 0.5, metalness: 0.5 }),
    rod: std({ color: 0x5a636a, roughness: 0.45, metalness: 0.8 }),
    wall: std({ color: 0xe2dac6, roughness: 0.45, metalness: 0.3, side: THREE.DoubleSide }),
    roof: std({ color: 0x2b5c46, roughness: 0.38, metalness: 0.4, side: THREE.DoubleSide }),
    skylight: std({ color: 0xc8d2c3, roughness: 0.3, metalness: 0, transparent: true, opacity: 0.75, side: THREE.DoubleSide }),
    trim: std({ color: 0x214c39, roughness: 0.4, metalness: 0.4 }),
    shutter: std({ map: slatTex, roughness: 0.35, metalness: 0.7 }),
    door: std({ color: 0x3f6e58, roughness: 0.45, metalness: 0.3 }),
    slab: std({ map: slabTex, roughness: 0.9, metalness: 0 }),
    slabEdge: std({ color: 0xbcb7ac, roughness: 0.95 }),
    grout: std({ color: 0xa9a499, roughness: 0.95 }),
    ground: std({ map: groundTex, alphaMap: groundFade, transparent: true, roughness: 1, metalness: 0, depthWrite: false }),
    asphalt: std({ map: asphaltTex, roughness: 0.95 }),
    timber: std({ color: 0x9a7650, roughness: 0.9 }),
    crane: std({ color: 0xe7aa16, roughness: 0.45, metalness: 0.3 }),
    dark: std({ color: 0x2c3033, roughness: 0.6, metalness: 0.3 }),
    tyre: std({ color: 0x1d1f20, roughness: 0.9 }),
    glass: std({ color: 0x3b4d58, roughness: 0.1, metalness: 0.6 }),
    cable: std({ color: 0x2a2a2a, roughness: 0.6, metalness: 0.6 }),
    cabinA: std({ map: corrugTex('#e8e4da', '#d3cec2'), roughness: 0.6, metalness: 0.3 }),
    cabinB: std({ map: corrugTex('#5f8574', '#4f7363'), roughness: 0.6, metalness: 0.3 }),
    cone: std({ color: 0xe0642a, roughness: 0.6 }),
  };

  /* ---------- Geometry helpers ---------- */
  const shapeFrom = (pts) => { const s = new THREE.Shape(); pts.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y))); return s; };
  // I-section: x across the flanges, y across the depth (top edge at yTop)
  const iShape = (d, bf, tf, tw, yTop = d / 2) => {
    const b = yTop - d, h = bf / 2, w = tw / 2;
    return shapeFrom([[-h, b], [h, b], [h, b + tf], [w, b + tf], [w, yTop - tf], [h, yTop - tf], [h, yTop], [-h, yTop], [-h, yTop - tf], [-w, yTop - tf], [-w, b + tf], [-h, b + tf]]);
  };
  // Cold-formed Z section, depth along y from 0 up
  const zShape = (d, f, t) => shapeFrom([[-f, 0], [t / 2, 0], [t / 2, d - t], [f, d - t], [f, d], [-t / 2, d], [-t / 2, t], [-f, t]]);
  const extrude = (shape, len) => new THREE.ExtrudeGeometry(shape, { depth: len, bevelEnabled: false, steps: 1, curveSegments: 1 });
  const mesh = (geo, mat, cast = true, receive = false) => { const m = new THREE.Mesh(geo, mat); m.castShadow = cast; m.receiveShadow = receive; return m; };
  const box = (w, h, d, mat, x = 0, y = 0, z = 0, cast = true) => { const m = mesh(new THREE.BoxGeometry(w, h, d), mat, cast, true); m.position.set(x, y, z); return m; };
  const rodGeo = new THREE.CylinderGeometry(0.035, 0.035, 1, 6).translate(0, 0.5, 0);
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const UP = V(0, 1, 0);
  const rod = (a, b) => {
    const dir = new THREE.Vector3().subVectors(b, a); const m = mesh(rodGeo, M.rod);
    m.position.copy(a); m.scale.y = dir.length();
    m.quaternion.setFromUnitVectors(UP, dir.normalize());
    return m;
  };

  // Trapezoidal profiled sheet. Local x runs across the sheet (0..width), y up the sheet,
  // ribs stand out along +z (or -z when out = -1). bottom(u) and top(u) give the sheet edges.
  const RIB = [[0, 0], [0.085, 0], [0.11, 1], [0.15, 1], [0.175, 0], [0.25, 0]];
  const sheetGeo = (width, bottom, top, out = 1, ribH = 0.035) => {
    const pos = [], nor = [], pts = [];
    for (let u0 = 0; u0 < width - 1e-6; u0 += 0.25) RIB.forEach(([du, r], i) => { if (i || u0 === 0) pts.push([Math.min(width, u0 + du), r * ribH * out]); });
    for (let i = 0; i < pts.length - 1; i++) {
      const [ua, za] = pts[i], [ub, zb] = pts[i + 1];
      if (ub - ua < 1e-6) continue;
      const ba = bottom(ua), bb = bottom(ub), ta = top(ua), tb = top(ub);
      if (ta - ba < 0.01 && tb - bb < 0.01) continue;
      const dx = ub - ua, dz = zb - za, len = Math.hypot(dx, dz);
      const nx = -dz / len, nz = dx / len;
      pos.push(ua, ba, za, ub, bb, zb, ub, tb, zb, ua, ba, za, ub, tb, zb, ua, ta, za);
      for (let k = 0; k < 6; k++) nor.push(nx, 0, nz);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    return g;
  };

  /* ---------- Animated pieces ---------- */
  // Each piece fades in and settles from an offset: lowered by the crane, or slid into place.
  const pieces = [];
  const piece = (obj, t0, t1, opts = {}) => {
    const p = { obj, t0, t1, from: opts.from || { y: 4 }, rot: opts.rot || null, out: opts.out || null, lift: opts.lift || null, base: obj.position.clone(), baseRot: obj.rotation.clone(), mats: [], meshes: [] };
    obj.traverse((m) => {
      if (!m.isMesh) return;
      m.material = m.material.clone();
      p.mats.push({ m: m.material, o: m.material.opacity, tr: m.material.transparent });
      p.meshes.push({ m, cast: m.castShadow });
    });
    pieces.push(p);
    return p;
  };
  const setFade = (p, a) => {
    if (p.alpha === a) return;
    p.alpha = a;
    for (const s of p.mats) {
      const tr = s.tr || a < 0.999;
      if (s.m.transparent !== tr) { s.m.transparent = tr; s.m.needsUpdate = true; }
      s.m.opacity = s.o * a;
      s.m.depthWrite = a > 0.6;
    }
    for (const s of p.meshes) s.m.castShadow = s.cast && a > 0.5;
  };
  let activeLift = null;
  const applyPieces = (prog) => {
    activeLift = null;
    for (const p of pieces) {
      const t = clamp((prog - p.t0) / (p.t1 - p.t0));
      let a = clamp(t / 0.3);
      if (p.out) a *= 1 - clamp((prog - p.out[0]) / (p.out[1] - p.out[0]));
      p.obj.visible = a > 0.002;
      if (!p.obj.visible) continue;
      const k = 1 - easeOut(t);
      p.obj.position.set(p.base.x + (p.from.x || 0) * k, p.base.y + (p.from.y || 0) * k, p.base.z + (p.from.z || 0) * k);
      if (p.rot) p.obj.rotation.set(p.baseRot.x + (p.rot.x || 0) * k, p.baseRot.y + (p.rot.y || 0) * k, p.baseRot.z + (p.rot.z || 0) * k);
      setFade(p, a);
      if (p.lift && t > 0 && t < 1 && (!activeLift || p.t0 > activeLift.t0)) activeLift = p;
    }
  };

  // Story timeline: four stages of 0.25 each. S(stage, a, b) maps stage-local 0..1 to the whole story.
  const S = (i, a, b) => [(i + a) / STEPS, (i + b) / STEPS];
  const world = new THREE.Group();
  scene.add(world);

  /* ---------- Site ---------- */
  const ground = mesh(new THREE.PlaneGeometry(300, 300), M.ground, false, true);
  ground.rotation.x = -Math.PI / 2; ground.position.y = GROUND;
  world.add(ground);
  const slab = new THREE.Mesh(new THREE.BoxGeometry(L + 1.6, 0.34, SPAN + 1.6), [M.slabEdge, M.slabEdge, M.slab, M.slabEdge, M.slabEdge, M.slabEdge]);
  slab.position.y = -0.17; slab.receiveShadow = true;
  world.add(slab);
  // Soft contact shade around the slab, so the building sits on the ground
  const shadeTex = canvasTex(256, 128, (g, w, h) => {
    const gr = g.createRadialGradient(w / 2, h / 2, 10, w / 2, h / 2, w / 2);
    gr.addColorStop(0, 'rgba(70,60,40,.28)'); gr.addColorStop(0.55, 'rgba(70,60,40,.16)'); gr.addColorStop(1, 'rgba(70,60,40,0)');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
  });
  const shade = mesh(new THREE.PlaneGeometry(L + 22, SPAN + 22), std({ map: shadeTex, transparent: true, depthWrite: false, roughness: 1 }), false, false);
  shade.rotation.x = -Math.PI / 2; shade.position.y = GROUND + 0.01; shade.renderOrder = 1;
  world.add(shade);
  // Concrete apron at the door and the site road out to the gate
  world.add(box(9, 0.2, 12, M.slabEdge, L / 2 + 0.8 + 4.5, -0.22, 0, false));
  const road = mesh(new THREE.PlaneGeometry(9, 140), M.asphalt, false, true);
  road.rotation.set(-Math.PI / 2, 0, Math.PI / 2); road.position.set(L / 2 + 9.8 + 70, GROUND + 0.02, 0);
  world.add(road);

  // Base plates, grout pads and anchor bolts, ready before the steel arrives
  const colXs = []; for (let f = 0; f <= BAYS; f++) colXs.push(X0 + f * BAY);
  const basePoints = [];
  colXs.forEach((x) => [-1, 1].forEach((s) => basePoints.push([x, s * (HALF - COL_D / 2)])));
  [X0, X0 + L].forEach((x) => [-5, 5].forEach((z) => basePoints.push([x, z])));
  const dummy = new THREE.Object3D();
  const plates = new THREE.InstancedMesh(new THREE.BoxGeometry(0.46, 0.04, 0.78), M.plate, basePoints.length);
  const pads = new THREE.InstancedMesh(new THREE.BoxGeometry(0.62, 0.03, 0.94), M.grout, basePoints.length);
  const bolts = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.035, 0.035, 0.12, 6), M.rod, basePoints.length * 4);
  basePoints.forEach(([x, z], i) => {
    dummy.position.set(x, 0.035, z); dummy.updateMatrix(); plates.setMatrixAt(i, dummy.matrix);
    dummy.position.set(x, 0.015, z); dummy.updateMatrix(); pads.setMatrixAt(i, dummy.matrix);
    [[-0.15, -0.3], [0.15, -0.3], [-0.15, 0.3], [0.15, 0.3]].forEach(([dx, dz], j) => { dummy.position.set(x + dx, 0.08, z + dz); dummy.updateMatrix(); bolts.setMatrixAt(i * 4 + j, dummy.matrix); });
  });
  [plates, pads, bolts].forEach((m) => { m.receiveShadow = true; m.castShadow = m !== pads; world.add(m); });

  /* ---------- Stage 1: primary frames ---------- */
  const colGeo = extrude(iShape(COL_D, 0.28, 0.022, 0.012), EAVE - 0.05).rotateX(-Math.PI / 2);
  const rafGeo = extrude(iShape(RAF_D, 0.25, 0.02, 0.01, 0), RAFTER + 0.02);
  const haunchGeo = extrude(shapeFrom([[0, 0], [1.9, 0], [0, -0.42]]), 0.012).translate(0, 0, -0.006).rotateY(-Math.PI / 2);
  const kneePlate = new THREE.BoxGeometry(0.3, 1.05, 0.04);
  const apexPlate = new THREE.BoxGeometry(0.28, 0.75, 0.06);
  for (let f = 0; f <= BAYS; f++) {
    const x = colXs[f];
    const [a, b] = S(0, 0.03 + f * 0.078, 0.03 + f * 0.078 + 0.2);
    const cols = new THREE.Group();
    for (const s of [-1, 1]) {
      const c = mesh(colGeo, M.frame); c.position.set(0, 0.055, s * (HALF - COL_D / 2));
      cols.add(c);
    }
    if (f === 0 || f === BAYS) {
      for (const z of [-5, 5]) {
        const h = roofY(z) - RAF_D / COS - 0.06;
        const w = mesh(extrude(iShape(0.4, 0.2, 0.016, 0.01), h).rotateX(-Math.PI / 2).rotateY(Math.PI / 2), M.frame);
        w.position.set(0, 0.055, z); cols.add(w);
      }
    }
    cols.position.x = x;
    world.add(cols);
    piece(cols, a, b, { from: { y: 6 } });

    // Rafters, haunches and connection plates are lifted as one assembly
    const raf = new THREE.Group();
    for (const s of [-1, 1]) {
      const r = new THREE.Group();
      r.rotation.order = 'YXZ';
      r.rotation.set(-PITCH, s > 0 ? Math.PI : 0, 0);
      r.position.set(0, EAVE, s * HALF);
      r.add(mesh(rafGeo, M.frame));
      const h = mesh(haunchGeo, M.frame); h.position.set(0, -RAF_D + 0.01, 0.35); r.add(h);
      const kp = mesh(kneePlate, M.plate); kp.position.set(0, -0.45, COL_D + 0.02); r.add(kp);
      raf.add(r);
    }
    const ap = mesh(apexPlate, M.plate); ap.position.set(0, RIDGE - 0.35, 0); raf.add(ap);
    raf.position.x = x;
    world.add(raf);
    piece(raf, a + 0.035, b + 0.035, { from: { y: 9 }, rot: { y: 0.35 }, lift: { y: RIDGE + 0.2 } });
  }

  // Steel stock on site: beams on timber bearers, used up as the frames go up
  const stockBeam = extrude(iShape(0.45, 0.22, 0.02, 0.012), 9).rotateY(Math.PI / 2).translate(-4.5, 0, 0);
  for (let i = 0; i < 9; i++) {
    const row = i < 4 ? 0 : i < 7 ? 1 : 2, col = i < 4 ? i : i < 7 ? i - 4 : i - 7;
    const m = mesh(stockBeam, M.frame); m.rotation.x = Math.PI / 2;
    const g = new THREE.Group(); g.add(m);
    g.position.set(-16, -0.055 + row * 0.225, 15.2 + col * 0.5 + row * 0.25);
    world.add(g);
    piece(g, -1, -0.5, { from: { y: 0 }, out: [0.02 + (8 - i) * 0.024, 0.04 + (8 - i) * 0.024] });
  }
  const bearers = (x, z, len, out) => {
    const g = new THREE.Group();
    for (const dx of [-3, 3]) g.add(box(0.15, 0.15, len, M.timber, x + dx, -0.24, z));
    world.add(g);
    piece(g, -1, -0.5, { from: { y: 0 }, out });
  };
  bearers(-16, 16.1, 2.6, [0.22, 0.24]);

  /* ---------- Stage 2: purlins, girts, bracing ---------- */
  const PLEN = L + 0.75;
  const purlinGeo = extrude(zShape(PURLIN, 0.07, 0.01), PLEN).rotateY(Math.PI / 2).translate(-PLEN / 2, 0, 0);
  [0.25, 1.85, 3.45, 5.05, 6.65, 8.25, 9.7].forEach((s, i) => {
    for (const side of [-1, 1]) {
      const z = side * (HALF - s * COS);
      const m = mesh(purlinGeo, M.galv);
      m.position.set(0, roofY(z) - 0.005, z);
      m.rotation.x = side > 0 ? PITCH : -PITCH;
      world.add(m);
      const d = 0.02 + i * 0.055 + (side > 0 ? 0.025 : 0);
      piece(m, ...S(1, d, d + 0.18), { from: { y: 5 }, lift: { y: 0.3 } });
    }
  });
  const girtSeg = (z0, z1) => { const len = z1 - z0; return extrude(zShape(0.2, 0.07, 0.01), len).translate(0, 0, z0); };
  [1.5, 3.3, 5.1, 6.75].forEach((h, i) => {
    for (const side of [-1, 1]) {
      const m = mesh(purlinGeo, M.galv);
      m.rotation.x = side * Math.PI / 2;
      m.position.set(0, h, side * HALF);
      world.add(m);
      piece(m, ...S(1, 0.36 + i * 0.05, 0.56 + i * 0.05), { from: { z: side * 3, y: 1.5 } });
    }
    if (h > EAVE - 0.4) return;
    for (const end of [-1, 1]) {
      // the front gable leaves the roller shutter opening clear
      const segs = end > 0 && h < 5.4 ? [[-HALF - 0.05, -3.2], [3.2, HALF + 0.05]] : [[-HALF - 0.05, HALF + 0.05]];
      const g = new THREE.Group();
      segs.forEach(([z0, z1]) => { const m = mesh(girtSeg(z0, z1), M.galv); m.rotation.z = -end * Math.PI / 2; g.add(m); });
      g.position.set(end * (L / 2 + 0.14), h, 0);
      world.add(g);
      piece(g, ...S(1, 0.46 + i * 0.05, 0.66 + i * 0.05), { from: { x: end * 3, y: 1.5 } });
    }
  });
  // Rod bracing in the end bays: side walls and roof
  [0, BAYS - 1].forEach((bay, k) => {
    const x0 = colXs[bay] + 0.15, x1 = colXs[bay + 1] - 0.15;
    for (const side of [-1, 1]) {
      const z = side * (HALF - COL_D / 2);
      const g = new THREE.Group();
      g.add(rod(V(x0, 0.4, z), V(x1, EAVE - 0.8, z)), rod(V(x1, 0.4, z), V(x0, EAVE - 0.8, z)));
      const zr = side * HALF * 0.97, y0 = roofY(zr) - 0.32, y1 = roofY(0) - 0.32;
      g.add(rod(V(x0, y0, zr), V(x1, y1, 0)), rod(V(x1, y0, zr), V(x0, y1, 0)));
      world.add(g);
      const d = 0.62 + k * 0.08 + (side > 0 ? 0.04 : 0);
      piece(g, ...S(1, d, d + 0.23), { from: { y: 2.5 } });
    }
  });
  // Eave struts along the top of each wall
  for (const side of [-1, 1]) {
    const m = box(PLEN, 0.2, 0.16, M.galv, 0, EAVE + 0.05, side * (HALF + 0.05));
    world.add(m);
    piece(m, ...S(1, 0.3, 0.5), { from: { y: 4 } });
  }
  // Purlin bundle on timber bearers, used up during stage 2
  for (let i = 0; i < 6; i++) {
    const g = new THREE.Group();
    g.add(mesh(new THREE.BoxGeometry(8, 0.2, 0.32), M.galv));
    g.position.set(14, -0.065 + Math.floor(i / 3) * 0.21, 15 + (i % 3) * 0.36);
    world.add(g);
    piece(g, -1, -0.5, { from: { y: 0 }, out: S(1, 0.05 + (5 - i) * 0.1, 0.12 + (5 - i) * 0.1) });
  }
  bearers(14, 15.4, 1.4, S(1, 0.62, 0.68));

  /* ---------- Stage 3: wall cladding ---------- */
  const WALL_TOP = EAVE + 0.16;
  for (let bay = 0; bay < BAYS; bay++) {
    for (const side of [-1, 1]) {
      const ext0 = bay === 0 ? 0.38 : 0, ext1 = bay === BAYS - 1 ? 0.38 : 0;
      const m = mesh(sheetGeo(BAY + ext0 + ext1, () => 0.02, () => WALL_TOP, side), M.wall, true, true);
      m.position.set(X0 + bay * BAY - ext0, 0, side * (HALF + SKIN));
      world.add(m);
      const order = side > 0 ? bay : BAYS - 1 - bay;
      const d = 0.03 + order * 0.07 + (side < 0 ? 0.035 : 0);
      piece(m, ...S(2, d, d + 0.17), { from: { y: 3.5, z: side * 1.2 } });
    }
  }
  // Gable ends; the front one has a roller shutter opening and a door
  const DOOR_W = 6, DOOR_H = 5.2, PD = [5.2, 6.3, 2.3];
  const GW = SPAN + 2 * SKIN;
  for (const end of [-1, 1]) {
    const zAt = (u) => u - GW / 2;
    const front = end > 0;
    const bottom = (u) => {
      const z = zAt(u);
      if (front && Math.abs(z) < DOOR_W / 2) return DOOR_H;
      if (front && z > PD[0] && z < PD[1]) return PD[2];
      return 0.02;
    };
    const top = (u) => roofY(Math.min(HALF, Math.abs(zAt(u)))) + 0.16;
    const m = mesh(sheetGeo(GW, bottom, top, -end), M.wall, true, true);
    m.rotation.y = -Math.PI / 2;
    m.position.set(end * (L / 2 + 0.38), 0, -GW / 2);
    world.add(m);
    piece(m, ...S(2, front ? 0.62 : 0.5, front ? 0.86 : 0.74), { from: { x: end * 1.5, y: 3 } });
  }
  // Corner flashings
  for (const ex of [-1, 1]) for (const ez of [-1, 1]) {
    const m = box(0.16, WALL_TOP, 0.16, M.trim, ex * (L / 2 + 0.4), WALL_TOP / 2, ez * (HALF + SKIN + 0.03));
    world.add(m);
    piece(m, ...S(2, 0.82, 0.96), { from: { y: 2 } });
  }
  // Sheet pallets on site, used up during cladding and roofing
  [M.wall, M.wall, M.roof, M.roof].forEach((mat, i) => {
    const g = new THREE.Group();
    g.add(box(6.2, 0.14, 1.1, M.timber, 0, -0.25, 0));
    for (let k = 0; k < 5; k++) {
      const s = mesh(sheetGeo(1.0, () => 0, () => 6, 1, 0.03), mat);
      s.rotation.set(-Math.PI / 2, 0, -Math.PI / 2);
      s.position.set(-3, -0.15 + k * 0.05, -0.5);
      g.add(s);
    }
    g.position.set(31 + (i % 2) * 0.1, 0, -14 + i * 1.5);
    world.add(g);
    const out = i < 2 ? S(2, 0.25 + i * 0.3, 0.32 + i * 0.3) : S(3, 0.15 + (i - 2) * 0.3, 0.22 + (i - 2) * 0.3);
    piece(g, -1, -0.5, { from: { y: 0 }, out });
  });

  /* ---------- Stage 4: roof, trims, doors ---------- */
  const OVER_EAVE = 0.45, OVER_GABLE = 0.55;
  const roofLen = RAFTER + (SKIN + OVER_EAVE) / COS + 0.05;
  const eaveY = (side) => roofY(side * HALF) - (SKIN + OVER_EAVE) * TAN + PURLIN;
  for (let bay = 0; bay < BAYS; bay++) {
    for (const side of [-1, 1]) {
      const ext0 = bay === 0 ? OVER_GABLE : 0, ext1 = bay === BAYS - 1 ? OVER_GABLE : 0;
      const w = BAY + ext0 + ext1;
      const holder = new THREE.Group();
      holder.add(mesh(sheetGeo(w, () => 0, () => roofLen, side), M.roof, true, true));
      if (bay % 2 === 1) {
        const sk = mesh(sheetGeo(1.0, () => 2.2, () => roofLen - 1.4, side, 0.04), M.skylight, false);
        sk.position.set(w / 2 - 0.5, 0, side * 0.004);
        holder.add(sk);
      }
      holder.rotation.x = side > 0 ? PITCH - Math.PI / 2 : Math.PI / 2 - PITCH;
      holder.position.set(X0 + bay * BAY - ext0, eaveY(side) + 0.01, side * (HALF + SKIN + OVER_EAVE));
      world.add(holder);
      const order = side > 0 ? bay : BAYS - 1 - bay;
      const d = 0.02 + order * 0.055 + (side < 0 ? 0.03 : 0);
      piece(holder, ...S(3, d, d + 0.18), { from: { y: 4, z: side * 2.5 } });
    }
  }
  // Ridge cap, gutters, downpipes and gable trims
  const RL = L + 2 * OVER_GABLE + 0.1;
  const ridge = new THREE.Group();
  for (const side of [-1, 1]) {
    const cap = box(RL, 0.04, 0.42, M.trim);
    cap.rotation.x = side * PITCH; cap.position.set(0, RIDGE + PURLIN + 0.09, side * 0.19);
    ridge.add(cap);
  }
  world.add(ridge);
  piece(ridge, ...S(3, 0.6, 0.75), { from: { y: 2.5 } });
  const trims = new THREE.Group();
  for (const side of [-1, 1]) {
    trims.add(box(RL, 0.2, 0.22, M.trim, 0, eaveY(side) - 0.12, side * (HALF + SKIN + OVER_EAVE + 0.1)));
    for (const x of [X0 + 3, 0, -X0 - 3]) trims.add(box(0.12, WALL_TOP - 0.2, 0.12, M.trim, x, (WALL_TOP - 0.2) / 2, side * (HALF + SKIN + 0.12)));
  }
  for (const end of [-1, 1]) for (const side of [-1, 1]) {
    const t = box(0.1, 0.24, roofLen, M.trim); t.position.z = roofLen / 2;
    const g = new THREE.Group(); g.add(t);
    g.rotation.order = 'YXZ'; g.rotation.set(-PITCH, side > 0 ? Math.PI : 0, 0);
    g.position.set(end * (L / 2 + OVER_GABLE + 0.05), eaveY(side) + 0.05, side * (HALF + SKIN + OVER_EAVE));
    trims.add(g);
  }
  world.add(trims);
  piece(trims, ...S(3, 0.66, 0.82), { from: { y: 2 } });
  // Roller shutter with its box and guides, and a personnel door
  const door = new THREE.Group();
  const shutter = box(DOOR_W - 0.1, DOOR_H - 0.1, 0.06, M.shutter, 0, (DOOR_H - 0.1) / 2 + 0.02, 0);
  shutter.rotation.y = Math.PI / 2;
  door.add(shutter);
  door.add(box(0.5, 0.5, DOOR_W + 0.3, M.trim, 0.12, DOOR_H + 0.15, 0));
  for (const s of [-1, 1]) door.add(box(0.14, DOOR_H, 0.14, M.trim, 0.05, DOOR_H / 2, s * (DOOR_W / 2 + 0.06)));
  door.add(box(0.08, PD[2], PD[1] - PD[0], M.door, 0, PD[2] / 2 + 0.02, (PD[0] + PD[1]) / 2));
  door.add(box(0.1, 0.12, PD[1] - PD[0] + 0.2, M.trim, 0.03, PD[2] + 0.06, (PD[0] + PD[1]) / 2));
  door.position.set(L / 2 + 0.42, 0, 0);
  world.add(door);
  piece(door, ...S(3, 0.72, 0.9), { from: { y: 3 } });

  // Site cabins and cones: context that stays
  const cabin = (mat, x, z, ry) => {
    const g = new THREE.Group();
    g.add(box(6.06, 2.59, 2.44, mat, 0, 1.3, 0));
    g.add(box(0.9, 2.0, 0.05, M.dark, 1.5, 1.05, 1.24, false));
    g.add(box(1.2, 0.9, 0.05, M.glass, -1.2, 1.55, 1.24, false));
    g.position.set(x, GROUND, z); g.rotation.y = ry;
    world.add(g);
  };
  cabin(M.cabinA, -36, 16, 0.08);
  cabin(M.cabinB, -36.4, 19.6, 0.08);
  const coneGeo = new THREE.CylinderGeometry(0.04, 0.2, 0.7, 10).translate(0, 0.35, 0);
  [[35.5, 5.2], [35.5, -5.2], [41, 5.2], [41, -5.2]].forEach(([x, z]) => { const c = mesh(coneGeo, M.cone); c.position.set(x, GROUND, z); world.add(c); });

  /* ---------- Mobile crane ---------- */
  const crane = new THREE.Group();
  crane.add(box(11.5, 0.55, 2.3, M.dark, 0, 1.0, 0));
  crane.add(box(10.2, 0.9, 2.55, M.crane, -0.4, 1.7, 0));
  crane.add(box(1.7, 1.6, 2.5, M.crane, 4.9, 2.55, 0));
  crane.add(box(0.05, 0.9, 2.2, M.glass, 5.76, 2.75, 0, false));
  const wheelGeo = new THREE.CylinderGeometry(0.62, 0.62, 0.5, 16).rotateX(Math.PI / 2);
  for (const x of [-4.2, -2.8, 1.8, 3.2]) for (const s of [-1, 1]) { const w = mesh(wheelGeo, M.tyre); w.position.set(x, 0.62, s * 1.05); crane.add(w); }
  for (const x of [-4.8, 4.0]) for (const s of [-1, 1]) {
    crane.add(box(0.35, 0.3, 2.6, M.crane, x, 1.0, s * 2.4));
    crane.add(box(0.7, 0.08, 0.7, M.dark, x, 0.04, s * 3.6));
    crane.add(box(0.2, 0.9, 0.2, M.dark, x, 0.5, s * 3.6));
  }
  const upper = new THREE.Group();
  upper.position.set(-1.6, 2.15, 0);
  upper.add(mesh(new THREE.CylinderGeometry(1.25, 1.25, 0.3, 24).translate(0, 0.15, 0), M.dark));
  upper.add(box(4.2, 1.3, 2.3, M.crane, -0.6, 0.95, 0));
  upper.add(box(1.4, 1.5, 2.4, M.dark, -2.9, 1.05, 0));
  upper.add(box(1.4, 1.5, 0.9, M.crane, 1.2, 1.15, -1.25));
  upper.add(box(0.05, 0.9, 0.8, M.glass, 1.92, 1.3, -1.25, false));
  const boom = new THREE.Group();
  boom.position.set(0.6, 1.55, 0.25);
  const sec = [[1.0, 0.95], [0.82, 0.78], [0.66, 0.62], [0.5, 0.48]].map(([h, w]) => {
    const g = new THREE.Group(); g.add(box(11, h, w, M.crane, 5.5, 0, 0)); boom.add(g); return g;
  });
  const tip = new THREE.Group(); boom.add(tip);
  tip.add(box(0.9, 0.7, 0.6, M.dark, 0.2, 0, 0));
  upper.add(boom);
  const ramG = new THREE.Group(); ramG.add(box(4.0, 0.3, 0.3, M.galv, 2.0, 0, 0)); ramG.position.set(0.6, 0.6, 0.25); upper.add(ramG);
  crane.add(upper);
  const CRANE_HOME = V(-15, GROUND, 19.5);
  crane.position.copy(CRANE_HOME);
  world.add(crane);
  const craneOut = S(2, 0.1, 0.34);
  const craneP = piece(crane, -1, -0.5, { from: { y: 0 }, out: craneOut });
  // Hook block and cable hang from the boom tip (kept in the scene, not the crane, so they stay vertical)
  const hookMats = [M.crane.clone(), M.dark.clone(), M.cable.clone()];
  const cable = mesh(new THREE.CylinderGeometry(0.04, 0.04, 1, 5).translate(0, -0.5, 0), hookMats[2], false);
  const hook = new THREE.Group();
  hook.add(box(0.5, 0.7, 0.35, hookMats[0]), box(0.12, 0.5, 0.12, hookMats[1], 0, -0.55, 0));
  scene.add(cable, hook);

  const tmpV = V(0, 0, 0), pivot = V(0, 0, 0), hookAt = V(colXs[0], RIDGE + 7, 0), aim = V(0, 0, 0);
  const updateCrane = (prog) => {
    // Drive off down the road once the steel is up
    const leave = easeInOut(clamp((prog - craneOut[0]) / (craneOut[1] - craneOut[0])));
    // follows the frames along the building, then waits for the purlins
    const follow = easeInOut(clamp((prog - 0.02) / 0.22));
    crane.position.set(CRANE_HOME.x + follow * 26 + leave * 60, GROUND, CRANE_HOME.z);
    const alpha = craneP.alpha ?? 1;
    cable.visible = hook.visible = crane.visible;
    if (!crane.visible) return;
    hookMats.forEach((m) => { const tr = alpha < 0.999; if (m.transparent !== tr) { m.transparent = tr; m.needsUpdate = true; } m.opacity = alpha; });
    // Hook target: the piece being lifted; otherwise hang where the last lift ended
    if (activeLift) {
      activeLift.obj.getWorldPosition(tmpV);
      hookAt.set(tmpV.x, tmpV.y + activeLift.lift.y + 0.45, tmpV.z);
    }
    aim.copy(hookAt);
    if (leave > 0) aim.lerp(tmpV.set(crane.position.x + 9, 9, crane.position.z), Math.min(1, leave * 3));
    // Slew the upper body, then luff and telescope the boom to put the tip above the hook
    crane.updateMatrixWorld(true);
    upper.getWorldPosition(pivot);
    const dx = aim.x - pivot.x, dz = aim.z - pivot.z;
    upper.rotation.y = Math.atan2(-dz, dx);
    const horiz = Math.max(1, Math.hypot(dx, dz) - 0.6);
    const tipY = aim.y + 4.5 - (pivot.y + 1.55);
    const len = clamp(Math.hypot(horiz, tipY), 11.5, 41);
    boom.rotation.z = Math.atan2(tipY, horiz);
    const ext = (len - 11) / 3;
    sec.forEach((g, i) => { g.position.x = i * ext; });
    tip.position.x = 11 + 3 * ext;
    ramG.rotation.z = boom.rotation.z * 1.15;
    tip.updateMatrixWorld(true);
    tip.getWorldPosition(tmpV);
    const hookY = Math.min(aim.y, tmpV.y - 1.2);
    hook.position.set(tmpV.x, hookY, tmpV.z);
    cable.position.copy(tmpV);
    cable.scale.y = Math.max(0.1, tmpV.y - hookY - 0.35);
  };

  /* ---------- Camera ---------- */
  // Key views at the start of each stage and at the end: angle around the building, height, distance, look height.
  const KEYS = {
    ang: [-58, -36, -8, 18, 34],
    elev: [0.38, 0.47, 0.34, 0.42, 0.36],
    dist: [0.95, 0.9, 0.86, 0.9, 0.92],
    look: [3.2, 3.8, 3.8, 3.9, 3.6],
  };
  const target = V(0, 3.5, 0);
  let centered = false, viewW = 1, viewH = 1, cardSpace = 0;
  const placeCamera = (prog) => {
    const cardsBeside = !small.matches;
    const tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const freeW = cardsBeside && !centered ? 0.5 : 0.94;
    const freeH = cardsBeside || centered ? 0.9 : Math.max(0.3, (viewH - cardSpace) / viewH) * 0.92;
    const fit = Math.max(29 / (tanV * camera.aspect * freeW), 17 / (tanV * freeH), 66);
    const angle = THREE.MathUtils.degToRad(spline(KEYS.ang, prog));
    const dist = fit * (small.matches ? Math.max(0.94, spline(KEYS.dist, prog)) : spline(KEYS.dist, prog));
    camera.position.set(Math.sin(angle) * dist, dist * spline(KEYS.elev, prog), Math.cos(angle) * dist);
    target.y = spline(KEYS.look, prog);
    camera.lookAt(target);
    if (centered) camera.clearViewOffset();
    else if (cardsBeside) camera.setViewOffset(viewW, viewH, -viewW * 0.14, 0, viewW, viewH);
    else camera.setViewOffset(viewW, viewH, 0, cardSpace / 2, viewW, viewH);
  };

  /* ---------- Cards ---------- */
  const fmt = new Intl.NumberFormat('en-US');
  const meters = steps.map((s) => s.querySelector('.build-meter'));
  const chains = steps.map((s) => Array.from(s.querySelectorAll('.build-chain span')));
  let lastActive = -1;
  const updateCards = (prog) => {
    const active = Math.min(STEPS - 1, Math.floor(prog * STEPS));
    const changed = active !== lastActive;
    steps.forEach((s, i) => {
      if (changed) {
        s.classList.toggle('is-active', i === active);
        s.classList.toggle('is-past', i < active);
        s.setAttribute('aria-hidden', i === active ? 'false' : 'true');
        s.querySelector('a').tabIndex = i === active ? 0 : -1;
      }
      const local = clamp((prog - i / STEPS) * STEPS / 0.8);
      const m = meters[i];
      if (m) {
        const to = +m.dataset.to, max = +(m.dataset.max || to);
        const v = to * easeOut(local);
        m.querySelector('output').textContent = fmt.format(to < 100 ? Math.round(v * 10) / 10 : Math.round(v / 50) * 50);
        m.style.setProperty('--fill', (v / max * 100).toFixed(1) + '%');
      }
      chains[i].forEach((c, j) => c.classList.toggle('is-done', local > 0.2 + j * 0.25));
    });
    if (changed) dots.forEach((d, i) => d.classList.toggle('is-active', i === active));
    lastActive = active;
  };

  /* ---------- Drawing (only when the scroll position changes) ---------- */
  let shown = 0;
  const draw = () => {
    applyPieces(shown);
    updateCrane(shown);
    placeCamera(shown);
    renderer.render(scene, camera);
    updateCards(shown);
  };
  const resize = () => {
    if (header) root.style.setProperty('--build-top', header.offsetHeight + 'px');
    const w = scene3d.clientWidth, h = scene3d.clientHeight;
    if (!w || !h) return;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, small.matches ? 1.6 : 2));
    renderer.setSize(w, h, false);
    viewW = w; viewH = h;
    // On phones the card covers the bottom of the scene: keep the building in the space above it.
    cardSpace = small.matches ? Math.min(h * 0.62, Math.max(...steps.map((st) => st.offsetHeight)) + 46) : 0;
    camera.aspect = w / h;
    camera.fov = small.matches ? 34 : 32;
    camera.updateProjectionMatrix();
    draw();
  };
  const headerH = () => (header ? header.offsetHeight : 0);
  const travel = () => stage.getBoundingClientRect().height - (window.innerHeight - headerH());
  const progressNow = () => clamp(-(stage.getBoundingClientRect().top - headerH()) / Math.max(1, travel()));
  const stageY = (i) => window.scrollY + stage.getBoundingClientRect().top - headerH() + travel() * ((i + 0.55) / STEPS);

  let jumpTo;
  if (motion && motion.gsap && motion.ScrollTrigger) {
    // GSAP ScrollTrigger drives the story; Lenis smooths the page scroll (touch keeps native scrolling).
    const { gsap, ScrollTrigger, Lenis } = motion;
    gsap.registerPlugin(ScrollTrigger);
    let lenis = null;
    if (Lenis) {
      lenis = new Lenis({ lerp: 0.1, anchors: true, autoRaf: false, syncTouch: false });
      lenis.on('scroll', ScrollTrigger.update);
      gsap.ticker.add((time) => lenis.raf(time * 1000));
      gsap.ticker.lagSmoothing(0);
    }
    const state = { p: 0 };
    gsap.fromTo(state, { p: 0 }, {
      p: 1,
      ease: 'none',
      onUpdate: () => { shown = state.p; draw(); },
      scrollTrigger: { trigger: stage, start: () => `top top+=${headerH()}`, end: 'bottom bottom', scrub: 0.9, invalidateOnRefresh: true },
    });
    jumpTo = (i) => (lenis ? lenis.scrollTo(stageY(i), { duration: 1.6 }) : window.scrollTo({ top: stageY(i), behavior: 'smooth' }));
    window.addEventListener('resize', resize);
    window.__novMotion = { gsap, ScrollTrigger, lenis };
  } else {
    // Fallback: own smoothing on native scroll
    let wanted = progressNow(), running = false, visible = false;
    shown = wanted;
    const tick = () => {
      shown += (wanted - shown) * 0.14;
      if (Math.abs(wanted - shown) < 0.0005) shown = wanted;
      draw();
      if (shown !== wanted && visible) requestAnimationFrame(tick); else running = false;
    };
    const onScroll = () => { wanted = progressNow(); if (!running && visible) { running = true; requestAnimationFrame(tick); } };
    new IntersectionObserver((entries) => { visible = entries.some((e) => e.isIntersecting); if (visible) onScroll(); }).observe(stage);
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', resize);
    jumpTo = (i) => window.scrollTo({ top: stageY(i), behavior: 'smooth' });
  }
  small.addEventListener('change', resize);
  reduceMotion.addEventListener('change', () => { if (reduceMotion.matches) window.location.reload(); });
  dots.forEach((d, i) => { d.style.cursor = 'pointer'; d.addEventListener('click', () => jumpTo(i)); });
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); root.classList.remove('is-live'); });

  resize();
  // Used for the still picture shown when 3D can't run, and for test recordings
  window.__novBuild = { draw: (p, c = false) => { centered = c; shown = p; draw(); } };
}
