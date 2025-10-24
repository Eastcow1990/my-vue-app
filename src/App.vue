<template>
  <div style="display:flex; height:100vh;width:100vw ">
    <!-- <div style="flex:1; border-right:1px solid #F00;">
      <Viewer @ready="onViewerReady"  @frame="onFrame" />
    </div> -->

    <div style="width:480px; padding:8px; box-sizing:border-box;">
      <div style="height:40px; display:flex; align-items:center; gap:8px;">
        <button @click="start">开始</button>
        <button @click="stop">停止</button>
        <button @click="clearChart">清空</button>
      </div>
      <div style="height:calc(100% - 48px); margin-top:8px;">
        <CurveChart ref="curveRef"
                    :seriesCount="seriesCount"
                    :colors="colors"
                    :maxPoints="maxPoints" />
      </div>
    </div>

    
    <!-- <div style="width:640px; padding:8px; box-sizing:border-box;">
      <div style="width:800px;height:600px;">
        <DxfViewer ref="viewer" />
        <button @click="loadSample">加载 public/sample.dxf</button>
      </div>

    </div> -->

    <div style="width:1500px; height:900px;padding:8px; box-sizing:border-box;">
      <div id="root">
        <h2>GeoJSON -> three.js Demo (Worker + Chunking)</h2>
        <GeoViewer />
        <p style="padding:10px;">
          说明：上传 GeoJSON（FeatureCollection）。组件会在 Worker 中分块解析/投影/三角化并逐块发送到主线程渲染。
        </p>
      </div>
    </div>

    
  </div>
</template>

<script setup>

import { ref, onMounted, onUnmounted } from 'vue'
import Viewer from './components/Viewer.vue'
import CurveChart from './components/CurveChart.vue'
import DxfViewer from './components/DxfViewer.vue'
import GeoViewer from './components/GeoViewer.vue';
import * as THREE from 'three'
 
const seriesCount = 3
const colors = ['#5470C6', '#EE6666', '#91CC75']
const maxPoints = 60
const dxfUrl = './dxfs/Mesh[2 - Cloud] (level 12).dxf'; 
const curveRef = ref(null)  
const cubeRef = ref(null)
const viewer = ref(null);

let timerId = null
function loadSample() {
  // 假设你把 sample.dxf 放在 public/ 下
  viewer.value && viewer.value.setSrc('/sample.dxf');
}

function start() {
  if (timerId) return
  timerId = setInterval(() => {
    // 生成每条曲线的随机值（示例），也可以使用真实数据
    const values = []
    for (let i = 0; i < seriesCount; i++) {  
      values.push( (Math.random() * 2 + i * 0.5) )
    }
    // 向曲线组件添加一组点
    curveRef.value && curveRef.value.addPoint(values)
  }, 1000)
}

function stop() {
  if (timerId) {
    clearInterval(timerId)
    timerId = null
  }
}

function clearChart() {
  curveRef.value && curveRef.value.clear()
}

onUnmounted(() => {
  stop()
})

// three viewer 示例：添加一个旋转立方体（非必须）
function onViewerReady({ scene, camera, renderer }) {
  const geo = new THREE.BoxGeometry(1,1,1)
  const mat = new THREE.MeshStandardMaterial({ color: 0x2288ff })
  const cube = new THREE.Mesh(geo, mat)
  scene.add(cube)
  cubeRef.value = cube
  const light = new THREE.DirectionalLight(0xffffff, 1)
  light.position.set(5,5,5)
  scene.add(light)
  scene.add(new THREE.AmbientLight(0xffffff, 0.3))

}

function onFrame({ time }) {
  // 每帧更新：让立方体旋转
  const cube = cubeRef.value
  if (cube) {
    cube.rotation.x += 0.01
    cube.rotation.y += 0.015
     
  
  }
}

</script>