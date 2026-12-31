import { Nav } from '@/components/nav';
import { RevealObserver } from '@/components/reveal-observer';
import { CallToAction, Footer } from '@/components/sections/closing';
import { Compliance } from '@/components/sections/compliance';
import { Hero } from '@/components/sections/hero';
import { Impact } from '@/components/sections/impact';
import { Market } from '@/components/sections/market';
import { Problem } from '@/components/sections/problem';
import { Roadmap } from '@/components/sections/roadmap';
import { Solution } from '@/components/sections/solution';
import { Technology } from '@/components/sections/technology';

export default function Home() {
  return (
    <>
      <Nav />
      <main>
        <Hero />
        <Problem />
        <Impact />
        <Solution />
        <Technology />
        <Market />
        <Compliance />
        <Roadmap />
        <CallToAction />
      </main>
      <Footer />
      <RevealObserver />
    </>
  );
}
