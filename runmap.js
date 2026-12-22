/* The run map: Goa in 3D. Each district is a slab of black iron with molten metal
   in the gaps, carrying the state's real hills; the sea rolls in along the coast;
   the FORGED F stands wherever a run has happened, and a fireball runs the season
   from pin to pin. Loaded by main.js when the map is near the screen. Without
   WebGL the list of runs beside it says the same thing on its own. */
import * as THREE from './assets/vendor/three.module.min.js';

const K = 60; // scene units per degree of latitude
const SQUEEZE = Math.cos((15.4 * Math.PI) / 180); // a degree of longitude is a little shorter
const X = (lon) => (lon - 73.85) * K * SQUEEZE;
const Z = (lat) => (15.5 - lat) * K;

const clamp = (v) => Math.max(0, Math.min(1, v));
const smooth = (v) => { const t = clamp(v); return t * t * (3 - 2 * t); };
const settle = (v) => 1 - (1 - clamp(v)) ** 4;

// goa-fields.webp holds three grey maps, one above the other: how high the land
// is, how far each spot is from its district's edge, and how far out to sea.
const FIELD = { west: 73.35, east: 74.36, south: 14.7, north: 15.9 };
async function loadFields() {
  const img = new Image();
  img.src = 'assets/map/goa-fields.webp';
  await img.decode();
  const w = img.naturalWidth;
  const h = img.naturalHeight / 3;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h * 3;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0);
  const raw = g.getImageData(0, 0, w, h * 3).data;
  const data = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) for (let k = 0; k < 3; k++) data[i * 4 + k] = raw[(i + k * w * h) * 4];
  const texture = new THREE.DataTexture(data, w, h);
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  const read = (x, y, k) => data[(Math.max(0, Math.min(h - 1, y)) * w + Math.max(0, Math.min(w - 1, x))) * 4 + k] / 255;
  const at = (lon, lat, k) => {
    const x = ((lon - FIELD.west) / (FIELD.east - FIELD.west)) * w - 0.5;
    const y = ((FIELD.north - lat) / (FIELD.north - FIELD.south)) * h - 0.5;
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = x - x0;
    const fy = y - y0;
    return (read(x0, y0, k) * (1 - fx) + read(x0 + 1, y0, k) * fx) * (1 - fy) + (read(x0, y0 + 1, k) * (1 - fx) + read(x0 + 1, y0 + 1, k) * fx) * fy;
  };
  // Hills stand much taller than life, or a whole state would look flat; they
  // ease down to the slab at each district's edge.
  const hill = (lon, lat) => 0.012 + 3.4 * at(lon, lat, 0) ** 1.25 * smooth(at(lon, lat, 1) / 0.42);
  return { texture, at, hill };
}

const WHERE = `
  vec2 fieldUv(vec2 p) {
    float lon = p.x / ${(K * SQUEEZE).toFixed(5)} + 73.85;
    float lat = 15.5 - p.y / ${K.toFixed(1)};
    return vec2((lon - ${FIELD.west}) / ${(FIELD.east - FIELD.west).toFixed(4)}, (${FIELD.north.toFixed(1)} - lat) / ${(FIELD.north - FIELD.south).toFixed(4)});
  }`;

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

export async function startRunMap({ stage, runs, labels, onSelect, onTour, reducedMotion = false }) {
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  } catch (error) {
    return null;
  }
  const [goa, fShapes, field] = await Promise.all([
    fetch('assets/map/goa.json').then((r) => r.json()), letterF(), loadFields(),
  ]);
  const canvas = renderer.domElement;
  canvas.className = 'runmap__canvas';
  canvas.setAttribute('aria-hidden', 'true');
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setClearColor(0x000000, 0);
  const small = innerWidth < 700;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, 1, 0.5, 400);
  scene.add(new THREE.HemisphereLight(0xfff1e0, 0x5a1c08, 1.1));
  const sun = new THREE.DirectionalLight(0xffe2b8, 3.4); // low in the west, so hills cast a dark side
  sun.position.set(-24, 15, 5);
  scene.add(sun);

  const shared = {
    uField: { value: field.texture }, uTime: { value: 0 }, uShow: { value: 0 },
    uHit: { value: new THREE.Vector2() }, uHitAge: { value: 9 }, uFade: { value: 1 },
  };

  // Districts: black iron on top, glowing sides, set a little apart.
  const iron = new THREE.MeshStandardMaterial({ color: 0x241816, metalness: 0.2, roughness: 0.7 });
  const side = new THREE.MeshStandardMaterial({ color: 0x4a1008, metalness: 0.2, roughness: 0.5, emissive: 0xc22a08, emissiveIntensity: 0.55 });
  const molten = new THREE.MeshBasicMaterial({ color: 0xffb02e });
  const plates = goa.plates.map((flat) => {
    const pts = [];
    for (let i = 0; i < flat.length; i += 2) pts.push(new THREE.Vector2(X(73 + flat[i] / 1e4), -Z(14 + flat[i + 1] / 1e4)));
    const shape = new THREE.Shape(pts);
    const group = new THREE.Group();
    const slab = new THREE.ExtrudeGeometry(shape, { depth: 0.75, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.04, bevelOffset: -0.075, bevelSegments: 1 });
    slab.rotateX(-Math.PI / 2);
    slab.translate(0, -0.8, 0);
    group.add(new THREE.Mesh(slab, [iron, side]));
    const bed = new THREE.ShapeGeometry(shape);
    bed.rotateX(-Math.PI / 2);
    bed.translate(0, -0.3, 0);
    group.add(new THREE.Mesh(bed, molten));
    slab.computeBoundingBox();
    const middle = slab.boundingBox.getCenter(new THREE.Vector3());
    group.userData.wait = Math.hypot(middle.x + 5, middle.z + 3) * 0.022;
    scene.add(group);
    return group;
  });

  // The hills: a fine mesh over the slabs, marked with height lines like a run map.
  const land = (() => {
    const [w0, e0, s0, n0] = [73.665, 74.345, 14.745, 15.81];
    const cols = small ? 190 : 330;
    const rows = Math.round((cols * (n0 - s0)) / ((e0 - w0) * SQUEEZE));
    const pos = new Float32Array((cols + 1) * (rows + 1) * 3);
    const inside = new Uint8Array((cols + 1) * (rows + 1));
    for (let r = 0, n = 0; r <= rows; r++) {
      const lat = n0 - ((n0 - s0) * r) / rows;
      for (let q = 0; q <= cols; q++, n++) {
        const lon = w0 + ((e0 - w0) * q) / cols;
        inside[n] = field.at(lon, lat, 1) > 0.01 ? 1 : 0;
        pos[n * 3] = X(lon);
        pos[n * 3 + 1] = field.hill(lon, lat);
        pos[n * 3 + 2] = Z(lat);
      }
    }
    const index = [];
    for (let r = 0; r < rows; r++) {
      for (let q = 0; q < cols; q++) {
        const a = r * (cols + 1) + q;
        const b = a + cols + 1;
        if (inside[a] || inside[a + 1] || inside[b] || inside[b + 1]) index.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setIndex(index);
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.15, roughness: 0.78 });
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, shared);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vLand;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLand = position;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          varying vec3 vLand; uniform sampler2D uField; uniform float uTime; uniform vec2 uHit; uniform float uHitAge;${WHERE}`)
        .replace('#include <color_fragment>', `#include <color_fragment>
          if (texture2D(uField, fieldUv(vLand.xz)).g < 0.045) discard;
          diffuseColor.rgb = mix(vec3(.020, .010, .008), vec3(.17, .075, .042), smoothstep(0., 2.1, vLand.y));`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          float level = vLand.y / .16;
          float wide = fwidth(level);
          float line = (1. - smoothstep(.5, 1.5, abs(fract(level - .5) - .5) / max(wide, 1e-4))) * (1. - smoothstep(.28, .75, wide));
          float ring = distance(vLand.xz, uHit) - uHitAge * 7.;
          float heat = exp(-ring * ring * .55) * exp(-uHitAge * .9);
          totalEmissiveRadiance += mix(vec3(.5, .085, .015), vec3(1., .36, .05), smoothstep(.2, 2.2, vLand.y)) * line * (.38 + heat * 3.);
          totalEmissiveRadiance += vec3(.5, .1, .01) * heat * .35;`);
    };
    const mesh = new THREE.Mesh(geo, mat);
    scene.add(mesh);
    return mesh;
  })();

  // The Arabian Sea: slow swell, with foam lines rolling in to the beaches.
  const sea = new THREE.Mesh(new THREE.PlaneGeometry(260, 260).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
    uniforms: shared,
    transparent: true,
    depthWrite: false,
    vertexShader: 'varying vec2 vAt; void main() { vec4 p = modelMatrix * vec4(position, 1.); vAt = p.xz; gl_Position = projectionMatrix * viewMatrix * p; }',
    fragmentShader: `varying vec2 vAt; uniform sampler2D uField; uniform float uTime; uniform float uShow; uniform float uFade;${WHERE}
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
        return mix(mix(hash(i), hash(i + vec2(1., 0.)), f.x), mix(hash(i + vec2(0., 1.)), hash(i + vec2(1., 1.)), f.x), f.y);
      }
      void main() {
        float c = texture2D(uField, clamp(fieldUv(vAt), vec2(.001), vec2(.999))).b;
        float shore = max(0., (c - .118) / .882) * 7.5; // scene units from the beach
        float n = noise(vAt * .8 + uTime * .12);
        float swell = noise(vec2(vAt.x * .9 + uTime * .35, vAt.y * .35)) * .7 + noise(vAt * 1.7 - uTime * .22) * .3;
        vec3 water = mix(vec3(.022, .19, .2), vec3(.004, .042, .062), smoothstep(0., 3.6, shore));
        water += vec3(.05, .16, .17) * smoothstep(.55, .95, swell) * .4;
        float roll = shore * 2.1 + uTime * .55 + n * 1.5;
        float crest = smoothstep(.86, .99, sin(roll * 3.14159) * .5 + .5);
        water += vec3(.85, .8, .7) * crest * exp(-shore * 1.5) * (.35 + .65 * n) * .85;
        water += vec3(.9, .85, .75) * (1. - smoothstep(.0, .16, shore)) * (.35 + .3 * n);
        water = mix(vec3(.62, .37, .17), water, smoothstep(.02, .09, shore)); // sand above the waterline
        water = mix(vec3(.85, .3, .025), water, smoothstep(0., 1., gl_FragCoord.x / uFade)); // warm up towards the page's yellow
        gl_FragColor = vec4(water, smoothstep(.05, .11, c) * uShow);
        #include <colorspace_fragment>
      }`,
  }));
  sea.position.y = -0.5;
  sea.renderOrder = -1;
  scene.add(sea);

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
    const halo = new THREE.Mesh(ring, new THREE.MeshBasicMaterial({ color: 0xffc53a, transparent: true, depthWrite: false, depthTest: false }));
    halo.position.y = 0.05;
    group.add(halo, body);
    group.position.set(X(run.lon), 0, Z(run.lat));
    scene.add(group);
    const [dx, dy] = run.offset;
    return { group, body, halo, face, lift: 0, ground: field.hill(run.lon, run.lat), dx, dy, side: Math.sign(dx) || 1, ox: dx, oy: dy };
  });

  // The order we ran them in: an arc of heat from each pin to the next.
  const arcs = pins.slice(1).map((pin, i) => {
    const a = pins[i].group.position.clone().setY(pins[i].ground + 0.1);
    const b = pin.group.position.clone().setY(pin.ground + 0.1);
    const mid = a.clone().lerp(b, 0.5);
    mid.y += 0.9 + a.distanceTo(b) * 0.36;
    const curve = new THREE.QuadraticBezierCurve3(a, mid, b);
    const geo = new THREE.TubeGeometry(curve, 56, 0.045, 6);
    scene.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xffa026 })));
    return { curve, geo, total: geo.index.count, poured: 0 };
  });

  // The runner: a fireball with a tail.
  const glow = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grad.addColorStop(0, 'rgba(255,250,225,1)');
    grad.addColorStop(0.22, 'rgba(255,205,90,.95)');
    grad.addColorStop(0.5, 'rgba(255,110,25,.45)');
    grad.addColorStop(1, 'rgba(230,50,10,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(c);
  })();
  const fire = Array.from({ length: 7 }, (_, i) => {
    const flame = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, transparent: true, depthWrite: false, opacity: 1 - i * 0.13 }));
    flame.visible = false;
    scene.add(flame);
    return flame;
  });

  // Lines from each pin to its label, drawn over the map.
  const SVG = 'http://www.w3.org/2000/svg';
  const wires = document.createElementNS(SVG, 'svg');
  wires.setAttribute('class', 'runmap__wires');
  wires.setAttribute('aria-hidden', 'true');
  const wire = pins.map(() => wires.appendChild(document.createElementNS(SVG, 'line')));

  // Names to find your way by.
  const names = [['Panjim', 15.4989, 73.8278], ['Mapusa', 15.6015, 73.814], ['Vasco', 15.392, 73.822], ['Arabian Sea', 15.478, 73.722, 'sea']].map(([text, lat, lon, kind]) => {
    const el = document.createElement('span');
    el.className = `runmap__place${kind ? ` runmap__place--${kind}` : ''}`;
    el.setAttribute('aria-hidden', 'true');
    el.textContent = text;
    return { el, at: new THREE.Vector3(X(lon), kind ? -0.4 : field.hill(lon, lat) + 0.1, Z(lat)) };
  });

  // Camera poses: a spot on the ground, a distance, and how steeply to look down.
  const box = new THREE.Box3().setFromPoints(pins.map((p) => p.group.position));
  const centre = box.getCenter(new THREE.Vector3());
  const spread = box.getSize(new THREE.Vector3());
  const slope = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  let w = 1;
  let h = 1;
  const reach = (wide, deep) => Math.max(wide / 2 / (slope * camera.aspect), deep / 2 / slope);
  const poses = {
    all: () => ({ x: 6.5, z: 13, dist: reach(48, 62), tilt: 1.12 }),
    runs: () => ({ x: centre.x - (w < 600 ? 0.3 : 0.8), z: centre.z - 0.5, dist: reach(spread.x + (w < 600 ? 5.2 : 9.5), spread.z + 5.2), tilt: 0.86 }),
    one: (i) => {
      const dist = reach(w < 600 ? 5.6 : 8, 7);
      // Leave room on one side for the poster.
      const shift = pins[i].side * slope * camera.aspect * dist * (w < 600 ? 0.44 : 0.12);
      return { x: pins[i].group.position.x + shift, z: pins[i].group.position.z - 0.7, dist, tilt: 0.62 };
    },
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
  let tour = null; // { i, going, t }
  let toured = reducedMotion;

  const FLY = 1.3; // the plates land, then the camera comes in
  const PINS = 3; // the pins drop from here, one after another
  const GAP = 0.38;
  const READY = PINS + pins.length * GAP + 0.6;
  const STAY = 1.9;
  const GO = 1.5;

  function place() {
    const home = active < 0 ? poses.runs() : poses.one(active);
    if (clock < FLY + 1.9) view = mix(poses.all(), home, smooth((clock - FLY) / 1.9));
    else if (travelled < 1 && from) {
      const t = smooth(travelled);
      view = mix(from, home, t);
      // Long hops pull back a little on the way.
      view.dist *= 1 + Math.sin(t * Math.PI) * Math.min(0.55, Math.hypot(from.x - home.x, from.z - home.z) * 0.06);
    } else view = home;
    const turn = yaw + (reducedMotion ? 0 : Math.sin(time * 0.35) * 0.05) + (1 - smooth((clock - FLY) / 1.9)) * -0.35;
    const flat = Math.cos(view.tilt) * view.dist;
    camera.position.set(view.x + Math.sin(turn) * flat, Math.sin(view.tilt) * view.dist, view.z + Math.cos(turn) * flat);
    camera.lookAt(view.x, 0.5, view.z);
    camera.updateMatrixWorld();
  }

  const spot = new THREE.Vector3();
  const toScreen = (v) => { v.project(camera); return { x: (v.x * 0.5 + 0.5) * w, y: (0.5 - v.y * 0.5) * h }; };
  const spots = pins.map(() => ({ x: 0, y: 0 }));
  function draw(ease = 1) {
    plates.forEach((plate) => {
      const t = settle((clock - plate.userData.wait) / 0.9);
      plate.position.y = (1 - t) * -14;
      plate.visible = t > 0;
    });
    const grow = smooth((clock - 1.55) / 1.4); // then the hills push up
    land.visible = grow > 0;
    land.scale.y = Math.max(0.001, grow);
    shared.uShow.value = smooth((clock - 0.5) / 1.2);
    shared.uTime.value = time;
    place();

    const phone = w < 600;
    pins.forEach((pin, i) => {
      const t = clamp((clock - PINS - i * GAP) / 0.5);
      const fall = t < 0.7 ? 1 - (t / 0.7) ** 2 : Math.sin(((t - 0.7) / 0.3) * Math.PI) * 0.06;
      pin.group.visible = t > 0;
      pin.group.position.y = pin.ground * grow + fall * 9;
      // Pins keep their size on screen, so they read as pins at any zoom.
      const size = camera.position.distanceTo(pin.group.position) * (phone ? 0.046 : 0.04) * (1 + pin.lift * 0.45);
      pin.group.scale.setScalar(size);
      pin.body.rotation.y = Math.atan2(camera.position.x - pin.group.position.x, camera.position.z - pin.group.position.z)
        + (reducedMotion ? 0 : Math.sin(time * 1.1 + i * 1.3) * 0.28 + (1 - t) * 5);
      pin.body.rotation.x = -view.tilt * 0.62; // lean back to face the camera
      const pulse = reducedMotion ? 0.3 : (time * 0.55 + i * 0.21) % 1;
      pin.halo.scale.setScalar(0.6 + pulse * 1.9);
      pin.halo.material.opacity = t < 0.7 ? 0 : (1 - pulse) * 0.9;
      pin.face.emissiveIntensity = 0.55 + pin.lift * 0.2 + (t > 0.6 && t < 1 ? 1 : 0);

      const s = toScreen(spot.set(pin.group.position.x, pin.group.position.y + size * 1.05, pin.group.position.z - size * 0.5));
      spots[i] = s;
      const label = labels[i];
      const on = i === active;
      const reachX = on ? pin.side * (phone ? 34 : 54) : pin.dx * (phone ? 0.5 : 1);
      const reachY = on ? 0 : pin.dy * (phone ? 0.62 : 1);
      pin.ox += (reachX - pin.ox) * ease;
      pin.oy += (reachY - pin.oy) * ease;
      let y = s.y + pin.oy;
      if (on) {
        const half = label.firstElementChild.offsetHeight / 2;
        y = Math.max(h * 0.07 + half, Math.min(h * 0.94 - half, y));
      }
      // Keep the card inside the frame.
      const wide = label.firstElementChild.offsetWidth + 6;
      const x = pin.side < 0 ? Math.max(wide, s.x + pin.ox) : Math.min(w - wide, s.x + pin.ox);
      label.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
      label.classList.toggle('is-in', t >= 0.7);
      const l = wire[i];
      l.setAttribute('x1', s.x.toFixed(1));
      l.setAttribute('y1', s.y.toFixed(1));
      l.setAttribute('x2', x.toFixed(1));
      l.setAttribute('y2', y.toFixed(1));
      l.style.opacity = t >= 0.7 && (active < 0 ? !tour : on && !(tour && tour.going)) ? 1 : 0;
    });
    names.forEach(({ el, at }) => {
      const s = toScreen(spot.copy(at));
      el.style.transform = `translate(${s.x.toFixed(1)}px, ${s.y.toFixed(1)}px) translate(-50%, -50%)`;
      // Keep names clear of the edges and of the pins.
      const half = (el.wide ||= el.offsetWidth) / 2 + 8;
      const clear = s.x > half && s.x < w - half && s.y > h * 0.14 && s.y < h * 0.84 && !spots.some((p) => Math.abs(p.x - s.x) < half + 18 && Math.abs(p.y - s.y) < 34);
      el.classList.toggle('is-in', clock > PINS && clear);
    });

    arcs.forEach((arc, i) => {
      if (!tour) arc.poured = Math.max(arc.poured, smooth((clock - PINS - (i + 0.35) * GAP) / 0.45));
      arc.geo.setDrawRange(0, Math.floor((arc.total * arc.poured) / 6) * 6);
    });
    const leg = tour && tour.going && tour.i > 0 ? arcs[tour.i - 1] : null;
    fire.forEach((flame, i) => {
      const t = leg ? smooth(tour.t / GO) - i * 0.022 : -1;
      flame.visible = t > 0;
      if (t <= 0) return;
      leg.curve.getPoint(t, flame.position);
      flame.scale.setScalar(view.dist * (0.062 - i * 0.0065) * (1 + Math.sin(time * 21 + i) * 0.07));
    });
    molten.color.setRGB(1, 0.44 + Math.sin(time * 1.4) * 0.06, 0.035);
    renderer.render(scene, camera);
  }

  function fit() {
    w = stage.clientWidth;
    h = stage.clientHeight;
    if (!w || !h) return;
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.75));
    renderer.setSize(w, h, false);
    // Leave the outermost rows empty, so no hairline shows where the page fades the map out.
    const rim = innerWidth > 860 ? 3 : 0;
    renderer.setScissor(rim, 3, w - rim * 2, h - 6);
    renderer.setScissorTest(true);
    shared.uFade.value = innerWidth > 860 ? canvas.width * 0.24 : 1;
    wires.setAttribute('viewBox', `0 0 ${w} ${h}`);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    draw();
  }

  /* The tour: the fireball runs the season in order and each poster comes up as it lands. */
  function head(i) {
    from = { ...view };
    travelled = 0;
    active = i;
  }
  function hit(i) {
    shared.uHit.value.set(pins[i].group.position.x, pins[i].group.position.z);
    shared.uHitAge.value = 0;
  }
  function startTour() {
    if (reducedMotion) return;
    clock = Math.max(clock, READY);
    toured = true;
    arcs.forEach((arc) => { arc.poured = 0; });
    tour = { i: 0, going: true, t: 0 };
    head(0);
    onTour(-1, true);
  }
  function endTour() {
    if (!tour) return;
    tour = null;
    arcs.forEach((arc) => { arc.poured = 1; });
  }
  function stepTour(dt) {
    if (!tour) return;
    tour.t += dt;
    if (tour.going) {
      if (tour.i > 0) arcs[tour.i - 1].poured = smooth(tour.t / GO);
      if (tour.t < GO) return;
      tour.going = false;
      tour.t = 0;
      hit(tour.i);
      onTour(tour.i, true);
    } else if (tour.t >= STAY) {
      if (tour.i === pins.length - 1) {
        endTour();
        head(-1);
        onTour(-1, false);
        return;
      }
      tour.i += 1;
      tour.going = true;
      tour.t = 0;
      head(tour.i);
      onTour(-1, true);
    }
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
    shared.uHitAge.value += dt;
    travelled = Math.min(1, travelled + dt / (tour ? GO : 1));
    if (!toured && clock > READY + 1.8 && !held) startTour();
    stepTour(dt);
    if (!held) {
      yaw += spin * dt;
      spin *= Math.exp(-dt * 4);
      yaw *= Math.exp(-dt * 0.9); // north drifts back to the top
    }
    pins.forEach((pin, i) => { pin.lift += ((i === active ? 1 : 0) - pin.lift) * (1 - Math.exp(-dt * 8)); });
    draw(1 - Math.exp(-dt * 9));
    requestAnimationFrame(frame);
  }
  function play() {
    const should = onScreen && !document.hidden && !reducedMotion && !document.documentElement.classList.contains('has-lightbox');
    if (should && !running) { last = performance.now(); requestAnimationFrame(frame); }
    running = should;
  }

  function select(i) {
    toured = true;
    endTour();
    clock = Math.max(clock, READY);
    if (!view) place();
    head(i);
    if (i >= 0) hit(i);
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
    held = { id: event.pointerId, x: event.clientX, yaw, at: event.timeStamp };
    moved = false;
    spin = 0;
  });
  stage.addEventListener('pointermove', (event) => {
    if (!held || event.pointerId !== held.id) return;
    const dx = event.clientX - held.x;
    if (!moved && Math.abs(dx) > 7) { moved = true; toured = true; stage.setPointerCapture(event.pointerId); stage.classList.add('is-held'); }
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
    if (moved) { event.stopPropagation(); event.preventDefault(); return; }
    if (event.target !== canvas) return;
    const area = stage.getBoundingClientRect();
    let best = -1;
    let near = 34;
    spots.forEach((s, i) => {
      const far = Math.hypot(event.clientX - area.left - s.x, event.clientY - area.top - s.y);
      if (far < near) { near = far; best = i; }
    });
    onSelect(best);
  }, true);

  stage.prepend(canvas, ...names.map((n) => n.el), wires);
  fit();
  new ResizeObserver(fit).observe(stage);
  new IntersectionObserver((entries) => { onScreen = entries[entries.length - 1].isIntersecting; play(); }, { threshold: 0.25 }).observe(stage);
  document.addEventListener('visibilitychange', play);
  new MutationObserver(play).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  return { select, startTour };
}
