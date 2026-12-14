import * as THREE from 'three';
import { DEFAULT_CONTENT_MODE, PORTAL_WORLDS, type PortalContentMode } from '../data/portals';
import {
  buildMediaWorld,
  buildSanctuaryWorld,
  buildShowcaseWorld,
  type BuiltWorld,
} from './worldBuilders';

export type PortalViewState = 'portal' | 'inside';

interface PortalTransition {
  active: boolean;
  kind: 'enter' | 'exit' | 'worldJump' | 'doorSwap';
  elapsed: number;
  duration: number;
  fromIndex: number;
  toIndex: number;
}

export interface PortalEngineCallbacks {
  onStateChange?: (viewState: PortalViewState, activeIndex: number, isTransitioning: boolean) => void;
}

// Smooth cinema-grade ease-in-out quintic curve
function easeInOutQuart(x: number): number {
  return x < 0.5 ? 8 * x * x * x * x : 1 - Math.pow(-2 * x + 2, 4) / 2;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Dual-RenderTarget WebGL Spatial Portal Compositor
 *
 * Combines:
 * 1. Ethereal glowing white-mist rounded doorway (Remy-style "Spatial Door")
 * 2. Continuous live 3D dual-world expansion transitions (World Labs Atlas-style)
 */
export class PortalEngine {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private outerRT: THREE.WebGLRenderTarget;
  private innerRT: THREE.WebGLRenderTarget;

  private compositeScene: THREE.Scene;
  private compositeCamera: THREE.OrthographicCamera;
  private compositeMaterial: THREE.ShaderMaterial;

  private sanctuary: BuiltWorld;
  private mediaWorlds: BuiltWorld[];
  private modelWorlds: BuiltWorld[] | null = null;
  private contentMode: PortalContentMode = DEFAULT_CONTENT_MODE;

  private viewState: PortalViewState = 'portal';
  private activeIndex = 0;
  private previewIndex = 0;
  private outgoingIndex = 0;

  private transition: PortalTransition = {
    active: false,
    kind: 'enter',
    elapsed: 0,
    duration: 1.35,
    fromIndex: 0,
    toIndex: 0,
  };

  // Interactive camera & orbit state
  private orbitYaw = 0;
  private orbitPitch = 0;
  private targetOrbitYaw = 0;
  private targetOrbitPitch = 0;
  private pointerX = 0;
  private pointerY = 0;
  private smoothPointerX = 0;
  private smoothPointerY = 0;

  // Current portal geometry for hit testing (in aspect-corrected normalized coords)
  private currentPortalHalfW = 0.2;
  private currentPortalHalfH = 0.34;
  private currentPortalCenterY = 0.055;

  private rafId = 0;
  private lastTime = 0;
  private totalTime = 0;
  private width = 1;
  private height = 1;
  private dpr = 1;
  private disposed = false;
  private callbacks: PortalEngineCallbacks;

  constructor(container: HTMLElement, callbacks: PortalEngineCallbacks = {}) {
    this.container = container;
    this.callbacks = callbacks;

    this.width = Math.max(1, container.clientWidth);
    this.height = Math.max(1, container.clientHeight);
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(this.width, this.height);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    const rtOptions: THREE.RenderTargetOptions = {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
    };
    const rtW = Math.max(1, Math.floor(this.width * this.dpr));
    const rtH = Math.max(1, Math.floor(this.height * this.dpr));
    this.outerRT = new THREE.WebGLRenderTarget(rtW, rtH, rtOptions);
    this.innerRT = new THREE.WebGLRenderTarget(rtW, rtH, rtOptions);

    // Build Sanctuary + Media worlds (3D worlds stay ready & initialize lazily if switched to '3d')
    this.sanctuary = buildSanctuaryWorld();
    this.mediaWorlds = PORTAL_WORLDS.map((w, idx) =>
      buildMediaWorld({
        imageUrl: w.imageUrl,
        videoUrl: w.videoUrl,
        portalFocusX: w.portalFocusX,
        portalFocusY: w.portalFocusY,
        cropBottomHalf: w.cropBottomHalf,
        moteColor: w.moteColor,
        seedIndex: idx,
      })
    );
    if (this.contentMode === '3d') {
      this.ensureModelWorlds();
    }
    this.updateCameraAspects();

    // Fullscreen GLSL Spatial Portal Compositor
    this.compositeScene = new THREE.Scene();
    this.compositeCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    this.compositeMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uOuterTex: { value: this.outerRT.texture },
        uInnerTex: { value: this.innerRT.texture },
        uResolution: { value: new THREE.Vector2(this.width, this.height) },
        uPortalCenter: { value: new THREE.Vector2(0.0, 0.055) },
        uPortalHalfSize: { value: new THREE.Vector2(0.21, 0.34) },
        uPortalRadius: { value: 0.048 },
        uPortalOpacity: { value: 1.0 },
        uMistStrength: { value: 1.0 },
        uHairlineStrength: { value: 0.0 },
        uFlashWhite: { value: 0.0 },
        uParallax: { value: new THREE.Vector2(0, 0) },
        uInnerZoom: { value: 1.0 },
        uTime: { value: 0 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uOuterTex;
        uniform sampler2D uInnerTex;
        uniform vec2 uResolution;
        uniform vec2 uPortalCenter;
        uniform vec2 uPortalHalfSize;
        uniform float uPortalRadius;
        uniform float uPortalOpacity;
        uniform float uMistStrength;
        uniform float uHairlineStrength;
        uniform float uFlashWhite;
        uniform vec2 uParallax;
        uniform float uInnerZoom;
        uniform float uTime;
        varying vec2 vUv;

        // Signed distance to a rounded rectangle centered at origin
        float sdRoundedBox(vec2 p, vec2 b, float r) {
          float cr = min(r, min(b.x, b.y));
          vec2 q = abs(p) - b + cr;
          return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - cr;
        }

        // Subtle dreamy blur sample for the glowing doorway halo bleed
        vec3 sampleSoftOuter(vec2 uv, float spread) {
          vec3 c = texture2D(uOuterTex, uv).rgb * 0.40;
          c += texture2D(uOuterTex, uv + vec2(spread, 0.0)).rgb * 0.15;
          c += texture2D(uOuterTex, uv - vec2(spread, 0.0)).rgb * 0.15;
          c += texture2D(uOuterTex, uv + vec2(0.0, spread)).rgb * 0.15;
          c += texture2D(uOuterTex, uv - vec2(0.0, spread)).rgb * 0.15;
          return c;
        }

        void main() {
          float aspect = uResolution.x / max(uResolution.y, 1.0);
          vec2 p = (vUv - 0.5) * vec2(aspect, 1.0) - uPortalCenter;

          float d = sdRoundedBox(p, uPortalHalfSize, uPortalRadius);

          // Inner world UV centered on the doorway with gentle depth parallax
          vec2 portalCenterUv = vec2(0.5) + vec2(uPortalCenter.x / max(aspect, 0.001), uPortalCenter.y);
          vec2 innerUv = (vUv - portalCenterUv) / uInnerZoom + 0.5 + uParallax;
          innerUv = clamp(innerUv, 0.002, 0.998);

          vec3 innerCol = texture2D(uInnerTex, innerUv).rgb;
          vec3 outerSharp = texture2D(uOuterTex, vUv).rgb;

          // Slightly soften outer room right near the glowing portal mist
          float nearEdge = exp(-max(d, 0.0) * 14.0) * uMistStrength;
          vec3 outerCol = mix(outerSharp, sampleSoftOuter(vUv, 0.0055), nearEdge * 0.8);

          // Soft mask: 1 inside portal, 0 outside portal (feathery mist edge on standing doorway, sharp during World Labs sweep)
          float edgeSoft = mix(0.0015, 0.018, uMistStrength);
          float insideMask = 1.0 - smoothstep(-edgeSoft, edgeSoft, d);
          insideMask *= uPortalOpacity;

          vec3 col = mix(outerCol, innerCol, insideMask);

          // Organic slow shimmer inside the luminous mist
          float mistWave = 0.94 + 0.06 * sin(uTime * 1.1 + p.y * 3.2 + p.x * 2.1);

          // 1. Wide, cloudy, pearlescent INWARD white-mist halo (matching the dreamy Remy doorway!)
          float inwardDist = max(-d, 0.0);
          float innerMistCore = exp(-inwardDist * 13.5);
          float innerMistWide = exp(-inwardDist * 5.8) * 0.36;
          // Extra ethereal top-down mist veil just like sunlit fog at the top of the doorway
          float topVeil = smoothstep(-0.08, uPortalHalfSize.y, p.y) * 0.32;
          float totalInnerMist = (innerMistCore * 0.78 + innerMistWide + topVeil * innerMistCore * 0.65) * insideMask * uMistStrength * mistWave;
          col = mix(col, vec3(0.985, 0.99, 0.995), clamp(totalInnerMist, 0.0, 0.94));

          // 2. Soft diffused OUTWARD luminous bloom spilling smoothly into the gallery room
          float outwardDist = max(d, 0.0);
          float outerMistNear = exp(-outwardDist * 14.5) * 0.54;
          float outerMistFar = exp(-outwardDist * 4.8) * 0.16;
          col += vec3(0.96, 0.97, 0.99) * (outerMistNear + outerMistFar) * (1.0 - insideMask) * uMistStrength * uPortalOpacity * mistWave;

          // 3. Crisp World-Labs white hairline frame (0 on resting doorway; crisp bright sweep during expansion!)
          if (uHairlineStrength > 0.005) {
            float pixelWidth = 1.65 / max(uResolution.y, 1.0);
            float hairline = (1.0 - smoothstep(pixelWidth * 0.35, pixelWidth * 1.85, abs(d))) * uHairlineStrength * uPortalOpacity;
            float expansionGlow = exp(-abs(d) * 58.0) * uHairlineStrength * 0.32 * uPortalOpacity;
            col = mix(col, vec3(1.0), clamp(hairline * 0.96, 0.0, 1.0));
            col += vec3(0.96, 0.98, 1.0) * expansionGlow;
          }

          // 4. Soft white mist pulse inside doorway when switching preview worlds
          if (uFlashWhite > 0.001) {
            col = mix(col, vec3(0.97, 0.98, 1.0), uFlashWhite * insideMask * 0.85);
          }

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });

    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.compositeMaterial);
    this.compositeScene.add(quad);

    this.lastTime = performance.now();
    this.animate(this.lastTime);
  }

  public getDomElement(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  public getViewState(): PortalViewState {
    return this.viewState;
  }

  public getActiveIndex(): number {
    return this.activeIndex;
  }

  public isTransitioning(): boolean {
    return this.transition.active;
  }

  public resize() {
    if (this.disposed) return;
    this.width = Math.max(1, this.container.clientWidth);
    this.height = Math.max(1, this.container.clientHeight);
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(this.width, this.height);

    const rtW = Math.max(1, Math.floor(this.width * this.dpr));
    const rtH = Math.max(1, Math.floor(this.height * this.dpr));
    this.outerRT.setSize(rtW, rtH);
    this.innerRT.setSize(rtW, rtH);

    this.compositeMaterial.uniforms.uResolution.value.set(this.width, this.height);
    this.updateCameraAspects();
  }

  private ensureModelWorlds(): BuiltWorld[] {
    if (!this.modelWorlds) {
      const aspect = this.width / Math.max(this.height, 1);
      this.modelWorlds = PORTAL_WORLDS.map((w) => {
        const built = buildShowcaseWorld(w.id, w.modelUrl);
        built.camera.aspect = aspect;
        built.camera.updateProjectionMatrix();
        return built;
      });
    }
    return this.modelWorlds;
  }

  private getActiveWorlds(): BuiltWorld[] {
    return this.contentMode === 'media' ? this.mediaWorlds : this.ensureModelWorlds();
  }

  public getContentMode(): PortalContentMode {
    return this.contentMode;
  }

  public setContentMode(mode: PortalContentMode) {
    if (this.contentMode === mode) return;
    this.contentMode = mode;
    if (mode === '3d') {
      this.ensureModelWorlds();
    }
    this.targetOrbitYaw = 0;
    this.targetOrbitPitch = 0;
  }

  private updateCameraAspects() {
    const aspect = this.width / Math.max(this.height, 1);
    this.sanctuary.camera.aspect = aspect;
    this.sanctuary.camera.updateProjectionMatrix();
    for (const w of this.mediaWorlds) {
      w.camera.aspect = aspect;
      w.camera.updateProjectionMatrix();
    }
    if (this.modelWorlds) {
      for (const w of this.modelWorlds) {
        w.camera.aspect = aspect;
        w.camera.updateProjectionMatrix();
      }
    }
  }

  public setPointerNormalized(nx: number, ny: number) {
    this.pointerX = nx;
    this.pointerY = ny;
  }

  public addOrbitDelta(dx: number, dy: number) {
    this.targetOrbitYaw += dx;
    this.targetOrbitPitch = Math.max(-0.75, Math.min(0.75, this.targetOrbitPitch + dy));
  }

  public isPointInsidePortal(clientX: number, clientY: number): boolean {
    if (this.viewState !== 'portal' || this.transition.active) return false;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const uvX = (clientX - rect.left) / Math.max(rect.width, 1);
    const uvY = 1 - (clientY - rect.top) / Math.max(rect.height, 1);
    const aspect = this.width / Math.max(this.height, 1);
    const px = (uvX - 0.5) * aspect;
    const py = uvY - 0.5 - this.currentPortalCenterY;
    return Math.abs(px) <= this.currentPortalHalfW && Math.abs(py) <= this.currentPortalHalfH;
  }

  /** Enter the currently previewed Spatial Portal (Threshold -> Full-bleed Inside World) */
  public enterPortal(index?: number) {
    if (this.transition.active) return;
    const targetIdx = typeof index === 'number' ? index : this.activeIndex;
    if (this.viewState === 'inside') {
      if (targetIdx !== this.activeIndex) {
        this.jumpToWorld(targetIdx);
      }
      return;
    }

    this.previewIndex = targetIdx;
    this.activeIndex = targetIdx;
    this.transition = {
      active: true,
      kind: 'enter',
      elapsed: 0,
      duration: 1.25,
      fromIndex: targetIdx,
      toIndex: targetIdx,
    };
    this.callbacks.onStateChange?.(this.viewState, this.activeIndex, true);
  }

  /** Step back out through the Spatial Portal into the Sanctuary Threshold */
  public exitToPortal() {
    if (this.transition.active || this.viewState === 'portal') return;
    this.transition = {
      active: true,
      kind: 'exit',
      elapsed: 0,
      duration: 1.1,
      fromIndex: this.activeIndex,
      toIndex: this.activeIndex,
    };
    this.callbacks.onStateChange?.(this.viewState, this.activeIndex, true);
  }

  /**
   * Select a 3D world by index:
   * - If currently INSIDE a world: opens a World Labs vertical expanding portal straight into the next 3D world!
   * - If currently at the THRESHOLD doorway: gently shifts the world glowing inside the doorway!
   */
  public selectWorld(targetIndex: number) {
    const count = PORTAL_WORLDS.length;
    const normalized = ((targetIndex % count) + count) % count;
    if (this.transition.active) return;
    if (normalized === this.activeIndex) return;

    if (this.viewState === 'inside') {
      this.jumpToWorld(normalized);
    } else {
      this.outgoingIndex = this.activeIndex;
      this.previewIndex = normalized;
      this.activeIndex = normalized;
      this.transition = {
        active: true,
        kind: 'doorSwap',
        elapsed: 0,
        duration: 0.58,
        fromIndex: this.outgoingIndex,
        toIndex: normalized,
      };
      this.callbacks.onStateChange?.(this.viewState, this.activeIndex, true);
    }
  }

  public nextWorld() {
    this.selectWorld(this.activeIndex + 1);
  }

  public prevWorld() {
    this.selectWorld(this.activeIndex - 1);
  }

  private jumpToWorld(targetIndex: number) {
    this.outgoingIndex = this.activeIndex;
    this.previewIndex = targetIndex;
    this.activeIndex = targetIndex;
    this.targetOrbitYaw = 0;
    this.targetOrbitPitch = 0;

    this.transition = {
      active: true,
      kind: 'worldJump',
      elapsed: 0,
      duration: 1.38,
      fromIndex: this.outgoingIndex,
      toIndex: targetIndex,
    };
    this.callbacks.onStateChange?.(this.viewState, this.activeIndex, true);
  }

  private getRestingPortalSize(): { halfW: number; halfH: number; radius: number; centerY: number } {
    const aspect = this.width / Math.max(this.height, 1);
    const isPortrait = aspect < 0.85;
    // Tall, graceful vertical doorway lifted gently so title & controls sit cleanly below on the dark floor
    const halfH = isPortrait ? 0.31 : 0.335;
    const halfW = isPortrait ? Math.min(aspect * 0.36, 0.23) : Math.min(aspect * 0.175, 0.22);
    const radius = isPortrait ? 0.042 : 0.048;
    const centerY = isPortrait ? 0.065 : 0.065;
    return { halfW, halfH, radius, centerY };
  }

  private animate = (now: number) => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.animate);

    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) * 0.001));
    this.lastTime = now;
    this.totalTime += dt;

    // Smooth pointer & orbit damping
    this.smoothPointerX += (this.pointerX - this.smoothPointerX) * Math.min(1, dt * 6);
    this.smoothPointerY += (this.pointerY - this.smoothPointerY) * Math.min(1, dt * 6);
    this.orbitYaw += (this.targetOrbitYaw - this.orbitYaw) * Math.min(1, dt * 7);
    this.orbitPitch += (this.targetOrbitPitch - this.orbitPitch) * Math.min(1, dt * 7);

    const aspect = this.width / Math.max(this.height, 1);
    const fullHalfW = aspect * 0.54;
    const fullHalfH = 0.56;
    const resting = this.getRestingPortalSize();

    const activeWorlds = this.getActiveWorlds();
    let outerWorld: BuiltWorld = this.sanctuary;
    let innerWorld: BuiltWorld = activeWorlds[this.activeIndex];
    let outerDolly = 0;
    let innerDolly = 0;

    let halfW = resting.halfW;
    let halfH = resting.halfH;
    let radius = resting.radius;
    let centerY = resting.centerY;
    let portalOpacity = 1.0;
    let mistStrength = 1.0;
    let hairlineStrength = 0.0;
    let flashWhite = 0.0;
    let innerZoom = 1.0;
    let parallaxScale = 0.015;
    const restingInnerDolly = this.contentMode === 'media' ? -0.35 : -1.05;

    if (this.transition.active) {
      this.transition.elapsed += dt;
      const rawT = clamp01(this.transition.elapsed / this.transition.duration);
      const t = easeInOutQuart(rawT);

      if (this.transition.kind === 'enter') {
        outerWorld = this.sanctuary;
        innerWorld = activeWorlds[this.transition.toIndex];
        outerDolly = t * 0.9;
        innerDolly = lerp(restingInnerDolly, 0.0, t);

        const wT = easeInOutQuart(clamp01(rawT * 1.06));
        const hT = easeInOutQuart(clamp01((rawT - 0.08) / 0.92));
        halfW = lerp(resting.halfW, fullHalfW, wT);
        halfH = lerp(resting.halfH, fullHalfH, hT);
        centerY = lerp(resting.centerY, 0.0, t);
        radius = lerp(resting.radius, 0.002, clamp01(rawT * 1.25));
        mistStrength = lerp(1.0, 0.0, clamp01(rawT * 1.4));
        hairlineStrength = Math.sin(clamp01(rawT) * Math.PI) * 0.95;
        innerZoom = lerp(0.96, 1.0, t);
        parallaxScale = lerp(0.015, 0.0, t);

        if (rawT >= 1) {
          this.transition.active = false;
          this.viewState = 'inside';
          this.callbacks.onStateChange?.('inside', this.activeIndex, false);
        }
      } else if (this.transition.kind === 'exit') {
        outerWorld = this.sanctuary;
        innerWorld = activeWorlds[this.transition.fromIndex];
        const inv = 1 - t;
        outerDolly = inv * 0.9;
        innerDolly = lerp(0.0, restingInnerDolly, t);

        halfW = lerp(fullHalfW, resting.halfW, t);
        halfH = lerp(fullHalfH, resting.halfH, t);
        centerY = lerp(0.0, resting.centerY, t);
        radius = lerp(0.002, resting.radius, t);
        mistStrength = lerp(0.0, 1.0, clamp01((rawT - 0.14) / 0.86));
        hairlineStrength = Math.sin(rawT * Math.PI) * 0.82;
        parallaxScale = lerp(0.0, 0.015, t);

        if (rawT >= 1) {
          this.transition.active = false;
          this.viewState = 'portal';
          this.callbacks.onStateChange?.('portal', this.activeIndex, false);
        }
      } else if (this.transition.kind === 'worldJump') {
        outerWorld = activeWorlds[this.transition.fromIndex];
        innerWorld = activeWorlds[this.transition.toIndex];
        centerY = 0.0;

        outerDolly = rawT * 0.72;
        innerDolly = lerp(restingInnerDolly, 0.0, t);

        if (rawT < 0.24) {
          const p1 = easeInOutQuart(rawT / 0.24);
          halfW = lerp(0.003, resting.halfW * 0.72, p1);
          halfH = lerp(0.18, resting.halfH * 1.08, p1);
          radius = lerp(0.012, 0.028, p1);
          portalOpacity = clamp01(rawT / 0.1);
          mistStrength = lerp(0.75, 0.45, p1);
          hairlineStrength = lerp(0.55, 0.95, p1);
          innerZoom = lerp(0.92, 0.96, p1);
        } else {
          const p2 = easeInOutQuart((rawT - 0.24) / 0.76);
          const p2H = easeInOutQuart(clamp01((rawT - 0.34) / 0.66));
          halfW = lerp(resting.halfW * 0.72, fullHalfW, p2);
          halfH = lerp(resting.halfH * 1.08, fullHalfH, p2H);
          radius = lerp(0.028, 0.001, p2);
          portalOpacity = 1.0;
          mistStrength = lerp(0.45, 0.0, clamp01(p2 * 1.4));
          hairlineStrength = lerp(0.95, 0.0, clamp01((p2 - 0.7) / 0.3));
          innerZoom = lerp(0.96, 1.0, p2);
        }
        parallaxScale = 0.0;

        if (rawT >= 1) {
          this.transition.active = false;
          this.viewState = 'inside';
          this.callbacks.onStateChange?.('inside', this.activeIndex, false);
        }
      } else if (this.transition.kind === 'doorSwap') {
        outerWorld = this.sanctuary;
        innerWorld =
          rawT < 0.5
            ? activeWorlds[this.transition.fromIndex]
            : activeWorlds[this.transition.toIndex];
        innerDolly = restingInnerDolly;
        flashWhite = Math.sin(rawT * Math.PI);
        innerZoom = 1.0 + flashWhite * 0.04;

        if (rawT >= 1) {
          this.transition.active = false;
          this.callbacks.onStateChange?.('portal', this.activeIndex, false);
        }
      }
    } else if (this.viewState === 'inside') {
      outerWorld = activeWorlds[this.activeIndex];
      innerWorld = activeWorlds[this.activeIndex];
      halfW = fullHalfW;
      halfH = fullHalfH;
      centerY = 0.0;
      radius = 0;
      mistStrength = 0;
      hairlineStrength = 0;
      parallaxScale = 0;
    } else {
      outerWorld = this.sanctuary;
      innerWorld = activeWorlds[this.previewIndex];
      innerDolly = restingInnerDolly;
    }

    this.currentPortalHalfW = halfW;
    this.currentPortalHalfH = halfH;
    this.currentPortalCenterY = centerY;

    // Update & render active scenes
    if (!this.transition.active && this.viewState === 'inside') {
      // Fast direct single-pass render when fully inside a 3D world
      innerWorld.update(
        this.totalTime,
        dt,
        this.orbitYaw + this.smoothPointerX * 0.16,
        this.orbitPitch + this.smoothPointerY * 0.12,
        0
      );
      this.renderer.setRenderTarget(null);
      this.renderer.render(innerWorld.scene, innerWorld.camera);
    } else {
      // Dual-World Live Portal Render Pass!
      outerWorld.update(
        this.totalTime,
        dt,
        this.viewState === 'portal' ? this.smoothPointerX * 0.35 : this.orbitYaw,
        this.viewState === 'portal' ? this.smoothPointerY * 0.25 : this.orbitPitch,
        outerDolly
      );

      innerWorld.update(
        this.totalTime,
        dt,
        this.orbitYaw + this.smoothPointerX * 0.32,
        this.orbitPitch + this.smoothPointerY * 0.22,
        innerDolly
      );

      this.renderer.setRenderTarget(this.outerRT);
      this.renderer.render(outerWorld.scene, outerWorld.camera);

      this.renderer.setRenderTarget(this.innerRT);
      this.renderer.render(innerWorld.scene, innerWorld.camera);

      const u = this.compositeMaterial.uniforms;
      u.uPortalCenter.value.set(0.0, centerY);
      u.uPortalHalfSize.value.set(halfW, halfH);
      u.uPortalRadius.value = radius;
      u.uPortalOpacity.value = portalOpacity;
      u.uMistStrength.value = mistStrength;
      u.uHairlineStrength.value = hairlineStrength;
      u.uFlashWhite.value = flashWhite;
      u.uInnerZoom.value = innerZoom;
      u.uParallax.value.set(
        -this.smoothPointerX * parallaxScale,
        this.smoothPointerY * parallaxScale
      );
      u.uTime.value = this.totalTime;

      this.renderer.setRenderTarget(null);
      this.renderer.render(this.compositeScene, this.compositeCamera);
    }
  };

  public dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.sanctuary.dispose();
    for (const w of this.mediaWorlds) w.dispose();
    if (this.modelWorlds) {
      for (const w of this.modelWorlds) w.dispose();
    }
    this.outerRT.dispose();
    this.innerRT.dispose();
    this.compositeMaterial.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
