const st = document.getElementById("st-status");

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xffffff);

const cam = new THREE.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 0.1, 100);
cam.position.set(4.5, 2.2, 5.2);

const ren = new THREE.WebGLRenderer({ antialias: true });
ren.setSize(window.innerWidth, window.innerHeight);
ren.setPixelRatio(Math.min(window.devicePixelRatio, 2));
ren.toneMapping = THREE.ACESFilmicToneMapping;
document.getElementById("view").appendChild(ren.domElement);

const ctrl = new THREE.OrbitControls(cam, ren.domElement);
ctrl.target.set(0, 0.65, 0);

scene.add(new THREE.HemisphereLight(0xffffff, 0xcccccc, 1.5));
const dl = new THREE.DirectionalLight(0xffffff, 2);
dl.position.set(5, 8, 6);
scene.add(dl);

const arrow = new THREE.ArrowHelper(
  new THREE.Vector3(0, 0, 1),
  new THREE.Vector3(0, 0.02, 2.6),
  0.7,
  0x0055ff
);
scene.add(arrow);

let raw = null;
let root = null;
let wheels = [];
let spin = false;
let rot = 0;
let lvl = 0;
let tSize = 512;

st.textContent = "Готов к работе!";

function shrinkTex(t) {
  if (!t || !t.image) return t;
  const img = t.image;
  const w = img.width || 512;
  const h = img.height || 512;
  const s = Math.min(1, tSize / Math.max(w, h));
  const c = document.createElement("canvas");
  c.width = Math.max(32, Math.round(w * s));
  c.height = Math.max(32, Math.round(h * s));
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  const nt = new THREE.CanvasTexture(c);
  nt.flipY = t.flipY;
  nt.encoding = t.encoding;
  return nt;
}

function build() {
  if (!raw) return;
  if (root) scene.remove(root);

  const cl = raw.clone(true);
  cl.rotation.y = rot;
  cl.updateMatrixWorld(true);

  const b = new THREE.Box3().setFromObject(cl);
  const sz = new THREE.Vector3();
  b.getSize(sz);
  cl.scale.multiplyScalar(4.85 / (Math.max(sz.x, sz.z) || 1));
  cl.updateMatrixWorld(true);

  const sb = new THREE.Box3().setFromObject(cl);
  const ct = new THREE.Vector3();
  sb.getCenter(ct);
  cl.position.set(-ct.x, -sb.min.y, -ct.z);
  cl.updateMatrixWorld(true);

  root = new THREE.Group();
  root.name = "car_gta";
  const body = new THREE.Group();
  body.name = "car_body";
  root.add(body);

  const wList = [];
  const bList = [];

  cl.traverse((o) => {
    if (!o.isMesh) return;
    const mb = new THREE.Box3().setFromObject(o);
    const mc = new THREE.Vector3();
    const ms = new THREE.Vector3();
    mb.getCenter(mc);
    mb.getSize(ms);
    const nm = (o.name + (o.parent ? o.parent.name : "")).toLowerCase();
    const isWheel =
      /wheel|tire|rim|колес|диск/.test(nm) ||
      (mc.y < 0.55 && Math.abs(mc.x) > 0.55 && ms.y > 0.35 && ms.y < 0.9);
    if (isWheel) wList.push({ o, mc });
    else bList.push(o);
  });

  const tMap = new Map();
  function fixM(mat) {
    const m = (Array.isArray(mat) ? mat[0] : mat).clone();
    if (m.map) {
      if (!tMap.has(m.map.uuid)) tMap.set(m.map.uuid, shrinkTex(m.map));
      m.map = tMap.get(m.map.uuid);
    }
    return m;
  }

  const tol = [0.0001, 0.003, 0.007, 0.012, 0.018][lvl];
  bList.forEach((o) => {
    let g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    g.applyMatrix4(o.matrixWorld);
    g = THREE.BufferGeometryUtils.mergeVertices(g, tol);
    g.computeVertexNormals();
    body.add(new THREE.Mesh(g, fixM(o.material)));
  });

  const quads = { wheel_fl: [], wheel_fr: [], wheel_rl: [], wheel_rr: [] };
  wList.forEach(({ o, mc }) => {
    const key = (mc.z >= 0 ? "wheel_f" : "wheel_r") + (mc.x >= 0 ? "l" : "r");
    quads[key].push(o);
  });

  wheels = [];
  Object.entries(quads).forEach(([k, arr]) => {
    if (!arr.length) return;
    const wb = new THREE.Box3();
    arr.forEach((x) => wb.expandByObject(x));
    const pv = new THREE.Vector3();
    wb.getCenter(pv);

    const wg = new THREE.Group();
    wg.name = k;
    wg.position.copy(pv);

    arr.forEach((x) => {
      let g = x.geometry.index ? x.geometry.toNonIndexed() : x.geometry.clone();
      g.applyMatrix4(x.matrixWorld);
      g.translate(-pv.x, -pv.y, -pv.z);
      g = THREE.BufferGeometryUtils.mergeVertices(g, 0.0001);
      g.computeVertexNormals();
      wg.add(new THREE.Mesh(g, fixM(x.material)));
    });

    root.add(wg);
    wheels.push(wg);
  });

  scene.add(root);

  let tris = 0;
  root.traverse((o) => {
    if (o.isMesh) {
      tris += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3;
    }
  });

  const kb = Math.round((tris * 26) / 1024 + tMap.size * (tSize === 512 ? 55 : 20) + 12);
  document.getElementById("st-tris").textContent = Math.round(tris) + " тр. | ~" + kb + " КБ";
  document.getElementById("st-w").textContent = wheels.length;
  document.getElementById("b-dl").disabled = false;
}

document.getElementById("f-in").onchange = (e) => {
  const file = e.target.files[0];
  if (!file) return;
  st.textContent = "Читаю: " + file.name;
  const reader = new FileReader();
  reader.onload = (ev) => {
    new THREE.GLTFLoader().parse(
      ev.target.result,
      "",
      (g) => {
        raw = g.scene;
        rot = 0;
        lvl = 0;
        document.getElementById("s-lvl").value = 0;
        build();
        st.textContent = "Готово!";
      },
      (err) => {
        st.textContent = "Ошибка GLB: " + err.message;
      }
    );
  };
  reader.readAsArrayBuffer(file);
};

document.getElementById("b-rot").onclick = () => {
  rot += Math.PI / 2;
  build();
};

document.getElementById("b-whl").onclick = (e) => {
  spin = !spin;
  e.target.classList.toggle("on", spin);
};

document.getElementById("b-t5").onclick = (e) => {
  tSize = 512;
  e.target.classList.add("on");
  document.getElementById("b-t2").classList.remove("on");
  build();
};

document.getElementById("b-t2").onclick = (e) => {
  tSize = 256;
  e.target.classList.add("on");
  document.getElementById("b-t5").classList.remove("on");
  build();
};

document.getElementById("s-lvl").oninput = (e) => {
  lvl = +e.target.value;
  document.getElementById("st-lvl").textContent = lvl;
  build();
};

document.getElementById("b-dl").onclick = () => {
  new THREE.GLTFExporter().parse(
    root,
    (res) => {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([res], { type: "model/gltf-binary" }));
      a.download = "car_gta_ready.glb";
      a.click();
    },
    { binary: true }
  );
};

function loop() {
  requestAnimationFrame(loop);
  if (spin) {
    wheels.forEach((w) => {
      w.rotation.x += 0.06;
    });
  }
  ctrl.update();
  ren.render(scene, cam);
}
loop();

window.addEventListener("resize", () => {
  cam.aspect = window.innerWidth / window.innerHeight;
  cam.updateProjectionMatrix();
  ren.setSize(window.innerWidth, window.innerHeight);
});
