import { defineConfig, type ProxyOptions } from 'vite';

type Route = readonly [method: 'GET' | 'POST' | 'PUT', path: RegExp];

const state: Route = ['GET', /^\/admin\/state$/];
const jobs: Route = ['GET', /^\/admin\/jobs$/];
// Match one encoded path segment without decoding or rewriting user input.
const segment = "(?!(?:\\.|%2[eE]){1,2}(?:/|$))(?:[A-Za-z0-9_.~!'()*-]|%[0-9a-fA-F]{2})+";

function ownerProxy(prefix: string, target: string, routes: Route[]): ProxyOptions {
  return {
    target,
    changeOrigin: true,
    bypass(request) {
      const path = (request.url ?? '').split('?', 1)[0].slice(prefix.length);
      if (!routes.some(([method, pattern]) => request.method === method && pattern.test(path))) return false;
    },
    rewrite: path => path.slice(prefix.length),
  };
}

export default defineConfig({
  server: {
    proxy: {
      '^/admissions(?:/|\\?|$)': ownerProxy('/admissions', 'http://admissions:3001', [
        state, jobs, ['GET', /^\/me$/], ['POST', /^\/payments$/],
      ]),
      '^/credentials(?:/|\\?|$)': ownerProxy('/credentials', 'http://credentials:3002', [
        state, jobs, ['GET', /^\/card$/], ['POST', /^\/photo$/],
        ['GET', new RegExp(`^/qr/${segment}$`)],
      ]),
      '^/assessment(?:/|\\?|$)': ownerProxy('/assessment', 'http://assessment:3003', [
        state, jobs, ['GET', /^\/publications$/],
        ['GET', new RegExp(`^/workflows/${segment}$`)],
        ['POST', /^\/uploads$/],
        ['GET', new RegExp(`^/uploads/${segment}$`)],
        ['PUT', new RegExp(`^/uploads/${segment}/[A-Za-z0-9-]{1,100}$`)],
      ]),
      '^/serving(?:/|\\?|$)': ownerProxy('/serving', 'http://serving:3004', [
        state, jobs, ['GET', /^\/result(?:\/revisions)?$/],
      ]),
      '^/delivery(?:/|\\?|$)': ownerProxy('/delivery', 'http://delivery:3005', [
        ['GET', /^\/admin\/notices\/[1-9][0-9]*$/],
      ]),
    },
  },
});
