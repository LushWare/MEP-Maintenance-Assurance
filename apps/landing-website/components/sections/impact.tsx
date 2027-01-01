import Image from 'next/image';
import { Zap } from 'lucide-react';
import { Container, Footnote, Heading, Section, delay } from '../ui';

const SECTORS = [
  { sector: 'Hospitals', cost: 'Surgery Delayed', img: '/illustrations/sector-hospital.png' },
  { sector: 'Manufacturing', cost: 'Production Delayed', img: '/illustrations/sector-manufacturing.png' },
  { sector: 'Warehouses', cost: 'Food and Critical Stock Wasted', img: '/illustrations/sector-warehouse.png' },
  { sector: 'Commercial Buildings', cost: 'Events Cancelled, Revenue Lost', img: '/illustrations/sector-events.png' },
];

export function Impact() {
  return (
    <Section className="bg-mist pt-4! sm:pt-8!">
      <Container>
        <Heading
          eyebrow="The Cost of Failure"
          title="When equipment fails, people pay the price."
          lead="Anna's hospital is not alone. A failure costs far more than the repair. In July 2023 a cooling failure made a Canadian hospital postpone 54 surgeries and 39 minor procedures."
        />
        <div className="mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {SECTORS.map((s, i) => (
            <article
              key={s.sector}
              data-reveal
              style={delay(i * 90)}
              className="rounded-3xl bg-white p-6 text-center ring-1 ring-line transition hover:-translate-y-1 hover:shadow-xl"
            >
              <Image src={s.img} alt="" width={473} height={430} className="mx-auto h-40 w-auto object-contain" />
              <p className="mt-4 text-sm font-bold text-ocean">{s.sector}</p>
              <h3 className="mt-1 text-xl font-extrabold leading-snug text-navy-900">{s.cost}</h3>
            </article>
          ))}
        </div>

        <div
          data-reveal
          className="relative mt-6 flex flex-col gap-6 overflow-hidden rounded-3xl bg-navy-900 p-8 text-white sm:flex-row sm:items-center sm:justify-between sm:p-10"
        >
          <div className="blueprint absolute inset-0 opacity-60" aria-hidden />
          <div className="relative flex items-center gap-4">
            <span className="grid size-12 place-items-center rounded-2xl bg-sky-400/15 text-sky-300">
              <Zap className="size-6" />
            </span>
            <p className="text-xl font-bold sm:text-2xl">In every building, ineffective equipment wastes energy.</p>
          </div>
          <div className="relative sm:text-right">
            <p className="text-4xl font-extrabold text-sky-400">9% Less Energy</p>
            <p className="text-slate-300">when software finds the faults</p>
          </div>
        </div>
        <Footnote className="mt-4">
          Hospital case: reported cooling failure, Canada, July 2023. Energy: median of 18 organisations, Lawrence Berkeley
          National Laboratory (LBNL), 2022.
        </Footnote>
      </Container>
    </Section>
  );
}
