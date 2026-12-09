import { useState } from 'react';
import { CheckCircle2, Circle, Truck } from 'lucide-react';
import { quoteAPI } from '../api';

const stages = [
  ['production', 'Production'],
  ['inspection', 'Inspection'],
  ['ready_to_ship', 'Ready to ship'],
  ['shipped', 'Shipped'],
  ['delivered', 'Delivered'],
  ['after_sales', 'After-sales support'],
];

export const canUpdateDelivery = (status) => ['deposit_paid', 'balance_due', 'fully_paid'].includes(status);

export function DeliveryTimeline({ quote }) {
  if (!quote.acceptedAt) return null;
  const delivery = quote.delivery;
  const currentIndex = stages.findIndex(([stage]) => stage === delivery?.stage);

  return (
    <section className="mt-8 border-t border-slate-200 pt-6" aria-label="Project delivery">
      <h3 className="flex items-center gap-2 font-heading text-lg font-bold text-slate-950"><Truck size={20} />Project delivery</h3>
      {!delivery && <p className="mt-2 text-sm text-slate-600">
        {canUpdateDelivery(quote.status) ? 'Awaiting a production update.' : 'Delivery updates begin after the deposit is paid.'}
      </p>}
      <ol className="mt-4 grid gap-3 sm:grid-cols-3">
        {stages.map(([stage, label], index) => {
          const milestone = delivery?.milestones?.find((item) => item.stage === stage);
          const reached = index <= currentIndex;
          const Icon = reached ? CheckCircle2 : Circle;
          return (
            <li key={stage} aria-current={index === currentIndex ? 'step' : undefined} className={`rounded-xl border p-3 text-sm ${index === currentIndex ? 'border-emerald-500 bg-emerald-50' : 'border-slate-200'}`}>
              <span className="flex items-center gap-2 font-semibold"><Icon size={16} className={reached ? 'text-emerald-700' : 'text-slate-400'} aria-hidden="true" />{label}</span>
              {milestone && <time className="ml-6 text-xs text-slate-600" dateTime={milestone.reachedAt}>{new Date(milestone.reachedAt).toLocaleDateString()}</time>}
            </li>
          );
        })}
      </ol>
      {delivery && (
        <dl className="mt-4 space-y-2 text-sm text-slate-700">
          {delivery.expectedDelivery && <div><dt className="inline font-semibold">Estimated delivery </dt><dd className="inline"><time dateTime={delivery.expectedDelivery}>{delivery.expectedDelivery}</time></dd></div>}
          {delivery.carrier && <div><dt className="inline font-semibold">Carrier </dt><dd className="inline">{delivery.carrier}</dd></div>}
          {delivery.trackingNumber && <div><dt className="inline font-semibold">Tracking number </dt><dd className="inline break-all">{delivery.trackingNumber}</dd></div>}
          {delivery.customerNote && <div><dt className="font-semibold">Update from Vendora</dt><dd className="whitespace-pre-wrap">{delivery.customerNote}</dd></div>}
        </dl>
      )}
    </section>
  );
}

export function DeliveryEditor({ quote, onSaved }) {
  const delivery = quote.delivery;
  const currentIndex = stages.findIndex(([stage]) => stage === delivery?.stage);
  const availableStages = stages.slice(Math.max(0, currentIndex), currentIndex + 2);
  const [form, setForm] = useState({
    stage: delivery?.stage || stages[0][0],
    expectedDelivery: delivery?.expectedDelivery || '',
    carrier: delivery?.carrier || '',
    trackingNumber: delivery?.trackingNumber || '',
    customerNote: delivery?.customerNote || '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [published, setPublished] = useState(false);
  const setField = (event) => {
    const { name, value } = event.target;
    setPublished(false);
    setForm((current) => ({ ...current, [name]: value }));
  };

  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    setPublished(false);
    try {
      onSaved(await quoteAPI.updateDelivery(quote.id, { ...form, updatedAt: delivery?.updatedAt ?? null }));
      setPublished(true);
    } catch (error) {
      setError(error.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <details className="min-w-[13rem] rounded-xl border border-slate-200 p-3">
      <summary className="cursor-pointer font-semibold text-primary">{stages[currentIndex]?.[1] || 'Start delivery updates'}</summary>
      <form onSubmit={save} className="mt-3 grid gap-2">
        <label>Stage
          <select name="stage" value={form.stage} onChange={setField} className="block w-full rounded-lg">
            {availableStages.map(([stage, label]) => <option key={stage} value={stage}>{label}</option>)}
          </select>
        </label>
        <label>Estimated delivery<input type="date" name="expectedDelivery" value={form.expectedDelivery} onChange={setField} className="block w-full rounded-lg" /></label>
        <label>Carrier<input name="carrier" maxLength={100} value={form.carrier} onChange={setField} className="block w-full rounded-lg" /></label>
        <label>Tracking number<input name="trackingNumber" maxLength={100} value={form.trackingNumber} onChange={setField} className="block w-full rounded-lg" /></label>
        <label>Customer update<textarea name="customerNote" rows={3} maxLength={1000} value={form.customerNote} onChange={setField} className="block w-full rounded-lg" /></label>
        {error && <p role="alert" className="text-red-700">{error}</p>}
        {published && <p role="status" className="text-emerald-700">Delivery update published.</p>}
        <button disabled={saving} className="rounded-lg bg-primary px-3 py-2 font-semibold text-white disabled:opacity-50">{saving ? 'Saving…' : 'Publish delivery update'}</button>
      </form>
    </details>
  );
}
