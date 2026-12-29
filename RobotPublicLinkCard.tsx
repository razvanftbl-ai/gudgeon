/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
import QRCode from 'qrcode';
import {
  Copy,
  Check,
  Download,
  ExternalLink,
  Loader2,
  QrCode,
} from 'lucide-react';
import type { SavedRobot } from '../services/robots';
import { isSlugAvailable } from '../services/robots';
import {
  resolvePublicBaseUrl,
  sanitizeSlugInput,
  slugifyCompanyName,
  validateSlug,
} from '../shared/publicLink';

interface RobotPublicLinkCardProps {
  robot: SavedRobot;
  onSaveSlug: (nextSlug: string) => Promise<void>;
  onTestLink: (slug: string) => void;
}

export function RobotPublicLinkCard({
  robot,
  onSaveSlug,
  onTestLink,
}: RobotPublicLinkCardProps) {
  const [slugInput, setSlugInput] = useState(
    () => robot.slug || slugifyCompanyName(robot.name),
  );
  const [slugStatus, setSlugStatus] = useState<
    'idle' | 'checking' | 'available' | 'taken' | 'error'
  >('idle');
  const [slugMessage, setSlugMessage] = useState('');
  const [isSavingSlug, setIsSavingSlug] = useState(false);

  const [serverPublicBaseUrl, setServerPublicBaseUrl] = useState<string | null>(null);
  const [configLoaded, setConfigLoaded] = useState(false);

  const [qrDataUrl, setQrDataUrl] = useState('');
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    setSlugInput(robot.slug || slugifyCompanyName(robot.name));
    setSlugStatus('idle');
    setSlugMessage('');
  }, [robot.id, robot.slug, robot.name]);

  useEffect(() => {
    let active = true;
    fetch('/api/public/config')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { publicBaseUrl?: string | null } | null) => {
        if (!active) return;
        setServerPublicBaseUrl(data?.publicBaseUrl ?? null);
      })
      .catch(() => {
        if (!active) return;
        setServerPublicBaseUrl(null);
      })
      .finally(() => {
        if (active) setConfigLoaded(true);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    return () => window.clearTimeout(copyTimerRef.current);
  }, []);

  const windowOrigin =
    typeof window !== 'undefined' ? window.location.origin : '';
  const publicBaseUrl = resolvePublicBaseUrl(windowOrigin, serverPublicBaseUrl);
  const isPublished = Boolean(publicBaseUrl);

  const activeSlug = robot.slug || slugifyCompanyName(robot.name);
  const hasSavedSlug = Boolean(robot.slug);
  const publicUrl =
    isPublished && publicBaseUrl ? `${publicBaseUrl}/call/${activeSlug}` : null;

  // Generate QR code locally in the browser using qrcode (no external service)
  useEffect(() => {
    let cancelled = false;
    if (!publicUrl) {
      setQrDataUrl('');
      return;
    }
    QRCode.toDataURL(publicUrl, {
      width: 512,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#1d1c1c',
        light: '#ffffff',
      },
    })
      .then((url) => {
        if (!cancelled) {
          setQrDataUrl(url);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setQrDataUrl('');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [publicUrl]);

  const handleSlugChange = (raw: string) => {
    const cleaned = sanitizeSlugInput(raw);
    setSlugInput(cleaned);
    setSlugStatus('idle');
    setSlugMessage('');
  };

  // Debounced uniqueness check in Firestore when slug differs from saved slug
  useEffect(() => {
    const trimmed = slugInput.trim().toLowerCase();
    if (!trimmed || trimmed === robot.slug) {
      setSlugStatus('idle');
      setSlugMessage('');
      return;
    }
    const err = validateSlug(trimmed);
    if (err) {
      setSlugStatus('error');
      setSlugMessage(err);
      return;
    }

    let cancelled = false;
    setSlugStatus('checking');
    setSlugMessage('');
    const timer = window.setTimeout(() => {
      isSlugAvailable(trimmed, robot.uid, robot.id)
        .then((available) => {
          if (cancelled) return;
          if (available) {
            setSlugStatus('available');
            setSlugMessage('Available');
          } else {
            setSlugStatus('taken');
            setSlugMessage('This link name is already taken.');
          }
        })
        .catch(() => {
          if (cancelled) return;
          setSlugStatus('idle');
          setSlugMessage('');
        });
    }, 350);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [slugInput, robot.slug, robot.uid, robot.id]);

  const handleSubmitSlug = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = slugInput.trim().toLowerCase();
    const validationErr = validateSlug(trimmed);
    if (validationErr) {
      setSlugStatus('error');
      setSlugMessage(validationErr);
      return;
    }
    if (slugStatus === 'taken' || isSavingSlug) {
      return;
    }
    setIsSavingSlug(true);
    setSlugMessage('');
    try {
      await onSaveSlug(trimmed);
      setSlugStatus('idle');
      setSlugMessage('Link saved.');
    } catch (err) {
      setSlugStatus('error');
      setSlugMessage(
        err instanceof Error ? err.message : 'Could not save link name.',
      );
    } finally {
      setIsSavingSlug(false);
    }
  };

  const handleCopyLink = async () => {
    if (!publicUrl) {
      return;
    }
    try {
      await navigator.clipboard.writeText(publicUrl);
      setCopied(true);
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setSlugMessage('Could not copy link. Please copy it manually.');
    }
  };

  const handleDownloadQr = () => {
    if (!qrDataUrl) {
      return;
    }
    const anchor = document.createElement('a');
    anchor.href = qrDataUrl;
    anchor.download = `${activeSlug}-qr.png`;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
  };

  const isDirty = slugInput.trim().toLowerCase() !== (robot.slug ?? '');

  return (
    <div className="w-full rounded-2xl border border-[#e5e5e5] bg-white p-4 shadow-[0_2px_12px_rgba(0,0,0,0.03)] space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-[14px] font-normal text-[#1d1c1c]">
          Public call link &amp; QR code
        </p>
        {configLoaded && !isPublished && (
          <span className="text-[12px] font-normal text-[#71717a]">
            Publish the app to activate your link.
          </span>
        )}
      </div>

      {/* Custom link editor */}
      <form onSubmit={handleSubmitSlug} className="space-y-2">
        <label
          htmlFor="robot-custom-slug"
          className="block text-[12px] font-normal text-[#444242]"
        >
          Custom link name
        </label>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="flex h-10 min-w-0 flex-1 items-center rounded-lg border border-[#e2e2e2] bg-white px-3 focus-within:border-[#1d1c1c]">
            <span className="shrink-0 select-none text-[13px] font-normal text-[#71717a]">
              /call/
            </span>
            <input
              id="robot-custom-slug"
              type="text"
              value={slugInput}
              onChange={(e) => handleSlugChange(e.target.value)}
              placeholder="el-pintxo"
              autoComplete="off"
              spellCheck={false}
              className="min-w-0 flex-1 bg-transparent text-[13px] font-normal text-[#1d1c1c] placeholder-[#8e8c8c] focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={
              isSavingSlug ||
              (!isDirty && hasSavedSlug) ||
              slugStatus === 'checking' ||
              slugStatus === 'taken' ||
              slugStatus === 'error'
            }
            className="motion-ui inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[#1d1c1c] px-4 text-[13px] font-normal text-white hover:bg-black active:scale-[0.97] disabled:cursor-not-allowed disabled:bg-[#e2e2e2] disabled:text-[#8e8c8c] cursor-pointer"
          >
            {isSavingSlug && <Loader2 size={13} className="animate-spin" />}
            <span>{hasSavedSlug ? 'Save link' : 'Activate link'}</span>
          </button>
        </div>

        <div className="min-h-[18px] text-[12px] font-normal">
          {slugStatus === 'checking' && (
            <span className="text-[#71717a]">Checking availability...</span>
          )}
          {slugStatus === 'available' && (
            <span className="text-[#166534]">{slugMessage}</span>
          )}
          {(slugStatus === 'taken' || slugStatus === 'error') && (
            <span role="alert" className="text-[#b91c1c]">
              {slugMessage}
            </span>
          )}
          {slugStatus === 'idle' && slugMessage && (
            <span className="text-[#444242]">{slugMessage}</span>
          )}
        </div>
      </form>

      {/* QR code & actions */}
      <div className="flex flex-col gap-4 border-t border-[#f0f0f0] pt-4 sm:flex-row sm:items-center">
        <div className="flex h-[132px] w-[132px] shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[#e5e5e5] bg-[#fafafa]">
          {isPublished && qrDataUrl ? (
            <img
              src={qrDataUrl}
              alt={`QR code for ${robot.name}`}
              className="h-full w-full object-contain p-1.5 bg-white"
            />
          ) : (
            <div className="flex flex-col items-center justify-center gap-1.5 px-3 text-center text-[#71717a]">
              <QrCode size={26} strokeWidth={1.3} />
              <span className="text-[11px] font-normal leading-tight">
                {configLoaded
                  ? 'QR ready after publish'
                  : 'Loading...'}
              </span>
            </div>
          )}
        </div>

        <div className="min-w-0 flex-1 space-y-3">
          {isPublished && publicUrl ? (
            <p className="truncate text-[13px] font-normal text-[#444242] select-all">
              {publicUrl}
            </p>
          ) : (
            <p className="text-[13px] font-normal leading-relaxed text-[#444242]">
              Publish the app to activate your link. Your link path will be{' '}
              <span className="text-[#1d1c1c]">/call/{activeSlug}</span>.
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleCopyLink}
              disabled={!publicUrl}
              className="motion-ui inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#e5e5e5] bg-white px-3 text-[13px] font-normal text-[#1d1c1c] hover:border-[#1d1c1c] active:scale-[0.96] disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:border-[#e5e5e5] cursor-pointer"
            >
              {copied ? (
                <Check size={13} strokeWidth={1.6} />
              ) : (
                <Copy size={13} strokeWidth={1.5} />
              )}
              <span>{copied ? 'Copied' : 'Copy link'}</span>
            </button>

            <button
              type="button"
              onClick={handleDownloadQr}
              disabled={!qrDataUrl}
              className="motion-ui inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#e5e5e5] bg-white px-3 text-[13px] font-normal text-[#1d1c1c] hover:border-[#1d1c1c] active:scale-[0.96] disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:border-[#e5e5e5] cursor-pointer"
            >
              <Download size={13} strokeWidth={1.5} />
              <span>Download QR</span>
            </button>

            <button
              type="button"
              onClick={() => onTestLink(activeSlug)}
              disabled={!hasSavedSlug}
              className="motion-ui inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#1d1c1c] px-3 text-[13px] font-normal text-white hover:bg-black active:scale-[0.96] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
            >
              <ExternalLink size={13} strokeWidth={1.5} />
              <span>Test link</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
