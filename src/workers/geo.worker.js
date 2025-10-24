// src/workers/geo.worker.js
import earcut from 'earcut';

// WebMercator projection (meters)
const RADIUS = 6378137;
function lonLatToMercator(lon, lat) {
  const lonRad = lon * Math.PI / 180;
  const latRad = lat * Math.PI / 180;
  const x = RADIUS * lonRad;
  const y = RADIUS * Math.log(Math.tan(Math.PI / 4 + latRad / 2));
  return [x, y];
}

self.addEventListener('message', async (ev) => {
  const msg = ev.data;
  if (!msg || (msg.cmd !== 'parse' && msg.cmd !== 'parseBuffer' && msg.cmd !== 'parseFromGeo')) return;

  try {
    let data;
    if (msg.cmd === 'parse') {
      // fetch by url
      if (!msg.url) throw new Error('No url provided for parse');
      const r = await fetch(msg.url);
      if (!r.ok) throw new Error('Fetch failed: ' + r.status);
      data = await r.json();
    } else if (msg.cmd === 'parseBuffer') {
      // msg.buffer is ArrayBuffer (transferred)
      const buf = msg.buffer;
      const text = new TextDecoder('utf-8').decode(buf);
      data = JSON.parse(text);
    } else if (msg.cmd === 'parseFromGeo') {
      data = msg.geojson;
    }

    // Now same processing as before
    const features = data.type === 'FeatureCollection' ? data.features
      : data.type === 'Feature' ? [data]
      : [{ type: 'Feature', geometry: data }];

    // accumulate
    const polyPositions = [];
    const polyIndices = [];
    let polyVertexOffset = 0;

    const lineSegmentPositions = [];
    const pointPositions = [];

    // iterate features (note: geometry collections pushed back to features list)
    for (let fi = 0; fi < features.length; fi++) {
      const feat = features[fi];
      const geom = feat.geometry;
      if (!geom) continue;
      const t = geom.type;

      if (t === 'Polygon' || t === 'MultiPolygon') {
        const polygons = t === 'Polygon' ? [geom.coordinates] : geom.coordinates;
        for (const poly of polygons) {
          const flatXY = [];
          const holeIndices = [];
          let vertexCountThisPoly = 0;
          for (let r = 0; r < poly.length; r++) {
            if (r > 0) holeIndices.push(flatXY.length / 2);
            const ring = poly[r];
            for (let i = 0; i < ring.length; i++) {
              const [lon, lat /*, alt*/] = ring[i];
              const [x, y] = lonLatToMercator(lon, lat);
              flatXY.push(x, y);
              polyPositions.push(x, y, 0);
              vertexCountThisPoly++;
            }
          }
          const indices = earcut(flatXY, holeIndices, 2);
          for (let idx of indices) {
            polyIndices.push(polyVertexOffset + idx);
          }
          polyVertexOffset += vertexCountThisPoly;
        }
      } else if (t === 'LineString' || t === 'MultiLineString') {
        const lines = t === 'LineString' ? [geom.coordinates] : geom.coordinates;
        for (const line of lines) {
          if (!line || line.length < 2) continue;
          for (let i = 0; i < line.length - 1; i++) {
            const [lon0, lat0] = line[i];
            const [lon1, lat1] = line[i + 1];
            const [x0, y0] = lonLatToMercator(lon0, lat0);
            const [x1, y1] = lonLatToMercator(lon1, lat1);
            lineSegmentPositions.push(x0, y0, 0);
            lineSegmentPositions.push(x1, y1, 0);
          }
        }
      } else if (t === 'Point' || t === 'MultiPoint') {
        const pts = t === 'Point' ? [geom.coordinates] : geom.coordinates;
        for (const p of pts) {
          const [lon, lat, alt] = p;
          const [x, y] = lonLatToMercator(lon, lat);
          const z = (alt || 0);
          pointPositions.push(x, y, z);
        }
      } else if (t === 'GeometryCollection' && Array.isArray(geom.geometries)) {
        // append sub-geometries into features to process them
        for (const g of geom.geometries) {
          features.push({ type: 'Feature', geometry: g, properties: feat.properties });
        }
      }
    }

    // convert to typed arrays
    const polyPosArr = polyPositions.length ? new Float32Array(polyPositions) : new Float32Array(0);
    const polyIdxArr = polyIndices.length ? new Uint32Array(polyIndices) : new Uint32Array(0);
    const linePosArr = lineSegmentPositions.length ? new Float32Array(lineSegmentPositions) : new Float32Array(0);
    const pointPosArr = pointPositions.length ? new Float32Array(pointPositions) : new Float32Array(0);

    const transfers = [];
    if (polyPosArr.buffer.byteLength) transfers.push(polyPosArr.buffer);
    if (polyIdxArr.buffer.byteLength) transfers.push(polyIdxArr.buffer);
    if (linePosArr.buffer.byteLength) transfers.push(linePosArr.buffer);
    if (pointPosArr.buffer.byteLength) transfers.push(pointPosArr.buffer);

    self.postMessage({
      ok: true,
      poly: { positions: polyPosArr, indices: polyIdxArr },
      lines: { positions: linePosArr },
      points: { positions: pointPosArr }
    }, transfers);
  } catch (err) {
    self.postMessage({ ok: false, error: (err && err.message) ? err.message : String(err) });
  }
}); 