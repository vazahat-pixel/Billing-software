import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Search } from 'lucide-react';
import { buildMenuCatalog, catalogIds, catalogNodeModules } from '../dashboardMenu';

/**
 * Plan Builder > Menu Access: every top-bar menu entry (with its sub-menus), the quick toolbar and the
 * desk icons, each with a tick. A tick taken off goes into the plan's features.menuOff list; the client's
 * screen then leaves that entry out. Anything not in the list is on.
 */
const sectionLeafIds = (section) => (section.children || []).flatMap((c) => catalogIds(c));

const matches = (node, q) => {
   if (!q) return true;
   if (node.label.toLowerCase().includes(q)) return true;
   return (node.children || []).some((c) => matches(c, q));
};

function Tick({ checked, partial, onChange, label }) {
   return (
      <input
         type="checkbox"
         className="w-3.5 h-3.5 accent-violet-500 cursor-pointer shrink-0"
         checked={checked}
         ref={(el) => { if (el) el.indeterminate = !!partial; }}
         onChange={onChange}
         aria-label={label}
      />
   );
}

export default function PlanMenuAccess({ value, onChange, modules = null }) {
   const catalog = useMemo(() => buildMenuCatalog(), []);
   const off = useMemo(() => new Set(Array.isArray(value) ? value : []), [value]);
   const [open, setOpen] = useState({});
   const [query, setQuery] = useState('');
   const q = query.trim().toLowerCase();

   const total = useMemo(() => catalog.reduce((n, s) => n + sectionLeafIds(s).length, 0), [catalog]);

   const commit = (next) => onChange([...next].sort());

   // ids of a node's ancestors, for switching a child back on under a folder that was off
   const ancestorsOf = useMemo(() => {
      const map = new Map();
      const walk = (nodes, chain) => {
         for (const n of nodes) {
            map.set(n.id, chain);
            if (n.children) walk(n.children, [...chain, n.id]);
         }
      };
      for (const s of catalog) walk(s.children || [], []);
      return map;
   }, [catalog]);

   const setNode = (node, turnOn) => {
      const next = new Set(off);
      const ids = catalogIds(node);
      if (turnOn) {
         ids.forEach((id) => next.delete(id));
         (ancestorsOf.get(node.id) || []).forEach((id) => next.delete(id));
      } else {
         ids.forEach((id) => next.add(id));
      }
      commit(next);
   };

   const setSection = (section, turnOn) => {
      const next = new Set(off);
      sectionLeafIds(section).forEach((id) => (turnOn ? next.delete(id) : next.add(id)));
      commit(next);
   };

   const setAll = (turnOn) => {
      const next = new Set(off);
      catalog.forEach((s) => sectionLeafIds(s).forEach((id) => (turnOn ? next.delete(id) : next.add(id))));
      commit(next);
   };

   // entries switched off, counting everything under a folder that is off
   const countOff = (nodes, parentOff) => (nodes || []).reduce((n, node) => {
      const isOff = parentOff || off.has(node.id);
      return n + (isOff ? 1 : 0) + countOff(node.children, isOff);
   }, 0);

   const renderNodes = (nodes, depth, parentOff) => nodes
      .filter((n) => matches(n, q))
      .map((n) => {
         const isOff = parentOff || off.has(n.id);
         const hasKids = Array.isArray(n.children) && n.children.length > 0;
         const kidIds = hasKids ? n.children.flatMap((c) => catalogIds(c)) : [];
         const kidsOff = hasKids ? countOff(n.children, isOff) : 0;
         const expanded = q ? true : !!open[n.id];
         // its module is off above, so the client does not get it whatever the tick says
         const moduleOff = hasKids ? null : catalogNodeModules(n).find((m) => modules?.[m] === false);
         return (
            <div key={n.id}>
               <div className="flex items-center gap-1.5 py-[3px] hover:bg-white/[0.03] rounded" style={{ paddingLeft: depth * 16 }}>
                  {hasKids ? (
                     <button type="button" className="text-slate-500 hover:text-slate-200 w-4" onClick={() => setOpen((p) => ({ ...p, [n.id]: !p[n.id] }))} aria-label={expanded ? 'Close' : 'Open'}>
                        {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                     </button>
                  ) : <span className="w-4" />}
                  <label className="flex items-center gap-2 cursor-pointer min-w-0">
                     <Tick
                        checked={!isOff}
                        partial={!isOff && kidsOff > 0}
                        onChange={() => setNode(n, isOff)}
                        label={n.label}
                     />
                     <span className={`text-[11px] truncate ${isOff || moduleOff ? 'text-slate-600 line-through' : 'text-slate-300'}`}>{n.label}</span>
                     {moduleOff && <span className="text-[9px] text-amber-700 shrink-0">{moduleOff} module band</span>}
                     {hasKids && <span className="text-[9px] text-slate-600 shrink-0">({kidIds.length - kidsOff}/{kidIds.length})</span>}
                  </label>
               </div>
               {hasKids && expanded && renderNodes(n.children, depth + 1, isOff)}
            </div>
         );
      });

   const allOff = catalog.reduce((n, s) => n + countOff(s.children, false), 0);

   return (
      <div className="col-span-2" style={{ gridColumn: '1 / -1' }} data-plan-menu-access>
         <div className="flex items-center justify-between gap-3 mb-2 flex-wrap">
            <div>
               <p className="dark-input__label !mb-0">Menu Access — top bar, quick toolbar & desk icons</p>
               <p className="text-[9px] text-slate-600">Tick hatao to client ke screen se wo option hat jaata hai. {total - allOff} of {total} on.</p>
            </div>
            <div className="flex items-center gap-2">
               <div className="flex items-center gap-1 px-2 h-7 rounded border border-white/[0.08] bg-white/[0.02]">
                  <Search size={11} className="text-slate-500" />
                  <input
                     className="bg-transparent text-[11px] text-slate-200 outline-none w-36"
                     placeholder="Find menu…"
                     value={query}
                     onChange={(e) => setQuery(e.target.value)}
                  />
               </div>
               <button type="button" className="h-7 px-2 text-[10px] font-bold rounded border border-emerald-600/50 text-emerald-300 hover:bg-emerald-600/20" onClick={() => setAll(true)}>All on</button>
               <button type="button" className="h-7 px-2 text-[10px] font-bold rounded border border-rose-600/50 text-rose-300 hover:bg-rose-600/20" onClick={() => setAll(false)}>All off</button>
            </div>
         </div>
         <div className="grid grid-cols-2 gap-2">
            {catalog.filter((s) => matches(s, q)).map((s) => {
               const ids = sectionLeafIds(s);
               const sOff = countOff(s.children, false);
               const expanded = q ? true : !!open[s.id];
               return (
                  <div key={s.id} className="p-2 bg-white/[0.02] border border-white/[0.04] rounded-xl self-start" data-plan-menu-section={s.label}>
                     <div className="flex items-center gap-1.5">
                        <button type="button" className="text-slate-400 hover:text-white w-4" onClick={() => setOpen((p) => ({ ...p, [s.id]: !p[s.id] }))} aria-label={expanded ? 'Close' : 'Open'}>
                           {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                        </button>
                        <label className="flex items-center gap-2 cursor-pointer flex-1 min-w-0">
                           <Tick checked={sOff < ids.length} partial={sOff > 0 && sOff < ids.length} onChange={() => setSection(s, sOff > 0)} label={s.label} />
                           <span className="text-xs font-bold text-slate-200 truncate">{s.label}</span>
                        </label>
                        <span className={`text-[9px] font-bold shrink-0 ${sOff ? 'text-amber-400' : 'text-slate-600'}`}>{ids.length - sOff}/{ids.length}</span>
                     </div>
                     {expanded && (
                        <div className="mt-1.5 pt-1.5 border-t border-white/[0.05] max-h-72 overflow-y-auto pr-1">
                           {renderNodes(s.children || [], 0, false)}
                        </div>
                     )}
                  </div>
               );
            })}
         </div>
      </div>
   );
}
