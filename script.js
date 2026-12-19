const st = document.getElementById("st-status");
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xffffff);

const cam = new THREE.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 0.1, 100);
cam.position.set(4.5, 2.2, 5.2);

const ren = new THREE.WebGLRenderer({ antialias: true });
ren.setSize(window.innerWidth, window.innerHeight);
ren.setPixelRatio(Math.min(window.devicePixelRatio, 2));
ren.outputEncoding = THREE.sRGBEncoding;
ren.toneMapping = THREE.ACESFilmicToneMapping;
ren.toneMappingExposure = 1.35;
document.getElementById("view").appendChild(ren.domElement);

const ctrl = new OrbitControls(cam, ren.domElement);
ctrl.target.set(0, 0.65, 0);

// Яркий студийный свет со всех сторон (убирает чёрный цвет кузова)
scene.add(new THREE.HemisphereLight(0xffffff, 0xc8d0dc, 2.4));
const dl1 = new THREE.DirectionalLight(0xffffff, 2.2);
dl1.position.set(5, 8, 6);
scene.add(dl1);
const dl2 = new THREE.DirectionalLight(0xffffff, 1.8);
dl2.position.set(-6, 5, -5);
scene.add(dl2);

const arrow = new THREE.ArrowHelper(new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0.02, 2.6), 0.7, 0x0055ff);
scene.add(arrow);

let raw = null, root = null, wheels = [], spin = false, rot = 0, tSize = 256;
document.getElementById("st-lvl").textContent = "Свет 135%";
document.getElementById("b-t2").classList.add("on");
document.getElementById("b-t5").classList.remove("on");
st.textContent = "Готов к работе!";

function shrinkTex(t) {
  if (!t || !t.image) return t;
  const img = t.image;
  const w = img.width || 512, h = img.height || 512;
  const s = Math.min(1, tSize / Math.max(w, h));
  const c = document.createElement("canvas");
  c.width = Math.max(32, Math.round(w * s));
  c.height = Math.max(32, Math.round(h * s));
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  const nt = new THREE.CanvasTexture(c);
  nt.flipY = t.flipY;
  nt.encoding = THREE.sRGBEncoding;
  return nt;
}

function build() {
  if (!raw) return;
  if (root) scene.remove(root);

  // Оборачиваем исходную сцену в чистый контейнер без разрушения иерархии Blender
  const model = raw.clone(true);
  const wrapper = new THREE.Group();
  wrapper.add(model);
  wrapper.rotation.y = rot;
  wrapper.updateMatrixWorld(true);

  const b = new THREE.Box3().setFromObject(wrapper);
  const sz = new THREE.Vector3();
  b.getSize(sz);
  const scale = 4.85 / (Math.max(sz.x, sz.z) || 1);
  wrapper.scale.setScalar(scale);
  wrapper.updateMatrixWorld(true);

  const sb = new THREE.Box3().setFromObject(wrapper);
  const ct = new THREE.Vector3();
  sb.getCenter(ct);
  wrapper.position.set(-ct.x, -sb.min.y, -ct.z);
  wrapper.updateMatrixWorld(true);

  root = new THREE.Group();
  root.name = "car_gta";
  root.add(wrapper);

  const tMap = new Map();
  const wheelMeshes = [];

  wrapper.traverse((o) => {
    if (!o.isMesh) return;

    // 1. Исправляем материалы (убираем чёрный металл и делаем видимые стёкла)
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    const fixedMats = mats.map((origMat) => {
      const m = origMat.clone();
      const nm = (m.name + " " + o.name).toLowerCase();

      if (m.metalness !== undefined && m.metalness > 0.4) {
        m.metalness = 0.35;
        m.roughness = Math.max(0.25, m.roughness || 0.3);
      }

      if (/glass|window|стекл|окн|windshield/.test(nm) || (m.transparent && m.opacity < 0.85)) {
        m.color.setHex(0x1f2b3a);
        m.transparent = true;
        m.opacity = 0.72;
        m.roughness = 0.15;
        m.metalness = 0.3;
        m.depthWrite = false;
      }

      ["map", "normalMap", "roughnessMap", "metalnessMap", "emissiveMap", "aoMap"].forEach((k) => {
        if (m[k]) {
          if (k !== "map" && k !== "emissiveMap") {
            m[k] = null;
          } else {
            if (!tMap.has(m[k].uuid)) tMap.set(m[k].uuid, shrinkTex(m[k]));
            m[k] = tMap.get(m[k].uuid);
          }
        }
      });
      return m;
    });
    o.material = Array.isArray(o.material) ? fixedMats : fixedMats[0];

    // 2. Ищем колёса по мировым координатам (без смещения их с родных мест!)
    const mb = new THREE.Box3().setFromObject(o);
    const mc = new THREE.Vector3(), ms = new THREE.Vector3();
    mb.getCenter(mc); mb.getSize(ms);
    const nm = (o.name + " " + (o.parent ? o.parent.name : "")).toLowerCase();
    const isWheel =
      /wheel|tire|tyre|rim|колес|диск|шина/.test(nm) ||
      (mc.y < 0.55 && Math.abs(mc.x) > 0.55 && ms.y > 0.35 && ms.y < 0.9 && Math.max(ms.x, ms.z) < 0.95);

    if (isWheel) {
      wheelMeshes.push({ mesh: o, center: mc.clone() });
    }
  });

  // Создаём 4 безопасных пивота-обёртки на местах колёс
  wheels = [];
  const used = new Set();
  const slots = [
    { name: "wheel_fl", f: true, l: true },
    { name: "wheel_fr", f: true, l: false },
    { name: "wheel_rl", f: false, l: true },
    { name: "wheel_rr", f: false, l: false }
  ];

  slots.forEach((slot) => {
    const items = wheelMeshes.filter((item, idx) => {
      if (used.has(idx)) return false;
      const isF = item.center.z >= 0;
      const isL = item.center.x >= 0;
      if (isF === slot.f && isL === slot.l) {
        used.add(idx);
        return true;
      }
      return false;
    });

    if (!items.length) return;

    const wBox = new THREE.Box3();
    items.forEach((it) => wBox.expandByObject(it.mesh));
    const pivotPos = new THREE.Vector3();
    wBox.getCenter(pivotPos);

    const pivotGroup = new THREE.Group();
    pivotGroup.name = slot.name;
    pivotGroup.position.copy(pivotPos);
    root.add(pivotGroup);

    items.forEach((it) => {
      // Перепривязываем меш колеса к пивоту с сохранением его точной мировой позиции
      pivotGroup.attach(it.mesh);
    });

    wheels.push(pivotGroup);
  });

  scene.add(root);

  let tris = 0;
  root.traverse((o) => {
    if (o.isMesh) tris += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3;
  });

  const kb = Math.round((tris * 22) / 1024 + tMap.size * (tSize === 512 ? 45 : 15) + 10);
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
    new THREE.GLTFLoader().parse(ev.target.result, "", (g) => {
      raw = g.scene;
      rot = 0;
      build();
      st.textContent = "Готово!";
    }, (err) => { st.textContent = "Ошибка: " + err.message; });
  };
  reader.readAsArrayBuffer(file);
};

document.getElementById("b-rot").onclick = () => { rot += Math.PI / 2; build(); };
document.getElementById("b-whl").onclick = (e) => { spin = !spin; e.target.classList.toggle("on", spin); };
document.getElementById("b-t5").onclick = (e) => { tSize = 512; e.target.classList.add("on"); document.getElementById("b-t2").classList.remove("on"); build(); };
document.getElementById("b-t2").onclick = (e) => { tSize = 256; e.target.classList.add("on"); document.getElementById("b-t5").classList.remove("on"); build(); };

document.getElementById("s-lvl").oninput = (e) => {
  const v = +e.target.value;
  ren.toneMappingExposure = 1.0 + v * 0.18;
  document.getElementById("st-lvl").textContent = "Свет " + Math.round(ren.toneMappingExposure * 100) + "%";
};

document.getElementById("b-dl").onclick = () => {
  new THREE.GLTFExporter().parse(root, (res) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([res], { type: "model/gltf-binary" }));
    a.download = "car_gta_ready.glb";
    a.click();
  }, { binary: true });
};

function loop() {
  requestAnimationFrame(loop);
  if (spin) {
    wheels.forEach((w) => {
      // Вращаем строго вокруг мировой поперечной оси X (ось колёс после выравнивания машины по Z)
      w.rotateOnWorldAxis(new THREE.Vector3(1, 0, 0), 0.06);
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
