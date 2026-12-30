import type { ReactNode } from 'react';
import { commissionPoint } from '@/app/(app)/(devices)/commissioning/actions';
import { ModalForm } from './modal';
import { inputCls } from './ui';

interface Point { id: string; externalRef: string; unit: string; valueType: string; staleAfterSeconds: number }

function Section({ n, title, hint, children }: { n: number; title: string; hint: string; children: ReactNode }) {
  return (
    <fieldset className="space-y-3 border-t border-line pt-4 first:border-t-0 first:pt-0">
      <legend className="flex items-center gap-2 text-sm font-semibold"><span className="flex h-5 w-5 items-center justify-center rounded-full bg-brand text-[10px] text-on-brand">{n}</span>{title}</legend>
      <p className="-mt-1 text-xs text-muted">{hint}</p>
      {children}
    </fieldset>
  );
}

function L({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block text-sm">
      <span className="font-medium">{label}</span>
      <div className="mt-1.5">{children}</div>
      {hint && <span className="mt-1 block text-xs text-muted">{hint}</span>}
    </label>
  );
}

/**
 * "Commission a Point" popup, filled in on site. Give `points` (a device's data points) to choose
 * one, `point` to fix it, or neither to type a data point id.
 */
export function CommissionModal({ points, point, triggerLabel = 'Commission a Point', triggerClassName }: { points?: Point[]; point?: Point | { id: string }; triggerLabel?: string; triggerClassName?: string }) {
  const known = point && 'unit' in point ? point : undefined;
  const numeric = known ? known.valueType === 'NUMBER' : true;
  return (
    <ModalForm
      wide
      keepOpen
      triggerLabel={triggerLabel}
      triggerClassName={triggerClassName}
      plusIcon={!point}
      title="Commission a Point"
      description="Fill this in at the sensor. The system checks what the point reported during the reading window and compares it with your instrument reading. A second person then verifies the result."
      action={commissionPoint}
      submitLabel="Run the checks"
    >
      <div className="space-y-5">
        <Section n={1} title="Which point" hint="The data point being commissioned.">
          {point ? (
            <>
              <input type="hidden" name="dataPointId" value={point.id} />
              <p className="text-sm">{known ? <><span className="font-mono">{known.externalRef}</span> <span className="text-muted">({known.unit})</span></> : <span className="font-mono text-xs">{point.id}</span>}</p>
            </>
          ) : points?.length ? (
            <L label="Data point"><select name="dataPointId" required className={inputCls}>{points.map((p) => <option key={p.id} value={p.id}>{p.externalRef} ({p.unit})</option>)}</select></L>
          ) : (
            <L label="Data point id" hint="Easier: open the device and choose Commission on the data point."><input name="dataPointId" required className={`${inputCls} font-mono text-xs`} /></L>
          )}
        </Section>

        <Section n={2} title="Reading window" hint="How far back to look at the point's readings.">
          <L label="Seconds" hint={known ? `Leave blank to use the point's own ${known.staleAfterSeconds} s.` : "Leave blank to use the point's own no-reading time."}><input name="windowSeconds" type="number" min={5} className={`${inputCls} max-w-[12rem]`} /></L>
        </Section>

        <Section n={3} title="Reference instrument" hint={numeric ? 'Take a reading now with a calibrated instrument, next to the sensor.' : 'On/off and text points have no reference reading: leave this blank.'}>
          <div className="grid gap-3 sm:grid-cols-[1fr_8rem_1fr]">
            <L label="Instrument reading"><input name="referenceValue" type="number" step="any" className={inputCls} /></L>
            <L label="Unit"><input name="referenceUnit" defaultValue={known?.unit ?? ''} className={inputCls} /></L>
            <L label="Taken at" hint="Blank means now."><input name="referenceAt" type="datetime-local" className={inputCls} /></L>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <L label="Instrument"><input name="instrumentKind" placeholder="For example: differential pressure meter" className={inputCls} /></L>
            <L label="Serial number"><input name="instrumentSerial" className={inputCls} /></L>
            <L label="Calibration valid until" hint="From its calibration certificate."><input name="instrumentCalUntil" type="date" className={inputCls} /></L>
            <L label="Stated uncertainty (±)" hint="Without it, no allowed difference can be worked out."><input name="instrumentUncertainty" type="number" step="any" className={inputCls} /></L>
          </div>
        </Section>

        <Section n={4} title="Evidence and notes" hint="A photo of the installation or the certificate, so a second person can verify it.">
          <div className="grid gap-3 sm:grid-cols-[12rem_1fr]">
            <L label="Kind"><select name="evidenceKind" className={inputCls}>{[['PHOTO', 'Photo'], ['DOCUMENT', 'Document'], ['CERTIFICATE', 'Certificate'], ['OTHER', 'Other']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></L>
            <L label="Reference" hint="File name, link or document number."><input name="evidenceRef" className={inputCls} /></L>
          </div>
          <L label="Notes"><textarea name="notes" rows={2} className={inputCls} /></L>
        </Section>
      </div>
    </ModalForm>
  );
}
