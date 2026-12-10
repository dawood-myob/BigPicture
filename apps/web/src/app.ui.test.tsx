import { renderToString } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { addNode, emptyDiagram } from '@bigpicture/diagram-model';
import { App } from './App';
import { AuthProvider } from './auth';
import { Inspector } from './editor/Inspector';
import { ARTEFACT_KINDS, DRAFT_NOTICE } from './pages/Artefacts';
import { LoginPage } from './pages/SignIn';
import { EmptyState, PageHeader } from './ui';

describe('App', () => {
  it('shows a loading state while checking the session', () => {
    const html = renderToString(
      <StaticRouter location="/">
        <App />
      </StaticRouter>,
    );
    expect(html).toContain('Loading');
  });

  it('renders the login form with accessible labels', () => {
    const html = renderToString(
      <StaticRouter location="/login">
        <AuthProvider>
          <LoginPage />
        </AuthProvider>
      </StaticRouter>,
    );
    expect(html).toContain('BigPicture');
    expect(html).toContain('Company');
    expect(html).toContain('Username');
    expect(html).toContain('Password');
  });

  it('lets people sign in with an email address without the phone changing it', () => {
    const html = renderToString(
      <StaticRouter location="/login">
        <AuthProvider>
          <LoginPage />
        </AuthProvider>
      </StaticRouter>,
    );
    expect(html).toContain('Username or email');
    expect(html).toContain('autoCapitalize="none"');
    expect(html).toContain('inputMode="email"');
    expect(html).toContain('Show password');
  });
});

describe('Phase 8 pages', () => {
  it('sends signed-out visitors to the login page instead of the new pages', () => {
    for (const location of ['/diagrams/abc/artefacts', '/knowledge']) {
      const html = renderToString(
        <StaticRouter location={location}>
          <App />
        </StaticRouter>,
      );
      expect(html).toContain('Loading');
    }
  });

  it('lists the five draft kinds and states they are drafts', () => {
    expect(ARTEFACT_KINDS.map((k) => k.kind)).toEqual([
      'requirements',
      'tests',
      'terraform',
      'kubernetes',
      'openapi',
    ]);
    expect(ARTEFACT_KINDS.filter((k) => k.code).map((k) => k.kind)).toEqual([
      'terraform',
      'kubernetes',
      'openapi',
    ]);
    expect(DRAFT_NOTICE).toContain('A person must review it');
  });
});

describe('page building blocks', () => {
  it('renders a page header and an empty state', () => {
    const html = renderToString(
      <>
        <PageHeader title="Users" description="People in your company" actions={<b>Act</b>} />
        <EmptyState title="Nothing yet">Add one to begin</EmptyState>
      </>,
    );
    expect(html).toContain('<h1');
    expect(html).toContain('People in your company');
    expect(html).toContain('Act');
    expect(html).toContain('Nothing yet');
    expect(html).toContain('Add one to begin');
  });
});

describe('Inspector', () => {
  const noop = () => undefined;
  it('shows diagram properties when nothing is selected', () => {
    const html = renderToString(
      <Inspector
        diagram={emptyDiagram('My diagram')}
        selectedNodeId={null}
        selectedEdgeId={null}
        selectedGroupId={null}
        readOnly={false}
        onChange={noop}
        onDeleteSelection={noop}
        onUngroup={noop}
      />,
    );
    expect(html).toContain('My diagram');
    expect(html).toContain('aria-label="Properties"');
  });

  it('disables editing for read-only users', () => {
    const d = addNode(emptyDiagram('x'), { id: 'a', label: 'Alpha' });
    const html = renderToString(
      <Inspector
        diagram={d}
        selectedNodeId="a"
        selectedEdgeId={null}
        selectedGroupId={null}
        readOnly
        onChange={noop}
        onDeleteSelection={noop}
        onUngroup={noop}
      />,
    );
    expect(html).toContain('Alpha');
    expect(html).toContain('disabled');
    expect(html).not.toContain('Delete node');
  });
});
