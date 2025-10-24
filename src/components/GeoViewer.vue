<template>
    <div class="geo3d-root">
      <div class="toolbar">
        <label class="file-label">
          选择 GeoJSON 文件
          <input ref="fileInput" type="file" accept=".geojson,application/geo+json,application/json" @change="onFileInput" />
        </label>
  
        <button v-if="currentFileName" @click="clearFile">清除: {{ currentFileName }}</button>
        <div class="or">或</div>
        <input v-model="urlInput" placeholder="输入远程 URL (http(s) ...)" />
        <button @click="loadFromUrl" :disabled="!urlInput">加载 URL</button>
  
        <div v-if="loading" class="loading">加载中...</div>
      </div>
  
      <div
        ref="container"
        class="geo3d-container"
        @dragover.prevent="onDragOver"
        @drop.prevent="onDrop"
      >
        <div v-if="!hasContent" class="drop-hint">拖放 GeoJSON 文件到此或使用上方选择</div>
      </div>
    </div>
  </template>
  
  <script setup>
  import { ref, onMounted, onBeforeUnmount, watch, nextTick } from 'vue';
  import * as THREE from 'three';
  import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
  
  const props = defineProps({
    polyColor: { type: String, default: '#33cc66' },
    lineColor: { type: String, default: '#3333ff' },
    pointColor: { type: String, default: '#ff3333' },
    pointSize: { type: Number, default: 6 },
    enableGrid: { type: Boolean, default: false }
  });
  
  const container = ref(null);
  const fileInput = ref(null);
  const urlInput = ref('');
  const loading = ref(false);
  const currentFileName = ref('');
  const hasContent = ref(false);
  
  let renderer, scene, camera, controls, animationId;
  let meshGroup;
  let worker;
  
  function initThree() {
    scene = new THREE.Scene();
    scene.background = new THREE.Color(0xf7f7f7);
  
    const w = container.value.clientWidth || 800;
    const h = container.value.clientHeight || 600;
  
    camera = new THREE.PerspectiveCamera(45, w / h, 0.1, 1e8);
    camera.position.set(0, -1000, 1000);
  
    renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(window.devicePixelRatio || 1);
    renderer.setSize(w, h);
    container.value.appendChild(renderer.domElement);
  
    controls = new OrbitControls(camera, renderer.domElement);
 

    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    
    // 将中键设为平移
    controls.mouseButtons = {
    LEFT: THREE.MOUSE.ROTATE,
    MIDDLE: THREE.MOUSE.PAN,
    RIGHT: THREE.MOUSE.DOLLY
    };

    // 防止中键触发浏览器自动滚动
    renderer.domElement.addEventListener('pointerdown', (e) => {
    if (e.button === 1) e.preventDefault();
    }, { passive: false });

    const ambient = new THREE.AmbientLight(0xffffff, 0.6);
    scene.add(ambient);
    const dir = new THREE.DirectionalLight(0xffffff, 0.8);
    dir.position.set(1000, -1000, 2000);
    scene.add(dir);
  
    meshGroup = new THREE.Group();
    scene.add(meshGroup);
  
    if (props.enableGrid) {
      const grid = new THREE.GridHelper(10000, 50, 0x888888, 0xdddddd);
      scene.add(grid);
    }
  
    window.addEventListener('resize', onResize);
    animate();
  }
  
  function onResize() {
    if (!container.value || !renderer) return;
    const w = container.value.clientWidth;
    const h = container.value.clientHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  }
  
  function animate() {
    controls.update();
    renderer.render(scene, camera);
    animationId = requestAnimationFrame(animate);
  }
  
  function disposeThree() {
    cancelAnimationFrame(animationId);
    window.removeEventListener('resize', onResize);
    controls?.dispose();
    meshGroup?.traverse(obj => {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material) {
        if (Array.isArray(obj.material)) obj.material.forEach(m => m.dispose());
        else obj.material.dispose();
      }
    });
    if (renderer) {
      renderer.forceContextLoss();
      renderer.dispose();
      if (renderer.domElement && container.value) container.value.removeChild(renderer.domElement);
    }
  }
  
  function isBoxValid(box) {
    if (!box) return false;
    // check finite values and not empty
    const vals = [box.min.x, box.min.y, box.min.z, box.max.x, box.max.y, box.max.z];
    return vals.every(Number.isFinite) && !box.isEmpty();
  }
  
  function fitCamera() {
    const box = new THREE.Box3().setFromObject(meshGroup);
    if (!isBoxValid(box)) {
      // nothing or invalid geometry
      console.warn('fitCamera: invalid or empty bounding box, skip camera fit', box);
      return;
    }
    const center = box.getCenter(new THREE.Vector3());
    meshGroup.position.sub(center);
    controls.target.set(0, 0, 0);
    const size = box.getSize(new THREE.Vector3()).length();
    if (!Number.isFinite(size) || size === 0) {
      console.warn('fitCamera: computed invalid size, skip', size);
      return;
    }
    camera.position.set(0, -size * 1.2, size * 0.8);
    camera.near = Math.max(0.1, size / 10000);
    camera.far = size * 100;
    camera.updateProjectionMatrix();
  }
  
  function arrayIsFiniteFloat32(arr) {
    if (!arr || !arr.length) return true;
    for (let i = 0; i < arr.length; i++) {
      const v = arr[i];
      if (!Number.isFinite(v)) return false;
    }
    return true;
  }
  
  function arrayIsValidUint32(arr) {
    if (!arr || !arr.length) return true;
    for (let i = 0; i < arr.length; i++) {
      const v = arr[i];
      if (!Number.isFinite(v) || v < 0 || !Number.isInteger(v)) return false;
    }
    return true;
  }
  
  function buildFromBuffers(payload) {
    // clear previous
    while (meshGroup.children.length) {
      const c = meshGroup.children[0];
      meshGroup.remove(c);
      if (c.geometry) c.geometry.dispose();
      if (c.material) {
        if (Array.isArray(c.material)) c.material.forEach(m => m.dispose());
        else c.material.dispose();
      }
    }
  
    let added = false;
  
    // Polygons (mesh)
    if (payload.poly && payload.poly.positions && payload.poly.positions.byteLength && payload.poly.indices && payload.poly.indices.byteLength) {
      const posArr = new Float32Array(payload.poly.positions);
      const idxArr = new Uint32Array(payload.poly.indices);
  
      if (!arrayIsFiniteFloat32(posArr)) {
        console.warn('buildFromBuffers: poly positions contain non-finite values — skipping poly geometry', posArr.slice(0, 30));
      } else if (!arrayIsValidUint32(idxArr)) {
        console.warn('buildFromBuffers: poly indices invalid — skipping poly geometry', idxArr.slice(0, 30));
      } else if (posArr.length % 3 !== 0) {
        console.warn('buildFromBuffers: poly positions length not divisible by 3 — skipping', posArr.length);
      } else {
        const geom = new THREE.BufferGeometry();
        geom.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
        geom.setIndex(new THREE.BufferAttribute(idxArr, 1));
        try {
          geom.computeVertexNormals();
        } catch (e) {
          console.warn('computeVertexNormals failed:', e);
        }
        const mat = new THREE.MeshStandardMaterial({ color: props.polyColor, side: THREE.DoubleSide });
        const mesh = new THREE.Mesh(geom, mat);
        meshGroup.add(mesh);
        added = true;
      }
    }
  
    // Lines
    if (payload.lines && payload.lines.positions && payload.lines.positions.byteLength) {
      const posArr = new Float32Array(payload.lines.positions);
      if (!arrayIsFiniteFloat32(posArr)) {
        console.warn('buildFromBuffers: line positions contain non-finite values — skipping lines', posArr.slice(0, 30));
      } else if (posArr.length % 3 !== 0) {
        console.warn('buildFromBuffers: line positions length not divisible by 3 — skipping', posArr.length);
      } else {
        const geom = new THREE.BufferGeometry();
        geom.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
        const mat = new THREE.LineBasicMaterial({ color: props.lineColor });
        const lines = new THREE.LineSegments(geom, mat);
        meshGroup.add(lines);
        added = true;
      }
    }
  
    // Points
    if (payload.points && payload.points.positions && payload.points.positions.byteLength) {
      const posArr = new Float32Array(payload.points.positions);
      if (!arrayIsFiniteFloat32(posArr)) {
        console.warn('buildFromBuffers: point positions contain non-finite values — skipping points', posArr.slice(0, 30));
      } else if (posArr.length % 3 !== 0) {
        console.warn('buildFromBuffers: point positions length not divisible by 3 — skipping', posArr.length);
      } else {
        const geom = new THREE.BufferGeometry();
        geom.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
        const mat = new THREE.PointsMaterial({ color: props.pointColor, size: props.pointSize, sizeAttenuation: true });
        const pts = new THREE.Points(geom, mat);
        meshGroup.add(pts);
        added = true;
      }
    }
  
    hasContent.value = added;
    fitCamera();
  }
  
  function startWorker() {
    if (worker) {
      try { worker.terminate(); } catch (e) {}
      worker = null;
    }
    worker = new Worker(new URL('../workers/geo.worker.js', import.meta.url), { type: 'module' });
    worker.addEventListener('message', (ev) => {
      loading.value = false;
      const data = ev.data;
      if (!data) return;
      if (!data.ok) {
        console.error('Worker error:', data.error || data);
        return;
      }
      console.log(data)
      buildFromBuffers(data);
    });
    worker.addEventListener('error', (err) => {
      loading.value = false;
      console.error('Worker runtime error', err);
    });
  }
  
  async function loadBufferToWorker(arrayBuffer, filename = '') {
    if (!worker) startWorker();
    loading.value = true;
    currentFileName.value = filename || '';
    // transfer the ArrayBuffer to worker to avoid copy
    worker.postMessage({ cmd: 'parseBuffer', buffer: arrayBuffer }, [arrayBuffer]);
  }
  
  async function onFileInput(e) {
    const f = (e.target.files && e.target.files[0]) ? e.target.files[0] : null;
    if (!f) return;
    try {
      const ab = await f.arrayBuffer();
      await loadBufferToWorker(ab, f.name);
    } catch (err) {
      console.error('读取文件失败', err);
      loading.value = false;
    } finally {
      try { fileInput.value.value = ''; } catch (e) {}
    }
  }
  
  function onDragOver(e) {
    // visual feedback could be added
  }
  
  async function onDrop(e) {
    const dt = e.dataTransfer;
    if (!dt) return;
    const files = dt.files;
    if (!files || files.length === 0) return;
    const f = files[0];
    try {
      const ab = await f.arrayBuffer();
      await loadBufferToWorker(ab, f.name);
    } catch (err) {
      console.error('拖放读取失败', err);
      loading.value = false;
    }
  }
  
  function clearFile() {
    currentFileName.value = '';
    hasContent.value = false;
    while (meshGroup.children.length) {
      const c = meshGroup.children[0];
      meshGroup.remove(c);
      if (c.geometry) c.geometry.dispose();
      if (c.material) {
        if (Array.isArray(c.material)) c.material.forEach(m => m.dispose());
        else c.material.dispose();
      }
    }
  }
  
  async function loadFromUrl() {
    if (!urlInput.value) return;
    if (!worker) startWorker();
    loading.value = true;
    currentFileName.value = urlInput.value;
    // let worker fetch the URL itself to avoid main-thread download/clone
    worker.postMessage({ cmd: 'parse', url: urlInput.value });
  }
  
  onMounted(async () => {
    await nextTick();
    if (!container.value) return;
    initThree();
    startWorker();
  });
  
  onBeforeUnmount(() => {
    try { worker?.terminate(); } catch (e) {}
    disposeThree();
  });
  
  watch(() => urlInput.value, (v) => {
    // optional: debounce load or auto-load
  });
  </script>
  
  <style scoped>
  .geo3d-root { width:100%; height:100%; display:flex; flex-direction:column; gap:6px; }
  .toolbar {
    display:flex; align-items:center; gap:10px; padding:6px;
    background: #fafafa; border: 1px solid #eee; border-radius:6px;
  }
  .file-label { cursor:pointer; background:#fff; padding:6px 8px; border:1px solid #ddd; border-radius:4px; }
  .file-label input[type="file"] { display:none; }
  .or { color:#888; margin-left:6px; margin-right:6px; }
  .geo3d-container { flex:1; position:relative; min-height:200px; border:1px dashed #ddd; border-radius:6px; overflow:hidden; }
  .drop-hint {
    position:absolute; left:50%; top:50%; transform:translate(-50%,-50%); color:#777;
    pointer-events:none; font-size:14px;
  }
  .loading { color:#444; font-weight:600; }
  </style>