import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    // host: true → 같은 와이파이의 iPad에서 PC 주소로 접속할 수 있게 함
    host: true,
    port: 5173,
  },
  preview: {
    host: true,
    port: 4173,
  },
});
