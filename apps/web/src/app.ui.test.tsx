import { renderToString } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { addNode, emptyDiagram } from '@bigpicture/diagram-model';
import { App } from './App';
import { AuthProvider } from './auth';
import { Inspector } from './editor/Inspector';
import { LoginPage } from './pages/Login';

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
