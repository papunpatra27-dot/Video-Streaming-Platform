import React, { useState } from 'react';
import { Film } from 'lucide-react';
import { CatalogTitle } from '../types';

interface TitleArtworkProps {
  title: CatalogTitle;
  className?: string;
}

export const TitleArtwork: React.FC<TitleArtworkProps> = ({
  title,
  className = '',
}) => {
  const [imgError, setImgError] = useState(false);

  if (title.imageUrl && !imgError) {
    return (
      <div className={`relative overflow-hidden bg-[#12161F] ${className}`}>
        <img
          src={title.imageUrl}
          alt={title.title}
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          className="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.03]"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#0B0D11]/85 via-[#0B0D11]/20 to-transparent"
        />
      </div>
    );
  }

  // Intentional typographic / architectural editorial visual for titles beyond the 6 image slots
  return (
    <div
      className={`relative overflow-hidden flex flex-col justify-between p-5 select-none ${className}`}
      style={{
        background: `radial-gradient(circle at 85% 18%, ${title.visualTheme.accent}28 0%, transparent 55%), linear-gradient(145deg, ${title.visualTheme.primary} 0%, ${title.visualTheme.secondary} 100%)`,
      }}
    >
      <svg
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 h-full w-full opacity-20"
        viewBox="0 0 400 225"
        preserveAspectRatio="none"
      >
        <line x1="0" y1="64" x2="400" y2="64" stroke="currentColor" strokeWidth="0.6" />
        <line x1="0" y1="164" x2="400" y2="164" stroke="currentColor" strokeWidth="0.6" />
        <line x1="96" y1="0" x2="96" y2="225" stroke="currentColor" strokeWidth="0.6" />
        <circle
          cx="320"
          cy="112"
          r="68"
          fill="none"
          stroke={title.visualTheme.accent}
          strokeWidth="1"
        />
      </svg>

      <div className="relative z-10 flex items-center justify-between text-xs font-mono-tabular text-slate-300/80">
        <span>{title.visualTheme.code}</span>
        <span>{title.maxResolution}</span>
      </div>

      <div className="relative z-10 mt-auto">
        <div className="mb-1.5 flex items-center gap-2 text-slate-300/75">
          <Film className="h-3.5 w-3.5" style={{ color: title.visualTheme.accent }} />
          <span className="text-xs font-medium">{title.category}</span>
        </div>
        <h4 className="font-display text-lg font-semibold leading-snug text-white">
          {title.title}
        </h4>
      </div>
    </div>
  );
};
