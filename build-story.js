/* Novium landing page | Scroll story: a steel building goes up as the visitor scrolls.
   Static cards and a picture show without JavaScript, without WebGL, or with reduced motion. */
// three.js r187 (MIT), trimmed to the parts this scene uses and bundled with esbuild.
const THREE_URL = new URL('vendor/three-lite.min.js', import.meta.url).href;

const root = document.querySelector('.build-story');
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

function hasWebGL() {
  try {
    const c = document.createElement('canvas');
    return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl')));
  } catch (e) { return false; }
}

if (root && !reduceMotion.matches && hasWebGL()) {
  // Load three.js only when the visitor gets close to the section.
  const io = new IntersectionObserver((entries) => {
    if (entries.some((e) => e.isIntersecting)) {
      io.disconnect();
      import(THREE_URL).then(start).catch(() => {});
    }
  }, { rootMargin: '120% 0px' });
  io.observe(root);
}

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const ease = (t) => 1 - Math.pow(1 - t, 3);
const smooth = (t) => t * t * (3 - 2 * t);

function start(THREE) {
  const stage = root.querySelector('.build-stage');
  const canvas = root.querySelector('.build-canvas');
  const scene3d = root.querySelector('.build-scene');
  const steps = Array.from(root.querySelectorAll('.build-step'));
  const dots = Array.from(root.querySelectorAll('.build-rail i'));
  const header = document.querySelector('.site-header');
  const STEPS = steps.length;
  const small = window.matchMedia('(max-width: 900px)');

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: !small.matches || window.devicePixelRatio < 2, alpha: true, powerPreference: 'low-power' });
  } catch (e) { return; }
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;

  root.style.setProperty('--build-steps', STEPS);
  root.classList.add('is-live');

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0xf3ecdf, 140, 300);
  const camera = new THREE.PerspectiveCamera(32, 1, 1, 600);

  scene.add(new THREE.HemisphereLight(0xfffaf0, 0xb9ae96, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 2.1);
  sun.position.set(-40, 70, 45);
  scene.add(sun);
  const fill = new THREE.DirectionalLight(0xdfe9f2, 0.6);
  fill.position.set(50, 20, -30);
  scene.add(fill);

  // Building size in metres: 8 bays of 6 m, 20 m span, 7 m eave, 9 m ridge.
  const BAYS = 8, BAY = 6, L = BAYS * BAY, SPAN = 20, HALF = SPAN / 2, EAVE = 7, RIDGE = 9;
  const X0 = -L / 2;
  const building = new THREE.Group();
  scene.add(building);

  // Materials
  const steelBlue = new THREE.MeshStandardMaterial({ color: 0x3170a0, roughness: 0.42, metalness: 0.2 });
  const gold = new THREE.MeshStandardMaterial({ color: 0xc39a3c, roughness: 0.5, metalness: 0.3 });
  const brace = new THREE.MeshStandardMaterial({ color: 0x6b7f8e, roughness: 0.6, metalness: 0.2 });
  const slab = new THREE.MeshStandardMaterial({ color: 0xd9d2c2, roughness: 0.95 });
  const ribTexture = (base, rib) => {
    const c = document.createElement('canvas'); c.width = 64; c.height = 8;
    const g = c.getContext('2d');
    g.fillStyle = base; g.fillRect(0, 0, 64, 8);
    g.fillStyle = rib; for (let i = 0; i < 64; i += 16) g.fillRect(i, 0, 3, 8);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  const wallTex = ribTexture('#efe7d6', '#d8cdb5');
  const roofTex = ribTexture('#2c5e48', '#1f4d3a');
  const wallMat = (repeat) => { const t = wallTex.clone(); t.repeat.set(repeat, 1); t.needsUpdate = true; return new THREE.MeshStandardMaterial({ map: t, roughness: 0.7, metalness: 0.1, side: THREE.DoubleSide }); };
  const roofMat = (() => { const t = roofTex.clone(); t.repeat.set(1, 1); t.needsUpdate = true; return new THREE.MeshStandardMaterial({ map: t, roughness: 0.55, metalness: 0.25, side: THREE.DoubleSide }); })();
  const doorMat = new THREE.MeshStandardMaterial({ color: 0x8c9ba3, roughness: 0.5, metalness: 0.4 });

  // Every animated piece: a pivot group that scales from 0 to 1 between start and end (0..1 of the whole story).
  const pieces = [];
  const add = (mesh, start, end, axis = 'y', parent = building) => {
    const pivot = new THREE.Group();
    pivot.add(mesh);
    parent.add(pivot);
    pieces.push({ pivot, start, end, axis });
    return pivot;
  };
  // A box whose base (or start) sits at the pivot origin.
  const member = (w, h, d, mat, along = 'y') => {
    const geo = new THREE.BoxGeometry(w, h, d);
    if (along === 'y') geo.translate(0, h / 2, 0);
    if (along === 'x') geo.translate(w / 2, 0, 0);
    if (along === 'z') geo.translate(0, 0, d / 2);
    return new THREE.Mesh(geo, mat);
  };

  // Timeline (whole story = 0..1, four stages of 0.25)
  const S = (i, a, b) => [i * 0.25 + a * 0.25, i * 0.25 + b * 0.25];

  // Slab and site grid
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(L + 6, SPAN + 6), slab);
  ground.rotation.x = -Math.PI / 2; ground.position.y = 0.01;
  building.add(ground);
  const grid = new THREE.GridHelper(170, 34, 0xcfc6b2, 0xe1d9c7);
  grid.material.transparent = true; grid.material.opacity = 0.75;
  scene.add(grid);
  // Soft contact shadow
  const shadowCanvas = document.createElement('canvas'); shadowCanvas.width = shadowCanvas.height = 128;
  const sg = shadowCanvas.getContext('2d');
  const grad = sg.createRadialGradient(64, 64, 8, 64, 64, 64);
  grad.addColorStop(0, 'rgba(40,52,45,.32)'); grad.addColorStop(1, 'rgba(40,52,45,0)');
  sg.fillStyle = grad; sg.fillRect(0, 0, 128, 128);
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(L + 26, SPAN + 22), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(shadowCanvas), transparent: true, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2; shadow.position.y = 0.005;
  scene.add(shadow);

  // Stage 1: primary frames rise one after another (columns, then rafters)
  const rafterLen = Math.hypot(HALF, RIDGE - EAVE);
  const pitch = Math.atan2(RIDGE - EAVE, HALF);
  for (let f = 0; f <= BAYS; f++) {
    const x = X0 + f * BAY;
    const [a, b] = S(0, 0.05 + f * 0.065, 0.05 + f * 0.065 + 0.22);
    for (const side of [-1, 1]) {
      const col = add(member(0.45, EAVE, 0.6, steelBlue, 'y'), a, b, 'y');
      col.position.set(x, 0, side * HALF);
      const raf = add(member(0.4, 0.55, rafterLen, steelBlue, 'z'), a + 0.03, b + 0.03, 'z');
      raf.position.set(x, EAVE, side * HALF);
      // point the rafter from the eave up towards the ridge
      raf.rotation.order = 'YXZ';
      raf.rotation.set(-pitch, side > 0 ? Math.PI : 0, 0);
    }
  }

  // Stage 2: purlins along the roof, girts along the walls, bracing in the end bays
  const purlinsPerSide = 6;
  for (let i = 0; i < purlinsPerSide; i++) {
    const t = (i + 0.5) / purlinsPerSide;
    for (const side of [-1, 1]) {
      const [a, b] = S(1, 0.05 + i * 0.05 + (side > 0 ? 0.02 : 0), 0.4 + i * 0.05);
      const p = add(member(L, 0.22, 0.16, gold, 'x'), a, b, 'x');
      p.position.set(X0, EAVE + (RIDGE - EAVE) * t + 0.35, side * HALF * (1 - t));
    }
  }
  [1.4, 2.9, 4.4, 5.9].forEach((h, i) => {
    for (const side of [-1, 1]) {
      const [a, b] = S(1, 0.35 + i * 0.06, 0.7 + i * 0.06);
      const g = add(member(L, 0.18, 0.14, gold, 'x'), a, b, 'x');
      g.position.set(X0, h, side * (HALF + 0.32));
    }
    for (const end of [-1, 1]) {
      const [a, b] = S(1, 0.45 + i * 0.06, 0.8 + i * 0.06);
      const g = add(member(0.14, 0.18, SPAN, gold, 'z'), a, b, 'z');
      g.position.set(end * (L / 2 + 0.3), h, -HALF);
    }
  });
  // X bracing in the two end bays of each side wall
  for (const bayX of [X0, X0 + L - BAY]) {
    for (const side of [-1, 1]) {
      const len = Math.hypot(BAY, EAVE);
      const ang = Math.atan2(EAVE, BAY);
      for (const dir of [1, -1]) {
        const [a, b] = S(1, 0.6, 0.95);
        const br = add(member(len, 0.07, 0.07, brace, 'x'), a, b, 'x');
        br.position.set(dir > 0 ? bayX : bayX + BAY, 0.2, side * (HALF + 0.45));
        br.rotation.z = dir > 0 ? ang : Math.PI - ang;
      }
    }
  }

  // Stage 3: wall cladding goes on, bay by bay
  for (let bay = 0; bay < BAYS; bay++) {
    for (const side of [-1, 1]) {
      const [a, b] = S(2, 0.04 + bay * 0.075, 0.2 + bay * 0.075);
      const geo = new THREE.PlaneGeometry(BAY, EAVE);
      geo.translate(BAY / 2, EAVE / 2, 0);
      const panel = add(new THREE.Mesh(geo, wallMat(BAY / 1.6)), a, b, 'y');
      panel.position.set(X0 + bay * BAY, 0, side * (HALF + 0.55));
    }
  }
  // Gable end walls (with a roller door on the front)
  for (const end of [-1, 1]) {
    const shape = new THREE.Shape();
    shape.moveTo(-HALF, 0); shape.lineTo(HALF, 0); shape.lineTo(HALF, EAVE); shape.lineTo(0, RIDGE); shape.lineTo(-HALF, EAVE); shape.lineTo(-HALF, 0);
    const geo = new THREE.ShapeGeometry(shape);
    const uv = geo.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) + HALF) / 1.6, uv.getY(i) / RIDGE);
    const mesh = new THREE.Mesh(geo, wallMat(1));
    mesh.rotation.y = Math.PI / 2;
    const [a, b] = S(2, 0.55, 0.85);
    const gable = add(mesh, a, b, 'y');
    gable.position.set(end * (L / 2 + 0.5), 0, 0);
  }

  // Stage 4: roof sheets, roller door and a ridge cap
  for (let bay = 0; bay < BAYS; bay++) {
    for (const side of [-1, 1]) {
      const [a, b] = S(3, 0.03 + bay * 0.06, 0.2 + bay * 0.06);
      const geo = new THREE.PlaneGeometry(BAY + 0.02, rafterLen + 0.7);
      geo.translate(BAY / 2, (rafterLen + 0.7) / 2, 0);
      const uv = geo.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (BAY / 1.6), uv.getY(i));
      const mesh = new THREE.Mesh(geo, roofMat);
      const holder = new THREE.Group();
      holder.add(mesh);
      // tilt the sheet to the roof slope, starting at the eave
      mesh.rotation.x = side > 0 ? -(Math.PI / 2 - pitch) : (Math.PI / 2 - pitch);
      const roof = add(holder, a, b, 'x');
      roof.position.set(X0 + bay * BAY, EAVE + 0.5, side * (HALF + 0.6));
    }
  }
  const door = member(6, 5, 0.2, doorMat, 'y');
  const [da, db] = S(3, 0.55, 0.8);
  const doorPivot = add(door, da, db, 'y');
  doorPivot.position.set(L / 2 + 0.6, 0, 0);
  doorPivot.rotation.y = Math.PI / 2;

  // Hide everything until its turn
  const applyPieces = (p) => {
    for (const piece of pieces) {
      const t = ease(clamp((p - piece.start) / (piece.end - piece.start)));
      piece.pivot.visible = t > 0.001;
      const s = Math.max(t, 0.001);
      piece.pivot.scale.set(piece.axis === 'x' ? s : 1, piece.axis === 'y' ? s : 1, piece.axis === 'z' ? s : 1);
    }
  };

  // Camera path: a slow orbit that ends on the front three-quarter view.
  // The view is shifted so the building sits beside the card (wide screens) or above it (phones).
  const target = new THREE.Vector3(0, 3.5, 0);
  let centered = false, viewW = 1, viewH = 1, cardSpace = 0;
  const placeCamera = (p) => {
    const t = smooth(p);
    const cardsBeside = !small.matches;
    // Pull the camera back just far enough for the building to fit the free space.
    const tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const freeW = cardsBeside && !centered ? 0.5 : 0.94;
    const freeH = cardsBeside || centered ? 0.9 : Math.max(0.3, (viewH - cardSpace) / viewH) * 0.92;
    const fit = Math.max(29 / (tanV * camera.aspect * freeW), 17 / (tanV * freeH), 70);
    const angle = THREE.MathUtils.degToRad(-52 + 88 * t);
    const dist = fit * (1 - 0.1 * t);
    const height = dist * (0.5 - 0.06 * t);
    camera.position.set(Math.sin(angle) * dist, height, Math.cos(angle) * dist);
    camera.lookAt(target);
    if (centered) camera.clearViewOffset();
    else if (cardsBeside) camera.setViewOffset(viewW, viewH, -viewW * 0.14, 0, viewW, viewH);
    else camera.setViewOffset(viewW, viewH, 0, cardSpace / 2, viewW, viewH);
  };

  // Card widgets
  const fmt = new Intl.NumberFormat('en-US');
  const meters = steps.map((s) => s.querySelector('.build-meter'));
  const chains = steps.map((s) => Array.from(s.querySelectorAll('.build-chain span')));
  const updateCards = (p) => {
    const active = Math.min(STEPS - 1, Math.floor(p * STEPS));
    steps.forEach((s, i) => {
      s.classList.toggle('is-active', i === active);
      s.classList.toggle('is-past', i < active);
      s.setAttribute('aria-hidden', i === active ? 'false' : 'true');
      s.querySelector('a').tabIndex = i === active ? 0 : -1;
      const local = clamp((p - i / STEPS) * STEPS / 0.8);
      const m = meters[i];
      if (m) {
        const to = +m.dataset.to, max = +(m.dataset.max || to);
        const v = to * ease(local);
        m.querySelector('output').textContent = fmt.format(to < 100 ? Math.round(v * 10) / 10 : Math.round(v / 50) * 50);
        m.style.setProperty('--fill', (v / max * 100).toFixed(1) + '%');
      }
      chains[i].forEach((c, j) => c.classList.toggle('is-done', local > 0.2 + j * 0.25));
    });
    dots.forEach((d, i) => d.classList.toggle('is-active', i === active));
  };

  // Scroll progress through the pinned area
  const progress = () => {
    const r = stage.getBoundingClientRect();
    const travel = r.height - (window.innerHeight - (header ? header.offsetHeight : 0));
    return clamp(-(r.top - (header ? header.offsetHeight : 0)) / Math.max(1, travel));
  };

  let shown = progress(), wanted = shown, running = false, visible = false;
  const resize = () => {
    if (header) root.style.setProperty('--build-top', header.offsetHeight + 'px');
    const w = scene3d.clientWidth, h = scene3d.clientHeight;
    if (!w || !h) return;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, small.matches ? 1.5 : 2));
    renderer.setSize(w, h, false);
    viewW = w; viewH = h;
    // On phones the card covers the bottom of the scene: keep the building in the space above it.
    cardSpace = small.matches ? Math.min(h * 0.62, Math.max(...steps.map((st) => st.offsetHeight)) + 46) : 0;
    camera.aspect = w / h;
    camera.fov = small.matches ? 34 : 32;
    camera.updateProjectionMatrix();
    draw();
  };
  const draw = () => {
    applyPieces(shown);
    placeCamera(shown);
    renderer.render(scene, camera);
    updateCards(shown);
  };
  const tick = () => {
    shown += (wanted - shown) * 0.14;
    if (Math.abs(wanted - shown) < 0.0005) shown = wanted;
    draw();
    if (shown !== wanted && visible) requestAnimationFrame(tick); else running = false;
  };
  const onScroll = () => {
    wanted = progress();
    if (!running && visible) { running = true; requestAnimationFrame(tick); }
  };

  new IntersectionObserver((entries) => {
    visible = entries.some((e) => e.isIntersecting);
    if (visible) onScroll();
  }).observe(stage);
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', resize);
  small.addEventListener('change', resize);
  reduceMotion.addEventListener('change', () => { if (reduceMotion.matches) window.location.reload(); });

  // Tapping a dot on the rail (or keyboard focus on a card) jumps to that stage
  const jumpTo = (i) => {
    const r = stage.getBoundingClientRect();
    const travel = r.height - (window.innerHeight - (header ? header.offsetHeight : 0));
    window.scrollTo({ top: window.scrollY + r.top - (header ? header.offsetHeight : 0) + travel * ((i + 0.55) / STEPS), behavior: 'smooth' });
  };
  dots.forEach((d, i) => { d.style.cursor = 'pointer'; d.addEventListener('click', () => jumpTo(i)); });

  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); root.classList.remove('is-live'); });

  resize();
  // Used only to make the still picture shown when 3D can't run
  window.__novBuild = { draw: (p, c = false) => { centered = c; shown = wanted = p; draw(); } };
}
