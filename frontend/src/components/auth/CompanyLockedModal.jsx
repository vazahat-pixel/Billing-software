import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Ban } from 'lucide-react';
import { authApi } from '../../api';
import api from '../../api/client';
import { useLocalApiAsSourceOfTruth } from '../../utils/desktopMode';
import { logoutWithSync } from '../../utils/safeLogout';
import ErpTopLayer from '../erp/ErpTopLayer';

/**
 * Shown over every screen when the server says the company (or its main company) was suspended by
 * the administrator ('erp-company-locked', raised by the API client on errorCode COMPANY_LOCKED).
 * Nothing can be used until the administrator unlocks it. "Check again" asks the server once more.
 */
export default function CompanyLockedModal() {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const checkRef = useRef(null);
  const openRef = useRef(false);
  const desktopLocal = useLocalApiAsSourceOfTruth();

  useEffect(() => {
    const onLocked = (e) => {
      setMessage(e.detail?.message || '');
      // Other requests refused while the screen is up must not clear the last "Check again" answer.
      if (openRef.current) return;
      openRef.current = true;
      setNote('');
      setOpen(true);
      setTimeout(() => checkRef.current?.focus(), 50);
    };
    window.addEventListener('erp-company-locked', onLocked);
    if (window.__erpCompanyLocked) onLocked({ detail: window.__erpCompanyLocked });
    return () => window.removeEventListener('erp-company-locked', onLocked);
  }, []);

  if (!open) return null;

  const checkAgain = async () => {
    setBusy(true);
    setNote('');
    try {
      // On the desktop the lock is this PC's copy: ask the cloud first, so an account the admin opened
      // again opens here at once instead of at the next sync round.
      if (desktopLocal) await api.post('/desktop/sync-now', {}, { timeout: 60000 }).catch(() => {});
      await authApi.me();
      window.__erpCompanyLocked = null;
      openRef.current = false;
      setOpen(false);
      window.location.reload();
    } catch (err) {
      const code = err?.response?.data?.errorCode;
      setNote(code === 'COMPANY_LOCKED' ? 'Still suspended. Abhi bhi band hai — administrator se baat karein.' : (err?.friendlyMessage || err?.message || 'Could not check'));
    } finally {
      setBusy(false);
    }
  };

  const logout = async () => {
    if (await logoutWithSync()) {
      window.__erpCompanyLocked = null;
      openRef.current = false;
      setOpen(false);
      navigate('/login');
    }
  };

  return (
    <ErpTopLayer>
      <div className="fixed inset-0 z-[10090] flex items-center justify-center bg-black/60 p-4" data-company-locked>
        <div className="w-full max-w-md rounded-xl bg-white shadow-2xl border border-slate-300 overflow-hidden">
          <div className="bg-[#7f1d1d] text-white px-4 py-3 flex items-center gap-2">
            <Ban size={16} />
            <span className="text-sm font-bold">Company suspended by administrator</span>
          </div>
          <div className="p-4 space-y-2 text-[12px] text-slate-700">
            <p>{message || 'This company account is locked. Contact your administrator.'}</p>
            <p className="text-slate-500">Yeh company administrator ne band ki hai. Chalu hone ke baad &quot;Check again&quot; dabayein.</p>
            {note && <p className="text-rose-600">{note}</p>}
          </div>
          <div className="flex gap-2 p-3 border-t border-slate-100 bg-slate-50">
            <button
              ref={checkRef}
              type="button"
              onClick={checkAgain}
              disabled={busy}
              className="flex-1 h-9 rounded-lg bg-blue-700 text-white text-xs font-bold disabled:opacity-50"
            >
              {busy ? 'Checking…' : 'Check again'}
            </button>
            <button
              type="button"
              onClick={logout}
              disabled={busy}
              className="h-9 px-3 rounded-lg border border-slate-300 text-xs font-bold text-slate-700"
            >
              Logout
            </button>
          </div>
        </div>
      </div>
    </ErpTopLayer>
  );
}
