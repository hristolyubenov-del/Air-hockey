import * as THREE from 'three';
import { XRControllerModelFactory } from 'three/addons/webxr/XRControllerModelFactory.js';
import { XRHandModelFactory } from 'three/addons/webxr/XRHandModelFactory.js';
import { TABLE_CONFIG } from './airHockeyGame.js';

export class WebXRManager {
  /**
   * @param {THREE.WebGLRenderer} renderer
   * @param {THREE.Scene} scene
   * @param {import('./airHockeyGame.js').AirHockeyGame} game
   * @param {object} callbacks
   */
  constructor(renderer, scene, game, callbacks = {}) {
    this.renderer = renderer;
    this.scene = scene;
    this.game = game;
    this.onCapabilities = callbacks.onCapabilities || (() => {});
    this.onSessionChange = callbacks.onSessionChange || (() => {});
    this.onInputModeChange = callbacks.onInputModeChange || (() => {});

    this.currentSession = null;
    this.currentMode = null; // 'immersive-vr' | 'immersive-ar' | null
    this.activeGamepad = null;
    this.resetButtonWasPressed = false;

    this.controllers = [];
    this.controllerGrips = [];
    this.hands = [];
    this.raycaster = new THREE.Raycaster();
    this.tempMatrix = new THREE.Matrix4();
    this.tempVec = new THREE.Vector3();
    this.tempDir = new THREE.Vector3();
    this.hitPoint = new THREE.Vector3();

    this._setupXRInputs();
  }

  async detectCapabilities() {
    const result = {
      hasXR: Boolean(navigator.xr),
      vr: false,
      ar: false,
    };

    const withTimeout = (promise, ms = 1500) =>
      Promise.race([
        promise,
        new Promise((resolve) => setTimeout(() => resolve(false), ms)),
      ]);

    if (navigator.xr) {
      try {
        result.vr = await withTimeout(navigator.xr.isSessionSupported('immersive-vr'));
      } catch {
        result.vr = false;
      }
      try {
        result.ar = await withTimeout(navigator.xr.isSessionSupported('immersive-ar'));
      } catch {
        result.ar = false;
      }
    }

    this.onCapabilities(result);
    return result;
  }

  _setupXRInputs() {
    const controllerModelFactory = new XRControllerModelFactory();
    const handModelFactory = new XRHandModelFactory();

    const rayGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 0, -2.5),
    ]);
    const rayMat = new THREE.LineBasicMaterial({
      color: 0x29a8ff,
      transparent: true,
      opacity: 0.55,
    });

    for (let i = 0; i < 2; i++) {
      const controller = this.renderer.xr.getController(i);
      const rayLine = new THREE.Line(rayGeo, rayMat);
      rayLine.name = 'laser-ray';
      controller.add(rayLine);
      this.scene.add(controller);
      this.controllers.push(controller);

      const grip = this.renderer.xr.getControllerGrip(i);
      grip.add(controllerModelFactory.createControllerModel(grip));
      this.scene.add(grip);
      this.controllerGrips.push(grip);

      const hand = this.renderer.xr.getHand(i);
      hand.add(handModelFactory.createHandModel(hand, 'mesh'));
      this.scene.add(hand);
      this.hands.push(hand);
    }
  }

  async startSession(mode) {
    if (!navigator.xr) return;

    if (this.currentSession) {
      await this.currentSession.end();
      return;
    }

    const sessionInit = {
      optionalFeatures: ['local-floor', 'bounded-floor', 'hand-tracking'],
    };

    const session = await navigator.xr.requestSession(mode, sessionInit);
    this.currentSession = session;
    this.currentMode = mode;

    this.renderer.xr.setReferenceSpaceType('local-floor');
    await this.renderer.xr.setSession(session);

    session.addEventListener('end', () => {
      this.currentSession = null;
      this.currentMode = null;
      this.activeGamepad = null;
      this.onSessionChange(null);
      this.onInputModeChange('Мишка / Докосване');
    });

    this.onSessionChange(mode);
  }

  triggerHaptics(strength = 0.6) {
    const gp = this.activeGamepad;
    if (!gp || !gp.hapticActuators || gp.hapticActuators.length === 0) return;
    try {
      gp.hapticActuators[0].pulse(Math.min(1, Math.max(0.15, strength)), 35);
    } catch {
      // Ignore unsupported haptic implementations
    }
  }

  update(dt) {
    if (!this.renderer.xr.isPresenting || !this.currentSession) {
      return;
    }

    const tableY = this.game.root.position.y;
    const tableZ = this.game.root.position.z;
    const tablePlane = this.game.getSurfacePlane();

    let controlled = false;
    let detectedLabel = 'XR активен';

    // 1. Check Hand Tracking first (Meta Quest 3 bare hands)
    for (let i = 1; i >= 0; i--) {
      const hand = this.hands[i];
      const joint = hand.joints?.['index-finger-tip'] || hand.joints?.['middle-finger-metacarpal'];
      if (joint && joint.visible) {
        joint.getWorldPosition(this.tempVec);
        const nearTableY = Math.abs(this.tempVec.y - tableY) < 0.45;
        const nearTableZ = Math.abs(this.tempVec.z - tableZ) < TABLE_CONFIG.length * 0.85;
        if (nearTableY && nearTableZ) {
          this.game.setPlayerTargetWorld(this.tempVec.x, this.tempVec.z);
          this.activeGamepad = null;
          detectedLabel = 'Проследяване на ръка (Hand Tracking)';
          controlled = true;
          break;
        }
      }
    }

    // 2. Check Touch Plus Controllers (prefer right controller index 1, fallback 0)
    if (!controlled) {
      for (let i = 1; i >= 0; i--) {
        const grip = this.controllerGrips[i];
        const controller = this.controllers[i];
        grip.getWorldPosition(this.tempVec);

        const nearTableY = Math.abs(this.tempVec.y - tableY) < 0.4;
        const nearTableXZ =
          Math.abs(this.tempVec.x) < TABLE_CONFIG.width * 0.9 &&
          Math.abs(this.tempVec.z - tableZ) < TABLE_CONFIG.length * 0.85;

        if (nearTableY && nearTableXZ) {
          this.game.setPlayerTargetWorld(this.tempVec.x, this.tempVec.z);
          this._syncGamepadByHandIndex(i);
          detectedLabel = 'Контролер (директно движение)';
          controlled = true;
          break;
        }

        // Fallback: laser ray intersection with table surface
        this.tempMatrix.identity().extractRotation(controller.matrixWorld);
        this.tempVec.setFromMatrixPosition(controller.matrixWorld);
        this.tempDir.set(0, 0, -1).applyMatrix4(this.tempMatrix).normalize();

        this.raycaster.set(this.tempVec, this.tempDir);
        if (this.raycaster.ray.intersectPlane(tablePlane, this.hitPoint)) {
          if (Math.abs(this.hitPoint.z - tableZ) < TABLE_CONFIG.length) {
            this.game.setPlayerTargetWorld(this.hitPoint.x, this.hitPoint.z);
            this._syncGamepadByHandIndex(i);
            detectedLabel = 'Контролер (лазерен лъч)';
            controlled = true;
            break;
          }
        }
      }
    }

    this._handleGamepadShortcuts(dt);
    this.onInputModeChange(detectedLabel);
  }

  _syncGamepadByHandIndex(controllerIndex) {
    const sources = this.currentSession?.inputSources;
    if (!sources) return;
    const preferredHand = controllerIndex === 1 ? 'right' : 'left';
    for (const source of sources) {
      if (source.gamepad && (source.handedness === preferredHand || !this.activeGamepad)) {
        this.activeGamepad = source.gamepad;
      }
    }
  }

  _handleGamepadShortcuts(dt) {
    const sources = this.currentSession?.inputSources;
    if (!sources) return;

    let resetPressed = false;
    for (const source of sources) {
      const gp = source.gamepad;
      if (!gp) continue;

      // Right or left thumbstick Y axis adjusts table height ergonomically
      const stickY = gp.axes?.[3] ?? 0;
      if (Math.abs(stickY) > 0.25) {
        this.game.nudgeTableHeight(-stickY * 0.45 * dt);
      }

      // B / Y button (index 5) resets the match
      if (gp.buttons?.[5]?.pressed) {
        resetPressed = true;
      }
    }

    if (resetPressed && !this.resetButtonWasPressed) {
      this.game.resetMatch();
    }
    this.resetButtonWasPressed = resetPressed;
  }
}
