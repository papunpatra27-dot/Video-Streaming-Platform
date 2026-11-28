import React, { useEffect, useRef, useState } from 'react';
import {
  Maximize2,
  Minimize2,
  Pause,
  Play,
  SlidersHorizontal,
  Subtitles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { ActiveStreamSession, CatalogTitle, PlanTier } from '../types';
import { api } from '../utils/api';

interface CinemaCanvasPlayerProps {
  title: CatalogTitle;
  session: ActiveStreamSession;
  token: string;
  planId: PlanTier;
  compact?: boolean;
  onClose: () => void;
  onQualityChange?: (quality: string) => void;
}

const QUALITY_OPTIONS = ['Auto', '4K 2160p', '1080p', '720p', '480p'];

export const CinemaCanvasPlayer: React.FC<CinemaCanvasPlayerProps> = ({
  title,
  session,
  token,
  planId,
  compact = false,
  onClose,
  onQualityChange,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const bgImgRef = useRef<HTMLImageElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const gainRef = useRef<GainNode | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [isPlaying, setIsPlaying] = useState(true);
  const [isMuted, setIsMuted] = useState(true);
  const [showSubtitles, setShowSubtitles] = useState(true);
  const [showSettings, setShowSettings] = useState(false);
  const [quality, setQuality] = useState(session.quality || 'Auto');
  const [speed, setSpeed] = useState<1 | 1.25 | 1.5>(1);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const totalSimDuration = Math.max(180, title.durationMin * 3);

  // Load backdrop still into offscreen image for Ken Burns rendering
  useEffect(() => {
    if (!title.imageUrl) {
      bgImgRef.current = null;
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = title.imageUrl;
    img.onload = () => {
      bgImgRef.current = img;
    };
    img.onerror = () => {
      bgImgRef.current = null;
    };
  }, [title.imageUrl]);

  // Periodic heartbeat to keep concurrent Redis stream slot alive
  useEffect(() => {
    const id = window.setInterval(() => {
      api.heartbeatStream(token, session.sessionId, quality).catch(() => {
        // Ignore transient network hiccup
      });
    }, 12000);
    return () => window.clearInterval(id);
  }, [token, session.sessionId, quality]);

  // Playback clock
  useEffect(() => {
    if (!isPlaying) return;
    const id = window.setInterval(() => {
      setElapsedSec((prev) => (prev + speed >= totalSimDuration ? 0 : prev + speed));
    }, 1000);
    return () => window.clearInterval(id);
  }, [isPlaying, speed, totalSimDuration]);

  // Optional gentle ambient WebAudio drone synced to play/mute
  useEffect(() => {
    if (isMuted || !isPlaying) {
      if (gainRef.current && audioCtxRef.current) {
        gainRef.current.gain.setTargetAtTime(0, audioCtxRef.current.currentTime, 0.08);
      }
      return;
    }
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!audioCtxRef.current) {
        const ctx = new AudioCtx();
        const master = ctx.createGain();
        master.gain.value = 0;
        master.connect(ctx.destination);

        const osc1 = ctx.createOscillator();
        const osc2 = ctx.createOscillator();
        const filter = ctx.createBiquadFilter();
        osc1.type = 'sine';
        osc2.type = 'triangle';
        osc1.frequency.value = title.category === 'Finance & Markets' ? 110 : 98;
        osc2.frequency.value = title.category === 'Finance & Markets' ? 164.81 : 146.83;
        filter.type = 'lowpass';
        filter.frequency.value = 340;

        osc1.connect(filter);
        osc2.connect(filter);
        filter.connect(master);
        osc1.start();
        osc2.start();

        audioCtxRef.current = ctx;
        gainRef.current = master;
      }
      if (audioCtxRef.current.state === 'suspended') {
        audioCtxRef.current.resume().catch(() => {});
      }
      if (gainRef.current) {
        gainRef.current.gain.setTargetAtTime(0.055, audioCtxRef.current.currentTime, 0.2);
      }
    } catch {
      // AudioContext unavailable
    }
  }, [isMuted, isPlaying, title.category]);

  useEffect(() => {
    return () => {
      if (audioCtxRef.current) {
        audioCtxRef.current.close().catch(() => {});
      }
    };
  }, []);

  // 60fps Canvas Cinema Renderer
  useEffect(() => {
    let rafId = 0;
    let frameTick = 0;

    const render = () => {
      frameTick += isPlaying ? 0.016 * speed : 0.002;
      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const w = canvas.width;
          const h = canvas.height;

          ctx.fillStyle = title.visualTheme.primary;
          ctx.fillRect(0, 0, w, h);

          // Draw backdrop photography with gentle anamorphic pan/zoom
          if (bgImgRef.current) {
            const img = bgImgRef.current;
            const zoom = 1.04 + Math.sin(frameTick * 0.25) * 0.04;
            const panX = Math.cos(frameTick * 0.18) * (w * 0.018);
            const panY = Math.sin(frameTick * 0.14) * (h * 0.012);
            const drawW = w * zoom;
            const drawH = h * zoom;
            ctx.save();
            ctx.globalAlpha = 0.88;
            ctx.drawImage(
              img,
              (w - drawW) / 2 + panX,
              (h - drawH) / 2 + panY,
              drawW,
              drawH
            );
            ctx.restore();
          } else {
            // Procedural geometric wave motion for non-photo originals
            const grad = ctx.createLinearGradient(0, 0, w, h);
            grad.addColorStop(0, title.visualTheme.primary);
            grad.addColorStop(1, title.visualTheme.secondary);
            ctx.fillStyle = grad;
            ctx.fillRect(0, 0, w, h);

            ctx.save();
            ctx.strokeStyle = title.visualTheme.accent;
            ctx.globalAlpha = 0.22;
            ctx.lineWidth = 1.5;
            for (let i = 0; i < 6; i++) {
              ctx.beginPath();
              for (let x = 0; x <= w; x += 24) {
                const y =
                  h * 0.52 +
                  Math.sin(x * 0.008 + frameTick * (0.8 + i * 0.12) + i) * (24 + i * 8);
                if (x === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
              }
              ctx.stroke();
            }
            ctx.restore();
          }

          // Cinematic vignette scrim
          const vig = ctx.createRadialGradient(w / 2, h / 2, w * 0.2, w / 2, h / 2, w * 0.72);
          vig.addColorStop(0, 'rgba(11, 13, 17, 0.08)');
          vig.addColorStop(1, 'rgba(11, 13, 17, 0.78)');
          ctx.fillStyle = vig;
          ctx.fillRect(0, 0, w, h);

          // Category-specific live broadcast telemetry (Finance / Sports)
          if (title.category === 'Finance & Markets' || title.category === 'Live Sports') {
            ctx.save();
            ctx.fillStyle = 'rgba(11, 13, 17, 0.65)';
            ctx.fillRect(24, 24, 260, 44);
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
            ctx.strokeRect(24, 24, 260, 44);
            ctx.fillStyle = title.visualTheme.accent;
            ctx.font = '600 11px "JetBrains Mono", monospace';
            ctx.fillText(
              title.isLive ? 'LIVE FEED · 60 FPS ADAPTIVE' : 'MARKET TELEMETRY OVERLAY',
              36,
              43
            );
            ctx.fillStyle = '#E2E8F0';
            ctx.font = '500 11px "JetBrains Mono", monospace';
            const metricVal =
              title.category === 'Finance & Markets'
                ? `US10Y ${(4.18 + Math.sin(frameTick * 0.6) * 0.03).toFixed(2)}% · DXY ${(104.2 + Math.cos(frameTick * 0.4) * 0.12).toFixed(2)}`
                : `PACE ${(1.08 + Math.sin(frameTick) * 0.04).toFixed(2)}s · CAM 01`;
            ctx.fillText(metricVal, 36, 59);
            ctx.restore();
          }

          // Subtitle band if enabled
          if (showSubtitles) {
            const activeChapter =
              [...title.chapters]
                .reverse()
                .find((c) => elapsedSec >= c.timeSec) || title.chapters[0];
            const caption = `${activeChapter.label} — ${title.synopsis.slice(0, 92)}...`;
            ctx.save();
            ctx.font = compact
              ? '500 13px "Plus Jakarta Sans", sans-serif'
              : '500 16px "Plus Jakarta Sans", sans-serif';
            const metrics = ctx.measureText(caption);
            const boxW = Math.min(w - 48, metrics.width + 32);
            const boxX = (w - boxW) / 2;
            const boxY = h - (compact ? 58 : 74);
            ctx.fillStyle = 'rgba(11, 13, 17, 0.78)';
            ctx.fillRect(boxX, boxY, boxW, 34);
            ctx.fillStyle = '#F8FAFC';
            ctx.textAlign = 'center';
            ctx.fillText(caption, w / 2, boxY + 22, boxW - 20);
            ctx.restore();
          }
        }
      }
      rafId = window.requestAnimationFrame(render);
    };

    rafId = window.requestAnimationFrame(render);
    return () => window.cancelAnimationFrame(rafId);
  }, [isPlaying, speed, showSubtitles, title, elapsedSec, compact]);

  const formatTime = (sec: number) => {
    const s = Math.floor(sec);
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  };

  const handleQualitySelect = (q: string) => {
    setQuality(q);
    setShowSettings(false);
    onQualityChange?.(q);
  };

  const toggleFullscreen = () => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      containerRef.current.requestFullscreen().then(() => setIsFullscreen(true)).catch(() => {});
    } else {
      document.exitFullscreen().then(() => setIsFullscreen(false)).catch(() => {});
    }
  };

  const isQualityAllowed = (q: string) => {
    if (q === '4K 2160p') return planId === 'premier';
    if (q === '1080p') return planId === 'plus' || planId === 'premier';
    return true;
  };

  const bitrateDisplay =
    quality === '4K 2160p'
      ? '18.4 Mbps'
      : quality === '1080p'
        ? '8.2 Mbps'
        : quality === '720p'
          ? '3.8 Mbps'
          : quality === '480p'
            ? '1.6 Mbps'
            : `${session.bitrateMbps.toFixed(1)} Mbps ABR`;

  return (
    <div
      ref={containerRef}
      className="relative flex flex-col overflow-hidden rounded-lg border border-slate-800 bg-[#0B0D11]"
    >
      {/* Top Player Bar */}
      <div className="flex items-center justify-between gap-4 border-b border-slate-800/80 bg-[#10131A] px-4 py-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <span className="truncate font-medium text-slate-200">{title.title}</span>
            <span aria-hidden="true">·</span>
            <span className="whitespace-nowrap font-mono-tabular">{quality}</span>
            <span aria-hidden="true">·</span>
            <span className="whitespace-nowrap font-mono-tabular">{bitrateDisplay}</span>
          </div>
          {!compact && (
            <p className="truncate text-xs text-slate-500">
              Profile: {session.profileName} · {session.deviceLabel}
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close stream"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-slate-400 hover:bg-slate-800 hover:text-white transition-colors"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Video Canvas Viewport */}
      <div className="relative aspect-video w-full bg-black">
        <canvas
          ref={canvasRef}
          width={960}
          height={540}
          className="h-full w-full object-cover"
        />

        {showSettings && (
          <div className="absolute bottom-3 right-3 z-20 w-56 rounded-lg border border-slate-700 bg-[#12161F]/95 p-3 shadow-xl backdrop-blur-sm">
            <div className="mb-2 text-xs font-semibold text-slate-300">
              Adaptive Stream Quality
            </div>
            <div className="space-y-1">
              {QUALITY_OPTIONS.map((opt) => {
                const allowed = isQualityAllowed(opt);
                return (
                  <button
                    key={opt}
                    type="button"
                    disabled={!allowed}
                    onClick={() => handleQualitySelect(opt)}
                    className={`flex w-full items-center justify-between rounded px-2.5 py-1.5 text-xs transition-colors ${
                      quality === opt
                        ? 'bg-amber-500 text-slate-950 font-semibold'
                        : allowed
                          ? 'text-slate-200 hover:bg-slate-800'
                          : 'text-slate-500 cursor-not-allowed'
                    }`}
                  >
                    <span>{opt}</span>
                    {!allowed && <span className="text-[11px]">Upgrade</span>}
                  </button>
                );
              })}
            </div>
            <div className="mt-3 border-t border-slate-800 pt-2.5">
              <div className="mb-1.5 text-xs font-semibold text-slate-300">
                Playback Speed
              </div>
              <div className="flex gap-1">
                {([1, 1.25, 1.5] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setSpeed(r)}
                    className={`flex-1 rounded px-2 py-1 text-xs font-mono-tabular ${
                      speed === r
                        ? 'bg-slate-100 text-slate-950 font-semibold'
                        : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                    }`}
                  >
                    {r}x
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Controls & Chapter Bar */}
      <div className="space-y-2.5 bg-[#10131A] px-4 py-3">
        <div className="flex items-center gap-3">
          <span className="w-11 text-xs font-mono-tabular text-slate-400">
            {formatTime(elapsedSec)}
          </span>
          <input
            type="range"
            min={0}
            max={totalSimDuration}
            value={elapsedSec}
            onChange={(e) => setElapsedSec(Number(e.target.value))}
            aria-label="Seek timeline"
            className="h-1.5 flex-1 cursor-pointer accent-amber-500"
          />
          <span className="w-11 text-right text-xs font-mono-tabular text-slate-400">
            {formatTime(totalSimDuration)}
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setIsPlaying((p) => !p)}
              className="inline-flex items-center gap-1.5 rounded-md bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-white transition-colors whitespace-nowrap shrink-0"
            >
              {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              <span>{isPlaying ? 'Pause' : 'Play'}</span>
            </button>

            <button
              type="button"
              onClick={() => setIsMuted((m) => !m)}
              aria-label={isMuted ? 'Unmute audio' : 'Mute audio'}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-slate-700 text-slate-300 hover:bg-slate-800 hover:text-white transition-colors"
            >
              {isMuted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
            </button>

            <button
              type="button"
              onClick={() => setShowSubtitles((s) => !s)}
              aria-label="Toggle subtitles"
              className={`inline-flex h-8 items-center gap-1 rounded-md border px-2.5 text-xs transition-colors whitespace-nowrap shrink-0 ${
                showSubtitles
                  ? 'border-amber-500/60 bg-amber-500/15 text-amber-200'
                  : 'border-slate-700 text-slate-400 hover:bg-slate-800'
              }`}
            >
              <Subtitles className="h-3.5 w-3.5" />
              <span>CC</span>
            </button>
          </div>

          {!compact && (
            <div className="hidden lg:flex items-center gap-1.5 overflow-x-auto">
              {title.chapters.map((ch) => (
                <button
                  key={ch.label}
                  type="button"
                  onClick={() => setElapsedSec(ch.timeSec)}
                  className="rounded border border-slate-800 bg-slate-900/70 px-2.5 py-1 text-xs text-slate-300 hover:border-slate-600 hover:text-white transition-colors whitespace-nowrap shrink-0"
                >
                  {ch.label}
                </button>
              ))}
            </div>
          )}

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowSettings((s) => !s)}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-700 px-2.5 text-xs text-slate-300 hover:bg-slate-800 hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>Quality</span>
            </button>
            {!compact && (
              <button
                type="button"
                onClick={toggleFullscreen}
                aria-label="Toggle fullscreen"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-slate-700 text-slate-300 hover:bg-slate-800 hover:text-white transition-colors"
              >
                {isFullscreen ? (
                  <Minimize2 className="h-3.5 w-3.5" />
                ) : (
                  <Maximize2 className="h-3.5 w-3.5" />
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
