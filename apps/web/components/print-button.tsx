'use client';
import { Printer } from 'lucide-react';
import { ghostButtonCls } from './styles';

export function PrintButton({ label = 'Print or save as PDF' }: { label?: string }) {
  return (
    <button type="button" onClick={() => window.print()} className={ghostButtonCls}>
      <Printer aria-hidden className="h-4 w-4" /> {label}
    </button>
  );
}
