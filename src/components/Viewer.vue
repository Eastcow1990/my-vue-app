<template>
    <div ref="container" class="three-viewer" style="width:100%; height:100%; position:relative;"></div>
  </template>
  
  <script setup>
  import { ref, onMounted, onBeforeUnmount, nextTick, defineEmits, defineProps } from 'vue'
  import * as THREE from 'three'
  import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
  
  const emit = defineEmits(['ready','frame'])
  const props = defineProps({
    antialias: { type: Boolean, default: true },
    background: { type: [Number, String, null], default: 0x222222 },
    pixelRatio: { type: Number, default: Math.min(window.devicePixelRatio || 1, 2) },
    fov: { type: Number, default: 60 }
  })
  
  const container = ref(null)
  let renderer = null
  let scene = null
  let camera = null
  let controls = null
  let rafId = null
  let resizeObserver = null
  
  onMounted(async () => {
    await nextTick()
    const el = container.value
    if (!el) return
  
    // Renderer
    renderer = new THREE.WebGLRenderer({ antialias: props.antialias })
    renderer.setPixelRatio(props.pixelRatio)
    renderer.outputEncoding = THREE.sRGBEncoding
    if (props.background !== null) {
      renderer.setClearColor(typeof props.background === 'number' ? props.background : new THREE.Color(props.background))
    } else {
      renderer.setClearColor(new THREE.Color(0x000000), 0)
      renderer.domElement.style.background = 'transparent'
    }
    el.appendChild(renderer.domElement)
  
    // Scene & Camera
    scene = new THREE.Scene()
    const { width, height } = el.getBoundingClientRect()
    camera = new THREE.PerspectiveCamera(props.fov, Math.max(width / Math.max(height, 1), 1), 0.1, 1000)
    camera.position.set(3, 2, 5)
  
    // Controls
    controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.update()
  
    // Default lights + test cube (so viewer shows something even if parent doesn't add)
    scene.add(new THREE.AmbientLight(0xffffff, 0.5))
    const dl = new THREE.DirectionalLight(0xffffff, 0.8)
    dl.position.set(5, 5, 5)
    scene.add(dl)
  
    const geo = new THREE.BoxGeometry(1,1,1)
    const mat = new THREE.MeshStandardMaterial({ color: 0x2288ff })
    const cube = new THREE.Mesh(geo, mat)
    cube.name = '__viewer_test_cube__'
    scene.add(cube)
  
    // Resize handling via ResizeObserver (¸ü¿É¿¿)
    function handleResize() {
      if (!el) return
      const rect = el.getBoundingClientRect()
      const w = Math.max(1, Math.floor(rect.width))
      const h = Math.max(1, Math.floor(rect.height))
      renderer.setSize(w, h, false)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      renderer.setPixelRatio(props.pixelRatio)
    }
    resizeObserver = new ResizeObserver(handleResize)
    resizeObserver.observe(el)
    // call once
    handleResize()
  
    // Expose ready
    emit('ready', { scene, camera, renderer, controls })
  
    // Animation loop
    const tick = (t) => {
      rafId = requestAnimationFrame(tick)
      if (controls) controls.update()
      // rotate test cube if present
      const c = scene.getObjectByName('__viewer_test_cube__')
      if (c) {
        c.rotation.x += 0.01
        c.rotation.y += 0.015
      }
      emit('frame', { time: t, scene, camera, renderer, controls })
      renderer.render(scene, camera)
    }
    tick()
  })
  
  onBeforeUnmount(() => {
    if (resizeObserver && container.value) {
      try { resizeObserver.unobserve(container.value) } catch(e) {}
      resizeObserver = null
    }
    if (rafId) cancelAnimationFrame(rafId)
    if (controls) { controls.dispose(); controls = null }
    if (renderer) {
      renderer.dispose()
      if (renderer.domElement && renderer.domElement.parentNode) {
        renderer.domElement.parentNode.removeChild(renderer.domElement)
      }
      renderer = null
    }
    scene = null
    camera = null
  })
  </script>
  
  <style scoped>
  .three-viewer { overflow: hidden; }
  </style>