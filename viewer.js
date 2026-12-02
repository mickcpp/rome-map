const canvas = document.querySelector("#map");
const context = canvas.getContext("2d", { alpha: true, desynchronized: true });
const hint = document.querySelector("#hint");
const notice = document.querySelector("#notice");
const tileRoot = new URL("./tiles/", import.meta.url);

const maxScale = 2.2;
const cacheLimit = 56;
const tileCache = new Map();
const pointers = new Map();

let manifest;
let levels = [];
let width = 0;
let height = 0;
let pixelRatio = 1;
let camera = { x: 0, y: 0, scale: 0 };
let fitScale = 0;
let frame = 0;
let pendingFrame = 0;
let gesture = null;
let lastTap = null;
let suppressTap = false;
let hideHintTimer;

function showNotice(message) {
  notice.textContent = message;
  notice.hidden = false;
}

function hideHint() {
  hint.classList.add("is-hidden");
  clearTimeout(hideHintTimer);
}

function requestDraw() {
  if (pendingFrame) return;
  pendingFrame = requestAnimationFrame(() => {
    pendingFrame = 0;
    draw();
  });
}

function clampCamera() {
  if (!manifest || !width || !height || !camera.scale) return;
  camera.scale = Math.max(fitScale, Math.min(maxScale, camera.scale));
  const visibleWidth = width / camera.scale;
  const visibleHeight = height / camera.scale;
  camera.x = visibleWidth >= manifest.width
    ? manifest.width / 2
    : Math.max(visibleWidth / 2, Math.min(manifest.width - visibleWidth / 2, camera.x));
  camera.y = visibleHeight >= manifest.height
    ? manifest.height / 2
    : Math.max(visibleHeight / 2, Math.min(manifest.height - visibleHeight / 2, camera.y));
}

function fitMap() {
  if (!manifest || !width || !height) return;
  fitScale = Math.min((width - 48) / manifest.width, (height - 48) / manifest.height);
  fitScale = Math.max(0.001, fitScale);
  camera = { x: manifest.width / 2, y: manifest.height / 2, scale: fitScale };
  requestDraw();
}

function resize() {
  const rect = canvas.getBoundingClientRect();
  width = rect.width;
  height = rect.height;
  pixelRatio = Math.min(window.devicePixelRatio || 1, 2.5);
  canvas.width = Math.max(1, Math.round(width * pixelRatio));
  canvas.height = Math.max(1, Math.round(height * pixelRatio));
  context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";

  if (!manifest) return;
  if (!camera.scale) {
    fitMap();
  } else {
    fitScale = Math.min((width - 48) / manifest.width, (height - 48) / manifest.height);
    fitScale = Math.max(0.001, fitScale);
    clampCamera();
    requestDraw();
  }
}

function worldAt(screenX, screenY) {
  return {
    x: camera.x + (screenX - width / 2) / camera.scale,
    y: camera.y + (screenY - height / 2) / camera.scale,
  };
}

function zoomAt(screenX, screenY, nextScale) {
  if (!manifest) return;
  const anchor = worldAt(screenX, screenY);
  camera.scale = Math.max(fitScale, Math.min(maxScale, nextScale));
  camera.x = anchor.x - (screenX - width / 2) / camera.scale;
  camera.y = anchor.y - (screenY - height / 2) / camera.scale;
  clampCamera();
  requestDraw();
}

function zoomBy(factor) {
  zoomAt(width / 2, height / 2, camera.scale * factor);
  hideHint();
}

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function midpoint(a, b) {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

function beginPinch() {
  const pair = [...pointers.values()].slice(0, 2);
  const mid = midpoint(pair[0], pair[1]);
  gesture = {
    kind: "pinch",
    startDistance: Math.max(1, distance(pair[0], pair[1])),
    startScale: camera.scale,
    anchor: worldAt(mid.x, mid.y),
  };
}

function pointerPosition(event) {
  const rect = canvas.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

function pointerDown(event) {
  if (event.pointerType === "mouse" && event.button !== 0) return;
  if (event.cancelable) event.preventDefault();
  try { canvas.setPointerCapture(event.pointerId); } catch { }
  const point = pointerPosition(event);
  pointers.set(event.pointerId, point);
  hideHint();

  if (pointers.size >= 2) {
    suppressTap = true;
    lastTap = null;
    beginPinch();
  } else {
    gesture = {
      kind: "pan",
      startX: point.x,
      startY: point.y,
      startCameraX: camera.x,
      startCameraY: camera.y,
      moved: false,
    };
  }
}

function pointerMove(event) {
  if (!pointers.has(event.pointerId)) return;
  if (event.cancelable) event.preventDefault();
  pointers.set(event.pointerId, pointerPosition(event));

  if (pointers.size >= 2) {
    const pair = [...pointers.values()].slice(0, 2);
    if (gesture?.kind !== "pinch") beginPinch();
    const mid = midpoint(pair[0], pair[1]);
    camera.scale = Math.max(fitScale, Math.min(maxScale,
      gesture.startScale * distance(pair[0], pair[1]) / gesture.startDistance));
    camera.x = gesture.anchor.x - (mid.x - width / 2) / camera.scale;
    camera.y = gesture.anchor.y - (mid.y - height / 2) / camera.scale;
    clampCamera();
    requestDraw();
    return;
  }

  if (gesture?.kind === "pan") {
    const point = pointers.get(event.pointerId);
    if (Math.hypot(point.x - gesture.startX, point.y - gesture.startY) > 6) gesture.moved = true;
    camera.x = gesture.startCameraX - (point.x - gesture.startX) / camera.scale;
    camera.y = gesture.startCameraY - (point.y - gesture.startY) / camera.scale;
    clampCamera();
    requestDraw();
  }
}

function pointerUp(event) {
  if (event.cancelable) event.preventDefault();
  const point = pointers.has(event.pointerId) ? pointerPosition(event) : null;
  const moved = point && gesture?.kind === "pan"
    ? Math.hypot(point.x - gesture.startX, point.y - gesture.startY) > 7
    : false;
  const tapCandidate = event.type === "pointerup" && !suppressTap && gesture?.kind === "pan" && !gesture.moved && !moved;
  if (point) pointers.set(event.pointerId, point);
  pointers.delete(event.pointerId);

  if (pointers.size === 1) {
    const remaining = [...pointers.values()][0];
    gesture = {
      kind: "pan",
      startX: remaining.x,
      startY: remaining.y,
      startCameraX: camera.x,
      startCameraY: camera.y,
      moved: suppressTap,
    };
  } else {
    gesture = null;
  }

  if (point && tapCandidate && pointers.size === 0 && event.pointerType === "touch") {
    const now = performance.now();
    if (lastTap && now - lastTap.time < 320 && distance(point, lastTap) < 22) {
      zoomAt(point.x, point.y, camera.scale * 1.7);
      hideHint();
      lastTap = null;
    } else {
      lastTap = { x: point.x, y: point.y, time: now };
    }
  } else if (pointers.size === 0) {
    lastTap = null;
  }
  if (pointers.size === 0) suppressTap = false;
}

function selectLevel() {
  const wanted = camera.scale * pixelRatio;
  for (const level of levels) {
    const factor = Math.sqrt(level.scaleX * level.scaleY);
    if (factor >= wanted) return level;
  }
  return levels[levels.length - 1];
}

function getTile(level, x, y) {
  const key = `${level.id}/${x}_${y}`;
  let tile = tileCache.get(key);
  if (tile) {
    tile.lastUsed = frame;
    return tile;
  }

  const image = new Image();
  image.decoding = "async";
  tile = { image, state: "loading", lastUsed: frame };
  tileCache.set(key, tile);
  image.onload = () => {
    tile.state = "ready";
    requestDraw();
  };
  image.onerror = () => {
    tile.state = "error";
    requestDraw();
  };
  image.src = new URL(`${level.id}/${x}_${y}.jpg`, tileRoot).href;
  return tile;
}

function drawLevel(level) {
  const size = manifest.tileSize;
  const viewLeft = Math.max(0, camera.x - width / (2 * camera.scale));
  const viewTop = Math.max(0, camera.y - height / (2 * camera.scale));
  const viewRight = Math.min(manifest.width, camera.x + width / (2 * camera.scale));
  const viewBottom = Math.min(manifest.height, camera.y + height / (2 * camera.scale));
  const levelLeft = viewLeft * level.scaleX;
  const levelTop = viewTop * level.scaleY;
  const levelRight = viewRight * level.scaleX;
  const levelBottom = viewBottom * level.scaleY;
  const minX = Math.max(0, Math.floor(levelLeft / size));
  const minY = Math.max(0, Math.floor(levelTop / size));
  const maxX = Math.min(Math.ceil(level.width / size) - 1, Math.floor(Math.max(0, levelRight - 0.01) / size));
  const maxY = Math.min(Math.ceil(level.height / size) - 1, Math.floor(Math.max(0, levelBottom - 0.01) / size));

  for (let tileY = minY; tileY <= maxY; tileY++) {
    for (let tileX = minX; tileX <= maxX; tileX++) {
      const tile = getTile(level, tileX, tileY);
      if (tile.state !== "ready") continue;

      const levelX = tileX * size;
      const levelY = tileY * size;
      const tileWidth = Math.min(size, level.width - levelX);
      const tileHeight = Math.min(size, level.height - levelY);
      const fullX = levelX / level.scaleX;
      const fullY = levelY / level.scaleY;
      const fullWidth = tileWidth / level.scaleX;
      const fullHeight = tileHeight / level.scaleY;
      const drawX = (fullX - camera.x) * camera.scale + width / 2;
      const drawY = (fullY - camera.y) * camera.scale + height / 2;
      const drawWidth = fullWidth * camera.scale;
      const drawHeight = fullHeight * camera.scale;
      context.drawImage(tile.image, drawX - 0.35, drawY - 0.35, drawWidth + 0.7, drawHeight + 0.7);
    }
  }
}

function trimCache() {
  if (tileCache.size <= cacheLimit) return;
  const ready = [...tileCache.entries()]
    .filter(([, tile]) => tile.state !== "loading")
    .sort((a, b) => a[1].lastUsed - b[1].lastUsed);
  while (tileCache.size > cacheLimit && ready.length) {
    tileCache.delete(ready.shift()[0]);
  }
}

function draw() {
  frame++;
  context.clearRect(0, 0, width, height);
  if (!manifest || !camera.scale) return;

  const mapLeft = (0 - camera.x) * camera.scale + width / 2;
  const mapTop = (0 - camera.y) * camera.scale + height / 2;
  const mapWidth = manifest.width * camera.scale;
  const mapHeight = manifest.height * camera.scale;

  context.save();
  context.shadowColor = "rgb(58 45 29 / 22%)";
  context.shadowBlur = 16;
  context.shadowOffsetY = 5;
  context.fillStyle = "#faf6eb";
  context.fillRect(mapLeft - 7, mapTop - 7, mapWidth + 14, mapHeight + 14);
  context.restore();

  context.save();
  context.lineWidth = 1;
  context.strokeStyle = "rgb(141 107 59 / 46%)";
  context.strokeRect(mapLeft - 4, mapTop - 4, mapWidth + 8, mapHeight + 8);
  context.strokeStyle = "rgb(255 255 255 / 84%)";
  context.strokeRect(mapLeft - 2, mapTop - 2, mapWidth + 4, mapHeight + 4);
  context.beginPath();
  context.rect(mapLeft, mapTop, mapWidth, mapHeight);
  context.clip();
  const selected = selectLevel();
  const selectedIndex = levels.indexOf(selected);
  for (let index = 0; index <= selectedIndex; index++) drawLevel(levels[index]);
  context.restore();
  trimCache();
}

canvas.addEventListener("pointerdown", pointerDown, { passive: false });
canvas.addEventListener("pointermove", pointerMove, { passive: false });
canvas.addEventListener("pointerup", pointerUp, { passive: false });
canvas.addEventListener("pointercancel", pointerUp, { passive: false });

for (const name of ["gesturestart", "gesturechange", "gestureend"]) {
  canvas.addEventListener(name, (event) => event.preventDefault(), { passive: false });
}

canvas.addEventListener("wheel", (event) => {
  event.preventDefault();
  const rect = canvas.getBoundingClientRect();
  zoomAt(event.clientX - rect.left, event.clientY - rect.top,
    camera.scale * Math.exp(-event.deltaY * 0.0012));
  hideHint();
}, { passive: false });

canvas.addEventListener("dblclick", (event) => {
  const rect = canvas.getBoundingClientRect();
  zoomAt(event.clientX - rect.left, event.clientY - rect.top, camera.scale * 1.7);
  hideHint();
});

document.querySelector("#zoom-in").addEventListener("click", () => zoomBy(1.55));
document.querySelector("#zoom-out").addEventListener("click", () => zoomBy(1 / 1.55));
document.querySelector("#fit-map").addEventListener("click", () => { fitMap(); hideHint(); });

window.addEventListener("keydown", (event) => {
  if (["+", "="].includes(event.key)) { event.preventDefault(); zoomBy(1.55); }
  else if (["-", "_"].includes(event.key)) { event.preventDefault(); zoomBy(1 / 1.55); }
  else if (event.key === "0" || event.key.toLowerCase() === "f") { event.preventDefault(); fitMap(); }
});

new ResizeObserver(resize).observe(canvas);
resize();

try {
  const response = await fetch(new URL("./tiles/manifest.json", import.meta.url));
  if (!response.ok) throw new Error("manifest non disponibile");
  manifest = await response.json();
  levels = manifest.levels;
  if (!Array.isArray(levels) || !levels.length) throw new Error("piramide immagine vuota");
  resize();
  hideHintTimer = setTimeout(hideHint, 6500);
} catch (error) {
  showNotice("Non riesco a caricare la mappa. Riapri la pagina per riprovare.");
  console.error(error);
}
