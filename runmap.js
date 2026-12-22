/* The run map: Goa in 3D, each district a slab of black iron with molten metal
   glowing in the gaps, and the FORGED F standing wherever a run has happened.
   Loaded by main.js when the map is near the screen. Without WebGL the list of
   runs beside it says the same thing on its own. */
import * as THREE from './assets/vendor/three.module.min.js';

const K = 60; // scene units per degree of latitude
const SQUEEZE = Math.cos((15.4 * Math.PI) / 180); // a degree of longitude is a little shorter
const X = (lon) => (lon - 73.85) * K * SQUEEZE;
const Z = (lat) => (15.5 - lat) * K;
const TOP = 0; // the plates' upper face

const clamp = (v) => Math.max(0, Math.min(1, v));
const smooth = (v) => { const t = clamp(v); return t * t * (3 - 2 * t); };
const settle = (v) => 1 - (1 - clamp(v)) ** 4;

// The F is the first letter of the wordmark: M, L and C commands only.
async function letterF() {
  const text = await (await fetch('assets/wordmark.svg')).text();
  const d = text.match(/\sd="([^"]+)"/)[1];
  const loops = d.split('M').slice(1).map((part) => {
    const tokens = `L${part}`.match(/[LCZ]|-?\d*\.?\d+/g);
    return tokens;
  });
  const size = 1 / 622;
  const px = (v) => (v - 300) * size;
  const py = (v) => (622 - v) * size;
  const build = (tokens) => {
    const shape = new THREE.Shape();
    let command = 'L';
    let first = true;
    let furthest = -Infinity;
    for (let i = 0; i < tokens.length;) {
      if (/[LCZ]/.test(tokens[i])) { command = tokens[i++]; if (command === 'Z') break; continue; }
      const n = tokens.slice(i, i + (command === 'C' ? 6 : 2)).map(Number);
      i += n.length;
      if (first) { shape.moveTo(px(n[0]), py(n[1])); first = false; }
      else if (command === 'C') shape.bezierCurveTo(px(n[0]), py(n[1]), px(n[2]), py(n[3]), px(n[4]), py(n[5]));
      else shape.lineTo(px(n[0]), py(n[1]));
      furthest = Math.max(furthest, n[n.length - 2]);
    }
    return { shape, furthest };
  };
  return loops.map(build).filter((l) => l.furthest < 640).map((l) => l.shape);
}

export async function startRunMap({ stage, runs, labels, onSelect, reducedMotion = false }) {
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  } catch (error) {
    return null;
  }
  const [goa, fShapes] = await Promise.all([fetch('assets/map/goa.json').then((r) => r.json()), letterF()]);
  const canvas = renderer.domElement;
  canvas.className = 'runmap__canvas';
  canvas.setAttribute('aria-hidden', 'true');
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, 1, 0.5, 400);
  scene.add(new THREE.HemisphereLight(0xfff1e0, 0x8a2a08, 1.5));
  const sun = new THREE.DirectionalLight(0xfff2dc, 2.6);
  sun.position.set(-14, 26, 10);
  scene.add(sun);

  // Districts: black iron on top, glowing sides, set a little apart.
  const iron = new THREE.MeshStandardMaterial({ color: 0x241816, metalness: 0.25, roughness: 0.62 });
  const side = new THREE.MeshStandardMaterial({ color: 0x4a1008, metalness: 0.2, roughness: 0.5, emissive: 0xc22a08, emissiveIntensity: 0.55 });
  const molten = new THREE.MeshBasicMaterial({ color: 0xffb02e });
  const plates = goa.plates.map((flat) => {
    const pts = [];
    for (let i = 0; i < flat.length; i += 2) pts.push(new THREE.Vector2(X(73 + flat[i] / 1e4), -Z(14 + flat[i + 1] / 1e4)));
    const shape = new THREE.Shape(pts);
    const group = new THREE.Group();
    const slab = new THREE.ExtrudeGeometry(shape, { depth: 0.75, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.04, bevelOffset: -0.075, bevelSegments: 1 });
    slab.rotateX(-Math.PI / 2);
    slab.translate(0, TOP - 0.8, 0);
    group.add(new THREE.Mesh(slab, [iron, side]));
    const bed = new THREE.ShapeGeometry(shape);
    bed.rotateX(-Math.PI / 2);
    bed.translate(0, TOP - 0.3, 0);
    group.add(new THREE.Mesh(bed, molten));
    slab.computeBoundingBox();
    const middle = slab.boundingBox.getCenter(new THREE.Vector3());
    group.userData.wait = Math.hypot(middle.x + 5, middle.z + 3) * 0.022;
    scene.add(group);
    return group;
  });

  // Pins: the F in white-hot steel, standing on a spike.
  const fGeo = new THREE.ExtrudeGeometry(fShapes, { depth: 0.2, bevelEnabled: true, bevelThickness: 0.025, bevelSize: 0.018, bevelSegments: 2, curveSegments: 6 });
  fGeo.translate(0, 0, -0.1);
  const spike = new THREE.ConeGeometry(0.075, 0.62, 12);
  spike.rotateX(Math.PI);
  spike.translate(0, 0.31, 0);
  const ring = new THREE.RingGeometry(0.3, 0.38, 40);
  ring.rotateX(-Math.PI / 2);
  const pins = runs.map((run) => {
    const group = new THREE.Group();
    const face = new THREE.MeshStandardMaterial({ color: 0xfff6ea, metalness: 0.15, roughness: 0.35, emissive: 0xffe9d2, emissiveIntensity: 0.55 });
    const edge = new THREE.MeshStandardMaterial({ color: 0xf2571b, metalness: 0.3, roughness: 0.4, emissive: 0xf2571b, emissiveIntensity: 0.45 });
    const body = new THREE.Group();
    const letter = new THREE.Mesh(fGeo, [face, edge]);
    letter.position.y = 0.55;
    body.add(letter, new THREE.Mesh(spike, edge));
    body.rotation.order = 'YXZ'; // turn first, then lean back
    const halo = new THREE.Mesh(ring, new THREE.MeshBasicMaterial({ color: 0xffc53a, transparent: true, depthWrite: false }));
    halo.position.y = 0.03;
    group.add(body, halo);
    group.position.set(X(run.lon), TOP, Z(run.lat));
    scene.add(group);
    return { group, body, halo, face, lift: 0 };
  });

  // The order we ran them in: an arc of heat from each pin to the next.
  const arcs = pins.slice(1).map((pin, i) => {
    const a = pins[i].group.position;
    const b = pin.group.position;
    const mid = a.clone().lerp(b, 0.5);
    mid.y = 0.5 + a.distanceTo(b) * 0.32;
    const geo = new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(a.clone(), mid, b.clone()), 48, 0.045, 6);
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xffa026 }));
    scene.add(mesh);
    return { mesh, total: geo.index.count };
  });

  // Camera poses: a spot on the ground, a distance, and how steeply to look down.
  const box = new THREE.Box3().setFromPoints(pins.map((p) => p.group.position));
  const centre = box.getCenter(new THREE.Vector3());
  const spread = box.getSize(new THREE.Vector3());
  let w = 1;
  let h = 1;
  const reach = (wide, deep) => {
    const t = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    return Math.max(wide / 2 / (t * camera.aspect), deep / 2 / t);
  };
  const poses = {
    all: () => ({ x: 6.5, z: 13, dist: reach(48, 62), tilt: 1.12 }),
    runs: () => ({ x: centre.x, z: centre.z - 0.3, dist: reach(spread.x + (w < 600 ? 5.6 : 9.5), spread.z + 5.5), tilt: 0.92 }),
    one: (i) => ({ x: pins[i].group.position.x, z: pins[i].group.position.z - 0.9, dist: reach(7.5, 7), tilt: 0.72 }),
  };
  const mix = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, dist: a.dist * (b.dist / a.dist) ** t, tilt: a.tilt + (b.tilt - a.tilt) * t });

  let active = -1;
  let from = null; // where the camera set off from
  let travelled = 1;
  let view = null;
  let clock = reducedMotion ? 99 : 0; // seconds since the map first came into view
  let yaw = 0;
  let spin = 0;
  let held = null;
  let time = 0;

  const FLY = 1.1; // the plates land, then the camera comes in
  const PINS = 2.7; // the pins drop from here, one after another
  const GAP = 0.42;

  function place() {
    const home = active < 0 ? poses.runs() : poses.one(active);
    if (clock < FLY + 1.8) view = mix(poses.all(), home, smooth((clock - FLY) / 1.8));
    else view = travelled < 1 && from ? mix(from, home, smooth(travelled)) : home;
    const turn = yaw + (reducedMotion ? 0 : Math.sin(time * 0.35) * 0.05) + (1 - smooth((clock - FLY) / 1.8)) * -0.35;
    const flat = Math.cos(view.tilt) * view.dist;
    camera.position.set(view.x + Math.sin(turn) * flat, Math.sin(view.tilt) * view.dist, view.z + Math.cos(turn) * flat);
    camera.lookAt(view.x, 0.4, view.z);
  }

  const spot = new THREE.Vector3();
  const spots = pins.map(() => ({ x: 0, y: 0, k: 0 }));
  function draw() {
    plates.forEach((plate) => {
      const t = settle((clock - plate.userData.wait) / 0.9);
      plate.position.y = (1 - t) * -14;
      plate.visible = t > 0;
    });
    place();
    pins.forEach((pin, i) => {
      const t = clamp((clock - PINS - i * GAP) / 0.5);
      const fall = t < 0.7 ? 1 - (t / 0.7) ** 2 : Math.sin(((t - 0.7) / 0.3) * Math.PI) * 0.06;
      pin.group.visible = t > 0;
      pin.group.position.y = TOP + fall * 9;
      // Pins keep their size on screen, so they read as pins at any zoom.
      const size = camera.position.distanceTo(pin.group.position) * (w < 600 ? 0.052 : 0.046) * (1 + pin.lift * 0.35);
      pin.group.scale.setScalar(size);
      pin.body.rotation.y = Math.atan2(camera.position.x - pin.group.position.x, camera.position.z - pin.group.position.z)
        + (reducedMotion ? 0 : Math.sin(time * 1.1 + i * 1.3) * 0.28 + (1 - t) * 5);
      pin.body.rotation.x = -view.tilt * 0.62; // lean back to face the camera
      const pulse = reducedMotion ? 0.3 : (time * 0.55 + i * 0.21) % 1;
      pin.halo.scale.setScalar(0.6 + pulse * 1.9);
      pin.halo.material.opacity = t < 0.7 ? 0 : (1 - pulse) * 0.9;
      pin.face.emissiveIntensity = 0.55 + pin.lift * 0.2 + (t > 0.6 && t < 1 ? 1 : 0);
      spot.set(pin.group.position.x, pin.group.position.y + size * 1.1, pin.group.position.z - size * 0.7).project(camera);
      Object.assign(spots[i], { x: (spot.x * 0.5 + 0.5) * w, y: (0.5 - spot.y * 0.5) * h });
      labels[i].style.transform = `translate(${spots[i].x.toFixed(1)}px, ${spots[i].y.toFixed(1)}px)`;
      labels[i].classList.toggle('is-in', t >= 0.7);
    });
    arcs.forEach((arc, i) => {
      const t = smooth((clock - PINS - (i + 0.35) * GAP) / 0.45);
      arc.mesh.geometry.setDrawRange(0, Math.floor((arc.total * t) / 3) * 3);
    });
    molten.color.setRGB(1, 0.44 + Math.sin(time * 1.4) * 0.06, 0.035);
    renderer.render(scene, camera);
  }

  function fit() {
    w = stage.clientWidth;
    h = stage.clientHeight;
    if (!w || !h) return;
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, w < 600 ? 2 : 1.75));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    draw();
  }

  let running = false;
  let onScreen = false;
  let last = 0;
  function frame(now) {
    if (!running) return;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    clock += dt;
    time += dt;
    travelled = Math.min(1, travelled + dt / 0.95);
    if (!held) {
      yaw += spin * dt;
      spin *= Math.exp(-dt * 4);
      yaw *= Math.exp(-dt * 0.9); // north drifts back to the top
    }
    pins.forEach((pin, i) => { pin.lift += ((i === active ? 1 : 0) - pin.lift) * (1 - Math.exp(-dt * 8)); });
    draw();
    requestAnimationFrame(frame);
  }
  function play() {
    const should = onScreen && !document.hidden && !reducedMotion;
    if (should && !running) { last = performance.now(); requestAnimationFrame(frame); }
    running = should;
  }

  function select(i) {
    if (view) from = { ...view };
    travelled = 0;
    clock = Math.max(clock, PINS + pins.length * GAP + 1);
    active = i;
    if (reducedMotion) {
      travelled = 1;
      pins.forEach((pin, k) => { pin.lift = k === i ? 1 : 0; });
      draw();
    }
  }

  // Drag to turn the map; tap a pin to visit it, or the ground to step back.
  let moved = false;
  stage.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    held = { id: event.pointerId, x: event.clientX, yaw, lastX: event.clientX, at: event.timeStamp };
    moved = false;
    spin = 0;
  });
  stage.addEventListener('pointermove', (event) => {
    if (!held || event.pointerId !== held.id) return;
    const dx = event.clientX - held.x;
    if (!moved && Math.abs(dx) > 7) { moved = true; stage.setPointerCapture(event.pointerId); stage.classList.add('is-held'); }
    if (!moved) return;
    const turnTo = Math.max(-0.6, Math.min(0.6, held.yaw - dx * 0.006));
    spin = ((turnTo - yaw) / Math.max(1, event.timeStamp - held.at)) * 1000;
    yaw = turnTo;
    held.at = event.timeStamp;
    if (reducedMotion) draw();
  });
  const drop = () => {
    if (!held) return;
    held = null;
    spin = moved ? Math.max(-3, Math.min(3, spin)) : 0;
    stage.classList.remove('is-held');
    setTimeout(() => { moved = false; }, 0);
  };
  stage.addEventListener('pointerup', drop);
  stage.addEventListener('pointercancel', drop);
  stage.addEventListener('click', (event) => {
    if (moved) { event.stopPropagation(); return; }
    if (event.target !== canvas) return;
    const area = stage.getBoundingClientRect();
    let best = -1;
    let near = 34;
    spots.forEach((s, i) => {
      const far = Math.hypot(event.clientX - area.left - s.x, event.clientY - area.top - s.y - 26);
      if (far < near) { near = far; best = i; }
    });
    onSelect(best);
  }, true);

  stage.prepend(canvas);
  fit();
  new ResizeObserver(fit).observe(stage);
  new IntersectionObserver((entries) => { onScreen = entries[entries.length - 1].isIntersecting; play(); }, { threshold: 0.25 }).observe(stage);
  document.addEventListener('visibilitychange', play);
  return { select };
}
