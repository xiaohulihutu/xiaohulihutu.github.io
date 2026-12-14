import { useState } from 'react';
import { ArrowUpRight, Check, Copy, X } from 'lucide-react';
import { OWNER, PORTAL_WORLDS } from '../data/portals';

interface AboutSheetProps {
  open: boolean;
  onClose: () => void;
  onJumpToWorld: (index: number) => void;
}

export function AboutSheet({ open, onClose, onJumpToWorld }: AboutSheetProps) {
  const [copied, setCopied] = useState(false);

  if (!open) return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(OWNER.email);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      window.location.href = `mailto:${OWNER.email}`;
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-5 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="About Chris Hu"
      onClick={onClose}
    >
      <div
        className="glass-sheet relative max-h-[86vh] w-full max-w-lg overflow-y-auto rounded-3xl p-7 text-white sm:p-9"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="absolute top-6 right-6 inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-white/12 bg-white/[0.04] text-white/70 transition-colors hover:bg-white/10 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>

        <p className="font-mono text-[10px] tracking-[0.22em] text-white/45 uppercase">
          {OWNER.role}
        </p>
        <h2 className="mt-2 font-serif text-4xl font-normal tracking-tight text-white">
          {OWNER.name}
        </h2>
        <p className="mt-4 text-sm leading-relaxed font-light text-white/75">{OWNER.bio}</p>

        {/* Minimal Portal Index */}
        <div className="mt-7 border-t border-white/10 pt-5">
          <div className="font-mono text-[10px] tracking-[0.22em] text-white/40 uppercase">
            Portals
          </div>
          <div className="mt-3 divide-y divide-white/8">
            {PORTAL_WORLDS.map((w, idx) => (
              <button
                key={w.id}
                type="button"
                onClick={() => {
                  onClose();
                  onJumpToWorld(idx);
                }}
                className="group flex w-full cursor-pointer items-center justify-between py-2.5 text-left transition-colors hover:text-white"
              >
                <div className="flex items-baseline gap-3">
                  <span className="font-mono text-[11px] text-white/35">{w.index}</span>
                  <span className="font-serif text-xl text-white/85 transition-colors group-hover:text-white">
                    {w.title}
                  </span>
                </div>
                <span className="font-mono text-[10px] text-white/40 transition-colors group-hover:text-white/80">
                  Enter &rarr;
                </span>
              </button>
            ))}
          </div>
        </div>

        {/* Contact & Links */}
        <div className="mt-6 flex flex-wrap items-center gap-2 border-t border-white/10 pt-5">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-white/15 bg-white/[0.06] px-3.5 py-2 font-mono text-[11px] text-white/85 transition-colors hover:bg-white/12"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-300" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5 text-white/60" />
                <span>{OWNER.email}</span>
              </>
            )}
          </button>

          {[
            { label: 'X / @ChrisAtKIRI', url: OWNER.links.x },
            { label: 'GitHub', url: OWNER.links.github },
            { label: 'Kiri-Innovation', url: OWNER.links.kiriOrg },
            { label: 'KIRI Engine', url: OWNER.links.kiriApp },
          ].map((item) => (
            <a
              key={item.label}
              href={item.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-full border border-white/10 px-3 py-2 text-xs text-white/70 transition-colors hover:border-white/25 hover:text-white"
            >
              <span>{item.label}</span>
              <ArrowUpRight className="h-3 w-3 opacity-60" />
            </a>
          ))}
        </div>
      </div>
    </div>
  );
}
