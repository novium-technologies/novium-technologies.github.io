/* Novium landing page | Scroll story scene: a steel building goes up on a live desert site.
   Bundled with esbuild into vendor/build-scene.min.js (see src/build-scene/README.md).

   Open-source parts (all free for commercial use):
   - three.js r187 (MIT), with its Sky, GTAO, bloom and output passes.
   Ground, concrete and asphalt textures are baked by src/build-scene/bake_textures.py from noise;
   every model is built in code. Nothing is downloaded from other servers. */
import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (t) => t * t * (3 - 2 * t);
const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const win = (p, a, b) => clamp((p - a) / (b - a));
// Catmull-Rom through evenly spaced key values
const spline = (keys, p) => {
  const n = keys.length - 1, x = clamp(p) * n, i = Math.min(n - 1, Math.floor(x)), t = x - i;
  const p0 = keys[Math.max(0, i - 1)], p1 = keys[i], p2 = keys[i + 1], p3 = keys[Math.min(n, i + 2)];
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t);
};
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0);

export function start(root, motion, assetBase) {
  const stage = root.querySelector('.build-stage');
  const canvas = root.querySelector('.build-canvas');
  const scene3d = root.querySelector('.build-scene');
  const steps = Array.from(root.querySelectorAll('.build-step'));
  const dots = Array.from(root.querySelectorAll('.build-rail i'));
  const header = document.querySelector('.site-header');
  const STEPS = steps.length;
  const small = window.matchMedia('(max-width: 900px)');
  const phone = small.matches;
  const coarse = window.matchMedia('(pointer: coarse)').matches;
  // Quality: phones and touch tablets skip ambient occlusion and use smaller shadow maps.
  // Sharpness is set by the screen's pixel ratio: phones start near their native sharpness, and the
  // resolution then adjusts itself to keep the frame rate smooth (see "Rendering" below).
  const Q = { ao: !phone && !coarse, shadow: phone ? 1024 : 2048, dpr: phone ? 2 : 1.75, minDpr: phone ? 1.25 : 1, msaa: phone ? 2 : 4, fps: 60, dust: phone ? 140 : 320 };

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: phone, alpha: false, powerPreference: 'high-performance', stencil: false });
  } catch (e) { return null; }
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  // The direct render used on phones has no film-finish pass, so its colour grade (contrast, colour,
  // warm shadows) is done inside the tone mapping instead: same look, no extra full-screen pass.
  THREE.ShaderChunk.tonemapping_pars_fragment = THREE.ShaderChunk.tonemapping_pars_fragment.replace(
    'vec3 CustomToneMapping( vec3 color ) { return color; }',
    `vec3 CustomToneMapping( vec3 color ) {
      vec3 c = pow( clamp( NeutralToneMapping( color ), 0.0, 1.0 ), vec3( 1.0 / 2.2 ) );
      float l = dot( c, vec3( 0.299, 0.587, 0.114 ) );
      c = mix( vec3( l ), c, 1.12 );
      c = clamp( ( c - 0.5 ) * 1.1 + 0.5 + 0.015, 0.0, 1.0 );
      l = dot( c, vec3( 0.299, 0.587, 0.114 ) );
      c += vec3( 0.018, 0.008, -0.012 ) * 0.8 * ( 1.0 - l );
      return pow( clamp( c, 0.0, 1.0 ), vec3( 2.2 ) );
    }`);
  renderer.toneMappingExposure = 0.78;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  root.style.setProperty('--build-steps', STEPS);
  root.classList.add('is-live');

  const tex = (name, repeat, srgb = true) => {
    const t = new THREE.TextureLoader().load(assetBase + name, () => { needsDraw = true; });
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    if (repeat) t.repeat.set(repeat[0], repeat[1]);
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    return t;
  };
  const canvasTex = (w, h, paint, srgb = true) => {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    paint(c.getContext('2d'), w, h);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    return t;
  };
  let needsDraw = true;

  /* ---------- Scene, sky, sun ---------- */
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0xe9dfcc, 0.00052);
  const camera = new THREE.PerspectiveCamera(32, 1, 0.5, 9000);

  const sky = new Sky();
  sky.scale.setScalar(8000);
  // The sky shader's radiance is scaled down so the blue survives the camera exposure.
  const gainSky = (mat) => {
    mat.uniforms.skyGain = { value: 0.5 };
    mat.fragmentShader = mat.fragmentShader.replace('uniform float time;', 'uniform float time;\nuniform float skyGain;').replace('gl_FragColor = vec4( texColor, 1.0 );', 'gl_FragColor = vec4( min( texColor * skyGain, vec3( 3000.0 ) ), 1.0 );');
  };
  gainSky(sky.material);
  const SU = sky.material.uniforms;
  SU.turbidity.value = 4.2; SU.rayleigh.value = 1.3; SU.mieCoefficient.value = 0.004; SU.mieDirectionalG.value = 0.78;
  SU.cloudCoverage.value = 0.3; SU.cloudDensity.value = 0.42; SU.cloudElevation.value = 0.45; SU.cloudScale.value = 0.00018; SU.cloudSpeed.value = 0.00003;
  scene.add(sky);

  const hemi = new THREE.HemisphereLight(0xdfe8f0, 0xb09572, 0.35);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffffff, 3.2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(Q.shadow, Q.shadow);
  Object.assign(sun.shadow.camera, { left: -62, right: 62, top: 50, bottom: -50, near: 20, far: 400 });
  sun.shadow.bias = -0.0003;
  sun.shadow.normalBias = 0.05;
  sun.shadow.camera.updateProjectionMatrix();
  scene.add(sun, sun.target);

  // Time of day follows the story: mid-morning when the frames go up, golden hour at handover.
  const SUN = { elev: [52, 44, 34, 22, 9.5], az: [83, 61, 33, 7, -9] }; // kept to the camera's right so the walls catch the light
  const sunDir = V(0, 1, 0);
  const sunColor = new THREE.Color();
  const fogs = new Map();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const envSky = new Sky(); gainSky(envSky.material); envSky.scale.setScalar(1000); envScene.add(envSky);
  const probeTarget = new THREE.WebGLRenderTarget(8, 8, { type: THREE.HalfFloatType });
  const probeCam = new THREE.PerspectiveCamera(20, 1, 1, 2000);
  const probeBuf = new Uint16Array(8 * 8 * 4);
  const fogColor = new THREE.Color();
  let mtnMat = null;
  const horizon = { r: 0, g: 0, b: 0 };
  const FOG_DEFAULT = [1.6, 2.3, 2.8];
  // Haze colour comes from the sky itself: average the sky just above the horizon, all the way round.
  // It is measured once per sun step when the page loads, never while scrolling, because reading
  // pixels back from the GPU stalls the frame (that was a big part of the stutter on phones).
  const fogKey = (elev, az) => Math.round(elev / 3) + ':' + Math.round(az / 6);
  const setEnvSky = () => {
    Object.keys(SU).forEach((k) => { if (envSky.material.uniforms[k] && k !== 'sunPosition') envSky.material.uniforms[k].value = SU[k].value; });
    envSky.material.uniforms.sunPosition.value.copy(sunDir);
  };
  const dirFor = (elevDeg, azDeg, out) => {
    const e = THREE.MathUtils.degToRad(elevDeg), a = THREE.MathUtils.degToRad(azDeg);
    return out.set(Math.cos(e) * Math.cos(a), Math.sin(e), Math.cos(e) * Math.sin(a));
  };
  const probeFog = () => {
    const acc = [0, 0, 0];
    const prevTarget = renderer.getRenderTarget();
    try {
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        probeCam.position.set(0, 0, 0);
        probeCam.lookAt(Math.cos(a), 0.035, Math.sin(a));
        renderer.setRenderTarget(probeTarget);
        renderer.render(envScene, probeCam);
        renderer.readRenderTargetPixels(probeTarget, 0, 0, 8, 8, probeBuf);
        for (let p = 0; p < 64; p++) for (let c = 0; c < 3; c++) acc[c] += THREE.DataUtils.fromHalfFloat(probeBuf[p * 4 + c]);
      }
    } catch (e) { /* fall back below */ }
    renderer.setRenderTarget(prevTarget);
    let fog = acc.map((v) => v / (6 * 64));
    // Some phones can't read half-float pixels back: use a typical daytime haze instead of black
    if (!(fog[0] + fog[1] + fog[2] > 0.01) || fog.some((v) => !Number.isFinite(v))) fog = FOG_DEFAULT.slice();
    return fog;
  };
  const fogFor = (elev, az) => {
    const key = fogKey(elev, az);
    let fog = fogs.get(key);
    if (!fog) { dirFor(elev, az, sunDir); setEnvSky(); fog = probeFog(); fogs.set(key, fog); }
    return fog;
  };
  for (let i = 0; i <= 48; i++) fogFor(spline(SUN.elev, i / 48), spline(SUN.az, i / 48));
  // Environment light: a few versions along the story are prepared at load (phones fewer, to save memory),
  // so nothing is rebuilt while scrolling; that rebuild was a visible hitch every few degrees of sun.
  const ENV_N = phone ? 3 : 6;
  const envAt = [];
  for (let i = 0; i < ENV_N; i++) {
    const pr = i / (ENV_N - 1);
    dirFor(spline(SUN.elev, pr), spline(SUN.az, pr), sunDir);
    setEnvSky();
    envAt.push(pmrem.fromScene(envScene, 0, 1, 1500).texture);
  }
  const updateSkyEnv = (elev, az, prog) => {
    const fog = fogFor(elev, az);
    horizon.r = fog[0]; horizon.g = fog[1]; horizon.b = fog[2];
    const tex = envAt[Math.round(clamp(prog) * (ENV_N - 1))];
    if (scene.environment !== tex) scene.environment = tex;
  };

  const applySun = (prog) => {
    const elev = THREE.MathUtils.degToRad(spline(SUN.elev, prog));
    const az = THREE.MathUtils.degToRad(spline(SUN.az, prog));
    sunDir.set(Math.cos(elev) * Math.cos(az), Math.sin(elev), Math.cos(elev) * Math.sin(az));
    SU.sunPosition.value.copy(sunDir);
    sun.position.copy(sun.target.position).addScaledVector(sunDir, 200);
    // Warmer and softer as the sun drops
    const low = clamp(1 - (spline(SUN.elev, prog) - 6) / 40);
    sunColor.setRGB(1, lerp(0.96, 0.74, low * low), lerp(0.9, 0.5, low * low));
    sun.color.copy(sunColor);
    sun.intensity = lerp(4.4, 3.2, low);
    hemi.intensity = lerp(0.12, 0.1, low);
    updateSkyEnv(spline(SUN.elev, prog), spline(SUN.az, prog), prog);
    { const l = 0.2126 * horizon.r + 0.7152 * horizon.g + 0.0722 * horizon.b, k = 0.22;
      fogColor.setRGB(lerp(horizon.r, l * 1.12, k), lerp(horizon.g, l * 0.98, k), lerp(horizon.b, l * 0.8, k), THREE.LinearSRGBColorSpace); }
    scene.fog.color.copy(fogColor);
    // Far ridges take their colour from the haze, like aerial perspective, so they never glare.
    if (mtnMat) {
      // in the evening the far side of the sky is cooler and darker than the average horizon
      const d = lerp(1, 0.4, low * low), c = lerp(1, 1.2, low);
      mtnMat.color.setRGB(fogColor.r * 0.62 * d, fogColor.g * 0.66 * d, fogColor.b * 0.78 * d * c);
      mtnMat.userData.haze.value.setRGB(fogColor.r * d, fogColor.g * d, fogColor.b * d * c);
    }
    // Like a camera's auto exposure: darker at midday, opened up for the low evening sun.
    const hl = 0.2126 * horizon.r + 0.7152 * horizon.g + 0.0722 * horizon.b;
    scene.environmentIntensity = clamp(0.55 / Math.max(0.1, hl), 0.04, 0.35);
    renderer.toneMappingExposure = lerp(0.66, 1.0, low);
    return low;
  };

  /* ---------- Post-processing ---------- */
  const composerTarget = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: Q.msaa });
  const composer = new EffectComposer(renderer, composerTarget);
  composer.addPass(new RenderPass(scene, camera));
  let gtao = null;
  if (Q.ao) {
    gtao = new GTAOPass(scene, camera, 2, 2);
    gtao.output = GTAOPass.OUTPUT.Default;
    gtao.blendIntensity = 0.85;
    gtao.updateGtaoMaterial({ radius: 1.6, distanceExponent: 1.4, thickness: 2, scale: 1.1, samples: 12 });
    gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 12 });
    composer.addPass(gtao);
  }
  const bloom = new UnrealBloomPass(new THREE.Vector2(2, 2), 0.3, 0.6, 4.5);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  // Film finish: gentle vignette, fine moving grain and a touch of warmth in the shadows.
  const grade = new ShaderPass({
    uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uVig: { value: 0.22 }, uGrain: { value: phone ? 0.018 : 0.024 }, uWarm: { value: 0.2 }, uCon: { value: 1.1 }, uSat: { value: 1.12 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform sampler2D tDiffuse; uniform float uTime, uVig, uGrain, uWarm, uCon, uSat; varying vec2 vUv;
      float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      void main(){
        vec4 c = texture2D(tDiffuse, vUv);
        vec2 d = vUv - 0.5; float v = 1.0 - smoothstep(0.2, 0.85, length(d * vec2(1.15, 1.0)));
        c.rgb *= mix(1.0 - uVig, 1.0, v);
        float l = dot(c.rgb, vec3(0.299, 0.587, 0.114));
        c.rgb = mix(vec3(l), c.rgb, uSat);
        c.rgb = clamp((c.rgb - 0.5) * uCon + 0.5 + 0.015, 0.0, 1.0);
        l = dot(c.rgb, vec3(0.299, 0.587, 0.114));
        c.rgb += vec3(0.018, 0.008, -0.012) * uWarm * (1.0 - l) * 4.0;
        c.rgb += (h(vUv * 917.0 + fract(uTime) * 61.0) - 0.5) * uGrain;
        gl_FragColor = c;
      }`,
  });
  composer.addPass(grade);

  /* ---------- Building size (metres) ---------- */
  const BAYS = 8, BAY = 6, L = BAYS * BAY, SPAN = 20, HALF = SPAN / 2, EAVE = 7, RIDGE = 9;
  const X0 = -L / 2;
  const PITCH = Math.atan2(RIDGE - EAVE, HALF);
  const TAN = Math.tan(PITCH), COS = Math.cos(PITCH);
  const RAFTER = Math.hypot(HALF, RIDGE - EAVE);
  const roofY = (z) => EAVE + (HALF - Math.abs(z)) * TAN; // top of the rafter flange
  const COL_D = 0.6, RAF_D = 0.55, PURLIN = 0.2, SKIN = 0.23, GROUND = -0.32;

  /* ---------- Textures ---------- */
  const T = {
    sand: tex('sand.jpg', [1, 1]), sandN: tex('sand-n.jpg', [1, 1], false),
    gravel: tex('gravel.jpg', [1, 1]), gravelN: tex('gravel-n.jpg', [1, 1], false),
    conc: tex('concrete.jpg', [BAYS, 4]), concN: tex('concrete-n.jpg', [BAYS, 4], false), concR: tex('concrete-r.jpg', [BAYS, 4], false),
    asph: tex('asphalt.jpg', [1, 1]), asphN: tex('asphalt-n.jpg', [1, 1], false),
    grime: tex('grime.jpg', [1, 1], false), rock: tex('rock.jpg', [1, 1]),
  };
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const slatTex = canvasTex(256, 64, (g, w, h) => {
    g.fillStyle = '#b6bcbe'; g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 8) { g.fillStyle = '#8f979a'; g.fillRect(0, y, w, 2); g.fillStyle = '#d2d7d8'; g.fillRect(0, y + 2, w, 1); }
  });
  slatTex.wrapS = slatTex.wrapT = THREE.RepeatWrapping; slatTex.repeat.set(1, 10);
  const corrugTex = (base, line) => {
    const t = canvasTex(128, 32, (g, w, h) => { g.fillStyle = base; g.fillRect(0, 0, w, h); for (let x = 0; x < w; x += 8) { g.fillStyle = line; g.fillRect(x, 0, 3, h); } });
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(6, 1); return t;
  };
  // Chain-link mesh for the site fence
  const meshTex = canvasTex(64, 64, (g, w, h) => {
    g.clearRect(0, 0, w, h); g.strokeStyle = 'rgba(255,255,255,1)'; g.lineWidth = 2.2;
    g.beginPath(); g.moveTo(0, 0); g.lineTo(w, h); g.moveTo(w, 0); g.lineTo(0, h); g.stroke();
  }, false);
  meshTex.wrapS = meshTex.wrapT = THREE.RepeatWrapping;
  // Hi-vis vest: fluorescent with two silver bands
  const vestTex = canvasTex(32, 64, (g, w, h) => {
    g.fillStyle = '#c6f01e'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#d8dcdc'; g.fillRect(0, h * 0.42, w, 5); g.fillRect(0, h * 0.62, w, 5);
  });
  // Site board: our sample-project sign at the gate
  const boardTex = canvasTex(512, 256, (g, w, h) => {
    g.fillStyle = '#1f4d3a'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#f2ebdc'; g.beginPath(); g.moveTo(40, 150); g.lineTo(82, 64); g.lineTo(124, 150); g.lineTo(100, 150); g.lineTo(82, 110); g.lineTo(64, 150); g.closePath(); g.fill();
    g.font = '700 54px Outfit, Arial, sans-serif'; g.fillText('NOVIUM', 150, 128);
    g.font = '500 22px Outfit, Arial, sans-serif'; g.fillStyle = '#c9d8cf';
    g.fillText('SAMPLE PROJECT  ·  48 × 20 M STEEL SHED', 40, 205);
    g.fillStyle = '#e7aa16'; g.fillRect(0, h - 12, w, 12);
  });

  /* ---------- Materials ---------- */
  const std = (o) => new THREE.MeshStandardMaterial(o);
  const M = {
    frame: std({ color: 0x4a6a80, roughness: 0.55, metalness: 0.3, roughnessMap: T.grime }),
    galv: std({ color: 0xbfc4c4, roughness: 0.38, metalness: 0.8, roughnessMap: T.grime }),
    plate: std({ color: 0x33586f, roughness: 0.55, metalness: 0.4 }),
    rod: std({ color: 0x5a636a, roughness: 0.45, metalness: 0.8 }),
    wall: std({ color: 0xe9e4d6, roughness: 0.72, metalness: 0.1, side: THREE.DoubleSide, roughnessMap: T.grime }),
    roof: std({ color: 0x2f5f4a, roughness: 0.6, metalness: 0.2, side: THREE.DoubleSide, roughnessMap: T.grime }),
    skylight: std({ color: 0xd7ddd2, roughness: 0.25, metalness: 0, transparent: true, opacity: 0.8, side: THREE.DoubleSide, emissive: 0xffc27a, emissiveIntensity: 0 }),
    trim: std({ color: 0x24503d, roughness: 0.4, metalness: 0.4 }),
    shutter: std({ map: slatTex, roughness: 0.35, metalness: 0.7 }),
    door: std({ color: 0x3f6e58, roughness: 0.45, metalness: 0.3 }),
    slab: std({ map: T.conc, normalMap: T.concN, roughnessMap: T.concR, roughness: 1, metalness: 0, normalScale: new THREE.Vector2(0.6, 0.6) }),
    slabEdge: std({ color: 0xbdb8ad, roughness: 0.95 }),
    grout: std({ color: 0xa9a499, roughness: 0.95 }),
    asphalt: std({ map: T.asph, normalMap: T.asphN, roughness: 0.92 }),
    timber: std({ color: 0x9a7650, roughness: 0.9 }),
    crane: std({ color: 0xf0b21a, roughness: 0.42, metalness: 0.25 }),
    craneDark: std({ color: 0x2c3033, roughness: 0.55, metalness: 0.4 }),
    dark: std({ color: 0x2c3033, roughness: 0.6, metalness: 0.3 }),
    tyre: std({ color: 0x1c1d1e, roughness: 0.92 }),
    rim: std({ color: 0x9aa0a3, roughness: 0.35, metalness: 0.8 }),
    glass: std({ color: 0x1f2c34, roughness: 0.06, metalness: 0.9 }),
    cable: std({ color: 0x242424, roughness: 0.6, metalness: 0.6 }),
    cabinA: std({ map: corrugTex('#ebe7dc', '#d6d1c5'), roughness: 0.6, metalness: 0.3 }),
    cabinB: std({ map: corrugTex('#5f8574', '#4f7363'), roughness: 0.6, metalness: 0.3 }),
    cone: std({ color: 0xe0642a, roughness: 0.6 }),
    white: std({ color: 0xf1f0ec, roughness: 0.45, metalness: 0.1 }),
    truckRed: std({ color: 0xb8372b, roughness: 0.35, metalness: 0.3 }),
    truckWhite: std({ color: 0xeeeeea, roughness: 0.3, metalness: 0.3 }),
    suv: std({ color: 0xf4f4f2, roughness: 0.22, metalness: 0.5 }),
    chrome: std({ color: 0xdddddd, roughness: 0.15, metalness: 1 }),
    lamp: std({ color: 0xfff4d6, emissive: 0xffd9a0, emissiveIntensity: 0 }),
    beacon: std({ color: 0xffa000, emissive: 0xff8a00, emissiveIntensity: 2 }),
    fence: std({ color: 0x9da3a6, alphaMap: meshTex, alphaTest: 0.5, transparent: false, side: THREE.DoubleSide, roughness: 0.5, metalness: 0.7 }),
    post: std({ color: 0x8c9294, roughness: 0.45, metalness: 0.7 }),
    board: std({ map: boardTex, roughness: 0.6 }),
    interior: std({ color: 0x000000, emissive: 0xffc98c, emissiveIntensity: 0 }),
    leaf: std({ color: 0x6f7d45, roughness: 0.9 }),
    bark: std({ color: 0x5b4635, roughness: 0.95 }),
    neighbour: std({ color: 0xd9d3c4, roughness: 0.6, metalness: 0.2 }),
    neighbourRoof: std({ color: 0x8e9798, roughness: 0.45, metalness: 0.5 }),
    pole: std({ color: 0x8a8174, roughness: 0.8 }),
    wire: new THREE.LineBasicMaterial({ color: 0x3a3a3a, transparent: true, opacity: 0.5 }),
  };
  M.fence.alphaMap.repeat.set(1, 1);

  // Large ground surfaces: break up the tiling with a second, much larger sample of the same texture.
  const antiTile = (mat, big) => {
    mat.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
        { vec4 macro = texture2D(map, vMapUv * ${big.toFixed(4)} + vec2(0.37, 0.11));
          vec4 macro2 = texture2D(map, vMapUv * ${(big * 0.31).toFixed(4)} + vec2(0.71, 0.53));
          diffuseColor.rgb *= clamp(1.0 + (macro.r - macro2.r) * 3.5 + (macro2.g - 0.7) * 0.0, 0.7, 1.3); }`);
    };
  };

  /* ---------- Geometry helpers ---------- */
  const shapeFrom = (pts) => { const s = new THREE.Shape(); pts.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y))); return s; };
  const iShape = (d, bf, tf, tw, yTop = d / 2) => {
    const b = yTop - d, h = bf / 2, w = tw / 2;
    return shapeFrom([[-h, b], [h, b], [h, b + tf], [w, b + tf], [w, yTop - tf], [h, yTop - tf], [h, yTop], [-h, yTop], [-h, yTop - tf], [-w, yTop - tf], [-w, b + tf], [-h, b + tf]]);
  };
  const zShape = (d, f, t) => shapeFrom([[-f, 0], [t / 2, 0], [t / 2, d - t], [f, d - t], [f, d], [-t / 2, d], [-t / 2, t], [-f, t]]);
  const extrude = (shape, len) => new THREE.ExtrudeGeometry(shape, { depth: len, bevelEnabled: false, steps: 1, curveSegments: 1 });
  const mesh = (geo, mat, cast = true, receive = true) => { const m = new THREE.Mesh(geo, mat); m.castShadow = cast; m.receiveShadow = receive; return m; };
  const boxGeo = (w, h, d, x = 0, y = 0, z = 0) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
  const box = (w, h, d, mat, x = 0, y = 0, z = 0, cast = true) => { const m = mesh(new THREE.BoxGeometry(w, h, d), mat, cast, true); m.position.set(x, y, z); return m; };
  const cyl = (rt, rb, h, seg, mat, x = 0, y = 0, z = 0) => { const m = mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat); m.position.set(x, y, z); return m; };
  const rodGeo = new THREE.CylinderGeometry(0.035, 0.035, 1, 6).translate(0, 0.5, 0);
  const rod = (a, b, mat = M.rod, geo = rodGeo) => {
    const dir = new THREE.Vector3().subVectors(b, a); const m = mesh(geo, mat);
    m.position.copy(a); m.scale.y = dir.length();
    m.quaternion.setFromUnitVectors(UP, dir.normalize());
    return m;
  };
  // Merge many meshes that share a material into one draw call
  const merged = (parts, mat, cast = true) => mesh(mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p))), mat, cast, true);

  // Trapezoidal profiled sheet (see the earlier version): local x across, y up the sheet, ribs on +z.
  const RIB = [[0, 0], [0.085, 0], [0.11, 1], [0.15, 1], [0.175, 0], [0.25, 0]];
  const sheetGeo = (width, bottom, top, out = 1, ribH = 0.035) => {
    const pos = [], nor = [], uv = [], pts = [];
    for (let u0 = 0; u0 < width - 1e-6; u0 += 0.25) RIB.forEach(([du, r], i) => { if (i || u0 === 0) pts.push([Math.min(width, u0 + du), r * ribH * out]); });
    for (let i = 0; i < pts.length - 1; i++) {
      const [ua, za] = pts[i], [ub, zb] = pts[i + 1];
      if (ub - ua < 1e-6) continue;
      const ba = bottom(ua), bb = bottom(ub), ta = top(ua), tb = top(ub);
      if (ta - ba < 0.01 && tb - bb < 0.01) continue;
      const dx = ub - ua, dz = zb - za, len = Math.hypot(dx, dz);
      const nx = -dz / len, nz = dx / len;
      pos.push(ua, ba, za, ub, bb, zb, ub, tb, zb, ua, ba, za, ub, tb, zb, ua, ta, za);
      uv.push(ua / 8, ba / 8, ub / 8, bb / 8, ub / 8, tb / 8, ua / 8, ba / 8, ub / 8, tb / 8, ua / 8, ta / 8);
      for (let k = 0; k < 6; k++) nor.push(nx, 0, nz);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    return g;
  };

  /* ---------- Animated building pieces ---------- */
  // Each piece travels along a short curve into place (lifted, tilted up or slid in), with a brief fade so nothing pops.
  const pieces = [];
  const piece = (obj, t0, t1, o = {}) => {
    const p = {
      obj, t0, t1, from: o.from || V(0, 4, 0), via: o.via || null, rot: o.rot || null, out: o.out || null, lift: o.lift || null,
      fade: o.fade ?? 0.12, base: obj.position.clone(), baseRot: obj.rotation.clone(), mats: [], meshes: [], alpha: -1, ease: o.ease || easeOut,
    };
    obj.traverse((m) => {
      if (!m.isMesh) return;
      const src = m.material;
      m.material = src.clone();
      m.material.userData.src = src;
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
  const tmpA = V(0, 0, 0), tmpB = V(0, 0, 0);
  let activeLift = null;
  const applyPieces = (prog, time = 0) => {
    activeLift = null;
    for (const p of pieces) {
      const t = clamp((prog - p.t0) / (p.t1 - p.t0));
      let a = p.fade > 0 ? clamp(t / p.fade) : (t > 0 ? 1 : 0);
      if (p.out) a *= 1 - clamp((prog - p.out[0]) / (p.out[1] - p.out[0]));
      p.obj.visible = a > 0.002;
      if (!p.obj.visible) continue;
      const e = p.ease(t), k = 1 - e;
      // Quadratic curve: from -> via -> rest
      if (p.via) {
        tmpA.copy(p.from).multiplyScalar(k * k).addScaledVector(p.via, 2 * k * e);
      } else tmpA.copy(p.from).multiplyScalar(k);
      p.obj.position.copy(p.base).add(tmpA);
      // A load on the hook swings gently in the air and is steadied by the tag lines before it lands
      let swayY = 0;
      if (p.lift && t > 0 && t < 1 && p.from.lengthSq() > 1) {
        const amp = Math.sin(Math.PI * clamp(t / 0.88)) * (1 - smooth(win(t, 0.7, 0.9)));
        const ph = p.t0 * 97;
        p.obj.position.x += Math.sin(time * 1.15 + ph) * 0.32 * amp;
        p.obj.position.z += Math.cos(time * 0.83 + ph) * 0.2 * amp;
        swayY = Math.sin(time * 0.6 + ph) * 0.06 * amp;
      }
      if (p.rot || swayY) {
        const rk = p.rot ? (p.rot.late ? 1 - smooth(clamp(t / 0.85)) : k) : 0;
        const r = p.rot || {};
        p.obj.rotation.set(p.baseRot.x + (r.x || 0) * rk, p.baseRot.y + (r.y || 0) * rk + swayY, p.baseRot.z + (r.z || 0) * rk);
      }
      setFade(p, a);
      if (p.lift && t > 0.02 && t < 0.985 && (!activeLift || p.t0 > activeLift.t0)) activeLift = p;
    }
  };

  // Story timeline: four stages of 0.25 each. S(stage, a, b) maps stage-local 0..1 to the whole story.
  const S = (i, a, b) => [(i + a) / STEPS, (i + b) / STEPS];
  const world = new THREE.Group();
  scene.add(world);

  /* ---------- Land: desert plain, low dunes, the Hajar-style ridges far away ---------- */
  const fbm = (x, z) => {
    let v = 0, a = 1, f = 1;
    for (let i = 0; i < 4; i++) { v += a * (Math.sin(x * 0.011 * f + i * 1.7) * Math.cos(z * 0.013 * f - i * 2.3)); a *= 0.5; f *= 2.03; }
    return v;
  };
  {
    const g = new THREE.PlaneGeometry(4200, 4200, 160, 160).rotateX(-Math.PI / 2);
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const d = Math.max(Math.abs(x - 20) / 1.4, Math.abs(z)); // keep the site and road area flat
      const fall = smooth(clamp((d - 90) / 260));
      pos.setY(i, GROUND - 0.02 + fall * (fbm(x, z) * 3.2 + 1.2));
    }
    g.computeVertexNormals();
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 4200 / 9, uv.getY(i) * 4200 / 9);
    const mat = std({ map: T.sand, normalMap: T.sandN, roughness: 1, metalness: 0, normalScale: new THREE.Vector2(0.8, 0.8) });
    antiTile(mat, 0.047);
    const land = mesh(g, mat, false, true);
    world.add(land);
  }
  {
    // Mountain ridges on the horizon, several layers so the haze gives depth
    const parts = [];
    [[1700, 120, 0.0, 70, 0.3], [2500, 230, 1.3, 90, 0.5], [3400, 330, 2.6, 110, 0.68]].forEach(([R, Hm, ph, seg, haze]) => {
      const g = new THREE.CylinderGeometry(R, R, 1, seg * 4, 6, true);
      const p = g.attributes.position;
      const fade = new Float32Array(p.count);
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), z = p.getZ(i), y = p.getY(i);
        const a = Math.atan2(z, x);
        let h = 0, amp = 1, fq = 3;
        for (let o = 0; o < 5; o++) { h += amp * Math.abs(Math.sin(a * fq + ph * (o + 1) + Math.sin(a * fq * 0.5 + o))); amp *= 0.52; fq *= 2.1; }
        // lower where the road and the near views look out, higher behind
        const mask = 0.35 + 0.65 * smooth(clamp((Math.cos(a - 2.4) + 1) / 2));
        const t = y + 0.5;
        const hh = Hm * mask * (0.25 + 0.75 * h / 1.8);
        p.setXYZ(i, x * (1 + 0.04 * (1 - t)), GROUND - 30 + t * (hh + 30), z * (1 + 0.04 * (1 - t)));
        // thicker haze at the foot of each ridge, so it rises out of the dust instead of sitting on it
        fade[i] = clamp(haze + (1 - haze) * Math.pow(1 - t, 1.6));
      }
      g.setAttribute('fade', new THREE.BufferAttribute(fade, 1));
      g.computeVertexNormals();
      parts.push(g);
    });
    const mat = mtnMat = new THREE.MeshBasicMaterial({ map: T.rock, side: THREE.DoubleSide, fog: false });
    mat.userData.haze = { value: new THREE.Color() };
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uHaze = mat.userData.haze;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float fade;\nvarying float vFade;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvFade = fade;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 uHaze;\nvarying float vFade;').replace('#include <opaque_fragment>', 'outgoingLight = mix(outgoingLight, uHaze, vFade);\n#include <opaque_fragment>');
    };
    T.rock.repeat.set(24, 1);
    world.add(mesh(mergeGeometries(parts), mat, false, false));
  }

  /* ---------- Site: slab, gravel pad, road, fence ---------- */
  const slab = new THREE.Mesh(new THREE.BoxGeometry(L + 1.6, 0.34, SPAN + 1.6), [M.slabEdge, M.slabEdge, M.slab, M.slabEdge, M.slabEdge, M.slabEdge]);
  slab.position.y = -0.17; slab.receiveShadow = true; slab.castShadow = true;
  world.add(slab);
  // Gravel pad with a soft edge into the sand
  const PAD = { x0: -54, x1: 44, z0: -30, z1: 34 };
  {
    const w = PAD.x1 - PAD.x0, d = PAD.z1 - PAD.z0;
    const edge = canvasTex(256, 256, (g, cw, ch) => {
      g.fillStyle = '#000'; g.fillRect(0, 0, cw, ch);
      const m = 14;
      g.filter = 'blur(9px)'; g.fillStyle = '#fff'; g.fillRect(m, m, cw - 2 * m, ch - 2 * m); g.filter = 'none';
    }, false);
    const mat = std({ map: T.gravel, normalMap: T.gravelN, alphaMap: edge, transparent: true, depthWrite: false, roughness: 1, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    mat.map = T.gravel.clone(); mat.map.repeat.set(w / 7, d / 7); mat.normalMap = T.gravelN.clone(); mat.normalMap.repeat.set(w / 7, d / 7);
    antiTile(mat, 0.13);
    // alpha map uses its own UVs: the edge texture is not repeated
    mat.onBeforeCompile = ((prev) => (sh) => { prev(sh); sh.fragmentShader = sh.fragmentShader.replace('#include <alphamap_fragment>', 'diffuseColor.a *= texture2D( alphaMap, vMapUv / vec2(' + (w / 7).toFixed(3) + ',' + (d / 7).toFixed(3) + ') ).g;'); })(mat.onBeforeCompile);
    const pad = mesh(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2), mat, false, true);
    pad.position.set((PAD.x0 + PAD.x1) / 2, GROUND + 0.015, (PAD.z0 + PAD.z1) / 2);
    pad.renderOrder = 1;
    world.add(pad);
  }
  // Concrete apron at the door; access road out to the highway; the highway across the plain
  world.add(box(9, 0.2, 12, M.slabEdge, L / 2 + 0.8 + 4.5, -0.22, 0, false));
  const ROAD_X0 = L / 2 + 9.8, HWY_X = 190;
  const roadMat = M.asphalt.clone();
  roadMat.map = T.asph.clone(); roadMat.map.repeat.set(1, 1); roadMat.normalMap = T.asphN.clone();
  const strip = (len, width, mat, x, z, rotY, rep) => {
    const m = mesh(new THREE.PlaneGeometry(width, len).rotateX(-Math.PI / 2), mat, false, true);
    m.rotation.y = rotY; m.position.set(x, GROUND + 0.03, z);
    if (rep && mat.map) { mat.map.repeat.set(width / 8, len / 8); if (mat.normalMap) mat.normalMap.repeat.copy(mat.map.repeat); }
    world.add(m); return m;
  };
  strip(HWY_X - ROAD_X0 + 6, 8, roadMat, (ROAD_X0 + HWY_X) / 2, 0, Math.PI / 2, true);
  const hwyMat = M.asphalt.clone(); hwyMat.map = T.asph.clone(); hwyMat.normalMap = T.asphN.clone();
  strip(4000, 16, hwyMat, HWY_X + 8, 0, 0, true);
  // Lane markings: dashes as one merged mesh
  {
    const parts = [];
    for (let x = ROAD_X0 + 10; x < HWY_X - 4; x += 9) parts.push(new THREE.PlaneGeometry(4, 0.16).rotateX(-Math.PI / 2).translate(x, 0, 0));
    for (let z = -1990; z < 1990; z += 12) parts.push(new THREE.PlaneGeometry(0.18, 5).rotateX(-Math.PI / 2).translate(HWY_X + 8, 0, z));
    for (const s of [-1, 1]) parts.push(new THREE.PlaneGeometry(0.2, 4000).rotateX(-Math.PI / 2).translate(HWY_X + 8 + s * 7.3, 0, 0));
    const m = mesh(mergeGeometries(parts), std({ color: 0xeee9da, roughness: 0.7 }), false, true);
    m.position.y = GROUND + 0.045; world.add(m);
  }
  // Soft contact shade so the slab sits on the ground
  {
    const shadeTex = canvasTex(256, 128, (g, w, h) => {
      const gr = g.createRadialGradient(w / 2, h / 2, 10, w / 2, h / 2, w / 2);
      gr.addColorStop(0, 'rgba(60,50,35,.3)'); gr.addColorStop(0.55, 'rgba(60,50,35,.14)'); gr.addColorStop(1, 'rgba(60,50,35,0)');
      g.fillStyle = gr; g.fillRect(0, 0, w, h);
    });
    const shade = mesh(new THREE.PlaneGeometry(L + 16, SPAN + 16).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: shadeTex, transparent: true, depthWrite: false }), false, false);
    shade.position.y = GROUND + 0.025; shade.renderOrder = 2; world.add(shade);
  }
  // Chain-link site fence with a gate gap where the road comes in
  {
    const H = 2.2, panels = [], posts = [];
    const run = (ax, az, bx, bz) => {
      const len = Math.hypot(bx - ax, bz - az), n = Math.round(len / 3);
      for (let i = 0; i <= n; i++) posts.push([ax + (bx - ax) * i / n, az + (bz - az) * i / n]);
      const g = new THREE.PlaneGeometry(len, H);
      const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * len / 0.12, uv.getY(i) * H / 0.12);
      g.rotateY(-Math.atan2(bz - az, bx - ax)).translate((ax + bx) / 2, GROUND + H / 2, (az + bz) / 2);
      panels.push(g);
    };
    const fx0 = PAD.x0 + 2, fx1 = PAD.x1 - 1, fz0 = PAD.z0 + 2, fz1 = PAD.z1 - 2;
    run(fx0, fz0, fx1, fz0); run(fx0, fz1, fx1, fz1); run(fx0, fz0, fx0, fz1);
    run(fx1, fz0, fx1, -6.5); run(fx1, 6.5, fx1, fz1);
    M.fence.alphaMap.repeat.set(1, 1);
    const fence = mesh(mergeGeometries(panels), M.fence, true, false);
    world.add(fence);
    const postGeo = new THREE.CylinderGeometry(0.04, 0.04, H + 0.1, 6);
    const inst = new THREE.InstancedMesh(postGeo, M.post, posts.length);
    const d = new THREE.Object3D();
    posts.forEach(([x, z], i) => { d.position.set(x, GROUND + H / 2, z); d.updateMatrix(); inst.setMatrixAt(i, d.matrix); });
    inst.castShadow = true; world.add(inst);
    // Site board by the gate
    const b = new THREE.Group();
    b.add(box(4.2, 2.1, 0.08, M.board, 0, 2.35, 0));
    b.add(box(0.1, 3.4, 0.1, M.post, -1.8, 1.7, -0.08), box(0.1, 3.4, 0.1, M.post, 1.8, 1.7, -0.08));
    b.position.set(fx1 + 1.2, GROUND, 11); b.rotation.y = Math.PI / 2 - 0.25;
    world.add(b);
  }

  /* ---------- Foundations: base plates, grout and anchor bolts ---------- */
  const colXs = []; for (let f = 0; f <= BAYS; f++) colXs.push(X0 + f * BAY);
  const basePoints = [];
  const fdn = {};
  colXs.forEach((x) => [-1, 1].forEach((s) => basePoints.push([x, s * (HALF - COL_D / 2)])));
  [X0, X0 + L].forEach((x) => [-5, 5].forEach((z) => basePoints.push([x, z])));
  {
    const dm = new THREE.Object3D();
    const plates = new THREE.InstancedMesh(new THREE.BoxGeometry(0.46, 0.04, 0.78), M.plate, basePoints.length);
    const pads = new THREE.InstancedMesh(new THREE.BoxGeometry(0.62, 0.03, 0.94), M.grout, basePoints.length);
    const bolts = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.035, 0.035, 0.12, 6), M.rod, basePoints.length * 4);
    basePoints.forEach(([x, z], i) => {
      dm.position.set(x, 0.035, z); dm.updateMatrix(); plates.setMatrixAt(i, dm.matrix);
      dm.position.set(x, 0.015, z); dm.updateMatrix(); pads.setMatrixAt(i, dm.matrix);
      [[-0.15, -0.3], [0.15, -0.3], [-0.15, 0.3], [0.15, 0.3]].forEach(([dx, dz], j) => { dm.position.set(x + dx, 0.08, z + dz); dm.updateMatrix(); bolts.setMatrixAt(i * 4 + j, dm.matrix); });
    });
    [plates, pads, bolts].forEach((m) => { m.receiveShadow = true; m.castShadow = m !== pads; world.add(m); });
    Object.assign(fdn, { plates, pads, bolts });
  }

  /* ---------- Opening: setting out, formwork and the slab pour (before the first frame) ---------- */
  // Profile boards at the corners with string lines between them, then timber formwork round the slab edge.
  const setOut = new THREE.Group();
  {
    const ox = L / 2 + 2.4, oz = HALF + 2.4;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const cx = sx * ox, cz = sz * oz;
      for (const [dx, dz] of [[-sx * 1.4, 0], [0, -sz * 1.4]]) {
        setOut.add(box(0.07, 0.9, 0.07, M.timber, cx + dx, GROUND + 0.45, cz + dz));
      }
      setOut.add(box(0.07, 0.9, 0.07, M.timber, cx, GROUND + 0.45, cz));
      setOut.add(box(1.5, 0.12, 0.03, M.timber, cx - sx * 0.7, GROUND + 0.78, cz));
      setOut.add(box(0.03, 0.12, 1.5, M.timber, cx, GROUND + 0.78, cz - sz * 0.7));
    }
    const line = std({ color: 0xf4f1e8, roughness: 0.8 });
    const sl = L / 2 + 1.6, sz2 = HALF + 1.6;
    setOut.add(box(sl * 2 + 2, 0.015, 0.015, line, 0, GROUND + 0.8, sz2, false), box(sl * 2 + 2, 0.015, 0.015, line, 0, GROUND + 0.8, -sz2, false));
    setOut.add(box(0.015, 0.015, sz2 * 2 + 2, line, sl, GROUND + 0.8, 0, false), box(0.015, 0.015, sz2 * 2 + 2, line, -sl, GROUND + 0.8, 0, false));
    // grid pegs on every column line
    colXs.forEach((x) => [-1, 1].forEach((sg) => setOut.add(box(0.05, 0.35, 0.05, M.timber, x, GROUND + 0.17, sg * (HALF + 0.9)))));
    world.add(setOut);
  }
  const forms = new THREE.Group();
  {
    const fw = L + 1.6, fd = SPAN + 1.6;
    forms.add(box(fw + 0.1, 0.4, 0.05, M.timber, 0, -0.14, fd / 2 + 0.03), box(fw + 0.1, 0.4, 0.05, M.timber, 0, -0.14, -fd / 2 - 0.03));
    forms.add(box(0.05, 0.4, fd, M.timber, fw / 2 + 0.03, -0.14, 0), box(0.05, 0.4, fd, M.timber, -fw / 2 - 0.03, -0.14, 0));
    // stakes holding the boards
    for (let x = -fw / 2; x <= fw / 2 + 0.01; x += 3) for (const sg of [-1, 1]) forms.add(box(0.06, 0.55, 0.06, M.timber, x, -0.1, sg * (fd / 2 + 0.12)));
    world.add(forms);
  }
  const slabWet = new THREE.Color(0.55, 0.53, 0.5), slabDry = M.slab.color.clone();
  const edgeDry = M.slabEdge.color.clone();
  // pre runs 0..1 through the opening; the slab rises out of the pad like a pour and dries from dark to pale
  const applyPrelude = (pre) => {
    setOut.visible = pre < 0.97;
    setOut.position.y = pre < 0.06 ? -1 + smooth(pre / 0.06) : 0;
    forms.visible = pre > 0.16 && pre < 0.96;
    forms.position.y = -0.5 * (1 - smooth(win(pre, 0.16, 0.26))) - 0.5 * smooth(win(pre, 0.86, 0.96));
    const pour = smooth(win(pre, 0.28, 0.66));
    slab.visible = pour > 0.002;
    slab.scale.y = Math.max(0.02, pour);
    slab.position.y = -0.34 + 0.17 * slab.scale.y;
    const dry = smooth(win(pre, 0.55, 0.98));
    M.slab.color.copy(slabWet).lerp(slabDry, dry);
    M.slabEdge.color.copy(slabWet).lerp(edgeDry, dry);
    M.slab.roughness = lerp(0.55, 1, dry);
    // anchor bolts set in the wet concrete, then grout and base plates
    const b = smooth(win(pre, 0.6, 0.7));
    fdn.bolts.visible = b > 0.01; fdn.bolts.scale.y = Math.max(0.01, b);
    const pl = smooth(win(pre, 0.74, 0.88));
    fdn.pads.visible = fdn.plates.visible = pl > 0.01;
    fdn.pads.scale.y = fdn.plates.scale.y = Math.max(0.01, pl);
  };

  /* ---------- Stage 1: primary frames (columns tilted up, rafters lifted in) ---------- */
  const colGeo = extrude(iShape(COL_D, 0.28, 0.022, 0.012), EAVE - 0.05).rotateX(-Math.PI / 2);
  const rafGeo = extrude(iShape(RAF_D, 0.25, 0.02, 0.01, 0), RAFTER + 0.02);
  const haunchGeo = extrude(shapeFrom([[0, 0], [1.9, 0], [0, -0.42]]), 0.012).translate(0, 0, -0.006).rotateY(-Math.PI / 2);
  const stiffGeo = new THREE.BoxGeometry(0.26, 0.012, 0.5);
  const kneePlate = new THREE.BoxGeometry(0.3, 1.05, 0.04);
  const apexPlate = new THREE.BoxGeometry(0.28, 0.75, 0.06);
  const frameStart = [];
  for (let f = 0; f <= BAYS; f++) {
    const x = colXs[f];
    const a = 0.02 + f * 0.0215, b = a + 0.05; // whole story units
    frameStart.push(a);
    for (const s of [-1, 1]) {
      const g = new THREE.Group();
      const c = mesh(colGeo, M.frame); g.add(c);
      const st = mesh(stiffGeo, M.plate); st.position.set(0, EAVE - 0.6, 0); g.add(st);
      g.position.set(x, 0.055, s * (HALF - COL_D / 2));
      world.add(g);
      piece(g, a + (s > 0 ? 0 : 0.008), b + (s > 0 ? 0 : 0.008), { from: V(0, 0, 0), rot: { x: s * Math.PI * 0.47 }, ease: easeInOut, fade: 0.06, lift: V(0, EAVE - 0.2, 0) });
    }
    if (f === 0 || f === BAYS) {
      for (const z of [-5, 5]) {
        const h = roofY(z) - RAF_D / COS - 0.06;
        const w = mesh(extrude(iShape(0.4, 0.2, 0.016, 0.01), h).rotateX(-Math.PI / 2).rotateY(Math.PI / 2), M.frame);
        w.position.set(x, 0.055, z); world.add(w);
        piece(w, b + 0.02, b + 0.045, { from: V(0, 5, 0), fade: 0.15 });
      }
    }
    // Rafters, haunches and plates lifted as one assembly, beside the frame line, then eased in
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
    const dx = f === 0 ? 2.6 : -2.6;
    piece(raf, b + 0.004, b + 0.05, { from: V(dx, -(RIDGE - 0.9), 0), via: V(dx, 1.6, 0), rot: { y: 0.3, late: true }, fade: 0.08, lift: V(0, RIDGE + 0.35, 0), ease: (t) => t * t * (3 - 2 * t) });
  }
  const FRAMES_END = frameStart[BAYS] + 0.1;

  // Steel stock on timber bearers in the laydown area, used up as the frames go up
  const LAY = V(-14, 0, 16.5);
  {
    const stockBeam = extrude(iShape(0.45, 0.22, 0.02, 0.012), 9).rotateY(Math.PI / 2).translate(-4.5, 0, 0).rotateX(Math.PI / 2);
    for (let i = 0; i < 12; i++) {
      const row = i < 5 ? 0 : i < 9 ? 1 : 2, col = i < 5 ? i : i < 9 ? i - 5 : i - 9;
      const g = new THREE.Group(); g.add(mesh(stockBeam, M.frame));
      g.position.set(LAY.x, -0.055 + row * 0.235, LAY.z - 1.1 + col * 0.48 + row * 0.24);
      world.add(g);
      const o = 0.02 + (11 - i) * 0.0145;
      piece(g, -1, -0.5, { from: V(0, 0, 0), out: [o, o + 0.012] });
    }
    const g = new THREE.Group();
    for (const dx of [-3, 3]) g.add(box(0.15, 0.15, 3.2, M.timber, LAY.x + dx, -0.24, LAY.z));
    world.add(g);
    piece(g, -1, -0.5, { from: V(0, 0, 0), out: [FRAMES_END, FRAMES_END + 0.02] });
  }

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
      piece(m, ...S(1, d, d + 0.16), { from: V(0, -(roofY(z) - 0.6), side * 4), via: V(0, 1.6, side * 1.5), lift: V(0, 0.45, 0), fade: 0.1, ease: smooth });
    }
  });
  const girtSeg = (z0, z1) => extrude(zShape(0.2, 0.07, 0.01), z1 - z0).translate(0, 0, z0);
  [1.5, 3.3, 5.1, 6.75].forEach((h, i) => {
    for (const side of [-1, 1]) {
      const m = mesh(purlinGeo, M.galv);
      m.rotation.x = side * Math.PI / 2;
      m.position.set(0, h, side * HALF);
      world.add(m);
      piece(m, ...S(1, 0.36 + i * 0.05, 0.56 + i * 0.05), { from: V(0, 1.2, side * 3), fade: 0.15 });
    }
    if (h > EAVE - 0.4) return;
    for (const end of [-1, 1]) {
      const segs = end > 0 && h < 5.4 ? [[-HALF - 0.05, -3.2], [3.2, HALF + 0.05]] : [[-HALF - 0.05, HALF + 0.05]];
      const g = new THREE.Group();
      segs.forEach(([z0, z1]) => { const m = mesh(girtSeg(z0, z1), M.galv); m.rotation.z = -end * Math.PI / 2; g.add(m); });
      g.position.set(end * (L / 2 + 0.14), h, 0);
      world.add(g);
      piece(g, ...S(1, 0.46 + i * 0.05, 0.66 + i * 0.05), { from: V(end * 3, 1.2, 0), fade: 0.15 });
    }
  });
  // Rod bracing in the end bays, side walls and roof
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
      piece(g, ...S(1, d, d + 0.2), { from: V(0, 2, 0), fade: 0.25 });
    }
  });
  for (const side of [-1, 1]) {
    const m = box(PLEN, 0.2, 0.16, M.galv, 0, EAVE + 0.05, side * (HALF + 0.05));
    world.add(m);
    piece(m, ...S(1, 0.3, 0.48), { from: V(0, -4, side * 2), via: V(0, 1, side), fade: 0.12, lift: V(0, 0.4, 0) });
  }
  // Purlin bundles, used up during stage 2
  const PUR_STOCK = V(12, 0, 17);
  for (let i = 0; i < 6; i++) {
    const g = new THREE.Group();
    g.add(mesh(new THREE.BoxGeometry(8, 0.2, 0.32), M.galv));
    g.position.set(PUR_STOCK.x, -0.065 + Math.floor(i / 3) * 0.21, PUR_STOCK.z + (i % 3) * 0.36);
    world.add(g);
    piece(g, -1, -0.5, { from: V(0, 0, 0), out: S(1, 0.05 + (5 - i) * 0.1, 0.12 + (5 - i) * 0.1) });
  }
  {
    const g = new THREE.Group();
    for (const dx of [-3, 3]) g.add(box(0.15, 0.15, 1.4, M.timber, PUR_STOCK.x + dx, -0.24, PUR_STOCK.z + 0.36));
    world.add(g);
    piece(g, -1, -0.5, { from: V(0, 0, 0), out: S(1, 0.62, 0.68) });
  }

  /* ---------- Stage 3: wall cladding ---------- */
  const WALL_TOP = EAVE + 0.16;
  const wallMat = M.wall;
  for (let bay = 0; bay < BAYS; bay++) {
    for (const side of [-1, 1]) {
      const ext0 = bay === 0 ? 0.38 : 0, ext1 = bay === BAYS - 1 ? 0.38 : 0;
      const m = mesh(sheetGeo(BAY + ext0 + ext1, () => 0.02, () => WALL_TOP, side), wallMat, true, true);
      m.position.set(X0 + bay * BAY - ext0, 0, side * (HALF + SKIN));
      world.add(m);
      const order = side > 0 ? bay : BAYS - 1 - bay;
      const d = 0.03 + order * 0.07 + (side < 0 ? 0.035 : 0);
      piece(m, ...S(2, d, d + 0.16), { from: V(0, -WALL_TOP + 0.4, side * 1.4), via: V(0, 0.4, side * 0.9), fade: 0.1, ease: smooth });
    }
  }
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
    const m = mesh(sheetGeo(GW, bottom, top, -end), wallMat, true, true);
    m.rotation.y = -Math.PI / 2;
    m.position.set(end * (L / 2 + 0.38), 0, -GW / 2);
    world.add(m);
    piece(m, ...S(2, front ? 0.62 : 0.5, front ? 0.86 : 0.74), { from: V(end * 2, -4, 0), via: V(end * 1.2, 0.5, 0), fade: 0.12, ease: smooth });
  }
  for (const ex of [-1, 1]) for (const ez of [-1, 1]) {
    const m = box(0.16, WALL_TOP, 0.16, M.trim, ex * (L / 2 + 0.4), WALL_TOP / 2, ez * (HALF + SKIN + 0.03));
    world.add(m);
    piece(m, ...S(2, 0.82, 0.96), { from: V(0, 2, 0), fade: 0.2 });
  }
  // Sheet pallets near the apron, used up during cladding and roofing
  const SHEET_STOCK = V(27, 0, 18.5);
  [M.wall, M.wall, M.roof, M.roof].forEach((mat, i) => {
    const g = new THREE.Group();
    g.add(box(1.2, 0.14, 6.2, M.timber, 0, -0.25, 0));
    const sh = mesh(sheetGeo(1.0, () => 0, () => 6, 1, 0.03), mat);
    for (let k = 0; k < 6; k++) {
      const s = sh.clone();
      s.rotation.set(-Math.PI / 2, 0, 0);
      s.position.set(-0.5, -0.16 + k * 0.045, 3);
      g.add(s);
    }
    g.position.set(SHEET_STOCK.x + i * 1.6, 0, SHEET_STOCK.z);
    world.add(g);
    const inn = 0.475 + i * 0.01;
    const out = i < 2 ? S(2, 0.25 + i * 0.3, 0.32 + i * 0.3) : S(3, 0.15 + (i - 2) * 0.3, 0.22 + (i - 2) * 0.3);
    piece(g, inn, inn + 0.04, { from: V(0, 1.6, 0), out, fade: 0.2 });
  });

  /* ---------- Stage 4: roof, trims, ventilators, doors ---------- */
  const OVER_EAVE = 0.45, OVER_GABLE = 0.55;
  const roofLen = RAFTER + (SKIN + OVER_EAVE) / COS + 0.05;
  const eaveY = (side) => roofY(side * HALF) - (SKIN + OVER_EAVE) * TAN + PURLIN;
  const skylights = [];
  for (let bay = 0; bay < BAYS; bay++) {
    for (const side of [-1, 1]) {
      const ext0 = bay === 0 ? OVER_GABLE : 0, ext1 = bay === BAYS - 1 ? OVER_GABLE : 0;
      const w = BAY + ext0 + ext1;
      const holder = new THREE.Group();
      holder.add(mesh(sheetGeo(w, () => 0, () => roofLen, side), M.roof, true, true));
      if (bay % 2 === 1) {
        const sk = mesh(sheetGeo(1.0, () => 2.2, () => roofLen - 1.4, side, 0.04), M.skylight, false);
        sk.position.set(w / 2 - 0.5, 0, side * 0.004);
        holder.add(sk); skylights.push(sk);
      }
      holder.rotation.x = side > 0 ? PITCH - Math.PI / 2 : Math.PI / 2 - PITCH;
      holder.position.set(X0 + bay * BAY - ext0, eaveY(side) + 0.01, side * (HALF + SKIN + OVER_EAVE));
      world.add(holder);
      const order = side > 0 ? bay : BAYS - 1 - bay;
      const d = 0.02 + order * 0.055 + (side < 0 ? 0.03 : 0);
      piece(holder, ...S(3, d, d + 0.16), { from: V(0, -2, side * 5), via: V(0, 1.8, side * 2.2), fade: 0.12, ease: smooth });
    }
  }
  const RL = L + 2 * OVER_GABLE + 0.1;
  {
    const ridge = new THREE.Group();
    for (const side of [-1, 1]) {
      const cap = box(RL, 0.04, 0.42, M.trim);
      cap.rotation.x = side * PITCH; cap.position.set(0, RIDGE + PURLIN + 0.09, side * 0.19);
      ridge.add(cap);
    }
    world.add(ridge);
    piece(ridge, ...S(3, 0.6, 0.74), { from: V(0, 2.5, 0), fade: 0.2 });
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
    piece(trims, ...S(3, 0.64, 0.8), { from: V(0, 2, 0), fade: 0.2 });
  }
  // Turbine ventilators along the ridge: they spin in the breeze
  const vents = [];
  {
    const finGeo = [];
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      finGeo.push(new THREE.BoxGeometry(0.02, 0.42, 0.16).rotateY(-a + 0.5).translate(Math.cos(a) * 0.28, 0, Math.sin(a) * 0.28));
    }
    const fins = mergeGeometries(finGeo);
    [-15, -5, 5, 15].forEach((x, i) => {
      const g = new THREE.Group();
      g.add(cyl(0.2, 0.24, 0.3, 12, M.galv, 0, 0.15, 0));
      const head = new THREE.Group();
      head.add(mesh(fins, M.galv));
      head.add(mesh(new THREE.SphereGeometry(0.3, 14, 6, 0, Math.PI * 2, 0, Math.PI / 2), M.galv).translateY(0.2));
      head.position.y = 0.52; g.add(head);
      g.position.set(x, RIDGE + PURLIN + 0.1, 0);
      world.add(g);
      piece(g, ...S(3, 0.74 + i * 0.02, 0.84 + i * 0.02), { from: V(0, 3, 0), fade: 0.2 });
      vents.push(head);
    });
  }
  // Roller shutter that opens at handover, a lit interior behind it, and a personnel door
  const door = new THREE.Group();
  const shutterPivot = new THREE.Group(); shutterPivot.position.set(0, DOOR_H + 0.02, 0);
  const shutter = box(0.06, DOOR_H - 0.1, DOOR_W - 0.1, M.shutter, 0, -(DOOR_H - 0.1) / 2, 0);
  shutterPivot.add(shutter); door.add(shutterPivot);
  door.add(box(0.5, 0.5, DOOR_W + 0.3, M.trim, 0.12, DOOR_H + 0.15, 0));
  for (const s of [-1, 1]) door.add(box(0.14, DOOR_H, 0.14, M.trim, 0.05, DOOR_H / 2, s * (DOOR_W / 2 + 0.06)));
  door.add(box(0.08, PD[2], PD[1] - PD[0], M.door, 0, PD[2] / 2 + 0.02, (PD[0] + PD[1]) / 2));
  door.add(box(0.1, 0.12, PD[1] - PD[0] + 0.2, M.trim, 0.03, PD[2] + 0.06, (PD[0] + PD[1]) / 2));
  door.position.set(L / 2 + 0.42, 0, 0);
  world.add(door);
  piece(door, ...S(3, 0.7, 0.86), { from: V(0, 3, 0), fade: 0.2 });
  const interior = mesh(new THREE.PlaneGeometry(DOOR_W - 0.2, DOOR_H - 0.1).rotateY(Math.PI / 2), M.interior, false, false);
  interior.position.set(L / 2 - 0.6, DOOR_H / 2, 0);
  world.add(interior);
  const doorLight = new THREE.PointLight(0xffc98c, 0, 22, 1.6);
  doorLight.position.set(L / 2 + 1.5, 3, 0);
  world.add(doorLight);

  /* ---------- Site life and context ---------- */
  const cabin = (mat, x, z, ry, lit) => {
    const g = new THREE.Group();
    g.add(box(6.06, 2.59, 2.44, mat, 0, 1.3, 0));
    g.add(box(6.2, 0.08, 2.6, M.white, 0, 2.62, 0));
    g.add(box(0.9, 2.0, 0.05, M.dark, 1.5, 1.05, 1.24, false));
    const w = box(1.2, 0.9, 0.05, lit, -1.2, 1.55, 1.24, false); g.add(w);
    g.add(box(0.6, 0.45, 0.5, M.white, -2.3, 2.1, 1.45)); // AC unit
    g.position.set(x, GROUND, z); g.rotation.y = ry;
    world.add(g);
  };
  const cabinWin = std({ color: 0x24333b, roughness: 0.1, metalness: 0.6, emissive: 0xffd7a0, emissiveIntensity: 0 });
  cabin(M.cabinA, -38, 18, 0.06, cabinWin);
  cabin(M.cabinB, -38.4, 21.6, 0.06, cabinWin);
  cabin(M.cabinA, -30.5, 25.5, Math.PI / 2 + 0.04, cabinWin);
  // Portable toilets and a water tank
  for (let i = 0; i < 2; i++) { const t = box(1.1, 2.3, 1.1, std({ color: 0x2e6aa0, roughness: 0.5 }), -45 + i * 1.3, GROUND + 1.15, 24); world.add(t); }
  world.add(cyl(1.1, 1.1, 2.2, 18, M.white, -46, GROUND + 1.1, 16));
  const coneGeo = new THREE.CylinderGeometry(0.04, 0.2, 0.7, 10).translate(0, 0.35, 0);
  [[35.5, 6.4], [35.5, -6.4], [40, 6.4], [40, -6.4], [-20, 12.6], [-8, 12.6], [4, 12.6], [16, 12.6]].forEach(([x, z]) => { const c = mesh(coneGeo, M.cone); c.position.set(x, GROUND, z); world.add(c); });
  // Lighting towers that come on at dusk
  const lampHeads = [];
  [[-40, -24], [36, 26], [-40, 28]].forEach(([x, z]) => {
    const g = new THREE.Group();
    g.add(box(2.2, 1.1, 1.4, std({ color: 0xe9d54a, roughness: 0.5 }), 0, 0.75, 0));
    g.add(rod(V(0, 1.2, 0), V(0, 9, 0), M.post, new THREE.CylinderGeometry(0.08, 0.1, 1, 8).translate(0, 0.5, 0)));
    const h = new THREE.Group();
    for (let i = 0; i < 4; i++) { const l = box(0.55, 0.4, 0.12, M.lamp, -0.9 + i * 0.6, 0, 0, false); h.add(l); }
    h.position.set(0, 9.1, 0); g.add(h);
    g.position.set(x, GROUND, z); g.lookAt(0, GROUND, 0); world.add(g);
    lampHeads.push(h);
  });
  // Windsock
  const sock = new THREE.Group();
  {
    const g = new THREE.Group();
    g.add(rod(V(0, 0, 0), V(0, 6, 0), M.post, new THREE.CylinderGeometry(0.05, 0.06, 1, 8).translate(0, 0.5, 0)));
    const cone = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.32, 1.8, 14, 4, true).rotateZ(Math.PI / 2).translate(-0.9, 0, 0), std({ color: 0xf05a1c, roughness: 0.7, side: THREE.DoubleSide }));
    cone.castShadow = true;
    sock.add(cone); sock.position.y = 6; g.add(sock);
    g.position.set(-47, GROUND, 4); world.add(g);
  }
  // Ghaf-style trees and low shrubs scattered on the plain
  {
    const trunk = [], canopy = [];
    seed = 19;
    for (let i = 0; i < 46; i++) {
      const a = rnd() * Math.PI * 2, r = 70 + rnd() * 380;
      const x = Math.cos(a) * r * 1.3 + 10, z = Math.sin(a) * r;
      if (Math.abs(z) < 14 && x > 30) continue;
      if (Math.abs(x - HWY_X - 8) < 16) continue;
      const s = 0.7 + rnd() * 0.8;
      trunk.push(new THREE.CylinderGeometry(0.12 * s, 0.22 * s, 2.6 * s, 6).translate(x, GROUND + 1.3 * s, z));
      for (let k = 0; k < 3; k++) {
        const c = new THREE.IcosahedronGeometry(1.6 * s * (0.7 + rnd() * 0.5), 1);
        c.scale(1.5, 0.55, 1.5);
        c.translate(x + (rnd() - 0.5) * 2 * s, GROUND + 2.9 * s + rnd() * 0.5, z + (rnd() - 0.5) * 2 * s);
        canopy.push(c);
      }
    }
    for (let i = 0; i < 160; i++) {
      const a = rnd() * Math.PI * 2, r = 40 + rnd() * 300;
      const x = Math.cos(a) * r * 1.4, z = Math.sin(a) * r;
      if ((x > PAD.x0 - 2 && x < PAD.x1 + 2 && z > PAD.z0 - 2 && z < PAD.z1 + 2) || Math.abs(z) < 7 || Math.abs(x - HWY_X - 8) < 12) continue;
      const c = new THREE.IcosahedronGeometry(0.35 + rnd() * 0.45, 0); c.scale(1.4, 0.6, 1.4); c.translate(x, GROUND + 0.15, z);
      canopy.push(c);
    }
    world.add(merged(trunk, M.bark), merged(canopy, M.leaf));
  }
  // Neighbouring industrial units: the site sits in an industrial area
  {
    const walls = [], roofs = [];
    [[-230, -150, 60, 26, 8], [-300, 60, 40, 30, 7], [90, -230, 70, 30, 10], [-140, -260, 50, 24, 7], [300, -90, 80, 36, 11], [290, 130, 55, 30, 8], [-40, -330, 90, 40, 12], [-380, -60, 70, 30, 9], [180, -330, 60, 25, 8], [-260, -330, 45, 22, 7], [40, -440, 70, 30, 9], [-460, 120, 60, 28, 8]].forEach(([x, z, l, w, h]) => {
      walls.push(boxGeo(l, h, w, x, GROUND + h / 2, z));
      const r = new THREE.CylinderGeometry(w * 0.56, w * 0.56, l, 3, 1).rotateZ(Math.PI / 2).rotateX(Math.PI / 6);
      r.scale(1, 0.18, 1); r.translate(x, GROUND + h + 0.4, z);
      roofs.push(r);
    });
    world.add(merged(walls, M.neighbour), merged(roofs, M.neighbourRoof));
  }
  // Power line along the highway
  {
    const poles = [], pts = [];
    for (let z = -1600; z <= 1600; z += 60) {
      const x = HWY_X + 22;
      poles.push(new THREE.CylinderGeometry(0.14, 0.2, 11, 6).translate(x, GROUND + 5.5, z), boxGeo(0.12, 0.12, 2.6, x, GROUND + 10.4, z).rotateY(0));
      pts.push(V(x, GROUND + 10.5, z));
    }
    world.add(merged(poles, M.pole));
    for (const dz of [-1.1, 0, 1.1]) {
      const g = new THREE.BufferGeometry();
      const arr = [];
      for (let i = 0; i < pts.length - 1; i++) {
        for (let k = 0; k < 8; k++) {
          const t0 = k / 8, t1 = (k + 1) / 8;
          const sag = (t) => -1.4 * 4 * t * (1 - t);
          arr.push(pts[i].x + dz * 0, pts[i].y + sag(t0), lerp(pts[i].z, pts[i + 1].z, t0), pts[i].x, pts[i].y + sag(t1), lerp(pts[i].z, pts[i + 1].z, t1));
        }
      }
      g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
      const l = new THREE.LineSegments(g, M.wire); l.position.x = dz; world.add(l);
    }
  }

  /* ---------- Vehicles ---------- */
  const wheel = (r, w) => {
    const g = new THREE.Group();
    g.add(mesh(new THREE.CylinderGeometry(r, r, w, 18).rotateX(Math.PI / 2), M.tyre));
    g.add(mesh(new THREE.CylinderGeometry(r * 0.55, r * 0.55, w + 0.02, 12).rotateX(Math.PI / 2), M.rim));
    return g;
  };
  // Articulated flatbed: tractor + trailer. Origin of each at its rear axle, facing +x.
  const makeTruck = (cabMat, load) => {
    const tractor = new THREE.Group(), trailer = new THREE.Group(), wheels = [];
    tractor.add(box(5.8, 0.5, 2.3, M.dark, 1.6, 1.0, 0));
    tractor.add(box(2.1, 2.5, 2.45, cabMat, 3.6, 2.35, 0));
    tractor.add(box(0.06, 1.0, 2.1, M.glass, 4.66, 2.85, 0, false));
    tractor.add(box(0.5, 0.6, 2.35, M.chrome, 4.75, 1.25, 0));
    tractor.add(box(1.3, 0.9, 2.5, cabMat, 2.3, 3.25, 0));
    for (const s of [-1, 1]) tractor.add(box(0.06, 0.6, 0.06, M.dark, 4.4, 3.0, s * 1.35));
    const bc = box(0.28, 0.14, 0.28, M.beacon, 3.6, 3.7, 0, false); tractor.add(bc);
    for (const [x, r] of [[4.3, 0.55], [0, 0.55], [-1.3, 0.55]]) for (const s of [-1, 1]) { const w = wheel(r, 0.45); w.position.set(x, r, s * 1.0); tractor.add(w); wheels.push(w); }
    trailer.add(box(12.6, 0.35, 2.5, M.dark, 3.5, 1.45, 0));
    trailer.add(box(12.6, 0.08, 2.5, std({ color: 0x6b6158, roughness: 0.9 }), 3.5, 1.66, 0));
    for (const x of [0, -1.3, -2.6]) for (const s of [-1, 1]) { const w = wheel(0.55, 0.45); w.position.set(x + 0.8, 0.55, s * 1.0); trailer.add(w); wheels.push(w); }
    if (load) trailer.add(load);
    return { tractor, trailer, wheels, beacon: bc };
  };
  // Paths follow the roads; the truck's position along a path is set by the story or the clock.
  const pathFrom = (pts) => new THREE.CatmullRomCurve3(pts.map(([x, z]) => V(x, GROUND, z)), false, 'catmullrom', 0.3);
  const placeTruck = (tr, curve, u, alive) => {
    tr.tractor.visible = tr.trailer.visible = alive;
    if (!alive) return;
    const len = curve.getLength();
    const uu = clamp(u);
    const p = curve.getPointAt(uu), pt = curve.getPointAt(clamp(uu + 0.5 / len));
    tr.tractor.position.copy(p); tr.tractor.lookAt(pt); tr.tractor.rotateY(-Math.PI / 2);
    const hitchU = clamp(uu + 0.3 / len - 0.0001), back = clamp(uu - 8.5 / len);
    const h = curve.getPointAt(hitchU), q = curve.getPointAt(back);
    tr.trailer.position.copy(q).lerp(h, 0.08); tr.trailer.lookAt(h.x, q.y, h.z); tr.trailer.rotateY(-Math.PI / 2);
    const dist = uu * len;
    tr.wheels.forEach((w) => { w.rotation.z = -dist / 0.55; });
  };
  // Steel delivery: parked by the laydown at the start, drives out to the highway during stage 1
  const steelLoad = new THREE.Group();
  {
    const beam = extrude(iShape(0.45, 0.22, 0.02, 0.012), 9.5).rotateY(Math.PI / 2).translate(-1.3, 0, 0).rotateX(Math.PI / 2);
    for (let i = 0; i < 6; i++) { const m = mesh(beam, M.frame); m.position.set(0, 1.92 + Math.floor(i / 3) * 0.24, -0.6 + (i % 3) * 0.6); steelLoad.add(m); }
  }
  const truck1 = makeTruck(M.truckRed, steelLoad);
  world.add(truck1.tractor, truck1.trailer);
  const truck1Path = pathFrom([[-8, 24], [8, 24], [26, 24.5], [36, 20], [40, 6], [46, 2.4], [80, 2.4], [150, 2.4], [178, 3], [190, 10], [192.8, 30], [192.8, 400]]);
  const T1 = S(0, 0.32, 0.95);
  // Sheet delivery: arrives during stage 2, unloads by the apron, leaves in stage 3
  const sheetLoad = new THREE.Group();
  for (let i = 0; i < 4; i++) { const p = box(6, 0.5, 1.15, i < 2 ? M.wall : M.roof, -0.4 + 0 * i, 1.95, -0.6 + (i % 2) * 1.2); p.position.x = i < 2 ? 0.5 : 6.8; sheetLoad.add(p); }
  const truck2 = makeTruck(M.truckWhite, sheetLoad);
  world.add(truck2.tractor, truck2.trailer);
  const truck2In = pathFrom([[192.8, -400], [192.8, -24], [190, -8], [180, -2.4], [100, -2.4], [50, -2.4], [43, 0], [40, 8], [37, 17], [32, 22.4], [22, 23.2]]);
  const truck2Out = pathFrom([[22, 23.2], [6, 24], [-14, 24.5], [-26, 19], [-31, 4], [-30, -10], [-24, -19], [-8, -22], [20, -22], [34, -18], [40, -7], [44, 0], [50, 2.4], [80, 2.4], [150, 2.4], [178, 3], [190, 10], [192.8, 30], [192.8, 400]]);
  const T2in = [0.36, 0.47], T2out = [0.64, 0.86];
  // Client's car at handover
  const suv = new THREE.Group(), suvWheels = [];
  {
    suv.add(box(4.8, 0.9, 1.95, M.suv, 0, 0.85, 0));
    suv.add(box(2.9, 0.75, 1.8, M.suv, -0.35, 1.65, 0));
    suv.add(box(2.7, 0.6, 1.84, M.glass, -0.35, 1.67, 0, false));
    suv.add(box(0.06, 0.25, 1.6, M.chrome, 2.42, 0.8, 0));
    const hl = std({ color: 0xffffff, emissive: 0xfff2d6, emissiveIntensity: 0 });
    for (const s of [-1, 1]) suv.add(box(0.05, 0.12, 0.3, hl, 2.41, 1.0, s * 0.72, false));
    suv.userData.hl = hl;
    if (!phone) {
      // Real headlight beams for the dusk arrival
      const beam = new THREE.SpotLight(0xfff0d2, 0, 34, 0.42, 0.65, 1.4);
      // kept in the scene and always 'on' (just dark when unused): a light that appears or disappears
      // makes every material on the page rebuild, which froze the scroll for a moment
      scene.add(beam, beam.target);
      suv.userData.beam = beam;
    }
    for (const x of [1.55, -1.45]) for (const s of [-1, 1]) { const w = wheel(0.42, 0.3); w.position.set(x, 0.42, s * 0.88); suv.add(w); suvWheels.push(w); }
    world.add(suv);
  }
  const suvPath = pathFrom([[203.2, 300], [203.2, 16], [199, 1], [186, -2.4], [120, -2.4], [50, -2.4], [41, -0.5], [35, 6.2], [31, 8.5]]);
  const TSUV = [0.84, 0.95];
  // Highway traffic, independent of the story: it just keeps going
  const traffic = [];
  {
    const cols = [0xf1f1ef, 0x2c3e50, 0xb3b6b7, 0x8c1d18, 0xf1f1ef, 0x1d1d1f];
    for (let i = 0; i < 8; i++) {
      const big = i % 3 === 0;
      const g = new THREE.Group();
      const mat = std({ color: cols[i % cols.length], roughness: 0.3, metalness: 0.4 });
      if (big) { g.add(box(2.4, 2.6, 2.4, mat, 4.4, 1.9, 0)); g.add(box(8, 2.8, 2.45, M.white, -1.2, 2.0, 0)); }
      else { g.add(box(4.5, 0.75, 1.85, mat, 0, 0.75, 0)); g.add(box(2.4, 0.6, 1.7, M.glass, -0.3, 1.4, 0, false)); }
      world.add(g);
      traffic.push({ g, dir: i % 2 ? 1 : -1, speed: big ? 22 : 30 + (i % 4) * 3, off: i * 517, lane: (i % 2 ? 1 : -1) * (big ? 2.2 : 5.2) });
    }
  }

  /* ---------- Scissor lifts ---------- */
  const makeLift = () => {
    const g = new THREE.Group();
    g.add(box(2.4, 0.5, 1.15, std({ color: 0x2f7d3c, roughness: 0.5, metalness: 0.2 }), 0, 0.55, 0));
    for (const x of [-0.85, 0.85]) for (const s of [-1, 1]) { const w = wheel(0.28, 0.22); w.position.set(x, 0.28, s * 0.55); g.add(w); }
    const arms = [];
    for (let i = 0; i < 6; i++) for (const s of [-1, 1]) for (const d of [-1, 1]) {
      const a = box(2.3, 0.08, 0.06, M.dark, 0, 0, s * 0.5); a.userData = { i, d }; g.add(a); arms.push(a);
    }
    const plat = new THREE.Group();
    plat.add(box(2.6, 0.12, 1.2, M.dark, 0, 0, 0));
    for (const s of [-1, 1]) { plat.add(box(2.6, 0.05, 0.05, std({ color: 0x2f7d3c, roughness: 0.5 }), 0, 1.05, s * 0.58)); plat.add(box(2.6, 0.04, 0.04, M.dark, 0, 0.55, s * 0.58)); }
    for (const x of [-1.27, 1.27]) for (const s of [-1, 1]) plat.add(box(0.05, 1.05, 0.05, std({ color: 0x2f7d3c, roughness: 0.5 }), x, 0.52, s * 0.58));
    g.add(plat);
    world.add(g);
    const set = (h) => {
      const H = Math.max(0.9, h); // platform floor height above the base
      const seg = (H - 0.8) / 6, ang = Math.asin(clamp(seg / 2.3, 0, 0.98));
      arms.forEach((a) => { const { i, d } = a.userData; a.position.y = 0.8 + seg * (i + 0.5); a.rotation.z = d * ang; });
      plat.position.y = H;
    };
    return { g, plat, set };
  };
  const liftA = makeLift(), liftB = makeLift();

  /* ---------- Mobile crane ---------- */
  const crane = new THREE.Group();
  const craneBeacon = M.beacon.clone();
  const craneWheels = [];
  {
    crane.add(box(11.8, 0.6, 2.4, M.craneDark, 0, 1.05, 0));
    crane.add(box(10.4, 0.85, 2.55, M.crane, -0.5, 1.75, 0));
    crane.add(box(1.8, 1.75, 2.55, M.crane, 5.0, 2.6, 0));
    crane.add(box(0.05, 1.0, 2.2, M.glass, 5.92, 2.85, 0, false));
    crane.add(box(1.4, 0.06, 2.4, M.craneDark, 5.1, 3.5, 0));
    for (const s of [-1, 1]) crane.add(box(9.8, 0.12, 0.05, M.dark, -0.5, 2.18, s * 1.28)); // black stripe
    for (const x of [-4.3, -2.9, 1.7, 3.1]) for (const s of [-1, 1]) { const w = wheel(0.64, 0.52); w.position.set(x, 0.64, s * 1.08); crane.add(w); craneWheels.push(w); }
    for (const x of [-5.0, 4.1]) for (const s of [-1, 1]) {
      crane.add(box(0.4, 0.34, 2.8, M.crane, x, 1.0, s * 2.45));
      crane.add(box(0.8, 0.08, 0.8, M.timber, x, 0.04, s * 3.7));
      crane.add(box(0.22, 0.95, 0.22, M.craneDark, x, 0.52, s * 3.7));
    }
  }
  const upper = new THREE.Group();
  upper.position.set(-1.6, 2.2, 0);
  upper.add(mesh(new THREE.CylinderGeometry(1.3, 1.3, 0.3, 28).translate(0, 0.15, 0), M.craneDark));
  upper.add(box(4.4, 1.25, 2.3, M.crane, -0.6, 0.95, 0));
  upper.add(box(1.5, 1.7, 2.45, M.craneDark, -3.0, 1.05, 0)); // counterweight
  for (let i = 0; i < 3; i++) upper.add(box(1.52, 0.06, 2.47, M.crane, -3.0, 0.5 + i * 0.5, 0));
  upper.add(box(1.5, 1.55, 0.95, M.crane, 1.2, 1.15, -1.28));
  upper.add(box(0.05, 0.95, 0.85, M.glass, 1.96, 1.3, -1.28, false));
  const bc2 = box(0.25, 0.14, 0.25, craneBeacon, -1.2, 1.65, 0.9, false); upper.add(bc2);
  const boom = new THREE.Group();
  boom.position.set(0.6, 1.6, 0.25);
  const sec = [[1.05, 0.98], [0.86, 0.8], [0.7, 0.64], [0.55, 0.5]].map(([h, w], i) => {
    const g = new THREE.Group();
    g.add(box(11, h, w, M.crane, 5.5, 0, 0));
    g.add(box(0.3, h + 0.04, w + 0.04, M.craneDark, 10.9, 0, 0)); // collar
    if (i === 0) g.add(box(10.5, 0.08, w + 0.02, M.dark, 5.5, h / 2 - 0.12, 0));
    boom.add(g); return g;
  });
  const tip = new THREE.Group(); boom.add(tip);
  tip.add(box(1.0, 0.8, 0.62, M.craneDark, 0.25, 0, 0));
  tip.add(mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.3, 16).rotateX(Math.PI / 2), M.dark).translateX(0.6));
  upper.add(boom);
  const ramG = new THREE.Group(); ramG.add(box(4.2, 0.32, 0.32, M.galv, 2.1, 0, 0)); ramG.add(box(2.6, 0.42, 0.42, M.crane, 1.3, 0, 0)); ramG.position.set(0.7, 0.55, 0.25); upper.add(ramG);
  crane.add(upper);
  world.add(crane);
  const CRANE_Z = 19;
  const craneStops = [-15, -3, 8]; // drives along as the frames go up
  const craneOutPath = pathFrom([[8, CRANE_Z], [24, 19.5], [36, 15], [40, 5], [46, 2.4], [80, 2.4], [150, 2.4], [178, 3], [190, 10], [192.8, 30], [192.8, 500]]);
  const CRANE_OUT = [0.475, 0.56];
  // Drives in from the highway at the end of the opening, as the slab cures
  const craneInPath = pathFrom([[192.8, 70], [192.8, 30], [190, 10], [178, 3], [150, 2.4], [80, 2.4], [46, 2.4], [40, 5], [36, 15], [24, 19.5], [8, CRANE_Z], [-15, CRANE_Z]]);
  const CRANE_IN = [0.5, 0.97]; // of the opening
  let preNow = 1;
  // Hook block and cable hang from the boom tip (in the scene, so they stay vertical)
  const cable = mesh(new THREE.CylinderGeometry(0.03, 0.03, 1, 5).translate(0, -0.5, 0), M.cable, false);
  const cable2 = cable.clone();
  const hook = new THREE.Group();
  hook.add(box(0.55, 0.72, 0.38, M.crane), box(0.6, 0.12, 0.42, M.craneDark, 0, 0.36, 0), mesh(new THREE.TorusGeometry(0.16, 0.05, 6, 12, Math.PI * 1.4).rotateZ(Math.PI * 0.8), M.dark).translateY(-0.6));
  hook.traverse((m) => { if (m.isMesh) m.castShadow = true; });
  scene.add(cable, cable2, hook);

  const pivot = V(0, 0, 0), aim = V(0, 0, 0), tipW = V(0, 0, 0), hookPos = V(-15, 14, 4), hookVel = V(0, 0, 0), restAim = V(-8, 16, 10);
  let lastCraneX = -15, craneTravel = 0;
  // distance driven, from the story position (so scrubbing back turns the wheels back)
  const craneDist = (prog) => {
    const fr = clamp((prog - 0.02) / 0.0215, 0, BAYS + 1);
    const a = smooth(clamp((fr - 2.6) / 0.45)) * 12 + smooth(clamp((fr - 5.6) / 0.45)) * 11;
    return a + easeInOut(win(prog, CRANE_OUT[0], CRANE_OUT[1])) * craneOutPath.getLength();
  };
  const updateCrane = (prog, t, dt) => {
    const leave = win(prog, CRANE_OUT[0], CRANE_OUT[1]);
    crane.visible = leave < 0.999;
    cable.visible = cable2.visible = hook.visible = crane.visible;
    if (!crane.visible) return;
    const arrive = preNow < CRANE_IN[1] ? win(preNow, CRANE_IN[0], CRANE_IN[1]) : 1;
    if (arrive < 1) {
      crane.visible = arrive > 0;
      cable.visible = cable2.visible = hook.visible = crane.visible;
      if (!crane.visible) return;
      const u = 1 - Math.pow(1 - arrive, 2.2); // brakes gently into its first stop
      const p = craneInPath.getPointAt(u), q = craneInPath.getPointAt(clamp(u + 0.002));
      crane.position.copy(p); crane.lookAt(q); crane.rotateY(-Math.PI / 2);
    } else if (leave > 0) {
      const u = easeInOut(leave);
      const p = craneOutPath.getPointAt(u), q = craneOutPath.getPointAt(clamp(u + 0.002));
      crane.position.copy(p); crane.lookAt(q); crane.rotateY(-Math.PI / 2);
    } else {
      // frontier of erection, as a frame number
      const fr = clamp((prog - 0.02) / 0.0215, 0, BAYS + 1);
      const stopF = fr < 2.6 ? 0 : fr < 5.6 ? 1 : 2;
      const blend = stopF === 0 ? 0 : smooth(clamp((fr - (stopF === 1 ? 2.6 : 5.6)) / 0.45));
      const x = stopF === 0 ? craneStops[0] : lerp(craneStops[stopF - 1], craneStops[stopF], blend);
      crane.position.set(x, GROUND, CRANE_Z);
      crane.rotation.set(0, 0, 0);
    }
    const dx = crane.position.x - lastCraneX; lastCraneX = crane.position.x;
    craneTravel += Math.abs(dx) + (leave > 0 ? 0 : 0);
    craneWheels.forEach((w) => { w.rotation.z = -(craneDist(prog) - (1 - (arrive < 1 ? 1 - Math.pow(1 - arrive, 2.2) : 1)) * craneInPath.getLength()) / 0.64; });
    // Aim: the piece on the hook, otherwise where the last lift ended (slowly drifting back)
    if (activeLift) {
      activeLift.obj.localToWorld(aim.copy(activeLift.lift));
      restAim.copy(aim);
    } else aim.copy(restAim);
    if (leave > 0 || arrive < 1) aim.copy(crane.position).addScaledVector(tmpB.set(1, 0, 0).applyQuaternion(crane.quaternion), 9).setY(7);
    crane.updateMatrixWorld(true);
    upper.getWorldPosition(pivot);
    const ax = aim.x - pivot.x, az = aim.z - pivot.z;
    const yaw = Math.atan2(-az, ax) - crane.rotation.y;
    upper.rotation.y = yaw;
    const horiz = Math.max(1, Math.hypot(ax, az) - 0.6);
    const tipY = aim.y + 5.5 - (pivot.y + 1.6);
    const len = clamp(Math.hypot(horiz, tipY), 11.5, 42);
    boom.rotation.z = Math.atan2(tipY, horiz);
    const ext = (len - 11) / 3;
    sec.forEach((g, i) => { g.position.x = i * ext; });
    tip.position.x = 11 + 3 * ext;
    ramG.rotation.z = boom.rotation.z * 1.12;
    tip.updateMatrixWorld(true);
    tip.getWorldPosition(tipW);
    tipW.x += Math.cos(boom.rotation.z) * Math.cos(upper.rotation.y + crane.rotation.y) * 0.6;
    // Hook: locked to the load while lifting, otherwise a damped pendulum that sways in the breeze
    const hookY = Math.min(aim.y + 0.45, tipW.y - 1.4);
    if (activeLift) {
      hookPos.set(aim.x, hookY, aim.z); hookVel.set(0, 0, 0);
    } else {
      const k = 6, c = 1.6;
      const wx = Math.sin(t * 0.7) * 0.25, wz = Math.cos(t * 0.53) * 0.18;
      hookVel.x += ((tipW.x + wx - hookPos.x) * k - hookVel.x * c) * dt;
      hookVel.z += ((tipW.z + wz - hookPos.z) * k - hookVel.z * c) * dt;
      hookPos.x += hookVel.x * dt; hookPos.z += hookVel.z * dt;
      const off = Math.hypot(hookPos.x - tipW.x, hookPos.z - tipW.z);
      if (off > 1.2) { const s = 1.2 / off; hookPos.x = tipW.x + (hookPos.x - tipW.x) * s; hookPos.z = tipW.z + (hookPos.z - tipW.z) * s; }
      hookPos.y = hookY;
    }
    hook.position.copy(hookPos);
    hook.rotation.y = upper.rotation.y + crane.rotation.y;
    // two falls of rope from the sheave to the block
    for (const [cb, o] of [[cable, 0.14], [cable2, -0.14]]) {
      cb.position.set(tipW.x, tipW.y, tipW.z + o);
      tmpA.set(hookPos.x, hookPos.y + 0.36, hookPos.z + o).sub(cb.position);
      const l = tmpA.length();
      cb.scale.set(1, l, 1);
      cb.quaternion.setFromUnitVectors(tmpB.set(0, -1, 0), tmpA.normalize());
    }
    craneBeacon.emissiveIntensity = 1 + 3 * Math.max(0, Math.sin(t * 7));
  };

  /* ---------- People ---------- */
  // Every worker is drawn from a few instanced meshes (legs, body, arms, head, helmet), so 20 people cost 6 draw calls.
  const NW = phone ? 14 : 20;
  const partGeo = {
    leg: new THREE.BoxGeometry(0.15, 0.86, 0.17).translate(0, -0.43, 0),
    body: new THREE.BoxGeometry(0.42, 0.62, 0.25).translate(0, 0.31, 0),
    arm: new THREE.BoxGeometry(0.1, 0.62, 0.11).translate(0, -0.29, 0),
    head: new THREE.SphereGeometry(0.105, 10, 8),
    hat: new THREE.SphereGeometry(0.14, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.85, 1.1),
    boot: new THREE.BoxGeometry(0.15, 0.1, 0.27).translate(0, 0.05, 0.04),
  };
  const vestTexW = canvasTex(64, 64, (c, w, h) => {
    c.fillStyle = '#fff'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#d9d9d9'; c.fillRect(0, 30, w, 7); c.fillRect(0, 46, w, 7); c.fillRect(14, 0, 6, 30); c.fillRect(44, 0, 6, 30);
  });
  const partMat = {
    leg: std({ color: 0xffffff, roughness: 0.85 }),
    body: std({ color: 0xffffff, map: vestTexW, roughness: 0.7 }),
    arm: std({ color: 0xffffff, roughness: 0.8 }),
    head: std({ color: 0x8d5f43, roughness: 0.7 }),
    hat: std({ color: 0xffffff, roughness: 0.35, metalness: 0.05 }),
    boot: std({ color: 0x3a2c22, roughness: 0.8 }),
  };
  const inst = {};
  const rigParts = ['legL', 'legR', 'body', 'armL', 'armR', 'head', 'hat', 'bootL', 'bootR'];
  const geoOf = { legL: 'leg', legR: 'leg', body: 'body', armL: 'arm', armR: 'arm', head: 'head', hat: 'hat', bootL: 'boot', bootR: 'boot' };
  for (const k of ['leg', 'body', 'arm', 'head', 'hat', 'boot']) {
    const n = k === 'leg' || k === 'arm' || k === 'boot' ? NW * 2 : NW;
    const im = new THREE.InstancedMesh(partGeo[k], partMat[k], n);
    im.castShadow = true; im.receiveShadow = false; im.frustumCulled = false;
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(im); inst[k] = im;
  }
  const C = (h) => new THREE.Color(h);
  const vestCols = [C(0xff7a1a), C(0xd6f02a), C(0xff7a1a), C(0xff8c2a), C(0xc9e83a)];
  const trouserCols = [C(0x2c3a52), C(0x5a5443), C(0x33363b), C(0x2c3a52)];
  const hatCols = [C(0xf6f6f2), C(0xf2c318), C(0xf6f6f2), C(0x2a7ad8), C(0xf2c318)];
  // a rig we pose, then copy into the instance buffers
  const rig = new THREE.Group();
  const rp = {};
  rp.hip = new THREE.Group(); rp.hip.position.y = 0.96; rig.add(rp.hip);
  rp.legL = new THREE.Object3D(); rp.legL.position.set(-0.1, 0, 0); rp.hip.add(rp.legL);
  rp.legR = new THREE.Object3D(); rp.legR.position.set(0.1, 0, 0); rp.hip.add(rp.legR);
  rp.bootL = new THREE.Object3D(); rp.bootL.position.y = -0.9; rp.legL.add(rp.bootL);
  rp.bootR = new THREE.Object3D(); rp.bootR.position.y = -0.9; rp.legR.add(rp.bootR);
  rp.body = new THREE.Object3D(); rp.body.position.y = 0.0; rp.hip.add(rp.body);
  rp.armL = new THREE.Object3D(); rp.armL.position.set(-0.27, 0.56, 0); rp.body.add(rp.armL);
  rp.armR = new THREE.Object3D(); rp.armR.position.set(0.27, 0.56, 0); rp.body.add(rp.armR);
  rp.head = new THREE.Object3D(); rp.head.position.y = 0.76; rp.body.add(rp.head);
  rp.hat = new THREE.Object3D(); rp.hat.position.y = 0.05; rp.head.add(rp.hat);
  const hidden = new THREE.Matrix4().makeScale(0, 0, 0);
  const counts = {};
  const people = Array.from({ length: NW }, (_, i) => ({ i, on: false, x: 0, y: 0, z: 0, yaw: 0, walk: 0, phase: i * 1.7, pose: 'stand', px: 0, pz: 0 }));
  people.forEach((w, i) => {
    const client = i === NW - 1 || i === NW - 2;
    inst.body.setColorAt(i, client ? (i === NW - 1 ? C(0xf4f2ec) : C(0x3b4a5c)) : vestCols[i % vestCols.length]);
    inst.hat.setColorAt(i, client ? C(0xf6f6f2) : hatCols[i % hatCols.length]);
    inst.head.setColorAt(i, [C(0x8d5f43), C(0x6b4632), C(0xb07a55), C(0x5a3a28)][i % 4]);
    const tr = client ? (i === NW - 1 ? C(0xf4f2ec) : C(0x2b2f36)) : trouserCols[i % trouserCols.length];
    for (const k of [0, 1]) {
      inst.leg.setColorAt(i * 2 + k, tr);
      inst.arm.setColorAt(i * 2 + k, client ? (i === NW - 1 ? C(0xf4f2ec) : C(0x3b4a5c)) : C(0x8a7a66));
      inst.boot.setColorAt(i * 2 + k, C(0x3a2c22));
    }
  });
  const writePeople = (t) => {
    for (const w of people) {
      const idx = w.i;
      if (!w.on) {
        for (const k of rigParts) { const g = geoOf[k]; const n = g === 'leg' || g === 'arm' || g === 'boot' ? idx * 2 + (k.endsWith('R') ? 1 : 0) : idx; inst[g].setMatrixAt(n, hidden); }
        continue;
      }
      rig.position.set(w.x, w.y, w.z);
      rig.rotation.set(0, w.yaw, 0);
      const ph = w.phase + t * 7.5;
      const sw = Math.sin(ph) * 0.55 * w.walk;
      rp.legL.rotation.x = sw; rp.legR.rotation.x = -sw;
      rp.hip.position.y = 0.96 + Math.abs(Math.cos(ph)) * 0.035 * w.walk;
      rp.body.rotation.set(0.04 * w.walk, 0, 0);
      rp.armL.rotation.set(-sw * 0.8, 0, -0.08); rp.armR.rotation.set(sw * 0.8, 0, 0.08);
      rp.head.rotation.set(0, 0, 0);
      if (w.pose === 'signal') { // banksman: one arm up, hand circling
        rp.armR.rotation.set(Math.PI * 0.95 + Math.sin(t * 5 + w.phase) * 0.25, 0, 0.25);
        rp.armL.rotation.set(-0.3, 0, -0.5);
        rp.head.rotation.x = -0.35;
      } else if (w.pose === 'reach') { // both arms up, steadying a beam or bolting overhead
        const b = Math.sin(t * 3 + w.phase) * 0.12;
        rp.armL.rotation.set(Math.PI * 0.82 + b, 0, -0.15); rp.armR.rotation.set(Math.PI * 0.86 - b, 0, 0.15);
        rp.head.rotation.x = -0.5;
      } else if (w.pose === 'work') { // hands forward at chest height, small movements
        const b = Math.sin(t * 9 + w.phase) * 0.15;
        rp.armL.rotation.set(-1.2 + b, 0, -0.1); rp.armR.rotation.set(-1.25 - b, 0, 0.1);
        rp.body.rotation.x = 0.18; rp.head.rotation.x = 0.25;
      } else if (w.pose === 'point') {
        rp.armR.rotation.set(-1.45, 0, 0.1);
        rp.head.rotation.y = Math.sin(t * 0.8 + w.phase) * 0.3;
      } else if (w.pose === 'tag') { // holding a tag line out in front
        rp.armL.rotation.set(-0.9, 0, -0.05); rp.armR.rotation.set(-0.95, 0, 0.05);
        rp.body.rotation.x = -0.12; rp.head.rotation.x = -0.4;
      }
      rig.updateMatrixWorld(true);
      for (const k of rigParts) {
        const g = geoOf[k];
        const n = g === 'leg' || g === 'arm' || g === 'boot' ? idx * 2 + (k.endsWith('R') ? 1 : 0) : idx;
        inst[g].setMatrixAt(n, rp[k].matrixWorld);
      }
    }
    for (const k in inst) inst[k].instanceMatrix.needsUpdate = true;
  };
  // Walk between two points, back and forth, at a steady pace
  const patrol = (w, ax, az, bx, bz, t, speed = 1.3, pause = 1.5) => {
    const d = Math.hypot(bx - ax, bz - az), leg = d / speed + pause, cyc = 2 * leg;
    let u = (t + w.phase * 3) % cyc;
    const back = u > leg; if (back) u -= leg;
    const k = clamp(u / (d / speed));
    const fx = back ? bx : ax, fz = back ? bz : az, tx = back ? ax : bx, tz = back ? az : bz;
    w.x = lerp(fx, tx, k); w.z = lerp(fz, tz, k); w.y = GROUND;
    w.walk = k > 0 && k < 1 ? 1 : 0;
    w.yaw = Math.atan2(tx - fx, tz - fz);
    w.pose = w.walk ? 'stand' : 'work';
  };
  const place = (w, x, z, y = GROUND, faceX = 0, faceZ = 0, pose = 'stand') => {
    w.x = x; w.y = y; w.z = z; w.walk = 0; w.pose = pose;
    w.yaw = Math.atan2(faceX - x, faceZ - z);
  };
  const walkTo = (w, ax, az, bx, bz, k, y = GROUND) => {
    const e = smooth(clamp(k));
    w.x = lerp(ax, bx, e); w.z = lerp(az, bz, e); w.y = y;
    w.walk = k > 0.02 && k < 0.98 ? 1 : 0;
    w.yaw = Math.atan2(bx - ax, bz - az);
    w.pose = 'stand';
  };

  /* ---------- Sparks, dust, birds ---------- */
  const dot = canvasTex(32, 32, (c, w, h) => {
    const g = c.createRadialGradient(16, 16, 0, 16, 16, 16);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.35, 'rgba(255,255,255,0.55)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g; c.fillRect(0, 0, w, h);
  });
  // Welding / grinding sparks: short ballistic streaks from the active work point
  const NS = phone ? 70 : 140;
  const sparkPos = new Float32Array(NS * 3), sparkSeed = Array.from({ length: NS }, () => [rnd(), rnd(), rnd(), rnd()]);
  const sparkGeo = new THREE.BufferGeometry(); sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPos, 3));
  const sparks = new THREE.Points(sparkGeo, new THREE.PointsMaterial({ color: 0xffb347, size: 0.16, map: dot, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true }));
  sparks.frustumCulled = false; scene.add(sparks);
  const sparkGlow = new THREE.PointLight(0xffa64d, 0, 9, 2); scene.add(sparkGlow);
  const sparkSrc = [];
  const updateSparks = (t) => {
    let any = false;
    for (let i = 0; i < NS; i++) {
      const src = sparkSrc[i % Math.max(1, sparkSrc.length)];
      const [a, b, c, d] = sparkSeed[i];
      if (!src) { sparkPos[i * 3 + 1] = -999; continue; }
      const life = 0.55 + a * 0.5, burst = 2.4;
      const cycleT = (t + d * burst) % burst; // bursts of work, then a pause
      const age = (t * (1 + c * 0.3) + a * 7) % life;
      const on = cycleT < 1.5;
      if (!on) { sparkPos[i * 3 + 1] = -999; continue; }
      any = true;
      const ang = b * Math.PI * 2, sp = 2.5 + c * 3.5;
      sparkPos[i * 3] = src.x + Math.cos(ang) * sp * age * 0.6;
      sparkPos[i * 3 + 1] = src.y + (1.5 + d * 2) * age - 4.9 * age * age;
      sparkPos[i * 3 + 2] = src.z + Math.sin(ang) * sp * age * 0.6;
    }
    sparkGeo.attributes.position.needsUpdate = true;
    sparks.visible = any;
    if (sparkSrc[0] && any) { sparkGlow.position.copy(sparkSrc[0]); sparkGlow.intensity = 6 + Math.sin(t * 40) * 3; } else sparkGlow.intensity = 0;
  };
  // Dust kicked up by vehicles driving on the gravel and sand
  const ND = phone ? 90 : 180;
  const dustPos = new Float32Array(ND * 3), dustAge = new Float32Array(ND).fill(9), dustVel = new Float32Array(ND * 3);
  const dustGeo = new THREE.BufferGeometry(); dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
  const dustMat = new THREE.PointsMaterial({ color: 0xcbb48f, size: 3.2, map: dot, transparent: true, opacity: 0.32, depthWrite: false, sizeAttenuation: true, fog: true });
  const dust = new THREE.Points(dustGeo, dustMat); dust.frustumCulled = false; scene.add(dust);
  let dustNext = 0;
  const emitDust = (x, z, n) => {
    for (let k = 0; k < n; k++) {
      const i = dustNext; dustNext = (dustNext + 1) % ND;
      dustAge[i] = 0;
      dustPos[i * 3] = x + (rnd() - 0.5) * 1.6; dustPos[i * 3 + 1] = GROUND + 0.4; dustPos[i * 3 + 2] = z + (rnd() - 0.5) * 2;
      dustVel[i * 3] = (rnd() - 0.5) * 0.8 + 0.6; dustVel[i * 3 + 1] = 0.5 + rnd() * 0.6; dustVel[i * 3 + 2] = (rnd() - 0.5) * 0.8;
    }
  };
  const updateDust = (dt) => {
    for (let i = 0; i < ND; i++) {
      if (dustAge[i] > 4) { dustPos[i * 3 + 1] = -999; continue; }
      dustAge[i] += dt;
      for (let c = 0; c < 3; c++) dustPos[i * 3 + c] += dustVel[i * 3 + c] * dt;
      dustVel[i * 3 + 1] *= 0.97;
    }
    dustGeo.attributes.position.needsUpdate = true;
  };
  const onDirt = (x) => x < ROAD_X0 + 2 || x > HWY_X + 20;
  // Motes hanging in the low sun
  const NM = Q.dust;
  const motePos = new Float32Array(NM * 3), moteSeed = Array.from({ length: NM }, () => [rnd(), rnd(), rnd()]);
  const moteGeo = new THREE.BufferGeometry(); moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
  const moteMat = new THREE.PointsMaterial({ color: 0xfff0d0, size: 0.09, map: dot, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
  const motes = new THREE.Points(moteGeo, moteMat); motes.frustumCulled = false; scene.add(motes);
  const updateMotes = (t, low) => {
    for (let i = 0; i < NM; i++) {
      const [a, b, c] = moteSeed[i];
      motePos[i * 3] = -40 + ((a * 90 + t * (0.6 + c * 0.6)) % 90);
      motePos[i * 3 + 1] = 0.3 + b * 12 + Math.sin(t * 0.7 + a * 20) * 0.4;
      motePos[i * 3 + 2] = -24 + c * 50 + Math.cos(t * 0.5 + b * 20) * 0.6;
    }
    moteGeo.attributes.position.needsUpdate = true;
    moteMat.opacity = 0.15 + low * 0.55;
  };
  // A few birds crossing the sky
  const birds = [];
  {
    const wingGeo = new THREE.BufferGeometry();
    wingGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, -0.9, 0, -0.35, -0.2, 0, 0.12, 0, 0, 0, 0.9, 0, -0.35, 0.2, 0, 0.12], 3));
    wingGeo.computeVertexNormals();
    const bm = new THREE.MeshBasicMaterial({ color: 0x2b2a28, side: THREE.DoubleSide, fog: true });
    for (let i = 0; i < 6; i++) {
      const b = new THREE.Mesh(wingGeo.clone(), bm); b.scale.setScalar(1.3);
      scene.add(b); birds.push({ b, o: i * 1.7, r: 90 + (i % 3) * 14, h: 42 + (i % 4) * 3 });
    }
  }
  const updateBirds = (t) => {
    for (const { b, o, r, h } of birds) {
      const a = t * 0.07 + o * 0.12;
      b.position.set(-20 + Math.cos(a) * r + o * 2.5, h + Math.sin(t * 0.4 + o) * 2, -60 + Math.sin(a) * r * 0.55 + o * 3);
      b.rotation.set(0, -a, 0);
      const f = Math.sin(t * 9 + o * 3) * 0.45;
      const p = b.geometry.attributes.position;
      p.setY(1, f); p.setY(4, f); p.needsUpdate = true;
    }
  };

  /* ---------- Camera ---------- */
  // A shot list, keyed to the scroll like an edit: each key is a framed shot, and the camera glides
  // between them on smooth curves (ease in and out of every shot, no sudden cuts).
  //   ang: around the building (0 = front long wall, 90 = the door end), elev: height over distance,
  //   dist: distance against the size that fits the building, look: aim height, lx/lz: aim offset,
  //   fov: lens (lower is longer), fol: how much the aim follows the action (crane hook, the client's car).
  const SHOTS = [
    // establishing: high and wide over the empty site, easing down as the slab is poured
    { p: 0.0, ang: -70, elev: 0.36, dist: 1.12, look: 2.5, lx: 4, lz: 0, fov: 36, fol: 0 },
    { p: 0.06, ang: -56, elev: 0.3, dist: 0.92, look: 2, lx: 2, lz: 0, fov: 34, fol: 0 },
    // low angle beside the crane as the first frames are tilted up and the rafters lifted in
    { p: 0.12, ang: -138, elev: 0.1, dist: 0.62, look: 5.2, lx: -6, lz: -2, fov: 31, fol: 0.3 },
    // slow orbit along the frame line, following the lifts
    { p: 0.2, ang: 4, elev: 0.17, dist: 0.66, look: 5, lx: 0, lz: 2, fov: 31, fol: 0.3 },
    // high view down onto the roof framing as purlins go on
    { p: 0.3, ang: 22, elev: 0.5, dist: 0.8, look: 3.5, lx: 0, lz: 0, fov: 32, fol: 0 },
    // structural close-up: eye level along the side wall, girts and bracing
    { p: 0.42, ang: 38, elev: 0.08, dist: 0.52, look: 4.6, lx: 4, lz: 0, fov: 30, fol: 0 },
    // sheeting starts: three-quarter view
    { p: 0.54, ang: 26, elev: 0.28, dist: 0.8, look: 4.2, lx: 0, lz: 0, fov: 32, fol: 0 },
    { p: 0.66, ang: -6, elev: 0.15, dist: 0.7, look: 4.4, lx: -4, lz: 0, fov: 31, fol: 0 },
    // roof sheets and trims from above the ridge line
    { p: 0.79, ang: 28, elev: 0.34, dist: 0.8, look: 4.2, lx: 0, lz: 0, fov: 32, fol: 0 },
    // the client's car arrives: the camera turns to meet it
    { p: 0.9, ang: 52, elev: 0.11, dist: 0.66, look: 3.6, lx: 12, lz: 3, fov: 30, fol: 0.3 },
    // hero: low and long at the open door, golden hour
    { p: 0.965, ang: 64, elev: 0.055, dist: 0.6, look: 4.6, lx: 9, lz: 0, fov: 27, fol: 0 },
    // final reveal: rise and pull back to show the whole building on its site
    { p: 1.0, ang: 46, elev: 0.15, dist: 0.86, look: 4.2, lx: 3, lz: 0, fov: 29, fol: 0 },
  ];
  // Hermite curve through the keys, with tangents from the neighbours (scaled to uneven key spacing)
  const shot = (name, p) => {
    const n = SHOTS.length;
    p = clamp(p);
    let i = 0; while (i < n - 2 && p > SHOTS[i + 1].p) i++;
    const a = SHOTS[i], b = SHOTS[i + 1], d = b.p - a.p, u = clamp((p - a.p) / d);
    const tan = (k) => (k <= 0 || k >= n - 1 ? 0 : (SHOTS[k + 1][name] - SHOTS[k - 1][name]) / (SHOTS[k + 1].p - SHOTS[k - 1].p));
    const u2 = u * u, u3 = u2 * u;
    return (2 * u3 - 3 * u2 + 1) * a[name] + (u3 - 2 * u2 + u) * d * tan(i) + (-2 * u3 + 3 * u2) * b[name] + (u3 - u2) * d * tan(i + 1);
  };
  const target = V(0, 3.5, 0), follow = V(0, 0, 0);
  let centered = false, viewW = 1, viewH = 1, cardSpace = 0;
  const mouse = { x: 0, y: 0, sx: 0, sy: 0 };
  if (!coarse) window.addEventListener('pointermove', (e) => { mouse.x = e.clientX / window.innerWidth - 0.5; mouse.y = e.clientY / window.innerHeight - 0.5; }, { passive: true });
  const placeCamera = (prog, t, still) => {
    const cardsBeside = !small.matches;
    const narrow = small.matches;
    const fov = shot('fov', prog) + (narrow ? 3 : 0);
    if (Math.abs(camera.fov - fov) > 0.01) { camera.fov = fov; camera.updateProjectionMatrix(); }
    const tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const freeW = cardsBeside && !centered ? 0.5 : 0.94;
    const freeH = cardsBeside || centered ? 0.9 : Math.max(0.3, (viewH - cardSpace) / viewH) * 0.92;
    // On a narrow phone screen let the ends of the site run off the edges so the building stays big
    const fit = Math.max((cardsBeside || camera.aspect > 0.62 ? 29 : 24) / (tanV * camera.aspect * freeW), 17 / (tanV * freeH), 66);
    mouse.sx += (mouse.x - mouse.sx) * 0.04; mouse.sy += (mouse.y - mouse.sy) * 0.04;
    // A slow hand-held drift so the view breathes even when the visitor stops scrolling
    const drift = still ? 0 : 1;
    const angle = THREE.MathUtils.degToRad(shot('ang', prog) + drift * (Math.sin(t * 0.13) * 1.1 + mouse.sx * 3));
    // close shots stay a little wider on phones, where the card covers part of the view
    const dk = shot('dist', prog);
    const dist = fit * (narrow ? Math.max(0.84, dk * 1.06) : dk) * (1 + drift * Math.sin(t * 0.09 + 1) * 0.012);
    const elev = Math.max(0.045, shot('elev', prog) + drift * (Math.sin(t * 0.11) * 0.006 - mouse.sy * 0.04));
    const off = narrow ? 0.45 : 1; // a tall phone screen has little width to spare, so keep the building centred
    const lx = shot('lx', prog) * off, lz = shot('lz', prog) * off, ly = shot('look', prog);
    camera.position.set(lx * 0.6 + Math.sin(angle) * dist, Math.max(1.6, dist * elev), lz * 0.6 + Math.cos(angle) * dist);
    target.set(lx, ly + drift * Math.sin(t * 0.17) * 0.12, lz);
    // follow the action: the hook while the crane works, the client's car as it arrives
    const fol = shot('fol', prog);
    if (fol > 0.001) {
      if (prog > 0.8 && suv.visible) follow.copy(suv.position).setY(2.4);
      else if (crane.visible) follow.copy(hook.position).setY(Math.min(hook.position.y, 8));
      else follow.copy(target);
      target.lerp(follow, clamp(fol));
    }
    camera.lookAt(target);
    if (centered) camera.clearViewOffset();
    else if (cardsBeside) camera.setViewOffset(viewW, viewH, -viewW * 0.14, 0, viewW, viewH);
    else camera.setViewOffset(viewW, viewH, 0, (cardSpace - 52) / 2, viewW, viewH); // room for the stage bar on top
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
        const a = s.querySelector('a'); if (a) a.tabIndex = i === active ? 0 : -1;
      }
      // the first card counts tons erected, so it waits for the slab pour to finish
      const local = i === 0 ? clamp(sceneTime(prog) * STEPS / 0.8) : clamp((prog - i / STEPS) * STEPS / 0.8);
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

  /* ---------- One frame of the story ---------- */
  const liftPark = [V(-16, GROUND, -15.6), V(-12.6, GROUND, -15.6)];
  const placeLift = (lf, x, z, h, ry) => { lf.g.position.set(x, GROUND, z); lf.g.rotation.y = ry; lf.set(h); };
  const liftTop = (lf, out) => out.set(lf.g.position.x, GROUND + lf.plat.position.y + 0.06, lf.g.position.z);
  const lp = [V(0, 0, 0), V(0, 0, 0)];
  const vehPrev = new Map();
  const vehDust = (key, obj, rate) => {
    if (!obj.visible) { vehPrev.delete(key); return; }
    const prev = vehPrev.get(key);
    const x = obj.position.x, z = obj.position.z;
    if (prev) {
      const d = Math.hypot(x - prev[0], z - prev[1]);
      if (d > 0.05 && d < 8 && onDirt(x)) emitDust(x, z, Math.min(6, Math.ceil(d * rate)));
    }
    vehPrev.set(key, [x, z]);
  };
  const tmpC = V(0, 0, 0);
  // The first card's scroll opens with the empty site: setting out, formwork and the slab pour run
  // over its first PRE of scroll, then the erection plays in the rest. Sun and camera follow the scroll itself.
  const PRE = 0.085;
  const sceneTime = (p) => (p < PRE ? 0 : p < 0.25 ? (p - PRE) / (0.25 - PRE) * 0.25 : p);
  const update = (story, t, dt, still) => {
    const prog = sceneTime(story);
    preNow = clamp(story / PRE);
    applyPrelude(preNow);
    const low = applySun(story);
    const dusk = clamp((low - 0.55) / 0.45);
    applyPieces(prog, t);
    updateCrane(prog, t, dt);

    // Trucks and the client's car
    const u1 = easeInOut(win(prog, T1[0], T1[1]));
    placeTruck(truck1, truck1Path, u1, prog < T1[1] - 0.0005);
    if (prog < T2in[0]) placeTruck(truck2, truck2In, 0, false);
    else if (prog < T2out[0]) placeTruck(truck2, truck2In, easeOut(win(prog, T2in[0], T2in[1])), true);
    else placeTruck(truck2, truck2Out, easeInOut(win(prog, T2out[0], T2out[1])), prog < T2out[1] - 0.0005);
    sheetLoad.children.forEach((c, i) => { c.visible = prog < 0.485 + i * 0.01; });
    truck1.beacon.material.emissiveIntensity = 1 + 3 * Math.max(0, Math.sin(t * 6));
    {
      const k = win(prog, TSUV[0], TSUV[1]);
      suv.visible = k > 0;
      if (!suv.visible && suv.userData.beam) suv.userData.beam.intensity = 0;
      if (suv.visible) {
        const u = easeOut(k), len = suvPath.getLength();
        const p = suvPath.getPointAt(u), q = suvPath.getPointAt(clamp(u + 1 / len));
        suv.position.copy(p);
        if (u < 0.999) { suv.lookAt(q); suv.rotateY(-Math.PI / 2); }
        suvWheels.forEach((w) => { w.rotation.z = -u * len / 0.42; });
        suv.userData.hl.emissiveIntensity = u < 0.999 ? 2.5 : 0.6 * dusk;
        if (suv.userData.beam) {
          const bm = suv.userData.beam;
          suv.updateMatrixWorld();
          bm.position.set(2.45, 1.0, 0).applyMatrix4(suv.matrixWorld); bm.target.position.set(14, 0, 0).applyMatrix4(suv.matrixWorld);
          bm.intensity = (u < 0.999 ? 60 : 14) * (0.25 + dusk);
        }
      }
    }
    for (const v of traffic) {
      const span = 1700;
      const zz = (((t * v.speed + v.off) % span) + span) % span - span / 2;
      v.g.position.set(HWY_X + 8 - v.dir * Math.abs(v.lane), GROUND, v.dir * zz);
      v.g.rotation.y = v.dir > 0 ? -Math.PI / 2 : Math.PI / 2;
    }
    vehDust('t1', truck1.trailer, 1.2); vehDust('t2', truck2.trailer, 1.2); vehDust('cr', crane, 1.4); vehDust('suv', suv, 1);

    // Scissor lifts follow the work
    const st = Math.min(STEPS - 1, Math.floor(prog * STEPS)), u = prog * STEPS - st;
    sparkSrc.length = 0;
    let liftOn = false;
    if (st === 0) {
      placeLift(liftA, liftPark[0].x, liftPark[0].z, 0.9, 0.05);
      placeLift(liftB, liftPark[1].x, liftPark[1].z, 0.9, 0.05);
    } else if (st === 1) {
      const k = smooth(win(u, 0.0, 0.08));
      const sweep = smooth(win(u, 0.06, 0.62));
      const xa = lerp(-19, 19, sweep), xb = lerp(19, -19, sweep);
      const ha = (roofY(4.4) - 1.75) * smooth(win(u, 0.05, 0.12)) * (1 - smooth(win(u, 0.62, 0.7))) + 3.2 * smooth(win(u, 0.62, 0.7));
      placeLift(liftA, lerp(liftPark[0].x, xa, k), lerp(liftPark[0].z, 4.4, k), Math.max(0.9, ha), 0);
      placeLift(liftB, lerp(liftPark[1].x, xb, k), lerp(liftPark[1].z, -4.4, k), Math.max(0.9, ha), 0);
      liftOn = ha > 2;
    } else if (st === 2) {
      const k = smooth(win(u, 0.0, 0.05));
      const sweep = smooth(win(u, 0.03, 0.6));
      const za = HALF + 2.3;
      const xa = lerp(X0 + 3, -X0 - 3, sweep), xb = lerp(-X0 - 3, X0 + 3, sweep);
      const h = lerp(3.2, 2.6 + Math.sin(u * 40) * 0.6, k) * (1 - smooth(win(u, 0.92, 1)) * 0.6);
      placeLift(liftA, lerp(-19 + 38, xa, k) - (1 - k) * 0, lerp(4.4, za, k), h, 0);
      placeLift(liftB, lerp(-19, xb, k), lerp(-4.4, -za, k), h, 0);
      liftOn = h > 2;
    } else {
      const za = HALF + 2.3;
      const sweep = smooth(win(u, 0.05, 0.55));
      const k2 = smooth(win(u, 0.52, 0.62));
      const ax = lerp(lerp(X0 + 3, -X0 - 6, sweep), L / 2 + 2.6, k2), az = lerp(za, 6.2, k2);
      const bx = lerp(lerp(-X0 - 3, X0 + 6, sweep), -X0 - 6, k2), bz = lerp(-za, -za + 0.2, k2);
      const park = smooth(win(u, 0.66, 0.8));
      const h = lerp(EAVE - 1.2, 5.2, k2) * (1 - park) + 0.9 * park;
      placeLift(liftA, lerp(ax, -6, park), lerp(az, HALF + 6, park), h, k2 * Math.PI / 2 * (1 - park));
      placeLift(liftB, lerp(bx, -X0 - 9, park), lerp(bz, -HALF - 4.5, park), h * (1 - k2 * 0.3), 0);
      liftOn = h > 2;
    }
    liftTop(liftA, lp[0]); liftTop(liftB, lp[1]);
    if (liftOn && st >= 1) {
      // sparks from the work point just inboard of the platform
      sparkSrc.push(tmpC.set(lp[0].x, lp[0].y + 1.55, lp[0].z + (st === 1 ? 0.3 : -0.9)).clone());
      if (!phone) sparkSrc.push(V(lp[1].x, lp[1].y + 1.55, lp[1].z + (st === 1 ? -0.3 : 0.9)));
    }

    // People
    people.forEach((w) => { w.on = false; });
    const W = (i) => (i < NW - 2 ? people[i] : null);
    const on = (w) => { if (w) w.on = true; return w; };
    // 0: banksman by the crane while it works
    if (crane.visible && prog < CRANE_OUT[0] + 0.01) on(W(0)) && place(W(0), crane.position.x + 7.5, CRANE_Z - 6, GROUND, hook.position.x, hook.position.z, 'signal');
    // 1, 2: tag lines on the piece in the air, otherwise walking the laydown
    if (activeLift) {
      activeLift.obj.getWorldPosition(tmpC);
      const fx = tmpC.x, fz = tmpC.z;
      on(W(1)) && place(W(1), fx + 2.2, fz + 6.5, GROUND, fx, fz, 'tag');
      on(W(2)) && place(W(2), fx - 2.4, fz + 7.2, GROUND, fx, fz, 'point');
    } else {
      on(W(1)) && patrol(W(1), LAY.x - 3, LAY.z - 2, X0 + 8, 12.5, t, 1.25, 2);
      on(W(2)) && patrol(W(2), 4, 13, LAY.x + 3, LAY.z - 1, t + 4, 1.2, 2.5);
    }
    // 3, 4: on the lifts once they work
    if (st >= 1) {
      for (const [k, lf] of [[3, liftA], [4, liftB]]) {
        const w = on(W(k)); if (!w) continue;
        const top = lp[k - 3];
        const inward = st === 1 ? 0 : (k === 3 ? -1 : 1);
        place(w, top.x + (k === 3 ? -0.5 : 0.5), top.z, top.y, top.x, top.z + inward * 4 + (st === 1 ? (k === 3 ? 0.01 : -0.01) : 0), top.y > GROUND + 2.5 ? (st === 1 ? 'reach' : 'work') : 'stand');
        if (st === 1) w.yaw = k === 3 ? Math.PI / 2 : -Math.PI / 2;
      }
    } else {
      // stage 1: two men bolting column bases along the frame line
      const fr = clamp(Math.floor((prog - 0.02) / 0.0215), 0, BAYS);
      const bx = X0 + fr * BAY;
      on(W(3)) && place(W(3), bx + 0.7, HALF + 1.1, GROUND, bx, HALF, 'work');
      on(W(4)) && place(W(4), bx - 0.6, -HALF - 1.1, GROUND, bx, -HALF, 'work');
    }
    // 5, 6: to and from the site cabins
    on(W(5)) && patrol(W(5), -33, 16.5, -22, 13, t, 1.3, 3);
    on(W(6)) && patrol(W(6), -31, 20, 6, 14.5, t + 9, 1.35, 4);
    // 7: at the stock: steel at first, then the sheet pallets
    if (prog < 0.25) on(W(7)) && place(W(7), LAY.x + 2, LAY.z + 2.4, GROUND, LAY.x, LAY.z, 'work');
    else if (prog > 0.47 && prog < 0.95) on(W(7)) && patrol(W(7), SHEET_STOCK.x - 1, SHEET_STOCK.z - 4, SHEET_STOCK.x + 6, SHEET_STOCK.z - 4, t, 1.1, 3);
    // 8: site engineer at the board with a tablet
    on(W(8)) && place(W(8), 33.5, 13.5 + Math.sin(t * 0.2) * 0.4, GROUND, 0, 0, 'point');
    // 9: gate man
    on(W(9)) && place(W(9), ROAD_X0 + 3.5, 6.2, GROUND, ROAD_X0 + 30, 0, prog > 0.84 && prog < 0.95 ? 'signal' : 'stand');
    // 10, 11: a sheeting crew walking sheets along the wall in stage 3, then sweeping the apron
    if (st === 2) {
      on(W(10)) && patrol(W(10), SHEET_STOCK.x - 2, SHEET_STOCK.z - 4, -14, HALF + 4, t, 1.2, 1.5);
      on(W(11)) && patrol(W(11), SHEET_STOCK.x - 1, SHEET_STOCK.z - 3, -12.6, HALF + 4.6, t, 1.2, 1.5);
    } else if (st === 3) {
      on(W(10)) && patrol(W(10), L / 2 + 3, -5, L / 2 + 3, 5, t, 0.7, 1);
      on(W(11)) && place(W(11), L / 2 + 6, 3.5, GROUND, L / 2, 0, 'work');
    }
    // 12, 13: unloading truck 2; walking the pad
    if (prog > T2in[1] - 0.005 && prog < T2out[0]) on(W(12)) && place(W(12), 24, 20.6, GROUND, 24, 23, 'reach');
    on(W(13)) && patrol(W(13), -20, 14, 20, 14.5, t + 3, 1.3, 6);
    // 14+: extra hands on desktop
    for (let i = 14; i < NW - 2; i++) {
      const w = on(W(i));
      if (st === 0) place(w, X0 + (i - 14) * 6 + 3, -HALF - 3 - (i % 2), GROUND, 0, 0, i % 2 ? 'stand' : 'point');
      else patrol(w, -22 + (i - 14) * 9, -HALF - 3, -10 + (i - 14) * 9, -HALF - 3.5, t + i * 2, 1.1, 2);
    }
    // Handover: project manager waits at the door; the client walks over from the car
    const pm = people[NW - 2], cl = people[NW - 1];
    if (prog > 0.88) {
      pm.on = true;
      const k = win(prog, 0.95, 0.985);
      if (k <= 0) place(pm, L / 2 + 3.2, -2.2, GROUND, 31, 8.5, 'stand');
      else walkTo(pm, L / 2 + 3.2, -2.2, L / 2 + 2.6, 1.0, k);
      if (k >= 1) place(pm, L / 2 + 2.6, 1.0, GROUND, L / 2 + 3.6, 1.6, 'point');
    }
    if (prog > TSUV[1] - 0.001) {
      cl.on = true;
      const k = win(prog, 0.952, 0.99);
      walkTo(cl, 30.4, 7.2, L / 2 + 3.6, 1.6, k);
      if (k >= 1) place(cl, L / 2 + 3.6, 1.6, GROUND, L / 2, 0, 'stand');
    }
    writePeople(t);
    updateSparks(t);
    updateDust(dt);
    updateMotes(t, low);
    updateBirds(t);

    // Small things that keep moving
    vents.forEach((h, i) => { h.rotation.y = t * (2.2 + i * 0.13) + i; });
    sock.rotation.y = -0.6 + Math.sin(t * 0.35) * 0.25;
    sock.rotation.z = -0.12 + Math.sin(t * 2.3) * 0.05;

    // The roller shutter rolls up at handover and the lit inside shows
    const open = smooth(win(prog, 0.9, 0.965));
    shutter.scale.y = 1 - open * 0.94;
    shutter.position.y = -(DOOR_H - 0.1) / 2 * (1 - open * 0.94);
    interior.visible = open > 0.01;
    M.interior.emissiveIntensity = open * (0.9 + dusk * 0.8);
    doorLight.intensity = open * 60;
    // Evening lights come on as the sun goes down
    skylights.forEach((s) => { s.material.emissiveIntensity = dusk * 0.5 * open; });
    M.lamp.emissiveIntensity = dusk * 4;
    cabinWin.emissiveIntensity = dusk * 1.4;
    grade.uniforms.uTime.value = t;
    SU.time.value = t * 40 + 300;
    placeCamera(story, t, still);
  };

  /* ---------- On-screen guide: construction phase, progress, specs, hover names ---------- */
  // Thirteen phases in story order (scroll fractions where each begins), matched to what the scene shows.
  const PHASES = [
    [0, 'Empty site'], [0.012, 'Setting out and ground prep'], [0.03, 'Slab pour'], [0.06, 'Anchor bolts and base plates'],
    [0.085, 'Columns tilted up'], [0.15, 'Crane lifts the rafters'], [0.2, 'Bolted frame connections'],
    [0.25, 'Roof purlins'], [0.34, 'Wall girts and bracing'], [0.5, 'Wall cladding'],
    [0.75, 'Roof sheets'], [0.88, 'Trims, doors and site clean-up'], [0.95, 'Handed over'],
  ];
  const el = (tag, cls, html) => { const e = document.createElement(tag); e.className = cls; if (html) e.innerHTML = html; return e; };
  const hud = el('div', 'build-phase');
  hud.setAttribute('aria-hidden', 'true');
  hud.innerHTML = '<span class="build-phase-n"><b>01</b> / 13</span><span class="build-phase-t"></span><i class="build-phase-bar"><b></b></i>';
  const hudN = hud.querySelector('b'), hudT = hud.querySelector('.build-phase-t'), hudBar = hud.querySelector('.build-phase-bar b');
  for (let i = 1; i < PHASES.length; i++) { const tk = document.createElement('u'); tk.style.left = (PHASES[i][0] * 100).toFixed(2) + '%'; hud.querySelector('.build-phase-bar').appendChild(tk); }
  scene3d.appendChild(hud);
  let lastPhase = -1;
  const updateHud = (prog) => {
    let ph = 0; while (ph < PHASES.length - 1 && prog >= PHASES[ph + 1][0]) ph++;
    if (ph !== lastPhase) {
      lastPhase = ph;
      hudN.textContent = String(ph + 1).padStart(2, '0');
      hudT.textContent = PHASES[ph][1];
      hud.classList.toggle('is-done', ph === PHASES.length - 1);
      hudT.classList.remove('is-in'); void hudT.offsetWidth; hudT.classList.add('is-in');
    }
    hudBar.style.transform = 'scaleX(' + clamp(prog).toFixed(4) + ')';
  };
  // Building specifications behind the sample-project tag
  const tag = root.querySelector('.build-tag');
  let specs = null;
  if (tag) {
    specs = el('div', 'build-specs', '<b>Sample project</b><dl>'
      + '<dt>Size</dt><dd>48 m × 20 m, 8 bays of 6 m</dd><dt>Height</dt><dd>7 m eave, 9 m ridge</dd>'
      + '<dt>Primary steel</dt><dd>Tapered I-section portal frames, bolted</dd><dt>Secondary</dt><dd>Galvanised purlins and girts</dd>'
      + '<dt>Cladding</dt><dd>Ribbed metal sheet, roof skylights</dd><dt>Steel weight</dt><dd>68 t</dd></dl>');
    specs.id = 'build-specs';
    scene3d.appendChild(specs);
    const btn = el('button', 'build-tag build-tag-btn', tag.innerHTML + ' <em>Specs</em>');
    btn.type = 'button';
    btn.setAttribute('aria-expanded', 'false');
    btn.setAttribute('aria-controls', 'build-specs');
    btn.addEventListener('click', () => { const open = !specs.classList.contains('is-open'); specs.classList.toggle('is-open', open); btn.setAttribute('aria-expanded', String(open)); });
    tag.replaceWith(btn);
    scene3d.removeAttribute('aria-hidden');
    canvas.setAttribute('aria-hidden', 'true');
  }
  // Loading: a quiet line while the textures arrive, gone at the first finished picture
  const loader = el('div', 'build-loader', '<span>Preparing the site</span><i><b></b></i>');
  scene3d.appendChild(loader);
  let loaded = false;
  const loadDone = () => { if (loaded) return; loaded = true; loader.classList.add('is-gone'); setTimeout(() => loader.remove(), 900); };
  THREE.DefaultLoadingManager.onProgress = (u, n, total) => { loader.querySelector('b').style.transform = 'scaleX(' + (n / Math.max(1, total)).toFixed(3) + ')'; };
  THREE.DefaultLoadingManager.onLoad = () => setTimeout(loadDone, 150);
  setTimeout(loadDone, 9000);
  // Hover names for the parts of the building (mouse only, never in the way of scrolling)
  const LABELS = new Map([
    [M.frame, ['Primary steel frame', 'Tapered I-section columns and rafters']],
    [M.plate, ['Bolted connection', 'End plates, stiffeners and base plates']],
    [M.rod, ['Anchor bolts and bracing', 'Cast-in bolts and cross-bracing rods']],
    [M.galv, ['Purlins and girts', 'Galvanised cold-formed secondary steel']],
    [M.wall, ['Wall cladding', 'Ribbed metal sheet']],
    [M.roof, ['Roof sheeting', 'Ribbed metal sheet']],
    [M.skylight, ['Skylight', 'Translucent roof panel']],
    [M.trim, ['Trims and flashings', 'Folded edge trims']],
    [M.shutter, ['Roller shutter', 'Main loading door']],
    [M.slab, ['Floor slab', 'Ground-bearing concrete']],
    [M.grout, ['Grout pad', 'Under each base plate']],
  ]);
  crane.userData.label = ['Mobile crane', 'Lifts the frames, then leaves site'];
  let hoverOn = false;
  if (!coarse) {
    const tip = el('div', 'build-hover', '<b></b><span></span>');
    scene3d.appendChild(tip);
    const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
    let pend = null, lastRay = 0;
    const labelOf = (hit) => {
      for (let o = hit.object; o && o !== world; o = o.parent) if (o.userData.label) return o.userData.label;
      let m = hit.object.material;
      if (Array.isArray(m)) m = m[hit.face ? hit.face.materialIndex : 0];
      if (!m || m.opacity < 0.5) return null;
      return LABELS.get(m.userData.src || m) || null;
    };
    let lastScroll = 0;
    window.addEventListener('scroll', () => { lastScroll = performance.now(); }, { passive: true });
    const pick = () => {
      if (!pend || dead) return;
      if (performance.now() - lastScroll < 300) { tip.classList.remove('is-on'); return; } // never while scrolling
      const { x, y } = pend; pend = null;
      const r = canvas.getBoundingClientRect();
      ndc.set(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, camera);
      const hits = ray.intersectObject(world, true);
      const hit = hits.find((h) => h.object.visible && h.distance < 400);
      const lab = hit ? labelOf(hit) : null;
      hoverOn = !!lab;
      tip.classList.toggle('is-on', hoverOn);
      if (lab) {
        tip.firstChild.textContent = lab[0]; tip.lastChild.textContent = lab[1];
        tip.style.transform = `translate(${Math.round(x - r.left + 16)}px, ${Math.round(y - r.top + 14)}px)`;
      }
    };
    canvas.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse') return;
      pend = { x: e.clientX, y: e.clientY };
      const now = performance.now();
      if (now - lastRay > 90) { lastRay = now; requestAnimationFrame(pick); }
    }, { passive: true });
    canvas.addEventListener('pointerleave', () => { pend = null; hoverOn = false; tip.classList.remove('is-on'); });
  }

  /* ---------- Rendering ---------- */
  /* ---------- Speed: fewer draw calls, no first-time stalls while scrolling ---------- */
  // 1. Anything that never moves, never hides and isn't a building piece is merged by material,
  //    found by running the whole story once and watching what changes.
  // 2. Tiny parts stop casting shadows (their shadows are smaller than a pixel of the shadow map).
  // 3. Every shader and every buffer is prepared at load, behind the loading line, not mid-scroll.
  {
    const inPiece = new Set();
    for (const p of pieces) for (const q of p.meshes) inPiece.add(q.m);
    // Parts that never move against their parent (a truck's cab, a crane's boom sections, the site cabins)
    // are merged per parent and material; wheels, hooks and anything that hides or moves stay separate.
    const cand = [];
    world.traverse((o) => {
      if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh || inPiece.has(o) || Array.isArray(o.material)) return;
      o.updateMatrix();
      cand.push({ o, m: o.matrix.clone(), v: o.visible, still: true });
    });
    // inside each building piece, parts fixed to the piece are merged too (the piece still moves and fades as one)
    const pc = [];
    for (const p of pieces) for (const q of p.meshes) {
      const o = q.m;
      if (o.parent !== p.obj || o.isInstancedMesh || Array.isArray(o.material)) continue;
      o.updateMatrix();
      pc.push({ p, q, o, m: o.matrix.clone(), v: o.visible, still: true });
    }
    for (let i = 0; i <= 120; i++) {
      update(i / 120, 3 + i * 0.37, 1 / 30, false);
      for (const c of pc) if (c.still) { c.o.updateMatrix(); if (c.o.visible !== c.v || !c.o.matrix.equals(c.m)) c.still = false; }
      for (const c of cand) if (c.still) { c.o.updateMatrix(); if (c.o.visible !== c.v || !c.o.matrix.equals(c.m)) c.still = false; }
    }
    const groupsByKey = new Map();
    for (const c of cand) {
      if (!c.still || !c.v) continue;
      const g = c.o.geometry, mat = c.o.material;
      const attrs = Object.keys(g.attributes).sort().join(',');
      const key = c.o.parent.uuid + '|' + mat.uuid + '|' + c.o.castShadow + '|' + c.o.receiveShadow + '|' + c.o.renderOrder + '|' + c.o.frustumCulled + '|' + attrs + '|' + !!g.index;
      if (!groupsByKey.has(key)) groupsByKey.set(key, []);
      groupsByKey.get(key).push(c.o);
    }
    let removed = 0;
    for (const list of groupsByKey.values()) {
      if (list.length < 2) continue;
      const geos = list.map((o) => o.geometry.clone().applyMatrix4(o.matrix));
      let g = null;
      try { g = mergeGeometries(geos); } catch (e) { g = null; }
      geos.forEach((x) => x.dispose());
      if (!g) continue;
      const first = list[0], parent = first.parent;
      const m = new THREE.Mesh(g, first.material);
      m.castShadow = first.castShadow; m.receiveShadow = first.receiveShadow; m.renderOrder = first.renderOrder; m.frustumCulled = first.frustumCulled;
      parent.add(m);
      for (const o of list) { parent.remove(o); removed++; }
      removed--;
    }
    // tiny parts: no shadow casting
    const sc = V(0, 0, 0);
    world.traverse((o) => {
      if (!o.isMesh || !o.castShadow || o.isInstancedMesh) return;
      if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
      o.getWorldScale(sc);
      if (o.geometry.boundingSphere.radius * Math.max(sc.x, sc.y, sc.z) < 0.45) o.castShadow = false;
    });
    for (const p of pieces) for (const q of p.meshes) { if (!q.m.geometry.boundingSphere) q.m.geometry.computeBoundingSphere(); if (q.m.geometry.boundingSphere.radius < 0.45) q.cast = false; }
    {
      const byKey = new Map();
      for (const c of pc) {
        if (!c.still || !c.v) continue;
        const mt = c.o.material, g = c.o.geometry;
        const key = c.p.obj.uuid + '|' + (mt.userData.src ? mt.userData.src.uuid : mt.uuid) + '|' + (mt.color ? mt.color.getHex() : '') + '|' + mt.opacity + '|' + c.q.cast + '|' + c.o.receiveShadow + '|' + c.o.renderOrder + '|' + Object.keys(g.attributes).sort().join(',') + '|' + !!g.index;
        if (!byKey.has(key)) byKey.set(key, []);
        byKey.get(key).push(c);
      }
      const touched = new Set();
      for (const list of byKey.values()) {
        if (list.length < 2) continue;
        const geos = list.map((c) => c.o.geometry.clone().applyMatrix4(c.o.matrix));
        let g = null;
        try { g = mergeGeometries(geos); } catch (e) { g = null; }
        geos.forEach((x) => x.dispose());
        if (!g) continue;
        const f = list[0];
        const m = new THREE.Mesh(g, f.o.material);
        m.castShadow = f.o.castShadow; m.receiveShadow = f.o.receiveShadow; m.renderOrder = f.o.renderOrder;
        f.p.obj.add(m);
        for (const c of list) { c.p.obj.remove(c.o); removed++; }
        removed--;
        touched.add(f.p);
        m.userData.cast = f.q.cast;
      }
      // rebuild each touched piece's lists of meshes and materials
      for (const p of touched) {
        const keep = new Map(p.meshes.map((q) => [q.m, q.cast]));
        const oldMats = new Map(p.mats.map((s2) => [s2.m, s2]));
        p.meshes = []; p.mats = [];
        p.obj.traverse((o) => {
          if (!o.isMesh) return;
          p.meshes.push({ m: o, cast: keep.has(o) ? keep.get(o) : !!o.userData.cast });
          const s2 = oldMats.get(o.material);
          if (s2 && !p.mats.includes(s2)) p.mats.push(s2);
        });
        p.alpha = -1;
      }
    }
    update(0, 0, 1 / 30, true);
  }
  // Shadows are drawn once per frame on demand (the effects passes would otherwise redraw them)
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;

  let shown = 0, wanted = 0, time = 0, lastNow = 0, lastDraw = 0, visible = false, running = false, useGsap = false, paused = false;
  let frames = 0, level = 0, resized = false;
  // Two ways to draw: the full film look, or a plain direct render for phones whose GPU can't run the effects.
  const forced = (new URLSearchParams(window.location.search).get('scene3d') || '').toLowerCase();
  // Phones draw straight to the screen: lighter on memory, and it avoids the effect buffers some phone GPUs can't draw into.
  let safe = false;
  // The direct render grades colour in its tone mapping, and the page adds the soft vignette in CSS.
  const setSafe = (v) => {
    safe = v;
    renderer.toneMapping = v ? THREE.CustomToneMapping : THREE.NeutralToneMapping;
    root.classList.toggle('is-plain', v);
  };
  setSafe(forced === 'safe' || (phone && forced !== 'full'));
  // Prepare every shader (opaque and see-through versions) and upload every buffer now
  {
    const hidden = [];
    scene.traverse((o) => { if (!o.visible) { hidden.push(o); o.visible = true; } });
    for (const p of pieces) for (const q of p.meshes) q.m.castShadow = q.cast;
    renderer.shadowMap.needsUpdate = true;
    const pmats = [];
    for (const p of pieces) for (const s of p.mats) pmats.push(s);
    const warm = new THREE.WebGLRenderTarget(64, 64);
    try {
      // both for drawing straight to the screen (phones) and into the effects buffers (computers)
      for (const pass of [0, 1]) {
        for (const tgt of [null, warm]) {
          renderer.setRenderTarget(tgt);
          renderer.compile(scene, camera);
          renderer.shadowMap.needsUpdate = true;
          renderer.render(scene, camera);
        }
        for (const s of pmats) { s.m.transparent = pass === 0 ? !s.tr : s.tr; s.m.needsUpdate = true; }
      }
    } catch (e) { /* warming is only a speed-up */ }
    renderer.setRenderTarget(null);
    warm.dispose();
    hidden.forEach((o) => { o.visible = false; });
    for (const p of pieces) p.alpha = -1;
    renderer.shadowMap.needsUpdate = true;
  }
  let shadowTick = 0;
  const render = () => { if (++shadowTick % (phone ? 3 : 2) === 0 || shadowTick < 3) renderer.shadowMap.needsUpdate = true; if (safe) { renderer.setRenderTarget(null); renderer.render(scene, camera); } else composer.render(); };
  // Read a few pixels straight after drawing: a frame that is all one colour means nothing really drew.
  const gl = renderer.getContext();
  const px = new Uint8Array(4);
  const drewSomething = () => {
    if (forced === 'fail') return false;
    if (gl.isContextLost()) return false;
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    if (!w || !h) return false;
    renderer.setRenderTarget(null);
    let first = null, differ = false, lit = false;
    for (const [x, y] of [[0.5, 0.3], [0.5, 0.7], [0.25, 0.5], [0.75, 0.5], [0.5, 0.5], [0.85, 0.85]]) {
      gl.readPixels(Math.floor(w * x), Math.floor(h * y), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      if (px[0] + px[1] + px[2] > 30) lit = true;
      const k = px[0] + ',' + px[1] + ',' + px[2];
      if (first === null) first = k; else if (k !== first) differ = true;
    }
    return lit && differ;
  };
  const draw = (dt, still = false) => {
    update(shown, time, dt, still);
    render();
    updateCards(shown);
    updateHud(shown);
  };
  // Give up on 3D and show the still picture and plain cards again, never an empty box.
  let dead = false;
  const giveUp = () => {
    if (dead) return;
    dead = true; paused = true;
    root.classList.remove('is-live');
    try { renderer.dispose(); } catch (e) { /* ignore */ }
  };
  // Draw, check the result, and step down to the plain renderer (then to the picture) if it came out empty.
  const checkedDraw = (dt, still) => {
    try { draw(dt, still); } catch (e) { /* fall through to the check */ }
    if (drewSomething()) return true;
    if (!safe) {
      setSafe(true);
      try { draw(dt, still); } catch (e) { /* ignore */ }
      if (drewSomething()) return true;
    }
    giveUp();
    return false;
  };
  // Smoothness first: watch how long frames really take and trade a little resolution for frame rate,
  // in small steps, then win it back when the device has room again. Effects only go as a last resort.
  let dpr = 1;
  const nativeDpr = () => window.devicePixelRatio || 1;
  const setDpr = (d) => {
    dpr = clamp(d, Math.min(Q.minDpr, nativeDpr()), Math.min(Q.dpr, nativeDpr()));
    renderer.setPixelRatio(dpr);
    renderer.setSize(viewW, viewH, false);
    if (!safe) { composer.setPixelRatio(dpr); composer.setSize(viewW, viewH); }
  };
  let avgGap = 1000 / 60, slowFor = 0, fastFor = 0, drops = 0;
  const tune = (gap) => {
    // pauses (tab switch, scene off screen) restart the clock, so a long gap here is a slow frame
    avgGap += (Math.min(gap, 100) - avgGap) * 0.08;
    const budget = 1000 / Q.fps;
    if (avgGap > budget * 1.3) { slowFor++; fastFor = 0; } else if (avgGap < budget * 1.08) { fastFor++; slowFor = Math.max(0, slowFor - 1); } else { slowFor = Math.max(0, slowFor - 1); fastFor = 0; }
    if (slowFor > 14) {
      slowFor = 0; avgGap = budget;
      if (gtao && gtao.enabled && !safe) gtao.enabled = false; // the costliest effect goes first
      else if (dpr > Math.min(Q.minDpr, nativeDpr()) + 0.01) { setDpr(dpr - 0.25); drops++; }
      else if (bloom.enabled && !safe) bloom.enabled = false;
      else if (SU.cloudCoverage.value > 0) SU.cloudCoverage.value = 0; // clouds cost a lot of sky pixels
      else if (Q.fps > 30) Q.fps = 30;
      level++;
    } else if (fastFor > 150 && drops < 3 && dpr < Math.min(Q.dpr, nativeDpr()) - 0.01) {
      fastFor = 0; setDpr(dpr + 0.25);
    }
  };
  const frame = (now) => {
    if (!visible || paused || document.hidden) { running = false; return; }
    requestAnimationFrame(frame);
    const minGap = 1000 / Q.fps - 1.5;
    if (now - lastDraw < minGap) return;
    const dt = Math.min(0.1, lastNow ? (now - lastNow) / 1000 : 1 / 60);
    if (lastNow && frames > 10) tune(now - lastNow);
    lastNow = now; lastDraw = now;
    time += dt;
    if (!useGsap) {
      shown += (wanted - shown) * Math.min(1, dt * 8);
      if (Math.abs(wanted - shown) < 0.0003) shown = wanted;
    }
    // check the picture now and then; fall back if the GPU stopped drawing
    if (frames === 2 || frames % 150 === 149) { if (!checkedDraw(dt)) return; }
    else {
      try { draw(dt); } catch (e) { if (!checkedDraw(dt)) return; }
    }
    frames++;
  };
  const kick = () => { if (!running && visible && !paused) { running = true; lastNow = 0; requestAnimationFrame(frame); } };

  const resize = () => {
    if (header) root.style.setProperty('--build-top', header.offsetHeight + 'px');
    const w = scene3d.clientWidth, h = scene3d.clientHeight;
    if (!w || !h) return;
    viewW = w; viewH = h;
    setDpr(dpr === 1 && !resized ? Q.dpr : dpr);
    resized = true;
    // On phones the card covers the bottom of the scene: keep the building in the space above it.
    cardSpace = small.matches ? Math.min(h * 0.62, Math.max(...steps.map((st) => st.offsetHeight)) + 46) : 0;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    if (!dead) checkedDraw(0, true);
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
    useGsap = true;
    let lenis = null;
    if (Lenis) {
      lenis = new Lenis({ lerp: 0.1, anchors: true, autoRaf: false, syncTouch: false });
      lenis.on('scroll', ScrollTrigger.update);
      gsap.ticker.add((tm) => lenis.raf(tm * 1000));
      gsap.ticker.lagSmoothing(0);
    }
    const state = { p: 0 };
    gsap.fromTo(state, { p: 0 }, {
      p: 1,
      ease: 'none',
      onUpdate: () => { shown = state.p; },
      scrollTrigger: { trigger: stage, start: () => `top top+=${headerH()}`, end: 'bottom bottom', scrub: coarse ? 0.4 : 0.9, invalidateOnRefresh: true },
    });
    jumpTo = (i) => (lenis ? lenis.scrollTo(stageY(i), { duration: 1.6 }) : window.scrollTo({ top: stageY(i), behavior: 'smooth' }));
    window.__novMotion = { gsap, ScrollTrigger, lenis };
  } else {
    wanted = shown = progressNow();
    window.addEventListener('scroll', () => { wanted = progressNow(); }, { passive: true });
    jumpTo = (i) => window.scrollTo({ top: stageY(i), behavior: 'smooth' });
  }
  // Keep the scene moving only while it is on screen
  new IntersectionObserver((entries) => {
    visible = entries.some((e) => e.isIntersecting);
    if (visible) { if (!useGsap) wanted = progressNow(); kick(); }
  }, { rootMargin: '10% 0px' }).observe(stage);
  document.addEventListener('visibilitychange', kick);
  window.addEventListener('resize', resize);
  small.addEventListener('change', resize);
  dots.forEach((d, i) => { d.style.cursor = 'pointer'; d.addEventListener('click', () => jumpTo(i)); });
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); giveUp(); });

  resize();
  if (dead) return null;
  // Used for the still picture shown when 3D can't run, and for test recordings
  const api = {
    draw: (p, c = false, tm = null, dt = 1 / 30) => { centered = c; shown = wanted = p; if (tm !== null) time = tm; update(shown, time, dt, tm === null); render(); updateCards(shown); updateHud(shown); },
    pause: (v = true) => { paused = v; if (!v) kick(); },
    quality: () => ({ level, safe, dead, ao: !!(gtao && gtao.enabled), dpr: renderer.getPixelRatio(), fps: Q.fps, gap: Math.round(avgGap * 10) / 10 }),
  };
  window.__novBuild = api;
  return api;
}
