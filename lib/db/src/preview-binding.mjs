// Preview can never fall back to the shared or production DATABASE_URL.
export function farmPreviewBinding(env) {
  if (env.VERCEL_ENV !== 'preview') return null;
  const host = env.FARM_V2_PREVIEW_DB_HOST;
  const database = env.FARM_V2_PREVIEW_DB_NAME;
  if (!host || !/^ep-[a-z0-9]+(?:-[a-z0-9]+)*(?:[.]c-[0-9]+)?[.][a-z0-9-]+[.]aws[.]neon[.]tech$/.test(host)
      || host.split('.')[0].endsWith('-pooler')
      || !database || !/^[a-z][a-z0-9_]{0,62}$/.test(database)) return null;
  let url;
  try { url = new URL(env.DATABASE_URL); } catch { return null; }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.hostname !== host
      || (url.port && url.port !== '5432') || url.pathname !== '/' + database
      || url.username !== 'farm_v2_runtime' || !url.password || url.hash) return null;
  const modes = url.searchParams.getAll('sslmode');
  const channels = url.searchParams.getAll('channel_binding');
  if (modes.length !== 1 || !['verify-full', 'require'].includes(modes[0])
      || channels.length > 1 || (channels.length && channels[0] !== 'require')
      || [...url.searchParams.keys()].some(key => !['sslmode', 'channel_binding'].includes(key))) return null;
  return url;
}
