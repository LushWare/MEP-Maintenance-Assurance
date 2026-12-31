'use client';

import Image from 'next/image';
import { useState } from 'react';
import { cx } from './ui';

type Step = { when: string; img: string; w: number; h: number; text: string; tag?: string; alert?: boolean };

const WITHOUT: Step[] = [
  { when: 'Monday', img: '/illustrations/checklist.png', w: 416, h: 416, text: 'The air conditioning is serviced. The record says: done.' },
  { when: 'Tuesday', img: '/illustrations/dirty-coil.png', w: 556, h: 411, text: 'The cooling coil is still full of dirt. Nobody knows.' },
  { when: 'Friday, 10:00', img: '/illustrations/or-too-warm.png', w: 463, h: 413, text: 'The operating room gets too warm during surgery.', alert: true },
  { when: 'Friday, 11:00', img: '/illustrations/calendar-cancelled.png', w: 326, h: 381, text: 'The next operations are postponed.', alert: true },
];

const WITH: Step[] = [
  { when: 'Monday', img: '/illustrations/calendar-plan.png', w: 326, h: 381, text: 'Surgery is planned for Friday, so this room comes first.', tag: 'Context Awareness' },
  { when: 'Tuesday', img: '/illustrations/coil-vision-scan.png', w: 546, h: 411, text: 'A photo shows the dirt. The work is not accepted.', tag: 'Quality Verification' },
  { when: 'Wednesday', img: '/illustrations/coil-verified.png', w: 396, h: 352, text: 'The coil is cleaned. Readings show it works.', tag: 'Reliability Intelligence' },
  { when: 'Friday, 10:00', img: '/illustrations/or-ready.png', w: 463, h: 413, text: 'The surgery goes ahead. The proof is on file.', tag: 'Compliance Assurance' },
];

/** Side-by-side "same week" story from the pitch deck, switchable between today and with HVACtor. */
export function FridayStory() {
  const [withHvactor, setWithHvactor] = useState(true);
  const steps = withHvactor ? WITH : WITHOUT;

  return (
    <div data-reveal className="mt-28 rounded-[2rem] bg-mist p-6 ring-1 ring-line sm:p-10">
      <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-ocean">Same Hospital, Same Week</p>
          <h3 className="mt-3 text-3xl font-extrabold tracking-tight text-navy-900 sm:text-4xl">
            {withHvactor ? 'The same Friday, with HVACtor.' : 'The same Friday, without assurance.'}
          </h3>
        </div>
        <div role="tablist" aria-label="Compare the week" className="inline-flex self-start rounded-full bg-white p-1 ring-1 ring-line">
          {[
            { on: false, label: 'Without HVACtor' },
            { on: true, label: 'With HVACtor' },
          ].map((t) => (
            <button
              key={t.label}
              role="tab"
              type="button"
              aria-selected={withHvactor === t.on}
              onClick={() => setWithHvactor(t.on)}
              className={cx(
                'rounded-full px-5 py-2.5 text-sm font-bold transition',
                withHvactor === t.on
                  ? t.on
                    ? 'bg-navy-900 text-white shadow'
                    : 'bg-amber text-navy-950 shadow'
                  : 'text-slate hover:text-navy-900',
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <ol className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {steps.map((s, i) => (
          <li
            key={`${withHvactor}-${s.when}`}
            className={cx(
              'flex flex-col rounded-3xl p-6 ring-1 transition-all duration-500',
              s.alert ? 'bg-amber/[0.08] ring-amber/30' : 'bg-white ring-line',
              withHvactor && i === 3 && 'bg-sky-50 ring-sky-400',
            )}
          >
            <span className={cx('text-sm font-bold', s.alert ? 'text-amber-deep' : 'text-ocean')}>{s.when}</span>
            <div className="my-5 flex h-36 items-center justify-center">
              <Image src={s.img} alt="" width={s.w} height={s.h} className="max-h-36 w-auto object-contain" />
            </div>
            <p className="flex-1 text-[15px] leading-relaxed text-navy-900">{s.text}</p>
            {s.tag && (
              <span className="mt-5 rounded-full bg-navy-900 px-4 py-2 text-center text-xs font-semibold text-white">
                {s.tag}
              </span>
            )}
          </li>
        ))}
      </ol>

      <p className="mt-8 text-center text-2xl font-extrabold text-navy-900">
        {withHvactor ? (
          <>
            The problem is found on <span className="text-ocean">Tuesday</span>, not on Friday.
          </>
        ) : (
          <>
            The problem is found on <span className="text-amber-deep">Friday</span>, in the middle of surgery.
          </>
        )}
      </p>
      <p className="mt-2 text-center text-xs text-slate/80">
        Example story showing the planned product. The assurance functions are not finished yet.
      </p>
    </div>
  );
}
