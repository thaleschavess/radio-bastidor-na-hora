// Rádio Bastidor Na Hora — web rádio esportiva
// Node.js puro, sem dependências. Banco: Upstash Redis (REST) quando as
// variáveis UPSTASH_REDIS_REST_URL/UPSTASH_REDIS_REST_TOKEN estão definidas
// (necessário em hospedagem com disco temporário, ex.: Render grátis, onde
// data/db.json some a cada atualização/reinício); sem elas, arquivo local
// data/db.json (desenvolvimento/teste).
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');

// ===== Rádio Bastidor Na Hora, popularmente RBH. A rádio se apresenta
// sem assinatura pessoal. Trocar o nome um dia: esta constante (ou
// RADIO_NOME) e o <title> no index. =====
const RADIO_NOME = process.env.RADIO_NOME || 'Rádio Bastidor Na Hora';
const YOUTUBE_CHANNEL_ID = 'UChDWlBIHcpGrfrQOIevzC6g';
const YOUTUBE_HANDLE = '@thaleschavess';
const INSTAGRAM_HANDLE = '@thaleschaves_';

const PORT = process.env.PORT || 3000;
const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const DATA_FILE = process.env.DATA_FILE || path.join(ROOT, 'data', 'db.json');
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const SESSION_DAYS = 30;
const FOTO_MAX_BYTES = 600 * 1024;

fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });

// ---------- Banco (mesmo padrão do AvaliaDate) ----------
const UPSTASH_URL = String(process.env.UPSTASH_REDIS_REST_URL || '').trim().replace(/\/+$/, '');
const UPSTASH_TOKEN = String(process.env.UPSTASH_REDIS_REST_TOKEN || '').trim();
const UPSTASH_KEY = String(process.env.RADIO_DB_KEY || 'rbh:db').trim() || 'rbh:db';
const USE_UPSTASH = !!(UPSTASH_URL && UPSTASH_TOKEN);
if ((UPSTASH_URL && !UPSTASH_TOKEN) || (!UPSTASH_URL && UPSTASH_TOKEN)) {
  console.error('Upstash mal configurado: defina UPSTASH_REDIS_REST_URL e UPSTASH_REDIS_REST_TOKEN juntos. Usando banco local por enquanto.');
}
const emptyDb = () => ({ noticias: [], config: { liveDestaqueId: null, liveTitulo: '' }, adminSessions: [] });
let db = emptyDb();
function normalizeDb(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('banco remoto em formato inválido');
  const out = emptyDb();
  if (raw.noticias !== undefined) {
    if (!Array.isArray(raw.noticias)) throw new Error('banco remoto inválido: noticias não é lista');
    out.noticias = raw.noticias;
  }
  if (raw.adminSessions !== undefined) {
    if (!Array.isArray(raw.adminSessions)) throw new Error('banco remoto inválido: adminSessions não é lista');
    out.adminSessions = raw.adminSessions;
  }
  if (raw.config && typeof raw.config === 'object') {
    out.config.liveDestaqueId = raw.config.liveDestaqueId || null;
    out.config.liveTitulo = String(raw.config.liveTitulo || '');
  }
  return out;
}
function loadLocalDb() {
  if (!fs.existsSync(DATA_FILE)) return null;
  try { return normalizeDb(JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'))); }
  catch (e) { console.error('db.json inválido, começando vazio', e); return null; }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function upstash(commandPath, options = {}) {
  const res = await fetch(`${UPSTASH_URL}/${commandPath}`, {
    ...options,
    headers: { Authorization: `Bearer ${UPSTASH_TOKEN}`, ...(options.headers || {}) },
    signal: AbortSignal.timeout(8000),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body || body.error) {
    throw new Error(`Upstash respondeu ${res.status}${body && body.error ? ': ' + body.error : ''}`);
  }
  return body.result;
}
async function loadRemoteDb() {
  const result = await upstash(`get/${encodeURIComponent(UPSTASH_KEY)}`);
  if (result === null || result === undefined) return null;
  return normalizeDb(typeof result === 'string' ? JSON.parse(result) : result);
}

// Se a leitura inicial falhar, sobe em modo degradado e NÃO grava por cima
// do banco remoto; tenta reler em segundo plano e só volta a gravar depois
// de uma leitura bem-sucedida.
let remoteReady = !USE_UPSTASH;
let mutatedWhileDegraded = false;
let saveTimer = null;
let saveDirty = false;
let saveInFlight = null;
let retryTimer = null;

function save() {
  if (!USE_UPSTASH) {
    try {
      const tmp = DATA_FILE + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
      fs.renameSync(tmp, DATA_FILE);
    } catch (e) { console.error('Falha ao salvar db.json', e); }
    return;
  }
  saveDirty = true;
  if (!remoteReady) { mutatedWhileDegraded = true; return; }
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushRemoteSave, 50);
}
function flushRemoteSave() {
  retryTimer = null;
  if (saveInFlight || !saveDirty || !remoteReady) return saveInFlight;
  saveDirty = false;
  const snapshot = JSON.stringify(db);
  saveInFlight = (async () => {
    let lastError = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        await upstash(`set/${encodeURIComponent(UPSTASH_KEY)}`, { method: 'POST', body: snapshot });
        lastError = null;
        break;
      } catch (e) {
        lastError = e;
        if (attempt < 3) await sleep(attempt * 600);
      }
    }
    if (lastError) {
      console.error('Falha ao salvar no Upstash (tentando de novo em 10s):', lastError.message);
      saveDirty = true;
      clearTimeout(retryTimer);
      retryTimer = setTimeout(flushRemoteSave, 10000);
    }
  })().finally(() => {
    saveInFlight = null;
    if (saveDirty && remoteReady && !retryTimer) flushRemoteSave();
  });
  return saveInFlight;
}
function mergeDb(remote, local) {
  const ids = new Set(remote.noticias.map(n => n.id));
  const hashes = new Set(remote.adminSessions.map(s => s.tokenHash));
  return {
    noticias: remote.noticias.concat(local.noticias.filter(n => !ids.has(n.id))),
    config: remote.config.liveDestaqueId ? remote.config : local.config,
    adminSessions: remote.adminSessions.concat(local.adminSessions.filter(s => !hashes.has(s.tokenHash))),
  };
}
async function initDb() {
  if (!USE_UPSTASH) {
    db = loadLocalDb() || emptyDb();
    console.log('Banco local (data/db.json). Para persistência em hospedagem com disco temporário, configure o Upstash.');
    return;
  }
  let lastError = null;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const remote = await loadRemoteDb();
      if (remote) {
        db = remote;
        console.log(`Banco carregado do Upstash (${db.noticias.length} notícias).`);
      } else {
        const local = loadLocalDb();
        db = local || emptyDb();
        console.log(local && local.noticias.length
          ? `Upstash vazio: migrando banco local (${local.noticias.length} notícias) para o Upstash.`
          : 'Upstash vazio: começando banco novo no Upstash.');
      }
      remoteReady = true;
      save();
      return;
    } catch (e) {
      lastError = e;
      console.error(`Tentativa ${attempt} de ler o Upstash falhou:`, e.message);
      if (attempt < 4) await sleep(attempt * 1000);
    }
  }
  console.error('Upstash inacessível na subida. Modo degradado: o site funciona, mas NÃO grava no banco remoto até reler com sucesso.', lastError && lastError.message);
  db = emptyDb();
  remoteReady = false;
  const recover = async () => {
    try {
      const remote = await loadRemoteDb();
      db = mutatedWhileDegraded && remote ? mergeDb(remote, db) : (remote || db);
      remoteReady = true;
      mutatedWhileDegraded = false;
      console.log(`Upstash relido com sucesso (${db.noticias.length} notícias). Persistência normalizada.`);
      saveDirty = true;
      flushRemoteSave();
    } catch (e) {
      console.error('Ainda sem conseguir ler o Upstash:', e.message);
      setTimeout(recover, 30000).unref();
    }
  };
  setTimeout(recover, 15000).unref();
}
const id = () => crypto.randomUUID();
const now = () => new Date().toISOString();

// ---------- Vídeos do YouTube (feed RSS público, sem chave de API) ----------
let videosCache = { em: 0, videos: [] };
const VIDEOS_TTL_MS = 10 * 60 * 1000;
const xmlDecode = s => String(s || '')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
  .replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&');
async function buscarVideos() {
  if (Date.now() - videosCache.em < VIDEOS_TTL_MS && videosCache.videos.length) return videosCache.videos;
  try {
    const res = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${YOUTUBE_CHANNEL_ID}`, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; RadioBastidorNaHora/1.0)' },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw new Error('YouTube RSS respondeu ' + res.status);
    const xml = await res.text();
    const videos = [];
    for (const entry of xml.split('<entry>').slice(1)) {
      const videoId = (entry.match(/<yt:videoId>([^<]+)<\/yt:videoId>/) || [])[1];
      if (!videoId) continue;
      const titulo = xmlDecode((entry.match(/<title>([^<]*)<\/title>/) || [])[1] || 'Vídeo');
      const publicado = (entry.match(/<published>([^<]+)<\/published>/) || [])[1] || null;
      const link = (entry.match(/<link rel="alternate" href="([^"]+)"/) || [])[1] || `https://www.youtube.com/watch?v=${videoId}`;
      videos.push({
        id: videoId,
        titulo,
        publicado,
        link,
        short: link.includes('/shorts/'),
        thumb: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      });
    }
    if (videos.length) videosCache = { em: Date.now(), videos };
    return videosCache.videos;
  } catch (e) {
    console.error('Falha ao buscar vídeos do YouTube:', e.message);
    return videosCache.videos; // fallback: última lista boa (pode ser vazia)
  }
}

// ---------- Utilidades HTTP ----------
const clean = (v, max) => String(v ?? '').trim().slice(0, max);
function send(req, res, status, obj, extraHeaders = {}) {
  let body = Buffer.from(JSON.stringify(obj));
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extraHeaders };
  if (body.length >= 512 && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
    body = zlib.gzipSync(body);
    headers['Content-Encoding'] = 'gzip';
    headers.Vary = 'Accept-Encoding';
  }
  headers['Content-Length'] = body.length;
  res.writeHead(status, headers);
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > 3 * 1024 * 1024) { reject(new Error('grande')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}); } catch { reject(new Error('json')); } });
    req.on('error', reject);
  });
}
const attempts = new Map();
function rateLimited(req) {
  const ip = req.socket.remoteAddress || '?';
  const t = Date.now();
  const list = (attempts.get(ip) || []).filter(x => t - x < 10 * 60 * 1000);
  list.push(t); attempts.set(ip, list);
  return list.length > 30;
}
// Extrai o ID de um link/ID do YouTube (watch, shorts, live, youtu.be, embed).
function youtubeId(valor) {
  const v = clean(valor, 300);
  if (!v) return null;
  if (/^[A-Za-z0-9_-]{11}$/.test(v)) return v;
  const m = v.match(/(?:youtube\.com\/(?:watch\?[^#]*v=|shorts\/|live\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/);
  return m ? m[1] : null;
}

// ---------- Painel do dono (senha em ADMIN_PASSWORD) ----------
function senhaConfere(senha) {
  if (!ADMIN_PASSWORD) return false;
  const a = Buffer.from(String(senha || ''));
  const b = Buffer.from(ADMIN_PASSWORD);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function adminAutenticado(req) {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!token) return false;
  const hash = crypto.createHash('sha256').update(token).digest('hex');
  const sessao = db.adminSessions.find(s => s.tokenHash === hash);
  return !!sessao && sessao.expiresAt > Date.now();
}
function noticiaPublica(n, completa) {
  const base = { id: n.id, titulo: n.titulo, resumo: n.resumo, foto: n.foto, videoId: n.videoId, publicadoEm: n.publicadoEm, atualizadoEm: n.atualizadoEm };
  if (completa) base.texto = n.texto;
  return base;
}
function validarNoticia(b, existente) {
  const titulo = clean(b.titulo, 160);
  const resumo = clean(b.resumo, 400);
  const texto = clean(b.texto, 20000);
  if (!titulo) return { erro: 'O título é obrigatório.' };
  if (!texto) return { erro: 'O texto da notícia é obrigatório.' };
  let foto = existente ? existente.foto : null;
  if (b.fotoDataUrl !== undefined) {
    if (!b.fotoDataUrl) foto = null;
    else if (typeof b.fotoDataUrl === 'string' && b.fotoDataUrl.startsWith('data:image/')) {
      if (b.fotoDataUrl.length > FOTO_MAX_BYTES * 1.4) return { erro: 'Foto muito grande. Tenta uma menor.' };
      foto = b.fotoDataUrl;
    } else return { erro: 'Foto inválida.' };
  }
  let videoId = existente ? existente.videoId : null;
  if (b.videoUrl !== undefined) {
    videoId = b.videoUrl ? youtubeId(b.videoUrl) : null;
    if (b.videoUrl && !videoId) return { erro: 'Link de vídeo do YouTube não reconhecido.' };
  }
  return { dados: { titulo, resumo, texto, foto, videoId } };
}

// ---------- Estáticos ----------
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};
function serveStatic(req, res, pathname, query) {
  let file = pathname === '/' ? '/index.html' : pathname;
  const full = path.normalize(path.join(PUBLIC, file));
  if (!full.startsWith(PUBLIC) || !fs.existsSync(full) || !fs.statSync(full).isFile()) {
    // SPA: qualquer rota desconhecida cai no index (abas por hash).
    file = '/index.html';
  }
  const finalPath = path.join(PUBLIC, file);
  const ext = path.extname(finalPath);
  let body = fs.readFileSync(finalPath);
  const etag = '"' + crypto.createHash('sha1').update(body).digest('hex') + '"';
  const versionado = query.has('v');
  const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream', ETag: etag };
  headers['Cache-Control'] = versionado
    ? 'public, max-age=31536000, immutable'
    : 'no-cache';
  if (req.headers['if-none-match'] === etag && !versionado) {
    res.writeHead(304, headers); return res.end();
  }
  if (body.length >= 512 && /\bgzip\b/.test(req.headers['accept-encoding'] || '') &&
      ['.html', '.css', '.js', '.json', '.webmanifest', '.svg'].includes(ext)) {
    body = zlib.gzipSync(body);
    headers['Content-Encoding'] = 'gzip';
    headers.Vary = 'Accept-Encoding';
  }
  headers['Content-Length'] = body.length;
  res.writeHead(200, headers);
  res.end(body);
}

// ---------- Rotas ----------
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;

    if (p === '/api/config' && req.method === 'GET') {
      return send(req, res, 200, {
        radioNome: RADIO_NOME,
        youtubeChannelId: YOUTUBE_CHANNEL_ID,
        youtubeHandle: YOUTUBE_HANDLE,
        instagramHandle: INSTAGRAM_HANDLE,
        liveDestaqueId: db.config.liveDestaqueId,
        liveTitulo: db.config.liveTitulo,
        painelAtivo: !!ADMIN_PASSWORD,
      });
    }
    if (p === '/api/stats' && req.method === 'GET') {
      return send(req, res, 200, { noticias: db.noticias.length, videos: videosCache.videos.length });
    }
    if (p === '/api/videos' && req.method === 'GET') {
      const videos = await buscarVideos();
      return send(req, res, 200, { videos });
    }
    if (p === '/api/noticias' && req.method === 'GET') {
      const lista = [...db.noticias]
        .sort((a, b) => String(b.publicadoEm).localeCompare(String(a.publicadoEm)))
        .map(n => noticiaPublica(n, false));
      return send(req, res, 200, { noticias: lista });
    }
    const mNoticia = p.match(/^\/api\/noticias\/([\w-]+)$/);
    if (mNoticia && req.method === 'GET') {
      const n = db.noticias.find(x => x.id === mNoticia[1]);
      if (!n) return send(req, res, 404, { erro: 'Notícia não encontrada.' });
      return send(req, res, 200, { noticia: noticiaPublica(n, true) });
    }

    // Painel
    if (p === '/api/admin/login' && req.method === 'POST') {
      if (!ADMIN_PASSWORD) return send(req, res, 503, { erro: 'Painel desativado: defina a variável ADMIN_PASSWORD no servidor.' });
      if (rateLimited(req)) return send(req, res, 429, { erro: 'Muitas tentativas. Espera um pouco.' });
      const b = await readBody(req);
      if (!senhaConfere(b.senha)) return send(req, res, 401, { erro: 'Senha incorreta.' });
      const token = crypto.randomBytes(32).toString('hex');
      db.adminSessions = db.adminSessions.filter(s => s.expiresAt > Date.now());
      db.adminSessions.push({
        tokenHash: crypto.createHash('sha256').update(token).digest('hex'),
        expiresAt: Date.now() + SESSION_DAYS * 864e5,
      });
      save();
      return send(req, res, 200, { token });
    }
    if (p.startsWith('/api/admin/')) {
      if (!ADMIN_PASSWORD) return send(req, res, 503, { erro: 'Painel desativado: defina a variável ADMIN_PASSWORD no servidor.' });
      if (!adminAutenticado(req)) return send(req, res, 401, { erro: 'Sessão expirada. Entra de novo no painel.' });

      if (p === '/api/admin/logout' && req.method === 'POST') {
        const token = (req.headers.authorization || '').slice(7);
        const hash = crypto.createHash('sha256').update(token).digest('hex');
        db.adminSessions = db.adminSessions.filter(s => s.tokenHash !== hash);
        save();
        return send(req, res, 200, { ok: true });
      }
      if (p === '/api/admin/noticias' && req.method === 'POST') {
        const b = await readBody(req);
        const v = validarNoticia(b, null);
        if (v.erro) return send(req, res, 400, { erro: v.erro });
        const n = { id: id(), ...v.dados, publicadoEm: now(), atualizadoEm: now() };
        db.noticias.push(n);
        save();
        return send(req, res, 201, { noticia: noticiaPublica(n, true) });
      }
      const mAdmin = p.match(/^\/api\/admin\/noticias\/([\w-]+)$/);
      if (mAdmin && (req.method === 'PUT' || req.method === 'DELETE')) {
        const idx = db.noticias.findIndex(x => x.id === mAdmin[1]);
        if (idx < 0) return send(req, res, 404, { erro: 'Notícia não encontrada.' });
        if (req.method === 'DELETE') {
          db.noticias.splice(idx, 1);
          save();
          return send(req, res, 200, { ok: true });
        }
        const b = await readBody(req);
        const v = validarNoticia(b, db.noticias[idx]);
        if (v.erro) return send(req, res, 400, { erro: v.erro });
        db.noticias[idx] = { ...db.noticias[idx], ...v.dados, atualizadoEm: now() };
        save();
        return send(req, res, 200, { noticia: noticiaPublica(db.noticias[idx], true) });
      }
      if (p === '/api/admin/config' && req.method === 'PUT') {
        const b = await readBody(req);
        let liveId = null;
        if (b.liveUrl) {
          liveId = youtubeId(b.liveUrl);
          if (!liveId) return send(req, res, 400, { erro: 'Link/ID da live não reconhecido.' });
        }
        db.config.liveDestaqueId = liveId;
        db.config.liveTitulo = clean(b.liveTitulo, 160);
        save();
        return send(req, res, 200, { config: db.config });
      }
      return send(req, res, 404, { erro: 'Rota não encontrada.' });
    }

    if (p.startsWith('/api/')) return send(req, res, 404, { erro: 'Rota não encontrada.' });
    if (req.method !== 'GET') return send(req, res, 405, { erro: 'Método não permitido.' });
    return serveStatic(req, res, p, url.searchParams);
  } catch (e) {
    console.error('Erro na requisição:', e);
    if (!res.headersSent) send(req, res, 500, { erro: 'Algo deu errado no servidor. Tenta de novo.' });
  }
});

initDb().then(() => {
  server.listen(PORT, () => console.log(`${RADIO_NOME} rodando na porta ${PORT}`));
  buscarVideos().catch(() => {}); // aquece o cache de vídeos
});
