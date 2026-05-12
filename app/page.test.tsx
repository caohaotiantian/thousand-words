import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import Page from './page';

afterEach(() => {
  cleanup();
});

describe('app/page', () => {
  it('mounts without throwing and exposes the data-testid="app-root" element', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<Page />);
    expect(screen.getByTestId('app-root')).toBeInTheDocument();
    expect(errorSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});
