import type { Metadata } from 'next';
import { Logo } from '@/components/Logo';
import { PasswordForm } from '@/components/PasswordForm';

export const metadata: Metadata = { title: 'Sign in' };

export default function Login() {
  return (
    <div className="editorial-grid min-h-screen">
      <div className="mx-auto max-w-md px-4 py-16 sm:py-20">
        <div className="flex justify-center">
          <Logo />
        </div>
        <h1 className="mt-8 text-center font-display text-3xl font-semibold">Sign in</h1>
        <p className="mt-2 text-center text-muted">This research workspace is protected with a password.</p>
        <div className="mt-8 rounded-xl border border-line bg-surface p-6 shadow-[0_8px_30px_rgba(0,0,0,0.08)]">
          <PasswordForm />
        </div>
      </div>
    </div>
  );
}
