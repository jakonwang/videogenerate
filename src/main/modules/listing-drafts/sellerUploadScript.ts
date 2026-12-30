/**
 * 在商家后台页面里上传一张图（页面上下文执行，带页面的登录）：
 * upload_token/get 拿临时密钥 → ImageX ApplyImageUpload（AWS SigV4，经商家后台 /top/v1 代理）→ 传到存储（CRC32）→ CommitImageUpload。
 * 返回图片 uri（如 tos-alisg-i-xxx/abc），建商品时用它。
 * 这是一段独立的浏览器端脚本（字符串），主进程用 executeJavaScript 注入；也用它在真实页面里验证过。
 */
export const SELLER_UPLOAD_SCRIPT = String.raw`async (input) => {
  const enc = new TextEncoder();
  const hex = (buf) => Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
  const sha256 = async (data) => hex(await crypto.subtle.digest('SHA-256', typeof data === 'string' ? enc.encode(data) : data));
  const hmac = async (key, data) => {
    const k = await crypto.subtle.importKey('raw', typeof key === 'string' ? enc.encode(key) : key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    return await crypto.subtle.sign('HMAC', k, enc.encode(data));
  };
  const crcTable = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = (bytes) => { let c = 0xffffffff; for (let i = 0; i < bytes.length; i++) c = crcTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8); return ((c ^ 0xffffffff) >>> 0).toString(16).padStart(8, '0'); };

  const bin = atob(input.base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);

  const q = new URLSearchParams({ locale: input.locale || 'vi-VN', language: input.locale || 'vi-VN', aid: '4068', app_name: 'i18n_ecom_shop', device_platform: 'web' });
  if (input.sellerId) { q.set('oec_seller_id', input.sellerId); q.set('seller_id', input.sellerId); }
  const tokenRes = await fetch('/api/v1/multimedia/image/upload_token/get?' + q.toString(), { credentials: 'include' }).then((r) => r.json());
  const token = tokenRes && tokenRes.data;
  if (!token || !token.access_key_id) throw new Error('UPLOAD_TOKEN_FAILED ' + (tokenRes && tokenRes.message || ''));
  const host = (token.web_upload_domain && token.web_upload_domain.normal) || location.host + '/top/v1';
  const base = 'https://' + host;
  const region = token.region || 'ap-singapore-1';

  const signed = async (method, query, body) => {
    const now = new Date();
    const amzDate = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const day = amzDate.slice(0, 8);
    const url = new URL(base);
    const sortedQuery = Object.keys(query).sort().map((k) => encodeURIComponent(k) + '=' + encodeURIComponent(query[k])).join('&');
    const payloadHash = await sha256(body || '');
    const headers = { 'x-amz-date': amzDate, 'x-amz-security-token': token.session_token };
    if (body) headers['x-amz-content-sha256'] = payloadHash;
    const names = Object.keys(headers).sort();
    const canonical = [method, url.pathname || '/', sortedQuery, names.map((n) => n + ':' + headers[n]).join('\n') + '\n', names.join(';'), payloadHash].join('\n');
    const scope = day + '/' + region + '/imagex/aws4_request';
    const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, await sha256(canonical)].join('\n');
    let key = await hmac('AWS4' + token.secret_access_key, day);
    key = await hmac(key, region); key = await hmac(key, 'imagex'); key = await hmac(key, 'aws4_request');
    const signature = hex(await hmac(key, toSign));
    const auth = 'AWS4-HMAC-SHA256 Credential=' + token.access_key_id + '/' + scope + ', SignedHeaders=' + names.join(';') + ', Signature=' + signature;
    const res = await fetch(base + '?' + sortedQuery, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), 'X-Amz-Date': amzDate, 'x-amz-security-token': token.session_token, ...(body ? { 'X-Amz-Content-Sha256': payloadHash } : {}), Authorization: auth }, body: body || undefined });
    return await res.json();
  };

  const apply = await signed('GET', { Action: 'ApplyImageUpload', Version: '2018-08-01', ServiceId: token.service_id, UploadNum: '1' });
  const address = apply && apply.Result && apply.Result.UploadAddress;
  const store = address && address.StoreInfos && address.StoreInfos[0];
  if (!store) throw new Error('APPLY_UPLOAD_FAILED ' + JSON.stringify(apply && apply.ResponseMetadata && apply.ResponseMetadata.Error || apply).slice(0, 300));
  const put = await fetch('https://' + address.UploadHosts[0] + '/upload/v1/' + store.StoreUri, {
    method: 'POST',
    headers: { Authorization: store.Auth, 'Content-CRC32': crc32(bytes), 'Content-Type': 'application/octet-stream', ...(input.sellerId ? { 'X-Storage-U': input.sellerId } : {}) },
    body: bytes,
  }).then((r) => r.json());
  if (!put || put.code !== 2000) throw new Error('UPLOAD_PUT_FAILED ' + JSON.stringify(put).slice(0, 300));
  const commit = await signed('POST', { Action: 'CommitImageUpload', Version: '2018-08-01', ServiceId: token.service_id, SkipMeta: 'true' }, JSON.stringify({ SessionKey: address.SessionKey, CallbackArgs: JSON.stringify({ seller_id: input.sellerId || '' }) }));
  const result = commit && commit.Result && commit.Result.Results && commit.Result.Results[0];
  if (!result || result.UriStatus !== 2000) throw new Error('COMMIT_UPLOAD_FAILED ' + JSON.stringify(commit && commit.ResponseMetadata && commit.ResponseMetadata.Error || commit).slice(0, 300));
  return { uri: result.Uri };
}`
