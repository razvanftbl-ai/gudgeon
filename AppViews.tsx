/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
import { Bot, Trash2, ChevronDown, LogOut, Check, Phone, Loader2 } from 'lucide-react';
import type { SavedRobot } from '../services/robots';
import { formatPhoneDisplay } from '../shared/voices';
import { RobotStatusSwitch } from './RobotControls';

export type RobotEntry = SavedRobot;

export type RoleItem = {
  id: string;
  label: string;
};

export type LanguageItem = {
  code: string;
  label: string;
};

interface MyRobotsViewProps {
  robots: SavedRobot[];
  isLoading?: boolean;
  togglingRobotId?: string | null;
  languages: LanguageItem[];
  onCreateNew: () => void;
  onOpenRobot: (robot: SavedRobot) => void;
  onToggleActive: (robot: SavedRobot, nextActive: boolean) => void;
  onRequestDelete: (robot: SavedRobot) => void;
  onTestCall: (robot: SavedRobot) => void;
}

export function MyRobotsView({
  robots,
  isLoading = false,
  togglingRobotId = null,
  languages,
  onCreateNew,
  onOpenRobot,
  onToggleActive,
  onRequestDelete,
  onTestCall,
}: MyRobotsViewProps) {
  const getLanguageLabel = (code: string) =>
    languages.find((l) => l.code === code)?.label ?? 'English';

  const formatDate = (iso: string) => {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) {
      return '';
    }
    return date.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  };

  return (
    <div className="mx-auto flex w-full max-w-[680px] flex-1 flex-col px-4 pt-4 pb-12 sm:px-6">
      <div className="mb-6 flex items-center justify-between gap-4">
        <h1 className="text-[22px] font-normal leading-snug text-[#1d1c1c]">
          My robots
        </h1>
        {robots.length > 0 && (
          <button
            type="button"
            onClick={onCreateNew}
            className="motion-ui h-9 shrink-0 rounded-lg bg-[#1d1c1c] px-4 text-[14px] font-normal text-white hover:bg-black active:scale-[0.97] whitespace-nowrap cursor-pointer"
          >
            New robot
          </button>
        )}
      </div>

      {isLoading ? (
        <div className="flex flex-1 items-center justify-center py-16 text-[#444242]">
          <Loader2 size={18} className="animate-spin" />
        </div>
      ) : robots.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center py-16 text-center">
          <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl border border-[#e5e5e5] bg-white text-[#444242]">
            <Bot size={22} strokeWidth={1.5} />
          </div>
          <p className="text-[14px] font-normal text-[#1d1c1c]">
            No robots yet
          </p>
          <p className="mt-1 max-w-[320px] text-[14px] font-normal leading-relaxed text-[#444242]">
            Describe your business to create your first voice assistant.
          </p>
          <button
            type="button"
            onClick={onCreateNew}
            className="motion-ui mt-5 h-9 rounded-lg bg-[#1d1c1c] px-4 text-[14px] font-normal text-white hover:bg-black active:scale-[0.97] cursor-pointer"
          >
            Create a robot
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {robots.map((robot) => {
            const dateText = formatDate(robot.createdAt);
            const phoneDisplay =
              robot.phoneCountryCode && robot.phoneNumber
                ? formatPhoneDisplay(robot.phoneCountryCode, robot.phoneNumber)
                : '';
            return (
              <div
                key={robot.id}
                role="button"
                tabIndex={0}
                onClick={() => onOpenRobot(robot)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onOpenRobot(robot);
                  }
                }}
                aria-label={`Open ${robot.name} conversation`}
                className="motion-ui flex flex-col gap-3 rounded-xl border border-[#e5e5e5] bg-white p-4 shadow-[0_2px_10px_rgba(0,0,0,0.02)] hover:border-[#c8c8c8] focus-visible:border-[#1d1c1c] focus-visible:outline-none sm:flex-row sm:items-start sm:justify-between sm:gap-4 cursor-pointer"
              >
                <div className="min-w-0 flex-1">
                  <p className="text-[14px] font-normal text-[#1d1c1c] break-words">
                    {robot.name}
                  </p>
                  <p className="mt-1 text-[13px] font-normal leading-relaxed text-[#444242] line-clamp-2 break-words">
                    {robot.description}
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-[12px] font-normal text-[#71717a]">
                    <span>{getLanguageLabel(robot.languageCode)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{robot.voiceName}</span>
                    {phoneDisplay && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{phoneDisplay}</span>
                        <span aria-hidden="true">·</span>
                        <span>Phone not connected yet</span>
                      </>
                    )}
                    {dateText && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{dateText}</span>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap shrink-0 items-center gap-1.5 sm:justify-end">
                  <RobotStatusSwitch
                    isActive={robot.isActive}
                    isSaving={togglingRobotId === robot.id}
                    onToggle={(nextActive) => onToggleActive(robot, nextActive)}
                  />

                  <button
                    type="button"
                    disabled={!robot.isActive}
                    title={
                      robot.isActive
                        ? 'Start a test call'
                        : 'Turn the robot on to answer calls'
                    }
                    onClick={(e) => {
                      e.stopPropagation();
                      if (robot.isActive) {
                        onTestCall(robot);
                      }
                    }}
                    className="motion-ui inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#e5e5e5] bg-white px-3 text-[13px] font-normal text-[#1d1c1c] hover:border-[#1d1c1c] active:scale-[0.96] disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:border-[#e5e5e5] cursor-pointer"
                  >
                    <Phone size={13} strokeWidth={1.5} />
                    <span>Test call</span>
                  </button>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onRequestDelete(robot);
                    }}
                    aria-label={`Delete robot ${robot.name}`}
                    className="motion-ui inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-transparent px-2.5 text-[13px] font-normal text-[#71717a] hover:border-[#e5e5e5] hover:bg-black/[0.03] hover:text-[#b91c1c] active:scale-[0.96] cursor-pointer"
                  >
                    <Trash2 size={14} strokeWidth={1.5} />
                    <span>Delete robot</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

interface SettingsViewProps {
  name: string;
  role: string | null;
  language: string | null;
  email: string;
  isSignedIn: boolean;
  roles: RoleItem[];
  languages: LanguageItem[];
  renderFlag: (code: string) => React.ReactNode;
  onSave: (data: { name: string; role: string | null; language: string | null }) => Promise<void>;
  onSignOut: () => void;
}

export function SettingsView({
  name,
  role,
  language,
  email,
  isSignedIn,
  roles,
  languages,
  renderFlag,
  onSave,
  onSignOut,
}: SettingsViewProps) {
  const [draftName, setDraftName] = useState(name);
  const [draftRole, setDraftRole] = useState<string | null>(role);
  const [draftLanguage, setDraftLanguage] = useState<string | null>(language);
  const [isSaving, setIsSaving] = useState(false);
  const [isSaved, setIsSaved] = useState(false);
  const [saveError, setSaveError] = useState('');
  const timerRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    setDraftName(name);
  }, [name]);

  useEffect(() => {
    setDraftRole(role);
  }, [role]);

  useEffect(() => {
    setDraftLanguage(language);
  }, [language]);

  useEffect(() => {
    return () => window.clearTimeout(timerRef.current);
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draftName.trim();
    if (!trimmed) {
      setSaveError('Please enter your name.');
      return;
    }
    if (trimmed.length > 100) {
      setSaveError('Name must be 100 characters or fewer.');
      return;
    }
    setSaveError('');
    setIsSaving(true);
    try {
      await onSave({
        name: trimmed,
        role: draftRole,
        language: draftLanguage,
      });
      setIsSaved(true);
      window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setIsSaved(false), 2000);
    } catch {
      setSaveError('Could not save changes. Please try again.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-[540px] flex-1 flex-col px-4 pt-4 pb-12 sm:px-6">
      <h1 className="mb-6 text-[22px] font-normal leading-snug text-[#1d1c1c]">
        Settings
      </h1>

      <form
        onSubmit={handleSubmit}
        className="overflow-hidden rounded-2xl border border-[#e5e5e5] bg-white shadow-[0_2px_12px_rgba(0,0,0,0.03)]"
      >
        <div className="divide-y divide-[#f0f0f0]">
          {/* Name */}
          <div className="flex flex-col gap-2 p-5">
            <label
              htmlFor="settings-name"
              className="text-[14px] font-normal text-[#444242]"
            >
              Name
            </label>
            <input
              id="settings-name"
              type="text"
              value={draftName}
              maxLength={100}
              onChange={(e) => {
                setDraftName(e.target.value);
                if (saveError) setSaveError('');
              }}
              placeholder="Your name"
              className="motion-ui h-10 w-full rounded-lg border border-[#e5e5e5] bg-white px-3 text-[14px] font-normal text-[#1d1c1c] placeholder-[#8e8c8c] focus:border-[#1d1c1c] focus:outline-none"
            />
          </div>

          {/* Account Email */}
          {isSignedIn && email && (
            <div className="flex flex-col gap-1.5 p-5">
              <span className="text-[14px] font-normal text-[#444242]">
                Email
              </span>
              <span className="text-[14px] font-normal text-[#1d1c1c]">
                {email}
              </span>
            </div>
          )}

          {/* Role */}
          <div className="flex flex-col gap-2 p-5">
            <label
              htmlFor="settings-role"
              className="text-[14px] font-normal text-[#444242]"
            >
              Role
            </label>
            <select
              id="settings-role"
              value={draftRole ?? ''}
              onChange={(e) => setDraftRole(e.target.value || null)}
              className="motion-ui h-10 w-full rounded-lg border border-[#e5e5e5] bg-white px-3 text-[14px] font-normal text-[#1d1c1c] focus:border-[#1d1c1c] focus:outline-none"
            >
              <option value="">Select a role</option>
              {roles.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </div>

          {/* Business language */}
          <div className="flex flex-col gap-2.5 p-5">
            <div className="flex flex-col gap-0.5">
              <span className="text-[14px] font-normal text-[#444242]">
                Business language
              </span>
              <span className="text-[12px] font-normal text-[#71717a]">
                The language your voice assistant will speak. The app stays in English.
              </span>
            </div>

            <div
              role="radiogroup"
              aria-label="Business language"
              className="grid grid-cols-2 gap-2.5 sm:grid-cols-3"
            >
              {languages.map((lang) => {
                const isSelected = draftLanguage === lang.code;
                return (
                  <button
                    key={lang.code}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    onClick={() => setDraftLanguage(lang.code)}
                    className={`motion-ui flex h-10 w-full items-center gap-2 rounded-lg border-[1.5px] bg-white px-3 text-[14px] font-normal text-[#1d1c1c] active:scale-[0.985] cursor-pointer ${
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
          </div>
        </div>

        {/* Save Footer */}
        <div className="flex items-center justify-between gap-4 border-t border-[#f0f0f0] bg-[#fafafa] px-5 py-3.5">
          <div className="min-h-[20px]">
            {saveError ? (
              <span className="text-[13px] font-normal text-[#b91c1c]" role="alert">
                {saveError}
              </span>
            ) : (
              <span
                className={`motion-ui flex items-center gap-1.5 text-[14px] font-normal text-[#444242] ${
                  isSaved ? 'opacity-100' : 'opacity-0'
                }`}
                aria-live="polite"
              >
                <Check size={15} strokeWidth={1.6} />
                Saved
              </span>
            )}
          </div>

          <button
            type="submit"
            disabled={isSaving}
            className="motion-ui h-9 shrink-0 rounded-lg bg-[#1d1c1c] px-4 text-[14px] font-normal text-white hover:bg-black active:scale-[0.97] whitespace-nowrap cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {isSaving ? 'Saving...' : 'Save changes'}
          </button>
        </div>
      </form>

      {isSignedIn && (
        <div className="mt-4 flex justify-end">
          <button
            type="button"
            onClick={onSignOut}
            className="motion-ui flex h-9 items-center gap-2 rounded-lg border border-[#e5e5e5] bg-white px-4 text-[14px] font-normal text-[#444242] hover:border-[#c8c8c8] hover:text-[#1d1c1c] active:scale-[0.97] cursor-pointer"
          >
            <LogOut size={15} strokeWidth={1.5} />
            <span>Sign out</span>
          </button>
        </div>
      )}
    </div>
  );
}

const FAQ_ITEMS = [
  {
    question: 'How do I create a voice assistant?',
    answer:
      'Open New robot, describe your company and assistant in at least 4 sentences, pick a language and voice, review the summary, and press Generate robot.',
  },
  {
    question: 'Does the business language change the interface?',
    answer:
      'No. The language you select is only used for the voice assistant you create. The Gudgeon interface always stays in English.',
  },
  {
    question: 'Where are my settings and robots stored?',
    answer:
      'Your name, role, business language, and generated robots are saved privately in your account in Cloud Firestore. Passwords are handled only by Firebase Authentication.',
  },
  {
    question: 'Can I update my details or remove a robot later?',
    answer:
      'Yes. You can update your name, role, and business language anytime in Settings, and test or remove saved robots from My robots.',
  },
];

export function HelpView() {
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  return (
    <div className="mx-auto flex w-full max-w-[560px] flex-1 flex-col px-4 pt-4 pb-12 sm:px-6">
      <h1 className="mb-6 text-[22px] font-normal leading-snug text-[#1d1c1c]">
        Help
      </h1>

      <div className="overflow-hidden rounded-2xl border border-[#e5e5e5] bg-white shadow-[0_2px_12px_rgba(0,0,0,0.03)] divide-y divide-[#f0f0f0]">
        {FAQ_ITEMS.map((item, idx) => {
          const isOpen = openIndex === idx;
          return (
            <div key={item.question}>
              <button
                type="button"
                onClick={() => setOpenIndex(isOpen ? null : idx)}
                aria-expanded={isOpen}
                className="motion-ui flex w-full items-center justify-between gap-4 px-5 py-4 text-left text-[14px] font-normal text-[#1d1c1c] hover:bg-black/[0.015] cursor-pointer"
              >
                <span>{item.question}</span>
                <ChevronDown
                  size={16}
                  strokeWidth={1.5}
                  className={`motion-ui shrink-0 text-[#444242] ${
                    isOpen ? 'rotate-180 text-[#1d1c1c]' : 'rotate-0'
                  }`}
                />
              </button>

              <div className="motion-accordion" data-open={isOpen}>
                <div>
                  <p className="px-5 pb-4 text-[14px] font-normal leading-relaxed text-[#444242]">
                    {item.answer}
                  </p>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <p className="mt-5 text-[14px] font-normal text-[#71717a]">
        Need more help? Contact{' '}
        <a
          href="mailto:support@gudgeon.app"
          className="motion-ui text-[#1d1c1c] underline hover:opacity-75"
        >
          support@gudgeon.app
        </a>
      </p>
    </div>
  );
}
