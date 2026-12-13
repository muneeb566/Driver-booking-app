import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const api = 'http://127.0.0.1:4000';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5175,
    proxy: { '/api': api, '/socket.io': { target: api, ws: true } },
  },
});
