/**
 * Site-wide settings. Set NEXT_PUBLIC_SITE_URL and NEXT_PUBLIC_CONTACT_EMAIL at build time
 * for production; the fallbacks below are placeholders.
 */
export const site = {
  name: 'HVACtor',
  url: process.env.NEXT_PUBLIC_SITE_URL ?? 'https://hvactor.com',
  contactEmail: process.env.NEXT_PUBLIC_CONTACT_EMAIL ?? 'hello@hvactor.com',
  description:
    'HVACtor makes sure cooling, air and building systems are properly ready before people depend on them. A deep-tech assurance layer that proves HVAC and MEP maintenance was done, and that it worked.',
};

export function mailto(subject: string) {
  return `mailto:${site.contactEmail}?subject=${encodeURIComponent(subject)}`;
}
