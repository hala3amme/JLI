import { Navigate, Route, Routes } from 'react-router-dom';
import Shell from './components/Shell';
import { useAuth } from './lib/auth';
import Agenda from './pages/Agenda';
import Audit from './pages/Audit';
import ChangePassword from './pages/ChangePassword';
import Committee from './pages/Committee';
import Exports from './pages/Exports';
import Home from './pages/Home';
import Inbox, { InboxReader } from './pages/Inbox';
import MinuteWizard from './pages/MinuteWizard';
import Messages from './pages/Messages';
import Minutes from './pages/Minutes';
import TaskDetail from './pages/TaskDetail';
import JointMeetings from './pages/JointMeetings';
import Login from './pages/Login';
import MemberDetail from './pages/MemberDetail';
import MemberNew from './pages/MemberNew';
import Members from './pages/Members';
import Reports, { ReportDetail } from './pages/Reports';
import Reviews from './pages/Reviews';
import Shadow from './pages/Shadow';
import Timeline from './pages/Timeline';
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
        <Route path="tasks/:id" element={<TaskDetail />} />
        <Route path="agenda" element={<Agenda />} />
        <Route path="joint" element={<JointMeetings />} />
        <Route path="joint/:id" element={<JointMeetings />} />
        <Route path="messages" element={<Messages />} />
        <Route path="timeline" element={<Timeline />} />
        <Route path="reports" element={<Reports />} />
        <Route path="reports/:id" element={<ReportDetail />} />
        <Route path="minutes" element={<Minutes />} />
        <Route path="minutes/:id" element={<MinuteWizard />} />
        {me.isSecretariat && (
          <>
            <Route path="inbox" element={<Inbox />} />
            <Route path="inbox/:id" element={<InboxReader />} />
            <Route path="members" element={<Members />} />
            <Route path="members/new" element={<MemberNew />} />
            <Route path="members/:id" element={<MemberDetail />} />
            <Route path="reviews" element={<Reviews />} />
            <Route path="audit" element={<Audit />} />
            <Route path="shadow" element={<Shadow />} />
            <Route path="exports" element={<Exports />} />
            <Route path="view-as" element={<ViewAs />} />
          </>
        )}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
