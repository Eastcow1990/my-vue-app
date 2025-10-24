import earcut from 'earcut';

// WebMercator projection (meters)
const RADIUS = 6378137;
const MAX_MERCATOR_LAT = 85.0511287798066;

// safe lon/lat -> mercator with validation and clamping
function lonLatToMercatorSafe(lon, lat) {
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null;
  // clamp latitude to Mercator valid range to avoid Infinity
  if (lat > MAX_MERCATOR_LAT) lat = MAX_MERCATOR_LAT;
  if (lat < -MAX_MERCATOR_LAT) lat = -MAX_MERCATOR_LAT;
  const lonRad = lon * Math.PI / 180;
  const latRad = lat * Math.PI / 180;
  const x = RADIUS * lonRad;
  const y = RADIUS * Math.log(Math.tan(Math.PI / 4 + latRad / 2));
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return [x, y];
}

self.addEventListener('message', async (ev) => {
  const msg = ev.data;
  if (!msg || (msg.cmd !== 'parse' && msg.cmd !== 'parseBuffer' && msg.cmd !== 'parseFromGeo')) return;

  try {
    let data;
    if (msg.cmd === 'parse') {
      if (!msg.url) throw new Error('No url provided for parse');
      const r = await fetch(msg.url);
      if (!r.ok) throw new Error('Fetch failed: ' + r.status);
      data = await r.json();
    } else if (msg.cmd === 'parseBuffer') {
      const buf = msg.buffer;
    
      const text = new TextDecoder('utf-8').decode(buf);
      data = JSON.parse(text);
      console.log(data)
    } else if (msg.cmd === 'parseFromGeo') {
      data = msg.geojson;
    }

    // Normalize features
    const features = data && data.type === 'FeatureCollection'
      ? data.features || []
      : data && data.type === 'Feature'
        ? [data]
        : [{ type: 'Feature', geometry: data }];

    // accumulate
    const polyPositions = [];
    const polyIndices = [];
    let polyVertexOffset = 0;

    const lineSegmentPositions = [];
    const pointPositions = [];

    // debug counters
    let skippedRings = 0;
    let skippedPoints = 0;

    for (let fi = 0; fi < features.length; fi++) {
      const feat = features[fi];
      const geom = feat && feat.geometry;
      if (!geom) continue;
      const t = geom.type;

      if (t === 'Polygon' || t === 'MultiPolygon') {
        const polygons = t === 'Polygon' ? [geom.coordinates] : geom.coordinates;
        for (const poly of polygons) {
          if (!Array.isArray(poly) || poly.length === 0) continue;
          const flatXY = [];
          const holeIndices = [];
          let vertexCountThisPoly = 0;
          let firstValidRingAdded = false;

          for (let r = 0; r < poly.length; r++) {
            const ring = poly[r];
            if (!Array.isArray(ring) || ring.length === 0) {
              skippedRings++;
              continue;
            }
            // build cleaned ring
            const cleanRing = [];
            for (let i = 0; i < ring.length; i++) {
              const coord = ring[i];
              if (!Array.isArray(coord) || coord.length < 2) continue;
              const lon = Number(coord[0]);
              const lat = Number(coord[1]);
              const merc = lonLatToMercatorSafe(lon, lat);
              if (!merc) continue;
              cleanRing.push(merc);
            }
            if (cleanRing.length < 3) {
              skippedRings++;
              continue;
            }
            // if this is not the first valid ring, mark hole index as current vertex count
            if (firstValidRingAdded) {
              holeIndices.push(flatXY.length / 2);
            } else {
              firstValidRingAdded = true;
            }
            // append ring coords
            for (const [x, y] of cleanRing) {
              flatXY.push(x, y);
              polyPositions.push(x, y, 0);
              vertexCountThisPoly++;
            }
          } // end for rings

          if (flatXY.length >= 6) { // at least 3 vertices
            try {
              const indices = earcut(flatXY, holeIndices, 2);
              for (let idx of indices) {
                polyIndices.push(polyVertexOffset + idx);
              }
              polyVertexOffset += vertexCountThisPoly;
            } catch (e) {
              // earcut failed for this polygon ¡ª skip it
              console.warn('earcut failed for a polygon, skipping', e);
              // do not increment polyVertexOffset since we didn't add those vertices
            }
          } else {
            // nothing valid in this polygon
            // (vertexCountThisPoly not added)
          }
        } // end polygons loop

      } else if (t === 'LineString' || t === 'MultiLineString') {
        const lines = t === 'LineString' ? [geom.coordinates] : geom.coordinates;
        for (const line of lines) {
          if (!line || !Array.isArray(line) || line.length < 2) continue;
          // build cleaned points
          const cleanPts = [];
          for (let i = 0; i < line.length; i++) {
            const coord = line[i];
            if (!Array.isArray(coord) || coord.length < 2) continue;
            const x = Number(coord[0]);
            const y = Number(coord[1]);
            const z = Number(coord[2]);
           // const alt = (coord.length >= 3 && Number.isFinite(Number(coord[2]))) ? Number(coord[2]) : 0;
           // const merc = lonLatToMercatorSafe(lon, lat);
          //  if (!merc) continue;
          //  const [x, y] = merc;
            cleanPts.push([x, y, z]); // ´æ´¢ÈýÔª×é
          }
          if (cleanPts.length < 2) continue;
          // create line segments (pairs)
          for (let i = 0; i < cleanPts.length - 1; i++) {
            const [x0, y0, z0] = cleanPts[i];
            const [x1, y1, z1] = cleanPts[i + 1];
            lineSegmentPositions.push(x0, y0, z0);
            lineSegmentPositions.push(x1, y1, z1);
          }
        }
      } else if (t === 'Point' || t === 'MultiPoint') {
        const pts = t === 'Point' ? [geom.coordinates] : geom.coordinates;
        for (const p of pts) {
          if (!Array.isArray(p) || p.length < 2) {
            skippedPoints++;
            continue;
          }
          const lon = Number(p[0]);
          const lat = Number(p[1]);
          const alt = (p.length >= 3 && Number.isFinite(Number(p[2]))) ? Number(p[2]) : 0;
          const merc = lonLatToMercatorSafe(lon, lat);
          if (!merc) {
            skippedPoints++;
            continue;
          }
          const [x, y] = merc;
          pointPositions.push(x, y, alt);
        }
      } else if (t === 'GeometryCollection' && Array.isArray(geom.geometries)) {
        // append sub-geometries into features to process them
        for (const g of geom.geometries) {
          features.push({ type: 'Feature', geometry: g, properties: feat.properties });
        }
      } else {
        // unsupported geometry type ¡ª skip
      }
    } // end features loop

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

    // send back
    self.postMessage({
      ok: true,
      meta: { skippedRings, skippedPoints },
      poly: { positions: polyPosArr, indices: polyIdxArr },
      lines: { positions: linePosArr },
      points: { positions: pointPosArr }
    }, transfers);

  } catch (err) {
    self.postMessage({ ok: false, error: (err && err.message) ? err.message : String(err) });
  }
});