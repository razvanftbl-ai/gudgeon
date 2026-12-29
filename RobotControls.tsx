/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect } from 'react';
import { Loader2 } from 'lucide-react';

interface RobotStatusSwitchProps {
  isActive: boolean;
  disabled?: boolean;
  isSaving?: boolean;
  onToggle: (nextActive: boolean) => void;
}

export function RobotStatusSwitch({
  isActive,
  disabled = false,
  isSaving = false,
  onToggle,
}: RobotStatusSwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={isActive}
      aria-label={isActive ? 'Robot is Active. Click to pause.' : 'Robot is Paused. Click to activate.'}
      disabled={disabled || isSaving}
      onClick={(e) => {
        e.stopPropagation();
        onToggle(!isActive);
      }}
      className="motion-ui inline-flex h-8 shrink-0 items-center gap-2 rounded-full border border-[#e5e5e5] bg-white pl-1.5 pr-3 text-[13px] font-normal hover:border-[#c8c8c8] active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer"
    >
      <span
        className={`motion-ui relative inline-flex h-[18px] w-[32px] shrink-0 items-center rounded-full ${
          isActive ? 'bg-[#1d1c1c]' : 'bg-[#d8d8d8]'
        }`}
        aria-hidden="true"
      >
        <span
          className={`motion-ui inline-block h-3.5 w-3.5 rounded-full bg-white shadow-[0_1px_2px_rgba(0,0,0,0.18)] ${
            isActive ? 'translate-x-[16px]' : 'translate-x-[2px]'
          }`}
        />
      </span>
      <span className={isActive ? 'text-[#1d1c1c]' : 'text-[#71717a]'}>
        {isActive ? 'Active' : 'Paused'}
      </span>
    </button>
  );
}

interface DeleteRobotDialogProps {
  robotName: string | null;
  isDeleting: boolean;
  error?: string;
  onCancel: () => void;
  onConfirm: () => void;
}

export function DeleteRobotDialog({
  robotName,
  isDeleting,
  error = '',
  onCancel,
  onConfirm,
}: DeleteRobotDialogProps) {
  useEffect(() => {
    if (!robotName) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isDeleting) {
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [robotName, isDeleting, onCancel]);

  if (!robotName) {
    return null;
  }

  return (
    <div
      className="motion-backdrop-enter fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-[2px] p-4"
      onClick={() => {
        if (!isDeleting) onCancel();
      }}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="delete-robot-title"
        onClick={(e) => e.stopPropagation()}
        className="motion-modal-enter w-full max-w-[360px] rounded-2xl border border-[#e5e5e5] bg-white p-6 shadow-2xl"
      >
        <p
          id="delete-robot-title"
          className="text-[15px] font-normal leading-relaxed text-[#1d1c1c]"
        >
          Delete this robot? This cannot be undone.
        </p>
        <p className="mt-1.5 text-[13px] font-normal text-[#71717a] break-words">
          {robotName}
        </p>

        {error && (
          <p role="alert" className="mt-3 text-[13px] font-normal text-[#b91c1c]">
            {error}
          </p>
        )}

        <div className="mt-5 flex items-center justify-end gap-2.5">
          <button
            type="button"
            disabled={isDeleting}
            onClick={onCancel}
            className="motion-ui h-9 rounded-lg border border-[#e5e5e5] bg-white px-4 text-[13px] font-normal text-[#444242] hover:border-[#c8c8c8] hover:text-[#1d1c1c] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={isDeleting}
            onClick={onConfirm}
            className="motion-ui inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#b91c1c] px-4 text-[13px] font-normal text-white hover:bg-[#991b1b] active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer"
          >
            {isDeleting && <Loader2 size={14} className="animate-spin" />}
            <span>Delete robot</span>
          </button>
        </div>
      </div>
    </div>
  );
}
