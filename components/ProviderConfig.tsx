'use client';

import { useEffect, useId, useState, type FormEvent, type ReactElement } from 'react';
import {
  saveConfig,
  loadConfig,
  type ProviderConfigState,
} from '@/lib/store';

/**
 * Provider config dialog (D3 + design §K6).
 *
 * On mount, prefills from `loadConfig()` when non-null. On submit, persists
 * the user-entered values in the exact `{__v: 1, provider, baseUrl, apiKey,
 * model}` shape. The submit path is the only place that writes; config
 * writes are immediate (not debounced) per design K6.
 */

type Provider = ProviderConfigState['provider'];

export interface ProviderConfigProps {
  /** Called after a successful save (used by app/page.tsx to close the dialog). */
  onSaved?: (config: ProviderConfigState) => void;
}

export function ProviderConfig({ onSaved }: ProviderConfigProps): ReactElement {
  const providerId = useId();
  const baseUrlId = useId();
  const apiKeyId = useId();
  const modelId = useId();

  const [provider, setProvider] = useState<Provider>('anthropic');
  const [baseUrl, setBaseUrl] = useState<string>('');
  const [apiKey, setApiKey] = useState<string>('');
  const [model, setModel] = useState<string>('');

  useEffect(() => {
    const existing = loadConfig();
    if (existing !== null) {
      setProvider(existing.provider);
      setBaseUrl(existing.baseUrl);
      setApiKey(existing.apiKey);
      setModel(existing.model);
    }
  }, []);

  const handleSubmit = (e: FormEvent<HTMLFormElement>): void => {
    e.preventDefault();
    const config: ProviderConfigState = {
      __v: 1,
      provider,
      baseUrl,
      apiKey,
      model,
    };
    saveConfig(config);
    onSaved?.(config);
  };

  return (
    <form
      onSubmit={handleSubmit}
      data-testid="provider-config"
      className="flex flex-col gap-3 p-4"
    >
      <label htmlFor={providerId} className="flex flex-col gap-1">
        <span>Provider</span>
        <select
          id={providerId}
          value={provider}
          onChange={(e) => setProvider(e.target.value as Provider)}
        >
          <option value="anthropic">anthropic</option>
          <option value="openai">openai</option>
        </select>
      </label>

      <label htmlFor={baseUrlId} className="flex flex-col gap-1">
        <span>Base URL</span>
        <input
          id={baseUrlId}
          type="text"
          value={baseUrl}
          onChange={(e) => setBaseUrl(e.target.value)}
        />
      </label>

      <label htmlFor={apiKeyId} className="flex flex-col gap-1">
        <span>API Key</span>
        <input
          id={apiKeyId}
          type="password"
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
        />
      </label>

      <label htmlFor={modelId} className="flex flex-col gap-1">
        <span>Model</span>
        <input
          id={modelId}
          type="text"
          value={model}
          onChange={(e) => setModel(e.target.value)}
        />
      </label>

      <button type="submit">Save</button>
    </form>
  );
}
