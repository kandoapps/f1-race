// Руль болида игрока из public/models/steering.glb (Blender, _materials/steering-10-12/build.py): карбоновый корпус «бабочкой»,
// резиновые ручки, экран (sw_screen, UV 0..1 на прямоугольник — сюда можно вывести картинку), полоса светодиодов оборотов
// (sw_leds, u = номер светодиода / 16), кнопки, ротари, лепестки и быстросъёмная ступица сзади. Оси модели — оси узла
// steering_wheel из car.js: X поперёк, Y вверх по рулю, +Z к пилоту; ось ручек — X = ±grip, Y = −0,01 (метки grip_L/grip_R).
// Нет файла — остаётся руль из модели болида.
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { TUNING } from './tuning.js'

let tpl = null
const LEDS = 15

export async function loadSteering(maxAniso = 1) {
  try {
    const g = await new GLTFLoader().loadAsync('/models/steering.glb')
    g.scene.traverse((o) => {
      if (!o.isMesh) return
      o.castShadow = true
      o.receiveShadow = true
      for (const k of ['map', 'normalMap']) if (o.material[k]) o.material[k].anisotropy = maxAniso
    })
    tpl = g.scene
  } catch {
    tpl = null
  }
  return tpl
}

// Если в модели болида нет деталей руля (sw_*), ось ставим сами: перед пилотом, ниже глаз (cam_onboard), лицом к груди
export function steeringPivot(carRoot, onboard) {
  if (!tpl || !onboard) return null
  const pivot = new THREE.Group()
  pivot.name = 'steering_wheel'
  pivot.position.copy(onboard.position).add(new THREE.Vector3(0, -0.293, 0.425))
  // X руля — к −X болида, Y — вверх с наклоном на пилота, Z — к пилоту (как у оси из деталей руля в car.js)
  pivot.quaternion.setFromEuler(new THREE.Euler(-0.33, Math.PI, 0))
  carRoot.add(pivot)
  return { pivot, base: pivot.quaternion.clone(), axis: new THREE.Vector3(0, 0, 1).applyQuaternion(pivot.quaternion), grip: 0.118 }
}

// Ставит руль на ось sw.pivot, прячет старые детали (parts), берёт точку хвата из модели. Добавляет sw.leds(rpm 0..1).
export function mountSteering(sw, parts = []) {
  if (!tpl || !sw) return false
  const wheel = tpl.clone(true)
  wheel.name = 'steering_model'
  for (const o of parts) o.visible = false
  sw.pivot.add(wheel)
  const g = wheel.getObjectByName('grip_L')
  if (g) sw.grip = Math.abs(g.position.x)
  // светодиоды: своя картинка 16×1, горят первые n (как полоса оборотов на HUD); меняется, только когда меняется n
  const ledMesh = wheel.getObjectByName('sw_leds')
  if (ledMesh) {
    const mat = ledMesh.material.clone()
    ledMesh.material = mat
    const colors = []
    for (let i = 0; i < 16; i++) colors.push(i >= LEDS ? [0, 0, 0] : i < 5 ? [30, 255, 60] : i < 10 ? [255, 20, 20] : [50, 110, 255])
    const data = new Uint8Array(16 * 4)
    const tex = new THREE.DataTexture(data, 16, 1)
    tex.magFilter = tex.minFilter = THREE.NearestFilter
    tex.colorSpace = THREE.SRGBColorSpace
    mat.map = null
    mat.color.set(0x1a1c20)
    mat.emissive.set(0xffffff)
    mat.emissiveMap = tex
    mat.emissiveIntensity = 3
    mat.needsUpdate = true
    let lit = -1
    sw.leds = (rpm) => {
      const n = Math.round(Math.min(1, Math.max(0, (rpm - 0.55) / 0.45)) * LEDS)
      if (n === lit) return
      lit = n
      for (let i = 0; i < 16; i++) {
        const c = colors[i]
        const k = i < n ? 1 : 0
        data[i * 4] = c[0] * k
        data[i * 4 + 1] = c[1] * k
        data[i * 4 + 2] = c[2] * k
        data[i * 4 + 3] = 255
      }
      tex.needsUpdate = true
    }
    sw.leds(0)
  }
  // ручки — чёрная матовая резина: отражения неба почти не берут (иначе светлый отлив)
  const grip = wheel.getObjectByName('sw_grip')
  if (grip) {
    grip.material = grip.material.clone()
    grip.material.envMapIntensity = 0.3
  }
  const ready = document.fonts?.load ? Promise.all([document.fonts.load('900 64px "Titillium Web"'), document.fonts.load('700 20px "Titillium Web"')]).catch(() => {}) : Promise.resolve()
  mountScreen(wheel, sw, ready)
  mountDecal(wheel, ready)
  return true
}

// Экран руля: передача, скорость, обороты, режим батареи и заряд (как на табло). Свой холст → CanvasTexture; перерисовка только
// при смене значений и не чаще 15 раз в секунду (sw.screen(state) зовёт car.js в sync)
const SCR_W = 512
const SCR_H = 296 // пропорция экрана модели 86 × 50 мм
const MODE_COL = { harvest: '#3aa0ff', balanced: '#9aa3b2', hotlap: '#ffb020', overtake: '#2fd06b', boost: '#2fd06b', empty: '#e10600' }
function mountScreen(wheel, sw, ready) {
  const mesh = wheel.getObjectByName('sw_screen')
  if (!mesh || typeof document === 'undefined') return
  const cv = document.createElement('canvas')
  cv.width = SCR_W
  cv.height = SCR_H
  const ctx = cv.getContext('2d')
  const tex = new THREE.CanvasTexture(cv)
  tex.flipY = false // UV из glTF: верх картинки — верх экрана
  tex.colorSpace = THREE.SRGBColorSpace
  // без мипмапов: экран перерисовывается до 15 раз в секунду, и каждая перерисовка пересчитывала бы все уменьшенные копии
  // в видеокарте (подлагивание на ходу, 10.12); экран всегда близко к камере, мипмапы ему не нужны
  tex.generateMipmaps = false
  tex.minFilter = THREE.LinearFilter
  const mat = mesh.material.clone()
  mesh.material = mat
  mat.map = tex
  mat.emissiveMap = tex
  mat.color.set(0x000000) // светится сам; стекло даёт блик
  mat.emissive.set(0xffffff)
  mat.emissiveIntensity = 1.15
  mat.needsUpdate = true
  const last = { gear: null, speed: -1, mode: '', batt: -1, rpm: -1, t: -1e9 }
  const font = (w, px) => `${w} ${px}px "Titillium Web", system-ui, sans-serif`
  function draw() {
    const { gear, speed, mode, batt, rpm } = last
    ctx.fillStyle = '#05070b'
    ctx.fillRect(0, 0, SCR_W, SCR_H)
    // верх: режим батареи и заряд
    const col = MODE_COL[mode] || '#9aa3b2'
    ctx.fillStyle = col
    ctx.fillRect(0, 0, 8, 46)
    ctx.fillStyle = '#fff'
    ctx.font = font(700, 30)
    ctx.textBaseline = 'alphabetic'
    ctx.textAlign = 'left'
    const name = mode === 'boost' ? 'РЕЖИМ ОБГОНА' : mode === 'empty' ? 'БАТАРЕЯ ПУСТА' : (TUNING.ersModes[mode]?.name ?? '').toUpperCase()
    ctx.fillText(name, 20, 34)
    ctx.textAlign = 'right'
    ctx.fillText(batt + '%', SCR_W - 14, 34)
    ctx.fillStyle = '#1a1e26'
    ctx.fillRect(14, 50, SCR_W - 28, 14)
    ctx.fillStyle = batt < 15 ? '#e10600' : col
    ctx.fillRect(14, 50, ((SCR_W - 28) * batt) / 100, 14)
    // середина: передача
    ctx.fillStyle = '#10141b'
    ctx.fillRect(184, 78, 144, 206)
    ctx.fillStyle = '#fff'
    ctx.textAlign = 'center'
    ctx.font = font(900, 190)
    ctx.fillText(String(gear), 256, 254)
    // слева скорость, справа обороты
    ctx.font = font(700, 22)
    ctx.fillStyle = '#8b93a3'
    ctx.textAlign = 'left'
    ctx.fillText('КМ/Ч', 16, 112)
    ctx.textAlign = 'right'
    ctx.fillText('ОБ/МИН', SCR_W - 16, 112)
    ctx.fillStyle = '#fff'
    ctx.font = font(900, 76)
    ctx.textAlign = 'left'
    ctx.fillText(String(speed), 12, 192)
    ctx.font = font(900, 50)
    ctx.textAlign = 'right'
    ctx.fillText(String(rpm), SCR_W - 12, 180)
    // полоска оборотов под числом
    const r = Math.min(1, rpm / 12000)
    ctx.fillStyle = '#1a1e26'
    ctx.fillRect(340, 214, 158, 10)
    ctx.fillStyle = r > 0.92 ? '#3a6dff' : r > 0.78 ? '#e10600' : '#2fd06b'
    ctx.fillRect(340, 214, 158 * r, 10)
    tex.needsUpdate = true
  }
  sw.screen = (state) => {
    const ers = TUNING.ersModes[state.ersMode]
    const mode = state.boosting ? 'boost' : state.battery < 0.02 && ers?.deploy > 0 ? 'empty' : state.ersMode
    const speed = Math.max(0, Math.round(state.speedKmh))
    const batt = Math.round(state.battery * 100)
    const rpm = Math.round((state.rpm * 12000) / 100) * 100
    if (state.gear === last.gear && speed === last.speed && mode === last.mode && batt === last.batt && rpm === last.rpm) return
    const now = performance.now()
    if (now - last.t < 66) return // не чаще 15 раз в секунду
    last.t = now
    last.gear = state.gear
    last.speed = speed
    last.mode = mode
    last.batt = batt
    last.rpm = rpm
    draw()
  }
  sw.screen({ ersMode: 'balanced', boosting: false, battery: 1, speedKmh: 0, rpm: 0, gear: 'N' })
  ready.then(() => {
    last.t = 0
    draw()
  })
}

// Наклейка на лицо корпуса: подписи кнопок и крутилок, шкалы крутилок, кант по краю. Данные — из модели (extras узла steering)
function mountDecal(wheel, ready) {
  const mesh = wheel.getObjectByName('sw_labels')
  const raw = wheel.getObjectByName('steering')?.userData?.sw_decal
  if (!mesh) return
  if (!raw || typeof document === 'undefined') {
    mesh.visible = false
    return
  }
  const d = JSON.parse(raw)
  const [x0, y0, x1, y1] = d.rect
  const W = 1536
  const H = Math.round((W * (y1 - y0)) / (x1 - x0))
  const k = W / (x1 - x0)
  const X = (x) => (x - x0) * k
  const Y = (y) => (y1 - y) * k
  const cv = document.createElement('canvas')
  cv.width = W
  cv.height = H
  const ctx = cv.getContext('2d')
  const tex = new THREE.CanvasTexture(cv)
  tex.flipY = false
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 8
  const mat = new THREE.MeshStandardMaterial({ map: tex, transparent: true, depthWrite: false, roughness: 0.55, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })
  mat.name = 'sw_labels'
  mesh.material = mat
  mesh.renderOrder = 2
  mesh.castShadow = false
  // кант: контур корпуса, сдвинутый внутрь на 3,5 мм (по биссектрисам углов)
  const o = d.outline
  const inset = []
  for (let i = 0; i < o.length; i++) {
    const a = o[(i - 1 + o.length) % o.length]
    const b = o[i]
    const c = o[(i + 1) % o.length]
    let nx = -(b[1] - a[1]) - (c[1] - b[1])
    let ny = b[0] - a[0] + (c[0] - b[0])
    const l = Math.hypot(nx, ny) || 1
    // направление внутрь — к центру
    const s = nx * -b[0] + ny * -b[1] > 0 ? 1 : -1
    inset.push([b[0] + (s * nx * 0.0035) / l, b[1] + (s * ny * 0.0035) / l])
  }
  function draw() {
    ctx.clearRect(0, 0, W, H)
    ctx.beginPath()
    inset.forEach(([x, y], i) => (i ? ctx.lineTo(X(x), Y(y)) : ctx.moveTo(X(x), Y(y))))
    ctx.closePath()
    ctx.lineWidth = 0.0008 * k
    ctx.strokeStyle = 'rgba(200, 206, 216, 0.45)'
    ctx.stroke()
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = 'rgba(238, 240, 244, 0.95)'
    for (const [t, x, y, size] of d.labels) {
      if (!t) continue
      ctx.font = `900 ${Math.round(size * k)}px "Titillium Web", system-ui, sans-serif`
      ctx.fillText(t, X(x), Y(y))
    }
    // шкалы крутилок: цифры по дуге 240° (сверху или снизу) и риски
    for (const [x, y, r, steps, bottom] of d.rotaries) {
      const rr = r + 0.0047
      ctx.font = `900 ${Math.round(0.0021 * k)}px "Titillium Web", system-ui, sans-serif`
      for (let i = 0; i < steps; i++) {
        const t = i / (steps - 1)
        const a = ((bottom ? 150 + 240 * t : 210 - 240 * t) * Math.PI) / 180
        ctx.fillText(String(i + 1), X(x + rr * Math.cos(a)), Y(y + rr * Math.sin(a)))
        const r0 = r + 0.0021
        const r1 = r + 0.0029
        ctx.beginPath()
        ctx.moveTo(X(x + r0 * Math.cos(a)), Y(y + r0 * Math.sin(a)))
        ctx.lineTo(X(x + r1 * Math.cos(a)), Y(y + r1 * Math.sin(a)))
        ctx.lineWidth = 0.0003 * k
        ctx.strokeStyle = 'rgba(238, 240, 244, 0.8)'
        ctx.stroke()
      }
    }
    tex.needsUpdate = true
  }
  draw()
  ready.then(draw)
}
