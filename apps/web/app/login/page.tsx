import type { Metadata } from 'next';
import { LoginForm } from './login-form';

export const metadata: Metadata = { title: 'Sign in' };

export default function LoginPage() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-side p-6">
      <div className="w-full max-w-sm rounded-xl border border-line bg-white p-6 shadow-sm">
        <h1 className="text-lg font-semibold">MEP Maintenance Assurance</h1>
        <p className="mt-1 text-sm text-slate-600">Sign in with the account your administrator created.</p>
        <LoginForm />
      </div>
    </main>
  );
}
