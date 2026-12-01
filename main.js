import * as THREE from 'three';
import { SoundEffects } from './audio.js';
import { AirHockeyGame, TABLE_CONFIG } from './airHockeyGame.js';
import { WebXRManager } from './webxrManager.js';

const canvas = document.getElementById('scene-canvas');
const scorePlayerEl = document.getElementById('score-player');
const scoreAIEl = document.getElementById('score-ai');
const difficultySelect = document.getElementById('difficulty-select');
const btnReset = document.getElementById('btn-reset');
const btnInfo = document.getElementById('btn-info');
const btnCloseInfo = document.getElementById('btn-close-info');
const infoDialog = document.getElementById('info-dialog');
const btnEnterVR = document.getElementById('btn-enter-vr');
const btnEnterAR = document.getElementById('btn-enter-ar');
const capXREl = document.getElementById('cap-xr');
const capVREl = document.getElementById('cap-vr');
const capAREl = document.getElementById('cap-ar');
const capInputEl = document.getElementById('cap-input');
const xrModeLabel = document.getElementById('xr-mode-label');
const statusBanner = document.getElementById('status-banner');

// Renderer configured for both VR and transparent AR Passthrough
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  alpha: true,
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.xr.enabled = true;
renderer.setClearColor(0x070b14, 1);

// Scene & desktop camera
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(54, window.innerWidth / window.innerHeight, 0.05, 50);
camera.position.set(0, TABLE_CONFIG.surfaceY + 1.2, TABLE_CONFIG.centerZ + 1.48);
camera.lookAt(0, TABLE_CONFIG.surfaceY - 0.03, TABLE_CONFIG.centerZ - 0.02);

// Lighting
const hemiLight = new THREE.HemisphereLight(0xa8d5ff, 0x10182a, 1.15);
scene.add(hemiLight);

const dirLight = new THREE.DirectionalLight(0xffffff, 1.3);
dirLight.position.set(1.2, 2.8, 1.5);
scene.add(dirLight);

const accentLight = new THREE.PointLight(0x29a8ff, 1.2, 4);
accentLight.position.set(0, TABLE_CONFIG.surfaceY + 0.8, TABLE_CONFIG.centerZ);
scene.add(accentLight);

// Virtual VR room environment (hidden automatically in Mixed Reality Passthrough)
const vrEnvironment = new THREE.Group();
const grid = new THREE.GridHelper(12, 24, 0x29a8ff, 0x14223d);
vrEnvironment.add(grid);
scene.add(vrEnvironment);

// Audio & Game
const sound = new SoundEffects();
let bannerTimer = null;

function showBanner(text) {
  statusBanner.textContent = text;
  statusBanner.classList.remove('hidden');
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => {
    statusBanner.classList.add('hidden');
  }, 2400);
}

const game = new AirHockeyGame(scene, sound, {
  onScoreChange: (player, ai) => {
    scorePlayerEl.textContent = String(player);
    scoreAIEl.textContent = String(ai);
  },
  onBanner: showBanner,
  onPlayerHit: (strength) => {
    xrManager.triggerHaptics(strength);
  },
});

const xrManager = new WebXRManager(renderer, scene, game, {
  onCapabilities: (caps) => {
    setCapBadge(capXREl, caps.hasXR, 'Наличен', 'Липсва');
    setCapBadge(capVREl, caps.vr, 'Поддържа се', 'Недостъпен');
    setCapBadge(capAREl, caps.ar, 'Поддържа се', 'Недостъпен');

    btnEnterVR.disabled = !caps.vr;
    btnEnterAR.disabled = !caps.ar;

    if (!caps.hasXR) {
      xrModeLabel.textContent = 'Десктоп (без WebXR)';
    } else if (!caps.vr && !caps.ar) {
      xrModeLabel.textContent = 'Десктоп (изисква Quest/HTTPS)';
    }
  },
  onSessionChange: (mode) => {
    if (mode === 'immersive-ar') {
      // Transparent background for Meta Quest 3 Color Passthrough!
      renderer.setClearColor(0x000000, 0);
      vrEnvironment.visible = false;
      xrModeLabel.textContent = 'Mixed Reality (Passthrough)';
    } else if (mode === 'immersive-vr') {
      renderer.setClearColor(0x070b14, 1);
      vrEnvironment.visible = true;
      xrModeLabel.textContent = 'VR режим';
    } else {
      renderer.setClearColor(0x070b14, 1);
      vrEnvironment.visible = true;
      xrModeLabel.textContent = 'Десктоп режим';
    }
  },
  onInputModeChange: (label) => {
    if (capInputEl.textContent !== label) {
      capInputEl.textContent = label;
    }
  },
});

function setCapBadge(el, ok, okText, noText) {
  el.textContent = ok ? okText : noText;
  el.classList.remove('pending', 'ok', 'no');
  el.classList.add(ok ? 'ok' : 'no');
}

// Desktop mouse / touch raycasting
const pointer = new THREE.Vector2();
const desktopRaycaster = new THREE.Raycaster();
const hitPoint = new THREE.Vector3();

function updatePointerFromEvent(event) {
  const rect = canvas.getBoundingClientRect();
  pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;

  desktopRaycaster.setFromCamera(pointer, camera);
  if (desktopRaycaster.ray.intersectPlane(game.getSurfacePlane(), hitPoint)) {
    game.setPlayerTargetWorld(hitPoint.x, hitPoint.z);
  }
}

canvas.addEventListener('pointermove', (e) => {
  if (!renderer.xr.isPresenting) {
    updatePointerFromEvent(e);
  }
});

canvas.addEventListener('pointerdown', (e) => {
  sound.unlock();
  if (!renderer.xr.isPresenting) {
    updatePointerFromEvent(e);
  }
});

// UI Actions
difficultySelect.addEventListener('change', (e) => {
  game.setDifficulty(e.target.value);
  showBanner(`Трудност: ${e.target.selectedOptions[0].textContent}`);
});

btnReset.addEventListener('click', () => {
  sound.unlock();
  game.resetMatch();
});

btnInfo.addEventListener('click', () => {
  infoDialog.showModal();
});

btnCloseInfo.addEventListener('click', () => {
  infoDialog.close();
});

btnEnterVR.addEventListener('click', async () => {
  sound.unlock();
  try {
    await xrManager.startSession('immersive-vr');
  } catch (err) {
    showBanner(`Грешка при VR: ${err.message}`);
  }
});

btnEnterAR.addEventListener('click', async () => {
  sound.unlock();
  try {
    await xrManager.startSession('immersive-ar');
  } catch (err) {
    showBanner(`Грешка при Mixed Reality: ${err.message}`);
  }
});

window.addEventListener('keydown', (e) => {
  if (e.key.toLowerCase() === 'r') {
    game.resetMatch();
  }
});

window.addEventListener('resize', () => {
  if (renderer.xr.isPresenting) return;
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// Initialize WebXR capability check and start render loop
xrManager.detectCapabilities();

let lastTime = performance.now();
renderer.setAnimationLoop((now) => {
  const dt = (now - lastTime) / 1000;
  lastTime = now;

  xrManager.update(dt);
  game.update(dt);
  renderer.render(scene, camera);
});
