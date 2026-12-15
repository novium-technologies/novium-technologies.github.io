/* Novium landing page | Scroll story: a steel building goes up on a live desert site as the visitor scrolls.
   Static cards and a picture show without JavaScript, without WebGL, or with reduced motion.

   The 3D scene lives in src/build-scene/scene.js and is bundled into vendor/build-scene.min.js.
   Open-source parts (all free for commercial use):
   - three.js r187 (MIT) for the 3D scene.
   - GSAP 3.15 + ScrollTrigger (GSAP standard no-charge licence) for the scroll timeline.
   - Lenis 1.3 (MIT) for smooth scrolling. */
const SCENE_URL = new URL('vendor/build-scene.min.js', import.meta.url).href;
const MOTION_URL = new URL('vendor/motion.min.js', import.meta.url).href;
const ASSETS = new URL('assets/build/', import.meta.url).href;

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
      Promise.all([import(SCENE_URL), import(MOTION_URL).catch(() => null)])
        .then(([sceneMod, motion]) => sceneMod.start(root, motion, ASSETS))
        .catch(() => { root.classList.remove('is-live'); });
    }
  }, { rootMargin: '120% 0px' });
  io.observe(root);
  reduceMotion.addEventListener('change', () => { if (reduceMotion.matches) window.location.reload(); });
}
