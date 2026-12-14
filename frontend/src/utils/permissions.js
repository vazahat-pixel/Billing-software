const ALL_SECTIONS = [
  'Master',
  'Transaction',
  'Inventory',
  'GST / Tax',
  'Reports',
  'Others Reports',
  'Ledger',
  'Advanced',
  'Utilities',
  'Setup System',
  'Admin',
  'Company',
  'Records'
];

export const getPermissions = (companyRole = 'owner', systemRole = 'user') => {
  if (systemRole === 'super_admin') {
    return {
      role: 'owner',
      canSave: true,
      canManageUsers: true,
      readOnly: false,
      readOnlyMasters: false,
      sections: ALL_SECTIONS,
      canAccessSection: () => true
    };
  }

  // Admin panel historically used salesman/manager — map to ERP permission keys.
  const ROLE_ALIASES = {
    salesman: 'sales',
    manager: 'admin',
  };
  const role = ROLE_ALIASES[companyRole] || companyRole || 'owner';

  const sectionAccess = {
    owner: ALL_SECTIONS,
    admin: ALL_SECTIONS,
    accountant: ['Master', 'Transaction', 'Inventory', 'GST / Tax', 'Records', 'Reports', 'Others Reports', 'Ledger'],
    sales: ['Transaction', 'Inventory', 'Records', 'Reports', 'Others Reports'],
    viewer: ['Records', 'Reports', 'Others Reports', 'Ledger']
  };

  const canSave = !['viewer'].includes(role);
  const canManageUsers = ['owner', 'admin'].includes(role);
  const readOnlyMasters = ['viewer', 'accountant'].includes(role);

  return {
    role,
    canSave,
    canManageUsers,
    readOnly: role === 'viewer',
    readOnlyMasters,
    sections: sectionAccess[role] || ALL_SECTIONS,
    canAccessSection: (section) => (sectionAccess[role] || ALL_SECTIONS).includes(section)
  };
};
