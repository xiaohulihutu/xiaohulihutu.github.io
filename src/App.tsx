import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, ArrowUpRight, DoorOpen } from 'lucide-react';
import { AboutSheet } from './components/AboutSheet';
import { OWNER, PORTAL_WORLDS } from './data/portals';
import { PortalEngine, type PortalViewState } from './three/PortalEngine';

export default function App() {
  const stageRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<PortalEngine | null>(null);
  const wheelLockRef = useRef(0);

  const [viewState, setViewState] = useState<PortalViewState>('portal');
  const [activeIndex, setActiveIndex] = useState(0);
  const [isTransitioning, setIsTransitioning] = useState(false);
  const [hoveringDoor, setHoveringDoor] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const aboutOpenRef = useRef(false);

  useEffect(() => {
    aboutOpenRef.current = aboutOpen;
  }, [aboutOpen]);

  useEffect(() => {
    const container = stageRef.current;
    if (!container) return;

    const engine = new PortalEngine(container, {
      onStateChange: (nextView, nextIdx, transitioning) => {
        setViewState(nextView);
        setActiveIndex(nextIdx);
        setIsTransitioning(transitioning);
      },
    });
    engineRef.current = engine;

    const dom = engine.getDomElement();
    let isDragging = false;
    let movedDist = 0;
    let lastX = 0;
    let lastY = 0;

    const onPointerDown = (e: PointerEvent) => {
      isDragging = true;
      movedDist = 0;
      lastX = e.clientX;
      lastY = e.clientY;
      dom.setPointerCapture(e.pointerId);
    };

    const onPointerMove = (e: PointerEvent) => {
      const rect = dom.getBoundingClientRect();
      const nx = ((e.clientX - rect.left) / Math.max(rect.width, 1) - 0.5) * 2;
      const ny = ((e.clientY - rect.top) / Math.max(rect.height, 1) - 0.5) * 2;
      engine.setPointerNormalized(nx, ny);
      setHoveringDoor(engine.isPointInsidePortal(e.clientX, e.clientY));

      if (!isDragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      movedDist += Math.hypot(dx, dy);
      lastX = e.clientX;
      lastY = e.clientY;
      engine.addOrbitDelta(dx * 0.0085, dy * 0.0065);
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!isDragging) return;
      isDragging = false;
      try {
        dom.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer already released
      }

      if (movedDist < 7 && engine.isPointInsidePortal(e.clientX, e.clientY)) {
        engine.enterPortal();
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (aboutOpenRef.current) return;
      const now = performance.now();
      if (now - wheelLockRef.current < 950) return;
      if (Math.abs(e.deltaY) < 22) return;

      wheelLockRef.current = now;
      if (e.deltaY > 0) {
        if (engine.getViewState() === 'portal') {
          engine.enterPortal();
        } else {
          engine.nextWorld();
        }
      } else {
        if (engine.getViewState() === 'inside') {
          if (engine.getActiveIndex() === 0) {
            engine.exitToPortal();
          } else {
            engine.prevWorld();
          }
        }
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (aboutOpenRef.current) {
          setAboutOpen(false);
        } else {
          engine.exitToPortal();
        }
        return;
      }
      if (aboutOpenRef.current) return;

      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        if (engine.getViewState() === 'portal') {
          engine.enterPortal();
        } else {
          engine.nextWorld();
        }
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        engine.nextWorld();
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        engine.prevWorld();
      }
    };

    const resizeObserver = new ResizeObserver(() => engine.resize());
    resizeObserver.observe(container);

    dom.addEventListener('pointerdown', onPointerDown);
    dom.addEventListener('pointermove', onPointerMove);
    dom.addEventListener('pointerup', onPointerUp);
    dom.addEventListener('pointercancel', onPointerUp);
    window.addEventListener('wheel', onWheel, { passive: true });
    window.addEventListener('keydown', onKeyDown);

    return () => {
      resizeObserver.disconnect();
      dom.removeEventListener('pointerdown', onPointerDown);
      dom.removeEventListener('pointermove', onPointerMove);
      dom.removeEventListener('pointerup', onPointerUp);
      dom.removeEventListener('pointercancel', onPointerUp);
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('keydown', onKeyDown);
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const currentWorld = PORTAL_WORLDS[activeIndex] ?? PORTAL_WORLDS[0];

  const handleEnterPortal = () => engineRef.current?.enterPortal();
  const handleExitToPortal = () => engineRef.current?.exitToPortal();
  const handleSelectWorld = (idx: number) => engineRef.current?.selectWorld(idx);
  const handleJumpAndEnter = (idx: number) => {
    const engine = engineRef.current;
    if (!engine) return;
    if (engine.getViewState() === 'portal') {
      engine.enterPortal(idx);
    } else {
      engine.selectWorld(idx);
    }
  };

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-[#0E1015] select-none">
      {/* Full-Viewport Dual-World WebGL Spatial Portal Canvas */}
      <div
        ref={stageRef}
        className={`absolute inset-0 h-full w-full ${
          viewState === 'portal' && hoveringDoor ? 'cursor-pointer' : 'cursor-default'
        }`}
      />

      {/* Soft cinematic editorial scrim when inside a portal so photography & typography harmonize */}
      <div
        aria-hidden="true"
        className={`pointer-events-none fixed inset-0 z-10 transition-opacity duration-700 ${
          viewState === 'inside' && !isTransitioning ? 'opacity-100' : 'opacity-0'
        }`}
        style={{
          background:
            'linear-gradient(to top, rgba(8, 10, 14, 0.88) 0%, rgba(8, 10, 14, 0.44) 36%, rgba(8, 10, 14, 0.06) 66%, rgba(8, 10, 14, 0.56) 100%)',
        }}
      />

      {/* Whisper-Minimal Floating Top Bar */}
      <header className="pointer-events-none fixed inset-x-0 top-0 z-30 flex items-center justify-between px-6 py-6 sm:px-10 sm:py-8">
        <button
          type="button"
          onClick={handleExitToPortal}
          className="pointer-events-auto group flex cursor-pointer items-baseline gap-3 text-left drop-shadow-[0_2px_16px_rgba(0,0,0,0.55)] focus:outline-none"
        >
          <span className="font-serif text-2xl tracking-tight text-white/95 transition-opacity group-hover:opacity-100 sm:text-[28px]">
            {OWNER.name}
          </span>
          <span className="hidden font-mono text-[10px] tracking-[0.2em] text-white/60 uppercase sm:inline">
            KIRI Engine
          </span>
        </button>

        <nav
          aria-label="Links"
          className="pointer-events-auto flex items-center gap-5 text-xs font-light tracking-wide text-white/75 drop-shadow-[0_2px_12px_rgba(0,0,0,0.6)] sm:gap-7"
        >
          <button
            type="button"
            onClick={() => setAboutOpen(true)}
            className="cursor-pointer transition-colors hover:text-white"
          >
            About
          </button>
          <a
            href={OWNER.links.x}
            target="_blank"
            rel="noopener noreferrer"
            className="transition-colors hover:text-white"
          >
            X
          </a>
          <a
            href={OWNER.links.github}
            target="_blank"
            rel="noopener noreferrer"
            className="hidden transition-colors hover:text-white sm:inline"
          >
            GitHub
          </a>
          <a
            href={`mailto:${OWNER.email}`}
            className="hidden transition-colors hover:text-white md:inline"
          >
            Email
          </a>
        </nav>
      </header>

      {/* THRESHOLD STATE OVERLAY: Positioned cleanly below the glowing doorway */}
      <div
        className={`pointer-events-none fixed inset-x-0 bottom-5 z-20 flex flex-col items-center gap-2.5 px-6 transition-all duration-500 sm:bottom-6 ${
          viewState === 'portal' && !isTransitioning
            ? 'translate-y-0 opacity-100'
            : 'translate-y-3 opacity-0'
        }`}
      >
        <div className="text-center drop-shadow-[0_2px_18px_rgba(0,0,0,0.85)]">
          <div className="font-mono text-[10px] tracking-[0.26em] text-white/55 uppercase">
            {currentWorld.index} / 0{PORTAL_WORLDS.length}
          </div>
          <h1 className="mt-0.5 font-serif text-2xl font-normal tracking-tight text-white/95 sm:text-[32px]">
            {currentWorld.title}
          </h1>
        </div>

        <div className="pointer-events-auto flex items-center gap-3">
          <button
            type="button"
            onClick={handleEnterPortal}
            className="glass-whisper inline-flex cursor-pointer items-center gap-2 rounded-full px-5 py-1.5 text-xs font-normal tracking-wide whitespace-nowrap text-white/95 transition-all hover:bg-white/18"
          >
            <span>Enter Portal</span>
            <ArrowRight className="h-3.5 w-3.5 opacity-80" />
          </button>
        </div>

        <div
          className="pointer-events-auto flex items-center gap-2.5 pt-0.5"
          role="tablist"
          aria-label="Preview worlds inside portal"
        >
          {PORTAL_WORLDS.map((w, idx) => {
            const active = idx === activeIndex;
            return (
              <button
                key={w.id}
                type="button"
                role="tab"
                aria-selected={active}
                aria-label={`${w.index} ${w.title}`}
                onClick={() => handleSelectWorld(idx)}
                className={`h-1.5 cursor-pointer rounded-full transition-all duration-300 ${
                  active
                    ? 'w-7 bg-white shadow-[0_0_12px_rgba(255,255,255,0.85)]'
                    : 'w-1.5 bg-white/35 hover:bg-white/70'
                }`}
              />
            );
          })}
        </div>
      </div>

      {/* INSIDE PORTAL OVERLAY: Editorial Imagery + Refined Story + World Labs Portal Switcher */}
      <div
        className={`pointer-events-none fixed inset-x-0 bottom-0 z-20 flex flex-col justify-between gap-6 px-6 pb-7 transition-all duration-500 sm:px-10 sm:pb-10 lg:flex-row lg:items-end ${
          viewState === 'inside' && !isTransitioning
            ? 'translate-y-0 opacity-100'
            : 'translate-y-4 opacity-0'
        }`}
      >
        {/* Bottom-Left Editorial Exhibition Copy */}
        <div className="pointer-events-auto max-w-xl drop-shadow-[0_2px_20px_rgba(0,0,0,0.75)]">
          <div className="font-mono text-[10px] tracking-[0.22em] text-white/60 uppercase">
            {currentWorld.index} / 0{PORTAL_WORLDS.length} · {currentWorld.tag}
          </div>

          <h2 className="mt-1.5 font-serif text-4xl leading-[1.02] font-normal tracking-tight text-white sm:text-[52px]">
            {currentWorld.title}
          </h2>

          <p className="mt-3 max-w-lg text-sm leading-relaxed font-light text-white/82 sm:text-[15px]">
            {currentWorld.story}
          </p>

          {/* Quiet Metadata Highlights */}
          <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 font-mono text-[11px] text-white/60">
            {currentWorld.highlights.map((hl, idx) => (
              <span key={hl} className="inline-flex items-center gap-4">
                <span>{hl}</span>
                {idx < currentWorld.highlights.length - 1 && (
                  <span className="text-white/25">/</span>
                )}
              </span>
            ))}
          </div>

          {/* Clean Outbound Links */}
          <div className="mt-5 flex flex-wrap items-center gap-5">
            {currentWorld.links.map((link) => (
              <a
                key={link.url}
                href={link.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs font-normal tracking-wide text-white/90 underline decoration-white/35 underline-offset-4 transition-colors hover:text-white hover:decoration-white"
              >
                <span>{link.label}</span>
                <ArrowUpRight className="h-3.5 w-3.5 opacity-80" />
              </a>
            ))}
          </div>
        </div>

        {/* Bottom-Right Minimal Spatial Controls */}
        <div className="pointer-events-auto flex items-center justify-between gap-3 lg:justify-end">
          <div className="mr-2 hidden items-center gap-2 md:flex">
            {PORTAL_WORLDS.map((w, idx) => (
              <button
                key={w.id}
                type="button"
                aria-label={`Open portal to ${w.title}`}
                onClick={() => handleSelectWorld(idx)}
                className={`h-1 cursor-pointer rounded-full transition-all duration-300 ${
                  idx === activeIndex ? 'w-6 bg-white' : 'w-2 bg-white/30 hover:bg-white/65'
                }`}
              />
            ))}
          </div>

          <button
            type="button"
            onClick={handleExitToPortal}
            className="glass-whisper inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3.5 py-2 text-xs whitespace-nowrap text-white/85 transition-all hover:bg-white/16 hover:text-white"
          >
            <DoorOpen className="h-3.5 w-3.5 shrink-0 opacity-80" />
            <span>Doorway</span>
          </button>

          <div className="glass-whisper inline-flex shrink-0 items-center rounded-full p-1">
            <button
              type="button"
              aria-label="Previous portal"
              onClick={() => engineRef.current?.prevWorld()}
              className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-white/75 transition-colors hover:bg-white/15 hover:text-white"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              aria-label="Next portal"
              onClick={() => engineRef.current?.nextWorld()}
              className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs whitespace-nowrap text-white/90 transition-colors hover:bg-white/15 hover:text-white"
            >
              <span>Next Portal</span>
              <ArrowRight className="h-3.5 w-3.5 shrink-0" />
            </button>
          </div>
        </div>
      </div>

      {/* Subtle Interaction Hint */}
      <div
        className={`pointer-events-none fixed top-20 left-1/2 z-20 -translate-x-1/2 font-mono text-[10px] tracking-[0.24em] text-white/45 uppercase transition-opacity duration-700 ${
          viewState === 'inside' && !isTransitioning ? 'opacity-100' : 'opacity-0'
        }`}
      >
        Scroll for Next Portal
      </div>

      {/* Optional Minimal About & Contact Glass Sheet */}
      <AboutSheet
        open={aboutOpen}
        onClose={() => setAboutOpen(false)}
        onJumpToWorld={handleJumpAndEnter}
      />
    </div>
  );
}
