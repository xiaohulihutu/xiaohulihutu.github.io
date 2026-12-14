import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { WorldKind } from '../data/portals';

export interface BuiltWorld {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  modelRoot: THREE.Group;
  update: (time: number, dt: number, orbitYaw: number, orbitPitch: number, dollyOffset: number) => void;
  dispose: () => void;
}

// Deterministic pseudo-random helper for consistent, balanced compositions
function createRng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s |= 0;
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Smooth atmospheric sky dome shader
function createSkyDome(topHex: string, midHex: string, bottomHex: string, glowHex?: string) {
  const geo = new THREE.SphereGeometry(42, 32, 24);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uTop: { value: new THREE.Color(topHex) },
      uMid: { value: new THREE.Color(midHex) },
      uBottom: { value: new THREE.Color(bottomHex) },
      uGlow: { value: new THREE.Color(glowHex ?? midHex) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uTop;
      uniform vec3 uMid;
      uniform vec3 uBottom;
      uniform vec3 uGlow;
      varying vec3 vWorldDir;

      void main() {
        float h = clamp(vWorldDir.y * 0.5 + 0.5, 0.0, 1.0);
        vec3 col = mix(uBottom, uMid, smoothstep(0.18, 0.52, h));
        col = mix(col, uTop, smoothstep(0.50, 0.92, h));
        float sunGlow = pow(max(0.0, dot(normalize(vWorldDir), normalize(vec3(0.0, 0.28, -0.95)))), 4.0);
        col += uGlow * sunGlow * 0.38;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  return new THREE.Mesh(geo, mat);
}

// Soft Gaussian Splat cloud shader (smooth radial Gaussian falloff)
function createGaussianCloud(
  positions: Float32Array,
  colors: Float32Array,
  sizes: Float32Array,
  options?: {
    opacity?: number;
    additive?: boolean;
    clipAboveY?: boolean;
    waveAmp?: number;
  }
) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: options?.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      uOpacity: { value: options?.opacity ?? 0.85 },
      uClipY: { value: -10.0 },
      uUseClip: { value: options?.clipAboveY ? 1.0 : 0.0 },
      uWaveAmp: { value: options?.waveAmp ?? 0.0 },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aColor;
      attribute float aSize;
      uniform float uTime;
      uniform float uPixelRatio;
      uniform float uWaveAmp;
      varying vec3 vColor;
      varying float vWorldY;
      varying float vDepthFade;

      void main() {
        vec3 p = position;
        if (uWaveAmp > 0.001) {
          float w1 = sin(p.y * 2.4 + uTime * 1.4 + p.x * 1.6);
          float w2 = cos(p.z * 2.2 - uTime * 1.1 + p.y * 1.4);
          p += vec3(w1, w2 * 0.65, sin(p.x * 2.0 + uTime)) * uWaveAmp;
        }
        vec4 worldPos = modelMatrix * vec4(p, 1.0);
        vWorldY = worldPos.y;
        vec4 mvPos = viewMatrix * worldPos;
        gl_Position = projectionMatrix * mvPos;
        float dist = max(1.2, -mvPos.z);
        gl_PointSize = clamp(aSize * uPixelRatio * (185.0 / dist), 2.0, 68.0);
        vColor = aColor;
        vDepthFade = clamp(1.15 - dist * 0.045, 0.25, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      uniform float uClipY;
      uniform float uUseClip;
      varying vec3 vColor;
      varying float vWorldY;
      varying float vDepthFade;

      void main() {
        vec2 c = gl_PointCoord - 0.5;
        // Soft elliptical Gaussian falloff
        vec2 e = vec2(c.x * 1.0, c.y * 1.32);
        float r2 = dot(e, e);
        if (r2 > 0.25) discard;

        float clipAlpha = 1.0;
        if (uUseClip > 0.5) {
          clipAlpha = smoothstep(uClipY - 0.14, uClipY + 0.18, vWorldY);
          if (clipAlpha < 0.01) discard;
        }

        float gauss = exp(-r2 * 14.5);
        float alpha = gauss * uOpacity * vDepthFade * clipAlpha;
        // Subtle luminous center highlight
        vec3 finalCol = vColor + vec3(0.18) * pow(gauss, 2.4);
        gl_FragColor = vec4(finalCol, alpha);
      }
    `,
  });

  return { points: new THREE.Points(geo, mat), material: mat };
}

// Floating atmospheric dust / sunlight motes
function createAmbientMotes(count: number, spread: number, colorHex: string, seed: number) {
  const rng = createRng(seed);
  const pos = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  const sz = new Float32Array(count);
  const c = new THREE.Color(colorHex);

  for (let i = 0; i < count; i++) {
    pos[i * 3] = (rng() - 0.5) * spread;
    pos[i * 3 + 1] = (rng() - 0.42) * spread * 0.7;
    pos[i * 3 + 2] = (rng() - 0.5) * spread;
    const bright = 0.72 + rng() * 0.45;
    col[i * 3] = c.r * bright;
    col[i * 3 + 1] = c.g * bright;
    col[i * 3 + 2] = c.b * bright;
    sz[i] = 0.14 + rng() * 0.26;
  }

  return createGaussianCloud(pos, col, sz, { opacity: 0.42, additive: true, waveAmp: 0.08 });
}

// Optional real GLB/GLTF scan loader so Chris can drop KIRI Engine scans in public/models/
function tryLoadCustomGLB(modelUrl: string | undefined, targetGroup: THREE.Group, fallbackGroup: THREE.Group) {
  if (!modelUrl) return;
  const loader = new GLTFLoader();
  loader.load(
    modelUrl,
    (gltf) => {
      const root = gltf.scene;
      const box = new THREE.Box3().setFromObject(root);
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      box.getSize(size);
      box.getCenter(center);
      const maxDim = Math.max(size.x, size.y, size.z, 0.001);
      const scale = 2.4 / maxDim;
      root.scale.setScalar(scale);
      root.position.sub(center.multiplyScalar(scale));
      fallbackGroup.visible = false;
      targetGroup.add(root);
    },
    undefined,
    () => {
      // Keep procedural centerpiece visible if external file is not present
    }
  );
}

function disposeScene(scene: THREE.Scene) {
  scene.traverse((obj) => {
    if (obj instanceof THREE.Mesh || obj instanceof THREE.Points || obj instanceof THREE.LineSegments) {
      obj.geometry?.dispose();
      const mat = obj.material;
      if (Array.isArray(mat)) {
        mat.forEach((m) => m.dispose());
      } else {
        mat?.dispose();
      }
    }
  });
}

/**
 * Serene Architectural Sanctuary Room (The Threshold Space outside the Spatial Portal)
 * Continuous pleated sheer-linen daylight drapery shader, seamless mist-grounded floor
 * with soft diffused portal reflection pool, subtle volumetric sunbeams, and drifting dust.
 */
export function buildSanctuaryWorld(): BuiltWorld {
  const scene = new THREE.Scene();

  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100);
  camera.position.set(0, 0.25, 6.4);

  // Seamless curved sheer-curtain daylight cyclorama (zero harsh stripes or hard horizon seams!)
  const roomGeo = new THREE.SphereGeometry(28, 64, 48);
  const roomMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vDir;

      void main() {
        // Horizontal angle around the room for soft pleated sheer linen drapery
        float az = atan(vDir.x, -vDir.z);
        float elev = vDir.y;

        // Multi-frequency soft curtain folds illuminated softly from behind
        float fold1 = sin(az * 26.0 + sin(uTime * 0.18 + az * 3.0) * 0.25) * 0.5 + 0.5;
        float fold2 = sin(az * 52.0 - 0.8) * 0.5 + 0.5;
        float pleats = mix(fold1, fold2, 0.25);

        // Soft diffused daylight coming gently through upper-left and upper-right tall windows
        float windowLight = smoothstep(-0.32, 0.45, elev) * (0.62 + 0.38 * cos(az * 1.4));
        float centerAura = exp(-pow(az * 1.35, 2.0)) * smoothstep(-0.38, 0.35, elev);

        // Warm taupe-stone / soft daylight-linen palette (calm & photographic, zero harsh stripes)
        vec3 shadowCol = vec3(0.065, 0.068, 0.082);
        vec3 linenDark = vec3(0.145, 0.142, 0.148);
        vec3 linenLight = vec3(0.275, 0.268, 0.258);

        vec3 curtainCol = mix(linenDark, linenLight, pleats * 0.52 + windowLight * 0.48);
        // Subtle warm backlit translucency behind the spatial doorway
        curtainCol += vec3(0.18, 0.175, 0.17) * centerAura * (0.65 + 0.35 * pleats);

        // Seamless vertical blend into a calm, moody reflective gallery floor (NO hard horizon cut!)
        float floorBlend = smoothstep(-0.04, -0.34, elev);
        // Soft diffused reflection pool on the floor directly beneath the glowing Spatial Portal
        float floorReflect = exp(-pow(az * 2.4, 2.0)) * smoothstep(-0.68, -0.1, elev) * 0.22;
        vec3 floorCol = shadowCol + vec3(0.75, 0.78, 0.82) * floorReflect;

        vec3 col = mix(curtainCol, floorCol, floorBlend);
        // Gentle upper ceiling fade into quiet depth
        col = mix(col, shadowCol * 1.25, smoothstep(0.45, 0.88, elev));

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  scene.add(new THREE.Mesh(roomGeo, roomMat));

  const modelRoot = new THREE.Group();
  scene.add(modelRoot);

  // Subtle diagonal volumetric sunlight shafts drifting softly behind the portal
  const shaftMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: { uTime: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vUv;
      void main() {
        float edge = sin(vUv.x * 3.14159265);
        float vertical = smoothstep(0.0, 0.35, vUv.y) * smoothstep(1.0, 0.2, vUv.y);
        float pulse = 0.85 + 0.15 * sin(uTime * 0.4 + vUv.x * 4.0);
        float a = pow(edge, 2.2) * vertical * 0.055 * pulse;
        gl_FragColor = vec4(0.98, 0.96, 0.91, a);
      }
    `,
  });

  const shaftLeft = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 11), shaftMat);
  shaftLeft.position.set(-4.2, 1.0, -3.5);
  shaftLeft.rotation.z = -0.24;
  modelRoot.add(shaftLeft);

  const shaftRight = new THREE.Mesh(new THREE.PlaneGeometry(3.8, 11), shaftMat);
  shaftRight.position.set(4.5, 0.8, -3.8);
  shaftRight.rotation.z = 0.2;
  modelRoot.add(shaftRight);

  // Soft sunlit floating dust motes
  const motes = createAmbientMotes(160, 12, '#f7f1e6', 101);
  scene.add(motes.points);

  return {
    scene,
    camera,
    modelRoot,
    update(time, _dt, orbitYaw, orbitPitch, dollyOffset) {
      roomMat.uniforms.uTime.value = time;
      shaftMat.uniforms.uTime.value = time;
      motes.material.uniforms.uTime.value = time * 0.42;
      camera.position.x = Math.sin(time * 0.16) * 0.1 + orbitYaw * 0.55;
      camera.position.y = 0.2 + Math.cos(time * 0.14) * 0.05 - orbitPitch * 0.28;
      camera.position.z = 6.4 - dollyOffset * 4.2;
      camera.lookAt(0, 0.18, -2.5);
    },
    dispose() {
      disposeScene(scene);
    },
  };
}

/**
 * Builds one of the 5 bespoke interactive 3D showcase worlds seen THROUGH the Spatial Portal.
 */
export function buildShowcaseWorld(kind: WorldKind, modelUrl?: string): BuiltWorld {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(44, 1, 0.1, 120);
  camera.position.set(0, 0.25, 5.4);

  const modelRoot = new THREE.Group();
  scene.add(modelRoot);

  const proceduralGroup = new THREE.Group();
  modelRoot.add(proceduralGroup);

  let customTick: (time: number) => void = () => {};

  if (kind === 'mesh3') {
    // WORLD 01: Sunlit Botanical Sanctuary — 3DGS to Mesh 3.0
    // Echoes the lush emerald forest & warm sunlight inside Chris's screenshot
    scene.fog = new THREE.FogExp2('#15261e', 0.042);
    scene.add(createSkyDome('#14241c', '#294836', '#0f1c16', '#f2dfa8'));

    scene.add(new THREE.HemisphereLight('#f2f7dd', '#15291d', 1.35));
    const sun = new THREE.DirectionalLight('#fff1cc', 2.4);
    sun.position.set(4.5, 6.5, 4.0);
    scene.add(sun);
    const rim = new THREE.PointLight('#6ee7b7', 2.8, 12);
    rim.position.set(-4.0, 1.5, -2.5);
    scene.add(rim);

    // Subtle organic reflective moss-stone ground plane
    const ground = new THREE.Mesh(
      new THREE.CircleGeometry(14, 64),
      new THREE.MeshStandardMaterial({ color: '#14241b', roughness: 0.42, metalness: 0.12 })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -2.05;
    scene.add(ground);

    // Distant soft botanical depth silhouettes (evoking sunlit forest trees)
    const rngEnv = createRng(301);
    const trunkMat = new THREE.MeshStandardMaterial({
      color: '#1b3526',
      roughness: 0.9,
      transparent: true,
      opacity: 0.45,
    });
    for (let i = 0; i < 14; i++) {
      const angle = (i / 14) * Math.PI * 2;
      const dist = 5.5 + rngEnv() * 4.5;
      const colMesh = new THREE.Mesh(
        new THREE.CylinderGeometry(0.08 + rngEnv() * 0.12, 0.18 + rngEnv() * 0.18, 9, 8),
        trunkMat
      );
      colMesh.position.set(Math.cos(angle) * dist, 1.8, Math.sin(angle) * dist - 2.5);
      scene.add(colMesh);
    }

    // Centerpiece Sculpture: Refined Sculptural Torus Knot with live 3DGS-to-Mesh reconstruction plane
    const sculptGeo = new THREE.TorusKnotGeometry(0.92, 0.23, 220, 44, 2, 3);

    // Lower solid reconstructed mesh material with custom clipping plane + glowing golden seam
    const meshMat = new THREE.ShaderMaterial({
      uniforms: {
        uClipY: { value: 0.0 },
        uLightDir: { value: new THREE.Vector3(0.55, 0.72, 0.45).normalize() },
      },
      vertexShader: /* glsl */ `
        varying vec3 vNormal;
        varying vec3 vWorldPos;
        varying vec3 vViewDir;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vNormal = normalize(mat3(modelMatrix) * normal);
          vViewDir = normalize(cameraPosition - wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uClipY;
        uniform vec3 uLightDir;
        varying vec3 vNormal;
        varying vec3 vWorldPos;
        varying vec3 vViewDir;

        void main() {
          if (vWorldPos.y > uClipY) discard;

          vec3 N = normalize(vNormal);
          vec3 V = normalize(vViewDir);
          float diff = max(dot(N, uLightDir), 0.0);
          float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.0);
          vec3 H = normalize(uLightDir + V);
          float spec = pow(max(dot(N, H), 0.0), 48.0);

          vec3 baseCol = mix(vec3(0.08, 0.22, 0.16), vec3(0.58, 0.74, 0.60), diff * 0.72 + 0.14);
          baseCol += vec3(0.98, 0.94, 0.76) * spec * 0.5;
          baseCol += vec3(0.45, 0.85, 0.66) * fresnel * 0.45;

          // Subtle golden reconstruction seam glow
          float seamDist = abs(vWorldPos.y - uClipY);
          float seamGlow = exp(-seamDist * 16.0);
          baseCol += vec3(1.0, 0.94, 0.72) * seamGlow * 0.95;

          gl_FragColor = vec4(baseCol, 1.0);
        }
      `,
    });
    const solidMesh = new THREE.Mesh(sculptGeo, meshMat);
    proceduralGroup.add(solidMesh);

    // Delicate fine wireframe accent illuminating gently right near the reconstruction seam
    const wireGeo = new THREE.TorusKnotGeometry(0.923, 0.233, 108, 20, 2, 3);
    const wireMat = new THREE.ShaderMaterial({
      wireframe: true,
      transparent: true,
      uniforms: { uClipY: { value: 0.0 } },
      vertexShader: /* glsl */ `
        varying float vWorldY;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldY = wp.y;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uClipY;
        varying float vWorldY;
        void main() {
          if (vWorldY > uClipY) discard;
          float seam = exp(-abs(vWorldY - uClipY) * 2.8);
          float alpha = 0.04 + seam * 0.38;
          gl_FragColor = vec4(0.86, 0.97, 0.86, alpha);
        }
      `,
    });
    proceduralGroup.add(new THREE.Mesh(wireGeo, wireMat));

    // Upper Volumetric 3D Gaussian Splat Cloud sampled directly from the sculpture surface
    const posAttr = sculptGeo.attributes.position;
    const rng = createRng(302);
    const splatCount = 3400;
    const sPos = new Float32Array(splatCount * 3);
    const sCol = new Float32Array(splatCount * 3);
    const sSz = new Float32Array(splatCount);
    const c1 = new THREE.Color('#86efac');
    const c2 = new THREE.Color('#fef3c7');
    const c3 = new THREE.Color('#34d399');
    const tmpCol = new THREE.Color();

    for (let i = 0; i < splatCount; i++) {
      const idx = Math.floor(rng() * posAttr.count);
      const jitter = 0.065;
      sPos[i * 3] = posAttr.getX(idx) + (rng() - 0.5) * jitter;
      sPos[i * 3 + 1] = posAttr.getY(idx) + (rng() - 0.5) * jitter;
      sPos[i * 3 + 2] = posAttr.getZ(idx) + (rng() - 0.5) * jitter;

      const mixV = rng();
      tmpCol.copy(mixV < 0.45 ? c1 : mixV < 0.78 ? c3 : c2);
      sCol[i * 3] = tmpCol.r;
      sCol[i * 3 + 1] = tmpCol.g;
      sCol[i * 3 + 2] = tmpCol.b;
      sSz[i] = 0.16 + rng() * 0.25;
    }

    const splatCloud = createGaussianCloud(sPos, sCol, sSz, {
      opacity: 0.76,
      additive: true,
      clipAboveY: true,
    });
    proceduralGroup.add(splatCloud.points);

    const pollen = createAmbientMotes(200, 12, '#f6ecc5', 303);
    scene.add(pollen.points);

    customTick = (time) => {
      const seamY = Math.sin(time * 0.5) * 1.1;
      meshMat.uniforms.uClipY.value = seamY;
      wireMat.uniforms.uClipY.value = seamY;
      splatCloud.material.uniforms.uClipY.value = seamY;
      splatCloud.material.uniforms.uTime.value = time;
      pollen.material.uniforms.uTime.value = time * 0.55;
    };
  } else if (kind === 'blender') {
    // WORLD 02: Pearl Daylight Studio Gallery — 3DGS Render · Blender
    scene.fog = new THREE.FogExp2('#1c2029', 0.038);
    scene.add(createSkyDome('#1a1f29', '#31394a', '#161920', '#dbe7ff'));

    scene.add(new THREE.HemisphereLight('#f8fafc', '#232836', 1.3));
    const key = new THREE.DirectionalLight('#fff5e6', 2.2);
    key.position.set(5, 7, 5);
    scene.add(key);
    const fill = new THREE.DirectionalLight('#bae6fd', 1.25);
    fill.position.set(-5, 3, 2);
    scene.add(fill);
    const backRim = new THREE.PointLight('#c4b5fd', 2.6, 12);
    backRim.position.set(0, 2.5, -3.5);
    scene.add(backRim);

    // Studio gallery plinth + soft shadow proxy disc
    const plinth = new THREE.Mesh(
      new THREE.CylinderGeometry(2.1, 2.3, 0.14, 64),
      new THREE.MeshStandardMaterial({ color: '#242936', roughness: 0.3, metalness: 0.28 })
    );
    plinth.position.y = -2.0;
    scene.add(plinth);

    // Sculptural metallic pearl core
    const core = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.95, 4),
      new THREE.MeshPhysicalMaterial({
        color: '#e2e8f0',
        roughness: 0.16,
        metalness: 0.72,
        clearcoat: 1.0,
        clearcoatRoughness: 0.12,
      })
    );
    proceduralGroup.add(core);

    // Orbiting sculptural glass rings
    const ringMat = new THREE.MeshPhysicalMaterial({
      color: '#f8fafc',
      roughness: 0.12,
      metalness: 0.25,
      transparent: true,
      opacity: 0.55,
    });
    const ringA = new THREE.Mesh(new THREE.TorusGeometry(1.48, 0.035, 24, 128), ringMat);
    ringA.rotation.set(0.65, 0.3, 0);
    proceduralGroup.add(ringA);

    const ringB = new THREE.Mesh(new THREE.TorusGeometry(1.75, 0.022, 24, 128), ringMat);
    ringB.rotation.set(-0.55, 0.85, 0.4);
    proceduralGroup.add(ringB);

    // Dense anisotropic multi-colored Gaussian Splat cloud orbiting the sculpture
    const rng = createRng(401);
    const count = 3400;
    const pos = new Float32Array(count * 3);
    const col = new Float32Array(count * 3);
    const sz = new Float32Array(count);
    const palette = [
      new THREE.Color('#e0f2fe'),
      new THREE.Color('#fde68a'),
      new THREE.Color('#c4b5fd'),
      new THREE.Color('#fbcfe8'),
    ];

    for (let i = 0; i < count; i++) {
      const u = rng() * Math.PI * 2;
      const v = rng() * Math.PI * 2;
      const R = 1.38 + (rng() - 0.5) * 0.42;
      const r = 0.28 + rng() * 0.36;
      pos[i * 3] = (R + r * Math.cos(v)) * Math.cos(u);
      pos[i * 3 + 1] = r * Math.sin(v) * 1.45 + Math.sin(u * 3) * 0.28;
      pos[i * 3 + 2] = (R + r * Math.cos(v)) * Math.sin(u);

      const c = palette[Math.floor(rng() * palette.length)];
      col[i * 3] = c.r;
      col[i * 3 + 1] = c.g;
      col[i * 3 + 2] = c.b;
      sz[i] = 0.18 + rng() * 0.36;
    }

    const cloud = createGaussianCloud(pos, col, sz, {
      opacity: 0.72,
      additive: true,
      waveAmp: 0.04,
    });
    proceduralGroup.add(cloud.points);

    const motes = createAmbientMotes(140, 12, '#e2e8f0', 402);
    scene.add(motes.points);

    customTick = (time) => {
      cloud.material.uniforms.uTime.value = time;
      motes.material.uniforms.uTime.value = time * 0.5;
      ringA.rotation.z = time * 0.22;
      ringB.rotation.x = -0.55 + Math.sin(time * 0.3) * 0.18;
    };
  } else if (kind === 'afterEffects') {
    // WORLD 03: Cinematic Neon Twilight Loft — After Effects 3DGS Plugin
    // Directly echoes World Labs' warm amber & magenta/cyan night apartment
    scene.fog = new THREE.FogExp2('#130c1c', 0.045);
    scene.add(createSkyDome('#11091c', '#2a1538', '#1c1118', '#f472b6'));

    scene.add(new THREE.HemisphereLight('#f5d0fe', '#3b1d14', 1.0));
    const neonPink = new THREE.PointLight('#f472b6', 5.2, 14);
    neonPink.position.set(-3.8, 2.2, 2.5);
    scene.add(neonPink);

    const neonCyan = new THREE.PointLight('#38bdf8', 4.6, 14);
    neonCyan.position.set(3.8, -0.8, 2.5);
    scene.add(neonCyan);

    const warmAmber = new THREE.PointLight('#fb923c', 4.0, 14);
    warmAmber.position.set(0, -2.2, 2.2);
    scene.add(warmAmber);

    // Glossy dark floor reflecting neon lights
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(24, 24),
      new THREE.MeshStandardMaterial({ color: '#160f1a', roughness: 0.22, metalness: 0.55 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -2.05;
    scene.add(floor);

    // Obsidian glossy sculpted ring core
    const core = new THREE.Mesh(
      new THREE.TorusGeometry(1.12, 0.28, 48, 128),
      new THREE.MeshPhysicalMaterial({
        color: '#181024',
        roughness: 0.14,
        metalness: 0.85,
        clearcoat: 1.0,
      })
    );
    proceduralGroup.add(core);

    // 3,800 Curl-Wave Displaced Kinetic Gaussian Splats (VFX displacement + color grading)
    const rng = createRng(501);
    const count = 3800;
    const pos = new Float32Array(count * 3);
    const col = new Float32Array(count * 3);
    const sz = new Float32Array(count);
    const cPink = new THREE.Color('#f472b6');
    const cAmber = new THREE.Color('#fb923c');
    const cCyan = new THREE.Color('#38bdf8');
    const tmp = new THREE.Color();

    for (let i = 0; i < count; i++) {
      const t = (i / count) * Math.PI * 2 * 5;
      const spread = (rng() - 0.5) * 0.62;
      const rad = 1.25 + Math.cos(t * 0.6) * 0.35 + spread;
      pos[i * 3] = Math.cos(t) * rad;
      pos[i * 3 + 1] = Math.sin(t * 1.5) * 0.72 + (rng() - 0.5) * 0.55;
      pos[i * 3 + 2] = Math.sin(t) * rad;

      const band = (Math.sin(t * 0.5) + 1) * 0.5;
      if (band < 0.38) tmp.copy(cPink);
      else if (band < 0.72) tmp.copy(cAmber);
      else tmp.copy(cCyan);

      col[i * 3] = tmp.r;
      col[i * 3 + 1] = tmp.g;
      col[i * 3 + 2] = tmp.b;
      sz[i] = 0.2 + rng() * 0.42;
    }

    const kineticCloud = createGaussianCloud(pos, col, sz, {
      opacity: 0.82,
      additive: true,
      waveAmp: 0.14,
    });
    proceduralGroup.add(kineticCloud.points);

    // Distant twilight bokeh city lights
    const bokeh = createAmbientMotes(180, 16, '#f9a8d4', 502);
    scene.add(bokeh.points);

    customTick = (time) => {
      kineticCloud.material.uniforms.uTime.value = time * 1.1;
      bokeh.material.uniforms.uTime.value = time * 0.35;
      core.rotation.x = Math.sin(time * 0.4) * 0.35;
    };
  } else if (kind === 'tokenBrush') {
    // WORLD 04: Pastel Watercolor & Ink — TokenBrush Stylization Paper
    // Directly echoes World Labs' stylized pastel Mediterranean canal world
    scene.fog = new THREE.FogExp2('#1d2236', 0.036);
    scene.add(createSkyDome('#1f2640', '#3d4566', '#292238', '#fbcfe8'));

    scene.add(new THREE.HemisphereLight('#fde4cf', '#2a3352', 1.4));
    const key = new THREE.DirectionalLight('#fff1e6', 2.0);
    key.position.set(4, 6, 4);
    scene.add(key);

    // Organic sculpted harmonic vessel form
    const baseGeo = new THREE.SphereGeometry(1.26, 96, 96);
    const pAttr = baseGeo.attributes.position;
    const v = new THREE.Vector3();
    for (let i = 0; i < pAttr.count; i++) {
      v.fromBufferAttribute(pAttr, i);
      const n = v.clone().normalize();
      const theta = Math.atan2(n.z, n.x);
      const phi = Math.acos(Math.max(-1, Math.min(1, n.y)));
      const disp =
        1.0 +
        0.18 * Math.sin(phi * 3.0) * Math.cos(theta * 3.0) +
        0.1 * Math.cos(phi * 5.0 - theta * 2.0);
      v.copy(n).multiplyScalar(1.22 * disp);
      pAttr.setXYZ(i, v.x, v.y, v.z);
    }
    baseGeo.computeVertexNormals();

    // Custom GLSL Token-Modulation Painterly Stylization Shader
    // Smoothly sweeps between silky porcelain, ink-wash cel bands, and oil-paint iridescence
    const styleMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uLightDir: { value: new THREE.Vector3(0.5, 0.72, 0.48).normalize() },
      },
      vertexShader: /* glsl */ `
        varying vec3 vNormal;
        varying vec3 vPos;
        varying vec3 vViewDir;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vPos = wp.xyz;
          vNormal = normalize(mat3(modelMatrix) * normal);
          vViewDir = normalize(cameraPosition - wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uLightDir;
        varying vec3 vNormal;
        varying vec3 vPos;
        varying vec3 vViewDir;

        void main() {
          vec3 N = normalize(vNormal);
          vec3 V = normalize(vViewDir);
          float ndl = dot(N, uLightDir) * 0.5 + 0.5;
          float ndv = max(dot(N, V), 0.0);

          // Style 1: Smooth porcelain / realistic shading
          vec3 porcelain = mix(vec3(0.32, 0.36, 0.52), vec3(0.98, 0.94, 0.90), pow(ndl, 0.9));
          porcelain += vec3(0.68, 0.92, 0.96) * pow(1.0 - ndv, 2.5) * 0.45;

          // Style 2: Stylized watercolor & ink cel-bands (TokenBrush redraw!)
          float bands = floor(ndl * 4.5 + sin(vPos.x * 5.0 + vPos.y * 4.0) * 0.18) / 4.5;
          vec3 watercolor = mix(vec3(0.24, 0.46, 0.62), vec3(0.99, 0.78, 0.74), bands);
          watercolor = mix(watercolor, vec3(0.64, 0.91, 0.85), smoothstep(0.55, 0.95, sin(vPos.y * 3.5 + uTime * 0.4) * 0.5 + 0.5) * 0.42);
          // Crisp painterly ink outline along silhouette
          float inkEdge = smoothstep(0.32, 0.16, ndv);
          watercolor = mix(watercolor, vec3(0.11, 0.13, 0.24), inkEdge * 0.82);

          // Live smooth token modulation wave sweeping across the avatar form
          float wave = sin(uTime * 0.55) * 1.45;
          float styleMix = smoothstep(wave - 0.38, wave + 0.38, vPos.y + sin(vPos.x * 2.0) * 0.18);
          vec3 col = mix(porcelain, watercolor, styleMix);

          // Iridescent transition band right where token modulation happens
          float bandGlow = exp(-abs((vPos.y + sin(vPos.x * 2.0) * 0.18) - wave) * 9.0);
          col += vec3(0.98, 0.86, 0.98) * bandGlow * 0.65;

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });

    const sculpture = new THREE.Mesh(baseGeo, styleMat);
    proceduralGroup.add(sculpture);

    // Delicate floating watercolor brushstroke motes
    const petals = createAmbientMotes(220, 11, '#fbcfe8', 601);
    scene.add(petals.points);
    const mintMotes = createAmbientMotes(140, 10, '#99f6e4', 602);
    scene.add(mintMotes.points);

    customTick = (time) => {
      styleMat.uniforms.uTime.value = time;
      petals.material.uniforms.uTime.value = time * 0.65;
      mintMotes.material.uniforms.uTime.value = time * 0.5;
    };
  } else {
    // WORLD 05: Golden-Hour Spatial Horizon — Insta360 Spatial Capture × KIRI Engine
    // Echoes World Labs' golden sunlit meadow horizon
    scene.fog = new THREE.FogExp2('#1c1718', 0.036);
    scene.add(createSkyDome('#17141e', '#3c2a24', '#161113', '#f5b971'));

    scene.add(new THREE.HemisphereLight('#fde68a', '#241a18', 1.3));
    const goldenSun = new THREE.DirectionalLight('#ffd7a1', 2.4);
    goldenSun.position.set(0, 3.8, -5.5);
    scene.add(goldenSun);
    const coolFill = new THREE.PointLight('#7dd3fc', 2.5, 14);
    coolFill.position.set(-4, 2, 3);
    scene.add(coolFill);

    // Mirror-like dark horizon floor with concentric 360° spatial rings
    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(18, 64),
      new THREE.MeshStandardMaterial({ color: '#171314', roughness: 0.24, metalness: 0.45 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -2.05;
    scene.add(floor);

    const ringLineMat = new THREE.MeshBasicMaterial({
      color: '#f5cb90',
      transparent: true,
      opacity: 0.22,
    });
    for (const r of [1.8, 3.1, 4.6]) {
      const hr = new THREE.Mesh(new THREE.RingGeometry(r, r + 0.018, 96), ringLineMat);
      hr.rotation.x = -Math.PI / 2;
      hr.position.y = -2.02;
      scene.add(hr);
    }

    // Optical 360° Dual-Lens Refractive Glass Sphere Core
    const opticalCore = new THREE.Mesh(
      new THREE.SphereGeometry(0.88, 64, 64),
      new THREE.MeshPhysicalMaterial({
        color: '#fff6ea',
        roughness: 0.05,
        metalness: 0.1,
        transmission: 0.72,
        thickness: 1.2,
        ior: 1.45,
        clearcoat: 1.0,
      })
    );
    proceduralGroup.add(opticalCore);

    // Fine brushed-gold 360° camera gimbal rings
    const goldMat = new THREE.MeshStandardMaterial({
      color: '#e7c089',
      roughness: 0.25,
      metalness: 0.88,
    });
    const gimbal1 = new THREE.Mesh(new THREE.TorusGeometry(1.25, 0.022, 24, 128), goldMat);
    const gimbal2 = new THREE.Mesh(new THREE.TorusGeometry(1.48, 0.015, 24, 128), goldMat);
    gimbal2.rotation.x = Math.PI * 0.42;
    proceduralGroup.add(gimbal1, gimbal2);

    // 360° Panoramic Gaussian Splat Horizon Shell enveloping the capture sphere
    const rng = createRng(701);
    const count = 2600;
    const pos = new Float32Array(count * 3);
    const col = new Float32Array(count * 3);
    const sz = new Float32Array(count);
    const cGold = new THREE.Color('#fcd34d');
    const cPeach = new THREE.Color('#fdba74');
    const cSky = new THREE.Color('#93c5fd');
    const tmp = new THREE.Color();

    for (let i = 0; i < count; i++) {
      const theta = rng() * Math.PI * 2;
      const elevation = (rng() - 0.5) * 1.45;
      const dist = 2.4 + rng() * 3.8;
      pos[i * 3] = Math.cos(theta) * Math.cos(elevation) * dist;
      pos[i * 3 + 1] = Math.sin(elevation) * dist * 0.62;
      pos[i * 3 + 2] = Math.sin(theta) * Math.cos(elevation) * dist;

      tmp.copy(elevation > 0.25 ? cSky : rng() > 0.45 ? cGold : cPeach);
      col[i * 3] = tmp.r;
      col[i * 3 + 1] = tmp.g;
      col[i * 3 + 2] = tmp.b;
      sz[i] = 0.18 + rng() * 0.34;
    }

    const domeCloud = createGaussianCloud(pos, col, sz, {
      opacity: 0.65,
      additive: true,
      waveAmp: 0.03,
    });
    proceduralGroup.add(domeCloud.points);

    customTick = (time) => {
      domeCloud.material.uniforms.uTime.value = time * 0.6;
      gimbal1.rotation.y = time * 0.32;
      gimbal1.rotation.x = Math.sin(time * 0.25) * 0.4;
      gimbal2.rotation.z = -time * 0.24;
    };
  }

  // Attempt loading custom KIRI Engine .glb model if configured in portals.ts
  tryLoadCustomGLB(modelUrl, modelRoot, proceduralGroup);

  return {
    scene,
    camera,
    modelRoot,
    update(time, _dt, orbitYaw, orbitPitch, dollyOffset) {
      customTick(time);

      // Smooth orbital centerpiece rotation + gentle hover levitation
      modelRoot.rotation.y = time * 0.24 + orbitYaw;
      modelRoot.rotation.x = Math.max(-0.85, Math.min(0.85, orbitPitch));
      modelRoot.position.y = Math.sin(time * 0.9) * 0.08;

      // Continuous World-Labs style forward camera depth breathing + transition dolly
      // Positive dollyOffset pulls closer; negative dollyOffset frames comfortably inside the portal doorway
      const baseZ = 5.4;
      camera.position.x = Math.sin(time * 0.22) * 0.14;
      camera.position.y = 0.18 + Math.cos(time * 0.19) * 0.08;
      camera.position.z = baseZ - dollyOffset * 1.85;
      camera.lookAt(0, 0.02, 0);
    },
    dispose() {
      disposeScene(scene);
    },
  };
}

export interface MediaWorldOptions {
  imageUrl: string;
  videoUrl?: string;
  portalFocusX?: number;
  portalFocusY?: number;
  cropBottomHalf?: boolean;
  moteColor: string;
  seedIndex: number;
}

/**
 * Builds a living 2.5D cinematic Media World for an authentic showcase image or MP4 clip:
 * - Full-bleed aspect-cover high-resolution texture shader (zero stretching on desktop or mobile)
 * - Smart per-portal horizontal focus framing when viewed vertically through the doorway,
 *   smoothly re-centering to full 16:9 composition as the portal opens full-bleed
 * - Optional muted looping HTML5 <video> texture support with instant poster fallback
 * - Subtle floating atmospheric dust motes so the showcase feels spatially alive
 */
export function buildMediaWorld(options: MediaWorldOptions): BuiltWorld {
  const {
    imageUrl,
    videoUrl,
    portalFocusX = 0,
    portalFocusY = 0,
    cropBottomHalf = false,
    moteColor,
    seedIndex,
  } = options;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(44, 1, 0.1, 50);
  camera.position.set(0, 0, 5.0);

  const modelRoot = new THREE.Group();
  scene.add(modelRoot);

  const aspectMultiplier = cropBottomHalf ? 2.0 : 1.0;
  const imgAspect = { value: 16 / 9 };
  const loader = new THREE.TextureLoader();
  const posterTex = loader.load(imageUrl, (loaded) => {
    const img = loaded.image as HTMLImageElement | undefined;
    if (img && img.width && img.height) {
      imgAspect.value = (img.width / img.height) * aspectMultiplier;
      backdropMat.uniforms.uImageAspect.value = imgAspect.value;
    }
    backdropMat.uniforms.uHasTexture.value = 1.0;
  });
  posterTex.colorSpace = THREE.SRGBColorSpace;
  posterTex.minFilter = THREE.LinearFilter;
  posterTex.magFilter = THREE.LinearFilter;

  let videoEl: HTMLVideoElement | null = null;
  let videoTex: THREE.VideoTexture | null = null;

  const fallbackColor = new THREE.Color(moteColor).multiplyScalar(0.14);

  const backdropMat = new THREE.ShaderMaterial({
    depthWrite: false,
    depthTest: false,
    uniforms: {
      uTex: { value: posterTex },
      uHasTexture: { value: 0.0 },
      uViewAspect: { value: 16 / 9 },
      uImageAspect: { value: 16 / 9 },
      uZoom: { value: 1.05 },
      uPan: { value: new THREE.Vector2(0, 0) },
      uCropBottomHalf: { value: cropBottomHalf ? 1.0 : 0.0 },
      uFallback: { value: fallbackColor },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.999, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uTex;
      uniform float uHasTexture;
      uniform float uViewAspect;
      uniform float uImageAspect;
      uniform float uZoom;
      uniform vec2 uPan;
      uniform float uCropBottomHalf;
      uniform vec3 uFallback;
      varying vec2 vUv;

      void main() {
        vec2 uv = vUv - 0.5;
        // Aspect-correct cover fit so real showcases fill both tall doorway and widescreen cleanly
        if (uViewAspect > uImageAspect) {
          uv.y *= uImageAspect / uViewAspect;
        } else {
          uv.x *= uViewAspect / uImageAspect;
        }
        uv = uv / uZoom + 0.5 + uPan;
        uv = clamp(uv, 0.002, 0.998);

        if (uCropBottomHalf > 0.5) {
          uv.y = uv.y * 0.492;
        }

        vec3 imgCol = texture2D(uTex, uv).rgb;
        vec3 col = mix(uFallback, imgCol, uHasTexture);

        // Gentle filmic vignette around outer perimeter
        float vig = 1.0 - dot(vUv - 0.5, vUv - 0.5) * 0.22;
        col *= vig;

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  if (videoUrl) {
    videoEl = document.createElement('video');
    videoEl.src = videoUrl;
    videoEl.muted = true;
    videoEl.loop = true;
    videoEl.playsInline = true;
    videoEl.crossOrigin = 'anonymous';
    videoEl.preload = 'metadata';

    const onVideoReady = () => {
      if (!videoEl || videoEl.videoWidth === 0) return;
      imgAspect.value = (videoEl.videoWidth / Math.max(1, videoEl.videoHeight)) * aspectMultiplier;
      backdropMat.uniforms.uImageAspect.value = imgAspect.value;
      videoTex = new THREE.VideoTexture(videoEl);
      videoTex.colorSpace = THREE.SRGBColorSpace;
      videoTex.minFilter = THREE.LinearFilter;
      videoTex.magFilter = THREE.LinearFilter;
      backdropMat.uniforms.uTex.value = videoTex;
      backdropMat.uniforms.uHasTexture.value = 1.0;
      void videoEl.play().catch(() => {
        // Fallback smoothly to posterTex if autoplay is blocked
      });
    };
    videoEl.addEventListener('loadeddata', onVideoReady, { once: true });
    videoEl.load();
  }

  const backdropQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), backdropMat);
  backdropQuad.frustumCulled = false;
  scene.add(backdropQuad);

  // Subtle spatial dust motes floating in 3D space over the showcase
  const motes = createAmbientMotes(80, 9.5, moteColor, 900 + seedIndex * 17);
  modelRoot.add(motes.points);

  return {
    scene,
    camera,
    modelRoot,
    update(time, _dt, orbitYaw, orbitPitch, dollyOffset) {
      backdropMat.uniforms.uViewAspect.value = camera.aspect || 16 / 9;

      // dollyOffset is -0.35 when peeking through the vertical doorway, and 0.0 when full-bleed
      const doorwayBlend = Math.max(0, Math.min(1, -dollyOffset / 0.35));

      // Gentle living Ken-Burns breathing + subtle zoom during transition
      const breathZoom = 1.04 + Math.sin(time * 0.22 + seedIndex) * 0.018 + Math.max(0, dollyOffset) * 0.09;
      backdropMat.uniforms.uZoom.value = Math.max(1.01, breathZoom);

      // Center on the portal's focal subject when inside the narrow vertical doorway;
      // smoothly recenter to full 16:9 composition as the portal opens full-bleed!
      const focusShiftX = portalFocusX * doorwayBlend;
      const focusShiftY = portalFocusY * doorwayBlend;
      const interactivePanX = Math.max(-0.025, Math.min(0.025, orbitYaw * 0.035));
      const interactivePanY = Math.max(-0.018, Math.min(0.018, -orbitPitch * 0.028));
      backdropMat.uniforms.uPan.value.set(
        focusShiftX + interactivePanX + Math.sin(time * 0.16 + seedIndex) * 0.005,
        focusShiftY + interactivePanY + Math.cos(time * 0.15 + seedIndex) * 0.004
      );

      motes.material.uniforms.uTime.value = time * 0.5;
      modelRoot.position.x = -interactivePanX * 4.0;
      modelRoot.position.y = -interactivePanY * 4.0;
      camera.position.z = 5.0 - dollyOffset * 0.8;
      camera.lookAt(0, 0, 0);
    },
    dispose() {
      if (videoEl) {
        videoEl.pause();
        videoEl.removeAttribute('src');
        videoEl.load();
      }
      videoTex?.dispose();
      posterTex.dispose();
      disposeScene(scene);
    },
  };
}
