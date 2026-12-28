import { ShieldCheck } from 'lucide-react';
import type { Metadata } from 'next';
import { ThemeToggle } from '@/components/theme-toggle';
import { LoginForm } from './login-form';

export const metadata: Metadata = { title: 'Sign in' };

export default function LoginPage() {
  return (
    <main className="relative flex min-h-screen items-center justify-center bg-canvas p-6">
      <div className="absolute right-4 top-4"><ThemeToggle /></div>
      <div className="w-full max-w-sm">
        <div className="mb-6 flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand text-on-brand shadow-sm">
            <ShieldCheck aria-hidden className="h-6 w-6" />
          </span>
          <div className="leading-tight">
            <p className="text-base font-bold">MEP Assurance</p>
            <p className="text-xs text-muted">Maintenance assurance</p>
          </div>
        </div>
        <div className="rounded-2xl border border-line bg-surface p-6 shadow-[var(--shadow-card)]">
          <h1 className="text-xl font-bold tracking-tight">Sign in</h1>
          <p className="mt-1 text-sm text-muted">Use the account your administrator created.</p>
          <LoginForm />
        </div>
      </div>
    </main>
  );
}
