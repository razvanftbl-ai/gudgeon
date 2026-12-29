/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Mic, MicOff, Phone, PhoneOff, ArrowLeft, Loader2 } from 'lucide-react';
import { auth } from '../firebase';
import {
  LANGUAGE_LABELS,
  type RobotLanguageCode,
} from '../shared/voices';
import type { SavedRobot } from '../services/robots';
import { RobotStatusSwitch } from './RobotControls';

interface TranscriptItem {
  id: string;
  role: 'user' | 'robot';
  text: string;
}

type CallStatus = 'idle' | 'connecting' | 'connected' | 'ended' | 'error';

interface TestCallViewProps {
  robot: SavedRobot;
  renderFlag: (code: RobotLanguageCode) => React.ReactNode;
  isTogglingActive?: boolean;
  onToggleActive: (nextActive: boolean) => void;
  onBack: () => void;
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

function getMicrophoneErrorMessage(err: unknown): string {
  const name =
    err && typeof err === 'object' && 'name' in err
      ? String((err as { name: unknown }).name)
      : '';
  const msg =
    err && typeof err === 'object' && 'message' in err
      ? String((err as { message: unknown }).message)
      : '';

  if (
    name === 'NotAllowedError' ||
    name === 'PermissionDeniedError' ||
    name === 'SecurityError'
  ) {
    if (msg.toLowerCase().includes('policy')) {
      return 'Microphone is blocked by the preview frame. Refresh the page or open the app in a separate browser tab and allow microphone access.';
    }
    return 'Microphone permission was blocked. Click the lock/settings icon in your browser address bar to allow the microphone, then refresh the page (or open the app in its own tab).';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No microphone was detected. Connect a microphone and try again.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Your microphone is busy or unavailable in another app. Close other apps using it and try again.';
  }
  return name
    ? `Could not access the microphone (${name}). Please check your microphone permissions and try again.`
    : 'Could not access the microphone. Please check your microphone permissions and try again.';
}

export function TestCallView({
  robot,
  renderFlag,
  isTogglingActive = false,
  onToggleActive,
  onBack,
}: TestCallViewProps) {
  const [status, setStatus] = useState<CallStatus>('idle');
  const [isMuted, setIsMuted] = useState(false);
  const [isRobotSpeaking, setIsRobotSpeaking] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [isMicPermissionError, setIsMicPermissionError] = useState(false);
  const [transcript, setTranscript] = useState<TranscriptItem[]>([]);
  const [elapsedSec, setElapsedSec] = useState(0);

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
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    isMutedRef.current = isMuted;
  }, [isMuted]);

  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [transcript]);

  const stopScheduledAudio = useCallback(() => {
    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
      } catch {
        // Ignore already stopped sources
      }
    }
    activeSourcesRef.current.clear();
    if (outputCtxRef.current) {
      nextStartTimeRef.current = outputCtxRef.current.currentTime;
    } else {
      nextStartTimeRef.current = 0;
    }
    setIsRobotSpeaking(false);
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
        // Ignore disconnect errors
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
          // Ignore send errors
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

  // Immediately end any live test call if the robot is paused
  useEffect(() => {
    if (!robot.isActive && callActiveRef.current) {
      cleanupCall();
      setStatus('ended');
    }
  }, [robot.isActive, cleanupCall]);

  const appendTranscript = useCallback((role: 'user' | 'robot', chunk: string) => {
    const clean = chunk.trim();
    if (!clean) return;
    setTranscript((prev) => {
      const last = prev[prev.length - 1];
      if (last && last.role === role) {
        const spacer =
          last.text.endsWith(' ') || chunk.startsWith(' ') ? '' : ' ';
        const nextText = `${last.text}${spacer}${chunk}`.replace(/\s+/g, ' ').trim();
        return [...prev.slice(0, -1), { ...last, text: nextText }];
      }
      return [...prev, { id: `${role}_${Date.now()}_${prev.length}`, role, text: clean }];
    });
  }, []);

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
    setIsRobotSpeaking(true);

    source.onended = () => {
      activeSourcesRef.current.delete(source);
      if (activeSourcesRef.current.size === 0) {
        setIsRobotSpeaking(false);
      }
    };

    source.start(startTime);
  }, []);

  const startCall = useCallback(async () => {
    cleanupCall();
    setErrorMessage('');
    setIsMicPermissionError(false);
    setTranscript([]);
    setElapsedSec(0);
    setIsMuted(false);
    isMutedRef.current = false;
    setStatus('connecting');

    const user = auth.currentUser;
    if (!user) {
      setStatus('error');
      setErrorMessage('Please sign in to start a test call.');
      return;
    }

    if (!robot.isActive) {
      setStatus('idle');
      setErrorMessage('This robot is paused. Turn it on to answer calls.');
      return;
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setStatus('error');
      setIsMicPermissionError(true);
      setErrorMessage(
        'Microphone access is not available in this browser view. Please open the app in its own browser tab over HTTPS.',
      );
      return;
    }

    // Request microphone IMMEDIATELY inside the click gesture before any async awaits
    // (awaiting getIdToken() first can expire user activation and trigger Permission denied).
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
      const firstName =
        firstErr && typeof firstErr === 'object' && 'name' in firstErr
          ? String((firstErr as { name: unknown }).name)
          : '';
      const isDenied =
        firstName === 'NotAllowedError' ||
        firstName === 'PermissionDeniedError' ||
        firstName === 'SecurityError';

      if (isDenied) {
        let diagMsg = getMicrophoneErrorMessage(firstErr);
        try {
          if (navigator.permissions?.query) {
            const perm = await navigator.permissions.query({
              name: 'microphone' as PermissionName,
            });
            if (perm.state === 'granted' && typeof window !== 'undefined' && window.self !== window.top) {
              diagMsg =
                'Microphone is allowed in your browser, but blocked by this preview frame. Open the app in a new tab to test your call.';
            }
          }
        } catch {
          // Permissions API not supported for microphone in this browser
        }
        setStatus('error');
        setIsMicPermissionError(true);
        setErrorMessage(diagMsg);
        return;
      }

      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch (err) {
        const errName =
          err && typeof err === 'object' && 'name' in err
            ? String((err as { name: unknown }).name)
            : '';
        const retryDenied =
          errName === 'NotAllowedError' ||
          errName === 'PermissionDeniedError' ||
          errName === 'SecurityError';
        setStatus('error');
        setIsMicPermissionError(retryDenied);
        setErrorMessage(getMicrophoneErrorMessage(err));
        return;
      }
    }

    mediaStreamRef.current = stream;

    let token: string;
    try {
      token = await user.getIdToken();
    } catch {
      cleanupCall();
      setStatus('error');
      setErrorMessage('Could not verify your session. Please sign in again.');
      return;
    }

    // Input AudioContext at 16kHz (with fallback to default hardware rate + downsampling);
    // output AudioContext at 24kHz for Gemini Live playback.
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
    const ws = new WebSocket(`${protocol}//${window.location.host}/api/live`);
    wsRef.current = ws;
    callActiveRef.current = true;

    connectTimeoutRef.current = window.setTimeout(() => {
      if (callActiveRef.current) {
        setErrorMessage('Connection timed out. Please try again.');
        setStatus('error');
        cleanupCall();
      }
    }, 15_000);

    ws.onopen = () => {
      ws.send(
        JSON.stringify({
          type: 'auth',
          token,
          robot: {
            name: robot.name,
            description: robot.description,
            languageCode: robot.languageCode,
            voiceId: robot.voiceId,
            isActive: robot.isActive,
          },
        }),
      );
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
        setStatus('connected');
        timerRef.current = window.setInterval(() => {
          setElapsedSec((prev) => prev + 1);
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
          const pcmBase64 = pcmFloatToBase64(resampled);
          wsRef.current.send(JSON.stringify({ type: 'audio', data: pcmBase64 }));
        };

        source.connect(processor);
        processor.connect(inputCtx.destination);
      } else if (msg.type === 'audio' && typeof msg.data === 'string') {
        playPcmChunk(msg.data);
      } else if (msg.type === 'interrupted') {
        stopScheduledAudio();
      } else if (msg.type === 'inputTranscript' && typeof msg.text === 'string') {
        appendTranscript('user', msg.text);
      } else if (msg.type === 'outputTranscript' && typeof msg.text === 'string') {
        appendTranscript('robot', msg.text);
      } else if (msg.type === 'error' && typeof msg.message === 'string') {
        setErrorMessage(msg.message);
        setStatus('error');
        cleanupCall();
      } else if (msg.type === 'closed') {
        if (callActiveRef.current) {
          setStatus('ended');
          cleanupCall();
        }
      }
    };

    ws.onerror = () => {
      if (callActiveRef.current) {
        setErrorMessage('Could not connect to the voice call service.');
        setStatus('error');
        cleanupCall();
      }
    };

    ws.onclose = () => {
      if (callActiveRef.current) {
        setStatus((prev) => (prev === 'error' ? 'error' : 'ended'));
        cleanupCall();
      }
    };
  }, [
    robot,
    cleanupCall,
    playPcmChunk,
    stopScheduledAudio,
    appendTranscript,
  ]);

  const handleEndCall = () => {
    cleanupCall();
    setStatus('ended');
  };

  const formatTimer = (totalSec: number) => {
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  };

  const statusLabel =
    status === 'connecting'
      ? 'Connecting...'
      : status === 'connected'
        ? isRobotSpeaking
          ? `${robot.name} is speaking`
          : isMuted
            ? 'Microphone muted'
            : 'Listening...'
        : status === 'ended'
          ? 'Call ended'
          : status === 'error'
            ? 'Call unavailable'
            : 'Ready to test call';

  return (
    <div className="mx-auto flex w-full max-w-[600px] flex-1 flex-col px-4 pt-2 pb-10 sm:px-6">
      <div className="mb-6 flex items-center justify-between gap-4">
        <button
          type="button"
          onClick={() => {
            cleanupCall();
            onBack();
          }}
          className="motion-ui inline-flex h-9 items-center gap-2 rounded-lg px-2.5 text-[14px] font-normal text-[#444242] hover:bg-black/[0.04] hover:text-[#1d1c1c] cursor-pointer"
        >
          <ArrowLeft size={16} strokeWidth={1.5} />
          <span>My robots</span>
        </button>

        <div className="flex flex-wrap items-center justify-end gap-3">
          <RobotStatusSwitch
            isActive={robot.isActive}
            isSaving={isTogglingActive}
            onToggle={onToggleActive}
          />
          <span className="inline-flex items-center gap-2 text-[13px] font-normal text-[#444242]">
            {renderFlag(robot.languageCode)}
            <span>
              {LANGUAGE_LABELS[robot.languageCode]} · {robot.voiceName}
            </span>
          </span>
        </div>
      </div>

      <div className="flex flex-1 flex-col items-center justify-center">
        <h1 className="text-center text-[22px] font-normal leading-snug text-[#1d1c1c]">
          Test call · {robot.name}
        </h1>
        <p className="mt-1.5 text-center text-[14px] font-normal text-[#444242]">
          {statusLabel}
          {status === 'connected' ? ` · ${formatTimer(elapsedSec)}` : ''}
        </p>

        {/* Minimalist animated call indicator */}
        <div className="relative my-8 flex h-28 w-28 items-center justify-center">
          <span
            className={`motion-ui absolute inset-0 rounded-full bg-[#1d1c1c]/[0.06] ${
              status === 'connected' && isRobotSpeaking
                ? 'scale-110 opacity-100'
                : status === 'connected'
                  ? 'scale-100 opacity-70'
                  : 'scale-90 opacity-0'
            }`}
            aria-hidden="true"
          />
          <div
            className={`motion-ui relative flex h-20 w-20 items-center justify-center rounded-full border border-[#e2e2e2] bg-white shadow-[0_2px_14px_rgba(0,0,0,0.05)] ${
              status === 'connected' ? 'border-[#1d1c1c]' : ''
            }`}
          >
            {status === 'connecting' ? (
              <Loader2 size={24} strokeWidth={1.5} className="animate-spin text-[#1d1c1c]" />
            ) : (
              <Phone
                size={24}
                strokeWidth={1.5}
                className={
                  status === 'connected' ? 'text-[#1d1c1c]' : 'text-[#444242]'
                }
              />
            )}
          </div>
        </div>

        {/* Call controls */}
        <div className="flex items-center gap-3">
          {status === 'connected' || status === 'connecting' ? (
            <>
              <button
                type="button"
                onClick={() => setIsMuted((prev) => !prev)}
                disabled={status !== 'connected'}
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
              onClick={startCall}
              disabled={!robot.isActive}
              className="motion-ui flex h-11 items-center gap-2 rounded-full bg-[#1d1c1c] px-6 text-[14px] font-normal text-white hover:bg-black active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
            >
              <Phone size={17} strokeWidth={1.5} />
              <span>
                {status === 'error'
                  ? 'Try again'
                  : status === 'ended'
                    ? 'Call again'
                    : 'Start call'}
              </span>
            </button>
          )}
        </div>

        {!robot.isActive && !errorMessage && (
          <p className="mt-4 max-w-[440px] text-center text-[13px] font-normal text-[#71717a]">
            This robot is paused. Turn it on to answer calls.
          </p>
        )}

        {errorMessage && (
          <div className="mt-4 flex max-w-[440px] flex-col items-center gap-2 text-center">
            <p
              role="alert"
              className="text-[13px] font-normal text-[#b91c1c]"
            >
              {errorMessage}
            </p>
            {isMicPermissionError &&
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

        {/* Live transcript box */}
        {transcript.length > 0 && (
          <div className="mt-8 w-full max-h-[220px] overflow-y-auto rounded-2xl border border-[#e5e5e5] bg-white p-4 space-y-3 shadow-[0_2px_12px_rgba(0,0,0,0.03)] select-text">
            {transcript.map((item) => (
              <div
                key={item.id}
                className="text-[14px] font-normal leading-relaxed text-[#1d1c1c]"
              >
                <span className="text-[#71717a]">
                  {item.role === 'user' ? 'You: ' : `${robot.name}: `}
                </span>
                <span>{item.text}</span>
              </div>
            ))}
            <div ref={transcriptEndRef} />
          </div>
        )}

        <p className="mt-6 max-w-[440px] text-center text-[12px] font-normal leading-relaxed text-[#71717a]">
          Your robot answers only from your saved company description and speaks{' '}
          {LANGUAGE_LABELS[robot.languageCode]}.
        </p>
      </div>
    </div>
  );
}
