import React, { useState, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { PublicCallView } from './components/PublicCallView.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { parseCallSlugFromPath } from './shared/publicLink.ts';
import './index.css';

function RootRouter() {
  const [publicSlug, setPublicSlug] = useState<string | null>(() =>
    parseCallSlugFromPath(window.location.pathname),
  );
  const [fromOwner, setFromOwner] = useState<boolean>(
    () => Boolean((window.history.state as { fromOwner?: boolean } | null)?.fromOwner),
  );

  useEffect(() => {
    const syncFromLocation = () => {
      setPublicSlug(parseCallSlugFromPath(window.location.pathname));
      setFromOwner(
        Boolean((window.history.state as { fromOwner?: boolean } | null)?.fromOwner),
      );
    };
    const handleOpenPublic = (e: Event) => {
      const slug = (e as CustomEvent<string>).detail;
      if (typeof slug === 'string' && slug) {
        setPublicSlug(slug);
        setFromOwner(true);
      }
    };
    window.addEventListener('popstate', syncFromLocation);
    window.addEventListener('gudgeon:open-public-call', handleOpenPublic);
    return () => {
      window.removeEventListener('popstate', syncFromLocation);
      window.removeEventListener('gudgeon:open-public-call', handleOpenPublic);
    };
  }, []);

  if (publicSlug) {
    return (
      <PublicCallView
        slug={publicSlug}
        onBack={
          fromOwner
            ? () => {
                window.history.back();
              }
            : undefined
        }
      />
    );
  }

  return <App />;
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <RootRouter />
  </ErrorBoundary>,
);
