// The scenes of the photo tasks, as code for a page with three.js. Millimetres, z up, the same places as in the task.

const COMMON = `
import * as THREE from 'three';
import { RoundedBoxGeometry } from '/examples/jsm/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from '/examples/jsm/environments/RoomEnvironment.js';
let seed = 7;
const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(1200, 900);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.append(renderer.domElement);
const scene = new THREE.Scene();
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.45;
const canvas = (w, h, draw) => { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; };
const speckle = (base, spread, count) => canvas(1024, 1024, (g, w, h) => { g.fillStyle = base; g.fillRect(0, 0, w, h); for (let i = 0; i < count; i++) { const v = rand(); g.fillStyle = v > 0.5 ? 'rgba(255,255,255,' + spread * rand() + ')' : 'rgba(0,0,0,' + spread * rand() + ')'; const r = 1 + 7 * rand() * rand(); g.beginPath(); g.arc(rand() * w, rand() * h, r, 0, 7); g.fill(); } });
const wood = () => canvas(2048, 1024, (g, w, h) => { g.fillStyle = '#a9764a'; g.fillRect(0, 0, w, h); for (let i = 0; i < 420; i++) { const y = rand() * h; g.strokeStyle = 'rgba(' + (60 + 60 * rand()) + ',35,15,' + 0.16 * rand() + ')'; g.lineWidth = 1 + 5 * rand(); g.beginPath(); g.moveTo(0, y); for (let x = 0; x <= w; x += 64) g.lineTo(x, y + 9 * Math.sin(x / 260 + y / 70) + 3 * rand()); g.stroke(); } });
const mesh = (geo, mat, at = [0, 0, 0]) => { const m = new THREE.Mesh(geo, mat); m.position.set(...at); m.castShadow = m.receiveShadow = true; scene.add(m); return m; };
const mat = (color, roughness = 0.6, metalness = 0, map = null) => new THREE.MeshStandardMaterial({ color, roughness, metalness, map });
const sun = (at, power, size) => { const l = new THREE.DirectionalLight(0xfff1dd, power); l.position.set(...at); l.castShadow = true; l.shadow.mapSize.set(2048, 2048); l.shadow.radius = 6; l.shadow.normalBias = 0.6; Object.assign(l.shadow.camera, { left: -size, right: size, top: size, bottom: -size, near: 10, far: 3000 }); scene.add(l); };
const shoot = (from, to, fov, roll = 0) => { const c = new THREE.PerspectiveCamera(fov, 4 / 3, 5, 8000); c.up.set(0, Math.sin(roll), Math.cos(roll)); c.position.set(...from); c.lookAt(...to); renderer.render(scene, c); };
const tube = (points, r, m) => mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p))), 80, r, 16), m);
`;

export const SCENES: Record<string, string> = {
  // A pipe of 32 mm, 16 mm from the wall. The pipe ends where the wall ends, so the gap can be read there.
  'photo-pipe': `${COMMON}
const plaster = speckle('#d9d4c8', 0.10, 9000); plaster.repeat.set(6, 4);
const wall = mesh(new THREE.PlaneGeometry(1600, 1200), mat('#ffffff', 0.95, 0, plaster), [-800, 0, 0]); wall.rotation.x = Math.PI / 2;
const endMap = plaster.clone(); endMap.repeat.set(0.5, 4);
const end = mesh(new THREE.PlaneGeometry(1200, 130), mat('#e9e4d8', 0.95, 0, plaster), [0, 65, 0]); end.rotation.set(0, Math.PI / 2, 0); end.geometry.attributes.uv.needsUpdate = true;
mesh(new THREE.BoxGeometry(1700, 126, 1300), mat('#888888'), [-852, 66, 0]);
scene.background = new THREE.Color('#5d5a55');
const door = mesh(new THREE.BoxGeometry(20, 900, 1800), mat('#6b7a83', 0.7), [-500, 640, 0]);
const back = speckle('#8f8a82', 0.12, 7000);
mesh(new THREE.BoxGeometry(60, 3000, 3000), mat('#ffffff', 1, 0, back), [-1630, -1400, 0]);
const copper = mat('#c98a5e', 0.34, 0.85);
const shape = new THREE.Shape(); shape.absarc(0, 0, 16, 0, Math.PI * 2); const hole = new THREE.Path(); hole.absarc(0, 0, 14.4, 0, Math.PI * 2, true); shape.holes.push(hole);
const pipe = mesh(new THREE.ExtrudeGeometry(shape, { depth: 1600, bevelEnabled: false, curveSegments: 64 }), copper);
pipe.rotation.set(0, -Math.PI / 2, 0); pipe.position.set(0, -32, 40);
const inside = mesh(new THREE.CircleGeometry(14.4, 48), new THREE.MeshBasicMaterial({ color: '#0c0806' }), [-320, -32, 40]); inside.rotation.y = Math.PI / 2;
const box = mesh(new THREE.BoxGeometry(70, 26, 70), mat('#e9e9e4', 0.5), [-420, -13, 190]);
mesh(new THREE.BoxGeometry(34, 4, 34), mat('#f7f7f2', 0.35), [-420, -28, 190]);
sun([900, -1000, 1300], 2.6, 1500);
shoot([520, -190, 150], [-10, -22, 48], 19, 0.03);
`,
  // A charger of 120 x 60 x 36 mm with a cable at each end, on a wooden desk.
  'photo-charger': `${COMMON}
const top = wood(); 
mesh(new THREE.BoxGeometry(1600, 1000, 30), mat('#ffffff', 0.55, 0, top), [0, 200, -15]);
const plastic = mat('#1d1e21', 0.42);
mesh(new RoundedBoxGeometry(120, 60, 36, 6, 6), plastic, [0, 0, 18]);
const label = canvas(512, 256, (g) => { g.fillStyle = '#26272b'; g.fillRect(0, 0, 512, 256); g.fillStyle = '#b9bcc2'; g.font = '600 30px Helvetica'; g.fillText('AC ADAPTER', 30, 60); g.font = '20px Helvetica'; g.fillText('INPUT  100-240V ~ 50/60Hz', 30, 110); g.fillText('OUTPUT  20V  4.5A  90W', 30, 145); g.strokeStyle = '#b9bcc2'; g.lineWidth = 3; g.strokeRect(400, 160, 60, 60); });
const sticker = mesh(new THREE.PlaneGeometry(80, 40), mat('#ffffff', 0.5, 0, label), [0, 0, 36.1]); sticker.castShadow = false;
const cable = mat('#16171a', 0.6);
const relief = (x) => { const m = mesh(new THREE.CylinderGeometry(3.4, 5, 16, 24), cable, [x, 0, 16]); m.rotation.z = x > 0 ? -Math.PI / 2 : Math.PI / 2; };
relief(66); relief(-66);
tube([[70, 0, 16], [92, 2, 12], [125, 18, 3], [170, 60, 3], [190, 130, 3], [130, 190, 3], [40, 210, 3], [-60, 260, 3]], 2.6, cable);
tube([[-70, 0, 16], [-92, -2, 12], [-125, 6, 3.4], [-180, 50, 3.4], [-260, 60, 3.4], [-400, 20, 3.4]], 3.2, cable);
sun([-420, -260, 720], 2.9, 420);
shoot([150, -330, 260], [2, 22, 8], 34, 0);
`,
};
