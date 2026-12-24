/**
 * The choices on a JSM parameter screen that open a tick-list window of their own (FRM_LISTVIEW.ShowDialog in
 * the decompiled screens' cbo_*_Leave): "2-Selected" under Book, any other company than the current one, and
 * Category Wise, where "2-PartyWise" asks which parties, "7-Item+PartyWise" which items and which parties.
 * Nothing ticked in that window means all of them, as in JSM.
 */
const COMPANY = /^cbo_?company(_?name)?$/i;
const BOOK = /^cbo_book$/i;
const CATEGORY = /^cbo_category$/i;

export const PICK_LABELS = {
  parties: 'Party', brokers: 'Broker', stations: 'City', mainGroups: 'Main Group', items: 'Item', mills: 'Mill',
  purParties: 'Purchase Party', masters: 'Master', categories: 'Category', books: 'Book', companies: 'Company',
};

const bare = (v) => String(v ?? '').replace(/^\d+-/, '').trim();

const WORDS = {
  PARTY: 'parties', BROKER: 'brokers', CITY: 'stations', STATION: 'stations', MAINGROUP: 'mainGroups', ITEM: 'items',
  SUIT: 'items', QUALITY: 'items', QUA: 'items', MILL: 'mills', PUPARTY: 'purParties', MASTER: 'masters', CATEGORY: 'categories',
};

/** Category Wise value -> the lists JSM asks for, at most two ("5-Broker+Party+Item" asks Broker and Party). */
export function categoryLists(value) {
  return bare(value).replace(/wise$/i, '').split('+').slice(0, 2)
    .map((w) => WORDS[w.toUpperCase().replace(/[^A-Z]/g, '')])
    .filter(Boolean);
}

/** The lists a combo's value opens: [] when it opens none. */
export function picksFor(config, control, value) {
  if (config?.picks && control in config.picks) {
    const p = config.picks[control];
    return (typeof p === 'function' ? p(value) : p) || [];
  }
  if (COMPANY.test(control)) return /current/i.test(String(value ?? 'current')) || /^all$/i.test(bare(value)) ? [] : ['companies'];
  if (BOOK.test(control)) return /select/i.test(String(value ?? '')) ? ['books'] : [];
  if (CATEGORY.test(control) && config?.categoryPicks) return categoryLists(value);
  return [];
}

const COMBO = /ComboBox$/;

/** What the screen's pick windows add to the report's parameters. */
export function pickParams(config, form, state) {
  const out = {};
  for (const c of form?.controls || []) {
    if (!COMBO.test(c.type)) continue;
    const value = state[c.name];
    if (COMPANY.test(c.name) && /^all$/i.test(bare(value))) { out.companies = 'all'; continue; }
    for (const key of picksFor(config, c.name, value)) {
      const ticked = state[`__pick.${key}`];
      if (Array.isArray(ticked) && ticked.length) out[key] = ticked;
    }
  }
  return out;
}

/** Everything one press of Screen / Ok sends: the screen's own parameters plus its pick windows. */
export function screenParams(config, form, state, button) {
  return { ...(config.toParams ? config.toParams(state, button) : {}), ...pickParams(config, form, state) };
}

/**
 * Grid settings the screen itself decides. "Grand Total" opens ticked on these screens; unticked, JSM prints no
 * GRAND TOTAL line (its Rpt_Condition_GrandTotal = 'N'). Screens that open with it unticked still print the line.
 */
export function screenGrid(result, opened, state) {
  if (!result?.grid) return result;
  if (opened?.CheckBox_Total === true && state.CheckBox_Total === false) {
    return { ...result, grid: { ...result.grid, hideGrandTotal: true } };
  }
  return result;
}
