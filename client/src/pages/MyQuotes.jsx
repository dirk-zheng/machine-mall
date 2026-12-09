import { useEffect, useState } from 'react';
import { CheckCircle2, ExternalLink, FileText, Loader2, RefreshCw } from 'lucide-react';
import { quoteAPI } from '../api';
import { DeliveryTimeline } from '../components/QuoteDelivery';

const money = (amount = 0, currency = 'usd') => new Intl.NumberFormat('en-US', { style: 'currency', currency: currency.toUpperCase() }).format(amount / 100);

function PaymentLink({ payment, children }) {
  if (!payment?.hostedInvoiceUrl || ['succeeded', 'canceled'].includes(payment.status)) return null;
  return (
    <a href={payment.hostedInvoiceUrl} className="flex w-full items-center justify-center gap-2 rounded-full bg-primary px-4 py-3 font-semibold text-white">
      {children} <ExternalLink size={17} />
    </a>
  );
}

function QuoteCard({ quote, onAccept, working }) {
  const [acceptedVersion, setAcceptedVersion] = useState(null);
  const formal = quote.formalQuote;
  const deposit = quote.payments.find((payment) => payment.type === 'deposit' && payment.status !== 'canceled');
  const balance = quote.payments.find((payment) => payment.type === 'balance' && payment.status !== 'canceled');

  return (
    <article className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
      <header className="flex flex-wrap items-start justify-between gap-4 bg-slate-950 px-6 py-5 text-white">
        <div>
          <p className="text-xs uppercase tracking-widest text-cyan-300">{formal ? `Formal quote V${formal.version}` : 'Inquiry received'}</p>
          <h2 className="mt-1 text-2xl font-bold">{quote.reference}</h2>
        </div>
        <span className="rounded-full bg-white/10 px-3 py-1.5 text-sm capitalize">{quote.status.replaceAll('_', ' ')}</span>
      </header>
      <div className="p-6">
        {!formal ? <p className="text-slate-600">Our sales team is reviewing this inquiry. The formal quotation will appear here when ready.</p> : (
          <>
            <dl className="grid gap-5 sm:grid-cols-3">
              {[['Total', formal.totalAmount], ['Deposit', formal.depositAmount], ['Balance', formal.balanceAmount]].map(([label, amount]) => (
                <div key={label}>
                  <dt className="text-xs uppercase text-slate-500">{label}</dt>
                  <dd className="mt-1 text-2xl font-bold">{money(amount, formal.currency)}</dd>
                </div>
              ))}
            </dl>
            <div className="mt-6 overflow-hidden rounded-2xl border">
              <table className="w-full text-sm">
                <tbody className="divide-y divide-slate-100">
                  {formal.lineItems.map((item, index) => (
                    <tr key={index}>
                      <td className="px-4 py-3">{item.description}</td>
                      <td className="px-4 py-3 text-right">{item.quantity} × {money(item.unitAmount, formal.currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-5 rounded-2xl bg-slate-50 p-4 text-sm leading-6 text-slate-600">
              <h3 className="font-bold text-slate-900">Commercial terms</h3>
              <p className="whitespace-pre-wrap">{formal.terms || 'Standard quotation terms apply.'}</p>
              <p className="mt-2">Valid until {new Date(formal.expiresAt).toLocaleDateString()}.</p>
            </div>
            {!quote.acceptedAt ? (
              <div className="mt-6">
                <label className="flex items-start gap-3 text-sm text-slate-700">
                  <input type="checkbox" checked={acceptedVersion === formal.version} onChange={(event) => setAcceptedVersion(event.target.checked ? formal.version : null)} className="mt-1 rounded" />
                  <span>I accept formal quote V{formal.version}, the deposit amount, remaining balance and commercial terms.</span>
                </label>
                <button disabled={working || acceptedVersion !== formal.version} onClick={() => onAccept(quote)} className="mt-4 flex w-full items-center justify-center gap-2 rounded-full bg-primary px-4 py-3 font-semibold text-white disabled:opacity-50">
                  {working ? <Loader2 className="animate-spin" size={18} /> : <FileText size={18} />}Accept quote and continue to deposit
                </button>
              </div>
            ) : (
              <div className="mt-6 space-y-3">
                <p className="flex items-center gap-2 font-semibold text-emerald-700"><CheckCircle2 size={19} />Accepted on {new Date(quote.acceptedAt).toLocaleDateString()}</p>
                {quote.status === 'fully_paid' ? (
                  <p className="rounded-2xl bg-emerald-50 p-4 font-semibold text-emerald-800">Order fully paid</p>
                ) : (
                  <>
                    {deposit?.status === 'succeeded' && <p className="rounded-2xl bg-emerald-50 p-4 font-semibold text-emerald-800">Deposit paid · {money(deposit.amount, deposit.currency)}</p>}
                    <PaymentLink payment={deposit}>Pay deposit securely</PaymentLink>
                    {quote.status === 'accepted' && (
                      <button disabled={working} onClick={() => onAccept(quote)} className="w-full rounded-full border border-primary px-4 py-3 font-semibold text-primary disabled:opacity-50">
                        {working ? 'Preparing invoice…' : 'Retry deposit invoice'}
                      </button>
                    )}
                    <PaymentLink payment={balance}>Pay final balance</PaymentLink>
                  </>
                )}
              </div>
            )}
            <DeliveryTimeline quote={quote} />
          </>
        )}
      </div>
    </article>
  );
}

export default function MyQuotes() {
  const [quotes, setQuotes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState('');
  const [error, setError] = useState('');

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const data = await quoteAPI.getMine();
      setQuotes(data.quotes);
    } catch (error) {
      setError(error.message);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(); }, []);

  const accept = async (quote) => {
    setWorking(quote.id);
    setError('');
    try {
      const { quote: updated, payment } = await quoteAPI.accept(quote.id, quote.formalQuote.version);
      setQuotes((current) => current.map((item) => item.id === quote.id ? updated : item));
      if (payment?.hostedInvoiceUrl && payment.status !== 'succeeded') window.location.assign(payment.hostedInvoiceUrl);
    } catch (error) {
      await load();
      setError(error.message);
    } finally {
      setWorking('');
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 pt-28">
      <main className="mx-auto max-w-5xl px-5 py-10 sm:px-8">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="font-heading text-4xl font-bold">My quotations</h1>
            <p className="mt-2 text-slate-600">Review quotes, pay invoices and track project delivery.</p>
          </div>
          <button onClick={load} disabled={loading || Boolean(working)} className="rounded-full border bg-white p-3 disabled:opacity-50" aria-label="Refresh quotations"><RefreshCw size={18} /></button>
        </div>
        {error && <p role="alert" className="mt-5 rounded-2xl bg-red-50 p-4 text-sm text-red-700">{error}</p>}
        {loading && <div className="grid min-h-24 place-items-center"><Loader2 className="animate-spin text-primary" aria-label="Loading quotations" size={32} /></div>}
        <div className="mt-8 space-y-6">
          {quotes.map((quote) => <QuoteCard key={quote.id} quote={quote} working={working === quote.id} onAccept={accept} />)}
          {!loading && !error && !quotes.length && <div className="rounded-3xl border border-dashed bg-white p-16 text-center text-slate-500">No quotations are linked to this account yet.</div>}
        </div>
      </main>
    </div>
  );
}
