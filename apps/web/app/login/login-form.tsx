'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { buttonCls, inputCls } from '@/components/styles';
import { supabaseBrowser } from '@/lib/supabase/browser';

export function LoginForm() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setPending(true);
    setError(null);
    const { error } = await supabaseBrowser().auth.signInWithPassword({ email: String(form.get('email')), password: String(form.get('password')) });
    setPending(false);
    if (error) return setError(error.message);
    router.replace('/');
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} className="mt-6 space-y-4">
      <label className="block text-sm">
        <span className="mb-1.5 block font-medium text-soft">Email</span>
        <input name="email" type="email" autoComplete="email" required className={inputCls} />
      </label>
      <label className="block text-sm">
        <span className="mb-1.5 block font-medium text-soft">Password</span>
        <input name="password" type="password" autoComplete="current-password" required className={inputCls} />
      </label>
      {error && <p role="alert" className="text-sm text-bad">{error}</p>}
      <button disabled={pending} className={`${buttonCls} w-full`}>
        {pending ? 'Signing in…' : 'Sign in'}
      </button>
    </form>
  );
}
