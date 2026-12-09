import { useCallback, useEffect, useState } from 'react';
import { ArrowRight, BriefcaseBusiness, ClipboardList, Headphones, Inbox, RefreshCw } from 'lucide-react';
import { Link, NavLink, Outlet, useNavigate, useSearchParams } from 'react-router-dom';
import { salesAPI, supportAPI } from '../api';
import { DeliveryTimeline } from '../components/QuoteDelivery';
import { useAuth } from '../context/AuthContext';

const sections = [
  { path: '/seller', end: true, label: 'Today', icon: ClipboardList },
  { path: '/seller/inbox', label: 'Conversations', icon: Headphones },
  { path: '/seller/inquiries', label: 'Inquiries', icon: Inbox },
  { path: '/seller/projects', label: 'My projects', icon: BriefcaseBusiness },
];

const primaryButton = 'inline-flex items-center justify-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-white hover:bg-cyan-800 disabled:opacity-50';
const secondaryButton = 'inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:border-primary hover:text-primary disabled:opacity-50';
const panel = 'rounded-2xl border border-slate-200 bg-white';
const label = (value) => String(value || '').replaceAll('_', ' ');
const projectUrl = (id) => `/seller/projects?project=${encodeURIComponent(id)}`;
const conversationUrl = (id) => `/seller/inbox?conversation=${encodeURIComponent(id)}`;
const dateLabel = (date) => date ? new Date(date).toLocaleDateString() : '—';
const money = (amount, currency) => new Intl.NumberFormat('en-US', {
  style: 'currency', currency: currency.toUpperCase(),
}).format(amount / 100);

function localDate(date) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
}

function useResource(request) {
  const [version, setVersion] = useState(0);
  const [result, setResult] = useState({ data: null, error: '', loading: true });
  const refresh = () => setVersion((value) => value + 1);
  const update = (data) => setResult({ data, error: '', loading: false });

  useEffect(() => {
    let active = true;
    setResult({ data: null, error: '', loading: true });
    request()
      .then((data) => { if (active) setResult({ data, error: '', loading: false }); })
      .catch((error) => { if (active) setResult({ data: null, error: error.message, loading: false }); });
    return () => { active = false; };
  }, [request, version]);
  return { ...result, refresh, update };
}

function SectionHeading({ title, onRefresh, loading }) {
  return (
    <div className="mb-5 flex items-center justify-between gap-3">
      <h2 className="font-heading text-2xl font-bold text-slate-950">{title}</h2>
      {onRefresh && <button type="button" onClick={onRefresh} disabled={loading} className={secondaryButton}><RefreshCw size={15} />Refresh</button>}
    </div>
  );
}

function ResourceStatus({ loading, error }) {
  if (error) return <p role="alert" className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>;
  if (loading) return <p role="status" className="p-4 text-sm text-slate-600">Loading…</p>;
  return null;
}

function Empty({ children }) {
  return <p className={`${panel} px-5 py-8 text-center text-sm text-slate-600`}>{children}</p>;
}

export default function SalesWorkspace() {
  return (
    <div className="min-h-screen bg-slate-50 px-4 pb-12 pt-32 sm:px-6">
      <div className="mx-auto max-w-7xl">
        <h1 className="mb-5 font-heading text-3xl font-bold text-slate-950">Sales workspace</h1>
        <nav aria-label="Sales workspace" className="mb-7 flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1">
          {sections.map(({ path, end, label: title, icon: Icon }) => (
            <NavLink key={path} to={path} end={end} className={({ isActive }) => `flex items-center gap-2 rounded-lg px-3 py-2.5 text-sm font-semibold ${isActive ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>
              <Icon size={17} />{title}
            </NavLink>
          ))}
        </nav>
        <Outlet />
      </div>
    </div>
  );
}

function TaskList({ title, items, empty }) {
  return (
    <section className={panel}>
      <h3 className="border-b border-slate-100 px-4 py-3 font-semibold text-slate-900">{title}</h3>
      {items.length ? (
        <ul className="divide-y divide-slate-100">
          {items.map(({ id, url, title: itemTitle, detail }) => (
            <li key={id}>
              <Link to={url} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-slate-50">
                <span className="min-w-0"><span className="block truncate text-sm font-semibold text-slate-900">{itemTitle}</span><span className="text-xs text-slate-600">{detail}</span></span>
                <ArrowRight size={16} className="shrink-0 text-primary" />
              </Link>
            </li>
          ))}
        </ul>
      ) : <p className="px-4 py-5 text-sm text-slate-500">{empty}</p>}
    </section>
  );
}

export function SalesToday() {
  const inquiries = useResource(salesAPI.getInquiries);
  const inbox = useResource(supportAPI.getQueue);
  const { user } = useAuth();
  const today = new Date();
  const nextWeek = new Date(today);
  nextWeek.setDate(today.getDate() + 7);
  const todayKey = localDate(today);
  const unassigned = (inquiries.data || []).filter((item) => !item.assignedAccount && item.status === 'new');
  const projects = (inquiries.data || []).filter((item) => item.assignedAccount && item.canOpen);
  const projectTask = (item, detail) => ({ id: item.id, url: projectUrl(item.id), title: item.reference, detail });
  const followUps = projects.filter((item) => item.nextFollowUpOn && item.nextFollowUpOn <= todayKey)
    .map((item) => projectTask(item, `Follow up by ${item.nextFollowUpOn}`));
  const expiring = projects.filter((item) => item.status === 'sent' && item.expiresAt && new Date(item.expiresAt) <= nextWeek)
    .map((item) => projectTask(item, `${new Date(item.expiresAt) < today ? 'Expired' : 'Expires'} ${dateLabel(item.expiresAt)}`));
  const payments = projects.filter((item) => ['accepted', 'deposit_pending', 'balance_due'].includes(item.status))
    .map((item) => projectTask(item, label(item.status)));
  const delivery = projects.filter((item) => {
    if (!['deposit_paid', 'balance_due', 'fully_paid'].includes(item.status)) return false;
    return !item.deliveryStage || (item.expectedDelivery && item.expectedDelivery <= todayKey && !['delivered', 'after_sales'].includes(item.deliveryStage));
  }).map((item) => projectTask(item, item.deliveryStage ? `Expected ${item.expectedDelivery}` : 'Awaiting first delivery update'));
  const conversations = (inbox.data || []).filter((item) => item.status === 'waiting_human' || (item.status === 'human_active' && item.assignedAccount === user.account))
    .map((item) => ({ id: item.id, url: conversationUrl(item.id), title: item.customerName, detail: item.status === 'waiting_human' ? 'Waiting for a representative' : 'Assigned to you' }));

  return (
    <>
      <SectionHeading title="Today" onRefresh={() => { inquiries.refresh(); inbox.refresh(); }} loading={inquiries.loading || inbox.loading} />
      <ResourceStatus {...inquiries} />
      <ResourceStatus {...inbox} />
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {inbox.data && <TaskList title="Open conversations" items={conversations} empty="No open conversations." />}
        {inquiries.data && <>
          <TaskList title="Unassigned inquiries" items={unassigned.map((item) => ({ id: item.id, url: `/seller/inquiries?search=${encodeURIComponent(item.reference)}`, title: item.reference, detail: item.company || label(item.source) }))} empty="No unassigned inquiries." />
          <TaskList title="Follow-ups due" items={followUps} empty="No follow-ups due." />
          <TaskList title="Quotes to follow up" items={expiring} empty="No quotes expired or due to expire within 7 days." />
          <TaskList title="Payments to follow up" items={payments} empty="No pending payments." />
          <TaskList title="Delivery to follow up" items={delivery} empty="No deliveries to follow up." />
        </>}
      </div>
    </>
  );
}

function InquiryTable({ rows, admin, representatives, conversationId, busy, onClaim, onAssign }) {
  return (
    <div className={`${panel} overflow-x-auto`}>
      <table className="w-full text-left text-sm">
        <thead className="border-b border-slate-200 bg-slate-50 text-slate-700">
          <tr>{['Inquiry', 'Customer', 'Status', 'Owner', 'Action'].map((heading) => <th key={heading} scope="col" className="px-4 py-3 font-semibold">{heading}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((item) => (
            <tr key={item.id}>
              <td className="px-4 py-4">
                <p className="font-semibold text-slate-900">{item.reference}</p>
                <p className="text-xs text-slate-600">{[item.source === 'website' ? 'Website' : 'RFQ', item.product && label(item.product), item.quantity && `Qty ${item.quantity}`].filter(Boolean).join(' · ')}</p>
              </td>
              <td className="px-4 py-4">{item.company || item.name || '—'}</td>
              <td className="px-4 py-4 capitalize">{label(item.status)}</td>
              <td className="px-4 py-4">{item.assignedName || item.assignedAccount || 'Unassigned'}</td>
              <td className="px-4 py-4">
                <div className="flex flex-wrap items-center gap-2">
                  {admin && representatives.length > 0 && (
                    <select aria-label={`Assign ${item.reference}`} value={representatives.some((rep) => rep.account.toLowerCase() === item.assignedAccount) ? item.assignedAccount : ''} disabled={Boolean(busy)} onChange={(event) => onAssign(item.id, event.target.value)} className="rounded-lg border-slate-200 py-2 text-sm">
                      <option value="" disabled>Assign to…</option>
                      {representatives.map((rep) => <option key={rep.account} value={rep.account.toLowerCase()}>{rep.name}</option>)}
                    </select>
                  )}
                  {item.canOpen && <Link to={projectUrl(item.id)} className={secondaryButton}>View project</Link>}
                  {item.canClaim && <button type="button" disabled={Boolean(busy)} onClick={() => onClaim(item.id)} className={primaryButton}>Claim</button>}
                  {!admin && conversationId && item.canOpen && <button type="button" disabled={Boolean(busy)} onClick={() => onClaim(item.id)} className={secondaryButton}>Link conversation</button>}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function SalesInquiries() {
  const [params] = useSearchParams();
  const conversationId = params.get('conversation');
  const initialSearch = params.get('search') || '';
  return <Inquiries key={`${conversationId || ''}:${initialSearch}`} conversationId={conversationId} initialSearch={initialSearch} />;
}

function Inquiries({ conversationId, initialSearch }) {
  const { isAdmin } = useAuth();
  const admin = isAdmin();
  const navigate = useNavigate();
  const request = useCallback(() => salesAPI.getInquiries(conversationId), [conversationId]);
  const { data, error, loading, refresh, update } = useResource(request);
  const [search, setSearch] = useState(initialSearch);
  const [filter, setFilter] = useState('all');
  const [busy, setBusy] = useState('');
  const [actionError, setActionError] = useState('');
  const [staff, setStaff] = useState([]);
  const [staffError, setStaffError] = useState('');

  useEffect(() => {
    if (!admin) return;
    let active = true;
    supportAPI.getStaff()
      .then((items) => { if (active) setStaff(items.filter((person) => ['seller', 'salesperson'].includes(person.role))); })
      .catch((error) => { if (active) setStaffError(error.message); });
    return () => { active = false; };
  }, [admin]);

  const needle = search.trim().toLowerCase();
  const rows = (data || []).filter((item) => {
    const matchesSearch = [item.reference, item.name, item.company, item.product].some((value) => value?.toLowerCase().includes(needle));
    return matchesSearch && (filter === 'all' || (filter === 'assigned' ? item.assignedAccount : !item.assignedAccount));
  });

  async function claim(id) {
    setBusy(id);
    setActionError('');
    try {
      await salesAPI.claim(id, conversationId);
      navigate(projectUrl(id));
    } catch (error) {
      setActionError(error.message);
      refresh();
    } finally {
      setBusy('');
    }
  }

  async function assign(id, account) {
    setBusy(id);
    setActionError('');
    try {
      const updated = await salesAPI.assign(id, account);
      update(data.map((item) => item.id === id ? updated : item));
    } catch (error) {
      setActionError(error.message);
    } finally {
      setBusy('');
    }
  }

  return (
    <>
      <SectionHeading title="Inquiries" onRefresh={refresh} loading={loading || Boolean(busy)} />
      {conversationId && <p className="mb-4 text-sm text-slate-600">Inquiries matching this customer. <Link to={conversationUrl(conversationId)} className="font-semibold text-primary underline">Back to conversation</Link></p>}
      <ResourceStatus loading={loading} error={error || actionError || staffError} />
      {admin && data?.length > 0 && !staff.length && !staffError && <p className="mb-4 text-sm text-slate-600">Assignments require a seller account.</p>}
      <div className="mb-4 flex flex-wrap gap-2">
        <input aria-label="Search inquiries" placeholder="Search inquiries" value={search} onChange={(event) => setSearch(event.target.value)} className="w-full rounded-lg border-slate-200 text-sm sm:max-w-xs" />
        <select aria-label="Filter inquiries" value={filter} onChange={(event) => setFilter(event.target.value)} className="rounded-lg border-slate-200 text-sm">
          <option value="all">All inquiries</option><option value="unassigned">Unassigned</option><option value="assigned">{admin ? 'Assigned' : 'Mine'}</option>
        </select>
      </div>
      {data && (rows.length ? <InquiryTable {...{ rows, admin, representatives: staff, conversationId, busy, onClaim: claim, onAssign: assign }} /> : <Empty>No inquiries match these filters.</Empty>)}
    </>
  );
}

export function SalesProjects() {
  const [params] = useSearchParams();
  const id = params.get('project');
  return id ? <Project key={id} id={id} /> : <ProjectList />;
}

function ProjectList() {
  const { data, ...state } = useResource(salesAPI.getInquiries);
  const projects = (data || []).filter((item) => item.canOpen && item.assignedAccount);
  return (
    <>
      <SectionHeading title="My projects" onRefresh={state.refresh} loading={state.loading} />
      <ResourceStatus {...state} />
      {data && (projects.length ? (
        <div className="grid gap-4 md:grid-cols-2">
          {projects.map((item) => (
            <Link key={item.id} to={projectUrl(item.id)} className={`${panel} block p-5 hover:border-primary`}>
              <div className="flex items-start justify-between gap-2">
                <div><h3 className="font-semibold text-slate-900">{item.reference}</h3><p className="mt-1 text-sm text-slate-600">{item.company || item.name || item.assignedName}</p></div>
                <ArrowRight size={18} className="text-primary" />
              </div>
              <p className="mt-4 text-sm capitalize text-slate-700">{[label(item.status), label(item.deliveryStage)].filter(Boolean).join(' · ')}</p>
              {item.nextFollowUpOn && <p className="mt-1 text-xs text-slate-600">Follow up by <time dateTime={item.nextFollowUpOn}>{item.nextFollowUpOn}</time></p>}
            </Link>
          ))}
        </div>
      ) : <Empty>No assigned projects. <Link to="/seller/inquiries" className="font-semibold text-primary underline">Open inquiries</Link></Empty>)}
    </>
  );
}

function FollowUp({ project, onSaved }) {
  const [nextFollowUpOn, setDate] = useState(project.nextFollowUpOn || '');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  async function save(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      onSaved(await salesAPI.saveFollowUp(project.id, { version: project.version, nextFollowUpOn, note }));
    } catch (error) {
      setError(error.message);
    } finally {
      setSaving(false);
    }
  }
  return (
    <section className={`${panel} p-5`}>
      <h3 className="mb-4 font-heading text-lg font-bold text-slate-900">Internal follow-up</h3>
      <form onSubmit={save} className="grid gap-3">
        <label className="text-sm font-semibold text-slate-700">Next follow-up<input type="date" value={nextFollowUpOn} onChange={(event) => setDate(event.target.value)} className="mt-1 block w-full rounded-lg border-slate-200 text-sm sm:w-auto" /></label>
        <label className="text-sm font-semibold text-slate-700">Internal note<textarea rows={3} value={note} onChange={(event) => setNote(event.target.value)} maxLength={2000} className="mt-1 block w-full rounded-lg border-slate-200 text-sm" /></label>
        <ResourceStatus error={error} />
        <button type="submit" className={`${primaryButton} justify-self-start`} disabled={saving || (!note.trim() && nextFollowUpOn === (project.nextFollowUpOn || ''))}>{saving ? 'Saving…' : 'Save follow-up'}</button>
      </form>
      {project.followUps.length > 0 && (
        <ul className="mt-4 divide-y divide-slate-100">
          {project.followUps.map((entry) => <li key={entry.id} className="py-3"><p className="text-xs text-slate-600">{entry.createdBy} · {dateLabel(entry.createdAt)}</p><p className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-900">{entry.note}</p></li>)}
        </ul>
      )}
    </section>
  );
}

function QuoteAndPayments({ project }) {
  const quote = project.formalQuote;
  return (
    <section className={`${panel} p-5`}>
      <h3 className="mb-4 font-heading text-lg font-bold text-slate-900">Quotation and payments</h3>
      {quote ? (
        <>
          <p className="text-sm text-slate-600">Version {quote.version} · Valid until {dateLabel(quote.expiresAt)}</p>
          <dl className="my-4 grid grid-cols-3 gap-3 text-sm">
            {[['Total', quote.totalAmount], ['Deposit', quote.depositAmount], ['Balance', quote.balanceAmount]].map(([title, amount]) => <div key={title}><dt className="text-slate-600">{title}</dt><dd className="font-semibold text-slate-900">{money(amount, quote.currency)}</dd></div>)}
          </dl>
          <ul className="divide-y divide-slate-100 border-y border-slate-100 text-sm">
            {quote.lineItems.map((line, index) => <li key={index} className="flex justify-between gap-2 py-2"><span>{line.description}</span><span>{line.quantity} × {money(line.unitAmount, quote.currency)}</span></li>)}
          </ul>
          {project.payments.length > 0 ? (
            <ul className="mt-4 divide-y divide-slate-100">
              {project.payments.map((payment) => <li key={payment.id} className="flex flex-wrap justify-between gap-2 py-2 text-sm"><span className="capitalize">{payment.type} · {money(payment.amount, payment.currency)}</span><span className="capitalize text-slate-600">{label(payment.status)}{payment.paidAt ? ` · ${dateLabel(payment.paidAt)}` : ''}</span></li>)}
            </ul>
          ) : <p className="mt-4 text-sm text-slate-600">No payment records yet.</p>}
        </>
      ) : <p className="text-sm text-slate-600">A formal quotation has not been issued.</p>}
    </section>
  );
}

function Project({ id }) {
  const request = useCallback(() => salesAPI.getProject(id), [id]);
  const { data: project, error, loading, refresh, update } = useResource(request);
  const contact = project?.customer;
  return (
    <>
      <Link to="/seller/projects" className="mb-3 inline-block text-sm font-semibold text-primary hover:underline">Back to projects</Link>
      <SectionHeading title={project?.reference || 'Project details'} onRefresh={refresh} loading={loading} />
      <ResourceStatus loading={loading} error={error} />
      {project && (
        <div className="grid items-start gap-4 lg:grid-cols-2">
          <section className={`${panel} p-5`}>
            <h3 className="font-heading text-lg font-bold text-slate-900">Customer and inquiry</h3>
            <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
              {[
                ['Customer', contact?.name], ['Company', contact?.company],
                ['Email or account', contact?.email || contact?.account], ['WhatsApp', contact?.whatsapp],
                ['Market', project.country || project.market], ['Destination', project.destination],
                ['Quantity', project.quantity], ['Requested delivery', project.targetDelivery],
                ['Owner', project.assignedName || project.assignedAccount || 'Unassigned'], ['Status', label(project.status)],
              ].filter(([, value]) => value).map(([title, value]) => <div key={title}><dt className="text-slate-600">{title}</dt><dd className="break-words font-semibold text-slate-900">{value}</dd></div>)}
            </dl>
            {project.items.length > 0 && <ul className="mt-4 space-y-1 text-sm">{project.items.map((item, index) => <li key={item.productId || index}>{item.name} × {item.quantity}</li>)}</ul>}
            {[project.specifications, project.customerRequirements].filter(Boolean).map((text, index) => <p key={index} className="mt-4 whitespace-pre-wrap break-words text-sm text-slate-700">{text}</p>)}
            {project.conversationId && <Link to={conversationUrl(project.conversationId)} className={`${secondaryButton} mt-4`}><Headphones size={16} />Open conversation</Link>}
          </section>
          <FollowUp key={project.version} project={project} onSaved={update} />
          <QuoteAndPayments project={project} />
          {project.acceptedAt && <div className={`${panel} px-5 pb-5`}><DeliveryTimeline quote={project} /></div>}
        </div>
      )}
    </>
  );
}
