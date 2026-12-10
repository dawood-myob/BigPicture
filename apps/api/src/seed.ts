import { addEdge, addNode, autoLayout, emptyDiagram } from '@bigpicture/diagram-model';
import { createCompany, createUser, findCompanyBySlug } from './auth/service.js';
import type { AppContext, AuthUser } from './context.js';
import { createDiagram } from './modules/diagrams/service.js';

const DEMO_PASSWORD = 'Demo-Pass-1234';

/** Demo data for local development only. */
export async function seedDemo(ctx: AppContext): Promise<void> {
  if (await findCompanyBySlug(ctx.db, 'acme')) return;
  const company = await createCompany(ctx, { name: 'Acme Corp', slug: 'acme' });
  const adminId = await createUser(ctx, {
    companyId: company.id,
    username: 'acme-admin',
    displayName: 'Acme Admin',
    role: 'admin',
    password: DEMO_PASSWORD,
  });
  await createUser(ctx, {
    companyId: company.id,
    username: 'editor',
    displayName: 'Demo Editor',
    role: 'editor',
    password: DEMO_PASSWORD,
  });
  await createUser(ctx, {
    companyId: company.id,
    username: 'viewer',
    displayName: 'Demo Viewer',
    role: 'viewer',
    password: DEMO_PASSWORD,
  });

  const admin: AuthUser & { companyId: string } = {
    id: adminId,
    companyId: company.id,
    companySlug: 'acme',
    companyName: 'Acme Corp',
    username: 'acme-admin',
    displayName: 'Acme Admin',
    role: 'admin',
    mustChangePassword: false,
    via: 'session',
  };
  let d = emptyDiagram('Order fulfilment', 'flowchart');
  d = addNode(d, { id: 'start', label: 'Order received', type: 'start' });
  d = addNode(d, { id: 'check', label: 'In stock?', type: 'decision' });
  d = addNode(d, { id: 'ship', label: 'Ship order', type: 'process' });
  d = addNode(d, { id: 'backorder', label: 'Create back-order', type: 'process' });
  d = addNode(d, { id: 'end', label: 'Done', type: 'end' });
  d = addEdge(d, { source: 'start', target: 'check' });
  d = addEdge(d, { source: 'check', target: 'ship', label: 'yes' });
  d = addEdge(d, { source: 'check', target: 'backorder', label: 'no' });
  d = addEdge(d, { source: 'ship', target: 'end' });
  d = addEdge(d, { source: 'backorder', target: 'end' });
  await createDiagram(ctx, admin, { title: d.title, kind: 'flowchart', model: autoLayout(d) });
}
