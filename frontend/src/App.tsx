import { Navigate, Route, Routes } from 'react-router-dom';
import Shell from './components/Shell';
import { useAuth } from './lib/auth';
import Audit from './pages/Audit';
import ChangePassword from './pages/ChangePassword';
import Committee from './pages/Committee';
import Home from './pages/Home';
import Login from './pages/Login';
import MemberDetail from './pages/MemberDetail';
import MemberNew from './pages/MemberNew';
import Members from './pages/Members';
import Reviews from './pages/Reviews';
import ViewAs from './pages/ViewAs';

export default function App() {
  const { me, loading } = useAuth();
  if (loading) return <div className="p-10 text-center text-navy/60">جارٍ التحميل…</div>;
  if (!me || me.stage !== 'active') return <Login />;
  if (me.mustChangePassword) return <ChangePassword />;
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route index element={<Home />} />
        <Route path="committees/:code" element={<Committee />} />
        {me.isSecretariat && (
          <>
            <Route path="members" element={<Members />} />
            <Route path="members/new" element={<MemberNew />} />
            <Route path="members/:id" element={<MemberDetail />} />
            <Route path="reviews" element={<Reviews />} />
            <Route path="audit" element={<Audit />} />
            <Route path="view-as" element={<ViewAs />} />
          </>
        )}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
