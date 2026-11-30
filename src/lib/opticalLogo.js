import { ref } from 'vue'

// Optical logo sizing: draws every logo in a set at the same VISUAL weight
// rather than the same box. A tall thin mark and a wide solid one fill a
// square box very differently; this measures each file's ink and scales it.
//
// 1. Draw the logo to a small canvas and find its ink: pixels that are neither
//    transparent nor near-white (the JPG logos carry a white ground).
// 2. Aspect: the ink's width over its height. Equal AREA rather than equal
//    height, so a wide mark gets wider and shorter, a tall one taller and
//    narrower.
// 3. Density: how much of that box is ink. A thin outline mark reads lighter
//    than a solid one, so it gets a little more area (square root, so a very
//    sparse mark isn't blown up).
// 4. Clamp to the box, so nothing is cropped.
//
// Same-origin images only (the partner logos are local assets). Anything that
// fails to measure keeps the default fit.

const BASE = 0.72 // a square, half-ink logo draws at 72% of the box
const REF_DENSITY = 0.5
const cache = new Map()

const measure = (url) =>
  new Promise((resolve) => {
    const img = new Image()
    img.onload = () => {
      const scale = 96 / Math.max(img.naturalWidth, img.naturalHeight)
      const w = Math.max(1, Math.round(img.naturalWidth * scale))
      const h = Math.max(1, Math.round(img.naturalHeight * scale))
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      const ctx = canvas.getContext('2d', { willReadFrequently: true })
      ctx.drawImage(img, 0, 0, w, h)
      let data
      try {
        data = ctx.getImageData(0, 0, w, h).data
      } catch {
        return resolve(null)
      }
      let minX = w, minY = h, maxX = -1, maxY = -1, ink = 0
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4
          const a = data[i + 3]
          const white = data[i] > 235 && data[i + 1] > 235 && data[i + 2] > 235
          if (a > 24 && !white) {
            ink++
            if (x < minX) minX = x
            if (x > maxX) maxX = x
            if (y < minY) minY = y
            if (y > maxY) maxY = y
          }
        }
      }
      if (maxX < 0) return resolve(null)
      const bw = maxX - minX + 1
      const bh = maxY - minY + 1
      resolve({ w, h, bw, bh, density: ink / (bw * bh) })
    }
    img.onerror = () => resolve(null)
    img.src = url
  })

// Returns a ref that fills with `{ width, height }` in px for the <img>, sized
// so the logo's ink sits optically even inside a `box`-px square. Null until
// measured, or if it can't be.
export function opticalLogoSize(url, box) {
  const out = ref(null)
  if (!url || typeof document === 'undefined') return out
  const key = url
  if (!cache.has(key)) cache.set(key, measure(url))
  cache.get(key).then((m) => {
    if (!m) return
    const ratio = m.bw / m.bh
    const area = (BASE * box) ** 2 * Math.sqrt(REF_DENSITY / Math.max(m.density, 0.05))
    let inkW = Math.sqrt(area * ratio)
    let inkH = Math.sqrt(area / ratio)
    const over = Math.max(inkW / box, inkH / box, 1)
    inkW /= over
    inkH /= over
    // The image keeps its own small margin around the ink; scale the whole
    // file by the factor that puts the ink at inkW.
    const f = inkW / m.bw
    out.value = { width: Math.round(m.w * f * 10) / 10, height: Math.round(m.h * f * 10) / 10 }
  })
  return out
}
