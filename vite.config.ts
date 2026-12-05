import { defineConfig } from 'vite';
export default defineConfig({server:{proxy:{'/admissions':{target:'http://admissions:3001',rewrite:p=>p.replace('/admissions','')},'/credentials':{target:'http://credentials:3002',rewrite:p=>p.replace('/credentials','')}}}});
