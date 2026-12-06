/// <reference types="vite/client" />
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import CandidatePortal from './CandidatePortal.tsx';
import './candidate.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <CandidatePortal />
  </StrictMode>
);
