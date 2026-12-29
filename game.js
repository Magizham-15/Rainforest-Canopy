/* ==========================================================================
   Rainforest Canopy — 2D HTML5 Canvas Game
   Clean modular structure with zero external dependencies (works over file://)
   Modules:
     1. Config & GameState
     2. Math Utilities
     3. InputManager
     4. RainforestBackground (layered parallax, sunbeams, vines, foliage)
     5. AmbientParticles (fireflies & drifting leaves)
     6. CanopyExplorer (basic player entity responding to keyboard input)
     7. GameEngine (requestAnimationFrame loop, resize, UI & state control)
   ========================================================================== */

(() => {
  "use strict";

  /* ------------------------------------------------------------------------
     1. Config & GameState
     ------------------------------------------------------------------------ */
  const GameState = Object.freeze({
    TITLE: "title",
    PLAYING: "playing",
    PAUSED: "paused",
    LEVEL_COMPLETE: "level_complete",
    TIME_UP: "time_up",
  });

  const PlayerState = Object.freeze({
    IDLE: "idle",
    WALKING: "walking",
    JUMPING: "jumping",
    FALLING: "falling",
  });

  const CONFIG = Object.freeze({
    maxDeltaSeconds: 0.05,
    maxDevicePixelRatio: 2,
    player: {
      width: 34,
      height: 54,
      moveSpeed: 280,
      acceleration: 15,
      drag: 13,
      airAcceleration: 10,
      airDrag: 4.5,
      gravity: 1350,
      fallGravityMultiplier: 1.25,
      jumpVelocity: -590,
      jumpCutMultiplier: 0.55,
      maxFallSpeed: 840,
      groundOffset: 54,
      paddingX: 44,
      paddingTop: 58,
    },
    ambient: {
      fireflyCount: 42,
      leafCount: 14,
      trailSpawnInterval: 0.045,
    },
  });

  /* ------------------------------------------------------------------------
     2. Math Utilities
     ------------------------------------------------------------------------ */
  const MathUtils = {
    clamp(value, min, max) {
      return Math.max(min, Math.min(max, value));
    },

    lerp(start, end, t) {
      return start + (end - start) * t;
    },

    randomRange(min, max) {
      return min + Math.random() * (max - min);
    },

    /**
     * Deterministic pseudo-random helper so procedural trees and vines stay
     * visually consistent across resizes.
     */
    seeded(seed) {
      const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
      return x - Math.floor(x);
    },
  };

  /* ------------------------------------------------------------------------
     3. InputManager — Keyboard Input Handling
     ------------------------------------------------------------------------ */
  class InputManager {
    constructor() {
      this.heldKeys = new Set();
      this.justPressedKeys = new Set();
      this.preventDefaultCodes = new Set([
        "ArrowUp",
        "ArrowDown",
        "ArrowLeft",
        "ArrowRight",
        "Space",
      ]);

      this.handleKeyDown = this.handleKeyDown.bind(this);
      this.handleKeyUp = this.handleKeyUp.bind(this);
      this.handleBlur = this.handleBlur.bind(this);
    }

    attach() {
      window.addEventListener("keydown", this.handleKeyDown, { passive: false });
      window.addEventListener("keyup", this.handleKeyUp);
      window.addEventListener("blur", this.handleBlur);
    }

    detach() {
      window.removeEventListener("keydown", this.handleKeyDown);
      window.removeEventListener("keyup", this.handleKeyUp);
      window.removeEventListener("blur", this.handleBlur);
    }

    handleKeyDown(event) {
      const code = event.code;
      if (this.preventDefaultCodes.has(code)) {
        event.preventDefault();
      }

      if (!this.heldKeys.has(code)) {
        this.justPressedKeys.add(code);
      }
      this.heldKeys.add(code);
    }

    handleKeyUp(event) {
      this.heldKeys.delete(event.code);
    }

    handleBlur() {
      this.heldKeys.clear();
      this.justPressedKeys.clear();
    }

    isDown(...codes) {
      return codes.some((code) => this.heldKeys.has(code));
    }

    wasPressed(...codes) {
      return codes.some((code) => this.justPressedKeys.has(code));
    }

    getMovementVector() {
      let x = 0;
      let y = 0;

      if (this.isDown("ArrowLeft", "KeyA")) x -= 1;
      if (this.isDown("ArrowRight", "KeyD")) x += 1;
      if (this.isDown("ArrowUp", "KeyW")) y -= 1;
      if (this.isDown("ArrowDown", "KeyS")) y += 1;

      if (x !== 0 && y !== 0) {
        const invLength = 1 / Math.SQRT2;
        x *= invLength;
        y *= invLength;
      }

      return { x, y };
    }

    endFrame() {
      this.justPressedKeys.clear();
    }
  }

  /* ------------------------------------------------------------------------
     3b. AudioManager — Procedural Web Audio Rainforest Ambience & SFX
     ------------------------------------------------------------------------ */
  class AudioManager {
    constructor() {
      this.ctx = null;
      this.masterGain = null;
      this.ambientGain = null;
      this.muted = false;
      this.ambientStarted = false;
      this.birdTimer = 2.0;
    }

    unlock() {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        this.ctx = new AudioCtx();
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = this.muted ? 0 : 0.7;
        this.masterGain.connect(this.ctx.destination);
      }
      if (this.ctx.state === "suspended") {
        this.ctx.resume();
      }
      if (!this.ambientStarted) {
        this.startAmbience();
      }
    }

    toggleMute() {
      this.muted = !this.muted;
      if (this.masterGain && this.ctx) {
        this.masterGain.gain.setTargetAtTime(
          this.muted ? 0 : 0.7,
          this.ctx.currentTime,
          0.05
        );
      }
      return this.muted;
    }

    startAmbience() {
      if (!this.ctx || this.ambientStarted) return;
      this.ambientStarted = true;

      this.ambientGain = this.ctx.createGain();
      this.ambientGain.gain.value = 0.22;
      this.ambientGain.connect(this.masterGain);

      // Soft filtered noise for distant waterfall + canopy wind
      const bufferSize = this.ctx.sampleRate * 3;
      const noiseBuffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
      const data = noiseBuffer.getChannelData(0);
      let lastOut = 0;
      for (let i = 0; i < bufferSize; i++) {
        const white = Math.random() * 2 - 1;
        data[i] = (lastOut + 0.03 * white) / 1.03;
        lastOut = data[i];
      }

      const noise = this.ctx.createBufferSource();
      noise.buffer = noiseBuffer;
      noise.loop = true;

      const filter = this.ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = 480;

      noise.connect(filter);
      filter.connect(this.ambientGain);
      noise.start();
    }

    update(dt, isPlaying) {
      if (!this.ctx || !this.ambientStarted || this.muted || !isPlaying) return;
      this.birdTimer -= dt;
      if (this.birdTimer <= 0) {
        this.birdTimer = MathUtils.randomRange(2.4, 5.4);
        this.playBirdChirp();
      }
    }

    playBirdChirp() {
      if (!this.ctx || this.muted) return;
      const now = this.ctx.currentTime;
      const notes = Math.random() > 0.45 ? 2 : 3;
      const baseFreq = MathUtils.randomRange(1650, 2400);

      for (let i = 0; i < notes; i++) {
        const t = now + i * 0.11;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(baseFreq, t);
        osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.32, t + 0.06);

        gain.gain.setValueAtTime(0.001, t);
        gain.gain.linearRampToValueAtTime(0.045, t + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.09);

        osc.connect(gain);
        gain.connect(this.masterGain);
        osc.start(t);
        osc.stop(t + 0.1);
      }
    }

    playJump() {
      if (!this.ctx || this.muted) return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(210, now);
      osc.frequency.exponentialRampToValueAtTime(460, now + 0.14);

      gain.gain.setValueAtTime(0.12, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);

      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.16);
    }

    playLand() {
      if (!this.ctx || this.muted) return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(135, now);
      osc.frequency.exponentialRampToValueAtTime(55, now + 0.08);

      gain.gain.setValueAtTime(0.1, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);

      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.1);
    }

    playSeedCollect() {
      if (!this.ctx || this.muted) return;
      const now = this.ctx.currentTime;
      const freqs = [587.33, 880];
      freqs.forEach((f, idx) => {
        const t = now + idx * 0.055;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(f, t);

        gain.gain.setValueAtTime(0.11, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.18);

        osc.connect(gain);
        gain.connect(this.masterGain);
        osc.start(t);
        osc.stop(t + 0.19);
      });
    }

    playObjectiveComplete() {
      if (!this.ctx || this.muted) return;
      const now = this.ctx.currentTime;
      const notes = [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((f, idx) => {
        const t = now + idx * 0.085;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(f, t);

        gain.gain.setValueAtTime(0.13, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.32);

        osc.connect(gain);
        gain.connect(this.masterGain);
        osc.start(t);
        osc.stop(t + 0.34);
      });
    }

    playHazardHit() {
      if (!this.ctx || this.muted) return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(160, now);
      osc.frequency.exponentialRampToValueAtTime(70, now + 0.18);

      gain.gain.setValueAtTime(0.1, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.19);

      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.2);
    }
  }

  /* ------------------------------------------------------------------------
     4. RainforestBackground — Procedural Layered Canopy & Waterfall Scene
     ------------------------------------------------------------------------ */
  class RainforestBackground {
    constructor() {
      this.width = 0;
      this.height = 0;
      this.farTrees = [];
      this.midTrees = [];
      this.waterfalls = [];
      this.vines = [];
      this.sunbeams = [];
      this.canopyClusters = [];
    }

    resize(width, height) {
      this.width = width;
      this.height = height;
      this.generateLayout();
    }

    generateLayout() {
      const w = this.width;
      const h = this.height;

      // Distant waterfalls nestled in the misty valley cliffs
      this.waterfalls = [
        {
          x: w * 0.27,
          topY: h * 0.34,
          bottomY: h * 0.72,
          width: Math.max(18, w * 0.022),
          speed: 1.15,
          phase: 0.4,
        },
        {
          x: w * 0.74,
          topY: h * 0.29,
          bottomY: h * 0.68,
          width: Math.max(24, w * 0.028),
          speed: 0.95,
          phase: 2.1,
        },
      ];

      // Distant soft trunk silhouettes
      const farCount = Math.max(10, Math.ceil(w / 130));
      this.farTrees = Array.from({ length: farCount }, (_, i) => {
        const r1 = MathUtils.seeded(i + 1.3);
        const r2 = MathUtils.seeded(i + 17.9);
        return {
          x: (i / farCount) * w + (r1 - 0.5) * 90,
          width: 22 + r2 * 40,
          lean: (r1 - 0.5) * 28,
        };
      });

      // Mid-ground tall rainforest trunks with branches & leafy crowns
      const midCount = Math.max(6, Math.ceil(w / 220));
      this.midTrees = Array.from({ length: midCount }, (_, i) => {
        const r1 = MathUtils.seeded(i + 41.2);
        const r2 = MathUtils.seeded(i + 63.7);
        return {
          x: (i / midCount) * w + (r1 - 0.5) * 110,
          width: 44 + r2 * 64,
          lean: (r1 - 0.5) * 48,
          branchY: h * (0.2 + r2 * 0.32),
          branchSide: r1 > 0.5 ? 1 : -1,
          hasSecondaryBranch: r2 > 0.4,
        };
      });

      // Hanging vines / lianas from the upper canopy
      const vineCount = Math.max(8, Math.ceil(w / 145));
      this.vines = Array.from({ length: vineCount }, (_, i) => {
        const r1 = MathUtils.seeded(i + 91.5);
        const r2 = MathUtils.seeded(i + 112.1);
        return {
          anchorX: (i + 0.3 + r1 * 0.5) * (w / vineCount),
          length: h * (0.22 + r2 * 0.44),
          swayAmp: 8 + r1 * 18,
          swaySpeed: 0.65 + r2 * 0.65,
          phase: r1 * Math.PI * 2,
          leafCount: 3 + Math.floor(r2 * 5),
        };
      });

      // Diagonal volumetric sunbeams piercing the canopy
      this.sunbeams = Array.from({ length: 5 }, (_, i) => {
        const r1 = MathUtils.seeded(i + 150.4);
        const r2 = MathUtils.seeded(i + 178.2);
        return {
          topX: w * (0.14 + i * 0.18 + (r1 - 0.5) * 0.06),
          width: 75 + r2 * 120,
          drift: 16 + r1 * 22,
          speed: 0.28 + r2 * 0.24,
          phase: r1 * Math.PI * 2,
          alpha: 0.065 + r2 * 0.075,
        };
      });

      // Upper canopy leaf clusters framing the top border
      const clusterCount = Math.max(11, Math.ceil(w / 110));
      this.canopyClusters = Array.from({ length: clusterCount }, (_, i) => {
        const r1 = MathUtils.seeded(i + 205.8);
        const r2 = MathUtils.seeded(i + 244.6);
        return {
          x: (i / (clusterCount - 1)) * w,
          y: -14 + r1 * 48,
          radius: 56 + r2 * 72,
          layer: i % 2,
          phase: r1 * Math.PI * 2,
        };
      });
    }

    render(ctx, time, cameraOffsetX, cameraOffsetY) {
      const w = this.width;
      const h = this.height;

      this.drawSkyGradient(ctx, w, h);
      this.drawSunGlow(ctx, w, h, time);
      this.drawMistyHorizon(ctx, w, h, cameraOffsetX * 0.08);
      this.drawWaterfalls(ctx, time, cameraOffsetX * 0.12);
      this.drawSunbeams(ctx, w, h, time, cameraOffsetX);
      this.drawFarTrees(ctx, w, h, cameraOffsetX * 0.2);
      this.drawAtmosphericMist(ctx, w, h, 0.3, h * 0.52);
      this.drawMidTrees(ctx, w, h, cameraOffsetX * 0.42, cameraOffsetY * 0.12);
      this.drawVines(ctx, time, cameraOffsetX * 0.52);
      this.drawGroundCanopy(ctx, w, h, time, cameraOffsetX * 0.65);
      this.drawUpperCanopy(ctx, time, cameraOffsetX * 0.58);
      this.drawForegroundFraming(ctx, w, h, time);
    }

    drawSkyGradient(ctx, w, h) {
      const sky = ctx.createLinearGradient(0, 0, 0, h);
      sky.addColorStop(0, "#245d44");
      sky.addColorStop(0.28, "#1b4b38");
      sky.addColorStop(0.58, "#103528");
      sky.addColorStop(0.84, "#0a221a");
      sky.addColorStop(1, "#061510");
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, w, h);
    }

    drawSunGlow(ctx, w, h, time) {
      const glowX = w * 0.52 + Math.sin(time * 0.18) * 28;
      const glowY = h * 0.12;
      const radius = Math.max(w, h) * 0.55;
      const sun = ctx.createRadialGradient(glowX, glowY, 10, glowX, glowY, radius);
      sun.addColorStop(0, "rgba(232, 244, 166, 0.36)");
      sun.addColorStop(0.25, "rgba(164, 219, 134, 0.17)");
      sun.addColorStop(0.6, "rgba(56, 132, 92, 0.05)");
      sun.addColorStop(1, "rgba(10, 34, 26, 0)");
      ctx.fillStyle = sun;
      ctx.fillRect(0, 0, w, h);
    }

    drawWaterfalls(ctx, time, offsetX) {
      ctx.save();
      for (const wf of this.waterfalls) {
        const x = wf.x - offsetX;
        const height = wf.bottomY - wf.topY;

        // Soft vertical water ribbon
        const waterGrad = ctx.createLinearGradient(x, wf.topY, x, wf.bottomY);
        waterGrad.addColorStop(0, "rgba(195, 240, 232, 0.35)");
        waterGrad.addColorStop(0.5, "rgba(155, 224, 214, 0.22)");
        waterGrad.addColorStop(1, "rgba(140, 210, 200, 0.04)");

        ctx.fillStyle = waterGrad;
        ctx.fillRect(x - wf.width * 0.5, wf.topY, wf.width, height);

        // Animated cascading foam streaks
        ctx.strokeStyle = "rgba(230, 250, 245, 0.35)";
        ctx.lineWidth = 2;
        for (let s = 0; s < 3; s++) {
          const sx = x + (s - 1) * (wf.width * 0.24);
          const progress = ((time * wf.speed + wf.phase + s * 0.33) % 1);
          const sy = wf.topY + progress * (height - 28);
          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.lineTo(sx, Math.min(wf.bottomY, sy + 26));
          ctx.stroke();
        }

        // Misty splash plume at the base
        const mistRadius = wf.width * 1.9 + Math.sin(time * 2 + wf.phase) * 4;
        const mist = ctx.createRadialGradient(
          x,
          wf.bottomY,
          2,
          x,
          wf.bottomY,
          mistRadius
        );
        mist.addColorStop(0, "rgba(214, 245, 236, 0.28)");
        mist.addColorStop(1, "rgba(160, 218, 204, 0)");
        ctx.fillStyle = mist;
        ctx.beginPath();
        ctx.arc(x, wf.bottomY, mistRadius, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    drawSunbeams(ctx, w, h, time, offsetX) {
      ctx.save();
      ctx.globalCompositeOperation = "screen";

      for (const beam of this.sunbeams) {
        const sway = Math.sin(time * beam.speed + beam.phase) * beam.drift;
        const x1 = beam.topX + sway - offsetX * 0.1;
        const spread = h * 0.38;

        const grad = ctx.createLinearGradient(x1, 0, x1 + spread * 0.5, h);
        grad.addColorStop(0, `rgba(226, 244, 168, ${beam.alpha})`);
        grad.addColorStop(0.55, `rgba(176, 224, 146, ${beam.alpha * 0.48})`);
        grad.addColorStop(1, "rgba(120, 190, 130, 0)");

        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(x1 - beam.width * 0.4, 0);
        ctx.lineTo(x1 + beam.width * 0.4, 0);
        ctx.lineTo(x1 + spread + beam.width * 1.1, h);
        ctx.lineTo(x1 + spread - beam.width * 0.8, h);
        ctx.closePath();
        ctx.fill();
      }

      ctx.restore();
    }

    drawMistyHorizon(ctx, w, h, offsetX) {
      ctx.fillStyle = "rgba(16, 56, 42, 0.55)";
      ctx.beginPath();
      ctx.moveTo(0, h);
      const steps = 14;
      for (let i = 0; i <= steps; i++) {
        const px = (i / steps) * w;
        const py =
          h * 0.62 +
          Math.sin(i * 0.9 - offsetX * 0.008) * 32 +
          Math.cos(i * 1.7) * 18;
        ctx.lineTo(px, py);
      }
      ctx.lineTo(w, h);
      ctx.closePath();
      ctx.fill();
    }

    drawFarTrees(ctx, w, h, offsetX) {
      ctx.fillStyle = "rgba(12, 42, 32, 0.72)";
      for (const tree of this.farTrees) {
        const x = tree.x - offsetX;
        const halfW = tree.width * 0.5;
        ctx.beginPath();
        ctx.moveTo(x - halfW * 1.25, h);
        ctx.lineTo(x - halfW * 0.75 + tree.lean, 0);
        ctx.lineTo(x + halfW * 0.75 + tree.lean, 0);
        ctx.lineTo(x + halfW * 1.25, h);
        ctx.closePath();
        ctx.fill();
      }
    }

    drawAtmosphericMist(ctx, w, h, maxAlpha, startY) {
      const mist = ctx.createLinearGradient(0, startY, 0, h);
      mist.addColorStop(0, "rgba(160, 218, 174, 0)");
      mist.addColorStop(0.55, `rgba(128, 198, 152, ${maxAlpha * 0.32})`);
      mist.addColorStop(1, "rgba(8, 28, 21, 0.52)");
      ctx.fillStyle = mist;
      ctx.fillRect(0, startY, w, h - startY);
    }

    drawMidTrees(ctx, w, h, offsetX, offsetY) {
      for (const tree of this.midTrees) {
        const x = tree.x - offsetX;
        const baseW = tree.width * 0.55;
        const topW = tree.width * 0.36;

        // Trunk gradient for subtle sunlit rim
        const trunkGrad = ctx.createLinearGradient(x - baseW, 0, x + baseW, 0);
        trunkGrad.addColorStop(0, "#092119");
        trunkGrad.addColorStop(0.55, "#0f3025");
        trunkGrad.addColorStop(1, "#1e4f39");
        ctx.fillStyle = trunkGrad;

        ctx.beginPath();
        ctx.moveTo(x - baseW * 1.35, h + 10);
        ctx.quadraticCurveTo(x - baseW * 0.9, h * 0.65 - offsetY, x - topW + tree.lean, -10);
        ctx.lineTo(x + topW + tree.lean, -10);
        ctx.quadraticCurveTo(x + baseW * 0.9, h * 0.65 - offsetY, x + baseW * 1.35, h + 10);
        ctx.closePath();
        ctx.fill();

        // Sweeping canopy branch
        const by = tree.branchY - offsetY * 0.5;
        const dir = tree.branchSide;
        ctx.strokeStyle = "#0e2f23";
        ctx.lineWidth = Math.max(8, tree.width * 0.16);
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(x + tree.lean * 0.45, by);
        ctx.quadraticCurveTo(x + dir * 95, by - 22, x + dir * 210, by + 16);
        ctx.stroke();

        // Moss highlight on upper branch edge
        ctx.strokeStyle = "rgba(122, 188, 114, 0.24)";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(x + tree.lean * 0.45, by - 3);
        ctx.quadraticCurveTo(x + dir * 95, by - 25, x + dir * 195, by + 11);
        ctx.stroke();
      }
    }

    drawVines(ctx, time, offsetX) {
      ctx.save();
      ctx.lineCap = "round";

      for (const vine of this.vines) {
        const startX = vine.anchorX - offsetX;
        const sway = Math.sin(time * vine.swaySpeed + vine.phase) * vine.swayAmp;
        const midX = startX + sway * 0.45;
        const midY = vine.length * 0.52;
        const endX = startX + sway;
        const endY = vine.length;

        ctx.strokeStyle = "rgba(22, 68, 48, 0.85)";
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.moveTo(startX, -8);
        ctx.quadraticCurveTo(midX, midY, endX, endY);
        ctx.stroke();

        // Small teardrop leaves along the vine
        ctx.fillStyle = "rgba(56, 134, 86, 0.72)";
        for (let i = 1; i <= vine.leafCount; i++) {
          const t = i / (vine.leafCount + 0.6);
          const lx = (1 - t) * (1 - t) * startX + 2 * (1 - t) * t * midX + t * t * endX;
          const ly = (1 - t) * (1 - t) * -8 + 2 * (1 - t) * t * midY + t * t * endY;
          const side = i % 2 === 0 ? 1 : -1;

          ctx.save();
          ctx.translate(lx, ly);
          ctx.rotate(side * 0.65 + Math.sin(time * 1.4 + i) * 0.08);
          ctx.beginPath();
          ctx.ellipse(side * 8, 0, 9, 4, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }

      ctx.restore();
    }

    drawGroundCanopy(ctx, w, h, time, offsetX) {
      // Soft rolling mossy canopy ridge at the bottom of the screen
      ctx.fillStyle = "#081f17";
      ctx.beginPath();
      ctx.moveTo(0, h);
      const count = 16;
      for (let i = 0; i <= count; i++) {
        const px = (i / count) * w;
        const wave = Math.sin(i * 0.75 + offsetX * 0.01) * 18 + Math.cos(i * 1.6) * 9;
        ctx.lineTo(px, h - 42 + wave);
      }
      ctx.lineTo(w, h);
      ctx.closePath();
      ctx.fill();

      // Subtle swaying fern fronds along the lower edge
      const fernCount = Math.max(8, Math.ceil(w / 140));
      for (let i = 0; i < fernCount; i++) {
        const baseX = (i / (fernCount - 1)) * w + Math.sin(i * 2.1) * 20;
        const sway = Math.sin(time * 1.15 + i * 0.9) * 0.08;
        this.drawFernFrond(ctx, baseX, h + 6, 48 + (i % 3) * 14, -0.35 + (i % 2) * 0.7 + sway);
      }
    }

    drawFernFrond(ctx, x, y, length, angle) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);
      ctx.fillStyle = "rgba(17, 59, 42, 0.85)";
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(-18, -length * 0.55, 0, -length);
      ctx.quadraticCurveTo(18, -length * 0.55, 0, 0);
      ctx.fill();
      ctx.restore();
    }

    drawUpperCanopy(ctx, time, offsetX) {
      for (const c of this.canopyClusters) {
        const sway = Math.sin(time * 0.8 + c.phase) * 5;
        const x = c.x - offsetX * (c.layer === 0 ? 0.14 : 0.24) + sway;
        ctx.fillStyle = c.layer === 0 ? "#0a2a1e" : "#071d15";
        ctx.beginPath();
        ctx.arc(x, c.y, c.radius, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    drawForegroundFraming(ctx, w, h, time) {
      // Soft dark botanical vignette for focus and single-screen depth
      const vignette = ctx.createRadialGradient(
        w * 0.5,
        h * 0.46,
        Math.min(w, h) * 0.28,
        w * 0.5,
        h * 0.5,
        Math.max(w, h) * 0.72
      );
      vignette.addColorStop(0, "rgba(4, 16, 12, 0)");
      vignette.addColorStop(1, "rgba(2, 10, 8, 0.56)");
      ctx.fillStyle = vignette;
      ctx.fillRect(0, 0, w, h);

      // Gentle silhouette framing trunks at left and right edges
      const edgeW = Math.min(90, w * 0.08);
      const sway = Math.sin(time * 0.55) * 4;

      ctx.fillStyle = "#04120d";
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(edgeW + sway * 0.4, 0);
      ctx.quadraticCurveTo(edgeW * 0.55, h * 0.5, edgeW * 1.15, h);
      ctx.lineTo(0, h);
      ctx.closePath();
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(w, 0);
      ctx.lineTo(w - edgeW - sway * 0.4, 0);
      ctx.quadraticCurveTo(w - edgeW * 0.55, h * 0.5, w - edgeW * 1.15, h);
      ctx.lineTo(w, h);
      ctx.closePath();
      ctx.fill();
    }
  }

  /* ------------------------------------------------------------------------
     5. AmbientParticles — Fireflies, Falling Leaves & Player Trail
     ------------------------------------------------------------------------ */
  class AmbientParticles {
    constructor() {
      this.width = 0;
      this.height = 0;
      this.fireflies = [];
      this.leaves = [];
      this.trail = [];
    }

    resize(width, height) {
      const firstInit = this.fireflies.length === 0;
      this.width = width;
      this.height = height;

      if (firstInit) {
        this.initFireflies();
        this.initLeaves();
      } else {
        for (const fly of this.fireflies) {
          fly.x = MathUtils.clamp(fly.x, 0, width);
          fly.y = MathUtils.clamp(fly.y, 0, height);
        }
      }
    }

    initFireflies() {
      this.fireflies = Array.from({ length: CONFIG.ambient.fireflyCount }, () => ({
        x: Math.random() * this.width,
        y: Math.random() * this.height,
        vx: MathUtils.randomRange(-14, 14),
        vy: MathUtils.randomRange(-10, 10),
        radius: MathUtils.randomRange(1.4, 3.2),
        phase: Math.random() * Math.PI * 2,
        pulseSpeed: MathUtils.randomRange(1.4, 3.2),
      }));
    }

    initLeaves() {
      this.leaves = Array.from({ length: CONFIG.ambient.leafCount }, () =>
        this.createLeaf(true)
      );
    }

    createLeaf(randomY = false) {
      const colors = ["#7cb868", "#9fd06e", "#5b9e59", "#c2dc7f"];
      return {
        x: Math.random() * this.width,
        y: randomY ? Math.random() * this.height : -20,
        size: MathUtils.randomRange(5, 10),
        fallSpeed: MathUtils.randomRange(20, 42),
        swayAmp: MathUtils.randomRange(18, 42),
        swayFreq: MathUtils.randomRange(0.7, 1.5),
        rotation: Math.random() * Math.PI * 2,
        rotSpeed: MathUtils.randomRange(-1.4, 1.4),
        phase: Math.random() * Math.PI * 2,
        color: colors[Math.floor(Math.random() * colors.length)],
      };
    }

    spawnTrail(x, y, boosting) {
      this.trail.push({
        x,
        y,
        life: boosting ? 0.55 : 0.42,
        maxLife: boosting ? 0.55 : 0.42,
        radius: boosting ? 6 : 4,
        color: boosting ? "246, 226, 134" : "196, 240, 136",
      });
    }

    update(dt, time) {
      // Update fireflies
      for (const fly of this.fireflies) {
        fly.x += fly.vx * dt + Math.sin(time * 0.8 + fly.phase) * 8 * dt;
        fly.y += fly.vy * dt + Math.cos(time * 0.7 + fly.phase) * 6 * dt;

        if (fly.x < -12) fly.x = this.width + 12;
        if (fly.x > this.width + 12) fly.x = -12;
        if (fly.y < -12) fly.y = this.height + 12;
        if (fly.y > this.height + 12) fly.y = -12;
      }

      // Update drifting leaves
      for (let i = 0; i < this.leaves.length; i++) {
        const leaf = this.leaves[i];
        leaf.y += leaf.fallSpeed * dt;
        leaf.x += Math.sin(time * leaf.swayFreq + leaf.phase) * leaf.swayAmp * dt;
        leaf.rotation += leaf.rotSpeed * dt;

        if (leaf.y > this.height + 24) {
          this.leaves[i] = this.createLeaf(false);
        }
      }

      // Update player trail motes
      for (let i = this.trail.length - 1; i >= 0; i--) {
        const mote = this.trail[i];
        mote.life -= dt;
        mote.y -= 10 * dt;
        if (mote.life <= 0) {
          this.trail.splice(i, 1);
        }
      }
    }

    render(ctx, time) {
      // Trail motes
      for (const mote of this.trail) {
        const alpha = (mote.life / mote.maxLife) * 0.65;
        ctx.fillStyle = `rgba(${mote.color}, ${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(mote.x, mote.y, mote.radius * (mote.life / mote.maxLife), 0, Math.PI * 2);
        ctx.fill();
      }

      // Falling leaves
      for (const leaf of this.leaves) {
        ctx.save();
        ctx.translate(leaf.x, leaf.y);
        ctx.rotate(leaf.rotation);
        ctx.globalAlpha = 0.62;
        ctx.fillStyle = leaf.color;
        ctx.beginPath();
        ctx.ellipse(0, 0, leaf.size, leaf.size * 0.42, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Glowing fireflies
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      for (const fly of this.fireflies) {
        const pulse = 0.4 + 0.6 * (0.5 + 0.5 * Math.sin(time * fly.pulseSpeed + fly.phase));
        const glowRadius = fly.radius * 4.5;
        const grad = ctx.createRadialGradient(fly.x, fly.y, 0, fly.x, fly.y, glowRadius);
        grad.addColorStop(0, `rgba(244, 240, 160, ${(pulse * 0.85).toFixed(3)})`);
        grad.addColorStop(0.4, `rgba(182, 232, 118, ${(pulse * 0.25).toFixed(3)})`);
        grad.addColorStop(1, "rgba(182, 232, 118, 0)");
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(fly.x, fly.y, glowRadius, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  /* ------------------------------------------------------------------------
     5b. PlatformManager — Canopy Branches, Wooden Surfaces & Large Leaves
     ------------------------------------------------------------------------ */
  class PlatformManager {
    constructor() {
      this.platforms = [];
    }

    resize(width, height, level = 1) {
      const groundY = Math.max(120, height - CONFIG.player.groundOffset);

      if (level === 1) {
        // Level 1: Beginner-friendly tutorial with gentle steps, then slightly wider gaps
        this.platforms = [
          {
            type: "branch",
            x: width * 0.14,
            y: groundY - 78,
            width: Math.max(140, width * 0.19),
            height: 18,
          },
          {
            type: "wood",
            x: width * 0.37,
            y: groundY - 145,
            width: Math.max(135, width * 0.18),
            height: 18,
          },
          {
            type: "leaf",
            x: width * 0.62,
            y: groundY - 210,
            width: Math.max(125, width * 0.16),
            height: 16,
          },
          {
            type: "branch",
            x: width * 0.4,
            y: groundY - 275,
            width: Math.max(125, width * 0.16),
            height: 18,
            isFinal: true,
          },
        ].filter((p) => p.y > 70);
        return;
      }

      // Level 2+: Narrower landing areas, varying heights, and reachable gaps
      this.platforms = [
        // Starting spawn platform directly beneath the player
        {
          type: "wood",
          x: width * 0.5 - 65,
          y: groundY,
          width: 130,
          height: 18,
          isSpawn: true,
        },
        {
          type: "branch",
          x: width * 0.1,
          y: groundY - 92,
          width: Math.max(92, width * 0.11),
          height: 18,
        },
        {
          type: "leaf",
          x: width * 0.28,
          y: groundY - 148,
          width: Math.max(88, width * 0.1),
          height: 16,
          isSlippery: true,
        },
        {
          type: "wood",
          x: width * 0.48,
          y: groundY - 122,
          width: Math.max(94, width * 0.11),
          height: 18,
        },
        {
          type: "wood",
          x: width * 0.65,
          y: groundY - 195,
          width: Math.max(90, width * 0.1),
          height: 18,
        },
        {
          type: "branch",
          x: width * 0.42,
          baseX: width * 0.42,
          y: groundY - 235,
          width: Math.max(92, width * 0.11),
          height: 18,
          isMoving: true,
          moveRange: Math.min(55, width * 0.055),
          moveSpeed: 1.4,
          dx: 0,
        },
        {
          type: "leaf",
          x: width * 0.22,
          y: groundY - 275,
          width: Math.max(86, width * 0.1),
          height: 16,
          isSlippery: true,
          isDisappearing: true,
          solid: true,
          disappearTimer: 0,
          respawnTimer: 0,
        },
        {
          type: "leaf",
          x: width * 0.42,
          y: groundY - 320,
          width: Math.max(96, width * 0.11),
          height: 16,
          isFinal: true,
        },
      ].filter((p) => p.y > 70);
    }

    update(dt, time, standingPlatform) {
      for (const p of this.platforms) {
        if (p.isMoving) {
          const prevX = p.x;
          p.x = p.baseX + Math.sin(time * p.moveSpeed) * p.moveRange;
          p.dx = p.x - prevX;
        } else {
          p.dx = 0;
        }

        if (p.isDisappearing) {
          if (p.solid) {
            if (standingPlatform === p && p.disappearTimer === 0) {
              p.disappearTimer = 0.85;
            }
            if (p.disappearTimer > 0) {
              p.disappearTimer -= dt;
              if (p.disappearTimer <= 0) {
                p.disappearTimer = 0;
                p.solid = false;
                p.respawnTimer = 2.2;
              }
            }
          } else {
            p.respawnTimer -= dt;
            if (p.respawnTimer <= 0) {
              p.respawnTimer = 0;
              p.solid = true;
            }
          }
        }
      }
    }

    render(ctx) {
      for (const p of this.platforms) {
        if (p.isMoving) {
          ctx.save();
          ctx.strokeStyle = "rgba(216, 239, 139, 0.22)";
          ctx.setLineDash([4, 4]);
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(p.baseX - p.moveRange + p.width * 0.5, p.y + p.height * 0.5);
          ctx.lineTo(p.baseX + p.moveRange + p.width * 0.5, p.y + p.height * 0.5);
          ctx.stroke();
          ctx.restore();
        }

        if (p.type === "branch") {
          this.drawBranchPlatform(ctx, p);
        } else if (p.type === "wood") {
          this.drawWoodPlatform(ctx, p);
        } else {
          this.drawLeafPlatform(ctx, p);
        }
      }
    }

    drawBranchPlatform(ctx, p) {
      ctx.save();
      // Bark body
      const grad = ctx.createLinearGradient(p.x, p.y, p.x, p.y + p.height);
      grad.addColorStop(0, "#4b3626");
      grad.addColorStop(1, "#2a1d14");
      ctx.fillStyle = grad;
      ctx.strokeStyle = "#1a110b";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.roundRect(p.x, p.y, p.width, p.height, 9);
      ctx.fill();
      ctx.stroke();

      // Mossy top highlight
      ctx.fillStyle = p.isFinal ? "#b8eb72" : "#5aa454";
      ctx.beginPath();
      ctx.roundRect(p.x + 6, p.y, p.width - 12, 5.5, 4);
      ctx.fill();

      // Subtle golden beacon on the final canopy platform
      if (p.isFinal) {
        const bx = p.x + p.width * 0.5;
        ctx.fillStyle = "rgba(246, 232, 140, 0.85)";
        ctx.beginPath();
        ctx.arc(bx, p.y - 8, 4, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    drawWoodPlatform(ctx, p) {
      ctx.save();
      // Rope/vine ties at ends
      ctx.strokeStyle = "#3a6b42";
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(p.x + 14, p.y + 2);
      ctx.lineTo(p.x + 14, p.y - 12);
      ctx.moveTo(p.x + p.width - 14, p.y + 2);
      ctx.lineTo(p.x + p.width - 14, p.y - 12);
      ctx.stroke();

      // Wooden plank surface
      const grad = ctx.createLinearGradient(p.x, p.y, p.x, p.y + p.height);
      grad.addColorStop(0, "#a87344");
      grad.addColorStop(1, "#6e4726");
      ctx.fillStyle = grad;
      ctx.strokeStyle = "#382210";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.roundRect(p.x, p.y, p.width, p.height, 4);
      ctx.fill();
      ctx.stroke();

      // Subtle plank grain
      ctx.strokeStyle = "rgba(56, 34, 16, 0.45)";
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(p.x + 8, p.y + p.height * 0.5);
      ctx.lineTo(p.x + p.width - 8, p.y + p.height * 0.5);
      ctx.stroke();
      ctx.restore();
    }

    drawLeafPlatform(ctx, p) {
      ctx.save();
      if (p.isDisappearing && !p.solid) {
        // Faint ghost outline while disappeared
        ctx.strokeStyle = "rgba(180, 235, 160, 0.3)";
        ctx.setLineDash([4, 4]);
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.ellipse(
          p.x + p.width * 0.5,
          p.y + p.height * 0.45,
          p.width * 0.5,
          p.height * 0.58,
          0,
          0,
          Math.PI * 2
        );
        ctx.stroke();
        ctx.restore();
        return;
      }

      const shakeX =
        p.isDisappearing && p.disappearTimer > 0
          ? Math.sin(p.disappearTimer * 48) * 3
          : 0;
      const cx = p.x + p.width * 0.5 + shakeX;
      const cy = p.y + p.height * 0.45;
      if (p.isDisappearing && p.disappearTimer > 0) {
        ctx.globalAlpha = Math.max(0.35, p.disappearTimer / 0.85);
      }
      const grad = ctx.createLinearGradient(p.x, p.y, p.x + p.width, p.y + p.height);
      grad.addColorStop(0, "#4ea854");
      grad.addColorStop(0.5, "#74c965");
      grad.addColorStop(1, "#3d8c49");

      ctx.fillStyle = grad;
      ctx.strokeStyle = p.isDisappearing ? "#f1d97c" : "#22592c";
      ctx.lineWidth = p.isDisappearing ? 1.8 : 1.5;
      ctx.beginPath();
      ctx.ellipse(cx, cy, p.width * 0.5, p.height * 0.58, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Central leaf vein
      ctx.strokeStyle = "rgba(210, 244, 160, 0.55)";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(p.x + 10, cy);
      ctx.lineTo(p.x + p.width - 10, cy);
      ctx.stroke();

      // Visible dewy/slippery indicator on wet leaf platforms
      if (p.isSlippery) {
        ctx.strokeStyle = "rgba(185, 245, 255, 0.78)";
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(p.x + 16, p.y + 3);
        ctx.lineTo(p.x + p.width - 16, p.y + 3);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  /* ------------------------------------------------------------------------
     5c. SeedManager — Collectible Glowing Seeds & Collection Animations
     ------------------------------------------------------------------------ */
  class SeedManager {
    constructor() {
      this.seeds = [];
      this.bursts = [];
    }

    spawnFromPlatforms(platforms, level = 1) {
      this.seeds = [];
      this.bursts = [];

      if (level === 1) {
        platforms.forEach((p, idx) => {
          const count = p.width >= 120 && idx % 2 === 0 ? 2 : 1;
          for (let i = 0; i < count; i++) {
            const ratio = count === 1 ? 0.5 : i === 0 ? 0.3 : 0.7;
            this.seeds.push({
              x: p.x + p.width * ratio,
              baseY: p.y - 22,
              y: p.y - 22,
              radius: 9,
              phase: idx * 1.1 + i * 0.8,
            });
          }
        });
        return;
      }

      // Level 2+: Strategic seed placements (edges, high arcs, and side detours)
      platforms.forEach((p, idx) => {
        if (p.isFinal) return; // Keep final platform clear as the summit goal
        const edgeRatio = idx % 2 === 0 ? 0.2 : 0.82;
        const arcOffset = idx % 3 === 1 ? -46 : -22;
        this.seeds.push({
          x: p.x + p.width * edgeRatio,
          baseY: p.y + arcOffset,
          y: p.y + arcOffset,
          radius: 9,
          phase: idx * 1.3,
        });
      });
    }

    update(dt, time, player) {
      let collectedCount = 0;
      const playerCenterX = player.x;
      const playerCenterY = player.y - 24;
      const hitRadius = 24;

      for (let i = this.seeds.length - 1; i >= 0; i--) {
        const seed = this.seeds[i];
        seed.y = seed.baseY + Math.sin(time * 3.2 + seed.phase) * 5;

        const dist = Math.hypot(playerCenterX - seed.x, playerCenterY - seed.y);
        if (dist <= hitRadius + seed.radius) {
          this.spawnBurst(seed.x, seed.y);
          this.seeds.splice(i, 1);
          collectedCount += 1;
        }
      }

      for (let i = this.bursts.length - 1; i >= 0; i--) {
        const b = this.bursts[i];
        b.life -= dt;
        b.y -= 28 * dt;
        for (const spark of b.sparks) {
          spark.x += spark.vx * dt;
          spark.y += spark.vy * dt;
        }
        if (b.life <= 0) {
          this.bursts.splice(i, 1);
        }
      }

      return collectedCount;
    }

    spawnBurst(x, y) {
      const sparks = Array.from({ length: 10 }, (_, i) => {
        const angle = (i / 10) * Math.PI * 2 + Math.random() * 0.3;
        const speed = MathUtils.randomRange(45, 95);
        return {
          x,
          y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          radius: MathUtils.randomRange(2, 3.8),
        };
      });
      this.bursts.push({
        x,
        y,
        life: 0.65,
        maxLife: 0.65,
        sparks,
      });
    }

    render(ctx, time) {
      // Render glowing seeds
      for (const seed of this.seeds) {
        const pulse = 0.78 + 0.22 * Math.sin(time * 4 + seed.phase);
        const auraRadius = 24 * pulse;

        ctx.save();
        ctx.translate(seed.x, seed.y);

        // Bioluminescent aura
        const aura = ctx.createRadialGradient(0, 0, 2, 0, 0, auraRadius);
        aura.addColorStop(0, "rgba(255, 245, 168, 0.75)");
        aura.addColorStop(0.5, "rgba(176, 238, 118, 0.28)");
        aura.addColorStop(1, "rgba(176, 238, 118, 0)");
        ctx.fillStyle = aura;
        ctx.beginPath();
        ctx.arc(0, 0, auraRadius, 0, Math.PI * 2);
        ctx.fill();

        // Seed body
        const bodyGrad = ctx.createRadialGradient(-2, -3, 1, 0, 0, seed.radius);
        bodyGrad.addColorStop(0, "#fffbe0");
        bodyGrad.addColorStop(0.55, "#e6eb78");
        bodyGrad.addColorStop(1, "#62c468");
        ctx.fillStyle = bodyGrad;
        ctx.beginPath();
        ctx.ellipse(0, 1, 6.5, 8.5, 0, 0, Math.PI * 2);
        ctx.fill();

        // Tiny sprout tip
        ctx.strokeStyle = "#d8ef8b";
        ctx.lineWidth = 1.8;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(0, -7);
        ctx.quadraticCurveTo(4, -12, 7, -10);
        ctx.stroke();

        ctx.restore();
      }

      // Render collection bursts
      for (const b of this.bursts) {
        const alpha = Math.max(0, b.life / b.maxLife);
        ctx.save();
        ctx.fillStyle = `rgba(246, 232, 140, ${alpha.toFixed(3)})`;
        for (const spark of b.sparks) {
          ctx.beginPath();
          ctx.arc(spark.x, spark.y, spark.radius * alpha, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.font = "bold 14px 'Segoe UI', system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.fillStyle = `rgba(248, 244, 176, ${alpha.toFixed(3)})`;
        ctx.fillText("+10", b.x, b.y - 8);
        ctx.restore();
      }
    }
  }

  /* ------------------------------------------------------------------------
     5d. HazardManager — Falling Branches & Moving Thorny Vines
     ------------------------------------------------------------------------ */
  class HazardManager {
    constructor() {
      this.vines = [];
      this.fallingBranches = [];
      this.shiftingObstacles = [];
      this.spawnTimer = 2.5;
    }

    reset(width, height, level) {
      this.fallingBranches = [];
      this.shiftingObstacles = [];
      this.spawnTimer = 2.4;

      if (level <= 1) {
        // Keep Level 1 beginner-friendly with no thorny vines or shifting obstacles
        this.vines = [];
        return;
      }

      this.shiftingObstacles = [
        {
          baseX: width * 0.5,
          y: Math.max(140, height - 220),
          rangeX: Math.min(95, width * 0.11),
          speed: 1.15,
          radius: 14,
        },
      ];

      this.vines = [
        {
          anchorX: width * 0.48,
          topY: 0,
          length: Math.min(height * 0.36, 210),
          swayAmp: 46,
          speed: 1.5,
          phase: 0,
        },
        {
          anchorX: width * 0.76,
          topY: 0,
          length: Math.min(height * 0.32, 185),
          swayAmp: 38,
          speed: 1.8,
          phase: 1.9,
        },
      ];
    }

    update(dt, time, width, height, level, player) {
      let hit = false;
      const px = player.x;
      const py = player.y - 24;

      // Update moving thorny vines
      for (const v of this.vines) {
        const tipX = v.anchorX + Math.sin(time * v.speed + v.phase) * v.swayAmp;
        const tipY = v.topY + v.length;
        // Check collision near the lower half of the thorny vine
        const midX = (v.anchorX + tipX) * 0.5;
        const midY = v.topY + v.length * 0.65;
        if (
          Math.hypot(px - tipX, py - tipY) < 20 ||
          Math.hypot(px - midX, py - midY) < 18
        ) {
          hit = true;
        }
      }

      // Update periodically shifting obstacles
      for (const obs of this.shiftingObstacles) {
        const ox = obs.baseX + Math.sin(time * obs.speed) * obs.rangeX;
        if (Math.hypot(px - ox, py - obs.y) < obs.radius + 14) {
          hit = true;
        }
      }

      // Spawn telegraphed falling branches/leaves (Level 2+)
      if (level >= 2) {
        this.spawnTimer -= dt;
        if (this.spawnTimer <= 0) {
          this.spawnTimer = MathUtils.randomRange(2.6, 4.2);
          this.fallingBranches.push({
            x: MathUtils.randomRange(70, Math.max(80, width - 70)),
            y: -20,
            vy: 0,
            warningTimer: 1.1,
            rotation: MathUtils.randomRange(-0.4, 0.4),
            rotSpeed: MathUtils.randomRange(-2.2, 2.2),
          });
        }
      }

      // Update falling branches
      for (let i = this.fallingBranches.length - 1; i >= 0; i--) {
        const b = this.fallingBranches[i];
        if (b.warningTimer > 0) {
          b.warningTimer -= dt;
          continue;
        }

        b.vy = Math.min(420, b.vy + 520 * dt);
        b.y += b.vy * dt;
        b.rotation += b.rotSpeed * dt;

        if (Math.hypot(px - b.x, py - b.y) < 24) {
          hit = true;
          this.fallingBranches.splice(i, 1);
          continue;
        }

        if (b.y > height + 30) {
          this.fallingBranches.splice(i, 1);
        }
      }

      return hit;
    }

    render(ctx, time) {
      // Render moving thorny vines
      for (const v of this.vines) {
        const tipX = v.anchorX + Math.sin(time * v.speed + v.phase) * v.swayAmp;
        const tipY = v.topY + v.length;

        ctx.save();
        ctx.strokeStyle = "#4d1f26";
        ctx.lineWidth = 4;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(v.anchorX, v.topY);
        ctx.quadraticCurveTo(
          (v.anchorX + tipX) * 0.5,
          v.length * 0.5,
          tipX,
          tipY
        );
        ctx.stroke();

        // Visible amber-red thorns along the vine
        ctx.fillStyle = "#e85d4a";
        for (let t = 0.25; t <= 0.95; t += 0.18) {
          const tx = MathUtils.lerp(v.anchorX, tipX, t);
          const ty = v.topY + v.length * t;
          ctx.beginPath();
          ctx.arc(tx, ty, 3.5, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      // Render periodically shifting obstacles with predictable track & warning
      for (const obs of this.shiftingObstacles) {
        const ox = obs.baseX + Math.sin(time * obs.speed) * obs.rangeX;

        ctx.save();
        // Track indicator
        ctx.strokeStyle = "rgba(248, 180, 76, 0.35)";
        ctx.setLineDash([4, 4]);
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(obs.baseX - obs.rangeX, obs.y);
        ctx.lineTo(obs.baseX + obs.rangeX, obs.y);
        ctx.stroke();
        ctx.setLineDash([]);

        // Shifting spiky canopy pod
        ctx.fillStyle = "#5c242b";
        ctx.strokeStyle = "#f06a50";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(ox, obs.y, obs.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }

      // Render falling branches & warning indicators
      for (const b of this.fallingBranches) {
        if (b.warningTimer > 0) {
          const pulse = 0.5 + 0.5 * Math.sin(time * 16);
          ctx.save();
          ctx.strokeStyle = `rgba(248, 180, 76, ${(0.35 + pulse * 0.4).toFixed(2)})`;
          ctx.setLineDash([5, 5]);
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(b.x, 38);
          ctx.lineTo(b.x, 120);
          ctx.stroke();

          ctx.fillStyle = "#f8b44c";
          ctx.font = "bold 16px 'Segoe UI', system-ui, sans-serif";
          ctx.textAlign = "center";
          ctx.fillText("!", b.x, 32);
          ctx.restore();
          continue;
        }

        ctx.save();
        ctx.translate(b.x, b.y);
        ctx.rotate(b.rotation);
        ctx.fillStyle = "#4b2e1b";
        ctx.strokeStyle = "#d96b43";
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.roundRect(-20, -5, 40, 10, 4);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  /* ------------------------------------------------------------------------
     6. CanopyExplorer — Illustrated 2D Forest Explorer with State & Physics
     ------------------------------------------------------------------------ */
  class CanopyExplorer {
    constructor() {
      this.x = 0;
      this.y = 0; // Foot position (bottom-center of character)
      this.vx = 0;
      this.vy = 0;
      this.facing = 1;
      this.grounded = true;
      this.standingPlatform = null;
      this.state = PlayerState.IDLE;
      this.animTime = 0;
      this.walkCycle = 0;
      this.trailTimer = 0;
      this.invulnTimer = 0;
    }

    onHazardHit() {
      if (this.invulnTimer > 0) return false;
      this.invulnTimer = 1.2;
      this.vy = -260;
      this.vx = -this.facing * 180;
      this.grounded = false;
      this.standingPlatform = null;
      return true;
    }

    getGroundY(height) {
      return Math.max(120, height - CONFIG.player.groundOffset);
    }

    reset(width, height) {
      this.x = width * 0.5;
      this.y = this.getGroundY(height);
      this.vx = 0;
      this.vy = 0;
      this.facing = 1;
      this.grounded = true;
      this.standingPlatform = null;
      this.state = PlayerState.IDLE;
      this.animTime = 0;
      this.walkCycle = 0;
      this.trailTimer = 0;
      this.invulnTimer = 0;
    }

    onHazardHit() {
      if (this.invulnTimer > 0) return false;
      this.invulnTimer = 1.2;
      this.vy = -260;
      this.vx = -this.facing * 180;
      this.grounded = false;
      this.standingPlatform = null;
      return true;
    }

    update(dt, input, width, height, particles, platforms = [], audio = null, allowFallOut = false) {
      this.animTime += dt;
      if (this.invulnTimer > 0) {
        this.invulnTimer = Math.max(0, this.invulnTimer - dt);
      }
      const groundY = this.getGroundY(height);
      const prevY = this.y;
      const wasGrounded = this.grounded;

      // Horizontal movement input
      let moveX = 0;
      if (input.isDown("ArrowLeft", "KeyA")) moveX -= 1;
      if (input.isDown("ArrowRight", "KeyD")) moveX += 1;

      const targetVx = moveX * CONFIG.player.moveSpeed;
      const onSlippery = this.grounded && this.standingPlatform?.isSlippery;
      const accel = this.grounded
        ? onSlippery
          ? CONFIG.player.acceleration * 0.45
          : CONFIG.player.acceleration
        : CONFIG.player.airAcceleration;
      const drag = this.grounded
        ? onSlippery
          ? CONFIG.player.drag * 0.18
          : CONFIG.player.drag
        : CONFIG.player.airDrag;
      const blend = moveX !== 0 ? accel : drag;
      this.vx = MathUtils.lerp(this.vx, targetVx, Math.min(1, blend * dt));

      if (Math.abs(moveX) > 0) {
        this.facing = moveX > 0 ? 1 : -1;
      } else if (Math.abs(this.vx) < 6) {
        this.vx = 0;
      }

      // Jump input (only when grounded)
      if (this.grounded && input.wasPressed("Space", "ArrowUp", "KeyW")) {
        this.vy = CONFIG.player.jumpVelocity;
        this.grounded = false;
        particles.spawnTrail(this.x, this.y - 6, true);
        if (audio) audio.playJump();
      }

      // Variable jump height: soften upward arc if jump key is released early
      if (
        !this.grounded &&
        this.vy < 0 &&
        !input.isDown("Space", "ArrowUp", "KeyW")
      ) {
        this.vy *= Math.pow(CONFIG.player.jumpCutMultiplier, dt * 12);
      }

      // Apply gravity (slightly heavier when falling for realistic feel)
      if (!this.grounded) {
        const grav =
          this.vy > 0
            ? CONFIG.player.gravity * CONFIG.player.fallGravityMultiplier
            : CONFIG.player.gravity;
        this.vy = Math.min(CONFIG.player.maxFallSpeed, this.vy + grav * dt);
      }

      // Carry player along with a moving branch if standing on one
      if (this.grounded && this.standingPlatform?.dx) {
        this.x += this.standingPlatform.dx;
      }

      // Integrate position
      this.x += this.vx * dt;
      this.y += this.vy * dt;
      this.grounded = false;
      this.standingPlatform = null;

      // One-way canopy platform collision (land safely from above)
      if (this.vy >= 0) {
        const footHalfWidth = 11;
        for (const p of platforms) {
          if (p.solid === false) continue;
          const withinX =
            this.x + footHalfWidth > p.x && this.x - footHalfWidth < p.x + p.width;
          if (withinX && prevY <= p.y + 4 && this.y >= p.y) {
            this.y = p.y;
            this.vy = 0;
            this.grounded = true;
            this.standingPlatform = p;
            break;
          }
        }
      }

      // Ground collision (Level 1 has a safe canopy floor; Level 2+ allows falling out of bounds)
      if (!allowFallOut && !this.grounded && this.y >= groundY) {
        this.y = groundY;
        this.vy = 0;
        this.grounded = true;
      }

      // Landing feedback (SFX + subtle leaf/dust puff)
      if (!wasGrounded && this.grounded) {
        particles.spawnTrail(this.x, this.y - 2, false);
        if (audio) audio.playLand();
      }

      // Horizontal and top single-screen bounds
      const minX = CONFIG.player.paddingX;
      const maxX = Math.max(minX, width - CONFIG.player.paddingX);
      if (this.x < minX) {
        this.x = minX;
        this.vx = 0;
      } else if (this.x > maxX) {
        this.x = maxX;
        this.vx = 0;
      }

      if (this.y < CONFIG.player.paddingTop) {
        this.y = CONFIG.player.paddingTop;
        if (this.vy < 0) this.vy = 0;
      }

      // Update player state machine
      if (!this.grounded) {
        this.state = this.vy < 0 ? PlayerState.JUMPING : PlayerState.FALLING;
      } else if (Math.abs(this.vx) > 18) {
        this.state = PlayerState.WALKING;
        this.walkCycle += (Math.abs(this.vx) / CONFIG.player.moveSpeed) * dt * 11;
      } else {
        this.state = PlayerState.IDLE;
      }

      // Subtle spore/dust trail while walking or jumping
      if (this.state === PlayerState.WALKING || !this.grounded) {
        this.trailTimer += dt;
        if (this.trailTimer >= CONFIG.ambient.trailSpawnInterval * 1.4) {
          this.trailTimer = 0;
          particles.spawnTrail(this.x - this.facing * 6, this.y - 4, !this.grounded);
        }
      }
    }

    render(ctx, time) {
      const groundY = this.y;
      const isIdle = this.state === PlayerState.IDLE;
      const isWalking = this.state === PlayerState.WALKING;
      const isJumping = this.state === PlayerState.JUMPING;
      const isFalling = this.state === PlayerState.FALLING;

      // Animation offsets per state
      let bobY = 0;
      let lean = 0;
      let leftLegAngle = 0;
      let rightLegAngle = 0;
      let leftArmAngle = 0;
      let rightArmAngle = 0;
      let scarfWave = Math.sin(time * 3.5) * 3;

      if (isIdle) {
        bobY = Math.sin(this.animTime * 2.8) * 1.6;
        leftArmAngle = Math.sin(this.animTime * 2.8) * 0.05;
        rightArmAngle = -leftArmAngle;
      } else if (isWalking) {
        bobY = -Math.abs(Math.sin(this.walkCycle)) * 3.5;
        lean = 0.08;
        leftLegAngle = Math.sin(this.walkCycle) * 0.55;
        rightLegAngle = -leftLegAngle;
        leftArmAngle = -leftLegAngle * 0.75;
        rightArmAngle = leftLegAngle * 0.75;
        scarfWave = Math.sin(this.walkCycle * 1.2) * 5 - 4;
      } else if (isJumping) {
        lean = 0.06;
        leftLegAngle = -0.35;
        rightLegAngle = 0.25;
        leftArmAngle = -0.85;
        rightArmAngle = -0.65;
        scarfWave = 8;
      } else if (isFalling) {
        lean = -0.05;
        leftLegAngle = 0.25;
        rightLegAngle = -0.2;
        leftArmAngle = -1.25 + Math.sin(this.animTime * 10) * 0.12;
        rightArmAngle = -1.15 - Math.sin(this.animTime * 10) * 0.12;
        scarfWave = -9;
      }

      ctx.save();
      if (this.invulnTimer > 0 && Math.floor(this.invulnTimer * 14) % 2 === 0) {
        ctx.globalAlpha = 0.45;
      }
      ctx.translate(this.x, groundY + bobY);

      // Soft ground shadow (scales down when jumping high)
      ctx.save();
      ctx.translate(0, -bobY + 2);
      ctx.fillStyle = "rgba(3, 12, 9, 0.38)";
      ctx.beginPath();
      ctx.ellipse(0, 0, 16, 4.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // Flip horizontally to face movement direction
      ctx.scale(this.facing, 1);
      ctx.rotate(lean);

      // Trailing explorer scarf
      ctx.strokeStyle = "#e07a38";
      ctx.lineWidth = 4.5;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(-4, -31);
      ctx.quadraticCurveTo(-14, -29 + scarfWave * 0.5, -21, -24 + scarfWave);
      ctx.stroke();

      // Explorer backpack
      ctx.fillStyle = "#5c3d28";
      ctx.strokeStyle = "#2d1d12";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(-13, -31, 9, 17, 3);
      ctx.fill();
      ctx.stroke();

      // Back leg
      this.drawLimb(ctx, -2, -14, leftLegAngle, 13, 4.5, "#2b4738", "#3c281c");
      // Back arm
      this.drawLimb(ctx, -2, -29, leftArmAngle, 11, 3.8, "#4b7c59", "#f2c6a0");

      // Tunic / torso
      ctx.fillStyle = "#5c946e";
      ctx.strokeStyle = "#1c3b29";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.roundRect(-7, -32, 14, 19, 4);
      ctx.fill();
      ctx.stroke();

      // Leather belt
      ctx.fillStyle = "#4a301e";
      ctx.fillRect(-7, -19, 14, 3);

      // Front leg
      this.drawLimb(ctx, 2, -14, rightLegAngle, 13, 4.5, "#365946", "#4a301e");

      // Head
      ctx.fillStyle = "#f4c9a3";
      ctx.strokeStyle = "#5e3f28";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(1, -40, 8.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Expressive eye
      ctx.fillStyle = "#12241c";
      ctx.beginPath();
      ctx.arc(4.5, -40.5, 1.6, 0, Math.PI * 2);
      ctx.fill();

      // Wide-brimmed explorer hat
      ctx.fillStyle = "#8a5a36";
      ctx.strokeStyle = "#3b2414";
      ctx.lineWidth = 1.5;
      // Hat crown
      ctx.beginPath();
      ctx.roundRect(-6.5, -53, 14, 8, 3);
      ctx.fill();
      ctx.stroke();
      // Hat brim
      ctx.beginPath();
      ctx.ellipse(1, -45.5, 14, 3.2, -0.06, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Small leaf emblem tucked into the hatband
      ctx.fillStyle = "#a8df74";
      ctx.beginPath();
      ctx.ellipse(-4, -49, 4.5, 2, -0.45, 0, Math.PI * 2);
      ctx.fill();

      // Front arm
      this.drawLimb(ctx, 2, -29, rightArmAngle, 11, 3.8, "#5c946e", "#f4c9a3");

      ctx.restore();
    }

    drawLimb(ctx, x, y, angle, length, width, limbColor, tipColor) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);
      ctx.strokeStyle = limbColor;
      ctx.lineWidth = width;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, length);
      ctx.stroke();

      // Boot or hand at the end
      ctx.fillStyle = tipColor;
      ctx.beginPath();
      ctx.arc(0, length, width * 0.62, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  /* ------------------------------------------------------------------------
     7. GameEngine — Main Loop, Responsive Sizing & UI Coordination
     ------------------------------------------------------------------------ */
  class GameEngine {
    constructor() {
      this.canvas = document.getElementById("gameCanvas");
      this.ctx = this.canvas.getContext("2d");

      this.titleOverlay = document.getElementById("titleOverlay");
      this.instructionsOverlay = document.getElementById("instructionsOverlay");
      this.levelCompleteOverlay = document.getElementById("levelCompleteOverlay");
      this.levelCompleteTitle = document.getElementById("levelCompleteTitle");
      this.levelCompleteScore = document.getElementById("levelCompleteScore");
      this.levelCompleteSeeds = document.getElementById("levelCompleteSeeds");
      this.timeUpOverlay = document.getElementById("timeUpOverlay");
      this.timeUpReason = document.getElementById("timeUpReason");
      this.timeUpScore = document.getElementById("timeUpScore");
      this.pauseOverlay = document.getElementById("pauseOverlay");
      this.hud = document.getElementById("gameHud");
      this.hudLevel = document.getElementById("hudLevel");
      this.hudScore = document.getElementById("hudScore");
      this.hudSeeds = document.getElementById("hudSeeds");
      this.hudTimer = document.getElementById("hudTimer");
      this.hudStatus = document.getElementById("hudStatus");

      this.startButton = document.getElementById("startButton");
      this.instructionsButton = document.getElementById("instructionsButton");
      this.closeInstructionsButton = document.getElementById("closeInstructionsButton");
      this.menuMuteButton = document.getElementById("menuMuteButton");
      this.continueButton = document.getElementById("continueButton");
      this.retryButton = document.getElementById("retryButton");
      this.timeUpMenuButton = document.getElementById("timeUpMenuButton");
      this.muteButton = document.getElementById("muteButton");
      this.restartButton = document.getElementById("restartButton");
      this.pauseButton = document.getElementById("pauseButton");
      this.resumeButton = document.getElementById("resumeButton");
      this.titleButton = document.getElementById("titleButton");

      this.input = new InputManager();
      this.audio = new AudioManager();
      this.background = new RainforestBackground();
      this.platforms = new PlatformManager();
      this.seeds = new SeedManager();
      this.hazards = new HazardManager();
      this.particles = new AmbientParticles();
      this.player = new CanopyExplorer();

      this.state = GameState.TITLE;
      this.score = 0;
      this.level = 1;
      this.collectedSeedsInLevel = 0;
      this.timeRemaining = 60;
      this.width = 0;
      this.height = 0;
      this.elapsedTime = 0;
      this.lastTimestamp = 0;
      this.rafId = null;

      this.cameraOffsetX = 0;
      this.cameraOffsetY = 0;
      this.transitionAlpha = 0;
      this.transitionTimer = 0;
      this.hazardFlashAlpha = 0;

      this.handleResize = this.handleResize.bind(this);
      this.loop = this.loop.bind(this);
    }

    init() {
      this.input.attach();
      this.bindUI();
      this.handleResize();
      window.addEventListener("resize", this.handleResize);

      this.player.reset(this.width, this.height);
      this.setState(GameState.TITLE);

      this.lastTimestamp = performance.now();
      this.rafId = window.requestAnimationFrame(this.loop);
    }

    bindUI() {
      this.startButton.addEventListener("click", () => this.startGame());
      this.instructionsButton.addEventListener("click", () => this.toggleInstructions(true));
      this.closeInstructionsButton.addEventListener("click", () => this.toggleInstructions(false));
      this.menuMuteButton.addEventListener("click", () => this.toggleMute());
      this.continueButton.addEventListener("click", () => this.advanceToNextLevel());
      this.retryButton.addEventListener("click", () => this.retryCurrentLevel());
      this.timeUpMenuButton.addEventListener("click", () => this.returnToTitle());
      this.muteButton.addEventListener("click", () => this.toggleMute());
      this.restartButton.addEventListener("click", () => this.retryCurrentLevel());
      this.pauseButton.addEventListener("click", () => this.togglePause());
      this.resumeButton.addEventListener("click", () => this.setState(GameState.PLAYING));
      this.titleButton.addEventListener("click", () => this.returnToTitle());
    }

    handleResize() {
      const rect = this.canvas.getBoundingClientRect();
      const width = Math.max(1, Math.floor(rect.width || window.innerWidth));
      const height = Math.max(1, Math.floor(rect.height || window.innerHeight));
      const dpr = Math.min(window.devicePixelRatio || 1, CONFIG.maxDevicePixelRatio);

      this.width = width;
      this.height = height;

      this.canvas.width = Math.floor(width * dpr);
      this.canvas.height = Math.floor(height * dpr);
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      this.background.resize(width, height);
      this.platforms.resize(width, height, this.level);
      if (this.state === GameState.TITLE) {
        this.seeds.spawnFromPlatforms(this.platforms.platforms);
      } else {
        for (const seed of this.seeds.seeds) {
          seed.x = MathUtils.clamp(seed.x, 36, Math.max(36, width - 36));
          seed.baseY = MathUtils.clamp(seed.baseY, 72, Math.max(72, height - 80));
          seed.y = seed.baseY;
        }
      }
      this.particles.resize(width, height);

      if (this.player.x === 0 && this.player.y === 0) {
        this.player.reset(width, height);
      } else {
        this.player.x = MathUtils.clamp(
          this.player.x,
          CONFIG.player.paddingX,
          Math.max(CONFIG.player.paddingX, width - CONFIG.player.paddingX)
        );
        const groundY = this.player.getGroundY(height);
        if (this.player.grounded || this.player.y > groundY) {
          this.player.y = groundY;
          this.player.vy = 0;
          this.player.grounded = true;
        }
      }
    }

    startGame() {
      if (this.state === GameState.PLAYING) return;
      this.audio.unlock();
      this.score = 0;
      this.level = 1;
      this.collectedSeedsInLevel = 0;
      this.timeRemaining = 60;
      this.platforms.resize(this.width, this.height, this.level);
      this.seeds.spawnFromPlatforms(this.platforms.platforms, this.level);
      this.updateHud();
      this.player.reset(this.width, this.height);
      this.setState(GameState.PLAYING);
      this.canvas.focus({ preventScroll: true });
    }

    toggleInstructions(show) {
      if (this.instructionsOverlay) {
        this.instructionsOverlay.classList.toggle("overlay--visible", show);
        this.instructionsOverlay.setAttribute("aria-hidden", String(!show));
      }
      if (this.titleOverlay) {
        this.titleOverlay.classList.toggle("overlay--visible", !show);
        this.titleOverlay.setAttribute("aria-hidden", String(show));
      }
    }

    toggleMute() {
      const muted = this.audio.toggleMute();
      const label = muted ? "Sound: Off" : "Sound: On";
      const aria = muted ? "Unmute audio" : "Mute audio";
      if (this.muteButton) {
        this.muteButton.textContent = label;
        this.muteButton.setAttribute("aria-label", aria);
      }
      if (this.menuMuteButton) {
        this.menuMuteButton.textContent = label;
        this.menuMuteButton.setAttribute("aria-label", aria);
      }
    }

    showLevelComplete() {
      this.audio.playObjectiveComplete();
      if (this.levelCompleteTitle) {
        this.levelCompleteTitle.textContent = `Level ${this.level} Complete!`;
      }
      if (this.levelCompleteScore) {
        this.levelCompleteScore.textContent = `Score: ${this.score}`;
      }
      if (this.levelCompleteSeeds) {
        this.levelCompleteSeeds.textContent = `Seeds Collected: ${this.collectedSeedsInLevel}`;
      }
      if (this.continueButton) {
        this.continueButton.querySelector("span").textContent = `Continue to Level ${this.level + 1}`;
      }
      this.setState(GameState.LEVEL_COMPLETE);
    }

    getLevelDuration(level) {
      return level === 1 ? 60 : 45;
    }

    advanceToNextLevel() {
      this.level += 1;
      this.collectedSeedsInLevel = 0;
      this.timeRemaining = this.getLevelDuration(this.level);
      this.platforms.resize(this.width, this.height, this.level);
      this.seeds.spawnFromPlatforms(this.platforms.platforms, this.level);
      this.hazards.reset(this.width, this.height, this.level);
      this.transitionAlpha = 0.45;
      this.transitionTimer = 1.4;
      this.updateHud();
      this.player.reset(this.width, this.height);
      this.setState(GameState.PLAYING);
      this.canvas.focus({ preventScroll: true });
    }

    retryCurrentLevel() {
      this.collectedSeedsInLevel = 0;
      this.timeRemaining = this.getLevelDuration(this.level);
      this.platforms.resize(this.width, this.height, this.level);
      this.seeds.spawnFromPlatforms(this.platforms.platforms, this.level);
      this.hazards.reset(this.width, this.height, this.level);
      this.updateHud();
      this.player.reset(this.width, this.height);
      this.setState(GameState.PLAYING);
      this.canvas.focus({ preventScroll: true });
    }

    showTimeUp(reason = "Time's up! The canopy mist closed in.") {
      if (this.timeUpReason) {
        this.timeUpReason.textContent = reason;
      }
      if (this.timeUpScore) {
        this.timeUpScore.textContent = `Score: ${this.score}`;
      }
      this.setState(GameState.TIME_UP);
    }

    updateHud() {
      if (this.hudLevel) {
        this.hudLevel.textContent = `Level: ${this.level}`;
      }
      if (this.hudScore) {
        this.hudScore.textContent = `Score: ${this.score}`;
      }
      if (this.hudSeeds) {
        this.hudSeeds.textContent = `Seeds: ${this.seeds.seeds.length}`;
      }
      if (this.hudTimer) {
        this.hudTimer.textContent = `Time: ${Math.ceil(this.timeRemaining)}s`;
      }
    }

    returnToTitle() {
      this.player.reset(this.width, this.height);
      this.setState(GameState.TITLE);
    }

    togglePause() {
      if (this.state === GameState.PLAYING) {
        this.setState(GameState.PAUSED);
      } else if (this.state === GameState.PAUSED) {
        this.setState(GameState.PLAYING);
      }
    }

    setState(nextState) {
      this.state = nextState;

      const isTitle = nextState === GameState.TITLE;
      const isPlaying = nextState === GameState.PLAYING;
      const isPaused = nextState === GameState.PAUSED;
      const isLevelComplete = nextState === GameState.LEVEL_COMPLETE;
      const isTimeUp = nextState === GameState.TIME_UP;

      this.titleOverlay.classList.toggle("overlay--visible", isTitle);
      this.titleOverlay.setAttribute("aria-hidden", String(!isTitle));

      this.levelCompleteOverlay.classList.toggle("overlay--visible", isLevelComplete);
      this.levelCompleteOverlay.setAttribute("aria-hidden", String(!isLevelComplete));

      this.timeUpOverlay.classList.toggle("overlay--visible", isTimeUp);
      this.timeUpOverlay.setAttribute("aria-hidden", String(!isTimeUp));

      this.pauseOverlay.classList.toggle("overlay--visible", isPaused);
      this.pauseOverlay.setAttribute("aria-hidden", String(!isPaused));

      this.hud.classList.toggle("hud--visible", isPlaying || isPaused);
      this.hud.setAttribute("aria-hidden", String(isTitle || isLevelComplete || isTimeUp));

      if (this.hudStatus) {
        this.hudStatus.textContent = isPaused ? "Paused" : "Exploring";
      }
      if (this.pauseButton) {
        this.pauseButton.textContent = isPaused ? "Resume" : "Pause";
        this.pauseButton.setAttribute(
          "aria-label",
          isPaused ? "Resume game" : "Pause game"
        );
      }
    }

    handleGlobalShortcuts() {
      if (this.state === GameState.TITLE) {
        const instructionsOpen =
          this.instructionsOverlay &&
          this.instructionsOverlay.classList.contains("overlay--visible");
        if (instructionsOpen) {
          if (this.input.wasPressed("Escape", "Enter", "Space")) {
            this.toggleInstructions(false);
          }
          return;
        }
        if (this.input.wasPressed("Enter", "Space")) {
          this.startGame();
        }
        return;
      }

      if (this.state === GameState.LEVEL_COMPLETE) {
        if (this.input.wasPressed("Enter", "Space")) {
          this.advanceToNextLevel();
        }
        return;
      }

      if (this.state === GameState.TIME_UP) {
        if (this.input.wasPressed("Enter", "Space")) {
          this.retryCurrentLevel();
        }
        return;
      }

      if (this.input.wasPressed("KeyM")) {
        this.toggleMute();
      } else if (this.input.wasPressed("KeyP", "Escape")) {
        this.togglePause();
      } else if (this.state === GameState.PLAYING && this.input.wasPressed("KeyR")) {
        this.score = 0;
        this.level = 1;
        this.timeRemaining = 60;
        this.platforms.resize(this.width, this.height, this.level);
        this.seeds.spawnFromPlatforms(this.platforms.platforms);
        this.updateHud();
        this.player.reset(this.width, this.height);
      }
    }

    update(dt) {
      this.handleGlobalShortcuts();

      if (
        this.state === GameState.PAUSED ||
        this.state === GameState.LEVEL_COMPLETE ||
        this.state === GameState.TIME_UP
      ) {
        this.input.endFrame();
        return;
      }

      this.elapsedTime += dt;
      this.particles.update(dt, this.elapsedTime);

      if (this.state === GameState.PLAYING) {
        this.audio.update(dt, true);
        this.platforms.update(dt, this.elapsedTime, this.player.standingPlatform);
        this.player.update(
          dt,
          this.input,
          this.width,
          this.height,
          this.particles,
          this.platforms.platforms,
          this.audio,
          this.level >= 2
        );

        this.timeRemaining = Math.max(0, this.timeRemaining - dt);

        const collected = this.seeds.update(dt, this.elapsedTime, this.player);
        if (collected > 0) {
          this.score += collected * 10;
          this.collectedSeedsInLevel += collected;
          this.audio.playSeedCollect();
        }
        this.updateHud();

        const hazardHit = this.hazards.update(
          dt,
          this.elapsedTime,
          this.width,
          this.height,
          this.level,
          this.player
        );
        if (hazardHit && this.player.onHazardHit()) {
          this.hazardFlashAlpha = 0.35;
          this.particles.spawnTrail(this.player.x, this.player.y - 20, true);
          this.audio.playHazardHit();
        }
        if (this.hazardFlashAlpha > 0) {
          this.hazardFlashAlpha = Math.max(0, this.hazardFlashAlpha - dt * 1.4);
        }

        // Level objective: collect all seeds and stand on the final canopy platform before time expires
        const onFinalPlatform =
          this.player.grounded &&
          this.player.standingPlatform &&
          this.player.standingPlatform.isFinal;

        if (
          this.seeds.seeds.length === 0 &&
          onFinalPlatform &&
          this.timeRemaining > 0
        ) {
          this.showLevelComplete();
        } else if (this.timeRemaining <= 0) {
          this.showTimeUp("Time's up! The canopy mist closed in.");
        } else if (this.level >= 2 && this.player.y > this.height + 40) {
          this.audio.playHazardHit();
          this.showTimeUp("You fell out of the canopy!");
        }

        if (this.transitionAlpha > 0) {
          this.transitionAlpha = Math.max(0, this.transitionAlpha - dt * 0.9);
        }
        if (this.transitionTimer > 0) {
          this.transitionTimer = Math.max(0, this.transitionTimer - dt);
        }

        const targetOffsetX = MathUtils.clamp(
          (this.player.x - this.width * 0.5) * 0.06,
          -14,
          14
        );
        const targetOffsetY = MathUtils.clamp(
          (this.player.y - this.height * 0.5) * 0.05,
          -10,
          10
        );
        this.cameraOffsetX = MathUtils.lerp(this.cameraOffsetX, targetOffsetX, Math.min(1, dt * 4));
        this.cameraOffsetY = MathUtils.lerp(this.cameraOffsetY, targetOffsetY, Math.min(1, dt * 4));

        if (this.hudStatus) {
          const stateLabel =
            this.player.state.charAt(0).toUpperCase() + this.player.state.slice(1);
          this.hudStatus.textContent = stateLabel;
        }
      } else {
        // Gentle idle camera drift on the title screen
        this.cameraOffsetX = Math.sin(this.elapsedTime * 0.25) * 14;
        this.cameraOffsetY = Math.cos(this.elapsedTime * 0.2) * 5;
      }

      this.input.endFrame();
    }

    render() {
      this.ctx.clearRect(0, 0, this.width, this.height);
      this.background.render(
        this.ctx,
        this.elapsedTime,
        this.cameraOffsetX,
        this.cameraOffsetY
      );

      // Subtle bounded camera shift for single-screen depth without scrolling
      this.ctx.save();
      this.ctx.translate(-this.cameraOffsetX * 0.35, -this.cameraOffsetY * 0.35);
      this.platforms.render(this.ctx);
      this.seeds.render(this.ctx, this.elapsedTime);
      this.hazards.render(this.ctx, this.elapsedTime);
      this.particles.render(this.ctx, this.elapsedTime);

      if (this.state !== GameState.TITLE) {
        this.player.render(this.ctx, this.elapsedTime);
      }
      if (this.state === GameState.PLAYING && this.level === 1) {
        this.renderTutorialHints(this.ctx);
      }
      this.ctx.restore();

      // Smooth sunlit transition overlay on level advance
      if (this.transitionAlpha > 0) {
        this.ctx.fillStyle = `rgba(226, 246, 178, ${this.transitionAlpha.toFixed(3)})`;
        this.ctx.fillRect(0, 0, this.width, this.height);
      }
      if (this.hazardFlashAlpha > 0) {
        this.ctx.fillStyle = `rgba(232, 84, 64, ${this.hazardFlashAlpha.toFixed(3)})`;
        this.ctx.fillRect(0, 0, this.width, this.height);
      }
      if (this.transitionTimer > 0) {
        const textAlpha = Math.min(1, this.transitionTimer / 0.5);
        this.ctx.save();
        this.ctx.font = "bold 28px Georgia, serif";
        this.ctx.textAlign = "center";
        this.ctx.fillStyle = `rgba(248, 252, 224, ${textAlpha.toFixed(3)})`;
        this.ctx.fillText(`Level ${this.level}`, this.width * 0.5, this.height * 0.24);
        this.ctx.restore();
      }
    }

    renderTutorialHints(ctx) {
      const groundY = this.player.getGroundY(this.height);
      const hints = [
        {
          text: "Move: A / D or Arrow Keys",
          x: this.width * 0.5,
          y: groundY - 22,
        },
        {
          text: "Jump: Space / W / Up — Land on platforms",
          x: this.width * 0.24,
          y: groundY - 115,
        },
        {
          text: "Collect glowing seeds (+10) to advance!",
          x: this.width * 0.68,
          y: groundY - 255,
        },
      ];

      ctx.save();
      ctx.font = "600 13px 'Segoe UI', system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";

      for (const hint of hints) {
        const textWidth = ctx.measureText(hint.text).width;
        const padX = 12;
        const boxW = textWidth + padX * 2;
        const boxH = 26;
        const bx = MathUtils.clamp(hint.x - boxW * 0.5, 16, this.width - boxW - 16);
        const by = MathUtils.clamp(hint.y - boxH * 0.5, 64, this.height - 40);

        ctx.fillStyle = "rgba(6, 22, 17, 0.68)";
        ctx.strokeStyle = "rgba(216, 239, 139, 0.32)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(bx, by, boxW, boxH, 13);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = "#e8f5c8";
        ctx.fillText(hint.text, bx + boxW * 0.5, by + boxH * 0.5 + 0.5);
      }

      ctx.restore();
    }

    loop(timestamp) {
      const rawDelta = (timestamp - this.lastTimestamp) / 1000;
      this.lastTimestamp = timestamp;
      const dt = MathUtils.clamp(rawDelta, 0, CONFIG.maxDeltaSeconds);

      this.update(dt);
      this.render();

      this.rafId = window.requestAnimationFrame(this.loop);
    }
  }

  /* ------------------------------------------------------------------------
     Bootstrap
     ------------------------------------------------------------------------ */
  window.addEventListener("DOMContentLoaded", () => {
    const game = new GameEngine();
    game.init();
  });
})();
