# Chris Hu — Spatial Portal Portfolio (`xiaohulihutu.github.io`)

Minimalist Spatial Portal homepage for **Chris Hu** (`Xingye Hu` / `@ChrisAtKIRI`), Co-Founder of [KIRI Engine](https://www.kiriengine.app).

Built with **Three.js (WebGL) + React + TypeScript + Vite + Tailwind CSS**, featuring a dual-render-target GLSL Spatial Portal with World Labs-inspired expanding portal transitions, curated editorial imagery & storytelling (**Media** mode by default), and one-click switching into interactive **3D** mode.

## Local Development

```bash
npm install
npm run dev
```

Build for production:

```bash
npm run build
npm run preview
```

## Updating Portal Images, Copy, or 3D Models

All portal titles, stories, highlights, links, image paths, and optional 3D model paths live in [`src/data/portals.ts`](src/data/portals.ts):

- **Replace portal imagery (Media mode)**: Swap any file in `public/portals/` (`01-mesh3.jpg` .. `05-insta360.jpg`) or update `imageUrl` in `src/data/portals.ts`.
- **Switch default mode back to 3D**: Change `DEFAULT_CONTENT_MODE` in `src/data/portals.ts` from `'media'` to `'3d'`.
- **Load real KIRI Engine `.glb` scans (3D mode)**: Drop `.glb` files into `public/models/` and set `modelUrl: '/models/my-scan.glb'` on any portal entry.

## GitHub Pages Deployment

Push to `main` and select **GitHub Actions** under **Repository Settings → Pages → Build and deployment → Source** to activate [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml).
