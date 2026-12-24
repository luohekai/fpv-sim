// Three.js scene orchestrator tying together the sunlit arena, 5" quadcopter mesh,
// camera rig, analytical collision resolver, and gate time-trial tracker.
// Gracefully falls back when WebGL context creation fails so UI, physics,
// collision, and lap timing keep running without throwing.

import * as THREE from 'three';
import {
  SPAWN_POSE,
  buildCollisionShapes,
  createCollisionResolver,
  createGateTracker,
} from './collision.js';
import { buildArenaScene } from './trackBuilder.js';
import { createDroneMesh } from './droneMesh.js';
import { createCameraRig } from './cameraRig.js';

function normalizeQuality(q) {
  if (q === 'low' || q === 'medium' || q === 'high') return q;
  return 'high';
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

export function createWorld({ container, quality = 'high' } = {}) {
  const sharedShapes = buildCollisionShapes();
  const gateTracker = createGateTracker();

  let currentQuality = normalizeQuality(quality);
  let cameraMode = 'fpv';
  let cameraConfig = {
    fovDeg: 112,
    tiltDeg: 28,
    dynamicFov: true,
  };
  let elapsedSec = 0;

  function getSpawnPose() {
    return {
      position: [SPAWN_POSE.position[0], SPAWN_POSE.position[1], SPAWN_POSE.position[2]],
      yawDeg: SPAWN_POSE.yawDeg,
    };
  }

  function getCollisionResolver({ crashDamage = false } = {}) {
    return createCollisionResolver({
      crashDamage: Boolean(crashDamage),
      shapes: sharedShapes,
    });
  }

  function checkGateProgress(prevPos, currPos, simTimeSec) {
    return gateTracker.checkGateProgress(prevPos, currPos, simTimeSec);
  }

  function startTimeTrial(opts = {}) {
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
      getSpawnPose,
      getCollisionResolver,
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

  const camera = new THREE.PerspectiveCamera(cameraConfig.fovDeg, initW / initH, 0.05, 360);
  const cameraRig = createCameraRig(camera);
  cameraRig.setMode(cameraMode);
  cameraRig.setConfig(cameraConfig);

  const arena = buildArenaScene(scene);
  arena.applyQuality(currentQuality);

  const drone = createDroneMesh();
  drone.setCameraTilt(cameraConfig.tiltDeg);
  scene.add(drone.group);

  // Set initial drone pose & render first sunlit frame immediately
  const initialPose = {
    position: [...SPAWN_POSE.position],
    quaternion: [0, 0, 0, 1],
    velocity: [0, 0, 0],
    motorRpm: [0, 0, 0, 0],
    motorNormalized: [0, 0, 0, 0],
    speedMs: 0,
    armed: false,
    crashed: false,
  };
  drone.update(initialPose, 0);
  cameraRig.update(initialPose, 0.016);
  drone.group.visible = cameraMode !== 'fpv';
  arena.setActiveGate(0, false, 0);
  renderer.render(scene, camera);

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
    arena.applyQuality(currentQuality);
    resize();
  }

  function updateVisuals(physicsState, dtSec = 0.016) {
    if (contextLost) return;
    const dt = Math.min(Math.max(dtSec || 0.016, 0), 0.05);
    elapsedSec += dt;

    drone.update(physicsState, dt);
    cameraRig.update(physicsState, dt);
    drone.group.visible = cameraRig.getMode() !== 'fpv';

    const race = gateTracker.getRaceState();
    arena.setActiveGate(race.currentGateIndex, race.active, elapsedSec);
    arena.updateAmbient(elapsedSec);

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
    drone.dispose();
    arena.dispose();
    renderer.dispose();
    if (canvas.parentNode === container) {
      container.removeChild(canvas);
    }
  }

  return {
    webglSupported: true,
    getSpawnPose,
    getCollisionResolver,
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
