import { useEffect, useMemo, useState } from 'react';
import { CreditCard, FilePlus2, Loader2, RefreshCw, X } from 'lucide-react';
import { quoteAPI } from '../api';
import { canUpdateDelivery, DeliveryEditor } from '../components/QuoteDelivery';

const money = (amount = 0, currency = 'usd') => new Intl.NumberFormat('en-US', { style: 'currency', currency: currency.toUpperCase() }).format(amount / 100);
const defaultExpiry = () => { const date = new Date(); date.setDate(date.getDate() + 14); return date.toISOString().slice(0, 10); };

function Status({ value }) {
  const tone = value === 'succeeded' || value === 'fully_paid' || value === 'deposit_paid' ? 'bg-emerald-100 text-emerald-700' : value === 'failed' || value === 'invoice_failed' ? 'bg-red-100 text-red-700' : 'bg-slate-100 text-slate-700';
  return <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${tone}`}>{String(value || 'new').replaceAll('_', ' ')}</span>;
}

export default function AdminQuotes() {
  const [quotes, setQuotes] = useState([]);
  const [stripe, setStripe] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(null);
  const [invoicing, setInvoicing] = useState('');

  const load = async () => {
    setLoading(true); setError('');
    try { const data = await quoteAPI.getAdmin(); setQuotes(data.quotes); setStripe(data.stripe); }
    catch (err) { setError(err.message); }
    finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);

  const openQuote = (quote) => {
    const existing = quote.formalQuote;
    const sourceItems = existing?.lineItems || (quote.items?.length ? quote.items.map((item) => ({ description: item.name || item.description, quantity: item.quantity || 1, unitAmount: 0 })) : [{ description: 'Custom vending machine project', quantity: quote.estimatedQuantity || 1, unitAmount: 0 }]);
    setEditing(quote);
    setForm({
      customerAccount: quote.account || quote.customer?.email || quote.customer?.account || '',
      currency: existing?.currency || 'usd',
      depositAmount: existing ? (existing.depositAmount / 100).toFixed(2) : '',
      expiresAt: existing?.expiresAt?.slice(0, 10) || defaultExpiry(),
      depositDueDays: existing?.depositDueDays || 7,
      balanceDueDays: existing?.balanceDueDays || 7,
      terms: existing?.terms || 'Deposit is due after quote acceptance. The remaining balance is due before shipment. Scope changes require a revised written quotation.',
      lineItems: sourceItems.map((item) => ({ ...item, unitPrice: (item.unitAmount / 100).toFixed(2) })),
    });
  };

  const total = useMemo(() => form?.lineItems.reduce((sum, item) => sum + (Number(item.quantity) || 0) * Math.round((Number(item.unitPrice) || 0) * 100), 0) || 0, [form]);
  const updateLine = (index, key, value) => setForm((current) => ({ ...current, lineItems: current.lineItems.map((item, itemIndex) => itemIndex === index ? { ...item, [key]: value } : item) }));

  const save = async (event) => {
    event.preventDefault(); setSaving(true); setError('');
    try {
      await quoteAPI.formalize(editing.id, {
        ...form,
        depositAmount: Math.round(Number(form.depositAmount) * 100),
        lineItems: form.lineItems.map((item) => ({ description: item.description, quantity: Number(item.quantity), unitAmount: Math.round(Number(item.unitPrice) * 100) })),
      });
      setEditing(null); setForm(null); await load();
    } catch (err) { setError(err.message); }
    finally { setSaving(false); }
  };

  const createBalance = async (quote) => {
    if (!window.confirm(`Create and email the balance invoice for ${quote.reference}?`)) return;
    setError('');
    setInvoicing(quote.id);
    try { await quoteAPI.createBalanceInvoice(quote.id); await load(); }
    catch (err) { setError(err.message); }
    finally { setInvoicing(''); }
  };

  const saveDelivery = (updated) => setQuotes((current) => current.map((quote) => quote.id === updated.id ? updated : quote));

  return <div className="min-h-screen bg-slate-50 pt-28"><main className="mx-auto max-w-7xl px-5 py-10 sm:px-8">
    <div className="flex flex-wrap items-end justify-between gap-4"><div><p className="text-xs font-bold uppercase tracking-[.2em] text-primary">Commercial workspace</p><h1 className="mt-2 font-heading text-4xl font-bold text-slate-950">Quotes & payments</h1><p className="mt-2 text-slate-600">Issue formal quotations, track payments and publish delivery updates.</p></div><button onClick={load} className="flex items-center gap-2 rounded-full border border-slate-200 bg-white px-4 py-2.5 font-semibold"><RefreshCw size={16}/>Refresh</button></div>
    {(!stripe.configured || !stripe.webhookConfigured) && <p className="mt-6 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">Stripe test/live keys are not configured. Quotes can be issued, but hosted invoices require <code>STRIPE_SECRET_KEY</code> and <code>STRIPE_WEBHOOK_SECRET</code>.</p>}
    {error && <p className="mt-5 rounded-2xl bg-red-50 p-4 text-sm text-red-700">{error}</p>}
    {loading ? (
      <div className="grid min-h-64 place-items-center"><Loader2 className="animate-spin text-primary" size={32} /></div>
    ) : (
      <div className="mt-8 overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-950 text-white">
              <tr>
                {['Inquiry', 'Customer', 'Commercial quote', 'Payments', 'Actions', 'Delivery'].map((heading) => (
                  <th key={heading} scope="col" className="px-5 py-4">{heading}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {quotes.map((quote) => (
                <tr key={quote.id} className="align-top">
                  <td className="px-5 py-5">
                    <strong>{quote.reference}</strong>
                    <p className="mt-1 max-w-xs text-xs text-slate-500">{quote.specifications || quote.productCategory || 'Custom vending inquiry'}</p>
                  </td>
                  <td className="px-5 py-5">
                    <p>{quote.customer?.name || '—'}</p>
                    <p className="text-xs text-slate-500">{quote.account || quote.customer?.email || 'Account required'}</p>
                  </td>
                  <td className="px-5 py-5">
                    {quote.formalQuote ? (
                      <>
                        <p className="font-semibold">V{quote.formalQuote.version} · {money(quote.formalQuote.totalAmount, quote.formalQuote.currency)}</p>
                        <p className="mt-1 text-xs text-slate-500">Deposit {money(quote.formalQuote.depositAmount, quote.formalQuote.currency)}</p>
                        <div className="mt-2"><Status value={quote.status} /></div>
                      </>
                    ) : <span className="text-slate-400">Not issued</span>}
                  </td>
                  <td className="space-y-2 px-5 py-5">
                    {quote.payments.length ? quote.payments.map((payment) => (
                      <div key={payment.id}>
                        <span className="capitalize">{payment.type}</span> · {money(payment.amount, payment.currency)} <Status value={payment.status} />
                        {payment.hostedInvoiceUrl && <a href={payment.hostedInvoiceUrl} target="_blank" rel="noreferrer" className="ml-2 text-primary underline">Open</a>}
                      </div>
                    )) : <span className="text-slate-400">No payment records</span>}
                  </td>
                  <td className="px-5 py-5">
                    <div className="flex flex-col items-start gap-2">
                      {!quote.acceptedAt && <button onClick={() => openQuote(quote)} className="flex items-center gap-2 font-semibold text-primary">
                        <FilePlus2 size={16} />{quote.formalQuote ? 'Revise quote' : 'Create quote'}
                      </button>}
                      {quote.status === 'deposit_paid' && quote.formalQuote.balanceAmount > 0 && (
                        <button disabled={Boolean(invoicing)} onClick={() => createBalance(quote)} className="flex items-center gap-2 font-semibold text-emerald-700 disabled:opacity-50">
                          <CreditCard size={16} />{invoicing === quote.id ? 'Creating invoice…' : 'Create balance invoice'}
                        </button>
                      )}
                    </div>
                  </td>
                  <td className="px-5 py-5">
                    {canUpdateDelivery(quote.status) ? (
                      <DeliveryEditor quote={quote} onSaved={saveDelivery} />
                    ) : <span className="text-slate-500">Awaiting deposit</span>}
                  </td>
                </tr>
              ))}
              {!quotes.length && <tr><td colSpan="6" className="px-5 py-16 text-center text-slate-500">No inquiries yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    )}

    {editing && form && <div className="fixed inset-0 z-[120] flex items-center justify-center p-4"><button className="absolute inset-0 bg-slate-950/70" onClick={() => setEditing(null)} aria-label="Close"/><form onSubmit={save} className="relative max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl sm:p-8"><button type="button" onClick={() => setEditing(null)} className="absolute right-5 top-5 rounded-full p-2 hover:bg-slate-100"><X/></button><h2 className="font-heading text-2xl font-bold">Formal quote · {editing.reference}</h2><div className="mt-6 grid gap-4 sm:grid-cols-2"><label className="text-sm font-semibold">Customer email<input required type="email" value={form.customerAccount} onChange={(e) => setForm({...form,customerAccount:e.target.value})} className="mt-2 w-full rounded-xl"/></label><label className="text-sm font-semibold">Quote expires<input required type="date" value={form.expiresAt} onChange={(e) => setForm({...form,expiresAt:e.target.value})} className="mt-2 w-full rounded-xl"/></label></div><div className="mt-6 space-y-3"><div className="flex items-center justify-between"><h3 className="font-semibold">Line items</h3><button type="button" onClick={() => setForm({...form,lineItems:[...form.lineItems,{description:'',quantity:1,unitPrice:'0.00'}]})} className="text-sm font-semibold text-primary">+ Add line</button></div>{form.lineItems.map((item,index)=><div key={index} className="grid gap-3 rounded-2xl bg-slate-50 p-3 sm:grid-cols-[1fr_90px_130px_auto]"><input required placeholder="Description" value={item.description} onChange={(e)=>updateLine(index,'description',e.target.value)} className="rounded-xl"/><input required type="number" min="1" value={item.quantity} onChange={(e)=>updateLine(index,'quantity',e.target.value)} className="rounded-xl"/><input required type="number" min="0" step="0.01" value={item.unitPrice} onChange={(e)=>updateLine(index,'unitPrice',e.target.value)} className="rounded-xl"/><button type="button" disabled={form.lineItems.length===1} onClick={()=>setForm({...form,lineItems:form.lineItems.filter((_,i)=>i!==index)})} className="px-2 text-red-600 disabled:opacity-30">Remove</button></div>)}</div><div className="mt-5 grid gap-4 sm:grid-cols-3"><label className="text-sm font-semibold">Currency<input required maxLength="3" value={form.currency} onChange={(e)=>setForm({...form,currency:e.target.value.toLowerCase()})} className="mt-2 w-full rounded-xl uppercase"/></label><label className="text-sm font-semibold">Deposit amount<input required type="number" min="0.01" step="0.01" value={form.depositAmount} onChange={(e)=>setForm({...form,depositAmount:e.target.value})} className="mt-2 w-full rounded-xl"/></label><div className="rounded-2xl bg-slate-950 p-4 text-white"><p className="text-xs text-white/60">Quote total</p><p className="mt-1 text-xl font-bold">{money(total,form.currency)}</p></div></div><div className="mt-5 grid gap-4 sm:grid-cols-2"><label className="text-sm font-semibold">Deposit due (days)<input type="number" min="1" max="90" value={form.depositDueDays} onChange={(e)=>setForm({...form,depositDueDays:e.target.value})} className="mt-2 w-full rounded-xl"/></label><label className="text-sm font-semibold">Balance due (days)<input type="number" min="1" max="90" value={form.balanceDueDays} onChange={(e)=>setForm({...form,balanceDueDays:e.target.value})} className="mt-2 w-full rounded-xl"/></label></div><label className="mt-5 block text-sm font-semibold">Commercial terms<textarea rows="4" value={form.terms} onChange={(e)=>setForm({...form,terms:e.target.value})} className="mt-2 w-full rounded-xl"/></label><button disabled={saving} className="mt-6 flex w-full items-center justify-center gap-2 rounded-full bg-primary py-4 font-semibold text-white disabled:opacity-50">{saving&&<Loader2 className="animate-spin" size={18}/>}Issue formal quote</button></form></div>}
  </main></div>;
}
