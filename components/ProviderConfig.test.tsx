import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { ProviderConfig } from './ProviderConfig';
import * as store from '@/lib/store';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('components/ProviderConfig', () => {
  it('submit handler persists exact entered values in the saveConfig shape', () => {
    const saveSpy = vi.spyOn(store, 'saveConfig').mockImplementation(() => {});
    render(<ProviderConfig />);

    // Provider <select> is already 'anthropic' by default; we still set it
    // explicitly so the test asserts the value the user "entered".
    fireEvent.change(screen.getByLabelText(/provider/i), {
      target: { value: 'anthropic' },
    });
    fireEvent.change(screen.getByLabelText(/base url/i), {
      target: { value: 'https://example.test/v1' },
    });
    fireEvent.change(screen.getByLabelText(/api key/i), {
      target: { value: 'sk-abc' },
    });
    fireEvent.change(screen.getByLabelText(/model/i), {
      target: { value: 'claude-test' },
    });

    fireEvent.click(screen.getByRole('button', { name: /save/i }));

    expect(saveSpy).toHaveBeenCalledTimes(1);
    expect(saveSpy).toHaveBeenCalledWith({
      __v: 1,
      provider: 'anthropic',
      baseUrl: 'https://example.test/v1',
      apiKey: 'sk-abc',
      model: 'claude-test',
    });
  });
});
