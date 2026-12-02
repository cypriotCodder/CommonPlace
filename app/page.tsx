import { AiWorkspaceView } from './components/AiWorkspaceView';
import { AppShell } from './components/AppShell';
import { LibraryView } from './components/LibraryView';
import { StudyProvider } from './components/StudyProvider';
import { StudyView } from './components/StudyView';

export default function Page() {
  return (
    <>
      <a className="skip-link" href="#main-content">Skip to study content</a>
      <StudyProvider>
        <AppShell>
          <LibraryView />
          <AiWorkspaceView />
          <StudyView />
        </AppShell>
      </StudyProvider>
    </>
  );
}
