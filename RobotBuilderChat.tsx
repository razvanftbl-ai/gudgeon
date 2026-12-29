/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
import {
  Link2,
  ArrowUp,
  Play,
  Square,
  Loader2,
  Check,
  Pencil,
  RotateCcw,
  Phone,
  X,
  Trash2,
} from 'lucide-react';
import { RobotStatusSwitch } from './RobotControls';
import { auth } from '../firebase';
import {
  COUNTRY_CODES,
  DEFAULT_COUNTRY_BY_LANGUAGE,
  GEMINI_VOICES,
  LANGUAGE_LABELS,
  formatPhoneDisplay,
  getVoiceById,
  isValidCountryCode,
  isValidPhoneNumber,
  type ChatMessage,
  type GeminiVoiceId,
  type RobotLanguageCode,
} from '../shared/voices';

export type { ChatMessage };

export type BuilderStep = 'describe' | 'language' | 'voice' | 'phone' | 'summary';

export interface BuilderLanguageItem {
  code: RobotLanguageCode;
  label: string;
}

export interface RobotBuilderDraft {
  messages: ChatMessage[];
  combinedDescription: string;
  suggestedName: string;
  step: BuilderStep;
  languageCode: RobotLanguageCode;
  voiceId: GeminiVoiceId | null;
  phoneCountryCode: string;
  phoneNumber: string;
  sourceUrl?: string;
}

export interface SavedRobotPatch {
  name?: string;
  description?: string;
  languageCode?: RobotLanguageCode;
  voiceId?: GeminiVoiceId;
  phoneCountryCode?: string;
  phoneNumber?: string;
  conversation?: ChatMessage[];
}

export function createInitialBuilderDraft(
  defaultLanguage: RobotLanguageCode,
): RobotBuilderDraft {
  return {
    messages: [],
    combinedDescription: '',
    suggestedName: 'Voice Assistant',
    step: 'describe',
    languageCode: defaultLanguage,
    voiceId: null,
    phoneCountryCode: DEFAULT_COUNTRY_BY_LANGUAGE[defaultLanguage] ?? '+1',
    phoneNumber: '',
    sourceUrl: undefined,
  };
}

// Minimalist vertical-bar waveform icon for voice mode
function WaveformIcon({ className = '' }: { className?: string }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      className={className}
      aria-hidden="true"
    >
      <line x1="4" y1="10" x2="4" y2="14" />
      <line x1="8" y1="7" x2="8" y2="17" />
      <line x1="12" y1="4" x2="12" y2="20" />
      <line x1="16" y1="7" x2="16" y2="17" />
      <line x1="20" y1="10" x2="20" y2="14" />
    </svg>
  );
}

function TypingIndicator() {
  return (
    <div
      className="flex items-center gap-1.5 py-1.5"
      aria-label="Assistant is typing"
      role="status"
    >
      <span
        className="h-1.5 w-1.5 rounded-full bg-[#444242]/60 animate-pulse"
        style={{ animationDelay: '0ms' }}
      />
      <span
        className="h-1.5 w-1.5 rounded-full bg-[#444242]/60 animate-pulse"
        style={{ animationDelay: '180ms' }}
      />
      <span
        className="h-1.5 w-1.5 rounded-full bg-[#444242]/60 animate-pulse"
        style={{ animationDelay: '360ms' }}
      />
    </div>
  );
}

interface RobotBuilderChatProps {
  draft: RobotBuilderDraft;
  onDraftChange: (updater: (prev: RobotBuilderDraft) => RobotBuilderDraft) => void;
  inputValue: string;
  onInputChange: (value: string) => void;
  isSignedIn: boolean;
  onRequireSignIn: () => void;
  languages: BuilderLanguageItem[];
  renderFlag: (code: RobotLanguageCode) => React.ReactNode;
  mode?: 'create' | 'saved';
  savedIsActive?: boolean;
  isTogglingActive?: boolean;
  onToggleActive?: (nextActive: boolean) => void;
  onRequestDeleteSaved?: () => void;
  publicLinkSlot?: React.ReactNode;
  onGenerateRobot: (robot: {
    name: string;
    description: string;
    languageCode: RobotLanguageCode;
    voiceId: GeminiVoiceId;
    phoneCountryCode: string;
    phoneNumber: string;
    sourceUrl?: string;
    conversation: ChatMessage[];
  }) => Promise<void>;
  onSaveEdit?: (patch: SavedRobotPatch) => Promise<void>;
  onTestCallSaved?: () => void;
  onReset: () => void;
}

interface AnalyzeResponse {
  sentenceCount: number;
  isSufficient: boolean;
  missingSentences: number;
  reply: string;
  cleanedDescription: string;
  suggestedName: string;
}

interface ExtractUrlResponse {
  sourceUrl: string;
  description: string;
  sentenceCount: number;
  isSufficient: boolean;
  missingSentences: number;
  suggestedName: string;
  extractedPhoneCountryCode: string;
  extractedPhoneNumber: string;
  reply: string;
}

const REQUEST_TIMEOUT_MS = 20_000;

export function RobotBuilderChat({
  draft,
  onDraftChange,
  inputValue,
  onInputChange,
  isSignedIn,
  onRequireSignIn,
  languages,
  renderFlag,
  mode = 'create',
  savedIsActive = false,
  isTogglingActive = false,
  onToggleActive,
  onRequestDeleteSaved,
  publicLinkSlot,
  onGenerateRobot,
  onSaveEdit,
  onTestCallSaved,
  onReset,
}: RobotBuilderChatProps) {
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isStreamingText, setIsStreamingText] = useState(false);
  const [chatError, setChatError] = useState('');
  const [canRetryAnalyze, setCanRetryAnalyze] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);

  // Add website link inline popover state
  const [isLinkOpen, setIsLinkOpen] = useState(false);
  const [linkInput, setLinkInput] = useState('');
  const [linkError, setLinkError] = useState('');
  const [isReadingLink, setIsReadingLink] = useState(false);

  // Phone step local error state
  const [phoneError, setPhoneError] = useState('');

  // Voice sample playback state & client-side cache keyed by `${voiceId}:${languageCode}`
  const [loadingSampleKey, setLoadingSampleKey] = useState<string | null>(null);
  const [playingSampleKey, setPlayingSampleKey] = useState<string | null>(null);
  const [sampleError, setSampleError] = useState('');
  const sampleCacheRef = useRef<Map<string, string>>(new Map());
  const audioRef = useRef<HTMLAudioElement | null>(null);

  // Summary in-place editing state
  const [editingField, setEditingField] = useState<
    null | 'description' | 'language' | 'voice' | 'phone'
  >(null);
  const [editDescription, setEditDescription] = useState('');
  const [editLanguage, setEditLanguage] = useState<RobotLanguageCode>(
    draft.languageCode,
  );
  const [editPhoneCountryCode, setEditPhoneCountryCode] = useState(
    draft.phoneCountryCode || DEFAULT_COUNTRY_BY_LANGUAGE[draft.languageCode] || '+1',
  );
  const [editPhoneNumber, setEditPhoneNumber] = useState(draft.phoneNumber || '');
  const [editError, setEditError] = useState('');
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const linkInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [
    draft.messages.length,
    draft.step,
    isAnalyzing,
    isReadingLink,
    editingField,
  ]);

  useEffect(() => {
    if (isLinkOpen) {
      linkInputRef.current?.focus();
    }
  }, [isLinkOpen]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
    };
  }, []);

  const stopAudio = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      audioRef.current = null;
    }
    setPlayingSampleKey(null);
  };

  const getIdToken = async (): Promise<string> => {
    const user = auth.currentUser;
    if (!user) {
      throw new Error('Please sign in to continue.');
    }
    return user.getIdToken();
  };

  const analyzeDescriptionNonStreaming = async (
    textToAnalyze: string,
  ): Promise<AnalyzeResponse> => {
    const token = await getIdToken();
    const controller = new AbortController();
    const timeoutId = window.setTimeout(
      () => controller.abort(),
      REQUEST_TIMEOUT_MS,
    );
    try {
      const res = await fetch('/api/robot/analyze-description', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          description: textToAnalyze,
          stream: false,
        }),
        signal: controller.signal,
      });
      const data = (await res.json()) as Partial<AnalyzeResponse> & {
        error?: string;
      };
      if (!res.ok) {
        throw new Error(
          data.error || 'Could not analyze your description. Please try again.',
        );
      }
      return data as AnalyzeResponse;
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw new Error('The request took too long (20s limit). Please try again.');
      }
      throw err;
    } finally {
      window.clearTimeout(timeoutId);
    }
  };

  const streamAnalyzeDescription = async (textToAnalyze: string) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    let timedOut = false;
    const timeoutId = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, REQUEST_TIMEOUT_MS);

    const assistantMsgId = `a_${Date.now()}`;
    let hasInsertedAssistantMsg = false;

    const upsertAssistantMessage = (text: string) => {
      onDraftChange((prev) => {
        if (!hasInsertedAssistantMsg) {
          hasInsertedAssistantMsg = true;
          return {
            ...prev,
            messages: [
              ...prev.messages,
              { id: assistantMsgId, role: 'assistant', text },
            ],
          };
        }
        return {
          ...prev,
          messages: prev.messages.map((m) =>
            m.id === assistantMsgId ? { ...m, text } : m,
          ),
        };
      });
    };

    setIsAnalyzing(true);
    setIsStreamingText(false);
    setChatError('');
    setCanRetryAnalyze(false);

    try {
      const token = await getIdToken();
      const res = await fetch('/api/robot/analyze-description', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          description: textToAnalyze,
          stream: true,
        }),
        signal: controller.signal,
      });

      const contentType = res.headers.get('content-type') ?? '';
      if (!res.ok) {
        let errorMsg = 'Could not reach the assistant. Please try again.';
        try {
          const errJson = (await res.json()) as { error?: string };
          if (errJson.error) errorMsg = errJson.error;
        } catch {
          // Keep default error message
        }
        throw new Error(errorMsg);
      }

      if (!contentType.includes('text/event-stream') || !res.body) {
        const result = (await res.json()) as AnalyzeResponse;
        upsertAssistantMessage(result.reply);
        onDraftChange((prev) => ({
          ...prev,
          combinedDescription: result.cleanedDescription || textToAnalyze,
          suggestedName: result.suggestedName || prev.suggestedName,
          step: result.isSufficient
            ? prev.step === 'describe'
              ? 'language'
              : prev.step
            : 'describe',
        }));
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let sseBuffer = '';
      let accumulatedText = '';
      let receivedDone = false;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        sseBuffer += decoder.decode(value, { stream: true });

        let boundaryIdx = sseBuffer.indexOf('\n\n');
        while (boundaryIdx !== -1) {
          const rawBlock = sseBuffer.slice(0, boundaryIdx);
          sseBuffer = sseBuffer.slice(boundaryIdx + 2);

          let eventName = 'message';
          const dataLines: string[] = [];
          for (const line of rawBlock.split('\n')) {
            if (line.startsWith('event:')) {
              eventName = line.slice(6).trim();
            } else if (line.startsWith('data:')) {
              dataLines.push(line.slice(5).trim());
            }
          }

          if (dataLines.length > 0) {
            const payloadRaw = dataLines.join('\n');
            let payload: Record<string, unknown> | null = null;
            try {
              payload = JSON.parse(payloadRaw) as Record<string, unknown>;
            } catch {
              payload = null;
            }

            if (payload) {
              if (eventName === 'delta' && typeof payload.text === 'string') {
                accumulatedText += payload.text;
                setIsStreamingText(true);
                upsertAssistantMessage(accumulatedText);
              } else if (eventName === 'error') {
                throw new Error(
                  typeof payload.error === 'string'
                    ? payload.error
                    : 'Could not analyze your description. Please try again.',
                );
              } else if (eventName === 'done') {
                receivedDone = true;
                const finalReply =
                  typeof payload.reply === 'string' && payload.reply.trim()
                    ? payload.reply.trim()
                    : accumulatedText.trim();
                if (finalReply) {
                  upsertAssistantMessage(finalReply);
                }
                const isSufficient = Boolean(payload.isSufficient);
                const cleanedDescription =
                  typeof payload.cleanedDescription === 'string' &&
                  payload.cleanedDescription.trim()
                    ? payload.cleanedDescription.trim()
                    : textToAnalyze;
                const suggestedName =
                  typeof payload.suggestedName === 'string' &&
                  payload.suggestedName.trim()
                    ? payload.suggestedName.trim()
                    : '';

                onDraftChange((prev) => ({
                  ...prev,
                  combinedDescription: cleanedDescription,
                  suggestedName: suggestedName || prev.suggestedName,
                  step: isSufficient
                    ? prev.step === 'describe'
                      ? 'language'
                      : prev.step
                    : 'describe',
                }));
              }
            }
          }

          boundaryIdx = sseBuffer.indexOf('\n\n');
        }
      }

      if (!receivedDone && !accumulatedText.trim()) {
        throw new Error('The assistant did not return a reply. Please try again.');
      }
    } catch (err) {
      if (hasInsertedAssistantMsg) {
        onDraftChange((prev) => ({
          ...prev,
          messages: prev.messages.filter((m) => m.id !== assistantMsgId),
        }));
      }
      if (timedOut) {
        setChatError('The assistant took too long (20s timeout). Please try again.');
      } else if (err instanceof Error && err.name === 'AbortError') {
        return;
      } else {
        setChatError(
          err instanceof Error
            ? err.message
            : 'Could not reach the assistant. Please try again.',
        );
      }
      setCanRetryAnalyze(true);
    } finally {
      window.clearTimeout(timeoutId);
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setIsAnalyzing(false);
      setIsStreamingText(false);
    }
  };

  const handlePlaySample = async (
    voiceId: GeminiVoiceId,
    langCode: RobotLanguageCode,
  ) => {
    if (!isSignedIn) {
      onRequireSignIn();
      return;
    }
    const key = `${voiceId}:${langCode}`;
    if (playingSampleKey === key) {
      stopAudio();
      return;
    }
    stopAudio();
    setSampleError('');

    let dataUrl = sampleCacheRef.current.get(key);
    if (!dataUrl) {
      setLoadingSampleKey(key);
      const controller = new AbortController();
      const timeoutId = window.setTimeout(
        () => controller.abort(),
        REQUEST_TIMEOUT_MS,
      );
      try {
        const token = await getIdToken();
        const res = await fetch('/api/robot/voice-sample', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ voiceId, languageCode: langCode }),
          signal: controller.signal,
        });
        const data = (await res.json()) as {
          audioBase64?: string;
          mimeType?: string;
          error?: string;
        };
        if (!res.ok || !data.audioBase64) {
          throw new Error(data.error || 'Could not load voice sample.');
        }
        dataUrl = `data:${data.mimeType || 'audio/wav'};base64,${data.audioBase64}`;
        sampleCacheRef.current.set(key, dataUrl);
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          setSampleError('Voice preview timed out. Please try again.');
        } else {
          setSampleError(
            err instanceof Error ? err.message : 'Could not play voice sample.',
          );
        }
        setLoadingSampleKey(null);
        return;
      } finally {
        window.clearTimeout(timeoutId);
        setLoadingSampleKey((curr) => (curr === key ? null : curr));
      }
    }

    const audio = new Audio(dataUrl);
    audioRef.current = audio;
    setPlayingSampleKey(key);
    audio.onended = () => {
      if (audioRef.current === audio) {
        audioRef.current = null;
        setPlayingSampleKey(null);
      }
    };
    audio.onerror = () => {
      if (audioRef.current === audio) {
        audioRef.current = null;
        setPlayingSampleKey(null);
        setSampleError('Could not play this audio sample.');
      }
    };
    try {
      await audio.play();
    } catch {
      audioRef.current = null;
      setPlayingSampleKey(null);
      setSampleError('Could not play audio. Please click Play again.');
    }
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = inputValue.trim();
    if (!trimmed || isAnalyzing || isReadingLink || isGenerating) {
      return;
    }
    if (!isSignedIn) {
      onRequireSignIn();
      return;
    }

    setChatError('');
    setCanRetryAnalyze(false);
    setIsLinkOpen(false);

    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      text: trimmed,
    };

    const nextCombined = draft.combinedDescription
      ? `${draft.combinedDescription}\n${trimmed}`
      : trimmed;

    onDraftChange((prev) => ({
      ...prev,
      messages: [...prev.messages, userMsg],
      combinedDescription: nextCombined,
    }));
    onInputChange('');

    await streamAnalyzeDescription(nextCombined);
  };

  const handleRetryAnalyze = async () => {
    if (!draft.combinedDescription.trim() || isAnalyzing || isReadingLink) {
      return;
    }
    await streamAnalyzeDescription(draft.combinedDescription);
  };

  const handleExtractWebsite = async (e: React.FormEvent) => {
    e.preventDefault();
    const rawUrl = linkInput.trim();
    if (!rawUrl || isReadingLink || isAnalyzing || isGenerating) {
      return;
    }
    if (!isSignedIn) {
      onRequireSignIn();
      return;
    }

    setLinkError('');
    setChatError('');
    setCanRetryAnalyze(false);

    const normalizedPreview = /^https?:\/\//i.test(rawUrl)
      ? rawUrl
      : `https://${rawUrl}`;

    onDraftChange((prev) => ({
      ...prev,
      messages: [
        ...prev.messages,
        {
          id: `u_url_${Date.now()}`,
          role: 'user',
          text: normalizedPreview,
        },
      ],
    }));

    setIsLinkOpen(false);
    setLinkInput('');
    setIsReadingLink(true);

    const controller = new AbortController();
    const timeoutId = window.setTimeout(
      () => controller.abort(),
      REQUEST_TIMEOUT_MS,
    );

    try {
      const token = await getIdToken();
      const res = await fetch('/api/robot/extract-url', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ url: rawUrl }),
        signal: controller.signal,
      });

      const data = (await res.json()) as Partial<ExtractUrlResponse> & {
        error?: string;
      };

      if (!res.ok || !data.description) {
        const msg =
          data.error ||
          'Could not read this website. Please paste your business details in the chat.';
        onDraftChange((prev) => ({
          ...prev,
          messages: [
            ...prev.messages,
            {
              id: `a_url_err_${Date.now()}`,
              role: 'assistant',
              text: msg,
            },
          ],
        }));
        return;
      }

      const extracted = data as ExtractUrlResponse;
      onDraftChange((prev) => {
        const mergedDescription = prev.combinedDescription
          ? `${prev.combinedDescription}\n${extracted.description}`.slice(0, 4000)
          : extracted.description;

        const nextCountryCode =
          extracted.extractedPhoneCountryCode &&
          isValidCountryCode(extracted.extractedPhoneCountryCode)
            ? extracted.extractedPhoneCountryCode
            : prev.phoneCountryCode;

        const nextPhoneNumber = extracted.extractedPhoneNumber
          ? extracted.extractedPhoneNumber
          : prev.phoneNumber;

        return {
          ...prev,
          sourceUrl: extracted.sourceUrl,
          combinedDescription: mergedDescription,
          suggestedName:
            extracted.suggestedName && extracted.suggestedName !== 'Voice Assistant'
              ? extracted.suggestedName
              : prev.suggestedName,
          phoneCountryCode: nextCountryCode,
          phoneNumber: nextPhoneNumber,
          step: extracted.isSufficient
            ? prev.step === 'describe'
              ? 'language'
              : prev.step
            : 'describe',
          messages: [
            ...prev.messages,
            {
              id: `a_url_${Date.now()}`,
              role: 'assistant',
              text: extracted.reply,
            },
          ],
        };
      });
    } catch (err) {
      const msg =
        err instanceof Error && err.name === 'AbortError'
          ? 'Reading the website took too long (20s timeout). Please paste your business details in the chat.'
          : 'Could not read this website. Please paste your business details in the chat.';
      onDraftChange((prev) => ({
        ...prev,
        messages: [
          ...prev.messages,
          {
            id: `a_url_err_${Date.now()}`,
            role: 'assistant',
            text: msg,
          },
        ],
      }));
    } finally {
      window.clearTimeout(timeoutId);
      setIsReadingLink(false);
    }
  };

  const handleConfirmLanguage = () => {
    stopAudio();
    const langLabel = LANGUAGE_LABELS[draft.languageCode];
    onDraftChange((prev) => ({
      ...prev,
      step: 'voice',
      phoneCountryCode:
        prev.phoneCountryCode || DEFAULT_COUNTRY_BY_LANGUAGE[prev.languageCode] || '+1',
      messages: [
        ...prev.messages,
        {
          id: `u_lang_${Date.now()}`,
          role: 'user',
          text: `${langLabel}`,
        },
        {
          id: `a_voice_${Date.now()}`,
          role: 'assistant',
          text: `Got it — your robot will speak ${langLabel}. Preview the voices below and choose one.`,
        },
      ],
    }));
  };

  const handleSelectVoice = (voiceId: GeminiVoiceId) => {
    stopAudio();
    const voice = getVoiceById(voiceId);
    onDraftChange((prev) => ({
      ...prev,
      voiceId,
      step: 'phone',
      phoneCountryCode:
        prev.phoneCountryCode || DEFAULT_COUNTRY_BY_LANGUAGE[prev.languageCode] || '+1',
      messages: [
        ...prev.messages,
        {
          id: `u_voice_${Date.now()}`,
          role: 'user',
          text: `${voice.name} (${voice.gender})`,
        },
        {
          id: `a_phone_${Date.now()}`,
          role: 'assistant',
          text: 'Now enter your company phone number. We will save it with your robot — phone calls are not connected yet.',
        },
      ],
    }));
  };

  const handleConfirmPhone = (e: React.FormEvent) => {
    e.preventDefault();
    const countryCode = (draft.phoneCountryCode || '+1').trim();
    const localNumber = draft.phoneNumber.trim();
    if (!isValidCountryCode(countryCode)) {
      setPhoneError('Please choose a valid country code.');
      return;
    }
    if (!isValidPhoneNumber(localNumber)) {
      setPhoneError('Please enter a valid phone number (6 to 15 digits).');
      return;
    }
    setPhoneError('');
    const formatted = formatPhoneDisplay(countryCode, localNumber);
    onDraftChange((prev) => ({
      ...prev,
      phoneCountryCode: countryCode,
      phoneNumber: localNumber,
      step: 'summary',
      messages: [
        ...prev.messages,
        {
          id: `u_phone_${Date.now()}`,
          role: 'user',
          text: formatted,
        },
        {
          id: `a_sum_${Date.now()}`,
          role: 'assistant',
          text: 'Here is a summary of your robot. You can edit any row before generating it.',
        },
      ],
    }));
  };

  const handleSaveDescriptionEdit = async () => {
    const trimmed = editDescription.trim();
    if (!trimmed) {
      setEditError('Please enter a description for your robot.');
      return;
    }
    setEditError('');
    setIsSavingEdit(true);
    try {
      const result = await analyzeDescriptionNonStreaming(trimmed);
      if (!result.isSufficient) {
        setEditError(result.reply);
        return;
      }
      const nextDescription = result.cleanedDescription || trimmed;
      const nextName = result.suggestedName || draft.suggestedName;
      if (mode === 'saved' && onSaveEdit) {
        await onSaveEdit({ description: nextDescription, name: nextName });
      }
      onDraftChange((prev) => ({
        ...prev,
        combinedDescription: nextDescription,
        suggestedName: nextName,
      }));
      setEditingField(null);
    } catch (err) {
      setEditError(
        err instanceof Error ? err.message : 'Could not validate description.',
      );
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleSaveLanguageEdit = async () => {
    stopAudio();
    setSampleError('');
    setEditError('');
    if (mode === 'saved' && onSaveEdit) {
      setIsSavingEdit(true);
      try {
        await onSaveEdit({ languageCode: editLanguage });
      } catch (err) {
        setEditError(
          err instanceof Error ? err.message : 'Could not update language.',
        );
        setIsSavingEdit(false);
        return;
      } finally {
        setIsSavingEdit(false);
      }
    }
    onDraftChange((prev) => ({
      ...prev,
      languageCode: editLanguage,
    }));
    setEditingField(null);
  };

  const handleSaveVoiceEdit = async (nextVoiceId: GeminiVoiceId) => {
    stopAudio();
    setEditError('');
    if (mode === 'saved' && onSaveEdit) {
      setIsSavingEdit(true);
      try {
        await onSaveEdit({ voiceId: nextVoiceId });
      } catch (err) {
        setEditError(
          err instanceof Error ? err.message : 'Could not update voice.',
        );
        setIsSavingEdit(false);
        return;
      } finally {
        setIsSavingEdit(false);
      }
    }
    onDraftChange((prev) => ({
      ...prev,
      voiceId: nextVoiceId,
    }));
    setEditingField(null);
  };

  const handleSavePhoneEdit = async () => {
    const cc = editPhoneCountryCode.trim();
    const num = editPhoneNumber.trim();
    if (!isValidCountryCode(cc)) {
      setEditError('Please select a valid country code.');
      return;
    }
    if (!isValidPhoneNumber(num)) {
      setEditError('Please enter a valid phone number (6 to 15 digits).');
      return;
    }
    setEditError('');
    if (mode === 'saved' && onSaveEdit) {
      setIsSavingEdit(true);
      try {
        await onSaveEdit({ phoneCountryCode: cc, phoneNumber: num });
      } catch (err) {
        setEditError(
          err instanceof Error ? err.message : 'Could not update phone number.',
        );
        setIsSavingEdit(false);
        return;
      } finally {
        setIsSavingEdit(false);
      }
    }
    onDraftChange((prev) => ({
      ...prev,
      phoneCountryCode: cc,
      phoneNumber: num,
    }));
    setEditingField(null);
  };

  const handleGenerateClick = async () => {
    if (!draft.voiceId || isGenerating) {
      return;
    }
    stopAudio();
    setChatError('');
    setIsGenerating(true);
    try {
      await onGenerateRobot({
        name: draft.suggestedName || 'Voice Assistant',
        description: draft.combinedDescription,
        languageCode: draft.languageCode,
        voiceId: draft.voiceId,
        phoneCountryCode: draft.phoneCountryCode,
        phoneNumber: draft.phoneNumber,
        sourceUrl: draft.sourceUrl,
        conversation: draft.messages,
      });
    } catch (err) {
      setChatError(
        err instanceof Error
          ? err.message
          : 'Could not save your robot. Please try again.',
      );
    } finally {
      setIsGenerating(false);
    }
  };

  const toggleLinkBar = () => {
    if (!isSignedIn) {
      onRequireSignIn();
      return;
    }
    setLinkError('');
    setIsLinkOpen((prev) => !prev);
  };

  const renderLinkPopover = () => {
    if (!isLinkOpen) {
      return null;
    }
    return (
      <form
        onSubmit={handleExtractWebsite}
        className="motion-screen-enter mb-2.5 flex w-full items-center gap-2 rounded-xl border border-[#e2e2e2] bg-white px-3 py-2 shadow-[0_2px_12px_rgba(0,0,0,0.04)]"
      >
        <Link2 size={15} strokeWidth={1.5} className="shrink-0 text-[#444242]" />
        <input
          ref={linkInputRef}
          type="text"
          inputMode="url"
          value={linkInput}
          onChange={(e) => {
            setLinkInput(e.target.value);
            if (linkError) setLinkError('');
          }}
          placeholder="Paste your website URL (https://example.com)"
          autoComplete="url"
          className="min-w-0 flex-1 bg-transparent text-[13px] font-normal text-[#1d1c1c] placeholder-[#8e8c8c] focus:outline-none"
        />
        <button
          type="submit"
          disabled={!linkInput.trim() || isReadingLink}
          className="motion-ui h-8 shrink-0 rounded-lg bg-[#1d1c1c] px-3 text-[13px] font-normal text-white hover:bg-black disabled:cursor-not-allowed disabled:bg-[#e2e2e2] disabled:text-[#8e8c8c] cursor-pointer"
        >
          Read site
        </button>
        <button
          type="button"
          onClick={() => {
            setIsLinkOpen(false);
            setLinkInput('');
            setLinkError('');
          }}
          aria-label="Close website link input"
          className="motion-ui flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[#444242] hover:bg-black/[0.04] hover:text-[#1d1c1c] cursor-pointer"
        >
          <X size={15} strokeWidth={1.5} />
        </button>
      </form>
    );
  };

  const renderInputBar = (placeholder: string) => {
    const busy = isAnalyzing || isReadingLink;
    const hasText = inputValue.trim().length > 0;
    return (
      <div className="w-full shrink-0">
        {renderLinkPopover()}
        {linkError && (
          <p role="alert" className="mb-2 px-2 text-[12px] font-normal text-[#b91c1c]">
            {linkError}
          </p>
        )}
        <form
          onSubmit={handleSendMessage}
          className="motion-ui flex w-full items-center h-[54px] rounded-full border border-[#e2e2e2] bg-white px-3 shadow-[0_2px_14px_rgba(0,0,0,0.04)] hover:border-[#d4d4d4] focus-within:border-[#c8c8c8] focus-within:shadow-[0_4px_20px_rgba(0,0,0,0.06)]"
        >
          <button
            type="button"
            onClick={toggleLinkBar}
            disabled={busy}
            aria-label="Add website link"
            aria-expanded={isLinkOpen}
            className={`motion-ui flex h-8 w-8 shrink-0 items-center justify-center rounded-full active:scale-[0.94] disabled:opacity-50 cursor-pointer ${
              isLinkOpen
                ? 'bg-[#f0f0f0] text-[#1d1c1c]'
                : 'text-[#444242] hover:bg-[#f5f5f5] hover:text-[#1d1c1c]'
            }`}
          >
            <Link2 size={17} strokeWidth={1.6} />
          </button>

          <input
            id="business-description"
            name="business-description"
            type="text"
            value={inputValue}
            onChange={(e) => onInputChange(e.target.value)}
            placeholder={placeholder}
            autoComplete="off"
            disabled={busy}
            className="flex-1 bg-transparent px-3 text-[14px] font-normal text-[#1d1c1c] placeholder-[#8e8c8c] focus:outline-none disabled:opacity-60"
          />

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              className="motion-ui flex h-8 w-8 items-center justify-center rounded-full text-[#444242] hover:bg-[#f5f5f5] hover:text-[#1d1c1c] active:scale-[0.94] cursor-pointer"
              aria-label="Voice mode"
            >
              <WaveformIcon />
            </button>

            <button
              type="submit"
              disabled={!hasText || busy}
              className={`motion-ui flex h-8 w-8 items-center justify-center rounded-full ${
                hasText && !busy
                  ? 'bg-[#1d1c1c] text-white hover:opacity-90 active:scale-[0.92] cursor-pointer'
                  : 'bg-[#e2e2e2] text-[#8e8c8c] cursor-not-allowed'
              }`}
              aria-label="Send"
            >
              {busy ? (
                <Loader2 size={15} className="animate-spin" />
              ) : (
                <ArrowUp size={16} strokeWidth={1.8} />
              )}
            </button>
          </div>
        </form>
      </div>
    );
  };

  const hasConversation = draft.messages.length > 0;

  // Initial clean state (matches the original screenshot, with + replaced by Link2 and Mic replaced by waveform icon)
  if (!hasConversation && mode === 'create') {
    return (
      <div className="flex flex-1 flex-col items-center justify-center px-4 sm:px-6 -translate-y-6 sm:-translate-y-8">
        <div className="w-full max-w-[680px] flex flex-col items-center">
          <h1 className="mb-6 text-center text-[22px] font-normal leading-snug tracking-normal text-[#1d1c1c]">
            What robot do you want to create?
          </h1>

          {renderInputBar('Describe your business...')}
        </div>
      </div>
    );
  }

  const renderVoiceCard = (
    langCode: RobotLanguageCode,
    selectedVoiceId: GeminiVoiceId | null,
    onSelect: (voiceId: GeminiVoiceId) => void,
    selectLabel = 'Select',
    disabled = false,
  ) => (
    <div className="w-full rounded-2xl border border-[#e5e5e5] bg-white p-4 shadow-[0_2px_12px_rgba(0,0,0,0.03)]">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <span className="text-[14px] font-normal text-[#1d1c1c]">
          Choose a voice ({LANGUAGE_LABELS[langCode]})
        </span>
        {sampleError && (
          <span role="alert" className="text-[12px] font-normal text-[#b91c1c]">
            {sampleError}
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {GEMINI_VOICES.map((voice) => {
          const sampleKey = `${voice.id}:${langCode}`;
          const isLoading = loadingSampleKey === sampleKey;
          const isPlaying = playingSampleKey === sampleKey;
          const isSelected = selectedVoiceId === voice.id;
          return (
            <div
              key={voice.id}
              className={`motion-ui flex items-center justify-between gap-3 rounded-xl border-[1.5px] bg-[#fafafa] px-3.5 py-2.5 ${
                isSelected ? 'border-[#1d1c1c] bg-white' : 'border-[#e5e5e5]'
              }`}
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-[14px] font-normal text-[#1d1c1c]">
                  {voice.name}
                </p>
                <p className="truncate text-[12px] font-normal text-[#71717a]">
                  {voice.gender} · {voice.tone}
                </p>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handlePlaySample(voice.id, langCode)}
                  aria-label={
                    isPlaying
                      ? `Stop ${voice.name} sample`
                      : `Play ${voice.name} sample`
                  }
                  disabled={isLoading || disabled}
                  className="motion-ui flex h-8 w-8 items-center justify-center rounded-full border border-[#e2e2e2] bg-white text-[#1d1c1c] hover:border-[#c8c8c8] active:scale-[0.94] disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer"
                >
                  {isLoading ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : isPlaying ? (
                    <Square size={12} fill="currentColor" strokeWidth={1.5} />
                  ) : (
                    <Play
                      size={13}
                      fill="currentColor"
                      strokeWidth={1.5}
                      className="ml-0.5"
                    />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => onSelect(voice.id)}
                  disabled={disabled}
                  className={`motion-ui h-8 rounded-lg px-3 text-[13px] font-normal active:scale-[0.96] disabled:opacity-60 cursor-pointer ${
                    isSelected
                      ? 'bg-[#1d1c1c] text-white'
                      : 'border border-[#e2e2e2] bg-white text-[#1d1c1c] hover:border-[#1d1c1c]'
                  }`}
                >
                  {isSelected ? 'Selected' : selectLabel}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );

  const selectedVoice = draft.voiceId ? getVoiceById(draft.voiceId) : null;
  const formattedPhone = formatPhoneDisplay(
    draft.phoneCountryCode,
    draft.phoneNumber,
  );

  return (
    <div className="mx-auto flex w-full max-w-[680px] flex-1 flex-col px-4 pb-5 sm:px-6 min-h-0">
      {mode === 'saved' && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3 border-b border-[#e5e5e5] pb-3">
          <div className="min-w-0">
            <p className="truncate text-[15px] font-normal text-[#1d1c1c]">
              {draft.suggestedName || 'Voice Assistant'}
            </p>
            <p className="text-[12px] font-normal text-[#71717a]">
              {savedIsActive
                ? 'Active — ready to answer calls'
                : 'Paused — will not answer calls'}
            </p>
          </div>
          {onToggleActive && (
            <RobotStatusSwitch
              isActive={savedIsActive}
              isSaving={isTogglingActive}
              onToggle={onToggleActive}
            />
          )}
        </div>
      )}

      {/* Scrollable conversation thread */}
      <div className="flex-1 overflow-y-auto pt-2 pb-6 space-y-5 select-text">
        {draft.messages.map((msg) => (
          <div
            key={msg.id}
            className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
          >
            {msg.role === 'user' ? (
              <div className="max-w-[85%] rounded-2xl bg-[#1d1c1c] px-4 py-2.5 text-[14px] font-normal leading-relaxed text-white whitespace-pre-wrap break-words">
                {msg.text}
              </div>
            ) : (
              <div className="max-w-[90%] text-[14px] font-normal leading-relaxed text-[#1d1c1c] whitespace-pre-wrap break-words">
                {msg.text}
              </div>
            )}
          </div>
        ))}

        {/* Immediate typing indicator while waiting for first streamed token or reading website */}
        {((isAnalyzing && !isStreamingText) || isReadingLink) && (
          <div className="flex justify-start">
            <TypingIndicator />
          </div>
        )}

        {/* Language picker card inside the chat */}
        {draft.step === 'language' && (
          <div className="motion-screen-enter w-full rounded-2xl border border-[#e5e5e5] bg-white p-4 shadow-[0_2px_12px_rgba(0,0,0,0.03)]">
            <p className="mb-3 text-[14px] font-normal text-[#1d1c1c]">
              Which language should your robot speak?
            </p>
            <div
              role="radiogroup"
              aria-label="Robot language"
              className="grid grid-cols-2 gap-2.5 sm:grid-cols-3"
            >
              {languages.map((lang) => {
                const isSelected = draft.languageCode === lang.code;
                return (
                  <button
                    key={lang.code}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    onClick={() =>
                      onDraftChange((prev) => ({
                        ...prev,
                        languageCode: lang.code,
                      }))
                    }
                    className={`motion-ui flex h-11 w-full items-center gap-2.5 rounded-lg border-[1.5px] bg-white px-3 text-[14px] font-normal text-[#1d1c1c] active:scale-[0.985] cursor-pointer ${
                      isSelected
                        ? 'border-[#1d1c1c]'
                        : 'border-[#e5e5e5] hover:border-[#c8c8c8]'
                    }`}
                  >
                    {renderFlag(lang.code)}
                    <span className="truncate font-normal">{lang.label}</span>
                  </button>
                );
              })}
            </div>
            <div className="mt-4 flex justify-end">
              <button
                type="button"
                onClick={handleConfirmLanguage}
                className="motion-ui h-9 rounded-lg bg-[#1d1c1c] px-4 text-[14px] font-normal text-white hover:bg-black active:scale-[0.97] cursor-pointer"
              >
                Continue
              </button>
            </div>
          </div>
        )}

        {/* Voice picker card inside the chat */}
        {draft.step === 'voice' && (
          <div className="motion-screen-enter">
            {renderVoiceCard(draft.languageCode, draft.voiceId, handleSelectVoice)}
          </div>
        )}

        {/* Company phone number step inside the chat */}
        {draft.step === 'phone' && (
          <form
            onSubmit={handleConfirmPhone}
            className="motion-screen-enter w-full rounded-2xl border border-[#e5e5e5] bg-white p-4 shadow-[0_2px_12px_rgba(0,0,0,0.03)]"
          >
            <label
              htmlFor="robot-company-phone"
              className="block mb-1 text-[14px] font-normal text-[#1d1c1c]"
            >
              Company phone number
            </label>
            <p className="mb-3 text-[12px] font-normal text-[#71717a]">
              Phone not connected yet
            </p>

            <div className="flex flex-col gap-2.5 sm:flex-row">
              <select
                aria-label="Country code"
                value={draft.phoneCountryCode}
                onChange={(e) => {
                  const val = e.target.value;
                  onDraftChange((prev) => ({ ...prev, phoneCountryCode: val }));
                  if (phoneError) setPhoneError('');
                }}
                className="motion-ui h-10 w-full sm:w-[155px] shrink-0 rounded-lg border border-[#e2e2e2] bg-white px-2.5 text-[14px] font-normal text-[#1d1c1c] focus:border-[#1d1c1c] focus:outline-none"
              >
                {COUNTRY_CODES.map((opt) => (
                  <option key={opt.code} value={opt.code}>
                    {opt.label}
                  </option>
                ))}
              </select>

              <input
                id="robot-company-phone"
                type="tel"
                value={draft.phoneNumber}
                onChange={(e) => {
                  const val = e.target.value;
                  onDraftChange((prev) => ({ ...prev, phoneNumber: val }));
                  if (phoneError) setPhoneError('');
                }}
                placeholder="712 345 678"
                autoComplete="tel-national"
                maxLength={32}
                className="motion-ui h-10 min-w-0 flex-1 rounded-lg border border-[#e2e2e2] bg-white px-3 text-[14px] font-normal text-[#1d1c1c] placeholder-[#8e8c8c] focus:border-[#1d1c1c] focus:outline-none"
              />
            </div>

            {phoneError && (
              <p role="alert" className="mt-2 text-[13px] font-normal text-[#b91c1c]">
                {phoneError}
              </p>
            )}

            <div className="mt-4 flex justify-end">
              <button
                type="submit"
                className="motion-ui h-9 rounded-lg bg-[#1d1c1c] px-4 text-[14px] font-normal text-white hover:bg-black active:scale-[0.97] cursor-pointer"
              >
                Continue
              </button>
            </div>
          </form>
        )}

        {/* Summary table with in-place Edit buttons */}
        {draft.step === 'summary' && selectedVoice && (
          <div className="motion-screen-enter space-y-4">
            <div className="overflow-hidden rounded-2xl border border-[#e5e5e5] bg-white shadow-[0_2px_12px_rgba(0,0,0,0.03)]">
              <table className="w-full border-collapse text-left text-[14px] font-normal">
                <tbody className="divide-y divide-[#f0f0f0]">
                  {/* Description row */}
                  <tr>
                    <th className="w-[120px] sm:w-[140px] align-top px-4 py-3.5 text-[14px] font-normal text-[#444242]">
                      Description
                    </th>
                    <td className="align-top px-3 py-3.5 text-[14px] font-normal text-[#1d1c1c]">
                      {editingField === 'description' ? (
                        <div className="space-y-2.5">
                          <textarea
                            value={editDescription}
                            onChange={(e) => {
                              setEditDescription(e.target.value);
                              if (editError) setEditError('');
                            }}
                            rows={4}
                            maxLength={4000}
                            className="motion-ui w-full rounded-lg border border-[#e2e2e2] bg-white p-2.5 text-[14px] font-normal leading-relaxed text-[#1d1c1c] focus:border-[#1d1c1c] focus:outline-none"
                          />
                          {editError && (
                            <p
                              role="alert"
                              className="text-[13px] font-normal text-[#b91c1c]"
                            >
                              {editError}
                            </p>
                          )}
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={handleSaveDescriptionEdit}
                              disabled={isSavingEdit}
                              className="motion-ui flex h-8 items-center gap-1.5 rounded-lg bg-[#1d1c1c] px-3 text-[13px] font-normal text-white hover:bg-black disabled:opacity-60 cursor-pointer"
                            >
                              {isSavingEdit ? (
                                <Loader2 size={13} className="animate-spin" />
                              ) : (
                                <Check size={13} strokeWidth={1.6} />
                              )}
                              <span>{isSavingEdit ? 'Checking...' : 'Save'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingField(null);
                                setEditError('');
                              }}
                              disabled={isSavingEdit}
                              className="motion-ui h-8 rounded-lg border border-[#e2e2e2] bg-white px-3 text-[13px] font-normal text-[#444242] hover:text-[#1d1c1c] cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <p className="leading-relaxed whitespace-pre-wrap break-words">
                          {draft.combinedDescription}
                        </p>
                      )}
                    </td>
                    <td className="w-[74px] align-top px-4 py-3 text-right">
                      {editingField !== 'description' && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditDescription(draft.combinedDescription);
                            setEditError('');
                            setEditingField('description');
                          }}
                          className="motion-ui inline-flex h-8 items-center gap-1 rounded-lg border border-[#e5e5e5] bg-white px-2.5 text-[13px] font-normal text-[#444242] hover:border-[#1d1c1c] hover:text-[#1d1c1c] cursor-pointer"
                        >
                          <Pencil size={12} strokeWidth={1.5} />
                          <span>Edit</span>
                        </button>
                      )}
                    </td>
                  </tr>

                  {/* Language row */}
                  <tr>
                    <th className="align-top px-4 py-3.5 text-[14px] font-normal text-[#444242]">
                      Language
                    </th>
                    <td className="align-top px-3 py-3.5 text-[14px] font-normal text-[#1d1c1c]">
                      {editingField === 'language' ? (
                        <div className="space-y-3">
                          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                            {languages.map((lang) => {
                              const isSelected = editLanguage === lang.code;
                              return (
                                <button
                                  key={lang.code}
                                  type="button"
                                  onClick={() => setEditLanguage(lang.code)}
                                  className={`motion-ui flex h-9 items-center gap-2 rounded-lg border-[1.5px] bg-white px-2.5 text-[13px] font-normal text-[#1d1c1c] cursor-pointer ${
                                    isSelected
                                      ? 'border-[#1d1c1c]'
                                      : 'border-[#e5e5e5] hover:border-[#c8c8c8]'
                                  }`}
                                >
                                  {renderFlag(lang.code)}
                                  <span className="truncate font-normal">
                                    {lang.label}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                          {editError && (
                            <p
                              role="alert"
                              className="text-[13px] font-normal text-[#b91c1c]"
                            >
                              {editError}
                            </p>
                          )}
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={handleSaveLanguageEdit}
                              disabled={isSavingEdit}
                              className="motion-ui flex h-8 items-center gap-1.5 rounded-lg bg-[#1d1c1c] px-3 text-[13px] font-normal text-white hover:bg-black disabled:opacity-60 cursor-pointer"
                            >
                              {isSavingEdit ? (
                                <Loader2 size={13} className="animate-spin" />
                              ) : (
                                <Check size={13} strokeWidth={1.6} />
                              )}
                              <span>Save</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingField(null);
                                setEditError('');
                              }}
                              disabled={isSavingEdit}
                              className="motion-ui h-8 rounded-lg border border-[#e2e2e2] bg-white px-3 text-[13px] font-normal text-[#444242] hover:text-[#1d1c1c] cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <span className="inline-flex items-center gap-2">
                          {renderFlag(draft.languageCode)}
                          <span>{LANGUAGE_LABELS[draft.languageCode]}</span>
                        </span>
                      )}
                    </td>
                    <td className="align-top px-4 py-3 text-right">
                      {editingField !== 'language' && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditLanguage(draft.languageCode);
                            setEditError('');
                            setEditingField('language');
                          }}
                          className="motion-ui inline-flex h-8 items-center gap-1 rounded-lg border border-[#e5e5e5] bg-white px-2.5 text-[13px] font-normal text-[#444242] hover:border-[#1d1c1c] hover:text-[#1d1c1c] cursor-pointer"
                        >
                          <Pencil size={12} strokeWidth={1.5} />
                          <span>Edit</span>
                        </button>
                      )}
                    </td>
                  </tr>

                  {/* Voice row */}
                  <tr>
                    <th className="align-top px-4 py-3.5 text-[14px] font-normal text-[#444242]">
                      Voice
                    </th>
                    <td className="align-top px-3 py-3.5 text-[14px] font-normal text-[#1d1c1c]">
                      {editingField === 'voice' ? (
                        <div className="space-y-2.5">
                          {renderVoiceCard(
                            draft.languageCode,
                            draft.voiceId,
                            handleSaveVoiceEdit,
                            'Use',
                            isSavingEdit,
                          )}
                          {editError && (
                            <p
                              role="alert"
                              className="text-[13px] font-normal text-[#b91c1c]"
                            >
                              {editError}
                            </p>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              stopAudio();
                              setEditError('');
                              setEditingField(null);
                            }}
                            disabled={isSavingEdit}
                            className="motion-ui h-8 rounded-lg border border-[#e2e2e2] bg-white px-3 text-[13px] font-normal text-[#444242] hover:text-[#1d1c1c] cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center gap-2.5">
                          <span>
                            {selectedVoice.name} · {selectedVoice.gender}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              handlePlaySample(selectedVoice.id, draft.languageCode)
                            }
                            disabled={
                              loadingSampleKey ===
                              `${selectedVoice.id}:${draft.languageCode}`
                            }
                            aria-label="Play selected voice sample"
                            className="motion-ui inline-flex h-7 items-center gap-1.5 rounded-full border border-[#e2e2e2] bg-[#fafafa] px-2.5 text-[12px] font-normal text-[#1d1c1c] hover:border-[#1d1c1c] cursor-pointer"
                          >
                            {loadingSampleKey ===
                            `${selectedVoice.id}:${draft.languageCode}` ? (
                              <Loader2 size={12} className="animate-spin" />
                            ) : playingSampleKey ===
                              `${selectedVoice.id}:${draft.languageCode}` ? (
                              <Square size={10} fill="currentColor" strokeWidth={1.5} />
                            ) : (
                              <Play size={11} fill="currentColor" strokeWidth={1.5} />
                            )}
                            <span>
                              {playingSampleKey ===
                              `${selectedVoice.id}:${draft.languageCode}`
                                ? 'Stop'
                                : 'Preview'}
                            </span>
                          </button>
                        </div>
                      )}
                    </td>
                    <td className="align-top px-4 py-3 text-right">
                      {editingField !== 'voice' && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditError('');
                            setEditingField('voice');
                          }}
                          className="motion-ui inline-flex h-8 items-center gap-1 rounded-lg border border-[#e5e5e5] bg-white px-2.5 text-[13px] font-normal text-[#444242] hover:border-[#1d1c1c] hover:text-[#1d1c1c] cursor-pointer"
                        >
                          <Pencil size={12} strokeWidth={1.5} />
                          <span>Edit</span>
                        </button>
                      )}
                    </td>
                  </tr>

                  {/* Company phone number row */}
                  <tr>
                    <th className="align-top px-4 py-3.5 text-[14px] font-normal text-[#444242]">
                      Phone
                    </th>
                    <td className="align-top px-3 py-3.5 text-[14px] font-normal text-[#1d1c1c]">
                      {editingField === 'phone' ? (
                        <div className="space-y-2.5">
                          <div className="flex flex-col gap-2 sm:flex-row">
                            <select
                              aria-label="Country code"
                              value={editPhoneCountryCode}
                              onChange={(e) => {
                                setEditPhoneCountryCode(e.target.value);
                                if (editError) setEditError('');
                              }}
                              className="motion-ui h-9 w-full sm:w-[140px] shrink-0 rounded-lg border border-[#e2e2e2] bg-white px-2 text-[13px] font-normal text-[#1d1c1c] focus:border-[#1d1c1c] focus:outline-none"
                            >
                              {COUNTRY_CODES.map((opt) => (
                                <option key={opt.code} value={opt.code}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                            <input
                              type="tel"
                              value={editPhoneNumber}
                              onChange={(e) => {
                                setEditPhoneNumber(e.target.value);
                                if (editError) setEditError('');
                              }}
                              placeholder="712 345 678"
                              maxLength={32}
                              className="motion-ui h-9 min-w-0 flex-1 rounded-lg border border-[#e2e2e2] bg-white px-3 text-[13px] font-normal text-[#1d1c1c] placeholder-[#8e8c8c] focus:border-[#1d1c1c] focus:outline-none"
                            />
                          </div>
                          <p className="text-[12px] font-normal text-[#71717a]">
                            Phone not connected yet
                          </p>
                          {editError && (
                            <p
                              role="alert"
                              className="text-[13px] font-normal text-[#b91c1c]"
                            >
                              {editError}
                            </p>
                          )}
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={handleSavePhoneEdit}
                              disabled={isSavingEdit}
                              className="motion-ui flex h-8 items-center gap-1.5 rounded-lg bg-[#1d1c1c] px-3 text-[13px] font-normal text-white hover:bg-black disabled:opacity-60 cursor-pointer"
                            >
                              {isSavingEdit ? (
                                <Loader2 size={13} className="animate-spin" />
                              ) : (
                                <Check size={13} strokeWidth={1.6} />
                              )}
                              <span>Save</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingField(null);
                                setEditError('');
                              }}
                              disabled={isSavingEdit}
                              className="motion-ui h-8 rounded-lg border border-[#e2e2e2] bg-white px-3 text-[13px] font-normal text-[#444242] hover:text-[#1d1c1c] cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-0.5">
                          <p className="text-[14px] font-normal text-[#1d1c1c]">
                            {formattedPhone || 'Not added yet'}
                          </p>
                          <p className="text-[12px] font-normal text-[#71717a]">
                            Phone not connected yet
                          </p>
                        </div>
                      )}
                    </td>
                    <td className="align-top px-4 py-3 text-right">
                      {editingField !== 'phone' && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditPhoneCountryCode(
                              draft.phoneCountryCode ||
                                DEFAULT_COUNTRY_BY_LANGUAGE[draft.languageCode] ||
                                '+1',
                            );
                            setEditPhoneNumber(draft.phoneNumber || '');
                            setEditError('');
                            setEditingField('phone');
                          }}
                          className="motion-ui inline-flex h-8 items-center gap-1 rounded-lg border border-[#e5e5e5] bg-white px-2.5 text-[13px] font-normal text-[#444242] hover:border-[#1d1c1c] hover:text-[#1d1c1c] cursor-pointer"
                        >
                          <Pencil size={12} strokeWidth={1.5} />
                          <span>Edit</span>
                        </button>
                      )}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            {sampleError && editingField !== 'voice' && (
              <p role="alert" className="text-[13px] font-normal text-[#b91c1c]">
                {sampleError}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              {mode === 'saved' ? (
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      if (!savedIsActive) return;
                      stopAudio();
                      onTestCallSaved?.();
                    }}
                    disabled={editingField !== null || !savedIsActive}
                    title={
                      savedIsActive
                        ? 'Start a test call'
                        : 'Turn the robot on to answer calls'
                    }
                    className="motion-ui flex h-10 items-center justify-center gap-2 rounded-lg bg-[#1d1c1c] px-5 text-[14px] font-normal text-white hover:bg-black active:scale-[0.985] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
                  >
                    <Phone size={15} strokeWidth={1.5} />
                    <span>Test call</span>
                  </button>

                  {onRequestDeleteSaved && (
                    <button
                      type="button"
                      onClick={() => {
                        stopAudio();
                        onRequestDeleteSaved();
                      }}
                      className="motion-ui inline-flex h-10 items-center gap-1.5 rounded-lg border border-[#e5e5e5] bg-white px-4 text-[14px] font-normal text-[#71717a] hover:border-[#b91c1c]/40 hover:text-[#b91c1c] active:scale-[0.985] cursor-pointer"
                    >
                      <Trash2 size={14} strokeWidth={1.5} />
                      <span>Delete robot</span>
                    </button>
                  )}
                </div>
              ) : (
                <button
                  type="button"
                  onClick={handleGenerateClick}
                  disabled={isGenerating || editingField !== null}
                  className="motion-ui flex h-10 items-center justify-center gap-2 rounded-lg bg-[#1d1c1c] px-5 text-[14px] font-normal text-white hover:bg-black active:scale-[0.985] disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer"
                >
                  {isGenerating && <Loader2 size={15} className="animate-spin" />}
                  <span>
                    {isGenerating ? 'Generating robot...' : 'Generate robot'}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  stopAudio();
                  setEditingField(null);
                  setChatError('');
                  setSampleError('');
                  onReset();
                }}
                disabled={isGenerating}
                className="motion-ui inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-[13px] font-normal text-[#444242] hover:text-[#1d1c1c] cursor-pointer"
              >
                <RotateCcw size={14} strokeWidth={1.5} />
                <span>{mode === 'saved' ? 'New robot' : 'Start over'}</span>
              </button>
            </div>

            {mode === 'saved' && publicLinkSlot}
          </div>
        )}

        {chatError && (
          <div className="flex flex-wrap items-center gap-3">
            <p role="alert" className="text-[13px] font-normal text-[#b91c1c]">
              {chatError}
            </p>
            {canRetryAnalyze && (
              <button
                type="button"
                onClick={handleRetryAnalyze}
                disabled={isAnalyzing}
                className="motion-ui h-8 rounded-lg border border-[#e2e2e2] bg-white px-3 text-[13px] font-normal text-[#1d1c1c] hover:border-[#1d1c1c] cursor-pointer"
              >
                Retry
              </button>
            )}
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Bottom pinned input bar (active during description gathering) */}
      {draft.step === 'describe' &&
        mode === 'create' &&
        renderInputBar('Add more details about your business...')}
    </div>
  );
}
