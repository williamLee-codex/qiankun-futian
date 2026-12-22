import { measureFarmV2Stage } from './farm-v2-stage-timing';
import { getVercelOidcToken } from '@vercel/oidc';

// Only the configured platform may receive this deployment's runtime identity.
export async function farmV2PlatformFetch(url: URL, init: RequestInit) {
  const headers = new Headers(init.headers);
  headers.delete('x-vercel-trusted-oidc-idp-token');
  headers.delete('x-vercel-protection-bypass');
  headers.delete('x-vercel-set-bypass-cookie');
  if (['preview', 'production'].includes(process.env.VERCEL_ENV ?? '')) {
    const configured = new URL(process.env.PLATFORM_BASE_URL ?? '');
    if (url.origin !== configured.origin || url.protocol !== 'https:' ||
        url.username || url.password || !url.pathname.startsWith('/api/replit/')) {
      throw new Error('INVALID_FARM_PLATFORM_IDENTITY_TARGET');
    }
    const genuineOidc = await getVercelOidcToken();
    headers.set('x-vercel-trusted-oidc-idp-token', genuineOidc);
    headers.delete('x-qiankun-farm-qa-oidc');
    if (process.env.VERCEL_ENV === 'preview' &&
        process.env.VERCEL_PROJECT_ID === 'prj_yHLoOaazys2QKouxgRwWox4czYRy' &&
        process.env.VERCEL_GIT_COMMIT_REF === 'qa/terrace-full-two-actor-20261222' &&
        url.origin === process.env.QA_TERRACE_CORE_ORIGIN &&
        /^farm-v2-test-core-20261216-[a-z0-9]+-williamlee-codexs-projects\.vercel\.app$/.test(url.hostname) &&
        ['/api/replit/farm-v2/identity', '/api/replit/farm-v2/authorization'].includes(url.pathname) &&
        Date.now() >= Date.parse(process.env.QA_TERRACE_WINDOW_START ?? '') &&
        Date.now() < Date.parse(process.env.QA_TERRACE_WINDOW_END ?? '') &&
        Date.parse(process.env.QA_TERRACE_WINDOW_END ?? '') - Date.parse(process.env.QA_TERRACE_WINDOW_START ?? '') <= 1800000) {
      headers.set('x-qiankun-farm-qa-oidc', genuineOidc);
    }
    // Only a server-bound credential for this exact configured target may pass SSO.
    // This does not replace the existing shared-secret or Session checks.
    const automationSecret = process.env.FARM_V2_PLATFORM_AUTOMATION_SECRET;
    if (automationSecret) headers.set('x-vercel-protection-bypass', automationSecret);
  }
  const stage = ['/api/replit/launch/validate', '/api/replit/farm-v2/identity'].includes(url.pathname) ? 'platform_validate'
    : url.pathname.includes('/wallet') ? 'platform_wallet' : 'platform_other';
  return measureFarmV2Stage(stage, () => fetch(url, { ...init, headers: Object.fromEntries(headers), redirect: 'error' }));
}
