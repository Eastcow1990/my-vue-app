<template>
    <div ref="chartRef" style="width:100%; height:100%;"></div>
  </template>
  
  <script setup>
  import { ref, onMounted, onBeforeUnmount, watch, defineProps, nextTick, defineEmits, defineExpose } from 'vue'
  import * as echarts from 'echarts'
  
  const props = defineProps({
    seriesCount: { type: Number, required: true },
    colors: { type: Array, default: () => [] }, // 可选颜色数组
    maxPoints: { type: Number, default: 60 }, // 最多保留点数，超出则滑动窗口
    tooltipFormatter: { type: Function, default: null }, // 可选 tooltip 格式化
  })
  
  const emit = defineEmits(['ready'])
  
  const chartRef = ref(null)
  let chart = null
  
  // 内部数据：labels（x轴），以及 seriesData（数组 of arrays）
  const labels = []
  const seriesData = []
  
  for (let i = 0; i < props.seriesCount; i++) {
    seriesData.push([])
  }
  
  // 初始化 echarts option
  function getOption() {
  // 辅助：根据 baseColor（如 '#00ffff' 或 'rgb(0,255,255)'）构造竖直线性渐变
  const makeGradient = (baseColor = 'rgba(0,255,255,1)') => {
    // 上色不透明 -> 底部透明
    // 传入的是 echarts 实例下的 graphic.LinearGradient
    return echarts.graphic && new echarts.graphic.LinearGradient(0, 0, 0, 1, [
      { offset: 0, color: baseColor.replace(/rgba?\((.*)\)/, (m, g) => {
          // 如果传入的是 rgb(...) 或 rgba(...), 保证 alpha = 0.35
          if (m.startsWith('rgba')) return m.replace(/rgba\((.*),\s*[\d.]+\)/, `rgba($1, 0.35)`)
          if (m.startsWith('rgb')) return m.replace(/rgb\((.*)\)/, `rgba($1, 0.35)`)
          return baseColor // fallback
        }) },
      { offset: 1, color: baseColor.replace(/rgba?\((.*)\)/, (m, g) => {
          if (m.startsWith('rgba')) return m.replace(/rgba\((.*),\s*[\d.]+\)/, `rgba($1, 0)`)
          if (m.startsWith('rgb')) return m.replace(/rgb\((.*)\)/, `rgba($1, 0)`)
          // 如果是 hex 形式，直接手动写透明（简单策略）
          if (baseColor.startsWith('#')) {
            // 例如 '#00ffff' -> 'rgba(0,255,255,0)'
            const hex = baseColor.slice(1)
            const bigint = parseInt(hex.length === 3 ? hex.split('').map(h=>h+h).join('') : hex, 16)
            const r = (bigint >> 16) & 255
            const g2 = (bigint >> 8) & 255
            const b = bigint & 255
            return `rgba(${r}, ${g2}, ${b}, 0)`
          }
          return baseColor
        }) }
    ])
  }

  const series = []
  for (let i = 0; i < props.seriesCount; i++) {
    // 选取基础颜色：优先用 props.colors，否则使用默认青色
    const base = (props.colors && props.colors[i]) ? props.colors[i] : 'rgba(0,255,255,1)'
    const grad = makeGradient(base)

    series.push({
      name: `series-${i}`,
      type: 'line',
      showSymbol: false,
      smooth: false,
      data: seriesData[i].slice(),
      lineStyle: {
        width: 2,
        // 如果你想让线条也使用渐变，可以直接用 grad（或者使用不透明的 base）
        color: base // 或者 color: grad  —— 若想线条有渐变则写 grad
      },
      // 填充区域使用渐变
      areaStyle: {
        color: grad
      },
      // 点样式（若需要）
      itemStyle: {
        color: base
      }
    })
  }

  const colorPalette = props.colors.length >= props.seriesCount ? props.colors : undefined

  return {
    color: colorPalette, // 仍可作为备用颜色
    tooltip: {
      trigger: 'axis',
      formatter: props.tooltipFormatter ? props.tooltipFormatter : undefined
    },
    grid: { left: 40, right: 10, top: 10, bottom: 30 },
    xAxis: {
      type: 'category',
      boundaryGap: false,
      data: labels.slice(),
      axisLabel: { formatter: (v) => v }
    },
    yAxis: { type: 'value', min: 'dataMin', max: 'dataMax' },
    series
  }
}
  
  onMounted(async () => {
    await nextTick()
    if (!chartRef.value) return
    
    chart = echarts.init(chartRef.value)
    chart.setOption(getOption())
    window.addEventListener('resize', resize)
    emit('ready', { chart, seriesData })
  })
  
  onBeforeUnmount(() => {
    if (chart) {
      chart.dispose()
      chart = null
    }
    window.removeEventListener('resize', resize)
  })
  
  function resize() {
    if (chart) chart.resize()
  }
  
  // 添加一个时间点（同时给每条曲线一个值），valuesArray 长度应等于 seriesCount
  function addPoint(valuesArray, label = null) {
    if (!Array.isArray(valuesArray) || valuesArray.length !== props.seriesCount) {
      console.warn('[CurveChart] addPoint expects array of length seriesCount')
      return
    }
    const timeLabel = label !== null ? label : new Date().toLocaleTimeString()
    labels.push(timeLabel)
    for (let i = 0; i < props.seriesCount; i++) {
      seriesData[i].push(valuesArray[i])
      if (seriesData[i].length > props.maxPoints) seriesData[i].shift()
    }
    if (labels.length > props.maxPoints) labels.shift()
    chart && chart.setOption({
      xAxis: { data: labels.slice() },
      series: seriesData.map(arr => ({ data: arr.slice() }))
    })
  }
  
  // 添加单条曲线的数据（索引、值、可选 label）
  // 注意：单条添加会使其他曲线在该索引位置缺值（用 null 填充）
  function addData(seriesIndex, value, label = null) {
    if (seriesIndex < 0 || seriesIndex >= props.seriesCount) {
      console.warn('[CurveChart] invalid seriesIndex')
      return
    }
    const timeLabel = label !== null ? label : new Date().toLocaleTimeString()
    labels.push(timeLabel)
    for (let i = 0; i < props.seriesCount; i++) {
      if (i === seriesIndex) {
        seriesData[i].push(value)
      } else {
        // 保持数组长度一致，用 null 占位
        seriesData[i].push(null)
      }
      if (seriesData[i].length > props.maxPoints) seriesData[i].shift()
    }
    if (labels.length > props.maxPoints) labels.shift()
    chart && chart.setOption({
      xAxis: { data: labels.slice() },
      series: seriesData.map(arr => ({ data: arr.slice() }))
    })
  }
  
  function clear() {
    labels.length = 0
    for (let i = 0; i < seriesData.length; i++) seriesData[i].length = 0
    chart && chart.setOption(getOption())
  }
  
  defineExpose({ addPoint, addData, clear, chart })
  
  // 如果父组件改变 seriesCount（极少见），可扩展处理（本示例不动态更改 seriesCount）
  </script>