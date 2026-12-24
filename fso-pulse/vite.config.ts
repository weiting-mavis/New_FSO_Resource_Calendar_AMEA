import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: process.env.GITHUB_ACTIONS ? '/New_FSO_Resource_Calendar_2027/' : './',
  plugins: [react()],
});