import React, { useEffect, useState } from 'react';
import { CreditCard, Check, Shield, Package, Database, Users as UsersIcon, Trash2, Plus, Zap, X, ToggleLeft, ToggleRight, ChevronDown, ChevronUp, FileText, ShoppingCart, Wrench, Calculator, BarChart2, Receipt, Settings, Wifi, Smartphone, FolderKanban, Edit3 } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import useAdminStore from '../../store/useAdminStore';
import { erpConfirm } from '../../utils/confirm';
import { notifyError } from '../../utils/notify';
import PlanMenuAccess from './PlanMenuAccess';
import { moduleMenusAllOff, withModuleMenusOn } from '../dashboardMenu';

/* ── Module Icon Map ── */
const moduleIcons = {
    purchase: ShoppingCart,
    inventory: Package,
    jobWork: Wrench,
    sales: Receipt,
    accounting: Calculator,
    gst: FileText,
    reports: BarChart2,
    masters: Settings,
    utilities: Settings,
};

const moduleColors = {
    purchase: 'from-blue-500 to-cyan-500',
    inventory: 'from-amber-500 to-orange-500',
    jobWork: 'from-purple-500 to-violet-600',
    sales: 'from-emerald-500 to-teal-500',
    accounting: 'from-rose-500 to-pink-500',
    gst: 'from-indigo-500 to-blue-600',
    reports: 'from-slate-500 to-gray-600',
    masters: 'from-zinc-500 to-slate-600',
    utilities: 'from-slate-400 to-zinc-500',
};

/* ── Toggle Switch ── */
const Toggle = ({ checked, onChange }) => (
    <button
        type="button"
        onClick={onChange}
        className={`toggle-switch ${checked ? 'toggle-switch--on' : ''}`}
    >
        <motion.div
            className="toggle-knob"
            animate={{ x: checked ? 16 : 0 }}
            transition={{ type: 'spring', stiffness: 400, damping: 25 }}
        />
    </button>
);

/* ── Plan Card ── */
const PlanCard = ({ plan, categories = [], onEdit, onDelete }) => {
    const activeModules = Object.entries(plan.features?.modules || {}).filter(([_, v]) => v).map(([k]) => k);
    const hasOffline = plan.features?.offlineMode || plan.features?.modules?.offline;
    const hasMobile = !!plan.features?.mobileView;
    const catObj = typeof plan.categoryId === 'object' && plan.categoryId !== null
        ? plan.categoryId
        : categories.find((c) => String(c._id) === String(plan.categoryId));

    return (
        <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            whileHover={{ y: -4 }}
            className="plan-card"
        >
            {/* Top Gradient Strip */}
            <div className="plan-card__strip" />

            {/* Header */}
            <div className="plan-card__head">
                <div>
                    {catObj?.name && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 mb-1.5">
                            <FolderKanban size={10} /> {catObj.name}
                        </span>
                    )}
                    <h3 className="plan-card__name">{plan.name}</h3>
                    <div className="flex items-baseline gap-1 mt-1">
                        <span className="plan-card__price">₹{plan.priceMonthly}</span>
                        <span className="plan-card__price-unit">/mo</span>
                    </div>
                </div>
                <div className="plan-card__badge">
                    <Zap size={10} />{plan.isActive ? 'Active' : 'Draft'}
                </div>
            </div>

            {/* Active Modules */}
            <div className="plan-card__modules">
                {hasOffline && (
                    <span className="module-pill"><Wifi size={10} /> offline</span>
                )}
                <span className="module-pill">
                    <Smartphone size={10} /> {hasMobile ? 'Mobile · view only' : 'No mobile'}
                </span>
                {activeModules.length > 0 ? activeModules.map(mod => {
                    const Icon = moduleIcons[mod] || Package;
                    return (
                        <span key={mod} className="module-pill">
                            <Icon size={10} /> {mod}
                        </span>
                    );
                }) : (
                    <span className="text-xs text-slate-600 italic">No modules enabled</span>
                )}
            </div>

            {/* Limits */}
            <div className="plan-card__limits">
                <div className="limit-item">
                    <UsersIcon size={12} className="text-slate-600" />
                    <span>{plan.limits?.users || 1} Users</span>
                </div>
                <div className="limit-item">
                    <FileText size={12} className="text-slate-600" />
                    <span>{plan.limits?.invoicesPerMonth || 100} Invoices/mo</span>
                </div>
                <div className="limit-item">
                    <Database size={12} className="text-slate-600" />
                    <span>{plan.limits?.storageMb || 500} MB Storage</span>
                </div>
            </div>

            {/* Actions */}
            <div className="plan-card__actions">
                <button onClick={() => onEdit(plan)} className="plan-edit-btn">
                    Edit Plan
                </button>
                <button onClick={() => onDelete(plan._id, plan.name)} className="plan-delete-btn">
                    <Trash2 size={14} />
                </button>
            </div>
        </motion.div>
    );
};

/* ── Plan Builder Modal ── */
const PlanBuilderModal = ({ plan, categories = [], onCreateCategory, onClose, onSave }) => {
    const initialCatId = typeof plan?.categoryId === 'object' && plan?.categoryId !== null
        ? plan.categoryId._id
        : (plan?.categoryId || '');
    const [form, setForm] = useState({ ...plan, categoryId: initialCatId });
    const [expandedModule, setExpandedModule] = useState(null);
    const [quickCatName, setQuickCatName] = useState('');
    const [addingCat, setAddingCat] = useState(false);

    const handleQuickCreateCategory = async () => {
        const name = quickCatName.trim();
        if (!name || !onCreateCategory) return;
        try {
            const created = await onCreateCategory({ name, sortOrder: categories.length * 10 + 10, isActive: true });
            if (created?._id) setForm((prev) => ({ ...prev, categoryId: created._id }));
            setQuickCatName('');
            setAddingCat(false);
        } catch (err) {
            notifyError(err, 'Failed to create category');
        }
    };

    const toggleFeature = (key) => {
        setForm(prev => ({
            ...prev,
            features: {
                ...prev.features,
                [key]: !prev.features[key],
                modules: {
                    ...prev.features.modules,
                    ...(key === 'offlineMode' ? { offline: !prev.features.offlineMode } : {})
                }
            }
        }));
    };

    // Switching a module on also ticks its menus when all of them were off; a hand-made choice of menus stays.
    const toggleModule = (module) => {
        setForm(prev => {
            const modules = { ...prev.features.modules, [module]: !prev.features.modules[module] };
            const menuOff = prev.features.menuOff || [];
            return {
                ...prev,
                features: {
                    ...prev.features,
                    modules,
                    menuOff: modules[module] && moduleMenusAllOff(menuOff, modules, module)
                        ? withModuleMenusOn(menuOff, modules, module)
                        : menuOff,
                },
            };
        });
    };

    const turnModuleMenusOn = (module) => {
        setForm(prev => ({
            ...prev,
            features: { ...prev.features, menuOff: withModuleMenusOn(prev.features.menuOff, prev.features.modules, module) },
        }));
    };

    // Saving with a module on and all its menus off hides that module from the client: ask first.
    const submitPlan = async (e) => {
        e.preventDefault();
        const { modules = {}, menuOff = [] } = form.features || {};
        const hidden = Object.keys(modules).filter((m) => modules[m] && moduleMenusAllOff(menuOff, modules, m));
        if (!hidden.length) { onSave(form); return; }
        const names = hidden.map((m) => m.charAt(0).toUpperCase() + m.slice(1)).join(', ');
        const turnOn = await erpConfirm({
            title: 'Module on hai, menu band hai',
            message: `${names} on hai, par Menu Access me inke menu band hain, isliye client ko ye nahi dikhenge. Inke menu bhi on kar dein?`,
            confirmLabel: 'Menu on karke save karo',
            cancelLabel: 'Band hi rakho, save karo',
            defaultFocus: 'confirm',
        });
        onSave(turnOn
            ? { ...form, features: { ...form.features, menuOff: hidden.reduce((off, m) => withModuleMenusOn(off, modules, m), menuOff) } }
            : form);
    };

    const toggleField = (module, field) => {
        setForm(prev => ({
            ...prev,
            features: {
                ...prev.features,
                fields: {
                    ...prev.features.fields,
                    [module]: { ...prev.features.fields[module], [field]: !prev.features.fields[module][field] }
                }
            }
        }));
    };

    const setLimit = (key, val) => setForm(prev => ({ ...prev, limits: { ...prev.limits, [key]: val } }));

    return (
        <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/80 backdrop-blur-2xl z-50 flex items-center justify-center p-4"
        >
            <motion.div
                initial={{ scale: 0.92, y: 24 }}
                animate={{ scale: 1, y: 0 }}
                exit={{ scale: 0.92, y: 24 }}
                className="plan-builder"
            >
                {/* Header */}
                <div className="plan-builder__header">
                    <div>
                        <h3 className="text-base font-black text-white">Plan Builder</h3>
                        <p className="text-xs text-slate-500 mt-0.5">Configure modules, field access & usage limits</p>
                    </div>
                    <button onClick={onClose} className="dark-modal__close">
                        <X size={16} />
                    </button>
                </div>

                <form onSubmit={submitPlan} className="flex flex-col" style={{ maxHeight: 'calc(90vh - 80px)' }}>
                    <div className="plan-builder__body">
                        {/* Left: Basics & Limits */}
                        <div className="space-y-5">
                            <div>
                                <label className="dark-input__label">Plan Name</label>
                                <input
                                    className="dark-input"
                                    value={form.name}
                                    onChange={e => setForm({ ...form, name: e.target.value })}
                                    placeholder="e.g. Enterprise Plus"
                                    required
                                />
                            </div>
                            <div>
                                <div className="flex items-center justify-between mb-1">
                                    <label className="dark-input__label !mb-0">Plan Category (Market / Segment)</label>
                                    <button
                                        type="button"
                                        onClick={() => setAddingCat((v) => !v)}
                                        className="text-[11px] font-bold text-indigo-400 hover:text-indigo-300"
                                    >
                                        {addingCat ? 'Cancel' : '+ New Category'}
                                    </button>
                                </div>
                                {addingCat ? (
                                    <div className="flex gap-2">
                                        <input
                                            className="dark-input"
                                            value={quickCatName}
                                            onChange={(e) => setQuickCatName(e.target.value)}
                                            placeholder="e.g. Textile Market"
                                        />
                                        <button
                                            type="button"
                                            onClick={handleQuickCreateCategory}
                                            className="admin-primary-btn shrink-0"
                                        >
                                            Add
                                        </button>
                                    </div>
                                ) : (
                                    <select
                                        className="dark-input"
                                        value={form.categoryId || ''}
                                        onChange={(e) => setForm({ ...form, categoryId: e.target.value || null })}
                                    >
                                        <option value="">-- Uncategorized --</option>
                                        {categories.map((cat) => (
                                            <option key={cat._id} value={cat._id}>{cat.name}</option>
                                        ))}
                                    </select>
                                )}
                            </div>
                            <div>
                                <label className="dark-input__label">Description</label>
                                <input
                                    className="dark-input"
                                    value={form.description || ''}
                                    onChange={e => setForm({ ...form, description: e.target.value })}
                                    placeholder="Short marketing blurb"
                                />
                            </div>
                            <div className="grid grid-cols-2 gap-3">
                                <div>
                                    <label className="dark-input__label">Monthly Price (₹)</label>
                                    <input type="number" className="dark-input" value={form.priceMonthly} onChange={e => setForm({ ...form, priceMonthly: e.target.value })} />
                                </div>
                                <div>
                                    <label className="dark-input__label">Yearly Price (₹)</label>
                                    <input type="number" className="dark-input" value={form.priceYearly} onChange={e => setForm({ ...form, priceYearly: e.target.value })} />
                                </div>
                            </div>
                            <div className="grid grid-cols-2 gap-3">
                                <div>
                                    <label className="dark-input__label">Trial days</label>
                                    <input type="number" className="dark-input" value={form.trialDays ?? 14} onChange={e => setForm({ ...form, trialDays: Number(e.target.value) })} />
                                </div>
                                <div className="flex items-center justify-between p-3 bg-white/[0.02] border border-white/[0.04] rounded-xl mt-5">
                                    <div>
                                        <p className="text-xs font-bold text-slate-300">Public on signup</p>
                                        <p className="text-[10px] text-slate-600">Show in /signup catalog</p>
                                    </div>
                                    <Toggle checked={form.isPublic !== false} onChange={() => setForm({ ...form, isPublic: form.isPublic === false })} />
                                </div>
                            </div>

                            <div>
                                <p className="dark-input__label mb-3">Usage Limits</p>
                                <div className="space-y-3">
                                    {[
                                        { key: 'users', icon: UsersIcon, label: 'Max Users' },
                                        { key: 'invoicesPerMonth', icon: FileText, label: 'Invoices / Month' },
                                        { key: 'storageMb', icon: Database, label: 'Storage (MB)' },
                                    ].map(({ key, icon: Icon, label }) => (
                                        <div key={key} className="flex items-center gap-3 bg-white/[0.02] border border-white/[0.04] rounded-xl p-3">
                                            <div className="w-7 h-7 rounded-lg bg-violet-500/10 flex items-center justify-center">
                                                <Icon size={13} className="text-violet-400" />
                                            </div>
                                            <span className="text-xs font-bold text-slate-400 flex-1">{label}</span>
                                            <input
                                                type="number"
                                                className="w-20 bg-transparent border border-white/[0.08] rounded-lg px-2 py-1 text-xs font-black text-white text-right outline-none focus:border-violet-500"
                                                value={form.limits[key]}
                                                onChange={e => setLimit(key, e.target.value)}
                                            />
                                        </div>
                                    ))}
                                </div>
                            </div>

                            <div className="flex items-center justify-between p-3 bg-white/[0.02] border border-white/[0.04] rounded-xl">
                                <div>
                                    <p className="text-xs font-bold text-slate-300">Plan Status</p>
                                    <p className="text-[10px] text-slate-600">Enable / disable this plan</p>
                                </div>
                                <Toggle checked={form.isActive} onChange={() => setForm({ ...form, isActive: !form.isActive })} />
                            </div>

                            <div className="flex items-center justify-between p-3 bg-white/[0.02] border border-white/[0.04] rounded-xl">
                                <div className="flex items-center gap-2">
                                    <Wifi size={13} className="text-emerald-400" />
                                    <div>
                                        <p className="text-xs font-bold text-slate-300">Offline Mode</p>
                                        <p className="text-[9px] text-slate-600">Work without internet</p>
                                    </div>
                                </div>
                                <Toggle checked={!!form.features?.offlineMode} onChange={() => toggleFeature('offlineMode')} />
                            </div>

                            <div className="flex items-center justify-between p-3 bg-white/[0.02] border border-white/[0.04] rounded-xl">
                                <div className="flex items-center gap-2">
                                    <Smartphone size={13} className="text-teal-400" />
                                    <div>
                                        <p className="text-xs font-bold text-slate-300">Mobile view</p>
                                        <p className="text-[9px] text-slate-600">Owner phone par sirf dekh sakta hai, edit nahi</p>
                                    </div>
                                </div>
                                <Toggle checked={!!form.features?.mobileView} onChange={() => toggleFeature('mobileView')} />
                            </div>
                        </div>

                        {/* Right: Module Gating */}
                        <div>
                            <p className="dark-input__label mb-3">Module & Feature Access</p>
                            <div className="space-y-2">
                                {Object.entries(form.features?.modules || {}).map(([module, active]) => {
                                    const Icon = moduleIcons[module] || Package;
                                    const color = moduleColors[module] || 'from-slate-500 to-gray-600';
                                    const hasFields = form.features?.fields?.[module] && Object.keys(form.features.fields[module]).length > 0;
                                    const isExpanded = expandedModule === module;
                                    const menusOff = active && moduleMenusAllOff(form.features?.menuOff, form.features?.modules, module);

                                    return (
                                        <div key={module} className={`module-row ${active ? 'module-row--on' : ''}`}>
                                            <div className="flex items-center gap-3">
                                                <div className={`module-row__icon bg-gradient-to-br ${color} ${!active ? 'opacity-40' : ''}`}>
                                                    <Icon size={13} />
                                                </div>
                                                <div className="flex-1">
                                                    <p className="text-xs font-bold text-slate-300 capitalize">{module}</p>
                                                    <p className="text-[9px] text-slate-600">{active ? 'Enabled' : 'Disabled'}</p>
                                                </div>
                                                {hasFields && active && (
                                                    <button
                                                        type="button"
                                                        onClick={() => setExpandedModule(isExpanded ? null : module)}
                                                        className="text-slate-600 hover:text-violet-400 transition-colors"
                                                    >
                                                        {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                                                    </button>
                                                )}
                                                <Toggle checked={active} onChange={() => toggleModule(module)} />
                                            </div>
                                            {menusOff && (
                                                <div className="flex items-center justify-between gap-2 mt-2" data-module-menus-off={module}>
                                                    <p className="text-[10px] font-bold text-amber-700">Module on hai, par iske saare menu band hain. Client ko nahi dikhega.</p>
                                                    <button
                                                        type="button"
                                                        onClick={() => turnModuleMenusOn(module)}
                                                        className="h-6 px-2 text-[10px] font-bold rounded border border-emerald-700 text-emerald-800 hover:bg-emerald-600/20 shrink-0"
                                                    >
                                                        Menu on karo
                                                    </button>
                                                </div>
                                            )}

                                            <AnimatePresence>
                                                {active && hasFields && isExpanded && (
                                                    <motion.div
                                                        initial={{ height: 0, opacity: 0 }}
                                                        animate={{ height: 'auto', opacity: 1 }}
                                                        exit={{ height: 0, opacity: 0 }}
                                                        className="overflow-hidden mt-3 pt-3 border-t border-white/[0.05]"
                                                    >
                                                        <p className="text-[9px] font-black text-slate-600 uppercase tracking-widest mb-2">Field Access</p>
                                                        <div className="grid grid-cols-2 gap-2">
                                                            {Object.entries(form.features.fields[module]).map(([field, fieldActive]) => (
                                                                <label key={field} className="flex items-center gap-2 cursor-pointer group">
                                                                    <div
                                                                        onClick={() => toggleField(module, field)}
                                                                        className={`w-4 h-4 rounded border flex items-center justify-center cursor-pointer transition-all ${fieldActive ? 'bg-violet-500 border-violet-500' : 'border-slate-600'}`}
                                                                    >
                                                                        {fieldActive && <Check size={10} className="text-white" />}
                                                                    </div>
                                                                    <span className="text-[10px] font-bold text-slate-500 group-hover:text-slate-300 capitalize">{field}</span>
                                                                </label>
                                                            ))}
                                                        </div>
                                                    </motion.div>
                                                )}
                                            </AnimatePresence>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>

                        <PlanMenuAccess
                            value={form.features?.menuOff || []}
                            modules={form.features?.modules}
                            onChange={(menuOff) => setForm((prev) => ({ ...prev, features: { ...prev.features, menuOff } }))}
                        />
                    </div>

                    {/* Footer */}
                    <div className="plan-builder__footer">
                        <button type="button" onClick={onClose} className="plan-cancel-btn">
                            Discard
                        </button>
                        <button type="submit" className="dark-submit-btn flex-1">
                            <Shield size={15} /> Save Plan Configuration
                        </button>
                    </div>
                </form>
            </motion.div>
        </motion.div>
    );
};

/* ── Category Manager Modal ── */
const CategoryManagerModal = ({ categories, onSave, onDelete, onClose }) => {
    const [editing, setEditing] = useState({ name: '', description: '', sortOrder: 100, isActive: true });
    const [saving, setSaving] = useState(false);

    const submit = async (e) => {
        e.preventDefault();
        if (!editing.name?.trim()) return;
        setSaving(true);
        try {
            await onSave({
                ...editing,
                name: editing.name.trim(),
                sortOrder: Number(editing.sortOrder) || 100,
            });
            setEditing({ name: '', description: '', sortOrder: 100, isActive: true });
        } catch (err) {
            notifyError(err, 'Failed to save category');
        } finally {
            setSaving(false);
        }
    };

    return (
        <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/80 backdrop-blur-2xl z-50 flex items-center justify-center p-4"
        >
            <motion.div
                initial={{ scale: 0.92, y: 20 }}
                animate={{ scale: 1, y: 0 }}
                exit={{ scale: 0.92, y: 20 }}
                className="plan-builder max-w-2xl w-full"
            >
                <div className="plan-builder__header">
                    <div>
                        <h3 className="text-base font-black text-white">Plan Categories</h3>
                        <p className="text-xs text-slate-500 mt-0.5">Create categories like Textile Market, Garment Retail, Wholesale and map plans to them</p>
                    </div>
                    <button onClick={onClose} className="dark-modal__close">
                        <X size={16} />
                    </button>
                </div>

                <div className="p-6 space-y-5 max-h-[75vh] overflow-y-auto">
                    <form onSubmit={submit} className="bg-white/[0.02] border border-white/[0.06] rounded-xl p-4 space-y-3">
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <div className="sm:col-span-2">
                                <label className="dark-input__label">Category Name</label>
                                <input
                                    className="dark-input"
                                    value={editing.name}
                                    onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                                    placeholder="e.g. Textile Market"
                                    required
                                />
                            </div>
                            <div>
                                <label className="dark-input__label">Sort Order</label>
                                <input
                                    type="number"
                                    className="dark-input"
                                    value={editing.sortOrder}
                                    onChange={(e) => setEditing({ ...editing, sortOrder: Number(e.target.value) })}
                                />
                            </div>
                        </div>
                        <div>
                            <label className="dark-input__label">Description (optional)</label>
                            <input
                                className="dark-input"
                                value={editing.description || ''}
                                onChange={(e) => setEditing({ ...editing, description: e.target.value })}
                                placeholder="Short description for this segment"
                            />
                        </div>
                        <div className="flex items-center justify-between pt-1">
                            <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                                <input
                                    type="checkbox"
                                    checked={editing.isActive !== false}
                                    onChange={(e) => setEditing({ ...editing, isActive: e.target.checked })}
                                />
                                Active (visible in public plans)
                            </label>
                            <div className="flex gap-2">
                                {editing._id && (
                                    <button
                                        type="button"
                                        onClick={() => setEditing({ name: '', description: '', sortOrder: 100, isActive: true })}
                                        className="plan-cancel-btn"
                                    >
                                        Cancel Edit
                                    </button>
                                )}
                                <button type="submit" disabled={saving} className="admin-primary-btn">
                                    <Plus size={14} /> {editing._id ? 'Update Category' : 'Create Category'}
                                </button>
                            </div>
                        </div>
                    </form>

                    <div className="space-y-2">
                        {categories.map((cat) => (
                            <div key={cat._id} className="flex items-center justify-between gap-3 p-3 rounded-xl bg-white/[0.02] border border-white/[0.05]">
                                <div className="min-w-0">
                                    <div className="flex items-center gap-2">
                                        <span className="text-sm font-bold text-white truncate">{cat.name}</span>
                                        <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${cat.isActive !== false ? 'bg-emerald-500/15 text-emerald-400' : 'bg-slate-700 text-slate-400'}`}>
                                            {cat.isActive !== false ? 'Active' : 'Hidden'}
                                        </span>
                                    </div>
                                    {cat.description && <p className="text-xs text-slate-500 truncate mt-0.5">{cat.description}</p>}
                                </div>
                                <div className="flex items-center gap-1.5 shrink-0">
                                    <button
                                        type="button"
                                        onClick={() => setEditing(cat)}
                                        className="p-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] text-slate-300"
                                        title="Edit category"
                                    >
                                        <Edit3 size={13} />
                                    </button>
                                    <button
                                        type="button"
                                        onClick={async () => {
                                            if (await erpConfirm({ title: 'Delete Category', message: `Delete category "${cat.name}"? Mapped plans will become Uncategorized.`, confirmLabel: 'Delete', danger: true })) {
                                                await onDelete(cat._id);
                                            }
                                        }}
                                        className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-400"
                                        title="Delete category"
                                    >
                                        <Trash2 size={13} />
                                    </button>
                                </div>
                            </div>
                        ))}
                        {categories.length === 0 && (
                            <p className="text-center text-xs text-slate-500 py-6">No categories yet. Create one like "Textile Market" above.</p>
                        )}
                    </div>
                </div>
            </motion.div>
        </motion.div>
    );
};

/* ── Main Page ── */
const Plans = () => {
    const {
        plans,
        planCategories,
        fetchPlans,
        fetchPlanCategories,
        savePlan,
        deletePlan,
        savePlanCategory,
        deletePlanCategory,
    } = useAdminStore();
    const [editingPlan, setEditingPlan] = useState(null);
    const [catModalOpen, setCatModalOpen] = useState(false);
    const [activeCategory, setActiveCategory] = useState('ALL');

    useEffect(() => {
        fetchPlans();
        fetchPlanCategories();
    }, [fetchPlans, fetchPlanCategories]);

    const initialPlan = {
        name: 'New Plan',
        description: '',
        categoryId: activeCategory !== 'ALL' && activeCategory !== 'UNCATEGORIZED' ? activeCategory : null,
        trialDays: 14,
        isPublic: true,
        sortOrder: 100,
        priceMonthly: 0,
        priceYearly: 0,
        features: {
            offlineMode: false,
            mobileView: false,
            modules: { purchase: false, inventory: false, jobWork: false, sales: false, accounting: false, gst: false, reports: false, masters: false, utilities: false, offline: false },
            fields: {
                purchase: { broker: false, lrNo: false, discount2: false },
                sales: { bale: false, weight: false, challan: false }
            }
        },
        limits: { users: 1, invoicesPerMonth: 100, storageMb: 500 },
        isActive: true
    };

    const filteredPlans = plans.filter((p) => {
        if (activeCategory === 'ALL') return true;
        const cid = typeof p.categoryId === 'object' ? p.categoryId?._id : p.categoryId;
        if (activeCategory === 'UNCATEGORIZED') return !cid;
        return String(cid) === String(activeCategory);
    });

    const handleSave = async (planData) => {
        await savePlan(planData);
        setEditingPlan(null);
    };

    const handleDelete = async (id, name) => {
        if (await erpConfirm({ title: 'Delete Plan', message: `Delete plan "${name}"?`, confirmLabel: 'Delete', danger: true })) {
            try { await deletePlan(id); } catch (err) { notifyError(err, 'Failed to delete plan'); }
        }
    };

    return (
        <div className="space-y-5">
            {/* Header */}
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h2 className="text-lg font-black text-white">Subscription Plans</h2>
                    <p className="text-xs text-slate-500 mt-0.5">Create categories (e.g. Textile Market), map plans, and configure module access &amp; pricing</p>
                </div>
                <div className="flex items-center gap-2">
                    <motion.button
                        whileHover={{ scale: 1.03 }}
                        whileTap={{ scale: 0.97 }}
                        onClick={() => setCatModalOpen(true)}
                        className="px-3.5 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.08] text-xs font-bold text-slate-200 flex items-center gap-1.5"
                    >
                        <FolderKanban size={14} /> Manage Categories ({planCategories.length})
                    </motion.button>
                    <motion.button
                        whileHover={{ scale: 1.03 }}
                        whileTap={{ scale: 0.97 }}
                        onClick={() => setEditingPlan(initialPlan)}
                        className="admin-primary-btn"
                    >
                        <Plus size={15} /> New Plan
                    </motion.button>
                </div>
            </motion.div>

            {/* Category Filter Tabs */}
            <div className="flex flex-wrap items-center gap-2">
                <button
                    type="button"
                    onClick={() => setActiveCategory('ALL')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${activeCategory === 'ALL' ? 'bg-indigo-600 text-white' : 'bg-white/[0.04] text-slate-400 hover:text-white'}`}
                >
                    All ({plans.length})
                </button>
                {planCategories.map((cat) => {
                    const cnt = plans.filter((p) => String(typeof p.categoryId === 'object' ? p.categoryId?._id : p.categoryId) === String(cat._id)).length;
                    return (
                        <button
                            key={cat._id}
                            type="button"
                            onClick={() => setActiveCategory(cat._id)}
                            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${String(activeCategory) === String(cat._id) ? 'bg-indigo-600 text-white' : 'bg-white/[0.04] text-slate-400 hover:text-white'}`}
                        >
                            {cat.name} ({cnt})
                        </button>
                    );
                })}
                <button
                    type="button"
                    onClick={() => setActiveCategory('UNCATEGORIZED')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${activeCategory === 'UNCATEGORIZED' ? 'bg-indigo-600 text-white' : 'bg-white/[0.04] text-slate-400 hover:text-white'}`}
                >
                    Uncategorized ({plans.filter((p) => !(typeof p.categoryId === 'object' ? p.categoryId?._id : p.categoryId)).length})
                </button>
            </div>

            {/* Plan Cards */}
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
                {filteredPlans.map((plan) => (
                    <PlanCard
                        key={plan._id}
                        plan={plan}
                        categories={planCategories}
                        onEdit={setEditingPlan}
                        onDelete={handleDelete}
                    />
                ))}
                {filteredPlans.length === 0 && (
                    <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        className="col-span-full glass-card p-16 flex flex-col items-center justify-center text-center"
                    >
                        <CreditCard size={40} className="text-slate-700 mb-4" />
                        <h3 className="text-sm font-black text-slate-400">No Plans Found</h3>
                        <p className="text-xs text-slate-600 mt-1">Create a plan or switch category filter above</p>
                    </motion.div>
                )}
            </div>

            {/* Plan Builder Modal */}
            <AnimatePresence>
                {editingPlan && (
                    <PlanBuilderModal
                        plan={editingPlan}
                        categories={planCategories}
                        onCreateCategory={savePlanCategory}
                        onClose={() => setEditingPlan(null)}
                        onSave={handleSave}
                    />
                )}
            </AnimatePresence>

            {/* Category Manager Modal */}
            <AnimatePresence>
                {catModalOpen && (
                    <CategoryManagerModal
                        categories={planCategories}
                        onSave={savePlanCategory}
                        onDelete={deletePlanCategory}
                        onClose={() => setCatModalOpen(false)}
                    />
                )}
            </AnimatePresence>
        </div>
    );
};

export default Plans;
