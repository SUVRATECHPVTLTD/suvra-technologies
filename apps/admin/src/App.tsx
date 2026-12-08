import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AdminLayout } from './components/AdminLayout';
import { AuthProvider, useAuth } from './lib/authContext';
import { AccessStatusScreen } from './pages/AccessStatusScreen';
import { AiAssistantPage } from './pages/AiAssistantPage';
import { AiKnowledgePage } from './pages/AiKnowledgePage';
import { ArticlesPage } from './pages/ArticlesPage';
import { AuditLogsPage } from './pages/AuditLogsPage';
import { CaseStudiesPage } from './pages/CaseStudiesPage';
import { EnquiriesPage } from './pages/EnquiriesPage';
import { MediaPage } from './pages/MediaPage';
import { OverviewPage } from './pages/OverviewPage';
import { PricingPage } from './pages/PricingPage';
import { SecurityAndSettingsPage } from './pages/SecurityAndSettingsPage';

function AdminRoutesGate() {
  const { actor, loading, authError, sessionGeneration } = useAuth();

  if (loading && !actor) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F8FAFC] text-sm text-slate-600 dark:bg-[#071426] dark:text-slate-300">
        Verifying Zero Trust administrative session...
      </div>
    );
  }

  if (!actor || authError) {
    return <AccessStatusScreen />;
  }

  return (
    <AdminLayout key={`${actor.email}:${actor.role}:${sessionGeneration}`}>
      <Routes>
        <Route path="/" element={<OverviewPage />} />
        <Route path="/enquiries" element={<EnquiriesPage />} />
        <Route path="/pricing" element={<PricingPage />} />
        <Route path="/articles" element={<ArticlesPage />} />
        <Route path="/case-studies" element={<CaseStudiesPage />} />
        <Route path="/media" element={<MediaPage />} />
        <Route path="/assistant" element={<AiAssistantPage />} />
        <Route path="/ai-knowledge" element={<AiKnowledgePage />} />
        <Route path="/audit-logs" element={<AuditLogsPage />} />
        <Route path="/security" element={<SecurityAndSettingsPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AdminLayout>
  );
}

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <AdminRoutesGate />
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;
