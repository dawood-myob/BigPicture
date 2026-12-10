export type Role = 'superadmin' | 'admin' | 'editor' | 'viewer';

export type Permission =
  | 'diagrams.read'
  | 'diagrams.write'
  | 'diagrams.approve'
  | 'comments.write'
  | 'users.manage'
  | 'settings.manage'
  | 'platform.manage';

const MATRIX: Record<Role, ReadonlySet<Permission>> = {
  superadmin: new Set<Permission>(['platform.manage', 'users.manage']),
  admin: new Set<Permission>([
    'diagrams.read',
    'diagrams.write',
    'diagrams.approve',
    'comments.write',
    'users.manage',
    'settings.manage',
  ]),
  editor: new Set<Permission>(['diagrams.read', 'diagrams.write', 'comments.write']),
  viewer: new Set<Permission>(['diagrams.read']),
};

export const can = (role: Role, permission: Permission): boolean => MATRIX[role].has(permission);
export const ROLES: Role[] = ['superadmin', 'admin', 'editor', 'viewer'];
export const COMPANY_ROLES: Role[] = ['admin', 'editor', 'viewer'];
