'use client';

import { useEffect, useState } from 'react';
import { ProviderConfig } from '@/components/ProviderConfig';
import { loadConfig } from '@/lib/store';

/**
 * Phase 2 page glue: on first mount, check whether a provider config is
 * persisted. If `loadConfig()` returns `null`, the ProviderConfig dialog
 * auto-opens (design §K6 "no config = open").
 */
export default function Page() {
  // `null` = not-yet-checked (SSR / first render). After the mount effect
  // resolves, this becomes `true` (show dialog) or `false` (hide).
  const [showConfig, setShowConfig] = useState<boolean | null>(null);

  useEffect(() => {
    setShowConfig(loadConfig() === null);
  }, []);

  return (
    <main data-testid="app-root">
      {showConfig === true && (
        <ProviderConfig onSaved={() => setShowConfig(false)} />
      )}
    </main>
  );
}
