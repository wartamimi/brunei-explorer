import { Diagnostics } from './Diagnostics';
import * as THREE from 'three';
import { GameConfig } from '../config/GameConfig';
import { AudioEnvironment } from '../environment/AudioEnvironment';
import { DayNightManager, formatClock } from '../environment/DayNightManager';
import { WeatherManager, type WeatherKind } from '../environment/WeatherManager';
import { ExplorationTracker } from '../gameplay/ExplorationTracker';
import { NavigationManager, formatDistance } from '../navigation/NavigationManager';
import { NPCManager } from '../npc/NPCManager';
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
import { SaveManager, type Settings, type WorldId } from '../save/SaveManager';
import { HUD } from '../ui/HUD';
import { LoadingScreen } from '../ui/LoadingScreen';
import { MainMenu } from '../ui/MainMenu';
import { MapRenderer, type MapMarker } from '../ui/MapRenderer';
import { MapScreen } from '../ui/MapScreen';
import { MiniMap } from '../ui/MiniMap';
import { MobileControls } from '../ui/MobileControls';
import { PhotoMode, type PhotoSettings } from '../ui/PhotoMode';
import { SettingsMenu } from '../ui/SettingsMenu';
import type { LandmarkData } from '../world/ChunkTypes';
import { DistrictTracker } from '../world/DistrictTracker';
import type { Interactable } from '../world/TestEnvironment';
import type { WorldManager } from '../world/WorldManager';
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
  world: WorldId;
  streaming: { loaded: number; pending: number; errors: number; progress: number; lastBuildMs: number; satellite: number } | null;
  district: string | null;
  discovered: string[];
  collection: number;
  exploration: number;
  hours: number;
  weather: WeatherKind;
  rain: number;
  npcs: number;
  destination: string | null;
  mapOpen: boolean;
  photoMode: boolean;
  travelling: boolean;
  audio: string;
}

/** Debug hooks on window.__BRUNEI__ used by Playwright tests and on-device debugging. */
export interface BruneiDebugApi {
  debug(): DebugState;
  advance(seconds: number): void;
  teleport(x: number, y: number, z: number, facing?: number): void;
  setTime(hours: number): void;
  setWeather(kind: WeatherKind): void;
  fastTravel(landmarkId: string): boolean;
  setDestination(landmarkId: string | null): boolean;
  landmarks(): { id: string; name: string; x: number; z: number; status: string; district: string }[];
  groundAt(x: number, z: number): number;
  /** Set the third-person camera orbit (radians, metres) for screenshots and tests. */
  setCamera(yaw: number, pitch: number, distance: number): void;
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
  private readonly worldId: WorldId = new URLSearchParams(location.search).get('world') === 'test' ? 'test' : 'brunei';
  private world: WorldManager | null = null;
  private interactables: Interactable[] = [];
  private dayNight: DayNightManager | null = null;
  private weather: WeatherManager | null = null;
  private readonly audio = new AudioEnvironment();
  private districts: DistrictTracker | null = null;
  private exploration: ExplorationTracker | null = null;
  private readonly nav = new NavigationManager();
  private npcs: NPCManager | null = null;
  private mapRenderer: MapRenderer | null = null;
  private mapScreen: MapScreen | null = null;
  private miniMap: MiniMap | null = null;
  private readonly photo: PhotoMode;
  private photoBaseExposure = 1;
  private travel: { x: number; z: number; id: string; name: string; started: number } | null = null;
  private envTimer = 0;
  /** Blank-frame watchdog: stage 0 = watching, then progressively simpler rendering. */
  private blank = { timer: 3, stage: 0, checks: 0, flat: 0 };
  private time = 0;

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
    this.hud.onPhoto = () => this.openPhoto();
    this.photo = new PhotoMode(ui);
    this.photo.onExit = () => this.closePhoto();
    this.photo.onCapture = () => this.capturePhoto();
    this.photo.onChange = (p) => this.applyPhoto(p);
    this.photo.onOrbit = (dx, dy) => {
      if (!this.tpCamera) return;
      this.tpCamera.yaw -= dx * 0.006;
      this.tpCamera.pitch = Math.min(GameConfig.camera.maxPitch, Math.max(GameConfig.camera.minPitch, this.tpCamera.pitch + dy * 0.005));
    };
    // Audio may only start after a user gesture.
    const unlock = (): void => {
      if (this.saves.data.settings.sound) this.audio.unlock();
    };
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock);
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
        this.districts?.reset(x, z);
      },
      setTime: (h: number) => this.dayNight?.setHours(h),
      setWeather: (k: WeatherKind) => this.weather?.set(k, true),
      fastTravel: (id: string) => {
        const l = this.findLandmark(id);
        if (!l) return false;
        this.startFastTravel(l, true);
        return true;
      },
      setDestination: (id: string | null) => {
        if (id === null) {
          this.setDestination(null);
          return true;
        }
        const l = this.findLandmark(id);
        if (l) this.setDestination(l);
        return !!l;
      },
      landmarks: () =>
        (this.world?.landmarks ?? []).map((l) => ({ id: l.id, name: l.name, x: l.x!, z: l.z!, status: l.status, district: l.district })),
      setCamera: (yaw: number, pitch: number, distance: number) => {
        if (!this.tpCamera) return;
        this.tpCamera.yaw = yaw;
        this.tpCamera.pitch = pitch;
        this.tpCamera.distance = distance;
      },
      groundAt: (x: number, z: number) => this.world?.collision.groundHeight(x, z, 10_000) ?? 0,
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
        Diagnostics.attachRenderer(this.renderer.renderer);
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

      const saved = this.saves.data.player;
      let collision;
      let spawn: THREE.Vector3;
      let resumeAt: { x: number; y: number; z: number; facing: number } | null = null;
      if (resume && saved && saved.world === this.worldId) {
        resumeAt = { x: saved.position[0], y: saved.position[1], z: saved.position[2], facing: saved.rotationY };
      }
      if (this.worldId === 'test') {
        const env = await sm.loadTestEnvironment(this.quality, (p, label) => this.loading.setProgress(0.05 + p * 0.75, label));
        collision = env.collision;
        spawn = env.spawn;
        this.interactables = env.interactables;
      } else {
        const world = await sm.loadWorld(this.quality, (p, label) => this.loading.setProgress(0.05 + p * 0.25, label));
        this.world = world;
        collision = world.collision;
        spawn = world.spawn;
        this.interactables = world.interactables;
        this.setupWorldSystems(world);
        const target = resumeAt ?? { x: spawn.x, z: spawn.z };
        await this.streamArea(world, target.x, target.z, (p) => this.loading.setProgress(0.3 + p * 0.5, 'Memuatkan kawasan sekitar'));
      }
      this.setupEnvironmentSystems(sm);

      // Player + controller
      this.loading.setProgress(0.82, 'Menyediakan watak');
      this.disposePlayer();
      this.player = new Player(this.quality.shadows);
      await this.tryLoadCharacterModel();
      sm.scene.add(this.player.object);
      this.controller = new PlayerController(collision, spawn);
      this.controller.events.onLand = (impact) => {
        if (impact > 0.6 && navigator.vibrate) navigator.vibrate(20);
      };
      if (this.world) {
        const meta = this.world.meta.spawn;
        this.controller.state.facing = meta.facing;
      }
      if (resumeAt) this.controller.teleport(resumeAt.x, resumeAt.y, resumeAt.z, resumeAt.facing);
      this.animator = new CharacterAnimator(this.player.rig);
      this.tpCamera = new ThirdPersonCamera(sm.camera, collision);
      this.tpCamera.snapBehind(this.controller.state.facing);
      this.interactions = new InteractionManager(this.interactables);
      this.districts?.reset(this.controller.state.x, this.controller.state.z);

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
      this.miniMap?.setVisible(this.saves.data.settings.minimap);
      this.phase = 'playing';
      const d = this.districts?.current;
      if (d) this.hud.showBanner(d.name, 'Daerah', 3000);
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
    if (this.photo.isOpen) this.closePhoto();
    this.closeMap();
    this.audio.suspend();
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
    if (this.saves.data.settings.sound) this.audio.unlock();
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
    if (this.controller && !this.travel) {
      const s = this.controller.state;
      this.saves.data.player = { position: [s.x, s.y, s.z], rotationY: s.facing, world: this.worldId };
    }
    const p = this.saves.data.progress;
    if (this.dayNight) p.hours = this.dayNight.hours;
    if (this.weather) p.weather = this.weather.kind;
    if (this.exploration) {
      p.discovered = [...this.exploration.discovered];
      p.visitedChunks = [...this.exploration.visitedChunks];
    }
    p.district = this.districts?.current?.id ?? p.district;
    p.destination = this.nav.destination?.id ?? null;
    const ok = await this.saves.save();
    if (announce) this.hud.toast(ok ? 'Permainan disimpan' : 'Gagal menyimpan (storan tidak tersedia)');
  }

  // ---------------------------------------------------------------------------
  // World systems (Phases 3-6)
  // ---------------------------------------------------------------------------
  private setupWorldSystems(world: WorldManager): void {
    const meta = world.meta;
    if (!this.districts) {
      this.districts = new DistrictTracker(meta.districts);
      this.districts.onChange = (d) => {
        if (d) this.hud.showBanner(d.name, 'Memasuki daerah', 3500);
      };
    }
    if (!this.exploration) {
      const land = new Set(meta.chunks.filter((c) => (c[2] & 8) !== 0).map((c) => `${c[0]}_${c[1]}`));
      this.exploration = new ExplorationTracker(meta.landmarks, land.size, meta.chunkSize, land);
      const p = this.saves.data.progress;
      this.exploration.load(p.discovered, p.visitedChunks);
      this.exploration.onDiscover = (e) => {
        this.hud.showBanner(e.landmark.name, `Mercu tanda ditemui · ${e.count}/${e.total}`, 4200);
        if (navigator.vibrate) navigator.vibrate([30, 40, 30]);
        if (this.nav.destination?.id === e.landmark.id) this.setDestination(null);
        void this.saveNow(false);
      };
      const destId = p.destination;
      const dest = destId ? this.findLandmark(destId) : null;
      if (dest) this.setDestination(dest);
    }
    this.nav.onArrive = (d) => this.hud.toast(`Anda telah tiba di ${d.name}`, 3500);
    if (!this.mapRenderer) {
      this.mapRenderer = new MapRenderer(world.overview, meta.districts);
      this.mapScreen = new MapScreen(this.ui, this.mapRenderer, meta.attribution);
      this.mapScreen.onClose = () => this.closeMap();
      this.mapScreen.onSetDestination = (l) => {
        this.setDestination(l);
        this.mapScreen?.update(this.mapContext());
      };
      this.mapScreen.onClearDestination = () => {
        this.setDestination(null);
        this.mapScreen?.update(this.mapContext());
      };
      this.mapScreen.onFastTravel = (l) => {
        this.closeMap();
        this.startFastTravel(l, false);
      };
      this.miniMap = new MiniMap(this.hud.corner, this.mapRenderer);
      this.miniMap.onTap = () => this.openMap();
    }
    if (!this.npcs) {
      this.npcs = new NPCManager(this.quality.npcCount, this.quality.shadows);
      world.group.add(this.npcs.group);
    }
    world.chunks.onError = (rec, _msg, final) => {
      if (final && rec.distance < this.quality.lod0Radius) this.hud.toast('Sebahagian kawasan gagal dimuatkan. Mencuba semula kemudian.', 4000);
    };
  }

  private setupEnvironmentSystems(sm: SceneManager): void {
    const p = this.saves.data.progress;
    if (!this.dayNight) {
      this.dayNight = new DayNightManager(sm.scene);
      this.dayNight.setHours(p.hours);
    }
    if (!this.weather) {
      this.weather = new WeatherManager(sm.scene, this.quality.rainParticles);
      this.weather.onChange = (k) => {
        if (this.phase === 'playing' && !this.photo.isOpen) {
          this.hud.toast(k === 'rain' ? 'Hujan mula turun' : k === 'cloudy' ? 'Langit mendung' : 'Cuaca cerah', 2500);
        }
      };
      const ws = this.saves.data.settings.weather;
      this.weather.set(ws === 'auto' ? p.weather : ws, true);
    }
    this.applyTimeWeatherSettings(this.saves.data.settings);
  }

  private applyTimeWeatherSettings(s: Settings): void {
    if (this.dayNight) {
      this.dayNight.paused = s.timeFlow === 'paused';
      this.dayNight.speed = s.timeFlow === 'slow' ? 1 / 240 : 1 / 60;
    }
    if (this.weather) {
      this.weather.auto = s.weather === 'auto';
      if (s.weather !== 'auto') this.weather.set(s.weather);
    }
  }

  /** Pump chunk streaming around a point until the ground there is loaded (or timeout). */
  private async streamArea(world: WorldManager, x: number, z: number, progress: (p: number) => void): Promise<boolean> {
    const t0 = performance.now();
    for (;;) {
      world.update(1 / 30, x, z);
      const ready = world.chunks.isAreaReady(x, z);
      const p = world.chunks.progress();
      progress(ready ? Math.max(0.5, p) : p * 0.5);
      const elapsed = performance.now() - t0;
      if (ready && (p > 0.6 || elapsed > 6000)) return true;
      if (elapsed > 45_000) {
        console.warn('[Game] streaming timed out around', x, z);
        return false;
      }
      await new Promise((r) => setTimeout(r, 16));
    }
  }

  private findLandmark(id: string): LandmarkData | null {
    return this.world?.landmarks.find((l) => l.id === id) ?? null;
  }

  private setDestination(l: LandmarkData | null): void {
    if (!l) {
      this.nav.set(null);
      this.saves.data.progress.destination = null;
      return;
    }
    this.nav.set({ id: l.id, name: l.name, x: l.x!, z: l.z!, arriveRadius: Math.max(25, Math.min(120, (l.radius ?? 40) * 0.8)) });
    this.saves.data.progress.destination = l.id;
    this.hud.toast(`Destinasi: ${l.name}`, 2500);
  }

  /** Fast travel to a landmark (only discovered ones from the map; tests may force). */
  private startFastTravel(l: LandmarkData, force: boolean): void {
    if (!this.world || !this.controller) return;
    if (!force && !this.exploration?.discovered.has(l.id)) {
      this.hud.toast('Temui mercu tanda ini dahulu untuk membuka perjalanan pantas.');
      return;
    }
    this.travel = { x: l.x!, z: l.z!, id: l.id, name: l.name, started: performance.now() };
    this.mobile?.setVisible(false);
    this.loading.show();
    this.loading.setProgress(0.1, `Perjalanan pantas ke ${l.name}`);
  }

  private updateTravel(): void {
    const t = this.travel;
    const w = this.world;
    if (!t || !w || !this.controller) return;
    w.update(1 / 60, t.x, t.z);
    const ready = w.chunks.isAreaReady(t.x, t.z);
    this.loading.setProgress(0.1 + w.chunks.progress() * 0.85, `Perjalanan pantas ke ${t.name}`);
    if (!ready && performance.now() - t.started < 30_000) return;
    const target = this.findLandmark(t.id);
    // Arrive just outside the landmark (its model or footprint), on safe ground, facing it.
    const size = target?.modelSize ? Math.hypot(target.modelSize[0], target.modelSize[1]) / 2 + 6 : 0;
    const minR = Math.max(10, size, Math.min(60, (target?.radius ?? 20) * 0.4));
    const p = w.findArrivalPoint(t.x, t.z, minR);
    const facing = Math.atan2(t.x - p.x, t.z - p.z);
    this.controller.teleport(p.x, p.y + 0.05, p.z, facing);
    this.tpCamera?.snapBehind(facing);
    this.districts?.reset(p.x, p.z);
    this.travel = null;
    this.loading.hide();
    this.mobile?.setVisible(true);
    this.hud.toast(`Tiba di ${t.name}`);
  }

  private mapContext() {
    const ps = this.controller?.state;
    const ex = this.exploration;
    const names = new Map((this.world?.meta.districts ?? []).map((d) => [d.id, d.name]));
    return {
      player: { x: ps?.x ?? 0, z: ps?.z ?? 0, facing: ps?.facing ?? 0 },
      landmarks: ex?.landmarks ?? [],
      discovered: ex?.discovered ?? new Set<string>(),
      destinationId: this.nav.destination?.id ?? null,
      collection: ex?.collection ?? 0,
      exploration: ex?.exploration ?? 0,
      districtName: (id: string) => names.get(id) ?? id,
    };
  }

  openMap(): void {
    if (!this.mapScreen) {
      this.hud.toast('Peta hanya tersedia di dunia Brunei.');
      return;
    }
    if (this.phase !== 'playing' || this.travel) return;
    this.mobile?.setVisible(false);
    this.mapScreen.open(this.mapContext());
  }

  closeMap(): void {
    this.mapScreen?.close();
    if (this.phase === 'playing' && !this.photo.isOpen) this.mobile?.setVisible(true);
  }

  private openPhoto(): void {
    if (this.phase !== 'playing' || this.travel || !this.dayNight || !this.weather || !this.renderer) return;
    this.photoBaseExposure = this.renderer.renderer.toneMappingExposure;
    this.mobile?.setVisible(false);
    this.hud.hide();
    this.photo.open({ hours: this.dayNight.hours, fov: this.sceneManager?.camera.fov ?? 60, exposure: 1, weather: this.weather.kind });
    this.dayNight.paused = true;
    this.weather.auto = false;
  }

  private applyPhoto(p: PhotoSettings): void {
    this.dayNight?.setHours(p.hours);
    this.weather?.set(p.weather, true);
    const cam = this.sceneManager?.camera;
    if (cam) {
      cam.fov = p.fov;
      cam.updateProjectionMatrix();
    }
    if (this.renderer) this.renderer.renderer.toneMappingExposure = this.photoBaseExposure * p.exposure;
  }

  private closePhoto(): void {
    this.photo.close();
    const cam = this.sceneManager?.camera;
    if (cam) {
      cam.fov = GameConfig.camera.fov;
      cam.updateProjectionMatrix();
    }
    if (this.renderer) this.renderer.renderer.toneMappingExposure = this.photoBaseExposure;
    this.applyTimeWeatherSettings(this.saves.data.settings);
    this.hud.show();
    this.mobile?.setVisible(true);
  }

  private capturePhoto(): void {
    const r = this.renderer;
    const sm = this.sceneManager;
    if (!r || !sm) return;
    r.render(sm.scene, sm.camera);
    const canvas = r.renderer.domElement;
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
    canvas.toBlob((blob) => {
      if (!blob) {
        this.hud.toast('Gagal menyimpan gambar.');
        return;
      }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `brunei-explorer-${stamp}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    }, 'image/png');
    (window as unknown as { __BRUNEI_LAST_PHOTO__?: number }).__BRUNEI_LAST_PHOTO__ = Date.now();
  }

  private landmarkMarkers(): MapMarker[] {
    const ex = this.exploration;
    if (!ex) return [];
    return ex.landmarks.map((l) => ({ id: l.id, x: l.x!, z: l.z!, label: l.name, discovered: ex.discovered.has(l.id), kind: l.kind }));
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
    this.miniMap?.setVisible(s.minimap);
    this.audio.setEnabled(s.sound);
    this.applyTimeWeatherSettings(s);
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
    if (this.npcs) this.npcs.target = Math.min(q.npcCount, this.npcs.target === 0 ? q.npcCount : q.npcCount);
    this.settingsMenu.setNotice(notes.join(' '));
  }

  /**
   * Some phone GPUs may render the new world shaders as a plain white (or black) frame. Right
   * after a render, sample a few pixels; if the whole frame is one flat colour, step down:
   * first drop the environment map, then the custom world shaders. Each step is reported in
   * the on-screen diagnostics so the cause is visible on the device.
   */
  private checkBlankFrame(dt: number): void {
    const b = this.blank;
    if (b.checks > 12 || !this.renderer || !this.sceneManager || !this.world) return;
    b.timer -= dt;
    if (b.timer > 0) return;
    b.timer = 1.5;
    b.checks++;
    const gl = this.renderer.renderer.getContext();
    const w = gl.drawingBufferWidth;
    const h = gl.drawingBufferHeight;
    const px = new Uint8Array(4);
    let flat = true;
    let first: number[] | null = null;
    for (const [fx, fy] of [[0.5, 0.5], [0.2, 0.25], [0.8, 0.3], [0.3, 0.8], [0.7, 0.75], [0.5, 0.1]] as const) {
      gl.readPixels(Math.floor(w * fx), Math.floor(h * fy), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      const c = [px[0]!, px[1]!, px[2]!];
      if (!first) first = c;
      else if (Math.abs(c[0]! - first[0]!) + Math.abs(c[1]! - first[1]!) + Math.abs(c[2]! - first[2]!) > 12) flat = false;
    }
    if (!flat || !first) {
      if (b.stage > 0) Diagnostics.add(`Paparan pulih selepas langkah ${b.stage}.`);
      b.checks = 99;
      return;
    }
    // act only after two flat checks in a row (a camera looking at plain sky is not a fault)
    if (++b.flat < 2) return;
    b.flat = 0;
    const sm = this.sceneManager;
    const gpu = Diagnostics.gpu || 'unknown';
    if (b.stage === 0) {
      Diagnostics.add(`Skrin rata rgb(${first.join(',')}) · ${this.quality.level} · ${gpu}. Langkah 1: matikan env map.`);
      sm.lighting.disableEnvironment();
      b.stage = 1;
    } else if (b.stage === 1) {
      Diagnostics.add('Masih rata. Langkah 2: shader dunia biasa.');
      this.world.materials.fallbackAll();
      b.stage = 2;
    } else if (b.stage === 2) {
      Diagnostics.add('Masih rata. Langkah 3: matikan langit.');
      sm.lighting.disableSky();
      b.stage = 3;
      b.checks = 99;
    }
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
    if (this.photo.isOpen || this.mapScreen?.isOpen || this.travel) return;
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
    this.time += dt;

    if (this.travel) {
      this.updateTravel();
      this.input.endFrame();
      return;
    }
    if (this.mapScreen?.isOpen) {
      // The map covers the screen: skip 3D rendering, keep streaming around the player.
      if (s.mapPressed) this.closeMap();
      this.world?.update(dt, ps.x, ps.z);
      this.input.endFrame();
      return;
    }

    const inPhoto = this.photo.isOpen;
    if (!inPhoto) {
      if (s.cameraPressed) cam.cycleZoomPreset();
      if (s.mapPressed) this.openMap();
    }

    // Interaction: NPCs first (closest, most transient), then landmarks/info points.
    const npcNear = this.npcs?.nearest(ps.x, ps.z, 2.6) ?? null;
    const near = npcNear ? null : (this.interactions?.nearest(ps.x, ps.z) ?? null);
    const canInteract = !inPhoto && (npcNear !== null || near !== null);
    this.mobile?.setInteractAvailable(canInteract);
    this.hud.setPrompt(canInteract && !this.hud.infoOpen ? `INTERACT: ${npcNear ? 'Sapa penduduk' : near!.title}` : null);
    if (s.interactPressed && !inPhoto) {
      if (this.hud.infoOpen) this.hud.hideInfo();
      else if (npcNear && this.npcs) this.hud.showInfo('Penduduk', this.npcs.talk(npcNear.index, ps.x, ps.z, this.dayNight?.hours ?? 12));
      else if (near) this.hud.showInfo(near.title, near.body);
      else this.hud.toast('Tiada apa-apa untuk berinteraksi di sini.');
    }

    // Visual transform
    this.player.object.position.set(ps.x, ps.y, ps.z);
    this.player.object.rotation.y = ps.facing;
    this.animator.update(dt, inPhoto ? 'idle' : ps.motion, inPhoto ? 0 : c.horizontalSpeed, ps.landImpact);

    if (inPhoto) {
      // Orbit is driven by PhotoMode; feed a neutral input so the camera only follows.
      s.lookYaw = s.lookPitch = 0;
    }
    cam.update(dt, s, ps, ps.facing, !inPhoto && c.horizontalSpeed > 0.3);

    // World streaming + gameplay systems
    const w = this.world;
    if (w) {
      w.update(dt, ps.x, ps.z);
      this.districts?.update(dt, ps.x, ps.z);
      this.exploration?.update(dt, ps.x, ps.z);
      if (this.npcs && this.weather && this.dayNight) {
        const base = this.quality.npcCount;
        this.npcs.target = Math.round(base * (1 - this.weather.rain * 0.7) * (1 - this.dayNight.state.night * 0.5));
        this.npcs.update(dt, ps.x, ps.z, w.walkPaths, w.pathsVersion);
      }
    }

    // Time of day + weather + lighting
    const dn = this.dayNight;
    const we = this.weather;
    if (dn && we) {
      we.update(dt, dn.hours, sm.camera, this.time);
      const sun = dn.update(inPhoto ? 0 : dt, sm.camera, we.cloud);
      const baseFog = w ? this.quality.worldFogDensity : this.quality.fogDensity;
      sm.lighting.applyAtmosphere({
        sunElevation: sun.elevation,
        sunAzimuth: sun.azimuth,
        daylight: sun.daylight,
        night: sun.night,
        golden: sun.golden,
        cloud: we.cloud,
        rain: we.rain,
        fogDensity: baseFog * (1 + we.rain * 2.2 + we.cloud * 0.4) * (1 + sun.night * 0.3),
      });
      w?.materials.setNight(sun.night);
      w?.materials.setWeather(we.rain, we.cloud);
      w?.materials.setSky(sm.lighting.fogColor, sm.lighting.zenithColor);
      this.envTimer -= dt;
      if (this.envTimer <= 0) {
        this.envTimer = 0.5;
        const nearWater = w ? w.waterLevelAt(ps.x + 8, ps.z) !== -Infinity || w.waterLevelAt(ps.x - 8, ps.z) !== -Infinity : false;
        this.audio.update(we.rain, sun.night, nearWater);
        this.hud.setClock(`${formatClock(dn.hours)} · ${we.kind === 'rain' ? 'Hujan' : we.kind === 'cloudy' ? 'Mendung' : 'Cerah'}`);
      }
    }

    // Navigation + minimap
    const g = this.nav.update(ps.x, ps.z, cam.yaw);
    this.hud.setNavigation(g && this.nav.destination && !inPhoto ? { relative: g.relative, text: `${this.nav.destination.name} · ${formatDistance(g.distance)}` } : null);
    if (this.miniMap && !inPhoto) {
      const d = this.nav.destination;
      this.miniMap.update(dt, ps.x, ps.z, ps.facing, this.landmarkMarkers(), d ? { x: d.x, z: d.z } : null);
    }

    sm.lighting.update(dt);
    sm.lighting.follow(this.player.object.position, sm.camera);
    r.render(sm.scene, sm.camera);
    this.checkBlankFrame(dt);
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
      const label = w ? (this.districts?.current?.name ?? 'Brunei') : 'Kawasan Ujian';
      this.hud.setCoords(ps.x, ps.y, ps.z, label);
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
      world: this.worldId,
      streaming: this.world
        ? {
            loaded: [...this.world.chunks.records.values()].filter((r) => r.lod !== -1).length,
            pending: this.world.chunks.pendingCount,
            errors: this.world.chunks.errors,
            progress: this.world.chunks.progress(),
            lastBuildMs: this.world.chunks.lastBuildMs,
            satellite: this.world.satellite?.loadedCount ?? 0,
          }
        : null,
      district: this.districts?.current?.id ?? null,
      discovered: [...(this.exploration?.discovered ?? [])],
      collection: this.exploration?.collection ?? 0,
      exploration: this.exploration?.exploration ?? 0,
      hours: this.dayNight?.hours ?? 0,
      weather: this.weather?.kind ?? 'clear',
      rain: this.weather?.rain ?? 0,
      npcs: this.npcs?.activeCount ?? 0,
      destination: this.nav.destination?.id ?? null,
      mapOpen: this.mapScreen?.isOpen ?? false,
      photoMode: this.photo.isOpen,
      travelling: this.travel !== null,
      audio: this.audio.state,
    };
  }
}
