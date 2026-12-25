// Three.js scene orchestrator supporting both the 1:1 逢甲大學 (Feng Chia
// University) free-flight campus and the AeroPark 8-gate time-trial arena.
// Gracefully falls back when WebGL context creation fails so UI, physics,
// collision, and lap timing keep running without throwing.

import * as THREE from 'three';
import {
  ARENA_BOUNDS,
  SPAWN_POSE,
  buildCollisionShapes,
  createCollisionResolver,
  createGateTracker,
} from './collision.js';
import {
  FCU_BOUNDS,
  FCU_SPAWN_POINTS,
  buildFcuCollisionShapes,
  findNearestFcuLandmark,
} from './fcuCampusData.js';
import { buildArenaScene } from './trackBuilder.js';
import { buildFcuScene } from './fcuBuilder.js';
import { createDroneMesh } from './droneMesh.js';
import { createCameraRig } from './cameraRig.js';

const AEROPARK_SPAWN_POINTS = Object.freeze([
  Object.freeze({
    id: 'start',
    zh: '起飛台',
    en: 'Start Pad',
    position: Object.freeze([SPAWN_POSE.position[0], SPAWN_POSE.position[1], SPAWN_POSE.position[2]]),
    yawDeg: SPAWN_POSE.yawDeg,
  }),
]);

function normalizeQuality(q) {
  if (q === 'low' || q === 'medium' || q === 'high') return q;
  return 'high';
}

function normalizeMapId(id) {
  return id === 'aeropark' ? 'aeropark' : 'fcu';
}

function cloneSpawnPoint(sp) {
  return {
    id: sp.id,
    zh: sp.zh,
    en: sp.en,
    position: [sp.position[0], sp.position[1], sp.position[2]],
    yawDeg: sp.yawDeg,
  };
}

function resolveSpawnPoint(mapId, spawnId) {
  if (mapId === 'aeropark') return AEROPARK_SPAWN_POINTS[0];
  if (spawnId) {
    const found = FCU_SPAWN_POINTS.find((s) => s.id === spawnId);
    if (found) return found;
  }
  return FCU_SPAWN_POINTS[0];
}

function makePoseState(spawnPose) {
  const half = (Number(spawnPose?.yawDeg ?? 0) * Math.PI) / 360;
  return {
    position: [spawnPose.position[0], spawnPose.position[1], spawnPose.position[2]],
    quaternion: [0, Math.sin(half), 0, Math.cos(half)],
    velocity: [0, 0, 0],
    motorRpm: [0, 0, 0, 0],
    motorNormalized: [0, 0, 0, 0],
    speedMs: 0,
    armed: false,
    crashed: false,
  };
}

function pixelRatioForQuality(q) {
  const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
  if (q === 'low') return Math.min(dpr, 1.0);
  if (q === 'medium') return Math.min(dpr, 1.5);
  return Math.min(dpr, 2.0);
}

function probeWebGLSupport(container) {
  if (typeof document === 'undefined' || !container) return false;
  try {
    const testCanvas = document.createElement('canvas');
    const gl = testCanvas.getContext('webgl2') || testCanvas.getContext('webgl') || testCanvas.getContext('experimental-webgl');
    if (!gl) return false;
    const ext = gl.getExtension && gl.getExtension('WEBGL_lose_context');
    if (ext && typeof ext.loseContext === 'function') ext.loseContext();
    return true;
  } catch {
    return false;
  }
}

export function createWorld({
  container,
  quality = 'high',
  mapId = 'fcu',
  spawnId = 'track',
} = {}) {
  const aeroShapes = buildCollisionShapes();
  const fcuShapes = buildFcuCollisionShapes();
  const gateTracker = createGateTracker();

  let currentMapId = normalizeMapId(mapId);
  let currentSpawn = resolveSpawnPoint(currentMapId, spawnId);
  let currentQuality = normalizeQuality(quality);
  let cameraMode = 'fpv';
  let cameraConfig = {
    fovDeg: 112,
    tiltDeg: 28,
    dynamicFov: true,
  };
  let elapsedSec = 0;

  function getMap() {
    return currentMapId;
  }

  function getSpawnPoints() {
    const list = currentMapId === 'aeropark' ? AEROPARK_SPAWN_POINTS : FCU_SPAWN_POINTS;
    return list.map(cloneSpawnPoint);
  }

  function getSpawnPose() {
    return {
      position: [currentSpawn.position[0], currentSpawn.position[1], currentSpawn.position[2]],
      yawDeg: currentSpawn.yawDeg,
    };
  }

  function setSpawnPointCore(nextSpawnId) {
    currentSpawn = resolveSpawnPoint(currentMapId, nextSpawnId);
    return getSpawnPose();
  }

  function getCollisionResolver({ crashDamage = false } = {}) {
    if (currentMapId === 'fcu') {
      return createCollisionResolver({
        crashDamage: Boolean(crashDamage),
        shapes: fcuShapes,
        bounds: FCU_BOUNDS,
        spawnPose: getSpawnPose(),
      });
    }
    return createCollisionResolver({
      crashDamage: Boolean(crashDamage),
      shapes: aeroShapes,
      bounds: ARENA_BOUNDS,
      spawnPose: SPAWN_POSE,
    });
  }

  function getNearestLandmark(position) {
    if (currentMapId !== 'fcu') return null;
    return findNearestFcuLandmark(position);
  }

  function checkGateProgress(prevPos, currPos, simTimeSec) {
    if (currentMapId !== 'aeropark') return gateTracker.getRaceState();
    return gateTracker.checkGateProgress(prevPos, currPos, simTimeSec);
  }

  function startTimeTrial(opts = {}) {
    if (currentMapId !== 'aeropark') return gateTracker.getRaceState();
    return gateTracker.startTimeTrial(opts);
  }

  function stopTimeTrial() {
    return gateTracker.stopTimeTrial();
  }

  function getRaceState() {
    return gateTracker.getRaceState();
  }

  // Fallback headless world when WebGL is unavailable
  function createFallbackWorld() {
    return {
      webglSupported: false,
      getMap,
      setMap(nextMapId, nextSpawnId) {
        const normalized = normalizeMapId(nextMapId);
        const changed = normalized !== currentMapId;
        currentMapId = normalized;
        if (changed || nextSpawnId !== undefined) {
          currentSpawn = resolveSpawnPoint(currentMapId, nextSpawnId ?? currentSpawn.id);
        }
        if (currentMapId !== 'aeropark') gateTracker.stopTimeTrial();
        return getSpawnPose();
      },
      getSpawnPoints,
      setSpawnPoint: setSpawnPointCore,
      getSpawnPose,
      getCollisionResolver,
      getNearestLandmark,
      checkGateProgress,
      startTimeTrial,
      stopTimeTrial,
      getRaceState,
      setCameraMode(mode) {
        if (mode === 'fpv' || mode === 'chase' || mode === 'los') cameraMode = mode;
        return cameraMode;
      },
      getCameraMode() {
        return cameraMode;
      },
      setCameraConfig(patch = {}) {
        if (Number.isFinite(patch.fovDeg)) cameraConfig.fovDeg = Math.max(75, Math.min(140, patch.fovDeg));
        if (Number.isFinite(patch.tiltDeg)) cameraConfig.tiltDeg = Math.max(0, Math.min(55, patch.tiltDeg));
        if (typeof patch.dynamicFov === 'boolean') cameraConfig.dynamicFov = patch.dynamicFov;
        return { ...cameraConfig };
      },
      getCameraConfig() {
        return { ...cameraConfig };
      },
      setQuality(q) {
        currentQuality = normalizeQuality(q);
      },
      updateVisuals() {},
      resize() {},
      dispose() {},
    };
  }

  if (!probeWebGLSupport(container)) {
    return createFallbackWorld();
  }

  let renderer = null;
  try {
    renderer = new THREE.WebGLRenderer({
      antialias: currentQuality !== 'low',
      powerPreference: 'high-performance',
      alpha: false,
    });
  } catch {
    return createFallbackWorld();
  }

  let contextLost = false;
  const canvas = renderer.domElement;
  canvas.style.display = 'block';
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.setAttribute('aria-hidden', 'true');

  const onContextLost = (e) => {
    e.preventDefault();
    contextLost = true;
  };
  const onContextRestored = () => {
    contextLost = false;
  };
  canvas.addEventListener('webglcontextlost', onContextLost, false);
  canvas.addEventListener('webglcontextrestored', onContextRestored, false);

  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = currentQuality !== 'low';
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setPixelRatio(pixelRatioForQuality(currentQuality));

  const initW = Math.max(1, container.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 1280));
  const initH = Math.max(1, container.clientHeight || (typeof window !== 'undefined' ? window.innerHeight : 720));
  renderer.setSize(initW, initH, false);
  container.appendChild(canvas);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#c8dce9');

  const camera = new THREE.PerspectiveCamera(cameraConfig.fovDeg, initW / initH, 0.05, 1600);
  const cameraRig = createCameraRig(camera);
  cameraRig.setMode(cameraMode);
  cameraRig.setConfig(cameraConfig);

  const drone = createDroneMesh();
  drone.setCameraTilt(cameraConfig.tiltDeg);
  scene.add(drone.group);

  let activeBuilder = null;
  let activeMapObjects = [];

  function unmountActiveMap() {
    if (activeBuilder) {
      activeBuilder.dispose();
      activeBuilder = null;
    }
    // Remove any children added directly by builders (e.g. AeroPark lights & sky)
    for (let i = 0; i < activeMapObjects.length; i++) {
      const obj = activeMapObjects[i];
      if (obj && obj.parent === scene) scene.remove(obj);
    }
    activeMapObjects = [];
  }

  function mountMap(targetMapId) {
    unmountActiveMap();
    const before = new Set(scene.children);
    if (targetMapId === 'aeropark') {
      scene.background = new THREE.Color('#c8dce9');
      scene.fog = new THREE.Fog('#dfe4df', 72, 235);
      activeBuilder = buildArenaScene(scene);
    } else {
      scene.background = new THREE.Color('#d2e2ed');
      scene.fog = new THREE.Fog('#dbe6ed', 260, 960);
      activeBuilder = buildFcuScene(scene);
    }
    activeMapObjects = scene.children.filter((ch) => !before.has(ch));
    activeBuilder.applyQuality(currentQuality);
  }

  function resetVisualPose() {
    const poseState = makePoseState(getSpawnPose());
    drone.update(poseState, 0);
    cameraRig.update(poseState, 0.016);
    drone.group.visible = cameraMode !== 'fpv';
    if (activeBuilder && currentMapId === 'aeropark') {
      const race = gateTracker.getRaceState();
      activeBuilder.setActiveGate(race.currentGateIndex, race.active, elapsedSec);
    }
    if (!contextLost) renderer.render(scene, camera);
  }

  function setMap(nextMapId, nextSpawnId) {
    const normalized = normalizeMapId(nextMapId);
    const mapChanged = normalized !== currentMapId;
    currentMapId = normalized;
    if (currentMapId !== 'aeropark') {
      gateTracker.stopTimeTrial();
    }
    if (mapChanged || nextSpawnId !== undefined) {
      currentSpawn = resolveSpawnPoint(currentMapId, nextSpawnId ?? currentSpawn.id);
    }
    if (mapChanged || !activeBuilder) {
      mountMap(currentMapId);
    }
    resetVisualPose();
    return getSpawnPose();
  }

  function setSpawnPoint(nextSpawnId) {
    const pose = setSpawnPointCore(nextSpawnId);
    resetVisualPose();
    return pose;
  }

  // Mount initial map and render first sunlit frame immediately
  mountMap(currentMapId);
  resetVisualPose();

  function setCameraMode(mode) {
    cameraMode = cameraRig.setMode(mode);
    drone.group.visible = cameraMode !== 'fpv';
    return cameraMode;
  }

  function getCameraMode() {
    return cameraRig.getMode();
  }

  function setCameraConfig(patch = {}) {
    cameraConfig = cameraRig.setConfig(patch);
    drone.setCameraTilt(cameraConfig.tiltDeg);
    return { ...cameraConfig };
  }

  function getCameraConfig() {
    return cameraRig.getConfig();
  }

  function setQuality(q) {
    currentQuality = normalizeQuality(q);
    renderer.setPixelRatio(pixelRatioForQuality(currentQuality));
    renderer.shadowMap.enabled = currentQuality !== 'low';
    if (activeBuilder) activeBuilder.applyQuality(currentQuality);
    resize();
  }

  function updateVisuals(physicsState, dtSec = 0.016) {
    if (contextLost) return;
    const dt = Math.min(Math.max(dtSec || 0.016, 0), 0.05);
    elapsedSec += dt;

    drone.update(physicsState, dt);
    cameraRig.update(physicsState, dt);
    drone.group.visible = cameraRig.getMode() !== 'fpv';

    if (activeBuilder) {
      if (currentMapId === 'aeropark') {
        const race = gateTracker.getRaceState();
        activeBuilder.setActiveGate(race.currentGateIndex, race.active, elapsedSec);
      }
      activeBuilder.updateAmbient(elapsedSec);
    }

    renderer.render(scene, camera);
  }

  function resize() {
    if (!container) return;
    const w = Math.max(1, container.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 1280));
    const h = Math.max(1, container.clientHeight || (typeof window !== 'undefined' ? window.innerHeight : 720));
    renderer.setSize(w, h, false);
    cameraRig.resize(w, h);
  }

  function dispose() {
    canvas.removeEventListener('webglcontextlost', onContextLost);
    canvas.removeEventListener('webglcontextrestored', onContextRestored);
    unmountActiveMap();
    drone.dispose();
    renderer.dispose();
    if (canvas.parentNode === container) {
      container.removeChild(canvas);
    }
  }

  return {
    webglSupported: true,
    getMap,
    setMap,
    getSpawnPoints,
    setSpawnPoint,
    getSpawnPose,
    getCollisionResolver,
    getNearestLandmark,
    checkGateProgress,
    startTimeTrial,
    stopTimeTrial,
    getRaceState,
    setCameraMode,
    getCameraMode,
    setCameraConfig,
    getCameraConfig,
    setQuality,
    updateVisuals,
    resize,
    dispose,
  };
}
