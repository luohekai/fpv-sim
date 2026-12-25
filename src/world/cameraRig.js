// FPV, spring-damped Chase, spawn-anchored Line-Of-Sight, and free-roam explorer camera rig.

import * as THREE from 'three';

const FPV_BODY_OFFSET = new THREE.Vector3(0, 0.055, -0.06);
const ROAM_PITCH_MIN = -1.42;
const ROAM_PITCH_MAX = 1.42;
const ROAM_SPEED_XZ = 28.0; // m/s at normalized input = 1
const ROAM_SPEED_Y = 18.0;  // m/s at normalized input = 1

export function createCameraRig(camera) {
  let mode = 'fpv';
  let config = {
    fovDeg: 112,
    tiltDeg: 28,
    dynamicFov: true,
  };

  let bounds = {
    halfX: 380,
    halfZ: 360,
    ceilY: 180,
  };

  let spawnAnchorPos = new THREE.Vector3(0, 0.35, 18);
  let spawnAnchorYawRad = 0;
  let currentFov = config.fovDeg;
  const losOrigin = new THREE.Vector3(2.5, 1.78, 23.0);
  const chasePos = new THREE.Vector3(0, 1.6, 20.6);
  const chaseLook = new THREE.Vector3(0, 0.45, 17.5);
  const lastDronePos = new THREE.Vector3(0, 0.35, 18);
  const lastDroneQuat = new THREE.Quaternion();
  let hasLastDrone = false;
  let chaseInitialized = false;

  const roamPos = new THREE.Vector3(0, 7.5, 28);
  let roamYaw = 0;
  let roamPitch = -0.18;
  let roamInitialized = false;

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
  const _roamEuler = new THREE.Euler(0, 0, 0, 'YXZ');

  function clampRoamPosition() {
    const maxX = Math.max(2, bounds.halfX - 2);
    const maxZ = Math.max(2, bounds.halfZ - 2);
    const maxY = Math.max(2.0, bounds.ceilY - 2);
    roamPos.x = THREE.MathUtils.clamp(roamPos.x, -maxX, maxX);
    roamPos.z = THREE.MathUtils.clamp(roamPos.z, -maxZ, maxZ);
    roamPos.y = THREE.MathUtils.clamp(roamPos.y, 1.6, maxY);
  }

  function updateLosOrigin() {
    // Three.js forward is (-sin(yaw), 0, -cos(yaw)); right is (cos(yaw), 0, -sin(yaw)).
    const fx = -Math.sin(spawnAnchorYawRad);
    const fz = -Math.cos(spawnAnchorYawRad);
    const rx = Math.cos(spawnAnchorYawRad);
    const rz = -Math.sin(spawnAnchorYawRad);
    losOrigin.set(
      spawnAnchorPos.x - fx * 5.0 + rx * 2.5,
      Math.max(1.78, spawnAnchorPos.y + 1.43),
      spawnAnchorPos.z - fz * 5.0 + rz * 2.5,
    );
  }

  function initRoamFromPose(basePos, headingYawRad) {
    const fx = -Math.sin(headingYawRad);
    const fz = -Math.cos(headingYawRad);
    roamPos.set(
      basePos.x - fx * 12.0,
      Math.max(6.5, basePos.y + 6.5),
      basePos.z - fz * 12.0,
    );
    roamYaw = headingYawRad;
    roamPitch = -0.18;
    clampRoamPosition();
    roamInitialized = true;
  }

  function resolveCurrentHeadingYaw() {
    if (hasLastDrone && lastDronePos.distanceToSquared(spawnAnchorPos) > 9.0) {
      _forward.set(0, 0, -1).applyQuaternion(lastDroneQuat);
      _forward.y = 0;
      if (_forward.lengthSq() > 1e-4) {
        return Math.atan2(-_forward.x, -_forward.z);
      }
    }
    return spawnAnchorYawRad;
  }

  function setBounds(nextBounds) {
    if (!nextBounds) return { ...bounds };
    if (Number.isFinite(nextBounds.halfX) && nextBounds.halfX > 4) bounds.halfX = nextBounds.halfX;
    if (Number.isFinite(nextBounds.halfZ) && nextBounds.halfZ > 4) bounds.halfZ = nextBounds.halfZ;
    if (Number.isFinite(nextBounds.ceilY) && nextBounds.ceilY > 4) bounds.ceilY = nextBounds.ceilY;
    if (roamInitialized) clampRoamPosition();
    return { ...bounds };
  }

  function setSpawnAnchor(spawnPose) {
    if (!spawnPose || !spawnPose.position) return;
    const x = Number(spawnPose.position[0]);
    const y = Number(spawnPose.position[1]);
    const z = Number(spawnPose.position[2]);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
    spawnAnchorPos.set(x, y, z);
    spawnAnchorYawRad = THREE.MathUtils.degToRad(Number(spawnPose.yawDeg) || 0);
    updateLosOrigin();
    initRoamFromPose(spawnAnchorPos, spawnAnchorYawRad);
  }

  function setMode(nextMode) {
    if (nextMode === 'fpv' || nextMode === 'chase' || nextMode === 'los' || nextMode === 'roam') {
      const enteringRoam = nextMode === 'roam' && mode !== 'roam';
      mode = nextMode;
      if (mode === 'chase') chaseInitialized = false;
      if (enteringRoam) {
        const basePos = hasLastDrone ? lastDronePos : spawnAnchorPos;
        initRoamFromPose(basePos, resolveCurrentHeadingYaw());
      }
    }
    return mode;
  }

  function getMode() {
    return mode;
  }

  function nudgeRoam({ forward = 0, right = 0, up = 0, yawDelta = 0, pitchDelta = 0 } = {}, dtSec = 0.016) {
    if (!roamInitialized) {
      initRoamFromPose(hasLastDrone ? lastDronePos : spawnAnchorPos, resolveCurrentHeadingYaw());
    }
    const dt = Math.min(Math.max(Number.isFinite(dtSec) ? dtSec : 0.016, 0), 0.1);
    if (Number.isFinite(yawDelta)) roamYaw += yawDelta;
    if (Number.isFinite(pitchDelta)) {
      roamPitch = THREE.MathUtils.clamp(roamPitch + pitchDelta, ROAM_PITCH_MIN, ROAM_PITCH_MAX);
    }

    const fwd = Number.isFinite(forward) ? forward : 0;
    const rgt = Number.isFinite(right) ? right : 0;
    const vert = Number.isFinite(up) ? up : 0;

    if (fwd !== 0 || rgt !== 0 || vert !== 0) {
      const fx = -Math.sin(roamYaw);
      const fz = -Math.cos(roamYaw);
      const rx = Math.cos(roamYaw);
      const rz = -Math.sin(roamYaw);
      roamPos.x += (fx * fwd + rx * rgt) * ROAM_SPEED_XZ * dt;
      roamPos.z += (fz * fwd + rz * rgt) * ROAM_SPEED_XZ * dt;
      roamPos.y += vert * ROAM_SPEED_Y * dt;
      clampRoamPosition();
    }
    return [roamPos.x, roamPos.y, roamPos.z];
  }

  function getRoamPosition() {
    if (!roamInitialized) {
      initRoamFromPose(hasLastDrone ? lastDronePos : spawnAnchorPos, resolveCurrentHeadingYaw());
    }
    return [roamPos.x, roamPos.y, roamPos.z];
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
    } else if (mode === 'roam') {
      if (!roamInitialized) {
        initRoamFromPose(_dronePos, resolveCurrentHeadingYaw());
      }
      camera.position.copy(roamPos);
      _roamEuler.set(roamPitch, roamYaw, 0, 'YXZ');
      camera.quaternion.setFromEuler(_roamEuler);
      const targetFov = 68;
      currentFov = THREE.MathUtils.lerp(currentFov, targetFov, 1 - Math.exp(-6 * dt));
      if (Math.abs(camera.fov - currentFov) > 0.02) {
        camera.fov = currentFov;
        camera.updateProjectionMatrix();
      }
      chaseInitialized = false;
    } else {
      // Stationary pilot LOS camera anchored behind & right of active spawn pad
      camera.position.copy(losOrigin);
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
    lastDroneQuat.copy(_droneQuat);
    hasLastDrone = true;
  }

  function resize(width, height) {
    if (height > 0 && width > 0) {
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    }
  }

  return {
    setBounds,
    setSpawnAnchor,
    setMode,
    getMode,
    nudgeRoam,
    getRoamPosition,
    setConfig,
    getConfig,
    update,
    resize,
  };
}
