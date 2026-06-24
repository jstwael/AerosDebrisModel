import { defineConfig } from 'vite';
import cesium from 'vite-plugin-cesium';

export default defineConfig({
  plugins: [cesium()],
  server: {
    // Listen on all interfaces (IPv4 + IPv6). Vite's default binds to IPv6
    // ::1 only on Windows, so preview panes/browsers hitting 127.0.0.1 get a
    // connection refused and show a blank page.
    host: true,
  },
});
