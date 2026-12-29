/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Phone, PhoneOff, Mic, MicOff, Loader2, ArrowLeft } from 'lucide-react';

type PublicPageStatus = 'loading' | 'unavailable' | 'limit' | 'ready';
type CallStatus = 'idle' | 'connecting' | 'connected' | 'ended' | 'error';

interface PublicCallViewProps {
  slug: string;
  onBack?: () => void;
}

function pcmFloatToBase64(float32: Float32Array): string {
  const int16 = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    int16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  const bytes = new Uint8Array(int16.buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToPcmFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const sampleCount = Math.floor(bytes.byteLength / 2);
  const int16 = new Int16Array(bytes.buffer, 0, sampleCount);
  const float32 = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    float32[i] = int16[i] / 0x8000;
  }
  return float32;
}

function downsampleTo16k(input: Float32Array, inputRate: number): Float32Array {
  if (inputRate === 16000) {
    return input;
  }
  const ratio = inputRate / 16000;
  const outputLength = Math.floor(input.length / ratio);
  const output = new Float32Array(outputLength);
  for (let i = 0; i < outputLength; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j++) {
      sum += input[j];
      count++;
    }
    output[i] = count > 0 ? sum / count : input[start] ?? 0;
  }
  return output;
}

function getMicErrorMessage(err: unknown): string {
  const name =
    err && typeof err === 'object' && 'name' in err
      ? String((err as { name: unknown }).name)
      : '';
  if (
    name === 'NotAllowedError' ||
    name === 'PermissionDeniedError' ||
    name === 'SecurityError'
  ) {
    return 'Microphone permission was blocked. Please allow microphone access and try again.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No microphone was detected. Connect a microphone and try again.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Your microphone is busy in another app. Close other apps using it and try again.';
  }
  return 'Could not access the microphone. Please check permissions and try again.';
}

export function PublicCallView({ slug, onBack }: PublicCallViewProps) {
  const [pageStatus, setPageStatus] = useState<PublicPageStatus>('loading');
  const [companyName, setCompanyName] = useState('');
  const [maxDurationSec, setMaxDurationSec] = useState(180);

  const [callStatus, setCallStatus] = useState<CallStatus>('idle');
  const [isMuted, setIsMuted] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [remainingSec, setRemainingSec] = useState(180);
  const [errorMessage, setErrorMessage] = useState('');
  const [isMicError, setIsMicError] = useState(false);
  const [noticeMessage, setNoticeMessage] = useState('');

  const wsRef = useRef<WebSocket | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const nextStartTimeRef = useRef(0);
  const isMutedRef = useRef(false);
  const callActiveRef = useRef(false);
  const timerRef = useRef<number | undefined>(undefined);
  const connectTimeoutRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    isMutedRef.current = isMuted;
  }, [isMuted]);

  useEffect(() => {
    let active = true;
    setPageStatus('loading');
    fetch(`/api/public/call/${encodeURIComponent(slug)}`)
      .then(async (res) => {
        const data = (await res.json()) as {
          isAvailable?: boolean;
          companyName?: string | null;
          reason?: string;
          maxDurationSeconds?: number;
        };
        if (!active) return;
        const limitSec =
          typeof data.maxDurationSeconds === 'number' && data.maxDurationSeconds > 0
            ? data.maxDurationSeconds
            : 180;
        setMaxDurationSec(limitSec);
        setRemainingSec(limitSec);
        if (res.status === 429 || data.reason === 'limit') {
          setCompanyName(data.companyName || '');
          setPageStatus('limit');
          return;
        }
        if (!res.ok || !data.isAvailable || !data.companyName) {
          setPageStatus('unavailable');
          return;
        }
        setCompanyName(data.companyName);
        setPageStatus('ready');
      })
      .catch(() => {
        if (active) setPageStatus('unavailable');
      });
    return () => {
      active = false;
    };
  }, [slug]);

  const stopScheduledAudio = useCallback(() => {
    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
      } catch {
        // Ignore already stopped sources
      }
    }
    activeSourcesRef.current.clear();
    nextStartTimeRef.current = outputCtxRef.current?.currentTime ?? 0;
    setIsSpeaking(false);
  }, []);

  const cleanupCall = useCallback(() => {
    callActiveRef.current = false;
    window.clearInterval(timerRef.current);
    timerRef.current = undefined;
    window.clearTimeout(connectTimeoutRef.current);
    connectTimeoutRef.current = undefined;

    stopScheduledAudio();

    if (processorRef.current) {
      processorRef.current.onaudioprocess = null;
      try {
        processorRef.current.disconnect();
      } catch {
        // Ignore
      }
      processorRef.current = null;
    }

    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getTracks()) {
        track.stop();
      }
      mediaStreamRef.current = null;
    }

    if (inputCtxRef.current) {
      void inputCtxRef.current.close().catch(() => {});
      inputCtxRef.current = null;
    }
    if (outputCtxRef.current) {
      void outputCtxRef.current.close().catch(() => {});
      outputCtxRef.current = null;
    }

    if (wsRef.current) {
      const socket = wsRef.current;
      wsRef.current = null;
      if (socket.readyState === WebSocket.OPEN) {
        try {
          socket.send(JSON.stringify({ type: 'end' }));
        } catch {
          // Ignore
        }
      }
      if (
        socket.readyState === WebSocket.OPEN ||
        socket.readyState === WebSocket.CONNECTING
      ) {
        socket.close();
      }
    }
  }, [stopScheduledAudio]);

  useEffect(() => {
    return () => {
      cleanupCall();
    };
  }, [cleanupCall]);

  const playPcmChunk = useCallback((base64: string) => {
    const ctx = outputCtxRef.current;
    if (!ctx) return;
    const floatData = base64ToPcmFloat32(base64);
    if (floatData.length === 0) return;

    const buffer = ctx.createBuffer(1, floatData.length, 24000);
    buffer.getChannelData(0).set(floatData);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);

    const startTime = Math.max(ctx.currentTime + 0.02, nextStartTimeRef.current);
    nextStartTimeRef.current = startTime + buffer.duration;
    activeSourcesRef.current.add(source);
    setIsSpeaking(true);

    source.onended = () => {
      activeSourcesRef.current.delete(source);
      if (activeSourcesRef.current.size === 0) {
        setIsSpeaking(false);
      }
    };
    source.start(startTime);
  }, []);

  const handleStartCall = useCallback(async () => {
    cleanupCall();
    setErrorMessage('');
    setNoticeMessage('');
    setIsMicError(false);
    setIsMuted(false);
    isMutedRef.current = false;
    setRemainingSec(maxDurationSec);
    setCallStatus('connecting');

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCallStatus('error');
      setIsMicError(true);
      setErrorMessage(
        'Microphone access is not available in this browser view. Open this link in a browser over HTTPS.',
      );
      return;
    }

    // Request microphone immediately inside the tap gesture
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (firstErr) {
      const name =
        firstErr && typeof firstErr === 'object' && 'name' in firstErr
          ? String((firstErr as { name: unknown }).name)
          : '';
      const denied =
        name === 'NotAllowedError' ||
        name === 'PermissionDeniedError' ||
        name === 'SecurityError';
      if (denied) {
        let diag = getMicErrorMessage(firstErr);
        try {
          if (navigator.permissions?.query) {
            const perm = await navigator.permissions.query({
              name: 'microphone' as PermissionName,
            });
            if (
              perm.state === 'granted' &&
              typeof window !== 'undefined' &&
              window.self !== window.top
            ) {
              diag =
                'Microphone is allowed in your browser, but blocked by this preview frame. Open this link in a new tab.';
            }
          }
        } catch {
          // Ignore permissions query errors
        }
        setCallStatus('error');
        setIsMicError(true);
        setErrorMessage(diag);
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch (err) {
        setCallStatus('error');
        setIsMicError(true);
        setErrorMessage(getMicErrorMessage(err));
        return;
      }
    }

    mediaStreamRef.current = stream;

    let inputCtx: AudioContext;
    try {
      inputCtx = new AudioContext({ sampleRate: 16000 });
    } catch {
      inputCtx = new AudioContext();
    }
    let outputCtx: AudioContext;
    try {
      outputCtx = new AudioContext({ sampleRate: 24000 });
    } catch {
      outputCtx = new AudioContext();
    }
    inputCtxRef.current = inputCtx;
    outputCtxRef.current = outputCtx;
    nextStartTimeRef.current = outputCtx.currentTime;

    await inputCtx.resume().catch(() => {});
    await outputCtx.resume().catch(() => {});

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${protocol}//${window.location.host}/api/public/live`);
    wsRef.current = ws;
    callActiveRef.current = true;

    connectTimeoutRef.current = window.setTimeout(() => {
      if (callActiveRef.current) {
        setErrorMessage('Connection timed out. Please try again.');
        setCallStatus('error');
        cleanupCall();
      }
    }, 15_000);

    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'start', slug }));
    };

    ws.onmessage = (event) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(event.data) as Record<string, unknown>;
      } catch {
        return;
      }

      if (msg.type === 'ready') {
        window.clearTimeout(connectTimeoutRef.current);
        connectTimeoutRef.current = undefined;
        const limitSec =
          typeof msg.maxDurationSeconds === 'number' && msg.maxDurationSeconds > 0
            ? msg.maxDurationSeconds
            : maxDurationSec;
        setRemainingSec(limitSec);
        setCallStatus('connected');

        timerRef.current = window.setInterval(() => {
          setRemainingSec((prev) => Math.max(0, prev - 1));
        }, 1000);

        const source = inputCtx.createMediaStreamSource(stream);
        const processor = inputCtx.createScriptProcessor(4096, 1, 1);
        processorRef.current = processor;
        processor.onaudioprocess = (e) => {
          if (
            !callActiveRef.current ||
            isMutedRef.current ||
            !wsRef.current ||
            wsRef.current.readyState !== WebSocket.OPEN
          ) {
            return;
          }
          const rawChannel = e.inputBuffer.getChannelData(0);
          const resampled = downsampleTo16k(rawChannel, inputCtx.sampleRate);
          wsRef.current.send(
            JSON.stringify({ type: 'audio', data: pcmFloatToBase64(resampled) }),
          );
        };
        source.connect(processor);
        processor.connect(inputCtx.destination);
      } else if (msg.type === 'audio' && typeof msg.data === 'string') {
        playPcmChunk(msg.data);
      } else if (msg.type === 'interrupted') {
        stopScheduledAudio();
      } else if (msg.type === 'limitReached') {
        setNoticeMessage(
          typeof msg.message === 'string'
            ? msg.message
            : 'This call has reached the 3-minute limit.',
        );
        setCallStatus('ended');
        cleanupCall();
      } else if (msg.type === 'error' && typeof msg.message === 'string') {
        if (msg.message === 'The assistant is not available right now.') {
          setPageStatus('unavailable');
          cleanupCall();
          return;
        }
        setErrorMessage(msg.message);
        setCallStatus('error');
        cleanupCall();
      } else if (msg.type === 'closed') {
        if (callActiveRef.current) {
          setCallStatus('ended');
          cleanupCall();
        }
      }
    };

    ws.onerror = () => {
      if (callActiveRef.current) {
        setErrorMessage('Could not connect to the assistant right now. Please try again.');
        setCallStatus('error');
        cleanupCall();
      }
    };

    ws.onclose = () => {
      if (callActiveRef.current) {
        setCallStatus((prev) => (prev === 'error' ? 'error' : 'ended'));
        cleanupCall();
      }
    };
  }, [slug, maxDurationSec, cleanupCall, playPcmChunk, stopScheduledAudio]);

  const handleEndCall = () => {
    cleanupCall();
    setCallStatus('ended');
  };

  const formatCountdown = (sec: number) => {
    const mins = Math.floor(sec / 60);
    const rem = sec % 60;
    return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  };

  const statusText =
    callStatus === 'connecting'
      ? 'Connecting...'
      : callStatus === 'connected'
        ? isSpeaking
          ? `Speaking · ${formatCountdown(remainingSec)}`
          : isMuted
            ? `Muted · ${formatCountdown(remainingSec)}`
            : `Listening · ${formatCountdown(remainingSec)}`
        : callStatus === 'ended'
          ? 'Call ended'
          : callStatus === 'error'
            ? 'Call unavailable'
            : 'Tap Call to speak';

  return (
    <div className="flex min-h-screen w-screen flex-col bg-[#f5f5f5] px-4 py-6 text-[#1d1c1c] font-normal">
      {onBack && (
        <div className="mx-auto w-full max-w-[480px]">
          <button
            type="button"
            onClick={() => {
              cleanupCall();
              onBack();
            }}
            className="motion-ui inline-flex h-9 items-center gap-1.5 rounded-lg px-2 text-[14px] font-normal text-[#444242] hover:bg-black/[0.04] hover:text-[#1d1c1c] cursor-pointer"
          >
            <ArrowLeft size={16} strokeWidth={1.5} />
            <span>Back</span>
          </button>
        </div>
      )}

      <div className="mx-auto flex w-full max-w-[440px] flex-1 flex-col items-center justify-center text-center">
        {pageStatus === 'loading' ? (
          <Loader2 size={20} strokeWidth={1.5} className="animate-spin text-[#444242]" />
        ) : pageStatus === 'unavailable' ? (
          <p className="text-[16px] font-normal leading-relaxed text-[#1d1c1c]">
            The assistant is not available right now.
          </p>
        ) : pageStatus === 'limit' ? (
          <div className="space-y-2">
            {companyName && (
              <h1 className="text-[22px] font-normal leading-snug text-[#1d1c1c]">
                {companyName}
              </h1>
            )}
            <p className="text-[14px] font-normal leading-relaxed text-[#444242]">
              Daily call limit reached. Please try again tomorrow.
            </p>
          </div>
        ) : (
          <>
            <h1 className="text-[24px] font-normal leading-snug text-[#1d1c1c] break-words">
              {companyName}
            </h1>
            <p className="mt-1.5 text-[14px] font-normal text-[#444242]">
              {statusText}
            </p>

            <div className="relative my-8 flex h-28 w-28 items-center justify-center">
              <span
                aria-hidden="true"
                className={`motion-ui absolute inset-0 rounded-full bg-[#1d1c1c]/[0.06] ${
                  callStatus === 'connected' && isSpeaking
                    ? 'scale-110 opacity-100'
                    : callStatus === 'connected'
                      ? 'scale-100 opacity-70'
                      : 'scale-90 opacity-0'
                }`}
              />
              <div
                className={`motion-ui relative flex h-20 w-20 items-center justify-center rounded-full border border-[#e2e2e2] bg-white shadow-[0_2px_14px_rgba(0,0,0,0.05)] ${
                  callStatus === 'connected' ? 'border-[#1d1c1c]' : ''
                }`}
              >
                {callStatus === 'connecting' ? (
                  <Loader2
                    size={24}
                    strokeWidth={1.5}
                    className="animate-spin text-[#1d1c1c]"
                  />
                ) : (
                  <Phone
                    size={24}
                    strokeWidth={1.5}
                    className={
                      callStatus === 'connected' ? 'text-[#1d1c1c]' : 'text-[#444242]'
                    }
                  />
                )}
              </div>
            </div>

            <div className="flex items-center gap-3">
              {callStatus === 'connected' || callStatus === 'connecting' ? (
                <>
                  <button
                    type="button"
                    onClick={() => setIsMuted((prev) => !prev)}
                    disabled={callStatus !== 'connected'}
                    aria-label={isMuted ? 'Unmute microphone' : 'Mute microphone'}
                    className={`motion-ui flex h-11 items-center gap-2 rounded-full border px-5 text-[14px] font-normal active:scale-[0.97] disabled:opacity-50 cursor-pointer ${
                      isMuted
                        ? 'border-[#1d1c1c] bg-white text-[#1d1c1c]'
                        : 'border-[#e2e2e2] bg-white text-[#444242] hover:border-[#c8c8c8] hover:text-[#1d1c1c]'
                    }`}
                  >
                    {isMuted ? (
                      <MicOff size={17} strokeWidth={1.5} />
                    ) : (
                      <Mic size={17} strokeWidth={1.5} />
                    )}
                    <span>{isMuted ? 'Unmute' : 'Mute'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleEndCall}
                    className="motion-ui flex h-11 items-center gap-2 rounded-full bg-[#1d1c1c] px-6 text-[14px] font-normal text-white hover:bg-black active:scale-[0.97] cursor-pointer"
                  >
                    <PhoneOff size={17} strokeWidth={1.5} />
                    <span>End call</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={handleStartCall}
                  className="motion-ui flex h-11 items-center gap-2 rounded-full bg-[#1d1c1c] px-7 text-[14px] font-normal text-white hover:bg-black active:scale-[0.97] cursor-pointer"
                >
                  <Phone size={17} strokeWidth={1.5} />
                  <span>
                    {callStatus === 'error'
                      ? 'Try again'
                      : callStatus === 'ended'
                        ? 'Call again'
                        : 'Call'}
                  </span>
                </button>
              )}
            </div>

            {noticeMessage && (
              <p className="mt-4 text-[13px] font-normal text-[#444242]">
                {noticeMessage}
              </p>
            )}

            {errorMessage && (
              <div className="mt-4 flex flex-col items-center gap-2">
                <p role="alert" className="text-[13px] font-normal text-[#b91c1c]">
                  {errorMessage}
                </p>
                {isMicError &&
                  typeof window !== 'undefined' &&
                  window.self !== window.top && (
                    <a
                      href={window.location.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="motion-ui text-[13px] font-normal text-[#1d1c1c] underline decoration-[#1d1c1c] underline-offset-2 hover:opacity-75"
                    >
                      Open in a new tab
                    </a>
                  )}
              </div>
            )}

            <p className="mt-6 text-[12px] font-normal text-[#71717a]">
              Calls are limited to 3 minutes.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
