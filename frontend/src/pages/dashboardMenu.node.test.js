// Run: node --test src/pages/dashboardMenu.node.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMenuCatalog, catalogIds, menuOffFilter, blockedScreenKeys, toolbarId, deskIconId, buildMenuData, moduleOffFilter, menuEntryModules, moduleMenusAllOff, withModuleMenusOn,
} from './dashboardMenu.js';

const allIds = (nodes) => nodes.flatMap((n) => catalogIds(n));

test('the plan editor lists every menu section, the quick toolbar and the desk icons, each id once', () => {
  const cat = buildMenuCatalog();
  assert.deepEqual(cat.map((s) => s.label), ['Side Bar (1 Sales, 2 Pur …)', 'Master', 'Transaction', 'Inventory', 'Reports', 'Others Reports', 'Utilities', 'Setup System', 'Records', 'Desk Icons']);
  const ids = allIds(cat);
  assert.equal(new Set(ids).size, ids.length, 'no id twice');
  assert.ok(ids.includes('Transaction > Sales'));
  assert.ok(ids.includes('Transaction > Sales Order > Challan'), 'sub-menus are listed');
  assert.ok(ids.includes(toolbarId('sales')));
  assert.ok(ids.includes(deskIconId('gst2bMatching')));
  assert.ok(ids.length > 400, `all entries listed (${ids.length})`);
});

test('a switched-off entry and a switched-off folder leave the menu; an emptied folder goes too', () => {
  const items = [
    { label: 'Sales', key: 'sales' },
    { label: 'Purchase', key: 'purchase' },
    { label: 'Sales Order', children: [{ label: 'Order' }, { label: 'Challan' }] },
    { label: 'Merge Event', children: [{ label: 'Merge Account' }] },
  ];
  const off = new Set(['Transaction > Sales', 'Transaction > Sales Order > Challan', 'Transaction > Merge Event > Merge Account']);
  const out = menuOffFilter(items, ['Transaction'], off);
  assert.deepEqual(out.map((i) => i.label), ['Purchase', 'Sales Order']);
  assert.deepEqual(out[1].children.map((i) => i.label), ['Order']);
  assert.equal(menuOffFilter(items, ['Transaction'], new Set()), items, 'nothing off: same list');
});

test('a shortcut is blocked only when every way into that screen is off', () => {
  const some = blockedScreenKeys(new Set(['Transaction > Sales', toolbarId('sales')]));
  assert.ok(!some.has('sales'), 'Master > Lastyear BillEntry > Sales still opens it');
  const all = blockedScreenKeys(new Set(['Transaction > Sales', toolbarId('sales'), 'Master > Lastyear BillEntry']));
  assert.ok(all.has('sales'));
  assert.ok(!all.has('purchase'));
  assert.equal(blockedScreenKeys(new Set()).size, 0);
});

const leafIds = (items, path) => (items || []).flatMap((i) => (!i?.label ? [] : i.children?.length ? leafIds(i.children, [...path, i.label]) : [[...path, i.label].join(' > ')]));
const allSections = () => {
  const noop = () => {};
  const data = buildMenuData(new Proxy({}, { get: (_t, k) => (k === 'showRecordsHub' ? true : noop) }));
  return Object.fromEntries(Object.entries(data).filter(([s]) => s !== 'Advanced'));
};
const shownWith = (off) => Object.entries(allSections()).flatMap(([s, items]) => leafIds(moduleOffFilter(items, [s], (m) => !off.includes(m)), [s]));

test('every module on: no entry goes', () => {
  const all = Object.entries(allSections()).flatMap(([s, items]) => leafIds(items, [s]));
  assert.deepEqual(shownWith([]), all);
});

test('job work, accounting, GST and inventory off: their entries go, sales / purchase / masters stay', () => {
  const ids = shownWith(['jobWork', 'accounting', 'gst', 'inventory']);
  const has = (id) => ids.includes(id);
  for (const id of ['Transaction > Sales', 'Transaction > Purchase', 'Transaction > Purchase Order', 'Transaction > Sales Order > Order',
    'Master > Account', 'Master > Item', 'Others Reports > Outstanding > Debitors > Normal', 'Reports > Monthly Reports > Sales', 'Company > Change Year -F2']) assert.ok(has(id), id);
  for (const id of ['Transaction > Bank Receipt', 'Transaction > Journal (GST)', 'Transaction > Voucher Entry', 'Transaction > Tds Entry',
    'Transaction > Debit Note On Sales - GSTR1', 'Transaction > Stock Tansfer (Jv)', 'Master > Opening Balance',
    'Master > Lastyear BillEntry > JobWork', 'Reports > Monthly Reports > Process', 'Others Reports > Outstanding > JobWork > Normal',
    'Others Reports > CA Desk', 'Utilities > Gst Updation', 'Records > Job Work Records']) assert.ok(!has(id), id);
  assert.ok(!ids.some((id) => /^Inventory >|^Reports > (Gst|Fas|Final|Tds|Tcs|Process|JobWork|Acc Stock|Inv Stock)/.test(id)), 'their report folders and the Inventory menu are gone');
});

test('each module takes out only its own entries', () => {
  assert.ok(shownWith(['reports']).every((id) => !/^(Others )?Reports >/.test(id) || /Gst|CA Desk|3B/i.test(id)));
  assert.ok(!shownWith(['sales']).some((id) => id === 'Transaction > Sales' || id === 'Records > Sales Records'));
  assert.ok(shownWith(['sales']).includes('Transaction > Purchase'));
  assert.deepEqual(menuEntryModules('Transaction > Sales Return'), ['accounting', 'sales']);
});

test('a screen switched off on its own goes wherever it is listed', () => {
  const items = allSections().Master;
  const ids = leafIds(moduleOffFilter(items, ['Master'], () => true, (k) => k !== 'millIssue'), ['Master']);
  assert.ok(!ids.includes('Master > Lastyear BillEntry > Mill Issue Lot'));
  assert.ok(ids.includes('Master > Lastyear BillEntry > JobWork'));
});

test('plan editor: a module that is on with every menu off is found, and its menus come on without the others', () => {
  const everything = allIds(buildMenuCatalog().flatMap((s) => s.children));
  const modules = { sales: true, purchase: true, reports: true, accounting: false, gst: false, jobWork: false, inventory: false };
  assert.ok(moduleMenusAllOff(everything, modules, 'sales'));
  assert.ok(!moduleMenusAllOff([], modules, 'sales'));
  const off = withModuleMenusOn(withModuleMenusOn(everything, modules, 'sales'), modules, 'purchase');
  const isOn = (id) => !off.includes(id);
  for (const id of [toolbarId('sales'), toolbarId('purchase'), 'Transaction > Sales', 'Transaction > Purchase', 'Transaction > Sales Order', 'Transaction > Sales Order > Challan', 'Reports > Sales', 'Reports > Sales > Sales Bill > Sales Summary']) assert.ok(isOn(id), id);
  for (const id of [toolbarId('receipt'), toolbarId('settings'), 'Transaction > Bank Receipt', 'Transaction > Sales Return', 'Master > Account', 'Reports > Gst Reports']) assert.ok(!isOn(id), id);
  assert.ok(!moduleMenusAllOff(off, modules, 'sales'));
});

test('plan editor: Master ticked on brings its Lastyear > Sales entry, Sales and Purchase still count as hidden', () => {
  const off = allIds(buildMenuCatalog().flatMap((s) => s.children)).filter((id) => id !== 'Master' && !id.startsWith('Master > '));
  const modules = { sales: true, purchase: true, reports: true, accounting: false, gst: false, jobWork: false, inventory: false };
  for (const m of ['sales', 'purchase', 'reports']) assert.ok(moduleMenusAllOff(off, modules, m), m);
  const salesOn = withModuleMenusOn(off, modules, 'sales');
  assert.ok(!moduleMenusAllOff(salesOn, modules, 'sales'));
  assert.ok(moduleMenusAllOff(salesOn, modules, 'purchase'));
  assert.ok(moduleMenusAllOff(salesOn, modules, 'reports'), 'sales reports alone do not count as Reports being on');
  assert.ok(!moduleMenusAllOff(off.filter((id) => id !== toolbarId('sales')), modules, 'sales'), 'one working entry left on by choice is respected');
});
