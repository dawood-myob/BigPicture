import type { ReactElement } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './auth';
import { AccountPage, ChangePasswordPage } from './pages/Account';
import { AiSettingsPage } from './pages/AiSettings';
import { ApiTokensPage } from './pages/ApiTokens';
import { ArtefactsPage } from './pages/Artefacts';
import { AuditLogPage } from './pages/AuditLog';
import { HistoryPage } from './pages/History';
import { DiagramListPage } from './pages/DiagramList';
import { EditorPage } from './pages/Editor';
import { IntegrationsPage } from './pages/Integrations';
import { KnowledgePage } from './pages/Knowledge';
import { Layout } from './pages/Shell';
import { LoginPage } from './pages/SignIn';
import { InsightsPage } from './pages/Insights';
import { PlatformPage } from './pages/Platform';
import { ShareViewPage } from './pages/ShareView';
import { SketchReviewPage } from './pages/SketchReview';
import { SketchesPage } from './pages/Sketches';
import { TransformPage } from './pages/Transform';
import { UsersPage } from './pages/Users';
import { Spinner } from './ui';

function Protected({ children, roles }: { children: ReactElement; roles?: string[] }) {
  const { user, loading } = useAuth();
  if (loading) return <Spinner />;
  if (!user) return <Navigate to="/login" replace />;
  if (user.mustChangePassword) return <Navigate to="/change-password" replace />;
  if (roles && !roles.includes(user.role)) return <Navigate to="/" replace />;
  return children;
}

function Home() {
  const { user } = useAuth();
  return user?.role === 'superadmin' ? <Navigate to="/platform" replace /> : <DiagramListPage />;
}

function ForcedPasswordChange() {
  const { user, loading } = useAuth();
  if (loading) return <Spinner />;
  if (!user) return <Navigate to="/login" replace />;
  if (!user.mustChangePassword) return <Navigate to="/" replace />;
  return <ChangePasswordPage />;
}

export function App() {
  return (
    <AuthProvider>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/change-password" element={<ForcedPasswordChange />} />
        <Route path="/s/:token" element={<ShareViewPage />} />
        <Route path="/embed/:token" element={<ShareViewPage embed />} />
        <Route
          element={
            <Protected>
              <Layout />
            </Protected>
          }
        >
          <Route path="/" element={<Home />} />
          <Route
            path="/diagrams/:id"
            element={
              <Protected roles={['admin', 'editor', 'viewer']}>
                <EditorPage />
              </Protected>
            }
          />
          <Route
            path="/diagrams/:id/insights"
            element={
              <Protected roles={['admin', 'editor', 'viewer']}>
                <InsightsPage />
              </Protected>
            }
          />
          <Route
            path="/diagrams/:id/artefacts"
            element={
              <Protected roles={['admin', 'editor', 'viewer']}>
                <ArtefactsPage />
              </Protected>
            }
          />
          <Route
            path="/knowledge"
            element={
              <Protected roles={['admin', 'editor', 'viewer']}>
                <KnowledgePage />
              </Protected>
            }
          />
          <Route
            path="/diagrams/:id/history"
            element={
              <Protected roles={['admin', 'editor', 'viewer']}>
                <HistoryPage />
              </Protected>
            }
          />
          <Route
            path="/audit"
            element={
              <Protected roles={['admin']}>
                <AuditLogPage />
              </Protected>
            }
          />
          <Route
            path="/diagrams/:id/transform"
            element={
              <Protected roles={['admin', 'editor', 'viewer']}>
                <TransformPage />
              </Protected>
            }
          />
          <Route
            path="/sketches"
            element={
              <Protected roles={['admin', 'editor', 'viewer']}>
                <SketchesPage />
              </Protected>
            }
          />
          <Route
            path="/sketches/:id"
            element={
              <Protected roles={['admin', 'editor', 'viewer']}>
                <SketchReviewPage />
              </Protected>
            }
          />
          <Route
            path="/users"
            element={
              <Protected roles={['admin']}>
                <UsersPage />
              </Protected>
            }
          />
          <Route
            path="/settings/ai"
            element={
              <Protected roles={['admin']}>
                <AiSettingsPage />
              </Protected>
            }
          />
          <Route
            path="/platform"
            element={
              <Protected roles={['superadmin']}>
                <PlatformPage />
              </Protected>
            }
          />
          <Route
            path="/settings/tokens"
            element={
              <Protected roles={['admin', 'editor', 'viewer']}>
                <ApiTokensPage />
              </Protected>
            }
          />
          <Route
            path="/settings/integrations"
            element={
              <Protected roles={['admin']}>
                <IntegrationsPage />
              </Protected>
            }
          />
          <Route path="/account" element={<AccountPage />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AuthProvider>
  );
}
