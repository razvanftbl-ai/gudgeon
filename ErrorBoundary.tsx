/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error): void {
    console.error('Application error:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen w-screen items-center justify-center bg-[#f5f5f5] px-4 py-8 text-[#1d1c1c] font-normal">
          <div className="flex w-full max-w-[360px] flex-col items-center text-center">
            <h1 className="text-[22px] font-normal leading-snug text-[#1d1c1c]">
              Something went wrong
            </h1>
            <p className="mt-2 text-[14px] font-normal leading-relaxed text-[#444242]">
              Please refresh the page and try again.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="motion-ui mt-5 h-10 rounded-lg bg-[#1d1c1c] px-5 text-[14px] font-normal text-white hover:bg-black active:scale-[0.98] cursor-pointer"
            >
              Reload
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
