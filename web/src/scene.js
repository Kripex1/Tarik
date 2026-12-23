// Three.js scene: a shader background, and a ring of glass tiles around the composer.
// Each tile becomes the thumbnail of a video you add. The ring spins faster while
// downloading and folds into one stack when the batch is packed.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import * as shaders from './shaders.js';

const TILES = 12;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const PIXELS = {
  play: ['11000000', '11110000', '11111100', '11111111', '11111111', '11111100', '11110000', '11000000'],
  note: ['00111111', '00111111', '00100001', '00100001', '00100001', '01100011', '11100111', '11000110'],
  down: ['00111100', '00111100', '00111100', '11111111', '01111110', '00111100', '00011000', '00000000'],
};

function pixelTexture(rows) {
  const c = document.createElement('canvas'); c.width = 32; c.height = 18;
  const g = c.getContext('2d'); g.fillStyle = '#e2faff';
  rows.forEach((r, y) => [...r].forEach((v, x) => v === '1' && g.fillRect(12 + x, 5 + y, 1, 1)));
  const t = new THREE.CanvasTexture(c);
  t.magFilter = THREE.NearestFilter; t.colorSpace = THREE.SRGBColorSpace; return t;
}

// A dark studio with a few coloured softboxes, so the glass picks up sharp highlights.
function studio() {
  const s = new THREE.Scene(); s.background = new THREE.Color('#05090e');
  const box = (color, power, x, y, z, w, h) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), side: THREE.DoubleSide }));
    m.position.set(x, y, z); m.lookAt(0, 0, 0); s.add(m);
  };
  box('#d8f3ff', 9, -5, 6, 4, 7, 1.2); box('#79c1e8', 6, 7, 2, 3, 1, 8); box('#ff9a6b', 6, -7, -3, 4, 1.2, 6);
  box('#8f7bff', 5, 3, -7, 3, 8, 1); box('#ffffff', 4, 1, 3, 9, 5, .5); box('#a2dcf6', 4, 0, 1, -8, 9, 2);
  return s;
}

export function createScene(host) {
  const idle = { setView() {}, setVideos() {}, setBusy() {}, pack() {} };
  let renderer;
  try { renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' }); }
  catch { return idle; } // the CSS gradient stays as the background
  renderer.autoClear = false;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  host.appendChild(renderer.domElement);

  // background
  const uniforms = { time: { value: 1 }, resolution: { value: new THREE.Vector2() } };
  const backs = Object.fromEntries(['home', 'features', 'guide'].map(k => [k, new THREE.ShaderMaterial({
    uniforms, vertexShader: 'void main(){gl_Position=vec4(position,1.);}', fragmentShader: shaders[k], depthTest: false, depthWrite: false,
  })]));
  const back = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), backs.home);
  back.frustumCulled = false;
  const backScene = new THREE.Scene(); backScene.add(back);

  // tiles
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, 1, .1, 100); camera.position.z = 14;
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(studio(), .02).texture; pmrem.dispose();
  const key = new THREE.DirectionalLight('#dff5ff', 1.2); key.position.set(-4, 6, 8); scene.add(key);
  const rim = new THREE.PointLight('#ff9a6b', 40); rim.position.set(6, -3, 3); scene.add(rim);

  const icons = Object.values(PIXELS).map(pixelTexture);
  const slab = new RoundedBoxGeometry(1.92, 1.14, .16, 4, .075);
  const face = new THREE.PlaneGeometry(1.72, .9675);
  const glass = new THREE.MeshPhysicalMaterial({
    color: '#9fcbe4', metalness: .9, roughness: .14, transparent: true, clearcoat: 1, clearcoatRoughness: .04,
    iridescence: 1, iridescenceIOR: 1.8, iridescenceThicknessRange: [180, 520],
  });
  const ring = new THREE.Group(); scene.add(ring);
  const tiles = Array.from({ length: TILES }, (_, i) => {
    const group = new THREE.Group();
    const picture = new THREE.Mesh(face, new THREE.MeshBasicMaterial({ map: icons[i % 3], transparent: true, toneMapped: false }));
    picture.position.z = .083;
    const rear = picture.clone(); rear.rotation.y = Math.PI; rear.position.z = -.083;
    const body = new THREE.Mesh(slab, glass.clone());
    group.add(body, rear, picture); ring.add(group);
    return { group, picture, body, i, video: null, flip: 0, tilt: Math.sin(i * 12.9) };
  });

  const loader = new THREE.TextureLoader(), cache = new Map();
  let view = 'home', rx = 6, ry = 2.6, spin = .35, speed = .1, busy = false, videos = false;
  let gather = 0, gatherTo = 0, shown = 1, count = TILES, tileSize = 1, raf = 0, last = 0, lost = false;
  const mouse = { x: 0, y: 0, sx: 0, sy: 0 };

  function setMap(tile, map) {
    const m = tile.picture.material; m.map = map; m.needsUpdate = true;
    tile.flip = reduced.matches ? 0 : 1; if (reduced.matches) draw(0);
  }
  function place() {
    const e = gather * gather * (3 - 2 * gather);
    for (const t of tiles) {
      const a = spin + t.i / count * Math.PI * 2, s = Math.sin(a), c = Math.cos(a);
      // Far tiles fade into the dark, which gives depth and keeps the headline readable.
      const near = .5 + .5 * c, light = (videos ? .16 : .3) + (videos ? .5 : .7) * near * near + e * .3;
      t.group.visible = t.i < count;
      t.picture.material.color.setScalar(light); t.body.material.envMapIntensity = light * 2; t.body.material.opacity = .35 + .4 * near;
      const bob = reduced.matches ? 0 : Math.sin(uniforms.time.value * .25 + t.i * 1.7) * .1;
      // The far half of the ring arcs above the headline, the near half passes under the composer.
      t.group.position.set(s * rx * (1 - e), (-c * ry + bob) * (1 - e) + (t.i - count / 2) * .05 * e, c * 2.4 * (1 - e) + (t.i - count / 2) * .2 * e);
      t.group.rotation.set(c * .28 * (1 - e) - e * .5, -s * .62 * (1 - e) + t.flip * Math.PI * 2 + e * Math.PI * 2, (t.tilt * .16 - s * c * .22) * (1 - e));
      t.group.scale.setScalar(shown * tileSize);
    }
    ring.rotation.set(mouse.sy * .06, mouse.sx * .1, 0);
  }
  function draw(dt) {
    if (lost) return;
    uniforms.time.value += dt * 3;
    const ease = r => 1 - Math.exp(-r * dt);
    speed += ((busy ? .75 : .1) - speed) * ease(1.5); spin += speed * dt;
    gather += (gatherTo - gather) * ease(3.2);
    const target = view === 'home' ? 1 : 0;
    shown = reduced.matches ? target : shown + (target - shown) * ease(6);
    mouse.sx += (mouse.x - mouse.sx) * ease(3); mouse.sy += (mouse.y - mouse.sy) * ease(3);
    for (const t of tiles) t.flip = t.flip < .001 ? 0 : t.flip * Math.exp(-4 * dt);
    place(); renderer.clear(); renderer.render(backScene, camera);
    if (shown > .01) renderer.render(scene, camera);
  }
  function loop(now) { raf = requestAnimationFrame(loop); draw(Math.min((now - last) / 1000, .05)); last = now; }
  function sync() {
    cancelAnimationFrame(raf); raf = 0;
    if (lost) return;
    if (reduced.matches || document.hidden) draw(0); else { last = performance.now(); raf = requestAnimationFrame(loop); }
  }
  function resize() {
    const w = host.clientWidth, h = host.clientHeight;
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75)); renderer.setSize(w, h, false);
    renderer.getDrawingBufferSize(uniforms.resolution.value);
    camera.aspect = w / h; camera.updateProjectionMatrix();
    const halfH = Math.tan(THREE.MathUtils.degToRad(16)) * 14, halfW = halfH * camera.aspect;
    rx = Math.min(Math.max(halfW * .84, 1.9), 8.2); ry = halfH * (w < 700 ? .74 : .72);
    count = w < 700 ? 8 : TILES; tileSize = w < 700 ? .74 : 1;
    if (reduced.matches) draw(0);
  }
  addEventListener('resize', resize);
  addEventListener('pointermove', e => { mouse.x = e.clientX / innerWidth * 2 - 1; mouse.y = e.clientY / innerHeight * 2 - 1; }, { passive: true });
  document.addEventListener('visibilitychange', sync); reduced.addEventListener('change', sync);
  renderer.domElement.addEventListener('webglcontextlost', e => { e.preventDefault(); lost = true; cancelAnimationFrame(raf); });
  renderer.domElement.addEventListener('webglcontextrestored', () => { lost = false; resize(); sync(); });
  resize(); sync();

  return {
    setView(name) { view = name; back.material = backs[name]; uniforms.time.value = 1; if (reduced.matches) draw(0); },
    setVideos(ids) {
      videos = ids.length > 0;
      tiles.forEach((t, i) => {
        const id = ids.length ? ids[i % ids.length] : null;
        if (id === t.video) return;
        t.video = id;
        if (!id) return setMap(t, icons[i % 3]);
        if (!cache.has(id)) cache.set(id, loader.loadAsync('/api/thumb/' + id).then(x => { x.colorSpace = THREE.SRGBColorSpace; return x; }).catch(() => null));
        cache.get(id).then(map => { if (map && t.video === id) setMap(t, map); });
      });
      if (!ids.length) { cache.forEach(p => p.then(m => m?.dispose())); cache.clear(); }
      if (reduced.matches) draw(0);
    },
    setBusy(on) { busy = on; },
    pack() { if (reduced.matches) return; gatherTo = 1; setTimeout(() => { gatherTo = 0; }, 2200); },
  };
}
