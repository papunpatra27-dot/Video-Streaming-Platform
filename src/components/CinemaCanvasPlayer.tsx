import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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

function buildSoundtrackWavUrl(category: string): string {
  const sampleRate = 22050;
  const durationSec = 8;
  const numSamples = sampleRate * durationSec;
  const dataSize = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  // Standard RIFF/WAVE PCM header (16-bit mono, 22050 Hz)
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  const isFinance = category === 'Finance & Markets';
  const isSports = category === 'Live Sports';
  // 4-bar harmonic progression (2 seconds per bar)
  const chords = isFinance
    ? [
        [146.83, 220.0, 293.66, 349.23],
        [116.54, 174.61, 233.08, 293.66],
        [130.81, 196.0, 261.63, 329.63],
        [110.0, 164.81, 220.0, 277.18],
      ]
    : isSports
      ? [
          [164.81, 246.94, 329.63, 415.3],
          [146.83, 220.0, 293.66, 369.99],
          [130.81, 196.0, 261.63, 329.63],
          [146.83, 220.0, 293.66, 369.99],
        ]
      : [
          [130.81, 196.0, 261.63, 329.63],
          [110.0, 164.81, 220.0, 261.63],
          [116.54, 174.61, 233.08, 293.66],
          [98.0, 146.83, 196.0, 246.94],
        ];

  const arpNotes = isFinance
    ? [587.33, 659.25, 698.46, 880.0]
    : [523.25, 587.33, 659.25, 783.99];

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const barIdx = Math.min(3, Math.floor(t / 2));
    const barT = t % 2;
    const chord = chords[barIdx];

    // Smooth crossfade at bar boundaries & loop seam so looping has zero clicks
    const barEnv = Math.min(1, barT / 0.15) * Math.min(1, (2 - barT) / 0.15);
    const seamEnv = Math.min(1, t / 0.08) * Math.min(1, (durationSec - t) / 0.08);

    // Pad voices (fundamental + gentle harmonics)
    let pad = 0;
    for (let v = 0; v < chord.length; v++) {
      pad += Math.sin(2 * Math.PI * chord[v] * t) * (v === 0 ? 0.34 : 0.18);
    }

    // Soft rhythmic pulse chime every 0.5s
    const beatT = t % 0.5;
    const stepIdx = Math.floor(t / 0.5) % arpNotes.length;
    const chimeEnv = Math.exp(-beatT * 6.5);
    const chime = Math.sin(2 * Math.PI * arpNotes[stepIdx] * t) * chimeEnv * 0.24;

    const sample = (pad * barEnv * 0.55 + chime) * seamEnv;
    const clamped = Math.max(-0.95, Math.min(0.95, sample));
    view.setInt16(44 + i * 2, Math.round(clamped * 32767), true);
  }

  return URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' }));
}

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
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [isPlaying, setIsPlaying] = useState(true);
  const [isMuted, setIsMuted] = useState<boolean>(compact);
  const [volume, setVolume] = useState(0.75);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [showSubtitles, setShowSubtitles] = useState(true);
  const [showSettings, setShowSettings] = useState(false);
  const [quality, setQuality] = useState(session.quality || 'Auto');
  const [speed, setSpeed] = useState<1 | 1.25 | 1.5>(1);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const totalSimDuration = Math.max(180, title.durationMin * 3);
  const soundtrackUrl = useMemo(
    () => buildSoundtrackWavUrl(title.category),
    [title.category]
  );

  useEffect(() => {
    return () => {
      URL.revokeObjectURL(soundtrackUrl);
    };
  }, [soundtrackUrl]);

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

  const syncAudioElement = useCallback(
    (shouldPlay: boolean, mutedState: boolean, vol: number, rate: number) => {
      const el = audioRef.current;
      if (!el) return;
      el.volume = vol;
      el.muted = mutedState;
      el.playbackRate = rate;
      if (shouldPlay && !mutedState) {
        const playPromise = el.play();
        if (playPromise && typeof playPromise.then === 'function') {
          playPromise
            .then(() => {
              setAudioBlocked(false);
            })
            .catch(() => {
              setAudioBlocked(true);
            });
        }
      } else {
        el.pause();
        if (mutedState) {
          setAudioBlocked(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    syncAudioElement(isPlaying, isMuted, volume, speed);
  }, [isPlaying, isMuted, volume, speed, soundtrackUrl, syncAudioElement]);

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
            const safeChapters = Array.isArray(title.chapters) ? title.chapters : [];
            const activeChapter =
              [...safeChapters]
                .reverse()
                .find((c) => elapsedSec >= c.timeSec) || safeChapters[0];
            const caption = activeChapter
              ? `${activeChapter.label} — ${title.synopsis.slice(0, 92)}...`
              : title.synopsis.slice(0, 92);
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
      <div
        className="relative aspect-video w-full bg-black"
        onClick={() => {
          if (audioBlocked || isMuted) {
            setIsMuted(false);
            syncAudioElement(isPlaying, false, volume, speed);
          }
        }}
      >
        <audio ref={audioRef} src={soundtrackUrl} loop playsInline preload="auto" />
        <canvas
          ref={canvasRef}
          width={960}
          height={540}
          className="h-full w-full object-cover"
        />

        {(isMuted || audioBlocked) && isPlaying && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setIsMuted(false);
              syncAudioElement(true, false, volume, speed);
            }}
            className="absolute right-3 top-3 z-20 inline-flex items-center gap-1.5 rounded-md border border-amber-500/60 bg-[#0B0D11]/90 px-3 py-1.5 text-xs font-semibold text-amber-300 shadow-lg hover:bg-amber-500 hover:text-slate-950 transition-colors"
          >
            <Volume2 className="h-3.5 w-3.5" />
            <span>{audioBlocked ? 'Click to Enable Audio' : 'Unmute Stream Audio'}</span>
          </button>
        )}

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
              onClick={() => {
                const nextPlaying = !isPlaying;
                setIsPlaying(nextPlaying);
                syncAudioElement(nextPlaying, isMuted, volume, speed);
              }}
              className="inline-flex items-center gap-1.5 rounded-md bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-white transition-colors whitespace-nowrap shrink-0"
            >
              {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              <span>{isPlaying ? 'Pause' : 'Play'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                const nextMuted = audioBlocked ? false : !isMuted;
                setIsMuted(nextMuted);
                syncAudioElement(isPlaying, nextMuted, volume, speed);
              }}
              aria-label={isMuted ? 'Unmute audio' : 'Mute audio'}
              className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs transition-colors whitespace-nowrap shrink-0 ${
                !isMuted && !audioBlocked
                  ? 'border-amber-500/60 bg-amber-500/15 text-amber-200'
                  : 'border-slate-700 text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              {isMuted || audioBlocked ? (
                <VolumeX className="h-3.5 w-3.5" />
              ) : (
                <Volume2 className="h-3.5 w-3.5" />
              )}
              <span>{isMuted ? 'Muted' : audioBlocked ? 'Enable Audio' : 'Sound On'}</span>
            </button>

            {!compact && (
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={isMuted ? 0 : volume}
                onChange={(e) => {
                  const nextVol = Number(e.target.value);
                  setVolume(nextVol);
                  const nextMuted = nextVol === 0;
                  setIsMuted(nextMuted);
                  syncAudioElement(isPlaying, nextMuted, nextVol, speed);
                }}
                aria-label="Audio volume"
                className="hidden sm:block w-16 h-1.5 cursor-pointer accent-amber-500"
              />
            )}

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
              {(Array.isArray(title.chapters) ? title.chapters : []).map((ch) => (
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
