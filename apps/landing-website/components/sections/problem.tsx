import Image from 'next/image';
import { Container, Footnote, Heading, Section, cx, delay } from '../ui';

const STORY = [
  {
    when: 'Monday',
    img: '/illustrations/checklist.png',
    w: 416,
    h: 416,
    text: 'The air conditioning is serviced. The record says: done.',
  },
  {
    when: 'Tuesday',
    img: '/illustrations/dirty-coil.png',
    w: 556,
    h: 411,
    text: 'The cooling coil is still full of dirt. Nobody knows.',
  },
  {
    when: 'Friday, 10:00',
    img: '/illustrations/or-too-warm.png',
    w: 463,
    h: 413,
    text: 'The operating room gets too warm during surgery.',
    alert: true,
  },
  {
    when: 'Friday, 11:00',
    img: '/illustrations/calendar-cancelled.png',
    w: 326,
    h: 381,
    text: 'The next operations are postponed.',
    alert: true,
  },
];

const GAPS = [
  {
    title: 'Proof',
    q: 'Was it really done, and done in order?',
    a: 'The coil was still dirty.',
    img: '/illustrations/checklist.png',
    w: 416,
    h: 416,
  },
  {
    title: 'Effect',
    q: 'Did it keep the equipment performing?',
    a: 'The room got too warm.',
    img: '/illustrations/condenser-chart.png',
    w: 429,
    h: 429,
  },
  {
    title: 'Risk',
    q: 'What needs attention first?',
    a: 'The operating room.',
    img: '/illustrations/risk-map.png',
    w: 450,
    h: 450,
  },
  {
    title: 'Context',
    q: 'What is the space used for right now?',
    a: 'Surgery on Friday.',
    img: '/illustrations/cold-room.png',
    w: 415,
    h: 415,
  },
];

export function Problem() {
  return (
    <Section id="problem" className="bg-gradient-to-b from-white to-mist">
      <Container>
        <div className="flex flex-col gap-8 lg:flex-row lg:items-end lg:justify-between">
          <Heading
            eyebrow="The Problem"
            title="Maintenance is recorded, not assured."
            lead="Facility software tracks whether a job was ticked off. It does not check whether the job was really done, or whether it worked. In critical buildings, that gap ends up hurting people."
          />
          <div data-reveal className="flex items-center gap-3 rounded-2xl bg-white px-4 py-3 shadow-sm ring-1 ring-line">
            <Image src="/illustrations/anna.png" alt="" width={48} height={48} className="size-12" />
            <p className="max-w-56 text-sm leading-snug text-slate">
              Meet <strong className="text-navy-900">Anna</strong>, facility manager of a hospital.
            </p>
          </div>
        </div>

        <ol className="mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {STORY.map((s, i) => (
            <li
              key={s.when}
              data-reveal
              style={delay(i * 90)}
              className={cx(
                'group relative flex flex-col rounded-3xl p-6 ring-1 transition hover:-translate-y-1 hover:shadow-xl',
                s.alert ? 'bg-amber/[0.07] ring-amber/25' : 'bg-white ring-line',
              )}
            >
              <span className={cx('text-sm font-bold', s.alert ? 'text-amber-deep' : 'text-ocean')}>{s.when}</span>
              <div className="my-5 flex h-40 items-center justify-center">
                <Image src={s.img} alt="" width={s.w} height={s.h} className="max-h-40 w-auto object-contain" />
              </div>
              <p className="text-[15px] leading-relaxed text-navy-900">{s.text}</p>
            </li>
          ))}
        </ol>
        <div data-reveal className="mt-10 text-center">
          <p className="text-2xl font-extrabold text-navy-900 sm:text-3xl">
            Anna&apos;s system still says: <span className="text-amber-deep">done.</span>
          </p>
          <Footnote className="mt-2">Example story. Anna is not a real customer.</Footnote>
        </div>

        <Evidence />

        <div className="mt-28">
          <Heading
            eyebrow="Four Gaps Between Done and Assured"
            title="Anna's system could not answer four questions."
            center
          />
          <div className="mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {GAPS.map((g, i) => (
              <article
                key={g.title}
                data-reveal
                style={delay(i * 90)}
                className={cx(
                  'flex flex-col items-center rounded-3xl p-7 text-center ring-1 transition hover:-translate-y-1 hover:shadow-xl',
                  i === 3 ? 'bg-sky-50 ring-sky-400' : 'bg-white ring-line',
                )}
              >
                <Image src={g.img} alt="" width={g.w} height={g.h} className="h-36 w-auto object-contain" />
                <h3 className="mt-5 text-2xl font-extrabold text-navy-900">{g.title}</h3>
                <p className="mt-2 text-slate">{g.q}</p>
                <p className="mt-4 text-sm font-bold text-ocean">{g.a}</p>
              </article>
            ))}
          </div>
        </div>
      </Container>
    </Section>
  );
}

function Evidence() {
  const total = 49;
  const notDone = 34;
  return (
    <div
      data-reveal
      className="mt-24 grid items-center gap-10 overflow-hidden rounded-[2rem] bg-white p-8 shadow-sm ring-1 ring-line sm:p-12 lg:grid-cols-2"
    >
      <div>
        <p className="text-sm font-bold uppercase tracking-[0.16em] text-ocean">This Really Happens</p>
        <p className="mt-4 text-6xl font-extrabold tracking-tight text-amber sm:text-7xl">34 of 49</p>
        <p className="mt-3 text-xl font-semibold text-navy-900">audited work orders were not completed.</p>
        <p className="mt-3 max-w-md text-slate">
          US federal auditors found a coil cleaning marked complete, but the coils were still dirty.
        </p>

        <div className="mt-8 grid max-w-md grid-cols-10 gap-1.5" role="img" aria-label="34 of 49 work orders not completed">
          {Array.from({ length: total }, (_, i) => (
            <span key={i} className={cx('aspect-square rounded-[5px]', i < notDone ? 'bg-amber' : 'bg-sky-400')} />
          ))}
        </div>
        <div className="mt-4 flex gap-6 text-sm text-slate">
          <span className="flex items-center gap-2">
            <span className="size-3 rounded-sm bg-amber" /> Not completed
          </span>
          <span className="flex items-center gap-2">
            <span className="size-3 rounded-sm bg-sky-400" /> Completed
          </span>
        </div>
        <Footnote className="mt-6">
          Source: US GSA Office of Inspector General, report A230032, May 2024. Targeted sample in six federal buildings,
          not an industry average.
        </Footnote>
      </div>
      <figure className="text-center">
        <Image
          src="/illustrations/dirty-coil-large.png"
          alt="A cooling coil clogged with dirt next to a checklist where every box is ticked"
          width={1000}
          height={740}
          className="mx-auto w-full max-w-lg"
        />
        <figcaption className="mt-4 text-2xl font-extrabold text-navy-900">Ticked as done. Still dirty.</figcaption>
      </figure>
    </div>
  );
}
