// FPV, spring-damped Chase, and stationary pilot Line-Of-Sight camera rig.

import * as THREE from 'three';

const FPV_BODY_OFFSET = new THREE.Vector3(0, 0.055, -0.06);
const LOS_ORIGIN = new THREE.Vector3(2.8, 1.78, 22.8);

export function createCameraRig(camera) {
  let mode = 'fpv';
  let config = {
    fovDeg: 112,
    tiltDeg: 28,
    dynamicFov: true,
  };

  let currentFov = config.fovDeg;
  const chasePos = new THREE.Vector3(0, 1.6, 20.6);
  const chaseLook = new THREE.Vector3(0, 0.45, 17.5);
  const lastDronePos = new THREE.Vector3(0, 0.35, 18);
  let chaseInitialized = false;

  // Scratch vectors/quats to avoid per-frame GC allocations
  const _dronePos = new THREE.Vector3();
  const _droneQuat = new THREE.Quaternion();
  const _tiltQuat = new THREE.Quaternion();
  const _xAxis = new THREE.Vector3(1, 0, 0);
  const _offsetWorld = new THREE.Vector3();
  const _forward = new THREE.Vector3();
  const _velHoriz = new THREE.Vector3();
  const _targetChasePos = new THREE.Vector3();
  const _targetLook = new THREE.Vector3();

  function setMode(nextMode) {
    if (nextMode === 'fpv' || nextMode === 'chase' || nextMode === 'los') {
      mode = nextMode;
      if (mode === 'chase') chaseInitialized = false;
    }
    return mode;
  }

  function getMode() {
    return mode;
  }

  function setConfig(patch = {}) {
    if (Number.isFinite(patch.fovDeg)) {
      config.fovDeg = THREE.MathUtils.clamp(patch.fovDeg, 75, 140);
    }
    if (Number.isFinite(patch.tiltDeg)) {
      config.tiltDeg = THREE.MathUtils.clamp(patch.tiltDeg, 0, 55);
    }
    if (typeof patch.dynamicFov === 'boolean') {
      config.dynamicFov = patch.dynamicFov;
    }
    return { ...config };
  }

  function getConfig() {
    return { ...config };
  }

  function update(physicsState, dtSec) {
    if (!physicsState || !physicsState.position || !physicsState.quaternion) return;

    const dt = Math.min(Math.max(dtSec || 0.016, 0.001), 0.05);
    _dronePos.set(physicsState.position[0], physicsState.position[1], physicsState.position[2]);
    _droneQuat.set(
      physicsState.quaternion[0],
      physicsState.quaternion[1],
      physicsState.quaternion[2],
      physicsState.quaternion[3],
    );

    const speedMs = Number.isFinite(physicsState.speedMs) ? physicsState.speedMs : 0;

    if (mode === 'fpv') {
      _offsetWorld.copy(FPV_BODY_OFFSET).applyQuaternion(_droneQuat);
      camera.position.copy(_dronePos).add(_offsetWorld);

      // Positive rotation around local +X pitches nose (-Z) UP by tiltDeg
      _tiltQuat.setFromAxisAngle(_xAxis, THREE.MathUtils.degToRad(config.tiltDeg));
      camera.quaternion.copy(_droneQuat).multiply(_tiltQuat);

      const fovKick = config.dynamicFov ? THREE.MathUtils.clamp(speedMs / 40, 0, 1) * 14 : 0;
      const targetFov = THREE.MathUtils.clamp(config.fovDeg + fovKick, 75, 145);
      currentFov = THREE.MathUtils.lerp(currentFov, targetFov, 1 - Math.exp(-9 * dt));
      if (Math.abs(camera.fov - currentFov) > 0.02) {
        camera.fov = currentFov;
        camera.updateProjectionMatrix();
      }
      chaseInitialized = false;
    } else if (mode === 'chase') {
      // Derive stable horizontal heading from drone forward (-Z), softly blended with velocity
      _forward.set(0, 0, -1).applyQuaternion(_droneQuat);
      _forward.y = 0;
      if (_forward.lengthSq() < 0.04) {
        _forward.set(0, 1, 0).applyQuaternion(_droneQuat).multiplyScalar(-1);
        _forward.y = 0;
      }
      if (_forward.lengthSq() < 1e-4) _forward.set(0, 0, -1);
      _forward.normalize();

      if (physicsState.velocity) {
        _velHoriz.set(physicsState.velocity[0], 0, physicsState.velocity[2]);
        const vLen = _velHoriz.length();
        if (vLen > 3.5) {
          _velHoriz.divideScalar(vLen);
          const blend = THREE.MathUtils.clamp((vLen - 3.5) / 10, 0, 0.55);
          _forward.lerp(_velHoriz, blend).normalize();
        }
      }

      _targetChasePos.copy(_dronePos)
        .addScaledVector(_forward, -2.25)
        .add(new THREE.Vector3(0, 0.92, 0));
      if (_targetChasePos.y < 0.35) _targetChasePos.y = 0.35;

      _targetLook.copy(_dronePos)
        .addScaledVector(_forward, 0.45)
        .add(new THREE.Vector3(0, 0.1, 0));

      const teleported = _dronePos.distanceToSquared(lastDronePos) > 100;
      if (!chaseInitialized || teleported) {
        chasePos.copy(_targetChasePos);
        chaseLook.copy(_targetLook);
        chaseInitialized = true;
      } else {
        const posAlpha = 1 - Math.exp(-8.5 * dt);
        const lookAlpha = 1 - Math.exp(-12.0 * dt);
        chasePos.lerp(_targetChasePos, posAlpha);
        chaseLook.lerp(_targetLook, lookAlpha);
      }
      if (chasePos.y < 0.3) chasePos.y = 0.3;

      camera.position.copy(chasePos);
      camera.lookAt(chaseLook);

      const targetFov = THREE.MathUtils.clamp(68 + (config.dynamicFov ? Math.min(speedMs / 35, 1) * 10 : 0), 60, 88);
      currentFov = THREE.MathUtils.lerp(currentFov, targetFov, 1 - Math.exp(-6 * dt));
      if (Math.abs(camera.fov - currentFov) > 0.02) {
        camera.fov = currentFov;
        camera.updateProjectionMatrix();
      }
    } else {
      // Stationary pilot LOS camera near launch pad with adaptive zoom
      camera.position.copy(LOS_ORIGIN);
      camera.lookAt(_dronePos);
      const dist = camera.position.distanceTo(_dronePos);
      const targetFov = THREE.MathUtils.clamp(64 - (dist - 8) * 0.62, 22, 64);
      currentFov = THREE.MathUtils.lerp(currentFov, targetFov, 1 - Math.exp(-6 * dt));
      if (Math.abs(camera.fov - currentFov) > 0.02) {
        camera.fov = currentFov;
        camera.updateProjectionMatrix();
      }
      chaseInitialized = false;
    }

    lastDronePos.copy(_dronePos);
  }

  function resize(width, height) {
    if (height > 0 && width > 0) {
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    }
  }

  return {
    setMode,
    getMode,
    setConfig,
    getConfig,
    update,
    resize,
  };
}
