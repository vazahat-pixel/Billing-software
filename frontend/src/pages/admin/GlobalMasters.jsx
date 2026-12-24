import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { BookOpen, Percent, Plus, Edit3, Trash2, Tag, Landmark } from 'lucide-react';
import {
  AdminPageHeader, AdminGlassCard, AdminButton, AdminBadge, AdminToggle, AdminModal,
  AdminField, AdminInput, AdminSelect, AdminTable,
} from '../../components/admin/AdminUI';
import { adminApi } from '../../api/admin.api';
import { erpConfirm } from '../../utils/confirm';
import { notifyError, notifySuccess } from '../../utils/notify';
import { getDefaultBooksForModule } from '../../utils/defaultBooks';

/**
 * Super admin: books and GST slabs every company sees.
 *  - Books: shown in each company's Book Selection for that module, next to its own books.
 *  - Tax slabs: offered in each company's Item master GST list. A rate change applies to items
 *    chosen / re-saved from now on; items and bills already saved keep their rate.
 */
const MODULES = [
  ['sales', 'Sales'], ['purchase', 'Purchase'], ['receipt', 'Receipt'], ['payment', 'Payment'],
  ['millIssue', 'Mill Issue'], ['millRec', 'Mill Receive'], ['jobIssue', 'Job Issue'], ['jobRec', 'Job Receive'],
];
const BUILT_IN_BOOKS = {
  sales: 'GREY SALES, SALES BOOK', purchase: 'GREY PURCHASE, PURCHASE BOOK', receipt: 'BANK / CASH RECEIPT BOOK',
  payment: 'BANK / CASH PAYMENT BOOK', millIssue: 'PROCESS ISSUE BOOK', millRec: 'PROCESS RECEIVE BOOK',
  jobIssue: 'JOB WORK ISSUE BOOK', jobRec: 'JOB WORK RECEIVE BOOK',
};
const BUILT_IN_SLABS = 'GST 5%, GST 12%, GST 18%, GST 28%, GST FREE, GST JOBWORK, GST MILL';
/** The slabs the Item master offers by default (ItemMasterModal GST_OPTIONS). */
const BUILT_IN_SLAB_RATES = [['GST 5%', 5], ['GST 12%', 12], ['GST 18%', 18], ['GST 28%', 28], ['GST FREE', 0], ['GST JOBWORK', 5], ['GST MILL', 5]];

/** Rows for what the software already has, shown read-only above the admin's own entries. */
const builtInRows = (kind, globals) => {
  if (kind === 'book') {
    return MODULES.flatMap(([m]) => getDefaultBooksForModule(m)).map((b) => ({
      _id: `builtin-${b.module}-${b.code}`, kind, module: b.module, name: b.name, code: b.code, builtIn: true, sortOrder: 0,
    }));
  }
  if (kind === 'taxSlab') {
    // a global slab with the same name replaces the built-in one
    const replaced = new Set(globals.map((g) => String(g.name || '').trim().toUpperCase()));
    return BUILT_IN_SLAB_RATES.filter(([n]) => !replaced.has(n)).map(([name, rate]) => ({
      _id: `builtin-slab-${name}`, kind, name, igstRate: rate, sgstRate: rate / 2, cgstRate: rate / 2, cessRate: 0, builtIn: true,
    }));
  }
  return [];
};

const blank = (kind) => {
  if (kind === 'book') return { kind, name: '', code: '', module: 'sales', isActive: true, sortOrder: 100 };
  if (kind === 'taxSlab') return { kind, name: '', igstRate: '', sgstRate: '', cgstRate: '', cessRate: '0', isActive: true, sortOrder: 100 };
  return { kind, name: '', isActive: true, sortOrder: 100 }; // billType / bankName: a name only
};
/** tab key -> [button label, singular, help text] */
const KINDS = {
  book: ['Books', 'Book'],
  taxSlab: ['Tax Slabs', 'Tax Slab'],
  billType: ['Type', 'Type', 'Bill types added here appear in every company\'s bill Type list (Sales), next to the company\'s own Type master. Tax (CGST+SGST / IGST) still follows the party state.'],
  bankName: ['Bank Name', 'Bank Name', 'Bank names added here appear in every company\'s Party Bank list (Bank / Cash vouchers), next to the banks the company already has.'],
};

const modName = (m) => (MODULES.find(([k]) => k === m) || [m, m])[1];

export default function GlobalMasters() {
  const [tab, setTab] = useState('book');
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [edit, setEdit] = useState(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setRows(await adminApi.globalMasters());
    } catch (e) {
      notifyError(e?.message || 'Could not load');
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const list = useMemo(() => {
    const own = rows.filter((r) => r.kind === tab);
    return [...builtInRows(tab, own), ...own];
  }, [rows, tab]);

  const save = async () => {
    const body = { ...edit, name: String(edit.name || '').trim() };
    if (!body.name) { notifyError('Name is required'); return; }
    if (body.kind === 'taxSlab') {
      ['igstRate', 'sgstRate', 'cgstRate', 'cessRate'].forEach((k) => { body[k] = Number(body[k] || 0); });
      if (!body.igstRate && !body.sgstRate && !body.cgstRate && !/FREE|NIL|EXEMPT/i.test(body.name)) {
        const ok = await erpConfirm(`"${body.name}" has 0% GST. Save it as a 0% slab?`);
        if (!ok) return;
      }
    }
    setSaving(true);
    try {
      if (body._id) await adminApi.updateGlobalMaster(body._id, body);
      else await adminApi.createGlobalMaster(body);
      notifySuccess(body._id ? 'Saved — every company sees the change' : 'Added — every company sees it now');
      setEdit(null);
      load();
    } catch (e) {
      notifyError(e?.response?.data?.message || e?.message || 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const toggle = async (r) => {
    try {
      await adminApi.updateGlobalMaster(r._id, { isActive: !r.isActive });
      load();
    } catch (e) {
      notifyError(e?.message || 'Update failed');
    }
  };

  const remove = async (r) => {
    const ok = await erpConfirm(`Delete "${r.name}" for all companies? Bills already saved keep it; it is only removed from the choices.`);
    if (!ok) return;
    try {
      await adminApi.deleteGlobalMaster(r._id);
      load();
    } catch (e) {
      notifyError(e?.message || 'Delete failed');
    }
  };

  const actions = (r) => (r.builtIn ? <AdminBadge variant="info">Built-in · every company</AdminBadge> : (
    <div style={{ display: 'flex', gap: 6 }}>
      <AdminButton variant="ghost" icon={Edit3} onClick={() => setEdit({ ...r })}>Edit</AdminButton>
      <AdminButton variant="danger" icon={Trash2} onClick={() => remove(r)}>Delete</AdminButton>
    </div>
  ));
  const shownCell = (r) => (r.builtIn ? 'Always' : <AdminToggle checked={r.isActive} onChange={() => toggle(r)} />);

  const bookCols = [
    { key: 'module', label: 'Module', render: (r) => modName(r.module) },
    { key: 'name', label: 'Book Name' },
    { key: 'code', label: 'Code' },
    { key: 'isActive', label: 'Shown', render: shownCell },
    { key: 'a', label: 'Actions', render: actions },
  ];
  const slabCols = [
    { key: 'name', label: 'Slab Name' },
    { key: 'igstRate', label: 'IGST %' },
    { key: 'sgstRate', label: 'SGST %' },
    { key: 'cgstRate', label: 'CGST %' },
    { key: 'cessRate', label: 'Cess %' },
    { key: 'isActive', label: 'Shown', render: shownCell },
    { key: 'a', label: 'Actions', render: actions },
  ];

  const nameCols = [
    { key: 'name', label: 'Name' },
    { key: 'isActive', label: 'Shown', render: shownCell },
    { key: 'a', label: 'Actions', render: actions },
  ];

  const set = (k, v) => setEdit((e) => {
    const next = { ...e, [k]: v };
    // IGST typed: split into SGST / CGST halves, as GST works within the state
    if (k === 'igstRate' && e.kind === 'taxSlab') {
      const half = Number(v || 0) / 2;
      next.sgstRate = String(half);
      next.cgstRate = String(half);
    }
    return next;
  });

  return (
    <div className="space-y-5">
      <AdminPageHeader
        title="Global Masters"
        subtitle="Books, GST tax slabs, bill types and bank names that every company sees"
        actions={<AdminButton icon={Plus} onClick={() => setEdit(blank(tab))}>{`New ${KINDS[tab][1]}`}</AdminButton>}
      />
      <div style={{ display: 'flex', gap: 8 }}>
        <AdminButton variant={tab === 'book' ? 'primary' : 'ghost'} icon={BookOpen} onClick={() => setTab('book')}>Books</AdminButton>
        <AdminButton variant={tab === 'taxSlab' ? 'primary' : 'ghost'} icon={Percent} onClick={() => setTab('taxSlab')}>Tax Slabs</AdminButton>
        <AdminButton variant={tab === 'billType' ? 'primary' : 'ghost'} icon={Tag} onClick={() => setTab('billType')}>Type</AdminButton>
        <AdminButton variant={tab === 'bankName' ? 'primary' : 'ghost'} icon={Landmark} onClick={() => setTab('bankName')}>Bank Name</AdminButton>
      </div>

      <AdminGlassCard className="p-4">
        <div style={{ fontSize: 12, opacity: 0.8, lineHeight: 1.6 }}>
          {tab === 'book' ? (
            <>
              Books added here appear in <b>every company&apos;s Book Selection</b> for that module, next to the company&apos;s own books.
              Built-in books (always there for companies without their own): {MODULES.map(([k, l]) => `${l}: ${BUILT_IN_BOOKS[k]}`).join(' · ')}.
              A company that came from JSM shows its own JSM books plus the books added here.
            </>
          ) : KINDS[tab][2] ? KINDS[tab][2] : (
            <>
              Slabs added here appear in <b>every company&apos;s Item master GST list</b>. A slab with the same name as a built-in one
              ({BUILT_IN_SLABS}) replaces it. <AdminBadge variant="warning">Safe</AdminBadge> Changing a rate applies to items picked or re-saved
              from now on; items and bills already saved keep their rate.
            </>
          )}
        </div>
      </AdminGlassCard>

      {loading ? <div style={{ padding: 16 }}>Loading…</div> : (
        <AdminTable
          columns={tab === 'book' ? bookCols : tab === 'taxSlab' ? slabCols : nameCols}
          rows={list.map((r) => ({ ...r, id: r._id }))}
          emptyMessage={`No global ${KINDS[tab][0].toLowerCase()} yet`}
        />
      )}

      <AdminModal
        open={Boolean(edit)}
        onClose={() => setEdit(null)}
        title={`${edit?._id ? 'Edit' : 'New'} ${KINDS[edit?.kind]?.[1] || ''}`}
        subtitle="Every company sees this"
      >
        {edit && (
          <div className="space-y-3">
            {edit.kind === 'book' && (
              <AdminField label="Module">
                <AdminSelect value={edit.module} onChange={(e) => set('module', e.target.value)}>
                  {MODULES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </AdminSelect>
              </AdminField>
            )}
            <AdminField label={edit.kind === 'book' ? 'Book Name' : edit.kind === 'taxSlab' ? 'Slab Name (e.g. GST 5%)' : `${KINDS[edit.kind][1]}`}>
              <AdminInput value={edit.name} onChange={(e) => set('name', e.target.value.toUpperCase())} autoFocus />
            </AdminField>
            {edit.kind === 'book' ? (
              <AdminField label="Book Code">
                <AdminInput value={edit.code} onChange={(e) => set('code', e.target.value)} />
              </AdminField>
            ) : edit.kind !== 'taxSlab' ? null : (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <AdminField label="IGST % (total GST)"><AdminInput type="number" step="0.01" value={edit.igstRate} onChange={(e) => set('igstRate', e.target.value)} /></AdminField>
                <AdminField label="Cess %"><AdminInput type="number" step="0.01" value={edit.cessRate} onChange={(e) => set('cessRate', e.target.value)} /></AdminField>
                <AdminField label="SGST %"><AdminInput type="number" step="0.001" value={edit.sgstRate} onChange={(e) => set('sgstRate', e.target.value)} /></AdminField>
                <AdminField label="CGST %"><AdminInput type="number" step="0.001" value={edit.cgstRate} onChange={(e) => set('cgstRate', e.target.value)} /></AdminField>
              </div>
            )}
            <AdminField label="Order (smaller shows first)">
              <AdminInput type="number" value={edit.sortOrder} onChange={(e) => set('sortOrder', Number(e.target.value || 100))} />
            </AdminField>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', paddingTop: 6 }}>
              <AdminButton variant="ghost" onClick={() => setEdit(null)}>Cancel</AdminButton>
              <AdminButton loading={saving} onClick={save}>Save</AdminButton>
            </div>
          </div>
        )}
      </AdminModal>
    </div>
  );
}
