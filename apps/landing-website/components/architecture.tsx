'use client';

import Link from 'next/link';
import { ArrowRight, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { cx } from './ui';

type Layer = {
  n: number;
  name: string;
  owner: 'HVACtor' | 'Customer';
  summary: string;
  items: Array<{ label: string; q?: string }>;
};

const LAYERS: Layer[] = [
  {
    n: 5,
    name: 'Applications',
    owner: 'HVACtor',
    summary: 'What the facility team sees: one clear answer per site, per asset and per contractor, with the next action.',
    items: [
      { label: 'Assurance Dashboard' },
      { label: 'Multi-Site View' },
      { label: 'Contractor Scorecard' },
      { label: 'Reliability View' },
      { label: 'Risk Reports' },
      { label: 'Alerts and Actions' },
    ],
  },
  {
    n: 4,
    name: 'Assurance Engine',
    owner: 'HVACtor',
    summary:
      'The core. Seven checks run in a chain for every job and every asset. Each one answers a single question, and every verdict can be traced back to its evidence.',
    items: [
      { label: 'Context Awareness', q: 'What is it for?' },
      { label: 'Maintenance Compliance', q: 'Due and done?' },
      { label: 'Work Verification', q: 'Proven?' },
      { label: 'Quality Intelligence', q: 'Done well?' },
      { label: 'Asset Reliability', q: 'Healthier?' },
      { label: 'Operational Risk', q: 'What is at stake?' },
      { label: 'Contractor Performance', q: 'Who delivers?' },
    ],
  },
  {
    n: 3,
    name: 'Integration',
    owner: 'HVACtor',
    summary: 'Reads from the systems the customer already runs, cleans the data, and maps every record to the same physical asset.',
    items: [
      { label: 'API Connectors' },
      { label: 'Data Ingestion' },
      { label: 'Asset Sync' },
      { label: 'Event Processing' },
      { label: 'Normalization' },
      { label: 'Identity Mapping' },
      { label: 'History' },
    ],
  },
  {
    n: 2,
    name: 'Existing Data',
    owner: 'Customer',
    summary: 'Stays in place. HVACtor connects to it and does not replace it.',
    items: [
      { label: 'BMS' },
      { label: 'IoT Sensors' },
      { label: 'CMMS' },
      { label: 'EAM' },
      { label: 'FSM' },
      { label: 'ERP' },
      { label: 'Contractors' },
    ],
  },
  {
    n: 1,
    name: 'Physical Assets',
    owner: 'Customer',
    summary: 'The equipment people depend on.',
    items: [
      { label: 'HVAC Equipment' },
      { label: 'MEP Systems' },
      { label: 'Industrial Machinery' },
      { label: 'Building Infrastructure' },
      { label: 'Utilities' },
    ],
  },
];

/** The five-layer product architecture from the pitch deck. Hover or tap a layer to read about it. */
export function Architecture() {
  const [active, setActive] = useState(4);

  return (
    <div data-reveal className="mt-28">
      <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-end">
        <div className="max-w-2xl">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-sky-300">Product Architecture</p>
          <h3 className="mt-3 text-3xl font-extrabold tracking-tight text-white sm:text-4xl">
            Five layers turn equipment data into decisions.
          </h3>
          <p className="mt-4 text-slate-300">
            Read it from the bottom up: we take the data a facility already has, check it, and show the team what to do.
          </p>
        </div>
        <p className="text-sm text-slate-400">Hover or tap a layer.</p>
      </div>

      <div className="mt-10 space-y-3">
        {LAYERS.map((layer) => {
          const isActive = active === layer.n;
          const engine = layer.n === 4;
          return (
            <div key={layer.n}>
              {layer.n === 2 && (
                <div className="my-6 flex items-center gap-4 text-xs font-semibold text-slate-400">
                  <span className="h-px flex-1 bg-white/15" />
                  Customer systems below this line stay in place
                  <span className="h-px flex-1 bg-white/15" />
                </div>
              )}
              <div
                role="button"
                tabIndex={0}
                onMouseEnter={() => setActive(layer.n)}
                onFocus={() => setActive(layer.n)}
                onClick={() => setActive(layer.n)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setActive(layer.n);
                  }
                }}
                aria-expanded={isActive}
                className={cx(
                  'w-full cursor-pointer rounded-2xl border p-4 text-left outline-none transition-all duration-300 focus-visible:ring-2 focus-visible:ring-sky-300 sm:p-5',
                  isActive
                    ? engine
                      ? 'border-sky-400 bg-sky-400/[0.12] shadow-[0_0_60px_-20px] shadow-sky-400'
                      : 'border-sky-400/50 bg-white/[0.07]'
                    : 'border-white/10 bg-white/[0.02] hover:border-white/25',
                )}
              >
                <div className="flex flex-col gap-4 lg:flex-row lg:items-center">
                  <div className="flex w-56 shrink-0 items-center gap-3">
                    <span
                      className={cx(
                        'grid size-9 place-items-center rounded-lg text-sm font-extrabold',
                        layer.owner === 'HVACtor' ? 'bg-sky-400 text-navy-950' : 'bg-white/10 text-white',
                      )}
                    >
                      {layer.n}
                    </span>
                    <div>
                      <p className="font-bold text-white">{layer.name}</p>
                      <p className={cx('text-[11px] font-semibold uppercase tracking-wider', layer.owner === 'HVACtor' ? 'text-sky-300' : 'text-slate-400')}>
                        {layer.owner}
                      </p>
                    </div>
                  </div>
                  <ul className="flex flex-1 flex-wrap gap-2">
                    {layer.items.map((it, i) => (
                      <li key={it.label} className="flex items-center gap-2">
                        <span
                          className={cx(
                            'rounded-xl px-3 py-2 text-sm',
                            engine ? 'border border-sky-400/50 bg-navy-900 text-white' : 'bg-white/[0.06] text-slate-200',
                          )}
                        >
                          <span className="block font-semibold">{it.label}</span>
                          {it.q && isActive && <span className="block text-xs text-sky-300">{it.q}</span>}
                        </span>
                        {engine && i < layer.items.length - 1 && <ChevronRight className="hidden size-4 text-sky-400/70 xl:block" />}
                      </li>
                    ))}
                  </ul>
                </div>
                <div className={cx('grid transition-all duration-300', isActive ? 'mt-4 grid-rows-[1fr]' : 'grid-rows-[0fr]')}>
                  <p className="overflow-hidden text-sm leading-relaxed text-slate-300 lg:pl-[15.5rem]">{layer.summary}</p>
                </div>
              </div>
            </div>
          );
        })}
      </div>
      <div className="mt-4 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <p className="text-xs text-slate-400">Product architecture plan. Layers 1 and 2 belong to the customer. Layers 3 to 5 are HVACtor.</p>
        <Link
          href="/assurance-engine"
          className="group inline-flex shrink-0 items-center gap-2 rounded-full border border-sky-400/50 bg-sky-400/10 px-5 py-2.5 text-sm font-bold text-sky-200 transition hover:border-sky-400 hover:text-white"
        >
          How the Assurance Engine is built <ArrowRight className="size-4 transition group-hover:translate-x-1" />
        </Link>
      </div>
    </div>
  );
}
