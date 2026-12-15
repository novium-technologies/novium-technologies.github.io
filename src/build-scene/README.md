# Scroll 3D building

`scene.js` is the source of the steel building scene in the "How it works" section.
It is bundled into `vendor/build-scene.min.js`, which `build-story.js` loads only when
the section is near, WebGL works and the visitor has not asked for reduced motion.
Otherwise the still picture `assets/work/steel-building-3d.jpg` shows.

Build (needs `three` and `esbuild` from npm):

    npx esbuild src/build-scene/scene.js --bundle --format=esm --minify \
      --legal-comments=inline --target=es2020 --outfile=vendor/build-scene.min.js

`bake_textures.py` makes the ground, concrete and rock textures in `assets/build/`
(Python with numpy and Pillow; all procedural, no outside images).

Libraries: three.js (MIT), GSAP with ScrollTrigger (free for commercial use under the
GSAP standard licence), Lenis (MIT). Licence notices stay inline in the bundles.
