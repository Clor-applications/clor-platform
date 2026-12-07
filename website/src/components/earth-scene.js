/*
 * The Earth at night, turned to India, with the CLOR products circling above
 * it. The city lights come from NASA's Black Marble map (public domain),
 * tinted orange in the shader; the products ride an orbit as anchors that the
 * page dresses as buttons.
 *
 * createEarthScene(canvas, { items, map, pointerTarget, onPlace }) -> { select(index), hold(on), dispose() }
 * onPlace([{ x, y, front, hidden }]) is called every frame, one entry per item, in canvas pixels.
 */
import {
  AdditiveBlending,
  BackSide,
  BufferAttribute,
  BufferGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  Points,
  PointsMaterial,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  SRGBColorSpace,
  TextureLoader,
  TorusGeometry,
  Vector3,
  WebGLRenderer,
} from 'three';

const TAU = Math.PI * 2;
const R = 2;
/* India sits near 79°E, 22°N; these turn that point to face the reader. */
const INDIA_Y = -((79 + 90) * Math.PI) / 180;
const INDIA_X = (17 * Math.PI) / 180;

const earthVertex = `
  varying vec2 vUv;
  varying vec3 vNormal;
  void main() {
    vUv = uv;
    vNormal = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;
const earthFragment = `
  uniform sampler2D map;
  uniform sampler2D day;
  varying vec2 vUv;
  varying vec3 vNormal;
  void main() {
    vec3 night = texture2D(map, vUv).rgb;
    /* The same map read soft (a lower mip) gives each city a halo. */
    vec3 soft = texture2D(map, vUv, 2.5).rgb;
    vec3 wide = texture2D(map, vUv, 4.5).rgb;
    float lum = max(night.r, night.g);
    float core = smoothstep(0.07, 0.4, lum);
    float halo = smoothstep(0.05, 0.4, max(soft.r, soft.g));
    float haze = smoothstep(0.04, 0.3, max(wide.r, wide.g));
    /*
     * The daylight map, dimmed to moonlight, gives the land its shape and
     * relief, so the continents and India's coast read clearly under the lights.
     */
    vec3 sun = texture2D(day, vUv).rgb;
    /* Read a little soft, so the coast is a clean edge and not a speckle. */
    vec3 calm = texture2D(day, vUv, 1.5).rgb;
    float land = smoothstep(-0.01, 0.05, max(calm.r, calm.g) - calm.b);
    vec3 sea = vec3(0.006, 0.016, 0.042);
    float relief = dot(sun, vec3(0.33));
    vec3 soil = vec3(0.13, 0.22, 0.38) * (0.6 + relief * 1.2);
    vec3 ground = mix(sea, soil, land);
    vec3 lights = vec3(1.0, 0.50, 0.10) * core * 2.2 + vec3(1.0, 0.33, 0.02) * halo * 1.9 + vec3(1.0, 0.26, 0.0) * haze * 0.9;
    float facing = max(dot(vNormal, vec3(0.0, 0.0, 1.0)), 0.0);
    float rim = pow(1.0 - facing, 3.5);
    /* First light on the eastern limb. */
    float dawn = pow(max(dot(vNormal, normalize(vec3(0.92, 0.28, 0.25))), 0.0), 7.0);
    vec3 colour = ground * (0.6 + 0.4 * facing) + lights * (0.35 + 0.65 * facing);
    colour += vec3(0.16, 0.36, 0.85) * rim * 0.9 + vec3(0.55, 0.75, 1.0) * dawn * 0.9;
    gl_FragColor = vec4(colour, 1.0);
  }`;
const airFragment = `
  varying vec3 vNormal;
  void main() {
    float edge = 1.0 - abs(dot(vNormal, vec3(0.0, 0.0, 1.0)));
    float rim = pow(edge, 5.0) * 0.0 + pow(max(0.62 - dot(vNormal, vec3(0.0, 0.0, 1.0)), 0.0), 4.5);
    float dawn = 0.55 + 0.9 * pow(max(dot(vNormal, normalize(vec3(0.9, 0.3, -0.3))), 0.0), 2.0);
    gl_FragColor = vec4(0.30, 0.55, 1.0, 1.0) * rim * dawn * 2.4;
  }`;

export function createEarthScene(canvas, { items = [], map = '/space/earth-night.jpg', pointerTarget, onPlace } = {}) {
  const listenOn = pointerTarget || canvas;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0x000000, 0);

  const scene = new Scene();
  const camera = new PerspectiveCamera(32, 1, 0.1, 80);
  camera.position.set(0, 0.2, 9.4);
  camera.lookAt(0, 0, 0);
  const disposables = [];
  const keep = (thing) => {
    disposables.push(thing);
    return thing;
  };

  const rig = new Group();
  scene.add(rig);

  const texture = keep(new TextureLoader().load(map, () => draw(0)));
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  texture.generateMipmaps = true;
  const daylight = keep(new TextureLoader().load('/space/earth-day.jpg', () => draw(0)));
  daylight.colorSpace = SRGBColorSpace;
  daylight.anisotropy = 8;
  const tilt = new Group();
  tilt.rotation.x = INDIA_X;
  rig.add(tilt);
  const globe = new Mesh(
    keep(new SphereGeometry(R, 96, 96)),
    keep(new ShaderMaterial({ uniforms: { map: { value: texture }, day: { value: daylight } }, vertexShader: earthVertex, fragmentShader: earthFragment })),
  );
  tilt.add(globe);
  const air = new Mesh(
    keep(new SphereGeometry(R * 1.08, 64, 64)),
    keep(new ShaderMaterial({ vertexShader: earthVertex, fragmentShader: airFragment, side: BackSide, blending: AdditiveBlending, transparent: true, depthWrite: false })),
  );
  rig.add(air);

  /*
   * Rings in every direction, like a mesh round the Earth. A cage of thin
   * rings turns slowly as one; outside it the products ride two rings, two to a ring on opposite sides.
   * The products' rings all face the viewer steeply and differ only by a turn
   * in the plane of the screen, so a product on the far side passes above or
   * beside the Earth and is never out of sight.
   */
  const cage = new Group();
  rig.add(cage);
  const wire = (reach, color, opacity) =>
    new Mesh(keep(new TorusGeometry(reach, 0.014, 8, 240)), keep(new MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false })));
  if (items.length) {
    const CAGE = 0;
    for (let i = 0; i < CAGE; i += 1) {
      const ring = wire(R * 1.2, i % 2 === 0 ? '#ffb27a' : '#8fb4ff', 0.3);
      ring.rotation.set((i / CAGE) * Math.PI, (i * 2.4) % Math.PI, 0);
      cage.add(ring);
    }
  }
  /*
   * Each product rides its ring as an anchor: an empty point whose place on
   * screen is handed back every frame (onPlace), so the page can stand a real
   * button there, with the product's own icon, that takes hover, focus and click.
   */
  const tracks = [0, 1].map((n) => {
    const orbit = new Group();
    orbit.rotation.set(1.18, 0, n ? 0.52 : -0.52);
    rig.add(orbit);
    const reach = R * 1.46;
    if (items.length) {
      const track = wire(reach, '#ff6a1a', 0.9);
      track.rotation.x = Math.PI / 2;
      orbit.add(track);
    }
    return { orbit, reach, turn: n * 0.9, speed: n ? 0.17 : 0.13 };
  });
  const anchors = items.map((item, i) => {
    const track = tracks[i % 2];
    const holder = new Group();
    track.orbit.add(holder);
    /* The two products of a ring sit half a turn apart. */
    return { holder, track, offset: Math.floor(i / 2) * Math.PI };
  });
  const placed = items.map(() => ({ x: 0, y: 0, front: 0, hidden: false }));
  const at = new Vector3();

  const STARS = 700;
  const starPositions = new Float32Array(STARS * 3);
  for (let i = 0; i < STARS; i += 1) {
    const r = 16 + Math.random() * 22;
    const t = Math.random() * TAU;
    const p = Math.acos(2 * Math.random() - 1);
    starPositions[i * 3] = r * Math.sin(p) * Math.cos(t);
    starPositions[i * 3 + 1] = r * Math.cos(p);
    starPositions[i * 3 + 2] = -Math.abs(r * Math.sin(p) * Math.sin(t)) - 4;
  }
  const starGeometry = keep(new BufferGeometry());
  starGeometry.setAttribute('position', new BufferAttribute(starPositions, 3));
  scene.add(new Points(starGeometry, keep(new PointsMaterial({ color: '#cfe0ff', size: 0.06, transparent: true, opacity: 0.8, depthWrite: false }))));

  let clock = 0;
  let frame = 0;
  let visible = true;
  let last = performance.now();
  let pointerX = 0;
  let pointerY = 0;
  let leanX = 0;
  let leanY = 0;
  let drag = null;
  let turned = 0;
  let chosen = -1; // the product brought to the front
  let held = false; // a product is under the pointer

  function layout() {
    const wide = canvas.clientWidth / Math.max(1, canvas.clientHeight);
    camera.position.z = 12.8 * Math.max(1, 1.35 / Math.max(0.55, wide));
    camera.aspect = wide;
    camera.updateProjectionMatrix();
    /* On a wide hero the Earth stands to the right, clear of the words. */
    rig.position.x = items.length && wide > 1 ? 0.15 : 0;
    rig.position.y = items.length ? 0.5 : 0;
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
  }

  function draw(dt) {
    clock += dt;
    /* The Earth turns a little way past India and back, so India never leaves the view. */
    globe.rotation.y = INDIA_Y + Math.sin(clock * 0.14) * 0.3 + turned;
    leanX += (pointerY * 0.1 - leanX) * Math.min(1, dt * 3);
    leanY += (pointerX * 0.16 - leanY) * Math.min(1, dt * 3);
    rig.rotation.set(leanX, leanY, 0);
    const moving = !held && !drag && !reduced.matches;
    if (moving) cage.rotation.y += dt * 0.05;
    cage.rotation.x = 0.3 + Math.sin(clock * 0.1) * 0.2;
    const wide = canvas.clientWidth;
    const high = canvas.clientHeight;
    for (const track of tracks) {
      const mine = anchors[chosen]?.track === track ? anchors[chosen] : null;
      if (mine) {
        /* The chosen product's ring eases round until it stands at the front, and waits. */
        const front = Math.round((track.turn + mine.offset) / TAU) * TAU - mine.offset;
        track.turn += (front - track.turn) * Math.min(1, dt * 3.5 + (dt === 0 ? 1 : 0));
      } else if (moving) {
        track.turn += dt * track.speed;
      }
    }
    anchors.forEach((anchor, i) => {
      const { holder, track } = anchor;
      const a = track.turn + anchor.offset;
      holder.position.set(Math.sin(a) * track.reach, 0, Math.cos(a) * track.reach);
      holder.getWorldPosition(at);
      at.project(camera);
      const spot = placed[i];
      spot.x = ((at.x + 1) / 2) * wide;
      spot.y = ((1 - at.y) / 2) * high;
      spot.front = (Math.cos(a) + 1) / 2;
      spot.hidden = false;
    });
    if (anchors.length) onPlace?.(placed);
    renderer.render(scene, camera);
  }

  function tick(now) {
    frame = 0;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    draw(dt);
    if (visible && !reduced.matches) frame = requestAnimationFrame(tick);
  }
  function wake() {
    if (frame) return;
    last = performance.now();
    if (reduced.matches) {
      draw(0);
      return;
    }
    frame = requestAnimationFrame(tick);
  }

  function onMove(event) {
    const box = listenOn.getBoundingClientRect();
    pointerX = ((event.clientX - box.left) / box.width) * 2 - 1;
    pointerY = ((event.clientY - box.top) / box.height) * 2 - 1;
    if (drag) {
      if (Math.abs(event.clientX - drag.x) > 4) drag.moved = true;
      turned = drag.from + (event.clientX - drag.x) * 0.006;
    }
    if (reduced.matches) wake();
  }
  function onDown(event) {
    drag = { x: event.clientX, from: turned, moved: false };
    canvas.setPointerCapture?.(event.pointerId);
  }
  function onUp() {
    drag = null;
  }
  function onLeave() {
    pointerX = 0;
    pointerY = 0;
  }
  listenOn.addEventListener('pointermove', onMove);
  listenOn.addEventListener('pointerleave', onLeave);
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointerup', onUp);
  canvas.style.touchAction = 'pan-y';

  const sizes = new ResizeObserver(() => {
    layout();
    if (!frame) draw(0);
  });
  sizes.observe(canvas);
  const sight = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting && !document.hidden;
    if (visible) wake();
  });
  sight.observe(canvas);
  const onVisibility = () => {
    visible = !document.hidden;
    if (visible) wake();
  };
  document.addEventListener('visibilitychange', onVisibility);

  layout();
  wake();

  return {
    /* Bring a product round to the front of its ring. */
    select(index) {
      chosen = anchors[index] ? index : -1;
      wake();
    },
    /* Stop the orbit's own turning while the pointer is over the scene. */
    hold(on) {
      held = on;
    },
    dispose() {
      cancelAnimationFrame(frame);
      sizes.disconnect();
      sight.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      listenOn.removeEventListener('pointermove', onMove);
      listenOn.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointerup', onUp);
      for (const thing of disposables) thing.dispose?.();
      renderer.dispose();
    },
  };
}
