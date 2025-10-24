import DxfParser from 'dxf-parser';

self.onmessage = async (e) => {
  const { text } = e.data;
  if (!text) {
    self.postMessage({ error: 'no text' });
    return;
  }

  let parser = new DxfParser();
  let dxf;
  try {
    dxf = parser.parse(text);
  } catch (err) {
    self.postMessage({ error: 'parse error: ' + (err && err.message) });
    return;
  }

  const entities = dxf.entities || [];

  // 第一遍：统计需要的大小
  let totalLineVertices = 0; // 每个线段 2 个顶点；polyline 每段 2 个顶点
  let totalTriVertices = 0;  // 三角网格顶点数（每三顶点一个三角）

  for (const ent of entities) {
    if (!ent || !ent.type) continue;
    const t = (ent.type || '').toUpperCase();

    if (t === 'LINE') {
      totalLineVertices += 2;
    } else if (t === 'LWPOLYLINE' || t === 'POLYLINE') {
      const pts = ent.vertices || ent.points || [];
      if (pts.length >= 2) {
        // segments = pts.length - 1 (+ closed ? +1)
        totalLineVertices += pts.length - 1 + (ent.closed ? 1 : 0);
        totalLineVertices *= 2; // 每 segment 两个顶点
        // NOTE: above multiplication double-counts if computed every entity; fix by computing per-entity
      }
    } else if (t === 'CIRCLE' || t === 'ARC' || t === 'ELLIPSE') {
      // 我们将把圆/弧用线段近似（细分段）
      // choose a fixed resolution for sampling
      const segments = t === 'ARC' ? 48 : 64;
      // circle => segments segments each has 2 verts -> segments * 2 vertices
      totalLineVertices += segments * 2;
    } else if (t === '3DFACE' || t === 'SOLID') {
      // face can be 3 or 4 vertices. For 4, split into 2 triangles.
      // dxf-parser may have ent.vertices (array) or firstPoint/secondPoint...
      const v = ent.vertices && ent.vertices.length ? ent.vertices.length : (
        ent.firstPoint ? 1 : 0
      );
      if (ent.vertices && ent.vertices.length) {
        if (ent.vertices.length === 3) totalTriVertices += 3;
        else if (ent.vertices.length === 4) totalTriVertices += 6; // 2 tris -> 6 verts
        else if (ent.vertices.length > 4) {
          // fallback: triangulate fan (n-2) triangles
          totalTriVertices += (ent.vertices.length - 2) * 3;
        }
      } else {
        // fallback using explicit points (if provided)
        const count = (ent.firstPoint ? 1 : 0) + (ent.secondPoint ? 1 : 0) + (ent.thirdPoint ? 1 : 0) + (ent.fourthPoint ? 1 : 0);
        if (count === 3) totalTriVertices += 3;
        else if (count === 4) totalTriVertices += 6;
      }
    } else if (t === 'POINT') {
      // ignore or treat as tiny line
      totalLineVertices += 2;
    }
  }

  // The above LWPOLYLINE handling double-counted; redo counting carefully:
  // Reset and do per-entity exact counts
  totalLineVertices = 0;
  totalTriVertices = 0;
  for (const ent of entities) {
    if (!ent || !ent.type) continue;
    const t = (ent.type || '').toUpperCase();
    if (t === 'LINE') {
      totalLineVertices += 2;
    } else if (t === 'LWPOLYLINE' || t === 'POLYLINE') {
      const pts = ent.vertices || ent.points || [];
      if (pts.length >= 2) {
        const segs = pts.length - 1 + (ent.closed ? 1 : 0);
        totalLineVertices += segs * 2;
      }
    } else if (t === 'CIRCLE') {
      totalLineVertices += 64 * 2;
    } else if (t === 'ARC') {
      totalLineVertices += 48 * 2;
    } else if (t === 'ELLIPSE') {
      totalLineVertices += 48 * 2;
    } else if (t === '3DFACE' || t === 'SOLID') {
      if (ent.vertices && ent.vertices.length) {
        const n = ent.vertices.length;
        if (n === 3) totalTriVertices += 3;
        else if (n === 4) totalTriVertices += 6;
        else if (n > 4) totalTriVertices += (n - 2) * 3;
      } else {
        const hasPts = [];
        if (ent.firstPoint) hasPts.push(ent.firstPoint);
        if (ent.secondPoint) hasPts.push(ent.secondPoint);
        if (ent.thirdPoint) hasPts.push(ent.thirdPoint);
        if (ent.fourthPoint) hasPts.push(ent.fourthPoint);
        const n = hasPts.length;
        if (n === 3) totalTriVertices += 3;
        else if (n === 4) totalTriVertices += 6;
      }
    } else if (t === 'POINT') {
      totalLineVertices += 2;
    }
  }

  // Allocate typed arrays
  const linePos = new Float32Array(totalLineVertices * 3);
  const triPos = new Float32Array(totalTriVertices * 3);

  // Fill arrays
  let lp = 0; // position index for linePos (float index)
  let tp = 0; // position index for triPos (float index)

  function pushLineVertex(arr, idx, x, y, z) {
    arr[idx] = x || 0; arr[idx + 1] = y || 0; arr[idx + 2] = (z === undefined ? 0 : z);
    return idx + 3;
  }

  for (const ent of entities) {
    if (!ent || !ent.type) continue;
    const t = (ent.type || '').toUpperCase();
    try {
      if (t === 'LINE') {
        lp = pushLineVertex(linePos, lp, ent.start.x, ent.start.y, ent.start.z);
        lp = pushLineVertex(linePos, lp, ent.end.x, ent.end.y, ent.end.z);
      } else if (t === 'LWPOLYLINE' || t === 'POLYLINE') {
        const pts = ent.vertices || ent.points || [];
        if (pts.length >= 2) {
          for (let i = 0; i < pts.length - 1; i++) {
            lp = pushLineVertex(linePos, lp, pts[i].x, pts[i].y, pts[i].z);
            lp = pushLineVertex(linePos, lp, pts[i + 1].x, pts[i + 1].y, pts[i + 1].z);
          }
          if (ent.closed && pts.length >= 2) {
            // close final
            lp = pushLineVertex(linePos, lp, pts[pts.length - 1].x, pts[pts.length - 1].y, pts[pts.length - 1].z);
            lp = pushLineVertex(linePos, lp, pts[0].x, pts[0].y, pts[0].z);
          }
        }
      } else if (t === 'CIRCLE') {
        const center = ent.center || { x: 0, y: 0, z: 0 };
        const r = ent.radius || 1;
        const seg = 64;
        let prev = null;
        for (let i = 0; i <= seg; i++) {
          const a = (i / seg) * Math.PI * 2;
          const vx = center.x + Math.cos(a) * r;
          const vy = center.y + Math.sin(a) * r;
          const vz = center.z || 0;
          if (prev) {
            lp = pushLineVertex(linePos, lp, prev.x, prev.y, prev.z);
            lp = pushLineVertex(linePos, lp, vx, vy, vz);
          }
          prev = { x: vx, y: vy, z: vz };
        }
      } else if (t === 'ARC') {
        const center = ent.center || { x: 0, y: 0, z: 0 };
        const r = ent.radius || 1;
        const start = (ent.startAngle || 0) * Math.PI / 180;
        const end = (ent.endAngle || 0) * Math.PI / 180;
        let delta = end - start;
        if (delta <= 0) delta += Math.PI * 2;
        const seg = 48;
        let prev = null;
        for (let i = 0; i <= seg; i++) {
          const a = start + (i / seg) * delta;
          const vx = center.x + Math.cos(a) * r;
          const vy = center.y + Math.sin(a) * r;
          const vz = center.z || 0;
          if (prev) {
            lp = pushLineVertex(linePos, lp, prev.x, prev.y, prev.z);
            lp = pushLineVertex(linePos, lp, vx, vy, vz);
          }
          prev = { x: vx, y: vy, z: vz };
        }
      } else if (t === 'ELLIPSE') {
        // sample ellipse
        const center = ent.center || { x: 0, y: 0, z: 0 };
        const r1 = ent.majorAxis || { x: 1, y: 0 };
        // fallback simple sampling: treat as circle with average radius if params missing
        const seg = 48;
        let prev = null;
        for (let i = 0; i <= seg; i++) {
          const a = (i / seg) * Math.PI * 2;
          const vx = center.x + Math.cos(a) * (r1.x || 1);
          const vy = center.y + Math.sin(a) * (r1.y || 1);
          const vz = center.z || 0;
          if (prev) {
            lp = pushLineVertex(linePos, lp, prev.x, prev.y, prev.z);
            lp = pushLineVertex(linePos, lp, vx, vy, vz);
          }
          prev = { x: vx, y: vy, z: vz };
        }
      } else if (t === '3DFACE' || t === 'SOLID') {
        let verts = [];
        if (ent.vertices && ent.vertices.length) {
          verts = ent.vertices.map(p => ({ x: p.x || 0, y: p.y || 0, z: p.z || 0 }));
        } else {
          if (ent.firstPoint) verts.push(ent.firstPoint);
          if (ent.secondPoint) verts.push(ent.secondPoint);
          if (ent.thirdPoint) verts.push(ent.thirdPoint);
          if (ent.fourthPoint) verts.push(ent.fourthPoint);
        }
        if (verts.length === 3) {
          tp = pushLineVertex(triPos, tp, verts[0].x, verts[0].y, verts[0].z);
          tp = pushLineVertex(triPos, tp, verts[1].x, verts[1].y, verts[1].z);
          tp = pushLineVertex(triPos, tp, verts[2].x, verts[2].y, verts[2].z);
        } else if (verts.length === 4) {
          // split into two tris (0,1,2) and (0,2,3)
          tp = pushLineVertex(triPos, tp, verts[0].x, verts[0].y, verts[0].z);
          tp = pushLineVertex(triPos, tp, verts[1].x, verts[1].y, verts[1].z);
          tp = pushLineVertex(triPos, tp, verts[2].x, verts[2].y, verts[2].z);

          tp = pushLineVertex(triPos, tp, verts[0].x, verts[0].y, verts[0].z);
          tp = pushLineVertex(triPos, tp, verts[2].x, verts[2].y, verts[2].z);
          tp = pushLineVertex(triPos, tp, verts[3].x, verts[3].y, verts[3].z);
        } else if (verts.length > 4) {
          // fan triangulation
          for (let i = 1; i < verts.length - 1; i++) {
            tp = pushLineVertex(triPos, tp, verts[0].x, verts[0].y, verts[0].z);
            tp = pushLineVertex(triPos, tp, verts[i].x, verts[i].y, verts[i].z);
            tp = pushLineVertex(triPos, tp, verts[i + 1].x, verts[i + 1].y, verts[i + 1].z);
          }
        }
      } else if (t === 'POINT') {
        // tiny display as short segment
        const p = ent;
        const x = (p.x || p.position && p.position.x || 0);
        const y = (p.y || p.position && p.position.y || 0);
        const z = (p.z || p.position && p.position.z || 0);
        lp = pushLineVertex(linePos, lp, x, y, z);
        lp = pushLineVertex(linePos, lp, x + 1e-6, y + 1e-6, z + 1e-6);
      } else {
        // skip other entity types (TEXT, INSERT 等) 或扩展支持
      }
    } catch (err) {
      // ignore entity-level errors to keep parsing robust
    }
  }

  // Trim arrays if we underfilled (lp/tp maybe less than allocated)
  const usedLineFloats = lp; // float index
  const usedTriFloats = tp;

  const finalLineBuffer = linePos.buffer.slice(0, usedLineFloats * 4); // Float32 => 4 bytes
  const finalTriBuffer = triPos.buffer.slice(0, usedTriFloats * 4);

  // Transfer merged buffers to main thread
  self.postMessage({
    lines: { buffer: finalLineBuffer, floatCount: usedLineFloats }, // floatCount = floats, not vertices
    tris: { buffer: finalTriBuffer, floatCount: usedTriFloats }
  }, [finalLineBuffer, finalTriBuffer]);
};