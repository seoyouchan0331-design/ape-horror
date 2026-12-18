import { defineConfig } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';

// `npm run dev:https` → 자체 인증서로 https 주소를 엶.
// 아이패드에서 같은 와이파이로 접속할 때 필요 (마이크와 멀티 연결 암호화는 https에서만 동작).
export default defineConfig(({ mode }) => ({
  plugins: mode === 'https' ? [basicSsl()] : [],
  server: {
    // host: true → 같은 와이파이의 iPad에서 PC 주소로 접속할 수 있게 함
    host: true,
    port: mode === 'https' ? 5174 : 5173,
  },
  preview: {
    host: true,
    port: 4173,
  },
}));
