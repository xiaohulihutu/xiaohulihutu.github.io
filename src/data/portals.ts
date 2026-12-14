export type WorldKind =
  | 'mesh3'
  | 'blender'
  | 'afterEffects'
  | 'tokenBrush'
  | 'insta360';

export type PortalContentMode = 'media' | '3d';

export interface PortalLink {
  label: string;
  url: string;
}

export interface PortalWorld {
  id: WorldKind;
  index: string;
  title: string;
  subtitle: string;
  story: string;
  tag: string;
  highlights: string[];
  /** Authentic showcase image inside `public/portals/` (used in Media mode & as video poster) */
  imageUrl: string;
  /** Optional looping MP4 showcase clip inside `public/portals/` (auto-plays muted inside the portal) */
  videoUrl?: string;
  /** Horizontal focal offset (-0.25..0.25) when framed vertically inside the resting Spatial Doorway */
  portalFocusX?: number;
  /** Vertical focal offset (-0.25..0.25) when framed inside the resting Spatial Doorway */
  portalFocusY?: number;
  /** Optional crop to bottom half of a top/bottom stacked comparison video/image */
  cropBottomHalf?: boolean;
  /** Subtle ambient dust tint matching the portal scene */
  moteColor: string;
  /**
   * Optional path to a real .glb / .gltf 3D scan exported from KIRI Engine
   * (e.g. '/models/my-scan.glb') used when switching to 3D mode.
   */
  modelUrl?: string;
  links: PortalLink[];
}

export const DEFAULT_CONTENT_MODE: PortalContentMode = 'media';

export const OWNER = {
  name: 'Chris Hu',
  academicName: 'Xingye Hu',
  role: 'Co-Founder, KIRI Engine',
  email: 'chris.h@kiri-innov.com',
  bio: 'Co-founder of KIRI Engine (KIRI Innovations). Building smartphone 3D scanning, 3D Gaussian Splatting pipelines, and free open-source tools for 2M+ creators worldwide. Tech builder, gamer, and Spurs fan.',
  links: {
    x: 'https://x.com/ChrisAtKIRI',
    github: 'https://github.com/xiaohulihutu',
    kiriOrg: 'https://github.com/Kiri-Innovation',
    kiriApp: 'https://www.kiriengine.app',
  },
};

export const PORTAL_WORLDS: PortalWorld[] = [
  {
    id: 'mesh3',
    index: '01',
    title: '3DGS to Mesh 3.0',
    subtitle: 'Gaussian splats reconstructed into production geometry.',
    story:
      'KIRI Engine’s next-generation pipeline turning unstructured 3D Gaussian Splats into clean, exportable polygon meshes. Inspired by Geometry-Grounded Gaussian Splatting (CVPR 2026), it delivers sharp surface detail even on challenging phone captures.',
    tag: 'KIRI Engine · Reconstruction',
    highlights: ['38.5K Views on X', 'GGGS Inspired', 'Blender · UE5 · ZBrush Ready'],
    imageUrl: '/portals/01-mesh3.png',
    portalFocusX: -0.05,
    moteColor: '#f7ecc8',
    links: [
      { label: 'Interactive Showcase', url: 'https://kiri-innovation.github.io/3DGStoMesh3/' },
      { label: 'Original X Post', url: 'https://x.com/ChrisAtKIRI/status/2042539978341900682' },
      { label: 'GGGS Paper', url: 'https://arxiv.org/abs/2601.17835' },
    ],
  },
  {
    id: 'blender',
    index: '02',
    title: '3DGS Render · Blender',
    subtitle: 'Open-source native 3DGS workflow inside Blender.',
    story:
      'Created and open-sourced by KIRI Engine so artists can import, crop, light, animate, and composite .ply Gaussian Splats natively alongside meshes inside Blender—with Eevee shadow proxies, rigging, and community-led momentum.',
    tag: 'Open Source · GPL-2.0',
    highlights: ['1.2K+ GitHub Stars', 'Native .PLY & Proxy Rigging', '100% Free Forever'],
    imageUrl: '/portals/02-blender.png',
    portalFocusX: 0.21,
    moteColor: '#bae6fd',
    links: [
      {
        label: 'GitHub Repository',
        url: 'https://github.com/Kiri-Innovation/3dgs-render-blender-addon',
      },
      { label: 'Kiri-Innovation Org', url: 'https://github.com/Kiri-Innovation' },
    ],
  },
  {
    id: 'afterEffects',
    index: '03',
    title: 'After Effects 3DGS',
    subtitle: 'MIT open-source C++ & GPU Gaussian Splatting plugin.',
    story:
      'While existing After Effects Gaussian Splatting tools remained behind paywalls, we built our own internal C++, GLSL, and Metal plugin at KIRI Engine and released it free under MIT—integrating native AE 3D cameras, DoF, color, and displacement.',
    tag: 'Open Source · MIT License',
    highlights: ['C++ · GLSL · Metal', 'Native AE 3D Camera', 'Free Open-Source VFX'],
    imageUrl: '/portals/03-after-effects.jpg',
    portalFocusX: -0.19,
    portalFocusY: 0.08,
    moteColor: '#7dd3fc',
    links: [
      {
        label: 'GitHub Repository',
        url: 'https://github.com/Kiri-Innovation/Gaussian-Splatting-plugin-by-KIRI-Engine',
      },
      { label: 'Release Post on X', url: 'https://x.com/ChrisAtKIRI/status/2082761829919678822' },
    ],
  },
  {
    id: 'tokenBrush',
    index: '04',
    title: 'TokenBrush',
    subtitle: 'Feed-forward 3D Gaussian avatar stylization via token modulation.',
    story:
      'Co-authored with researchers from UTokyo, Shanghai AI Lab, NII, and SJTU. TokenBrush redraws photorealistic 3D Gaussian avatars into anime, ink wash, oil painting, or claymation in a single forward pass—preserving identity with zero per-scene optimization.',
    tag: 'Research · arXiv:2612.13194',
    highlights: ['~0.71s Per Style', '2,200+ View-Consistent Pairs', 'Style Mixing & Region Control'],
    imageUrl: '/portals/04-tokenbrush.jpg',
    videoUrl: '/portals/04-tokenbrush.mp4',
    cropBottomHalf: true,
    portalFocusX: -0.08,
    portalFocusY: 0.0,
    moteColor: '#fde68a',
    links: [
      { label: 'Project Page', url: 'https://visionary-laboratory.github.io/TokenBrush/' },
      { label: 'arXiv Paper', url: 'https://arxiv.org/abs/2612.13194' },
      { label: 'GitHub Code', url: 'https://github.com/Visionary-Laboratory/TokenBrush' },
    ],
  },
  {
    id: 'insta360',
    index: '05',
    title: 'Insta360 Spatial Capture',
    subtitle: '360° cameras powered by KIRI Engine cloud 3DGS.',
    story:
      'Partnered with Insta360 to power Spatial Capture across their X4, X5, and X6 360° cameras with KIRI Engine’s cloud 3D Gaussian Splatting reconstruction—turning everyday 360° video into explorable spatial memories for millions of creators.',
    tag: 'Partnership · 2M+ Creators',
    highlights: ['Insta360 X4 / X5 / X6', 'Cloud 3DGS Pipeline', '2M+ KIRI Engine Creators'],
    imageUrl: '/portals/05-insta360.jpg',
    portalFocusX: -0.02,
    moteColor: '#e0f2fe',
    links: [
      { label: 'Launch KIRI Engine', url: 'https://www.kiriengine.app' },
      { label: 'Partnership Post', url: 'https://x.com/ChrisAtKIRI/status/2105625633938391431' },
    ],
  },
];
