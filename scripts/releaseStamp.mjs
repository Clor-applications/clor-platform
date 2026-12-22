import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// A host can serve an older HTML shell after a successful deployment. Identify
// the shell itself. A modified checkout or a source archive has no reliable ID.
export function releaseStamp(surface) {
  const cwd = fileURLToPath(new URL('../', import.meta.url));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  return {
    name: 'clor-release-stamp',
    apply: 'build',
    transformIndexHtml() {
      try {
        const sha = git('rev-parse', 'HEAD');
        if (!/^[a-f0-9]{40}$/.test(sha) || git('status', '--porcelain', '--untracked-files=normal')) return [];
        return [{ tag: 'meta', attrs: { name: 'clor-release', content: surface + ':' + sha }, injectTo: 'head' }];
      } catch {
        return [];
      }
    },
  };
}
