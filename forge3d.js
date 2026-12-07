/* The hero's FORGED in 3D: the wordmark as a real bar of steel, glowing hot at
   the bottom, with embers rising off it. It leans towards your pointer (or your
   phone's tilt) and shows the heat you paint on it with your finger.
   Loaded by main.js. If WebGL isn't there, the flat wordmark simply stays. */
import * as THREE from './assets/vendor/three.module.min.js';

const ART_W = 3847;
const ART_H = 622;

// The wordmark's outline, read from the same SVG the page uses (M, L and C only).
async function loadOutline() {
  const text = await (await fetch('assets/wordmark.svg')).text();
  const d = text.match(/\sd="([^"]+)"/)[1];
  const tokens = d.match(/[MLCZmlcz]|-?\d*\.?\d+(?:e-?\d+)?/g);
  const loops = [];
  let loop = null;
  let command = null;
  let i = 0;
  const num = () => parseFloat(tokens[i++]);
  while (i < tokens.length) {
    if (/[A-Za-z]/.test(tokens[i])) command = tokens[i++].toUpperCase();
    if (command === 'Z') { loop = null; continue; }
    if (command === 'M') {
      loop = { start: [num(), num()], segs: [] };
      loops.push(loop);
      command = 'L'; // extra pairs after M are lines
    } else if (command === 'L') {
      loop.segs.push(['L', num(), num()]);
    } else if (command === 'C') {
      loop.segs.push(['C', num(), num(), num(), num(), num(), num()]);
    }
  }
  return loops;
}

// Turn the outline into three.js shapes. The SVG is even-odd, so a loop inside
// an odd number of others is a hole (the gaps in O, R, G and D).
function toShapes(loops) {
  const S = 1 / ART_H;
  const pt = (x, y) => [(x - ART_W / 2) * S, (ART_H / 2 - y) * S];
  const flat = loops.map((loop) => {
    const pts = [loop.start];
    loop.segs.forEach((s) => pts.push(s[0] === 'L' ? [s[1], s[2]] : [s[5], s[6]]));
    return pts;
  });
  const inside = ([x, y], poly) => {
    let hit = false;
    for (let a = 0, b = poly.length - 1; a < poly.length; b = a++) {
      const [xa, ya] = poly[a];
      const [xb, yb] = poly[b];
      if ((ya > y) !== (yb > y) && x < ((xb - xa) * (y - ya)) / (yb - ya) + xa) hit = !hit;
    }
    return hit;
  };
  const area = (poly) => Math.abs(poly.reduce((sum, [x, y], k) => {
    const [nx, ny] = poly[(k + 1) % poly.length];
    return sum + x * ny - nx * y;
  }, 0) / 2);
  const build = (loop, path) => {
    path.moveTo(...pt(...loop.start));
    loop.segs.forEach((s) => {
      if (s[0] === 'L') path.lineTo(...pt(s[1], s[2]));
      else path.bezierCurveTo(...pt(s[1], s[2]), ...pt(s[3], s[4]), ...pt(s[5], s[6]));
    });
    path.closePath();
    return path;
  };
  const shapes = new Map();
  const parents = loops.map((loop, k) => flat
    .map((poly, j) => (j !== k && inside(flat[k][0], poly) ? j : -1))
    .filter((j) => j >= 0));
  loops.forEach((loop, k) => {
    if (parents[k].length % 2 === 0) shapes.set(k, build(loop, new THREE.Shape()));
  });
  loops.forEach((loop, k) => {
    if (parents[k].length % 2 === 1) {
      const owner = parents[k].filter((j) => shapes.has(j)).sort((a, b) => area(flat[a]) - area(flat[b]))[0];
      if (owner !== undefined) shapes.get(owner).holes.push(build(loop, new THREE.Path()));
    }
  });
  return [...shapes.values()];
}

// A vertical colour ramp as a texture: stops run from the top of the letters (0) down (1).
function ramp(stops) {
  const c = document.createElement('canvas');
  c.width = 4;
  c.height = 256;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, 256);
  stops.forEach(([at, colour]) => grad.addColorStop(at, colour));
  g.fillStyle = grad;
  g.fillRect(0, 0, 4, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Reflections: a small forge made of glowing panels, so the steel has something to mirror.
function forgeRoom(renderer, festive) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new THREE.Scene();
  room.add(new THREE.Mesh(new THREE.BoxGeometry(14, 14, 14), new THREE.MeshBasicMaterial({ color: 0x120c0b, side: THREE.BackSide })));
  const panel = (w, h, color, x, y, z, ry = 0, rx = 0) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }));
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, 0);
    room.add(m);
  };
  const sky = festive ? new THREE.Color(4.4, 5.6, 7) : new THREE.Color(6, 5.8, 5.4);
  panel(10, 2, sky, 0, 6.5, 1, 0, Math.PI / 2);
  panel(6, 3, new THREE.Color(10, 2.8, 0.5), 0, -6.5, 2, 0, -Math.PI / 2); // the furnace below
  panel(4, 6, new THREE.Color(8, 2.4, 0.4), -6.8, -1, 1, Math.PI / 2);
  panel(3, 5, festive ? new THREE.Color(2.2, 3, 4.6) : new THREE.Color(2.4, 2.6, 3.2), 6.8, 1.5, -1, -Math.PI / 2);
  panel(8, 0.6, new THREE.Color(4, 3.6, 3.2), 0, 2.5, 6.8, Math.PI);
  return pmrem.fromScene(room, 0.035).texture;
}

export async function startForge3D({ ingot, mark, hero, reducedMotion = false, festive = false }) {
  const canvas = document.createElement('canvas');
  canvas.className = 'forge3d';
  canvas.setAttribute('aria-hidden', 'true');
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  } catch (error) {
    return null;
  }
  const shapes = toShapes(await loadOutline());
  const WIDTH = ART_W / ART_H;

  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.25;
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 60);

  scene.environment = forgeRoom(renderer, festive);

  // The bar: extruded letters with a rounded, polished edge.
  const DEPTH = 0.42;
  const BEVEL = 0.03;
  const geometry = new THREE.ExtrudeGeometry(shapes, {
    depth: DEPTH, bevelEnabled: true, bevelThickness: BEVEL, bevelSize: 0.022, bevelSegments: 3, curveSegments: 6,
  });
  geometry.computeBoundingBox();
  geometry.translate(0, 0, -geometry.boundingBox.max.z);
  // Colour runs top to bottom on every face, like the flat wordmark's gradient.
  const setUV = (geo) => {
    const pos = geo.attributes.position;
    const uv = new Float32Array(pos.count * 2);
    for (let k = 0; k < pos.count; k++) {
      uv[k * 2] = pos.getX(k) / WIDTH + 0.5;
      uv[k * 2 + 1] = pos.getY(k) + 0.5;
    }
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  };
  setUV(geometry);

  const colours = festive
    ? [[0, '#F7FCFF'], [0.2, '#E3F1FB'], [0.42, '#BCD8EE'], [0.54, '#A9C6DE'], [0.7, '#F5C452'], [0.86, '#D6232B'], [1, '#7A0F14']]
    : [[0, '#EEEAE4'], [0.42, '#D9D3CC'], [0.62, '#FFC53A'], [0.8, '#F2571B'], [1, '#A3141A']];
  const heat = [[0, '#000000'], [0.5, '#000000'], [0.66, '#7a4300'], [0.82, '#c2340c'], [1, '#6e0a0c']];
  const steel = new THREE.MeshStandardMaterial({
    map: ramp(colours),
    metalness: 0.92,
    roughness: festive ? 0.34 : 0.26,
    emissive: 0xffffff,
    emissiveMap: ramp(heat),
    emissiveIntensity: 1.25,
    envMapIntensity: 1.45,
  });
  const bar = new THREE.Mesh(geometry, steel);
  const group = new THREE.Group();
  group.add(bar);

  // The heat you paint with your finger (main.js draws it on the flat wordmark's canvas).
  let glowTexture = null;
  const glowCanvas = mark.querySelector('.molten__glow');
  if (glowCanvas) {
    glowTexture = new THREE.CanvasTexture(glowCanvas);
    glowTexture.colorSpace = THREE.SRGBColorSpace;
    const face = new THREE.ShapeGeometry(shapes, 6);
    setUV(face);
    face.translate(0, 0, 0.002);
    const glow = new THREE.Mesh(face, new THREE.MeshBasicMaterial({
      map: glowTexture, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    }));
    group.add(glow);
  }
  scene.add(group);

  // The shockwave a hammer blow sends out through the air: rings of heat.
  const waveTexture = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(128, 128, 60, 128, 128, 128);
    grad.addColorStop(0, 'rgba(255,120,30,0)');
    grad.addColorStop(0.72, 'rgba(255,150,40,0)');
    grad.addColorStop(0.88, 'rgba(255,214,140,1)');
    grad.addColorStop(0.94, 'rgba(242,87,27,.7)');
    grad.addColorStop(1, 'rgba(201,31,24,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 256, 256);
    return new THREE.CanvasTexture(c);
  })();
  const waves = Array.from({ length: 3 }, () => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({
      map: waveTexture, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, opacity: 0,
    }));
    m.visible = false;
    m.userData.age = 1;
    group.add(m);
    return m;
  });
  let nextWave = 0;
  const sendWave = (x, y, delay = 0) => {
    const m = waves[nextWave++ % waves.length];
    m.position.set(x, y, -0.25);
    m.userData.age = -delay;
    m.visible = true;
  };

  // Light: a cool key from above, and the forge glowing up from underneath.
  const key = new THREE.DirectionalLight(festive ? 0xeaf4ff : 0xfff1dd, 1.5);
  key.position.set(-2, 4, 5);
  scene.add(key);
  const forge = new THREE.PointLight(0xff6a1a, 6, 6, 1.6);
  forge.position.set(0, -1.1, 1.3);
  scene.add(forge);

  // Embers rising off the hot edge.
  const EMBERS = reducedMotion ? 0 : (innerWidth < 600 ? 90 : 200);
  const ember = { pos: new Float32Array(EMBERS * 3), col: new Float32Array(EMBERS * 3), vel: [], age: [], life: [] };
  const spot = document.createElement('canvas');
  spot.width = spot.height = 64;
  const sg = spot.getContext('2d');
  const sgrad = sg.createRadialGradient(32, 32, 0, 32, 32, 32);
  sgrad.addColorStop(0, 'rgba(255,255,255,1)');
  sgrad.addColorStop(0.25, 'rgba(255,255,255,.75)');
  sgrad.addColorStop(1, 'rgba(255,255,255,0)');
  sg.fillStyle = sgrad;
  sg.fillRect(0, 0, 64, 64);
  const spawn = (k, fresh) => {
    ember.pos[k * 3] = (Math.random() - 0.5) * WIDTH * 0.96;
    ember.pos[k * 3 + 1] = -0.5 + Math.random() * 0.25 + (fresh ? Math.random() * 1.6 : 0);
    ember.pos[k * 3 + 2] = (Math.random() - 0.5) * 1.4;
    ember.vel[k] = [(Math.random() - 0.5) * 0.08, 0.22 + Math.random() * 0.45];
    ember.life[k] = 1.6 + Math.random() * 2.4;
    ember.age[k] = fresh ? Math.random() * ember.life[k] : 0;
  };
  for (let k = 0; k < EMBERS; k++) spawn(k, true);
  const emberGeo = new THREE.BufferGeometry();
  emberGeo.setAttribute('position', new THREE.BufferAttribute(ember.pos, 3));
  emberGeo.setAttribute('color', new THREE.BufferAttribute(ember.col, 3));
  const embers = new THREE.Points(emberGeo, new THREE.PointsMaterial({
    size: 0.085, map: new THREE.CanvasTexture(spot), vertexColors: true, transparent: true,
    blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
  }));
  if (EMBERS) scene.add(embers);
  const HOT = [new THREE.Color('#FFFBF0'), new THREE.Color('#FFC53A'), new THREE.Color('#F2571B'), new THREE.Color('#C91F18'), new THREE.Color('#000000')];
  const tmp = new THREE.Color();
  const emberColour = (t) => {
    const f = Math.min(0.999, Math.max(0, t)) * (HOT.length - 1);
    const a = Math.floor(f);
    return tmp.copy(HOT[a]).lerp(HOT[a + 1], f - a);
  };

  // Size the canvas to the wordmark with room around it for the tilt and the embers.
  const PAD_X = 0.12;
  const PAD_Y = 0.75;
  function fit() {
    const w = mark.offsetWidth;
    const h = mark.offsetHeight;
    if (!w || !h) return;
    const cw = w * (1 + PAD_X * 2);
    const ch = h * (1 + PAD_Y * 2);
    Object.assign(canvas.style, {
      left: `${-w * PAD_X}px`, top: `${mark.offsetTop - h * PAD_Y}px`, width: `${cw}px`, height: `${ch}px`,
    });
    const dpr = Math.min(devicePixelRatio || 1, innerWidth < 600 ? 1.75 : 2);
    renderer.setPixelRatio(dpr);
    renderer.setSize(cw, ch, false);
    camera.aspect = cw / ch;
    // At rest the front of the letters lines up exactly with the flat wordmark.
    const visible = ch / h;
    camera.position.set(0, 0, (visible / 2) / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
    camera.updateProjectionMatrix();
  }

  // Where the pointer (or the phone's tilt) wants the bar to lean.
  const aim = { x: 0, y: 0 };
  const lean = { x: 0, y: 0 };
  const onPointer = (event) => {
    const box = mark.getBoundingClientRect();
    aim.x = Math.max(-1, Math.min(1, (event.clientX - (box.left + box.width / 2)) / (innerWidth / 2)));
    aim.y = Math.max(-1, Math.min(1, (event.clientY - (box.top + box.height / 2)) / (innerHeight / 2)));
  };
  const onTilt = (event) => {
    if (event.gamma == null) return;
    aim.x = Math.max(-1, Math.min(1, event.gamma / 25));
    aim.y = Math.max(-1, Math.min(1, (event.beta - 45) / 30));
  };
  if (!reducedMotion) {
    addEventListener('pointermove', onPointer, { passive: true });
    if (matchMedia('(pointer: coarse)').matches) addEventListener('deviceorientation', onTilt, { passive: true });
  }

  // Strike it: tap or click the letters and the bar takes a hammer blow.
  const kick = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 };
  let burst = 0;
  mark.addEventListener('pointerdown', (event) => {
    if (reducedMotion) return;
    const box = mark.getBoundingClientRect();
    const side = ((event.clientX - box.left) / box.width - 0.5) * 2;
    kick.vy += side * 2.2;
    kick.vx += 2.6;
    kick.vz -= 1.6;
    burst = 1;
    const hitX = side * WIDTH * 0.5;
    const hitY = 0.5 - (event.clientY - box.top) / box.height;
    sendWave(hitX, hitY);
    sendWave(hitX, hitY, 0.12);
    for (let k = 0; k < EMBERS; k += 3) {
      spawn(k, false);
      ember.pos[k * 3] = (side * 0.5 + (Math.random() - 0.5) * 0.5) * WIDTH * 0.5 + (Math.random() - 0.5) * 0.6;
      ember.pos[k * 3 + 1] = -0.2 + Math.random() * 0.5;
      ember.vel[k] = [(Math.random() - 0.5) * 1.6, 0.6 + Math.random() * 1.4];
      ember.life[k] = 0.6 + Math.random() * 0.9;
    }
  });
  // On arrival the bar swings up into place, as if just lifted off the anvil.
  const intro = reducedMotion ? 1 : 0;
  let introT = intro;

  let running = false;
  let onScreen = true;
  let last = performance.now();
  const clock = performance.now();
  function frame(now) {
    if (!running) return;
    const dt = Math.max(0, Math.min(0.05, (now - last) / 1000));
    last = now;
    const t = (now - clock) / 1000;

    // Ease towards the aim, with a slow breathing sway on top.
    const ease = 1 - Math.exp(-dt * 4);
    lean.x += (aim.x - lean.x) * ease;
    lean.y += (aim.y - lean.y) * ease;
    // The hammer blow: a springy shove that settles back.
    for (const axis of ['x', 'y', 'z']) {
      const v = 'v' + axis;
      kick[v] += (-kick[axis] * 90 - kick[v] * 9) * dt;
      kick[axis] += kick[v] * dt;
    }
    introT = Math.min(1, introT + dt / 1.6);
    const swing = 1 - introT;
    const settle = swing * swing * swing;
    group.rotation.y = lean.x * 0.12 + Math.sin(t * 0.5) * 0.035 + kick.y * 0.06 - settle * 0.35;
    group.rotation.x = lean.y * 0.14 + Math.sin(t * 0.37) * 0.02 + kick.x * 0.05 + settle * 0.9;
    group.position.z = kick.z * 0.15 - settle * 1.5;
    burst = Math.max(0, burst - dt * 2.5);
    waves.forEach((m) => {
      if (!m.visible) return;
      m.userData.age += dt;
      const a = m.userData.age / 0.9;
      if (a >= 1) { m.visible = false; return; }
      const grow = 1 - (1 - Math.max(0, a)) ** 3;
      m.scale.setScalar(0.3 + grow * 4.2);
      m.material.opacity = a < 0 ? 0 : (1 - a) ** 1.5;
    });

    // The forge breathes and flickers.
    forge.intensity = 5.2 + Math.sin(t * 2.1) * 0.8 + Math.sin(t * 7.3) * 0.35 + Math.random() * 0.4;
    steel.emissiveIntensity = 1.1 + Math.sin(t * 1.3) * 0.18 + burst * 1.2;
    forge.intensity += burst * 10;

    for (let k = 0; k < EMBERS; k++) {
      ember.age[k] += dt;
      if (ember.age[k] >= ember.life[k]) spawn(k, false);
      const [vx, vy] = ember.vel[k];
      ember.pos[k * 3] += (vx + Math.sin(t * 1.7 + k) * 0.06) * dt;
      ember.pos[k * 3 + 1] += vy * dt;
      const c = emberColour(ember.age[k] / ember.life[k]);
      ember.col[k * 3] = c.r;
      ember.col[k * 3 + 1] = c.g;
      ember.col[k * 3 + 2] = c.b;
    }
    if (EMBERS) {
      emberGeo.attributes.position.needsUpdate = true;
      emberGeo.attributes.color.needsUpdate = true;
    }
    if (glowTexture) glowTexture.needsUpdate = true;
    renderer.render(scene, camera);
    requestAnimationFrame(frame);
  }
  function play() {
    const should = onScreen && !document.hidden && !hero.classList.contains('is-flying');
    if (should && !running) {
      running = true;
      last = performance.now();
      requestAnimationFrame(frame);
    } else if (!should) {
      running = false;
    }
  }

  ingot.append(canvas);
  fit();
  renderer.render(scene, camera);
  new ResizeObserver(() => { fit(); if (!running) renderer.render(scene, camera); }).observe(mark);
  if (!reducedMotion) {
    new IntersectionObserver(([entry]) => { onScreen = entry.isIntersecting; play(); }).observe(ingot);
    document.addEventListener('visibilitychange', play);
    new MutationObserver(play).observe(hero, { attributes: true, attributeFilter: ['class'] });
    play();
  }
  return canvas;
}

/* Behind the hero: offcuts from the forge drifting up through the dark. Steel
   ingots, glowing shards, hex nuts and finisher medals, rising on the heat,
   leaning with your pointer and rushing past when you scroll. */
export function startBackdrop({ hero, reducedMotion = false, festive = false }) {
  const canvas = document.createElement('canvas');
  canvas.className = 'forge3d-bg';
  canvas.setAttribute('aria-hidden', 'true');
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  } catch (error) {
    return null;
  }
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  scene.environment = forgeRoom(renderer, festive);
  scene.fog = new THREE.Fog(0x0a0809, 12, 30);
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 60);
  camera.position.set(0, 0, 10);

  const key = new THREE.DirectionalLight(festive ? 0xeaf4ff : 0xfff1dd, 1.2);
  key.position.set(-3, 5, 6);
  scene.add(key);
  const furnace = new THREE.PointLight(0xff5a14, 40, 22, 1.4);
  furnace.position.set(0, -7, 3);
  scene.add(furnace);

  const steel = new THREE.MeshStandardMaterial({ color: 0xd8d2ca, metalness: 0.95, roughness: 0.28 });
  const iron = new THREE.MeshStandardMaterial({ color: 0x4a403b, metalness: 0.85, roughness: 0.45 });
  const gold = new THREE.MeshStandardMaterial({ color: 0xe9b949, metalness: 1, roughness: 0.25 });
  const hot = () => new THREE.MeshStandardMaterial({
    color: 0x2a120c, metalness: 0.6, roughness: 0.5, emissive: 0xff5a10, emissiveIntensity: 1.6,
  });
  const bauble = new THREE.MeshStandardMaterial({ color: 0xb3141c, metalness: 0.8, roughness: 0.2 });

  const ingot = new THREE.BoxGeometry(0.9, 0.26, 0.34);
  const shard = new THREE.IcosahedronGeometry(0.32, 0);
  const nut = new THREE.TorusGeometry(0.24, 0.1, 6, 6);
  const medal = new THREE.CylinderGeometry(0.3, 0.3, 0.06, 36);
  const link = new THREE.TorusGeometry(0.22, 0.055, 10, 24);
  link.scale(1.5, 1, 1);
  const ball = new THREE.SphereGeometry(0.26, 24, 16);
  const kinds = [
    [ingot, steel], [ingot, hot], [shard, hot], [shard, iron], [nut, steel], [nut, iron],
    [medal, gold], [link, steel], [shard, hot], [ingot, iron],
  ];
  if (festive) kinds.push([ball, bauble], [ball, gold], [ball, bauble]);

  const COUNT = innerWidth < 600 ? 14 : 28;
  const pieces = [];
  const place = (p, anywhere) => {
    p.position.z = -16 + Math.random() * 12;
    // Spread across what the camera can see at that depth.
    const half = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * (camera.position.z - p.position.z);
    p.userData.halfH = half;
    p.position.x = (Math.random() * 2 - 1) * half * camera.aspect * 1.05;
    p.position.y = anywhere ? (Math.random() * 2 - 1) * half : -half - 0.6;
  };
  for (let k = 0; k < COUNT; k++) {
    const [geo, mat] = kinds[k % kinds.length];
    const material = mat === hot ? hot() : mat;
    const p = new THREE.Mesh(geo, material);
    p.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
    p.scale.setScalar((0.8 + Math.random() * 0.8) * (innerWidth < 600 ? 0.65 : 1));
    p.userData.spin = [(Math.random() - 0.5) * 0.9, (Math.random() - 0.5) * 0.9, (Math.random() - 0.5) * 0.5];
    p.userData.rise = 0.18 + Math.random() * 0.35;
    p.userData.sway = Math.random() * 6;
    p.userData.glow = Math.random() * 6;
    pieces.push(p);
    scene.add(p);
  }

  function fit() {
    const w = hero.clientWidth;
    const h = hero.clientHeight;
    if (!w || !h) return;
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.5));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    pieces.forEach((p) => place(p, true));
  }

  const aim = { x: 0, y: 0 };
  const lean = { x: 0, y: 0 };
  if (!reducedMotion) {
    addEventListener('pointermove', (event) => {
      aim.x = (event.clientX / innerWidth) * 2 - 1;
      aim.y = (event.clientY / innerHeight) * 2 - 1;
    }, { passive: true });
  }
  let lastScroll = scrollY;
  let rush = 0;

  let running = false;
  let onScreen = true;
  let last = performance.now();
  function frame(now) {
    if (!running) return;
    const dt = Math.max(0, Math.min(0.05, (now - last) / 1000));
    last = now;
    const t = now / 1000;

    // Scrolling down blows the pieces upward, faster, for a moment.
    rush += (scrollY - lastScroll) * 0.02;
    lastScroll = scrollY;
    rush *= Math.exp(-dt * 3);
    rush = Math.max(-6, Math.min(12, rush));

    const ease = 1 - Math.exp(-dt * 2.5);
    lean.x += (aim.x - lean.x) * ease;
    lean.y += (aim.y - lean.y) * ease;
    camera.position.x = lean.x * 0.9;
    camera.position.y = -lean.y * 0.6;
    camera.lookAt(0, 0, -4);

    furnace.intensity = 36 + Math.sin(t * 1.7) * 6 + Math.random() * 3;
    pieces.forEach((p) => {
      const d = p.userData;
      p.rotation.x += d.spin[0] * dt * (1 + Math.abs(rush) * 0.3);
      p.rotation.y += d.spin[1] * dt * (1 + Math.abs(rush) * 0.3);
      p.rotation.z += d.spin[2] * dt;
      p.position.y += (d.rise + rush) * dt;
      p.position.x += Math.sin(t * 0.4 + d.sway) * 0.05 * dt;
      if (p.material.emissiveIntensity) p.material.emissiveIntensity = 0.9 + Math.sin(t * 1.3 + d.glow) * 0.6;
      if (p.position.y > d.halfH + 0.8) place(p, false);
      else if (p.position.y < -d.halfH - 1) { place(p, false); p.position.y = d.halfH + 0.6; }
    });
    renderer.render(scene, camera);
    requestAnimationFrame(frame);
  }
  function play() {
    const should = onScreen && !document.hidden && !hero.classList.contains('is-flying');
    if (should && !running) {
      running = true;
      last = performance.now();
      lastScroll = scrollY;
      requestAnimationFrame(frame);
    } else if (!should) {
      running = false;
    }
  }

  hero.prepend(canvas);
  fit();
  renderer.render(scene, camera);
  new ResizeObserver(() => { fit(); if (!running) renderer.render(scene, camera); }).observe(hero);
  if (!reducedMotion) {
    new IntersectionObserver(([entry]) => { onScreen = entry.isIntersecting; play(); }).observe(hero);
    document.addEventListener('visibilitychange', play);
    new MutationObserver(play).observe(hero, { attributes: true, attributeFilter: ['class'] });
    play();
  }
  return canvas;
}
