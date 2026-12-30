import { redirect } from 'next/navigation';

/** Equipment is listed inside each facility profile; the old Equipment tab points there. */
export default function AssetsPage() {
  redirect('/facilities');
}
