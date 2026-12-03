import {
  ACESFilmicToneMapping,
  CanvasTexture,
  DirectionalLight,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  OrthographicCamera,
  PCFShadowMap,
  PlaneGeometry,
  Scene,
  ShadowMaterial,
  SRGBColorSpace,
  WebGLRenderer,
  CylinderGeometry,
} from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

const SCREEN_WIDTH = 1536;
const SCREEN_HEIGHT = 930;
const documentColours = ["#e8effb", "#fff0e4", "#e5f0fd"];

function makeCanvas(width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function roundFill(context, x, y, width, height, radius, fill) {
  context.fillStyle = fill;
  context.beginPath();
  context.roundRect(x, y, width, height, radius);
  context.fill();
}

function screenTexture(captures, details) {
  return captures.map((image, index) => {
    const info = details[index];
    const canvas = makeCanvas(SCREEN_WIDTH, SCREEN_HEIGHT);
    const context = canvas.getContext("2d");
    context.fillStyle = "#f8faff";
    context.fillRect(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);
    context.fillStyle = "#132749";
    context.fillRect(0, 0, SCREEN_WIDTH, 96);
    roundFill(context, 38, 27, 39, 40, 9, "#ff8145");
    context.fillStyle = "#fff";
    context.font = "700 37px Switzer, system-ui, sans-serif";
    context.fillText("CLOR Books", 100, 64);
    context.fillStyle = "#8a9fbd";
    context.fillRect(345, 35, 2, 31);
    context.fillStyle = "#e2edff";
    context.font = "560 33px Switzer, system-ui, sans-serif";
    context.fillText(info.title, 369, 64);

    const w = 1452;
    const h = Math.round((image.naturalHeight / image.naturalWidth) * w);
    if (index === 0) {
      context.drawImage(image, 34, 103, 1468, 826);
    } else {
      roundFill(context, 40, 148, 1456, 220, 24, documentColours[index]);
      context.font = "620 35px Switzer, system-ui, sans-serif";
      context.fillStyle = "#334d77";
      context.fillText(info.description, 74, 209);
      context.font = "700 85px Switzer, system-ui, sans-serif";
      context.fillStyle = "#102344";
      context.fillText(info.value, 74, 313);
      context.font = "560 34px Switzer, system-ui, sans-serif";
      context.fillStyle = "#496282";
      context.fillText(info.note, 43, 444);
      context.drawImage(image, 42, 491, w, h);
    }
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    texture.anisotropy = 8;
    return texture;
  });
}

export function createWorkstation(
  canvas,
  captures,
  details,
  { film = false } = {},
) {
  const renderer = new WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
    preserveDrawingBuffer: film,
  });
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.13;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;

  const scene = new Scene();
  const camera = new OrthographicCamera(-5, 5, 3, -3, 0.1, 60);
  const root = new Group();
  scene.add(root);
  const geometries = new Map();
  const surfaces = new Map();
  const displays = screenTexture(captures, details);

  function surface(color, roughness = 0.5, metalness = 0.15) {
    const key = [color, roughness, metalness].join("/");
    if (!surfaces.has(key)) {
      surfaces.set(
        key,
        new MeshStandardMaterial({ color, roughness, metalness }),
      );
    }
    return surfaces.get(key);
  }

  function modelBox(parent, size, position, radius, material) {
    const key = [...size, radius].join("/");
    if (!geometries.has(key)) {
      geometries.set(key, new RoundedBoxGeometry(...size, 2, radius));
    }
    const mesh = new Mesh(geometries.get(key), material);
    mesh.position.set(...position);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }

  const navy = surface("#102653", 0.42, 0.31);
  const blueGrey = surface("#526d9c", 0.4, 0.37);
  const navyMatte = surface("#122140", 0.66, 0.08);
  const navyTop = surface("#304874", 0.72, 0.11);
  const slate = surface("#8b9fbc", 0.43, 0.37);
  const silver = surface("#a9b8d2", 0.37, 0.37);
  const orange = surface("#ff742f", 0.44, 0.28);
  const orangeLight = surface("#ff9a55", 0.4, 0.28);
  const ivory = surface("#edf1f5", 0.66, 0.03);
  const paper = surface("#fff9ed", 0.72, 0.01);
  const metalKey = surface("#b5c7e4", 0.52, 0.17);
  const darkKey = surface("#263d63", 0.59, 0.12);

  modelBox(root, [7.56, 0.29, 4.73], [0, 0.1, 0], 0.12, navy);
  modelBox(root, [7.44, 0.1, 4.59], [0, 0.29, 0], 0.045, blueGrey);
  modelBox(root, [7.34, 0.035, 4.49], [0, 0.355, 0], 0.017, navyTop);
  modelBox(root, [1.01, 0.043, 0.023], [-2.88, 0.19, 2.365], 0.011, orange);
  for (const x of [-2.8, 2.8]) {
    for (const z of [-1.78, 1.78]) {
      modelBox(root, [0.58, 0.073, 0.47], [x, -0.075, z], 0.033, navyMatte);
    }
  }

  const stand = new Group();
  stand.position.set(-0.44, 0.37, -0.36);
  root.add(stand);
  modelBox(stand, [2.49, 0.12, 1.46], [0, 0.06, 0.12], 0.05, slate);
  modelBox(stand, [2.38, 0.034, 1.36], [0, 0.131, 0.12], 0.017, silver);
  const arm = modelBox(
    stand,
    [0.55, 1.27, 0.22],
    [0, 0.65, -0.15],
    0.093,
    blueGrey,
  );
  arm.rotation.x = -0.15;
  modelBox(stand, [0.81, 0.54, 0.28], [0, 1.18, -0.3], 0.09, navy);

  const monitor = new Group();
  monitor.position.set(-0.47, 2.12, -0.66);
  monitor.rotation.x = -0.055;
  root.add(monitor);
  modelBox(monitor, [5.66, 3.52, 0.31], [0, 0.1, -0.05], 0.145, navy);
  modelBox(monitor, [5.51, 3.38, 0.13], [0, 0.1, 0.131], 0.07, slate);
  modelBox(monitor, [5.43, 3.3, 0.065], [0, 0.1, 0.208], 0.031, navyMatte);
  const display = new Mesh(
    new PlaneGeometry(5.2, 3.15),
    new MeshBasicMaterial({
      map: displays[0],
      toneMapped: false,
    }),
  );
  display.position.set(0, 0.115, 0.246);
  monitor.add(display);
  modelBox(monitor, [4.23, 2.64, 0.22], [0, 0.08, -0.28], 0.108, navyMatte);
  for (let i = 0; i < 17; i++) {
    modelBox(
      monitor,
      [0.075, 0.29, 0.028],
      [-0.8 + 0.101 * i, 0.974, -0.397],
      0.012,
      navy,
    );
  }
  modelBox(monitor, [0.037, 0.62, 0.029], [2.82, -0.69, -0.06], 0.012, orange);
  modelBox(
    monitor,
    [0.13, 0.025, 0.022],
    [2.39, -1.57, 0.245],
    0.008,
    orangeLight,
  );

  const keyboard = new Group();
  keyboard.position.set(-0.64, 0.394, 1.16);
  keyboard.rotation.y = -0.04;
  root.add(keyboard);
  modelBox(keyboard, [3.97, 0.12, 1.08], [0, 0.04, 0], 0.055, blueGrey);
  modelBox(keyboard, [3.87, 0.062, 0.97], [0, 0.105, 0], 0.026, navyMatte);
  for (let row = 0; row < 3; row++) {
    for (let key = 0; key < 14; key++) {
      const material =
        key === 0 && row === 0
          ? orange
          : row === 2 && key === 13
            ? slate
            : metalKey;
      modelBox(
        keyboard,
        [0.225, 0.045, 0.162],
        [-1.7 + key * 0.259, 0.157, -0.302 + row * 0.212],
        0.016,
        material,
      );
    }
  }
  for (const x of [-1.7, -1.44, 1.43, 1.69]) {
    modelBox(
      keyboard,
      [0.225, 0.045, 0.162],
      [x, 0.157, 0.323],
      0.016,
      darkKey,
    );
  }
  modelBox(keyboard, [2.27, 0.045, 0.162], [0, 0.157, 0.323], 0.016, metalKey);

  const mouse = new Group();
  mouse.position.set(1.92, 0.427, 1.27);
  mouse.rotation.y = -0.15;
  root.add(mouse);
  modelBox(mouse, [0.61, 0.22, 0.84], [0, 0.027, 0], 0.11, ivory);
  modelBox(mouse, [0.061, 0.037, 0.2], [0, 0.144, -0.099], 0.017, navyMatte);

  const tray = new Group();
  tray.position.set(2.87, 0.473, 0.27);
  tray.rotation.y = 0.19;
  root.add(tray);
  modelBox(tray, [1.13, 0.18, 1.69], [0, 0, 0.02], 0.059, orange);
  const papers = new Group();
  papers.position.y = 0.085;
  tray.add(papers);
  for (let i = 0; i < 4; i++) {
    modelBox(
      papers,
      [1.008, 0.027, 1.52],
      [0.006 * i, 0.031 * i, 0],
      0.009,
      i % 2 ? paper : ivory,
    );
  }
  for (const [i, width] of [0.61, 0.68, 0.53, 0.47, 0.59].entries()) {
    modelBox(
      papers,
      [width, 0.004, 0.012],
      [0, 0.11, -0.25 + 0.145 * i],
      0.002,
      blueGrey,
    );
  }
  modelBox(tray, [0.43, 0.055, 0.24], [0, 0.213, -0.62], 0.023, silver);

  const coin = new Group();
  coin.position.set(2.89, 0.455, 1.66);
  root.add(coin);
  const coinGeometry = new CylinderGeometry(0.29, 0.29, 0.113, 48);
  geometries.set("coin", coinGeometry);
  const token = new Mesh(coinGeometry, orangeLight);
  token.castShadow = true;
  token.receiveShadow = true;
  coin.add(token);
  const coinCanvas = makeCanvas(256, 256);
  const coinContext = coinCanvas.getContext("2d");
  coinContext.fillStyle = "#733211";
  coinContext.font = "700 133px Switzer, system-ui, sans-serif";
  coinContext.textAlign = "center";
  coinContext.textBaseline = "middle";
  coinContext.fillText("₹", 128, 130);
  const coinMap = new CanvasTexture(coinCanvas);
  coinMap.colorSpace = SRGBColorSpace;
  const coinMark = new Mesh(
    new PlaneGeometry(0.46, 0.46),
    new MeshBasicMaterial({
      map: coinMap,
      transparent: true,
      depthWrite: false,
    }),
  );
  coinMark.rotation.x = -Math.PI / 2;
  coinMark.position.y = 0.058;
  coin.add(coinMark);

  const floor = new Mesh(
    new PlaneGeometry(18, 18),
    new ShadowMaterial({ color: "#030a21", opacity: 0.32 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.12;
  floor.receiveShadow = true;
  scene.add(floor);
  const key = new DirectionalLight("#fff1e3", 3.05);
  key.position.set(-4, 9, 6);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.left = key.shadow.camera.bottom = -7;
  key.shadow.camera.right = key.shadow.camera.top = 7;
  key.shadow.camera.near = 0.5;
  key.shadow.camera.far = 29;
  key.shadow.normalBias = 0.02;
  key.shadow.bias = -0.00019;
  key.shadow.radius = 3;
  const edge = new DirectionalLight("#96b8ff", 2.4);
  edge.position.set(5, 4, -5);
  scene.add(key, edge, new HemisphereLight("#e4efff", "#41577d", 1.95));

  let aspect = 1;
  function resize(width, height, ratio = 1) {
    if (width < 1 || height < 1) return;
    aspect = width / height;
    renderer.setPixelRatio(ratio);
    renderer.setSize(width, height, false);
  }

  function draw({
    yaw = 0.43,
    pitch = 0.48,
    zoom = 1,
    index = 0,
    transition = 1,
    targetX = 0,
    targetY = 1.89,
    targetZ = 0.12,
  } = {}) {
    const view = Math.max(5.95, 9.08 / aspect) / zoom;
    camera.left = (-view * aspect) / 2;
    camera.right = (view * aspect) / 2;
    camera.top = view / 2;
    camera.bottom = -view / 2;
    camera.updateProjectionMatrix();
    const distance = 14;
    camera.position.set(
      targetX + Math.sin(yaw) * Math.cos(pitch) * distance,
      targetY + Math.sin(pitch) * distance,
      targetZ + Math.cos(yaw) * Math.cos(pitch) * distance,
    );
    camera.lookAt(targetX, targetY, targetZ);
    display.material.map = displays[index];
    coin.position.y = 0.455 + (index === 1 ? 0.33 * transition : 0);
    coin.rotation.x = index === 1 ? transition * 0.34 : 0;
    papers.position.y = 0.085 + (index === 0 ? 0.056 * transition : 0.009);
    papers.rotation.z = index === 0 ? -0.013 * transition : 0;
    renderer.render(scene, camera);
  }

  function dispose() {
    const disposed = new Set();
    scene.traverse((object) => {
      for (const resource of [object.geometry, object.material]) {
        if (resource && !disposed.has(resource)) {
          disposed.add(resource);
          resource.dispose();
        }
      }
    });
    for (const texture of [...displays, coinMap]) texture.dispose();
    key.shadow.dispose();
    renderer.dispose();
  }

  return { resize, draw, dispose };
}
