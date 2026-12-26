// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider, useTheme } from '@components/providers/theme-provider';
import { ToastProvider, useToast } from '@components/ui/toast';
import { EmptyState } from '@components/ui/empty-state';
import { ErrorState } from '@components/ui/error-state';
import { TableSkeleton } from '@components/ui/skeleton';
import { AcceptInviteForm } from '@features/auth/ui/accept-invite-form';
import { ForgotPasswordForm } from '@features/auth/ui/forgot-password-form';
import { LoginForm } from '@features/auth/ui/login-form';

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: vi.fn(),
    refresh: vi.fn(),
  }),
}));

function installMatchMediaMock(matchesDark = false) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: query.includes('dark') ? matchesDark : false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }),
  });
}

describe('Bhawani Auto Parts Auth UI & Design System', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    document.documentElement.classList.remove('dark');
    installMatchMediaMock(false);
  });

  afterEach(() => {
    cleanup();
  });

  it('renders a clean single common LoginForm without demo personas or hardcoded credentials', () => {
    render(
      <ThemeProvider>
        <ToastProvider>
          <LoginForm />
        </ToastProvider>
      </ThemeProvider>,
    );

    expect(screen.getByText('Sign in')).toBeInTheDocument();
    expect(screen.getByLabelText('Work Email')).toBeInTheDocument();
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign In' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Forgot password?' })).toHaveAttribute(
      'href',
      '/forgot-password',
    );
    expect(screen.getByRole('link', { name: 'Activate account' })).toHaveAttribute(
      'href',
      '/accept-invite',
    );
    expect(screen.queryByText(/Role Access Personas/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Owner#2026!/i)).not.toBeInTheDocument();
  });

  it('renders forgot-password flow and dev token reset confirmation', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: { accepted: true, devResetTokenPreview: 'tok_reset_1234567890abcdef' },
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: { reset: true } }), { status: 200 }),
      );

    render(
      <ToastProvider>
        <ForgotPasswordForm />
      </ToastProvider>,
    );

    fireEvent.change(screen.getByLabelText('Work Email'), {
      target: { value: 'rahul.sharma@bhawaniauto.local' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send Reset Instructions' }));

    await waitFor(() => {
      expect(screen.getByText('Check your inbox')).toBeInTheDocument();
      expect(screen.getByText('tok_reset_1234567890abcdef')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText('New Password'), {
      target: { value: 'NewStrongPass#2026' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Password Reset' }));

    await waitFor(() => {
      expect(screen.getByRole('link', { name: 'Sign In Now' })).toBeInTheDocument();
    });
  });

  it('renders invite acceptance UI with Bhawani Auto Parts organisation branding', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: {
            email: 'priya.verma@bhawaniauto.local',
            organisationName: 'Bhawani Auto Parts Pvt. Ltd.',
            role: 'EMPLOYEE',
            employeeName: 'Priya Verma',
            expiresAt: '2026-12-19T00:00:00.000Z',
          },
        }),
        { status: 200 },
      ),
    );

    render(
      <ToastProvider>
        <AcceptInviteForm initialToken="invite_token_1234567890" />
      </ToastProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('Bhawani Auto Parts Pvt. Ltd.')).toBeInTheDocument();
      expect(screen.getByText(/Linking to Employee Profile: Priya Verma/i)).toBeInTheDocument();
    });
  });

  it('persists light and dark theme preferences across mounts', async () => {
    function ThemeProbe() {
      const { resolvedTheme, setTheme } = useTheme();
      return (
        <div>
          <span data-testid="theme-val">{resolvedTheme}</span>
          <button type="button" onClick={() => setTheme('dark')}>
            Set Dark
          </button>
        </div>
      );
    }

    const { unmount } = render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>,
    );

    fireEvent.click(screen.getByText('Set Dark'));
    expect(window.localStorage.getItem('bhawani_theme')).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    unmount();

    render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>,
    );
    await waitFor(() => {
      expect(screen.getByTestId('theme-val')).toHaveTextContent('dark');
      expect(document.documentElement.classList.contains('dark')).toBe(true);
    });
  });

  it('renders skeleton, empty state, error retry, and toast notification components', async () => {
    const onRetry = vi.fn();
    function ToastTrigger() {
      const { toast } = useToast();
      return (
        <button
          type="button"
          onClick={() => toast({ title: 'Saved cleanly', description: 'Record updated', variant: 'success' })}
        >
          Trigger Toast
        </button>
      );
    }

    render(
      <ToastProvider>
        <TableSkeleton rows={3} cols={3} />
        <EmptyState title="Empty Ledger" description="No entries found." />
        <ErrorState message="Simulated failure" code="ERR_500" onRetry={onRetry} />
        <ToastTrigger />
      </ToastProvider>,
    );

    expect(screen.getByLabelText('Loading table data')).toBeInTheDocument();
    expect(screen.getByText('Empty Ledger')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /retry request/i }));
    expect(onRetry).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Trigger Toast' }));
    await waitFor(() => {
      expect(screen.getByText('Saved cleanly')).toBeInTheDocument();
    });
  });
});
