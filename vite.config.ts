import { defineConfig } from 'vite';

function ownerProxy(target: string) {
  return {
    target,
    changeOrigin: true,
  };
}

export default defineConfig({
  server: {
    proxy: {
      '/admissions': {
        ...ownerProxy('http://admissions:3001'),
        rewrite: path => path.replace(/^\/admissions/, ''),
      },
      '/credentials': {
        ...ownerProxy('http://credentials:3002'),
        rewrite: path => path.replace(/^\/credentials/, ''),
      },
      '/assessment': {
        ...ownerProxy('http://assessment:3003'),
        rewrite: path => path.replace(/^\/assessment/, ''),
      },
      '/serving': {
        ...ownerProxy('http://serving:3004'),
        rewrite: path => path.replace(/^\/serving/, ''),
      },
      '/delivery': {
        ...ownerProxy('http://delivery:3005'),
        rewrite: path => path.replace(/^\/delivery/, ''),
      },
    },
  },
});
