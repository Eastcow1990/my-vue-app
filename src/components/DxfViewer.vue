<template>
    <div ref="container" class="dxf-viewer">
      <input type="file" accept=".dxf" @change="onFile" style="position:absolute;left:8px;top:8px;z-index:10;" />
    </div>
  </template>
  
  <script setup>
  import { ref, onMounted, onBeforeUnmount, defineExpose } from 'vue';
  import * as THREE from 'three';
  import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls';
  
  // 创建 worker (Vite-friendly)
  const workerUrl = new URL('../workers/dxfParser.worker.js', import.meta.url);
  let worker = null;
  
  const container = ref(null);
  let renderer, scene, camera, controls, renderRequested = false;
  let rootGroup = null;
  let lineObj = null;
  let meshObj = null;
  
  // 创建/销毁 Three 场景
  function initThree() {
    const el = container.value;
    renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(window.devicePixelRatio);
    renderer.setSize(el.clientWidth, el.clientHeight);
    el.appendChild(renderer.domElement);
  
    scene = new THREE.Scene();
    scene.background = new THREE.Color(0xf5f5f5);
  
    camera = new THREE.PerspectiveCamera(50, el.clientWidth / el.clientHeight, 0.1, 100000);
    camera.position.set(200, 200, 200);
  
    controls = new OrbitControls(camera, renderer.domElement);
    controls.enablePan = true;
    controls.autoRotate = false;
  
    // Render on change to reduce CPU (no continuous RAF)
    controls.addEventListener('change', requestRender);
  
    window.addEventListener('resize', onResize);
  
    // lights
    const hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 0.8);
    scene.add(hemi);
    const dir = new THREE.DirectionalLight(0xffffff, 0.6);
    dir.position.set(100, 200, 100);
    scene.add(dir);
  
    rootGroup = new THREE.Group();
    scene.add(rootGroup);
  
    // initial blank render
    render();
  }
  
  function teardown() {
    window.removeEventListener('resize', onResize);
    controls && controls.removeEventListener('change', requestRender);
    if (renderer) {
      renderer.dispose();
      if (renderer.domElement && renderer.domElement.parentNode) {
        renderer.domElement.parentNode.removeChild(renderer.domElement);
      }
    }
    scene = null;
    camera = null;
    controls = null;
  }
  
  // render-on-demand
  function requestRender() {
    if (!renderRequested) {
      renderRequested = true;
      requestAnimationFrame(() => {
        renderRequested = false;
        render();
      });
    }
  }
  
  function render() {
    if (!renderer || !scene || !camera) return;
    renderer.render(scene, camera);
  }
  
  // Resize handler
  function onResize() {
    const el = container.value;
    if (!el || !camera || !renderer) return;
    camera.aspect = el.clientWidth / el.clientHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(el.clientWidth, el.clientHeight);
    requestRender();
  }
  
  // expose API: setSrc(url)
  async function setSrc(url) {
    if (!url) return;
    // fetch text (注意 CORS)
    const res = await fetch(url);
    if (!res.ok) throw new Error('fetch failed: ' + res.status);
    const text = await res.text();
    parseDXFText(text);
  }
  
  // file input handler
  async function onFile(e) {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    const text = await f.text();
    parseDXFText(text);
  }
  defineExpose({ setSrc });
  
  // Parse text with Worker
  function parseDXFText(text) {
    if (!worker) {
      worker = new Worker(workerUrl, { type: 'module' });
      worker.onmessage = onWorkerMessage;
      worker.onerror = (err) => {
        console.error('Worker error', err);
      };
    }
  
    // clear old geometries first
    clearScene();
  
    worker.postMessage({ text });
  }
  
  // handle worker response
  function onWorkerMessage(ev) {
    const data = ev.data;
    if (data.error) {
      console.error('Worker error:', data.error);
      return;
    }
    // lines: buffer of floats (Float32), floatCount; likewise tris
    const lines = data.lines;
    const tris = data.tris;
  
    if (lines && lines.buffer && lines.floatCount > 0) {
      const floatArr = new Float32Array(lines.buffer);
      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.Float32BufferAttribute(floatArr, 3));
      geom.computeBoundingSphere();
      const mat = new THREE.LineBasicMaterial({ color: 0x2b6fbf, linewidth: 1 });
      // Use LineSegments (paired vertices)
      lineObj = new THREE.LineSegments(geom, mat);
      rootGroup.add(lineObj);
    }
  
    if (tris && tris.buffer && tris.floatCount > 0) {
      const triArr = new Float32Array(tris.buffer);
      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.Float32BufferAttribute(triArr, 3));
      geom.computeVertexNormals();
      geom.computeBoundingSphere();
      const mat = new THREE.MeshStandardMaterial({ color: 0xdddddd, side: THREE.DoubleSide });
      meshObj = new THREE.Mesh(geom, mat);
      rootGroup.add(meshObj);
    }
  
    // fit camera to object
    fitCameraToGroup(rootGroup, camera, controls);
  
    requestRender();
  }
  
  // clear previous objects and dispose resources
  function clearScene() {
    if (!rootGroup) return;
    while (rootGroup.children.length) {
      const c = rootGroup.children.pop();
      if (!c) continue;
      if (c.geometry) {
        c.geometry.dispose();
      }
      if (c.material) {
        if (Array.isArray(c.material)) {
          c.material.forEach(m => m.dispose && m.dispose());
        } else {
          c.material.dispose && c.material.dispose();
        }
      }
    }
    lineObj = null;
    meshObj = null;
  }
  
  // fit camera to object
  function fitCameraToGroup(obj, camera, controls, offset = 1.2) {
    const box = new THREE.Box3().setFromObject(obj);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const maxSize = Math.max(size.x, size.y, size.z);
    if (maxSize === 0) {
      camera.position.set(center.x, center.y, center.z + 10);
      camera.updateProjectionMatrix();
      controls && (controls.target.copy(center), controls.update());
      return;
    }
    const fov = camera.fov * Math.PI / 180;
    let cameraZ = Math.abs(maxSize / 2 / Math.tan(fov / 2)) * offset;
    if (!isFinite(cameraZ)) cameraZ = 1000;
    camera.position.set(center.x, center.y, center.z + cameraZ);
    camera.near = Math.max(0.1, maxSize / 1000);
    camera.far = cameraZ * 10;
    camera.updateProjectionMatrix();
    controls && (controls.target.copy(center), controls.update());
  }
  
  // lifecycle
  onMounted(() => {
    initThree();
  });
  
  onBeforeUnmount(() => {
    if (worker) {
      worker.terminate();
      worker = null;
    }
    clearScene();
    teardown();
  });
  </script>
  
  <style scoped>
  .dxf-viewer {
    position: relative;
    width: 100%;
    height: 600px;
    min-height: 300px;
  }
  .dxf-viewer canvas {
    display: block;
  }
  </style>