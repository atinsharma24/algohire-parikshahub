/// <reference types="vite/client" />
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import CandidatePortal, { type PendingPhotoUpload } from './CandidatePortal.tsx';
import StaffHub from './StaffHub.tsx';
import './candidate.css';
import './portal-shell.css';

function Portal() {
  const [role, setRole] = useState<'candidate' | 'staff'>('candidate');
  const [pendingPhotos] = useState(() => new Map<string, PendingPhotoUpload>());
  return <>
    <nav className="ph-role-nav" aria-label="Choose portal">
      <strong>ParikshaHub <span>Local demonstration</span></strong>
      <div className="ph-role-tabs">
        <button type="button" aria-pressed={role === 'candidate'} onClick={() => setRole('candidate')}>Candidate portal</button>
        <button type="button" aria-pressed={role === 'staff'} onClick={() => setRole('staff')}>Staff &amp; scanning hub</button>
      </div>
    </nav>
    {role === 'candidate' ? <CandidatePortal pendingPhotos={pendingPhotos} /> : <StaffHub />}
  </>;
}

createRoot(document.getElementById('root')!).render(<StrictMode><Portal /></StrictMode>);
