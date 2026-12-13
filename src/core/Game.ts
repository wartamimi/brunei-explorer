import * as THREE from 'three';
import { GameConfig } from '../config/GameConfig';
import { InputManager } from '../input/InputManager';
import { KeyboardMouseInput } from '../input/KeyboardMouseInput';
import { InteractionManager } from '../interaction/InteractionManager';
import { PerformanceMonitor } from '../performance/PerformanceMonitor';
import {
  QualityPresets,
  detectCapabilities,
  recommendQuality,
  type DeviceCapabilities,
  type QualityLevel,
  type QualitySettings,
} from '../performance/QualityManager';
import { CharacterAnimator } from '../player/CharacterAnimator';
import { Player } from '../player/Player';
import { PlayerController } from '../player/PlayerController';
import { ThirdPersonCamera } from '../player/ThirdPersonCamera';
import { SaveManager, type Settings } from '../save/SaveManager';
import { HUD } from '../ui/HUD';
import { LoadingScreen } from '../ui/LoadingScreen';
import { MainMenu } from '../ui/MainMenu';
import { MobileControls } from '../ui/MobileControls';
import { SettingsMenu } from '../ui/SettingsMenu';
import { AssetManager } from './AssetManager';
import { GameLoop } from './GameLoop';
import { Renderer, WebGL2UnavailableError } from './Renderer';
import { SceneManager } from './SceneManager';

export type GamePhase = 'menu' | 'loading' | 'playing' | 'paused' | 'error';

/** Read-only snapshot exposed for automated browser tests and on-device debugging. */
export interface DebugState {
  phase: GamePhase;
  ready: boolean;
  player: { x: number; y: number; z: number; grounded: boolean; motion: string; speed: number; facing: number } | null;
  camera: { yaw: number; pitch: number; distance: number; x: number; y: number; z: number } | null;
  quality: QualityLevel;
  renderScale: number;
  pixelRatio: number;
  fps: number;
  steps: number;
  assetErrors: number;
  usingFallbackCharacter: boolean;
  shadows: boolean;
  drawCalls: number;
  capabilities: DeviceCapabilities | null;
}

/** Debug hooks on window.__BRUNEI__ used by Playwright tests and on-device debugging. */
export interface BruneiDebugApi {
  debug(): DebugState;
  advance(seconds: number): void;
  teleport(x: number, y: number, z: number, facing?: number): void;
}

const AUTOSAVE_INTERVAL = 30;

export class Game {
  phase: GamePhase = 'menu';
  private renderer: Renderer | null = null;
  private sceneManager: SceneManager | null = null;
  private readonly input = new InputManager();
  private mobile: MobileControls | null = null;
  private player: Player | null = null;
  private controller: PlayerController | null = null;
  private animator: CharacterAnimator | null = null;
  private tpCamera: ThirdPersonCamera | null = null;
  private interactions: InteractionManager | null = null;
  private loop: GameLoop | null = null;
  private readonly assets = new AssetManager();
  private readonly saves = new SaveManager();
  private readonly perf = new PerformanceMonitor(GameConfig.render.targetFps, GameConfig.render.lowFps, 0.7);
  private capabilities: DeviceCapabilities | null = null;
  private quality: QualitySettings = QualityPresets.medium;
  private detectedQuality: QualityLevel = 'medium';
  private usingFallbackCharacter = true;
  private pendingJump = false;
  private autosaveTimer = 0;
  private hudTimer = 0;
  private resumeRequested = false;

  private readonly menu: MainMenu;
  private readonly loading: LoadingScreen;
  private readonly hud: HUD;
  private readonly settingsMenu: SettingsMenu;
  private settingsReturnTo: 'menu' | 'paused' = 'menu';

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly ui: HTMLElement,
  ) {
    this.menu = new MainMenu(ui, {
      onPlay: () => void this.start(false),
      onResume: () => void this.start(true),
      onSettings: () => this.openSettings('menu'),
    });
    this.loading = new LoadingScreen(ui);
    this.loading.onRetry = () => void this.start(this.resumeRequested);
    this.hud = new HUD(ui);
    this.settingsMenu = new SettingsMenu(ui, this.saves.data.settings);
    this.settingsMenu.onChange = (s) => this.applySettings(s);
    this.settingsMenu.onClose = () => this.closeSettings();
    this.hud.onPause = () => this.pause();
    this.hud.onResume = () => this.resume();
    this.hud.onSave = () => void this.saveNow(true);
    this.hud.onSettings = () => this.openSettings('paused');
    this.hud.onQuit = () => void this.quitToMenu();
    this.assets.onError = (e) => console.warn(`[Assets] failed: ${e.url}: ${e.message}`);

    window.addEventListener('resize', this.onResize);
    window.visualViewport?.addEventListener('resize', this.onResize);
    document.addEventListener('visibilitychange', this.onVisibility);
    (window as unknown as { __BRUNEI__: BruneiDebugApi }).__BRUNEI__ = {
      debug: () => this.debugState(),
      advance: (s: number) => this.loop?.advance(s),
      teleport: (x: number, y: number, z: number, facing?: number) => {
        this.controller?.teleport(x, y, z, facing);
        if (facing !== undefined) this.tpCamera?.snapBehind(facing);
      },
    };
  }

  async init(): Promise<void> {
    await this.saves.load();
    this.menu.setResumeAvailable(this.saves.data.player !== null);
    try {
      const probe = document.createElement('canvas').getContext('webgl2');
      this.capabilities = detectCapabilities(probe);
      probe?.getExtension('WEBGL_lose_context')?.loseContext();
    } catch {
      this.capabilities = null;
    }
    this.detectedQuality = this.capabilities ? recommendQuality(this.capabilities) : 'low';
    this.settingsMenu.setDetected(this.detectedQuality, this.capabilities?.renderer ?? 'tidak diketahui');
    this.quality = this.resolveQuality(this.saves.data.settings);
  }

  private resolveQuality(s: Settings): QualitySettings {
    const level = s.quality === 'auto' ? this.detectedQuality : s.quality;
    return QualityPresets[level];
  }

  // ---------------------------------------------------------------------------
  // Lifecycle
  // ---------------------------------------------------------------------------
  async start(resume: boolean): Promise<void> {
    this.resumeRequested = resume;
    this.phase = 'loading';
    this.menu.hide();
    this.loading.show();
    void this.enterFullscreenLandscape();
    try {
      if (!this.renderer) {
        this.loading.setProgress(0.02, 'Menyediakan grafik WebGL 2');
        this.renderer = new Renderer(this.canvas, this.quality);
        this.renderer.onContextLost = () => {
          this.loop?.stop();
          this.hud.toast('Konteks grafik hilang. Memulihkan…', 5000);
        };
        this.renderer.onContextRestored = () => {
          if (this.phase === 'playing') this.loop?.start();
        };
      }
      const r = this.renderer;
      if (!this.sceneManager) this.sceneManager = new SceneManager(r.renderer, this.aspect());
      const sm = this.sceneManager;
      sm.applyQuality(this.quality);

      const env = await sm.loadTestEnvironment(this.quality, (p, label) => this.loading.setProgress(0.05 + p * 0.75, label));

      // Player + controller
      this.loading.setProgress(0.82, 'Menyediakan watak');
      this.disposePlayer();
      this.player = new Player(this.quality.shadows);
      await this.tryLoadCharacterModel();
      sm.scene.add(this.player.object);
      this.controller = new PlayerController(env.collision, env.spawn);
      this.controller.events.onLand = (impact) => {
        if (impact > 0.6 && navigator.vibrate) navigator.vibrate(20);
      };
      const saved = this.saves.data.player;
      if (resume && saved) this.controller.teleport(saved.position[0], saved.position[1], saved.position[2], saved.rotationY);
      this.animator = new CharacterAnimator(this.player.rig);
      this.tpCamera = new ThirdPersonCamera(sm.camera, env.collision);
      this.tpCamera.snapBehind(this.controller.state.facing);
      this.interactions = new InteractionManager(env.interactables);

      // Input
      this.loading.setProgress(0.9, 'Menyediakan kawalan');
      if (!this.mobile) {
        this.mobile = new MobileControls(this.ui);
        this.input.add(this.mobile);
        this.input.add(new KeyboardMouseInput(this.canvas));
      }
      this.mobile.sensitivity = this.saves.data.settings.cameraSensitivity;
      this.mobile.setVisible(true);

      // Warm up: compile shaders before showing the world to avoid first-frame hitch.
      this.loading.setProgress(0.95, 'Menyusun shader');
      await new Promise((res) => setTimeout(res, 0));
      r.renderer.compile(sm.scene, sm.camera);

      if (!this.loop) {
        this.loop = new GameLoop({
          preUpdate: () => this.preUpdate(),
          fixedUpdate: (dt) => this.fixedUpdate(dt),
          frame: (dt) => this.frame(dt),
        });
      }
      this.perf.reset(this.quality.minRenderScale);
      r.setRenderScale(1);
      this.loop.advance(1 / 60);
      this.loading.setProgress(1, 'Siap');
      this.loading.hide();
      this.hud.show();
      this.hud.setStatsVisible(this.saves.data.settings.showFps);
      this.phase = 'playing';
      this.loop.start();
      if (this.usingFallbackCharacter && this.assets.errors.length > 0) {
        this.hud.toast('Model watak gagal dimuatkan. Menggunakan watak ganti.', 4000);
      }
    } catch (err) {
      console.error('[Game] start failed', err);
      this.phase = 'error';
      const msg =
        err instanceof WebGL2UnavailableError
          ? 'Peranti atau browser ini tidak menyokong WebGL 2. Cuba Chrome versi terkini.'
          : `Gagal memuatkan permainan: ${err instanceof Error ? err.message : String(err)}`;
      this.loading.showError(msg);
    }
  }

  /**
   * Loads a rigged character GLB if one is registered in public/assets/manifest.json.
   * `?assetTest=missing` forces a load of a non-existent file to exercise error recovery.
   */
  private async tryLoadCharacterModel(): Promise<void> {
    this.usingFallbackCharacter = true;
    const params = new URLSearchParams(location.search);
    let path: string | null = null;
    if (params.get('assetTest') === 'missing') path = 'assets/models/__missing_player__.glb';
    else {
      const manifest = await this.assets.loadManifest();
      path = manifest['player']?.path ?? null;
    }
    if (!path || !this.player) return;
    const gltf = await this.assets.loadGLTF(path, 0);
    if (gltf) {
      gltf.scene.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) o.castShadow = this.quality.shadows;
      });
      this.player.replaceVisual(gltf.scene);
      this.usingFallbackCharacter = false;
    }
  }

  pause(): void {
    if (this.phase !== 'playing') return;
    this.phase = 'paused';
    this.loop?.stop();
    this.mobile?.setVisible(false);
    this.hud.showPause(true);
    void this.saveNow(false);
  }

  resume(): void {
    if (this.phase !== 'paused') return;
    this.phase = 'playing';
    this.hud.showPause(false);
    this.mobile?.setVisible(true);
    this.loop?.start();
  }

  async quitToMenu(): Promise<void> {
    await this.saveNow(false);
    this.loop?.stop();
    this.hud.hide();
    this.mobile?.setVisible(false);
    this.phase = 'menu';
    this.menu.setResumeAvailable(this.saves.data.player !== null);
    this.menu.show();
  }

  private async saveNow(announce: boolean): Promise<void> {
    if (this.controller) {
      const s = this.controller.state;
      this.saves.data.player = { position: [s.x, s.y, s.z], rotationY: s.facing };
    }
    const ok = await this.saves.save();
    if (announce) this.hud.toast(ok ? 'Permainan disimpan' : 'Gagal menyimpan (storan tidak tersedia)');
  }

  // ---------------------------------------------------------------------------
  // Settings
  // ---------------------------------------------------------------------------
  private openSettings(from: 'menu' | 'paused'): void {
    this.settingsReturnTo = from;
    if (from === 'menu') this.menu.hide();
    else this.hud.showPause(false);
    this.settingsMenu.setNotice('');
    this.settingsMenu.open(this.saves.data.settings);
  }

  private closeSettings(): void {
    this.settingsMenu.close();
    void this.saves.save();
    if (this.settingsReturnTo === 'menu') this.menu.show();
    else this.hud.showPause(true);
  }

  private applySettings(s: Settings): void {
    this.saves.data.settings = s;
    if (this.mobile) this.mobile.sensitivity = s.cameraSensitivity;
    this.hud.setStatsVisible(s.showFps);
    const q = this.resolveQuality(s);
    if (q.level === this.quality.level) return;
    this.quality = q;
    const notes: string[] = [];
    if (this.renderer) {
      if (this.renderer.needsReloadFor(q)) notes.push('Antialiasing berubah selepas muat semula halaman.');
      this.renderer.applyQuality(q);
    }
    this.sceneManager?.applyQuality(q);
    this.player?.setShadows(q.shadows);
    this.perf.reset(q.minRenderScale);
    this.renderer?.setRenderScale(1);
    if (this.sceneManager?.environment) notes.push('Kepadatan pokok dikemas kini pada permainan seterusnya.');
    this.settingsMenu.setNotice(notes.join(' '));
  }

  // ---------------------------------------------------------------------------
  // Per-frame
  // ---------------------------------------------------------------------------
  private preUpdate(): void {
    const s = this.input.update();
    if (s.jumpPressed) this.pendingJump = true;
    if (this.hud.infoOpen) {
      s.moveX = s.moveY = 0;
    }
  }

  private fixedUpdate(dt: number): void {
    if (!this.controller || !this.tpCamera) return;
    const s = this.input.state;
    const jump = s.jumpPressed;
    s.jumpPressed = this.pendingJump;
    this.pendingJump = false;
    this.controller.update(dt, s, this.tpCamera.yaw);
    s.jumpPressed = jump;
  }

  private frame(dt: number): void {
    const r = this.renderer;
    const sm = this.sceneManager;
    const c = this.controller;
    const cam = this.tpCamera;
    if (!r || !sm || !c || !cam || !this.player || !this.animator) return;
    const s = this.input.state;
    const ps = c.state;

    if (s.cameraPressed) cam.cycleZoomPreset();
    if (s.mapPressed) this.hud.toast('Peta interaktif Brunei akan datang dalam Fasa 6.');
    const near = this.interactions?.nearest(ps.x, ps.z) ?? null;
    this.mobile?.setInteractAvailable(near !== null);
    this.hud.setPrompt(near && !this.hud.infoOpen ? `INTERACT: ${near.title}` : null);
    if (s.interactPressed) {
      if (this.hud.infoOpen) this.hud.hideInfo();
      else if (near) this.hud.showInfo(near.title, near.body);
      else this.hud.toast('Tiada apa-apa untuk berinteraksi di sini.');
    }

    // Visual transform
    this.player.object.position.set(ps.x, ps.y, ps.z);
    this.player.object.rotation.y = ps.facing;
    this.animator.update(dt, ps.motion, c.horizontalSpeed, ps.landImpact);

    cam.update(dt, s, ps, ps.facing, c.horizontalSpeed > 0.3);
    sm.lighting.follow(this.player.object.position, sm.camera);
    r.render(sm.scene, sm.camera);
    this.input.endFrame();

    // Performance + dynamic resolution
    if (this.perf.record(dt)) r.setRenderScale(this.perf.renderScale);

    this.hudTimer += dt;
    if (this.hudTimer > 0.25) {
      this.hudTimer = 0;
      const info = r.renderer.info.render;
      this.hud.setStats({
        fps: this.perf.fps,
        frameMs: this.perf.frameTimeMs,
        renderScale: this.perf.renderScale,
        quality: this.quality.level,
        drawCalls: info.calls,
        triangles: info.triangles,
      });
      this.hud.setCoords(ps.x, ps.y, ps.z, 'Kawasan Ujian');
    }

    this.autosaveTimer += dt;
    if (this.autosaveTimer > AUTOSAVE_INTERVAL) {
      this.autosaveTimer = 0;
      void this.saveNow(false);
    }
  }

  // ---------------------------------------------------------------------------
  private aspect(): number {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    return w / Math.max(1, h);
  }

  private onResize = (): void => {
    this.renderer?.updateSize();
    this.sceneManager?.resize(this.aspect());
  };

  private onVisibility = (): void => {
    if (document.hidden && this.phase === 'playing') this.pause();
  };

  private async enterFullscreenLandscape(): Promise<void> {
    const isTouch = matchMedia('(pointer: coarse)').matches;
    if (!isTouch || document.fullscreenElement) return;
    try {
      await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
      const orientation = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
      await orientation.lock?.('landscape');
    } catch {
      /* Fullscreen/orientation lock are optional (not allowed in some contexts). */
    }
  }

  private disposePlayer(): void {
    if (this.player && this.sceneManager) this.sceneManager.scene.remove(this.player.object);
    this.player?.dispose();
    this.player = null;
  }

  private debugState(): DebugState {
    const c = this.controller?.state;
    const cam = this.sceneManager?.camera;
    return {
      phase: this.phase,
      ready: this.phase === 'playing' || this.phase === 'paused',
      player: c
        ? { x: c.x, y: c.y, z: c.z, grounded: c.grounded, motion: c.motion, speed: this.controller!.horizontalSpeed, facing: c.facing }
        : null,
      camera:
        this.tpCamera && cam
          ? { yaw: this.tpCamera.yaw, pitch: this.tpCamera.pitch, distance: this.tpCamera.effectiveDistance, x: cam.position.x, y: cam.position.y, z: cam.position.z }
          : null,
      quality: this.quality.level,
      renderScale: this.perf.renderScale,
      pixelRatio: this.renderer?.pixelRatio ?? 0,
      fps: this.perf.fps,
      steps: this.loop?.steps ?? 0,
      assetErrors: this.assets.errors.length,
      usingFallbackCharacter: this.usingFallbackCharacter,
      shadows: this.renderer?.renderer.shadowMap.enabled ?? false,
      drawCalls: this.renderer?.renderer.info.render.calls ?? 0,
      capabilities: this.capabilities,
    };
  }
}
