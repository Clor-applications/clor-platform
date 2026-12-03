import * as T from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

const TAU = 2 * Math.PI;
export const overviewLoopSeconds = 10;

function material(color, metalness = 0.34, roughness = 0.28) {
  return new T.MeshStandardMaterial({ color, metalness, roughness });
}

function block(parent, size, position, surface, radius = 0.045) {
  const geometry = new RoundedBoxGeometry(...size, 3, radius);
  const object = new T.Mesh(geometry, surface);
  object.position.set(...position);
  parent.add(object);
  return object;
}

function texture(width, height, draw) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext("2d"), width, height);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 8;
  return map;
}

function text(ctx, value, x, y, size, color, weight = 600) {
  ctx.fillStyle = color;
  ctx.font = weight + " " + size + "px Switzer, Arial, sans-serif";
  ctx.fillText(value, x, y);
}

function line(ctx, x, y, end, shade) {
  ctx.fillStyle = shade;
  ctx.fillRect(x, y, end - x, 2);
}

function panelDesign(ctx, width, height, kind) {
  const bg = ctx.createLinearGradient(0, 0, width, height);
  bg.addColorStop(0, "#ffffff");
  bg.addColorStop(1, "#d9e5fc");
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.roundRect(0, 0, width, height, 29);
  ctx.fill();

  if (kind === "invoice") {
    text(ctx, "CLOR BOOKS", 76, 116, 28, "#315588", 700);
    text(ctx, "GST invoice", 74, 224, 80, "#0f2349", 750);
    text(ctx, "INV-0412  /  Mehta Interiors", 76, 291, 29, "#49648a");
    line(ctx, 76, 364, 762, "#a3b5cf");
    [
      ["Taxable value", "₹10,000"],
      ["CGST", "₹900"],
      ["SGST", "₹900"],
    ].forEach(([label, amount], index) => {
      const y = 433 + 72 * index;
      text(ctx, label, 77, y, 34, "#415578");
      ctx.textAlign = "right";
      text(ctx, amount, 761, y, 38, "#122b54", 720);
      ctx.textAlign = "left";
      line(ctx, 76, y + 25, 762, "#b1c0d6");
    });
    ctx.fillStyle = "#132c59";
    ctx.beginPath();
    ctx.roundRect(75, 657, 687, 122, 21);
    ctx.fill();
    text(ctx, "Invoice total", 111, 730, 34, "#bcd0ef");
    ctx.textAlign = "right";
    text(ctx, "₹11,800", 724, 738, 58, "#ffffff", 750);
    return;
  }

  const [label, title, value, foot, accent] = {
    payment: [
      "RECEIPT  /  INV-0412",
      "Payment received",
      "₹5,000",
      "Applied to GST invoice",
      "#a34d18",
    ],
    ledger: [
      "CUSTOMER LEDGER",
      "Balance due",
      "₹6,800",
      "Mehta Interiors",
      "#325992",
    ],
    payroll: [
      "PEOPLE & PAYROLL",
      "Approved attendance",
      "Pay run",
      "Paid days → payroll",
      "#345a90",
    ],
  }[kind];
  text(ctx, label, 37, 70, 26, accent, 740);
  line(ctx, 38, 100, width - 38, "#a1b3ce");
  text(ctx, title, 38, 159, 44, "#152946", 710);
  text(ctx, value, 38, 261, 77, "#132e5a", 780);
  text(ctx, foot, 40, 323, 30, "#4b6080");
}

function panel(parent, kind, size, position, rotation, body) {
  const group = new T.Group();
  group.position.set(...position);
  group.rotation.set(...rotation);
  parent.add(group);
  const [width, height, depth] = size;
  block(group, size, [0, 0, 0], body, 0.067);
  const map =
    kind === "invoice"
      ? texture(840, 850, (ctx, w, h) => panelDesign(ctx, w, h, kind))
      : texture(575, 365, (ctx, w, h) => panelDesign(ctx, w, h, kind));
  const face = new T.Mesh(
    new T.PlaneGeometry(width - 0.15, height - 0.15),
    new T.MeshBasicMaterial({ map, transparent: true, toneMapped: false }),
  );
  face.position.z = depth / 2 + 0.003;
  group.add(face);
  return group;
}

function trace(parent, points, radius, surface) {
  const curve = new T.CatmullRomCurve3(
    points.map((point) => new T.Vector3(...point)),
  );
  const mesh = new T.Mesh(new T.TubeGeometry(curve, 72, radius, 8), surface);
  parent.add(mesh);
  return curve;
}

function addDisc(parent, position, trim) {
  const disc = new T.Group();
  disc.position.set(...position);
  disc.rotation.set(0.18, -0.25, 0);
  parent.add(disc);
  const shell = new T.Mesh(new T.CylinderGeometry(0.47, 0.47, 0.15, 64), trim);
  shell.rotation.x = Math.PI / 2;
  disc.add(shell);
  const face = new T.Mesh(
    new T.CircleGeometry(0.391, 64),
    new T.MeshBasicMaterial({
      map: texture(280, 280, (ctx) => {
        const glaze = ctx.createLinearGradient(0, 0, 280, 280);
        glaze.addColorStop(0, "#ffcf85");
        glaze.addColorStop(1, "#ed7c2d");
        ctx.fillStyle = glaze;
        ctx.fillRect(0, 0, 280, 280);
        text(ctx, "₹", 94, 186, 132, "#582604", 700);
      }),
      toneMapped: false,
    }),
  );
  face.position.z = 0.077;
  disc.add(face);
  return disc;
}

function stageLabel(parent) {
  const map = texture(640, 118, (ctx) => {
    text(ctx, "CLOR BOOKS", 25, 80, 60, "#c8e1ff", 700);
  });
  const label = new T.Mesh(
    new T.PlaneGeometry(1.78, 0.33),
    new T.MeshBasicMaterial({
      map,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  label.position.set(-1.48, 0.023, 1.82);
  label.rotation.x = -Math.PI / 2;
  parent.add(label);
}

export function createOverviewScene(canvas) {
  const renderer = new T.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
  });
  renderer.setClearColor(0x0a1631, 0);
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.17;

  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(36, 1, 0.1, 100);
  camera.zoom = 1.13;
  const room = new RoomEnvironment();
  const pmrem = new T.PMREMGenerator(renderer);
  const environment = pmrem.fromScene(room, 0.04);
  scene.environment = environment.texture;
  scene.environmentIntensity = 0.82;
  pmrem.dispose();
  room.dispose();

  const key = new T.DirectionalLight(0xe3ecff, 3.6);
  key.position.set(-3, 8, 5);
  const rim = new T.DirectionalLight(0x427eff, 2.5);
  rim.position.set(6, 3, -5);
  const warm = new T.DirectionalLight(0xff9960, 1.45);
  warm.position.set(-7, 0.8, 1.6);
  scene.add(key, rim, warm, new T.HemisphereLight(0xa8c6ff, 0x283558, 1.1));

  const stage = new T.Group();
  scene.add(stage);
  const graphite = material(0x141f3c, 0.76, 0.32);
  const metal = material(0x4169af, 0.79, 0.24);
  const ink = material(0x172d60, 0.62, 0.27);
  const steel = material(0x9bb8e5, 0.75, 0.28);
  const copper = material(0xd1874b, 0.68, 0.24);
  const stripe = new T.MeshBasicMaterial({
    color: 0x92b6ff,
    toneMapped: false,
  });
  const pulseGlow = new T.MeshBasicMaterial({
    color: 0xffba72,
    toneMapped: false,
  });

  const shadow = new T.Mesh(
    new T.PlaneGeometry(12, 7),
    new T.MeshBasicMaterial({
      map: texture(256, 128, (ctx) => {
        const falloff = ctx.createRadialGradient(128, 64, 16, 128, 64, 63);
        falloff.addColorStop(0, "#000000d9");
        falloff.addColorStop(0.64, "#00000090");
        falloff.addColorStop(1, "#00000000");
        ctx.save();
        ctx.translate(128, 0);
        ctx.scale(1.94, 1);
        ctx.translate(-128, 0);
        ctx.fillStyle = falloff;
        ctx.fillRect(62, 0, 132, 128);
        ctx.restore();
      }),
      transparent: true,
      depthWrite: false,
    }),
  );
  shadow.position.set(0, -0.83, 0.35);
  shadow.rotation.x = -Math.PI / 2;
  stage.add(shadow);

  block(stage, [7.25, 0.35, 4.5], [0, -0.6, 0], graphite, 0.15);
  block(stage, [7.08, 0.07, 4.34], [0, -0.41, 0], metal, 0.038);
  block(stage, [6.96, 0.44, 4.25], [0, -0.21, 0], ink, 0.14);
  block(stage, [6.57, 0.036, 3.86], [0, 0.018, 0], graphite, 0.024);
  stageLabel(stage);
  block(stage, [0.57, 0.032, 0.038], [2.76, -0.22, 2.116], pulseGlow, 0.014);
  for (const x of [-3.14, 3.14]) {
    for (const z of [-1.75, 1.75]) {
      const fastener = new T.Mesh(
        new T.CylinderGeometry(0.077, 0.077, 0.02, 16),
        steel,
      );
      fastener.position.set(x, 0.046, z);
      stage.add(fastener);
    }
  }

  block(stage, [3.22, 0.17, 2.32], [-0.53, 0.12, 0.01], metal, 0.095);
  block(stage, [2.99, 0.11, 2.12], [-0.53, 0.24, 0.01], ink, 0.065);
  block(stage, [2.04, 0.11, 1.46], [1.97, 0.105, 0.49], metal);
  block(stage, [1.91, 0.085, 1.32], [1.97, 0.17, 0.49], graphite);
  const curve = trace(
    stage,
    [
      [-2.48, 0.07, 0.77],
      [-2.48, 0.07, 1.41],
      [-2.03, 0.07, 1.52],
      [0.92, 0.07, 1.52],
      [1.39, 0.07, 1.29],
      [2.12, 0.07, 1.29],
      [2.68, 0.07, 1.29],
    ],
    0.018,
    stripe,
  );
  trace(
    stage,
    [
      [2.7, 0.07, -1.38],
      [1.48, 0.07, -1.38],
      [0.74, 0.07, -1.47],
      [-0.94, 0.07, -1.47],
      [-1.38, 0.07, -1.22],
    ],
    0.014,
    stripe,
  );

  const pulse = new T.Mesh(new T.SphereGeometry(0.059, 18, 12), pulseGlow);
  stage.add(pulse);

  for (const offset of [0.14, 0.28]) {
    const sheet = block(
      stage,
      [2.74, 2.92, 0.095],
      [-0.65 - offset * 0.7, 1.88 + offset, -0.15 - offset],
      offset === 0.14 ? steel : metal,
    );
    sheet.rotation.set(-0.12, -0.05, 0.05 + offset * 0.14);
  }
  const positions = [
    [-0.63, 1.85, 0.17],
    [1.57, 1.16, 1.14],
    [1.86, 2.14, -0.39],
  ];
  const cards = [
    panel(
      stage,
      "invoice",
      [2.76, 2.92, 0.126],
      positions[0],
      [-0.13, -0.1, -0.035],
      steel,
    ),
    panel(
      stage,
      "payment",
      [2.27, 1.48, 0.14],
      positions[1],
      [-0.16, -0.18, 0.08],
      copper,
    ),
    panel(
      stage,
      "ledger",
      [2.38, 1.54, 0.14],
      positions[2],
      [-0.1, -0.23, 0.055],
      steel,
    ),
  ];
  const payroll = panel(
    stage,
    "payroll",
    [2.1, 1.36, 0.13],
    [1.36, 3.45, -1.06],
    [-0.13, -0.12, 0.09],
    metal,
  );
  const coin = addDisc(stage, [-2.64, 0.87, 1.21], copper);

  let aspect = 1;
  function resize(width, height, ratio = 1) {
    aspect = width / height;
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(ratio);
    renderer.setSize(width, height, false);
  }

  function draw(time, yaw = 0, pitch = 0, weights) {
    const phase = (time * TAU) / overviewLoopSeconds;
    const automatic = cards.map((_, index) => {
      const peak = Math.max(0, Math.cos(phase - (index * TAU) / cards.length));
      return peak * peak;
    });
    const emphasis = weights ?? automatic;
    const heading = 0.38 + Math.sin(phase) * 0.24 + yaw;
    const distance = aspect < 1.26 ? (12.55 * 1.26) / aspect : 12.55;
    camera.position.set(
      Math.sin(heading) * distance,
      5.8 + Math.cos(phase) * 0.55 + pitch,
      Math.cos(heading) * distance,
    );
    camera.lookAt(0, 1.0, 0.16);
    stage.rotation.y = Math.sin(phase - 0.65) * 0.065;
    cards.forEach((card, index) => {
      const weight = emphasis[index];
      card.position.y =
        positions[index][1] + weight * 0.25 + Math.sin(phase + index) * 0.085;
      card.position.z = positions[index][2] + weight * 0.31;
    });
    payroll.position.y = 3.45 + 0.12 * Math.sin(phase - 0.9);
    coin.position.y = 0.91 + 0.15 * Math.sin(phase + 1.32);
    coin.rotation.y = -0.3 + Math.sin(phase + 0.22) * 0.44;
    curve.getPoint((time / overviewLoopSeconds) % 1, pulse.position);
    renderer.render(scene, camera);
  }

  return {
    resize,
    draw,
    dispose() {
      const resources = new Set();
      scene.traverse(({ geometry, material: surface }) => {
        if (geometry) resources.add(geometry);
        if (surface?.map) resources.add(surface.map);
        if (surface) resources.add(surface);
      });
      for (const resource of resources) resource.dispose();
      environment.dispose();
      renderer.dispose();
    },
  };
}
