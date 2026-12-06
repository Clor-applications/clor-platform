/*
 * The hero's 3D scene, shared by Home and every page's dark hero: a glowing
 * CLOR core with one glass panel per product circling it, and points of light
 * carrying work from one product to the next. Drawn in code; no pictures.
 *
 * createHeroScene(canvas, { items, onSelect }) -> { select(index), dispose() }
 * items: [{ name, line, figure, accent }]
 */
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  EdgesGeometry,
  Group,
  IcosahedronGeometry,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Points,
  PointsMaterial,
  QuadraticBezierCurve3,
  Raycaster,
  Scene,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  TorusGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';

const BLUE = '#4d8dff';
const ORANGE = '#ff5400';
const RADIUS = 3.05;
const PANEL_W = 2.1;
const PANEL_H = 1.2;
const TAU = Math.PI * 2;

function glowTexture(colour) {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  grad.addColorStop(0, colour);
  grad.addColorStop(0.25, colour + 'aa');
  grad.addColorStop(1, colour + '00');
  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 256);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

/* One product's panel, painted as a texture: its name, one figure, one line. */
function panelTexture(item, face) {
  const w = 840;
  const h = 480;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  g.beginPath();
  g.roundRect(4, 4, w - 8, h - 8, 34);
  const fill = g.createLinearGradient(0, 0, w, h);
  fill.addColorStop(0, 'rgba(26,34,48,.94)');
  fill.addColorStop(1, 'rgba(13,17,23,.94)');
  g.fillStyle = fill;
  g.fill();
  g.lineWidth = 4;
  g.strokeStyle = item.accent;
  g.stroke();

  g.fillStyle = item.accent;
  g.beginPath();
  g.roundRect(48, 52, 14, 56, 7);
  g.fill();
  g.fillStyle = '#eef3fb';
  g.font = `600 58px ${face}`;
  g.textBaseline = 'middle';
  g.fillText('CLOR ' + item.name, 84, 82);

  g.fillStyle = '#ffffff';
  g.font = `700 112px ${face}`;
  g.fillText(item.figure, 48, 236);

  g.fillStyle = '#a9b6cb';
  g.font = `500 38px ${face}`;
  const words = item.line.split(' ');
  let row = '';
  let y = 348;
  for (const word of words) {
    const next = row ? row + ' ' + word : word;
    if (g.measureText(next).width > w - 96 && row) {
      g.fillText(row, 48, y);
      row = word;
      y += 50;
    } else row = next;
  }
  g.fillText(row, 48, y);

  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export function createHeroScene(canvas, { items = [], onSelect, pointerTarget } = {}) {
  /* With no items the scene is a backdrop: the core, its orbit and the moving lights, and nothing to pick. */
  const ambient = items.length === 0;
  const slots = items.length || 4;
  const listenOn = pointerTarget || canvas;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0x000000, 0);

  const scene = new Scene();
  const camera = new PerspectiveCamera(34, 1, 0.1, 60);
  camera.position.set(0, 0.5, 10.2);
  camera.lookAt(0, 0, 0);

  const rig = new Group();
  rig.rotation.x = 0.26;
  scene.add(rig);
  const disposables = [];
  const keep = (thing) => {
    disposables.push(thing);
    return thing;
  };

  /* The core: an orange light inside a slowly turning cage. */
  const core = new Group();
  rig.add(core);
  const cage = new LineSegments(
    keep(new EdgesGeometry(keep(new IcosahedronGeometry(0.95, 1)))),
    keep(new LineBasicMaterial({ color: BLUE, transparent: true, opacity: 0.75 })),
  );
  const shell = new LineSegments(
    keep(new EdgesGeometry(keep(new IcosahedronGeometry(1.28, 0)))),
    keep(new LineBasicMaterial({ color: '#9db8ee', transparent: true, opacity: 0.28 })),
  );
  const heart = new Mesh(keep(new SphereGeometry(0.34, 32, 32)), keep(new MeshBasicMaterial({ color: ORANGE })));
  const halo = new Sprite(keep(new SpriteMaterial({ map: keep(glowTexture(ORANGE)), blending: AdditiveBlending, depthWrite: false, transparent: true })));
  halo.scale.setScalar(3.4);
  core.add(cage, shell, heart, halo);

  /* The orbit the panels ride on. */
  const orbit = new Group();
  rig.add(orbit);
  const ring = new Mesh(keep(new TorusGeometry(RADIUS, 0.008, 6, 160)), keep(new MeshBasicMaterial({ color: '#6f8fc9', transparent: true, opacity: 0.4 })));
  ring.rotation.x = Math.PI / 2;
  const outer = new Mesh(keep(new TorusGeometry(RADIUS + 0.55, 0.004, 6, 160)), keep(new MeshBasicMaterial({ color: '#6f8fc9', transparent: true, opacity: 0.18 })));
  outer.rotation.x = Math.PI / 2;
  rig.add(ring, outer);

  const face = getComputedStyle(canvas).fontFamily || 'system-ui, sans-serif';
  const panels = items.map((item, i) => {
    const angle = (i / items.length) * TAU;
    const holder = new Group();
    holder.userData.angle = angle;
    const material = keep(new MeshBasicMaterial({ map: keep(panelTexture(item, face)), transparent: true, depthWrite: false }));
    const mesh = new Mesh(keep(new PlaneGeometry(PANEL_W, PANEL_H)), material);
    mesh.userData.index = i;
    const glow = new Sprite(keep(new SpriteMaterial({ map: keep(glowTexture(item.accent)), blending: AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.0 })));
    glow.scale.set(PANEL_W * 2.1, PANEL_H * 2.4, 1);
    glow.position.z = -0.05;
    holder.add(glow, mesh);
    orbit.add(holder);
    return { holder, mesh, glow, material };
  });

  /* Work moving on: points of light from each product, through the core's pull, to the next. */
  const PER = 26;
  const flows = Array.from({ length: slots }, (unused, i) => {
    const geometry = keep(new BufferGeometry());
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(PER * 3), 3));
    const points = new Points(
      geometry,
      keep(new PointsMaterial({ color: new Color(i % 2 ? ORANGE : BLUE), size: 0.075, transparent: true, opacity: 0.95, blending: AdditiveBlending, depthWrite: false })),
    );
    orbit.add(points);
    const a = (i / slots) * TAU;
    const b = (((i + 1) % slots) / slots) * TAU;
    const at = (t, r) => new Vector3(Math.sin(t) * r, 0, Math.cos(t) * r);
    const mid = at((a + (b < a ? b + TAU : b)) / 2, RADIUS * 0.42);
    mid.y = i % 2 ? 0.5 : -0.5;
    return { points, curve: new QuadraticBezierCurve3(at(a, RADIUS), mid, at(b, RADIUS)), seed: i * 0.19 };
  });

  /* Fine dust, far and near, so the space has depth. */
  const DUST = 520;
  const dustPositions = new Float32Array(DUST * 3);
  for (let i = 0; i < DUST; i += 1) {
    const r = 5 + Math.random() * 13;
    const t = Math.random() * TAU;
    const p = Math.acos(2 * Math.random() - 1);
    dustPositions[i * 3] = r * Math.sin(p) * Math.cos(t);
    dustPositions[i * 3 + 1] = r * Math.cos(p) * 0.6;
    dustPositions[i * 3 + 2] = r * Math.sin(p) * Math.sin(t) - 4;
  }
  const dustGeometry = keep(new BufferGeometry());
  dustGeometry.setAttribute('position', new BufferAttribute(dustPositions, 3));
  const dust = new Points(dustGeometry, keep(new PointsMaterial({ color: '#b9cdf3', size: 0.035, transparent: true, opacity: 0.6, depthWrite: false })));
  scene.add(dust);

  let selected = 0;
  let spin = 0; // where the orbit is
  let target = 0; // where it is heading
  let drift = 0;
  let pointerX = 0;
  let pointerY = 0;
  let tiltX = 0;
  let tiltY = 0;
  let frame = 0;
  let visible = true;
  let last = performance.now();
  let clock = 0;
  let dragging = null;

  function aim(index) {
    /* Bring the chosen panel to the front by the shorter way round. */
    if (!panels[index]) return;
    const want = -panels[index].holder.userData.angle;
    let delta = (want - target) % TAU;
    if (delta > Math.PI) delta -= TAU;
    if (delta < -Math.PI) delta += TAU;
    target += delta;
    drift = 0;
  }

  function layout() {
    const wide = canvas.clientWidth / Math.max(1, canvas.clientHeight);
    /* A narrow canvas pulls the camera back so the whole orbit stays in view. */
    camera.position.z = 10.2 * Math.max(1, 1.24 / Math.max(0.6, wide));
    camera.aspect = wide;
    camera.updateProjectionMatrix();
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
  }

  function draw(dt) {
    clock += dt;
    if (!reduced.matches && !dragging) drift += dt * 0.07;
    const goal = target + drift;
    spin += (goal - spin) * Math.min(1, dt * 3.2);
    orbit.rotation.y = spin;
    tiltX += (pointerY * 0.16 - tiltX) * Math.min(1, dt * 3);
    tiltY += (pointerX * 0.22 - tiltY) * Math.min(1, dt * 3);
    rig.rotation.x = 0.26 + tiltX;
    rig.rotation.y = tiltY;

    cage.rotation.y = clock * 0.35;
    cage.rotation.x = clock * 0.21;
    shell.rotation.y = -clock * 0.16;
    halo.scale.setScalar(3.4 + Math.sin(clock * 1.7) * 0.18);

    panels.forEach(({ holder, mesh, glow, material }, i) => {
      const a = holder.userData.angle;
      holder.position.set(Math.sin(a) * RADIUS, 0, Math.cos(a) * RADIUS);
      /* Panels always face the reader, whatever the orbit is doing. */
      holder.quaternion.copy(orbit.quaternion).invert();
      holder.rotateX(-rig.rotation.x * 0.6);
      const world = holder.getWorldPosition(new Vector3());
      const front = (world.z + RADIUS) / (RADIUS * 2); // 0 at the back, 1 at the front
      const chosen = i === selected;
      const scale = 0.72 + front * 0.36 + (chosen ? 0.08 : 0);
      mesh.scale.setScalar(scale);
      material.opacity = 0.34 + front * 0.66;
      glow.material.opacity += ((chosen ? 0.42 : 0.07) * front - glow.material.opacity) * Math.min(1, dt * 5);
      mesh.renderOrder = Math.round(front * 10);
    });

    flows.forEach(({ points, curve, seed }) => {
      const positions = points.geometry.attributes.position;
      for (let k = 0; k < PER; k += 1) {
        const t = (k / PER + clock * 0.11 + seed) % 1;
        const p = curve.getPoint(t);
        positions.setXYZ(k, p.x, p.y + Math.sin((t + seed) * TAU * 2) * 0.05, p.z);
      }
      positions.needsUpdate = true;
    });

    dust.rotation.y = clock * 0.012;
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
      /* No motion asked for: settle at once and draw a still picture. */
      spin = target;
      draw(0);
      draw(0.05);
      return;
    }
    frame = requestAnimationFrame(tick);
  }

  const raycaster = new Raycaster();
  const hit = new Vector2();
  function pick(event) {
    const box = canvas.getBoundingClientRect();
    hit.set(((event.clientX - box.left) / box.width) * 2 - 1, -((event.clientY - box.top) / box.height) * 2 + 1);
    raycaster.setFromCamera(hit, camera);
    const found = raycaster.intersectObjects(panels.map((p) => p.mesh), false)[0];
    return found ? found.object.userData.index : -1;
  }

  function onMove(event) {
    const box = listenOn.getBoundingClientRect();
    pointerX = ((event.clientX - box.left) / box.width) * 2 - 1;
    pointerY = ((event.clientY - box.top) / box.height) * 2 - 1;
    if (ambient) {
      if (reduced.matches) wake();
      return;
    }
    if (dragging) {
      const dx = event.clientX - dragging.x;
      if (Math.abs(dx) > 4) dragging.moved = true;
      target = dragging.from + dx * 0.008;
    } else {
      canvas.style.cursor = pick(event) >= 0 ? 'pointer' : 'grab';
    }
    if (reduced.matches) wake();
  }
  function onDown(event) {
    dragging = { x: event.clientX, from: target + drift, moved: false };
    target = dragging.from;
    drift = 0;
    canvas.setPointerCapture?.(event.pointerId);
    canvas.style.cursor = 'grabbing';
  }
  function onUp(event) {
    const was = dragging;
    dragging = null;
    canvas.style.cursor = 'grab';
    if (!was) return;
    if (!was.moved) {
      const index = pick(event);
      if (index >= 0) onSelect?.(index);
      return;
    }
    /* After a drag, the panel nearest the front becomes the chosen one. */
    let best = 0;
    let bestZ = -Infinity;
    panels.forEach(({ holder }, i) => {
      const z = holder.getWorldPosition(new Vector3()).z;
      if (z > bestZ) {
        bestZ = z;
        best = i;
      }
    });
    onSelect?.(best);
  }
  function onLeave() {
    pointerX = 0;
    pointerY = 0;
  }

  listenOn.addEventListener('pointermove', onMove);
  listenOn.addEventListener('pointerleave', onLeave);
  if (!ambient) {
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointerup', onUp);
    canvas.style.cursor = 'grab';
    canvas.style.touchAction = 'pan-y';
  }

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
  reduced.addEventListener?.('change', wake);

  layout();
  aim(0);
  spin = target - 0.9; // the opening move: the orbit swings round to the first product
  wake();

  return {
    select(index) {
      selected = index;
      aim(index);
      wake();
    },
    dispose() {
      cancelAnimationFrame(frame);
      sizes.disconnect();
      sight.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      reduced.removeEventListener?.('change', wake);
      listenOn.removeEventListener('pointermove', onMove);
      listenOn.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointerup', onUp);
      for (const thing of disposables) thing.dispose?.();
      renderer.dispose();
    },
  };
}
