import * as THREE from 'three';

export const TABLE_CONFIG = {
  width: 0.86,
  length: 1.5,
  surfaceY: 0.78,
  centerZ: -0.95,
  wallThickness: 0.045,
  wallHeight: 0.05,
  goalWidth: 0.34,
  puckRadius: 0.042,
  puckHeight: 0.018,
  malletRadius: 0.06,
  malletHeight: 0.036,
  maxPuckSpeed: 4.8,
  winScore: 7,
};

const DIFFICULTY_PRESETS = {
  easy: { maxSpeed: 0.95, reaction: 4.5, attackBias: 0.25 },
  medium: { maxSpeed: 1.65, reaction: 8.0, attackBias: 0.55 },
  hard: { maxSpeed: 2.55, reaction: 13.0, attackBias: 0.85 },
};

export class AirHockeyGame {
  /**
   * @param {THREE.Scene} scene
   * @param {import('./audio.js').SoundEffects} sound
   * @param {object} callbacks
   */
  constructor(scene, sound, callbacks = {}) {
    this.scene = scene;
    this.sound = sound;
    this.onScoreChange = callbacks.onScoreChange || (() => {});
    this.onBanner = callbacks.onBanner || (() => {});
    this.onPlayerHit = callbacks.onPlayerHit || (() => {});

    this.difficulty = 'medium';
    this.scorePlayer = 0;
    this.scoreAI = 0;
    this.matchOver = false;
    this.servePauseTimer = 0;

    this.root = new THREE.Group();
    this.root.position.set(0, TABLE_CONFIG.surfaceY, TABLE_CONFIG.centerZ);
    this.scene.add(this.root);

    this.halfW = TABLE_CONFIG.width / 2;
    this.halfL = TABLE_CONFIG.length / 2;
    this.halfGoal = TABLE_CONFIG.goalWidth / 2;

    // Physics state (in table-local XZ plane, y = 0 is top of table)
    this.puckPos = new THREE.Vector2(0, 0);
    this.puckVel = new THREE.Vector2(0, 0);

    this.playerPos = new THREE.Vector2(0, this.halfL * 0.68);
    this.playerTarget = new THREE.Vector2(0, this.halfL * 0.68);
    this.playerPrevPos = this.playerPos.clone();
    this.playerVel = new THREE.Vector2(0, 0);

    this.aiPos = new THREE.Vector2(0, -this.halfL * 0.68);
    this.aiVel = new THREE.Vector2(0, 0);

    this._buildTable();
    this._buildActors();
    this._buildScoreboard3D();
    this.resetMatch();
  }

  setDifficulty(level) {
    if (DIFFICULTY_PRESETS[level]) {
      this.difficulty = level;
    }
  }

  setPlayerTargetWorld(worldX, worldZ) {
    const localX = worldX - this.root.position.x;
    const localZ = worldZ - this.root.position.z;
    this.playerTarget.set(localX, localZ);
    this._clampMalletPosition(this.playerTarget, true);
  }

  nudgeTableHeight(deltaY) {
    const nextY = THREE.MathUtils.clamp(this.root.position.y + deltaY, 0.5, 1.15);
    this.root.position.y = nextY;
  }

  getSurfacePlane() {
    return new THREE.Plane(new THREE.Vector3(0, 1, 0), -this.root.position.y);
  }

  resetMatch() {
    this.scorePlayer = 0;
    this.scoreAI = 0;
    this.matchOver = false;
    this.onScoreChange(this.scorePlayer, this.scoreAI);
    this._updateScoreboardTexture();
    this._resetRound(0);
    this.onBanner('Нова игра! Първият до 7 точки печели.');
  }

  _resetRound(towardsSide = 0) {
    this.puckPos.set(0, 0);
    // Gentle initial serve drift so the game feels alive
    const angle = (Math.random() - 0.5) * 0.9;
    const dirZ = towardsSide === 0 ? (Math.random() < 0.5 ? 1 : -1) : towardsSide;
    this.puckVel.set(Math.sin(angle) * 0.35, dirZ * 0.55);

    this.playerPos.set(0, this.halfL * 0.68);
    this.playerTarget.copy(this.playerPos);
    this.playerPrevPos.copy(this.playerPos);
    this.playerVel.set(0, 0);

    this.aiPos.set(0, -this.halfL * 0.68);
    this.aiVel.set(0, 0);
    this.servePauseTimer = 0.55;
    this._syncMeshes();
  }

  _buildTable() {
    const { width, length, wallThickness, wallHeight, goalWidth } = TABLE_CONFIG;

    // Playing surface
    const surfaceGeo = new THREE.BoxGeometry(width, 0.04, length);
    const surfaceMat = new THREE.MeshStandardMaterial({
      color: 0x0c172c,
      roughness: 0.25,
      metalness: 0.25,
    });
    const surface = new THREE.Mesh(surfaceGeo, surfaceMat);
    surface.position.y = -0.02;
    surface.receiveShadow = true;
    this.root.add(surface);

    // Center line & circles (neon markings)
    const lineMat = new THREE.MeshBasicMaterial({ color: 0x29a8ff });
    const centerLine = new THREE.Mesh(
      new THREE.PlaneGeometry(width - 0.02, 0.012),
      lineMat
    );
    centerLine.rotation.x = -Math.PI / 2;
    centerLine.position.y = 0.001;
    this.root.add(centerLine);

    const centerRing = new THREE.Mesh(
      new THREE.RingGeometry(0.14, 0.152, 48),
      lineMat
    );
    centerRing.rotation.x = -Math.PI / 2;
    centerRing.position.y = 0.001;
    this.root.add(centerRing);

    // Goal zone arcs
    const goalArcPlayer = new THREE.Mesh(
      new THREE.RingGeometry(goalWidth * 0.5, goalWidth * 0.5 + 0.01, 32, 1, Math.PI, Math.PI),
      new THREE.MeshBasicMaterial({ color: 0x00e5a3 })
    );
    goalArcPlayer.rotation.x = -Math.PI / 2;
    goalArcPlayer.position.set(0, 0.001, this.halfL);
    this.root.add(goalArcPlayer);

    const goalArcAI = new THREE.Mesh(
      new THREE.RingGeometry(goalWidth * 0.5, goalWidth * 0.5 + 0.01, 32, 1, 0, Math.PI),
      new THREE.MeshBasicMaterial({ color: 0xff4d6d })
    );
    goalArcAI.rotation.x = -Math.PI / 2;
    goalArcAI.position.set(0, 0.001, -this.halfL);
    this.root.add(goalArcAI);

    // Side and end rails
    const railMat = new THREE.MeshStandardMaterial({
      color: 0x1a2c4e,
      roughness: 0.35,
      metalness: 0.55,
      emissive: 0x061329,
    });

    const sideRailGeo = new THREE.BoxGeometry(wallThickness, wallHeight, length + wallThickness * 2);
    const leftRail = new THREE.Mesh(sideRailGeo, railMat);
    leftRail.position.set(-this.halfW - wallThickness / 2, wallHeight / 2 - 0.01, 0);
    this.root.add(leftRail);

    const rightRail = new THREE.Mesh(sideRailGeo, railMat);
    rightRail.position.set(this.halfW + wallThickness / 2, wallHeight / 2 - 0.01, 0);
    this.root.add(rightRail);

    const endSegmentWidth = (width - goalWidth) / 2;
    const endRailGeo = new THREE.BoxGeometry(endSegmentWidth, wallHeight, wallThickness);
    const endPositionsZ = [this.halfL + wallThickness / 2, -this.halfL - wallThickness / 2];
    const endPositionsX = [
      -(goalWidth / 2 + endSegmentWidth / 2),
      goalWidth / 2 + endSegmentWidth / 2,
    ];

    for (const z of endPositionsZ) {
      for (const x of endPositionsX) {
        const segment = new THREE.Mesh(endRailGeo, railMat);
        segment.position.set(x, wallHeight / 2 - 0.01, z);
        this.root.add(segment);
      }
    }

    // Glowing goal edge strips
    const playerGoalBar = new THREE.Mesh(
      new THREE.BoxGeometry(goalWidth, 0.008, 0.014),
      new THREE.MeshBasicMaterial({ color: 0x00e5a3 })
    );
    playerGoalBar.position.set(0, 0.002, this.halfL + 0.007);
    this.root.add(playerGoalBar);

    const aiGoalBar = new THREE.Mesh(
      new THREE.BoxGeometry(goalWidth, 0.008, 0.014),
      new THREE.MeshBasicMaterial({ color: 0xff4d6d })
    );
    aiGoalBar.position.set(0, 0.002, -this.halfL - 0.007);
    this.root.add(aiGoalBar);

    // Table legs (subtle dark metallic legs down to floor y = 0)
    const legHeight = TABLE_CONFIG.surfaceY - 0.04;
    const legGeo = new THREE.CylinderGeometry(0.025, 0.02, legHeight, 12);
    const legMat = new THREE.MeshStandardMaterial({ color: 0x111927, metalness: 0.7, roughness: 0.4 });
    const legOffsets = [
      [-this.halfW + 0.05, -this.halfL + 0.08],
      [this.halfW - 0.05, -this.halfL + 0.08],
      [-this.halfW + 0.05, this.halfL - 0.08],
      [this.halfW - 0.05, this.halfL - 0.08],
    ];
    for (const [lx, lz] of legOffsets) {
      const leg = new THREE.Mesh(legGeo, legMat);
      leg.position.set(lx, -0.04 - legHeight / 2, lz);
      this.root.add(leg);
    }
  }

  _buildActors() {
    const { puckRadius, puckHeight, malletRadius, malletHeight } = TABLE_CONFIG;

    // Puck
    const puckGeo = new THREE.CylinderGeometry(puckRadius, puckRadius, puckHeight, 32);
    const puckMat = new THREE.MeshStandardMaterial({
      color: 0xffd166,
      emissive: 0xff9f1c,
      emissiveIntensity: 0.35,
      roughness: 0.2,
      metalness: 0.3,
    });
    this.puckMesh = new THREE.Mesh(puckGeo, puckMat);
    this.puckMesh.position.y = puckHeight / 2;
    this.root.add(this.puckMesh);

    // Player mallet
    this.playerMesh = this._createMalletMesh(0x29a8ff, 0x0b5ea8, malletRadius, malletHeight);
    this.root.add(this.playerMesh);

    // AI mallet
    this.aiMesh = this._createMalletMesh(0xff4d6d, 0x991b35, malletRadius, malletHeight);
    this.root.add(this.aiMesh);
  }

  _createMalletMesh(primaryColor, emissiveColor, radius, height) {
    const group = new THREE.Group();
    const base = new THREE.Mesh(
      new THREE.CylinderGeometry(radius, radius * 1.03, height * 0.5, 32),
      new THREE.MeshStandardMaterial({
        color: primaryColor,
        emissive: emissiveColor,
        emissiveIntensity: 0.45,
        roughness: 0.25,
        metalness: 0.35,
      })
    );
    base.position.y = height * 0.25;
    group.add(base);

    const knob = new THREE.Mesh(
      new THREE.CylinderGeometry(radius * 0.42, radius * 0.48, height * 0.7, 24),
      new THREE.MeshStandardMaterial({
        color: 0xeaf4ff,
        roughness: 0.3,
        metalness: 0.2,
      })
    );
    knob.position.y = height * 0.7;
    group.add(knob);
    return group;
  }

  _buildScoreboard3D() {
    this.scoreCanvas = document.createElement('canvas');
    this.scoreCanvas.width = 512;
    this.scoreCanvas.height = 160;
    this.scoreCtx = this.scoreCanvas.getContext('2d');

    this.scoreTexture = new THREE.CanvasTexture(this.scoreCanvas);
    this.scoreTexture.colorSpace = THREE.SRGBColorSpace;

    const boardMat = new THREE.MeshBasicMaterial({
      map: this.scoreTexture,
      transparent: true,
    });
    const board = new THREE.Mesh(new THREE.PlaneGeometry(0.68, 0.21), boardMat);
    board.position.set(0, 0.36, -this.halfL - 0.08);
    this.root.add(board);
    this._updateScoreboardTexture();
  }

  _updateScoreboardTexture() {
    const ctx = this.scoreCtx;
    ctx.clearRect(0, 0, 512, 160);

    ctx.fillStyle = 'rgba(10, 18, 36, 0.88)';
    ctx.strokeStyle = '#29a8ff';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.roundRect(8, 8, 496, 144, 24);
    ctx.fill();
    ctx.stroke();

    ctx.font = 'bold 26px Segoe UI, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#9eb3d6';
    ctx.fillText('ТИ', 130, 50);
    ctx.fillText('AI', 382, 50);

    ctx.font = 'bold 70px Segoe UI, sans-serif';
    ctx.fillStyle = '#29a8ff';
    ctx.fillText(String(this.scorePlayer), 130, 124);

    ctx.fillStyle = '#9eb3d6';
    ctx.fillText(':', 256, 118);

    ctx.fillStyle = '#ff4d6d';
    ctx.fillText(String(this.scoreAI), 382, 124);

    this.scoreTexture.needsUpdate = true;
  }

  _clampMalletPosition(pos, isPlayer) {
    const r = TABLE_CONFIG.malletRadius;
    const minX = -this.halfW + r;
    const maxX = this.halfW - r;
    pos.x = THREE.MathUtils.clamp(pos.x, minX, maxX);

    if (isPlayer) {
      pos.y = THREE.MathUtils.clamp(pos.y, r + 0.01, this.halfL - r);
    } else {
      pos.y = THREE.MathUtils.clamp(pos.y, -this.halfL + r, -r - 0.01);
    }
  }

  update(dt) {
    const safeDt = Math.min(dt, 0.04);
    if (safeDt <= 0 || this.matchOver) {
      this._syncMeshes();
      return;
    }

    if (this.servePauseTimer > 0) {
      this.servePauseTimer -= safeDt;
      this._updatePlayerMallet(safeDt);
      this._syncMeshes();
      return;
    }

    const subSteps = 4;
    const subDt = safeDt / subSteps;

    for (let i = 0; i < subSteps; i++) {
      this._updatePlayerMallet(subDt);
      this._updateAIMallet(subDt);
      this._stepPuck(subDt);
      if (this.servePauseTimer > 0 || this.matchOver) {
        break;
      }
    }

    this._syncMeshes();
  }

  _updatePlayerMallet(dt) {
    this.playerPrevPos.copy(this.playerPos);
    const followAlpha = 1 - Math.exp(-32 * dt);
    this.playerPos.lerp(this.playerTarget, followAlpha);
    this._clampMalletPosition(this.playerPos, true);
    this.playerVel.subVectors(this.playerPos, this.playerPrevPos).divideScalar(Math.max(dt, 0.0001));
  }

  _updateAIMallet(dt) {
    const preset = DIFFICULTY_PRESETS[this.difficulty];
    const desired = new THREE.Vector2(0, -this.halfL * 0.72);

    const puckOnAISide = this.puckPos.y < 0.04;
    if (puckOnAISide) {
      // Attack if puck is ahead of AI mallet, otherwise recover behind puck toward goal
      if (this.puckPos.y > this.aiPos.y - 0.03) {
        desired.x = this.puckPos.x;
        desired.y = Math.min(-0.08, this.puckPos.y - 0.02 + preset.attackBias * 0.06);
      } else {
        desired.x = this.puckPos.x * 0.65;
        desired.y = -this.halfL * 0.8;
      }
    } else {
      // Defend center-goal line based on predicted X
      desired.x = THREE.MathUtils.clamp(this.puckPos.x * 0.48, -this.halfGoal * 0.85, this.halfGoal * 0.85);
      desired.y = -this.halfL * 0.75;
    }

    const toDesired = desired.sub(this.aiPos);
    const dist = toDesired.length();
    const prevAI = this.aiPos.clone();

    if (dist > 0.0005) {
      const stepDist = Math.min(dist, preset.maxSpeed * dt);
      toDesired.normalize().multiplyScalar(stepDist);
      const alpha = Math.min(1, preset.reaction * dt);
      this.aiPos.addScaledVector(toDesired, Math.max(0.45, alpha));
    }

    this._clampMalletPosition(this.aiPos, false);
    this.aiVel.subVectors(this.aiPos, prevAI).divideScalar(Math.max(dt, 0.0001));
  }

  _stepPuck(dt) {
    const r = TABLE_CONFIG.puckRadius;

    // Air-cushion low friction
    this.puckVel.multiplyScalar(Math.exp(-0.38 * dt));
    this.puckPos.addScaledVector(this.puckVel, dt);

    // Side walls
    if (this.puckPos.x - r < -this.halfW) {
      this.puckPos.x = -this.halfW + r;
      this.puckVel.x = Math.abs(this.puckVel.x) * 0.92;
      this.sound.playWallHit(this.puckVel.length() / 2.5);
    } else if (this.puckPos.x + r > this.halfW) {
      this.puckPos.x = this.halfW - r;
      this.puckVel.x = -Math.abs(this.puckVel.x) * 0.92;
      this.sound.playWallHit(this.puckVel.length() / 2.5);
    }

    // End walls & goal detection
    const insideGoalMouth = Math.abs(this.puckPos.x) < this.halfGoal - r * 0.35;

    if (this.puckPos.y + r > this.halfL) {
      if (insideGoalMouth) {
        if (this.puckPos.y > this.halfL + r * 0.75) {
          this._scoreGoal(false); // AI scored on player
          return;
        }
      } else {
        this.puckPos.y = this.halfL - r;
        this.puckVel.y = -Math.abs(this.puckVel.y) * 0.92;
        this.sound.playWallHit(this.puckVel.length() / 2.5);
      }
    } else if (this.puckPos.y - r < -this.halfL) {
      if (insideGoalMouth) {
        if (this.puckPos.y < -this.halfL - r * 0.75) {
          this._scoreGoal(true); // Player scored on AI
          return;
        }
      } else {
        this.puckPos.y = -this.halfL + r;
        this.puckVel.y = Math.abs(this.puckVel.y) * 0.92;
        this.sound.playWallHit(this.puckVel.length() / 2.5);
      }
    }

    // Mallet collisions
    const hitPlayer = this._resolveMalletCollision(this.playerPos, this.playerVel);
    if (hitPlayer > 0) {
      this.sound.playPaddleHit(hitPlayer);
      this.onPlayerHit(Math.min(1, hitPlayer));
    }

    const hitAI = this._resolveMalletCollision(this.aiPos, this.aiVel);
    if (hitAI > 0) {
      this.sound.playPaddleHit(hitAI * 0.85);
    }

    // Clamp max puck velocity
    const speed = this.puckVel.length();
    if (speed > TABLE_CONFIG.maxPuckSpeed) {
      this.puckVel.multiplyScalar(TABLE_CONFIG.maxPuckSpeed / speed);
    }
  }

  _resolveMalletCollision(malletPos, malletVel) {
    const minDist = TABLE_CONFIG.puckRadius + TABLE_CONFIG.malletRadius;
    const delta = new THREE.Vector2().subVectors(this.puckPos, malletPos);
    const dist = delta.length();

    if (dist >= minDist) return 0;

    const normal = dist > 0.0001 ? delta.divideScalar(dist) : new THREE.Vector2(0, 1);
    // Separate puck cleanly from mallet
    this.puckPos.copy(malletPos).addScaledVector(normal, minDist + 0.001);

    const relVel = new THREE.Vector2().subVectors(this.puckVel, malletVel);
    const velAlongNormal = relVel.dot(normal);

    if (velAlongNormal < 0) {
      const restitution = 0.92;
      const impulse = -(1 + restitution) * velAlongNormal;
      this.puckVel.addScaledVector(normal, impulse);
      // Add slight mallet momentum transfer
      this.puckVel.addScaledVector(malletVel, 0.18);
      return Math.min(1.5, Math.abs(velAlongNormal) / 2.0 + 0.25);
    }

    // Gentle nudge even on slow contact so puck doesn't stick
    this.puckVel.addScaledVector(normal, 0.25);
    return 0.25;
  }

  _scoreGoal(playerScored) {
    if (playerScored) {
      this.scorePlayer += 1;
      this.sound.playGoal(true);
    } else {
      this.scoreAI += 1;
      this.sound.playGoal(false);
    }

    this.onScoreChange(this.scorePlayer, this.scoreAI);
    this._updateScoreboardTexture();

    if (this.scorePlayer >= TABLE_CONFIG.winScore) {
      this.matchOver = true;
      this.onBanner('Победа! Ти спечели мача!');
      return;
    }
    if (this.scoreAI >= TABLE_CONFIG.winScore) {
      this.matchOver = true;
      this.onBanner('AI спечели мача. Натисни "Нова игра"!');
      return;
    }

    this.onBanner(playerScored ? 'ГОЛ за теб!' : 'Гол за AI!');
    this._resetRound(playerScored ? -1 : 1);
  }

  _syncMeshes() {
    this.puckMesh.position.x = this.puckPos.x;
    this.puckMesh.position.z = this.puckPos.y;

    this.playerMesh.position.x = this.playerPos.x;
    this.playerMesh.position.z = this.playerPos.y;

    this.aiMesh.position.x = this.aiPos.x;
    this.aiMesh.position.z = this.aiPos.y;
  }
}
