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
// Canal principal da rádio (a live da aba Ao vivo é a dele; não sai pelo painel).
const CANAL_PRINCIPAL = { channelId: YOUTUBE_CHANNEL_ID, nome: YOUTUBE_HANDLE, handle: YOUTUBE_HANDLE, principal: true };
// Parceiro que já entra incluído. A lista completa fica no banco e pode ser
// alterada pelo Painel do dono (seção "Canais parceiros"), sem mexer no código.
const CANAIS_PARCEIROS_PADRAO = [
  { channelId: 'UCI2v0NTKMQDKkPi0oyTyToA', nome: 'Canal do Alves', handle: '@canaldoalves' },
];
const MAX_CANAIS_PARCEIROS = 20;
const INSTAGRAM_HANDLE = '@thaleschaves_';

const PORT = process.env.PORT || 3000;
const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const DATA_FILE = process.env.DATA_FILE || path.join(ROOT, 'data', 'db.json');
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
// Token do robô que sobe os posts do Instagram (@thaleschaves_) para a
// aba Notícias. Sem INGEST_TOKEN, a rota de ingestão fica desativada.
const INGEST_TOKEN = process.env.INGEST_TOKEN || '';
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
const emptyDb = () => ({
  noticias: [],
  curtidas: {}, // noticiaId -> total de curtidas
  comentarios: [], // { id, noticiaId, nome, texto, criadoEm, tokenHash }
  config: { liveDestaqueId: null, liveTitulo: '' },
  adminSessions: [],
  livesManuais: [],
  livesOcultas: [],
  canaisParceiros: CANAIS_PARCEIROS_PADRAO.map(c => ({ ...c })),
});
let db = emptyDb();
function normalizeDb(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('banco remoto em formato inválido');
  const out = emptyDb();
  if (raw.noticias !== undefined) {
    if (!Array.isArray(raw.noticias)) throw new Error('banco remoto inválido: noticias não é lista');
    out.noticias = raw.noticias;
  }
  if (raw.curtidas !== undefined) {
    if (!raw.curtidas || typeof raw.curtidas !== 'object' || Array.isArray(raw.curtidas)) throw new Error('banco remoto inválido: curtidas não é objeto');
    for (const [k, v] of Object.entries(raw.curtidas)) {
      const total = Math.floor(Number(v));
      if (/^[\w-]{1,80}$/.test(k) && Number.isFinite(total) && total > 0) out.curtidas[k] = Math.min(total, 1000000000);
    }
  }
  if (raw.comentarios !== undefined) {
    if (!Array.isArray(raw.comentarios)) throw new Error('banco remoto inválido: comentarios não é lista');
    const vistosComentario = new Set();
    out.comentarios = raw.comentarios.filter(c => {
      if (!c || !/^[\w-]{1,80}$/.test(String(c.id || '')) || !/^[\w-]{1,80}$/.test(String(c.noticiaId || '')) || vistosComentario.has(c.id)) return false;
      vistosComentario.add(c.id);
      return true;
    }).map(c => ({
      id: c.id,
      noticiaId: c.noticiaId,
      nome: String(c.nome || 'Torcedor').slice(0, 40),
      texto: String(c.texto || '').slice(0, 500),
      criadoEm: c.criadoEm || null,
      tokenHash: /^[a-f0-9]{64}$/.test(String(c.tokenHash || '')) ? c.tokenHash : '',
    })).filter(c => c.texto).slice(-5000);
  }
  if (raw.adminSessions !== undefined) {
    if (!Array.isArray(raw.adminSessions)) throw new Error('banco remoto inválido: adminSessions não é lista');
    out.adminSessions = raw.adminSessions;
  }
  if (raw.livesManuais !== undefined) {
    if (!Array.isArray(raw.livesManuais)) throw new Error('banco remoto inválido: livesManuais não é lista');
    const vistosLive = new Set();
    out.livesManuais = raw.livesManuais.filter(l => {
      if (!l || !/^[A-Za-z0-9_-]{11}$/.test(String(l.id || '')) || vistosLive.has(l.id)) return false;
      vistosLive.add(l.id);
      return true;
    }).map(l => ({
      id: l.id,
      titulo: String(l.titulo || 'Live anterior').slice(0, 200),
      adicionadoEm: l.adicionadoEm || null,
    })).slice(0, 100);
  }
  if (raw.livesOcultas !== undefined) {
    if (!Array.isArray(raw.livesOcultas)) throw new Error('banco remoto inválido: livesOcultas não é lista');
    out.livesOcultas = [...new Set(raw.livesOcultas.filter(idLive => /^[A-Za-z0-9_-]{11}$/.test(String(idLive || ''))))].slice(0, 200);
  }
  if (raw.canaisParceiros === undefined) {
    // Banco antigo (antes dos canais parceiros): entra o padrão (Canal do Alves).
    // Depois que a lista existe no banco, ela manda — inclusive vazia, se o
    // dono remover todo mundo pelo painel.
    out.canaisParceiros = CANAIS_PARCEIROS_PADRAO.map(c => ({ ...c }));
  } else {
    if (!Array.isArray(raw.canaisParceiros)) throw new Error('banco remoto inválido: canaisParceiros não é lista');
    const vistos = new Set([YOUTUBE_CHANNEL_ID]);
    out.canaisParceiros = raw.canaisParceiros.filter(c => {
      if (!c || !/^UC[A-Za-z0-9_-]{22}$/.test(String(c.channelId || '')) || vistos.has(c.channelId)) return false;
      vistos.add(c.channelId);
      return true;
    }).map(c => ({
      channelId: c.channelId,
      nome: String(c.nome || c.handle || 'Canal parceiro').slice(0, 80),
      handle: String(c.handle || '').slice(0, 60),
      adicionadoEm: c.adicionadoEm || null,
    })).slice(0, MAX_CANAIS_PARCEIROS);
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
  const postIds = new Set(remote.noticias.map(n => n.postId).filter(Boolean));
  const hashes = new Set(remote.adminSessions.map(s => s.tokenHash));
  const canaisIds = new Set(remote.canaisParceiros.map(c => c.channelId));
  const livesIds = new Set(remote.livesManuais.map(l => l.id));
  const curtidas = { ...remote.curtidas };
  for (const [k, v] of Object.entries(local.curtidas)) curtidas[k] = Math.max(curtidas[k] || 0, v);
  const comentariosIds = new Set(remote.comentarios.map(c => c.id));
  return {
    noticias: remote.noticias.concat(local.noticias.filter(n =>
      !ids.has(n.id) && !(n.postId && postIds.has(n.postId)))),
    curtidas,
    comentarios: remote.comentarios.concat(local.comentarios.filter(c => !comentariosIds.has(c.id))).slice(-5000),
    config: remote.config.liveDestaqueId ? remote.config : local.config,
    adminSessions: remote.adminSessions.concat(local.adminSessions.filter(s => !hashes.has(s.tokenHash))),
    canaisParceiros: remote.canaisParceiros.concat(
      local.canaisParceiros.filter(c => !canaisIds.has(c.channelId))).slice(0, MAX_CANAIS_PARCEIROS),
    livesManuais: remote.livesManuais.concat(local.livesManuais.filter(l => !livesIds.has(l.id))).slice(0, 100),
    livesOcultas: [...new Set([...remote.livesOcultas, ...local.livesOcultas])].slice(0, 200),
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
// A aba Vídeos reúne o canal principal + os canais parceiros do banco.
// Cache e fallback são por canal: se um feed falhar, os outros continuam.
const videosCachePorCanal = new Map(); // channelId -> { em, videos }
const VIDEOS_TTL_MS = 10 * 60 * 1000;
const xmlDecode = s => String(s || '')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
  .replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&');
function canaisVideos() {
  return [CANAL_PRINCIPAL, ...db.canaisParceiros.map(c => ({ ...c, principal: false }))];
}
async function buscarVideosCanal(canal) {
  const cache = videosCachePorCanal.get(canal.channelId);
  if (cache && Date.now() - cache.em < VIDEOS_TTL_MS && cache.videos.length) return cache.videos;
  try {
    const res = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${canal.channelId}`, {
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
        canalId: canal.channelId,
        canalNome: canal.nome,
        canalHandle: canal.handle || '',
      });
    }
    if (videos.length) videosCachePorCanal.set(canal.channelId, { em: Date.now(), videos });
    const atual = videosCachePorCanal.get(canal.channelId);
    return atual ? atual.videos : [];
  } catch (e) {
    console.error(`Falha ao buscar vídeos do canal ${canal.nome}:`, e.message);
    return cache ? cache.videos : []; // fallback: última lista boa deste canal
  }
}
async function buscarVideos() {
  const porCanal = await Promise.all(canaisVideos().map(buscarVideosCanal));
  const vistos = new Set();
  return porCanal.flat()
    .filter(v => !vistos.has(v.id) && vistos.add(v.id))
    .sort((a, b) => String(b.publicado || '').localeCompare(String(a.publicado || '')));
}
function totalVideosCache() {
  return canaisVideos().reduce((total, c) => {
    const cache = videosCachePorCanal.get(c.channelId);
    return total + (cache ? cache.videos.length : 0);
  }, 0);
}


// ---------- Lives antigas (aba Ao vivo) ----------
// As transmissões passadas do canal principal vêm da página pública de
// streams do canal (youtube.com/@handle/streams), parseando o
// ytInitialData no servidor, sem chave de API. Cache com fallback: se a
// página falhar, vale a última lista boa. O painel pode marcar uma live
// manualmente pelo link (livesManuais) e esconder uma automática
// (livesOcultas); os dois ajustes ficam no banco.
const LIVES_TTL_MS = 30 * 60 * 1000;
let livesCache = null; // { em, lives }
function textosProfundos(o, out = []) {
  if (Array.isArray(o)) { for (const v of o) textosProfundos(v, out); }
  else if (o && typeof o === 'object') {
    if (typeof o.content === 'string') out.push(o.content);
    if (typeof o.simpleText === 'string') out.push(o.simpleText);
    if (typeof o.text === 'string') out.push(o.text);
    for (const v of Object.values(o)) textosProfundos(v, out);
  }
  return out;
}
function extrairLivesDoYtInitialData(data) {
  const lives = [];
  const vistos = new Set();
  const adicionar = (videoId, titulo, publicadoTexto, duracao) => {
    if (!/^[A-Za-z0-9_-]{11}$/.test(String(videoId || '')) || vistos.has(videoId)) return;
    if (/^(ao vivo|live)$/i.test(String(duracao || '').trim())) return; // transmissão acontecendo agora
    vistos.add(videoId);
    lives.push({
      id: videoId,
      titulo: String(titulo || 'Live anterior').slice(0, 200),
      publicado: null,
      publicadoTexto: publicadoTexto || '',
      duracao: duracao || '',
      link: `https://www.youtube.com/watch?v=${videoId}`,
      short: false,
      liveAntiga: true,
      thumb: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      canalId: YOUTUBE_CHANNEL_ID,
      canalNome: YOUTUBE_HANDLE,
      canalHandle: YOUTUBE_HANDLE,
      origem: 'automatica',
    });
  };
  const duracaoDe = textos => textos.find(t => /^\d{1,2}:\d{2}(:\d{2})?$/.test(String(t).trim())) || '';
  const quandoDe = textos => textos.find(t => /transmitido|streamed/i.test(t)) || '';
  const walk = o => {
    if (Array.isArray(o)) { for (const v of o) walk(v); return; }
    if (!o || typeof o !== 'object') return;
    if (o.lockupViewModel && typeof o.lockupViewModel === 'object') {
      const lv = o.lockupViewModel;
      const meta = (lv.metadata && lv.metadata.lockupMetadataViewModel) || {};
      const titulo = meta.title && meta.title.content;
      const textos = textosProfundos(lv);
      adicionar(lv.contentId, titulo, quandoDe(textos), duracaoDe(textos));
    }
    for (const chave of ['videoRenderer', 'gridVideoRenderer']) {
      const v = o[chave];
      if (v && typeof v === 'object' && v.videoId) {
        const titulo = v.title && (v.title.simpleText ||
          (Array.isArray(v.title.runs) ? v.title.runs.map(r => r.text || '').join('') : ''));
        const textos = textosProfundos(v);
        adicionar(v.videoId, titulo, quandoDe(textos), duracaoDe(textos));
      }
    }
    for (const v of Object.values(o)) walk(v);
  };
  walk(data);
  return lives;
}
async function buscarLivesAutomaticas() {
  if (livesCache && Date.now() - livesCache.em < LIVES_TTL_MS && livesCache.lives.length) {
    return livesCache.lives;
  }
  try {
    const res = await fetch(`https://www.youtube.com/${YOUTUBE_HANDLE}/streams`, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
        'Accept-Language': 'pt-BR,pt;q=0.9',
      },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error('YouTube streams respondeu ' + res.status);
    const html = await res.text();
    const m = html.match(/var ytInitialData = (\{[\s\S]*?\});<\/script>/);
    if (!m) throw new Error('ytInitialData não encontrado na página de streams');
    const lives = extrairLivesDoYtInitialData(JSON.parse(m[1]));
    if (lives.length) livesCache = { em: Date.now(), lives };
    return livesCache ? livesCache.lives : lives;
  } catch (e) {
    console.error('Falha ao buscar lives antigas:', e.message);
    return livesCache ? livesCache.lives : []; // fallback: última lista boa
  }
}
function liveManualPublica(l) {
  return {
    id: l.id,
    titulo: l.titulo,
    publicado: null,
    publicadoTexto: 'Live anterior',
    duracao: '',
    link: `https://www.youtube.com/watch?v=${l.id}`,
    short: false,
    liveAntiga: true,
    thumb: `https://i.ytimg.com/vi/${l.id}/hqdefault.jpg`,
    canalId: YOUTUBE_CHANNEL_ID,
    canalNome: YOUTUBE_HANDLE,
    canalHandle: YOUTUBE_HANDLE,
    origem: 'manual',
  };
}
async function buscarLivesAntigas() {
  const automaticas = await buscarLivesAutomaticas();
  const ocultas = new Set(db.livesOcultas);
  const idsManuais = new Set(db.livesManuais.map(l => l.id));
  return [
    ...db.livesManuais.map(liveManualPublica),
    ...automaticas.filter(l => !ocultas.has(l.id) && !idsManuais.has(l.id)),
  ];
}
function totalLivesCache() {
  const ocultas = new Set(db.livesOcultas);
  const idsManuais = new Set(db.livesManuais.map(l => l.id));
  const automaticas = livesCache
    ? livesCache.lives.filter(l => !ocultas.has(l.id) && !idsManuais.has(l.id)).length : 0;
  return db.livesManuais.length + automaticas;
}
// Título de um vídeo pelo oEmbed público (para live marcada no painel).
async function tituloVideoOEmbed(videoId) {
  try {
    const res = await fetch('https://www.youtube.com/oembed?format=json&url=' +
      encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`), {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; RadioBastidorNaHora/1.0)' },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return '';
    const dados = await res.json().catch(() => null);
    return clean(dados && dados.title, 200);
  } catch { return ''; }
}

// Resolve link/@handle/ID de um canal do YouTube para { channelId, nome, handle }.
// Aceita: UC... direto, youtube.com/channel/UC..., youtube.com/@handle,
// @handle solto e links antigos /c/nome ou /user/nome (busca a página).
async function resolverCanal(entrada, nomeInformado) {
  const bruto = clean(entrada, 300);
  if (!bruto) return { erro: 'Cola o link do canal, o @handle ou o ID (UC...) do canal.' };
  const nomeLimpo = clean(nomeInformado, 80);
  const idDireto = (bruto.match(/^(UC[A-Za-z0-9_-]{22})$/) ||
    bruto.match(/youtube\.com\/channel\/(UC[A-Za-z0-9_-]{22})/) || [])[1];
  let urlPagina = null;
  let handle = '';
  if (!idDireto) {
    const mHandle = bruto.match(/^(?:https?:\/\/)?(?:www\.)?youtube\.com\/(@[A-Za-z0-9._-]+)/) ||
      bruto.match(/^(@[A-Za-z0-9._-]+)$/);
    const mAntigo = bruto.match(/^(?:https?:\/\/)?(?:www\.)?youtube\.com\/(c|user)\/([A-Za-z0-9._-]+)/);
    if (mHandle) { handle = mHandle[1]; urlPagina = `https://www.youtube.com/${handle}`; }
    else if (mAntigo) urlPagina = `https://www.youtube.com/${mAntigo[1]}/${mAntigo[2]}`;
    else return { erro: 'Não reconheci esse canal. Cola o link do canal (youtube.com/@handle), o @handle ou o ID que começa com UC.' };
  }
  if (urlPagina) {
    try {
      const res = await fetch(urlPagina, {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; RadioBastidorNaHora/1.0)', 'Accept-Language': 'pt-BR,pt;q=0.9' },
        signal: AbortSignal.timeout(12000),
      });
      if (!res.ok) throw new Error('YouTube respondeu ' + res.status);
      const html = await res.text();
      const channelId = (html.match(/"channelId":"(UC[A-Za-z0-9_-]{22})"/) ||
        html.match(/"externalId":"(UC[A-Za-z0-9_-]{22})"/) ||
        html.match(/youtube\.com\/channel\/(UC[A-Za-z0-9_-]{22})/) || [])[1];
      if (!channelId) throw new Error('channelId não encontrado na página');
      const nomePagina = xmlDecode((html.match(/<meta property="og:title" content="([^"]*)"/) || [])[1] || '');
      const handlePagina = (html.match(/youtube\.com\/(@[A-Za-z0-9._-]+)/) || [])[1] || handle;
      return { canal: { channelId, nome: nomeLimpo || nomePagina || handlePagina || 'Canal parceiro', handle: handlePagina } };
    } catch (e) {
      console.error('Falha ao resolver canal:', e.message);
      return { erro: 'Não consegui encontrar esse canal agora. Confere o link/@handle ou cola o ID do canal (começa com UC).' };
    }
  }
  // ID direto: tenta pegar o nome pelo feed RSS; se falhar, aceita mesmo assim.
  let nomeFeed = '';
  try {
    const res = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${idDireto}`, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; RadioBastidorNaHora/1.0)' },
      signal: AbortSignal.timeout(10000),
    });
    if (res.ok) {
      const xml = await res.text();
      nomeFeed = xmlDecode((xml.match(/<author>\s*<name>([^<]*)<\/name>/) || [])[1] || '');
    }
  } catch {}
  return { canal: { channelId: idDireto, nome: nomeLimpo || nomeFeed || 'Canal parceiro', handle: '' } };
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
// IP real atrás do proxy da hospedagem (para limite de spam).
function ipDe(req) {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || req.socket.remoteAddress || '?';
}
const limites = new Map();
function excedeuLimite(chave, maximo, janelaMs) {
  const t = Date.now();
  const lista = (limites.get(chave) || []).filter(x => t - x < janelaMs);
  if (lista.length >= maximo) { limites.set(chave, lista); return true; }
  lista.push(t);
  limites.set(chave, lista);
  if (limites.size > 5000) limites.clear();
  return false;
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
function comentarioPublico(c) {
  return { id: c.id, nome: c.nome, texto: c.texto, criadoEm: c.criadoEm };
}
function comentariosDaNoticia(noticiaId) {
  return db.comentarios.filter(c => c.noticiaId === noticiaId)
    .sort((a, b) => String(a.criadoEm || '').localeCompare(String(b.criadoEm || '')));
}
function noticiaPublica(n, completa) {
  const base = {
    id: n.id, titulo: n.titulo, resumo: n.resumo, foto: n.foto, videoId: n.videoId,
    publicadoEm: n.publicadoEm, atualizadoEm: n.atualizadoEm,
    origem: n.origem === 'instagram' ? 'instagram' : 'manual',
    curtidas: db.curtidas[n.id] || 0,
    totalComentarios: db.comentarios.reduce((t, c) => t + (c.noticiaId === n.id ? 1 : 0), 0),
  };
  if (base.origem === 'instagram' && n.linkOrigem) base.linkOrigem = n.linkOrigem;
  if (completa) {
    base.texto = n.texto;
    base.comentarios = comentariosDaNoticia(n.id).map(comentarioPublico);
  }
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

// ---------- Ingestão automática do Instagram ----------
// Um robô agendado lê os posts novos do @thaleschaves_ e envia cada um
// para POST /api/ingest/instagram com o INGEST_TOKEN. Cada post vira uma
// notícia na aba Notícias, deduplicada pelo postId.
function ingestTokenConfere(req) {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!token || !INGEST_TOKEN) return false;
  const a = Buffer.from(token);
  const b = Buffer.from(INGEST_TOKEN);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
// Título a partir da legenda: primeira linha com texto, cortada com
// elegância em ~90 caracteres (na última palavra inteira, com reticências).
function tituloDaLegenda(legenda) {
  const linha = String(legenda || '').split(/\r?\n/).map(s => s.trim()).find(Boolean) || '';
  if (!linha) return 'Post no Instagram';
  if (linha.length <= 90) return linha;
  const corte = linha.slice(0, 90);
  const ultimoEspaco = corte.lastIndexOf(' ');
  return (ultimoEspaco > 40 ? corte.slice(0, ultimoEspaco) : corte).replace(/[\s,;:.\-–—]+$/, '') + '…';
}
function urlHttpsValida(valor, hosts) {
  try {
    const u = new URL(String(valor || ''));
    return u.protocol === 'https:' && (!hosts || hosts.includes(u.hostname)) ? u.href : null;
  } catch { return null; }
}
function noticiaDoInstagram(b) {
  const postId = clean(b.postId, 200);
  if (!postId) return { erro: 'postId é obrigatório.' };
  const legenda = clean(b.legenda, 20000);
  let foto = null;
  if (b.imagemDataUrl) {
    if (typeof b.imagemDataUrl !== 'string' || !b.imagemDataUrl.startsWith('data:image/')) {
      return { erro: 'imagemDataUrl inválida.' };
    }
    if (b.imagemDataUrl.length > FOTO_MAX_BYTES * 1.4) return { erro: 'Imagem muito grande. Reduz antes de enviar.' };
    foto = b.imagemDataUrl;
  } else if (b.imagemUrl) {
    foto = urlHttpsValida(clean(b.imagemUrl, 2000));
    if (!foto) return { erro: 'imagemUrl inválida (precisa ser https).' };
  }
  let linkOrigem = null;
  if (b.link) {
    linkOrigem = urlHttpsValida(clean(b.link, 500), ['instagram.com', 'www.instagram.com']);
    if (!linkOrigem) return { erro: 'link inválido (precisa ser do instagram.com).' };
  }
  const dataPost = b.publicadoEm ? new Date(b.publicadoEm) : null;
  const publicadoEm = dataPost && !isNaN(dataPost) ? dataPost.toISOString() : now();
  return {
    dados: {
      titulo: tituloDaLegenda(legenda),
      resumo: legenda,
      texto: legenda || 'Post publicado no Instagram ' + INSTAGRAM_HANDLE + '.',
      foto,
      videoId: null,
      origem: 'instagram',
      postId,
      linkOrigem,
      publicadoEm,
    },
  };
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
        canais: canaisVideos(),
        painelAtivo: !!ADMIN_PASSWORD,
        instagramAutomatico: !!INGEST_TOKEN,
      });
    }
    if (p === '/api/stats' && req.method === 'GET') {
      return send(req, res, 200, { noticias: db.noticias.length, videos: totalVideosCache(), lives: totalLivesCache() });
    }
    if (p === '/api/videos' && req.method === 'GET') {
      const videos = await buscarVideos();
      return send(req, res, 200, { videos, canais: canaisVideos() });
    }
    if (p === '/api/lives-antigas' && req.method === 'GET') {
      const lives = await buscarLivesAntigas();
      return send(req, res, 200, { lives });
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

    // Curtir / descurtir (sem cadastro; o aparelho guarda o que já curtiu).
    const mCurtir = p.match(/^\/api\/noticias\/([\w-]+)\/curtir$/);
    if (mCurtir && req.method === 'POST') {
      const n = db.noticias.find(x => x.id === mCurtir[1]);
      if (!n) return send(req, res, 404, { erro: 'Notícia não encontrada.' });
      if (excedeuLimite('curtir:' + ipDe(req), 60, 10 * 60 * 1000)) {
        return send(req, res, 429, { erro: 'Muitas curtidas seguidas. Espera um pouco.' });
      }
      const b = await readBody(req);
      const atual = db.curtidas[n.id] || 0;
      db.curtidas[n.id] = b.acao === 'descurtir' ? Math.max(0, atual - 1) : atual + 1;
      if (!db.curtidas[n.id]) delete db.curtidas[n.id];
      save();
      return send(req, res, 200, { curtidas: db.curtidas[n.id] || 0 });
    }
    // Comentar (sem cadastro: nome + comentário). Limites contra spam:
    // tamanho, frequência por IP, poucos links e campo-armadilha invisível.
    const mComentarios = p.match(/^\/api\/noticias\/([\w-]+)\/comentarios$/);
    if (mComentarios && req.method === 'POST') {
      const n = db.noticias.find(x => x.id === mComentarios[1]);
      if (!n) return send(req, res, 404, { erro: 'Notícia não encontrada.' });
      const b = await readBody(req);
      if (b.site) return send(req, res, 400, { erro: 'Comentário não enviado.' }); // robô preencheu a armadilha
      const nome = clean(b.nome, 40).replace(/\s+/g, ' ');
      const texto = clean(b.texto, 500);
      if (nome.length < 2) return send(req, res, 400, { erro: 'Escreve teu nome pra comentar.' });
      if (!texto) return send(req, res, 400, { erro: 'Escreve o comentário.' });
      if ((texto.match(/https?:\/\//gi) || []).length > 1) {
        return send(req, res, 400, { erro: 'Comentário com link demais não entra.' });
      }
      if (excedeuLimite('comentario:' + ipDe(req), 5, 10 * 60 * 1000)) {
        return send(req, res, 429, { erro: 'Muitos comentários seguidos. Espera uns minutos e tenta de novo.' });
      }
      if (comentariosDaNoticia(n.id).length >= 500) {
        return send(req, res, 400, { erro: 'Essa notícia já tem comentários demais.' });
      }
      const apagarToken = crypto.randomBytes(24).toString('hex');
      const comentario = {
        id: id(), noticiaId: n.id, nome, texto, criadoEm: now(),
        tokenHash: crypto.createHash('sha256').update(apagarToken).digest('hex'),
      };
      db.comentarios.push(comentario);
      if (db.comentarios.length > 5000) db.comentarios = db.comentarios.slice(-5000);
      save();
      return send(req, res, 201, { comentario: comentarioPublico(comentario), apagarToken });
    }
    // Apagar o próprio comentário (token guardado no aparelho de quem comentou).
    const mApagarComentario = p.match(/^\/api\/noticias\/([\w-]+)\/comentarios\/([\w-]+)$/);
    if (mApagarComentario && req.method === 'DELETE') {
      const b = await readBody(req).catch(() => ({}));
      const idx = db.comentarios.findIndex(c => c.id === mApagarComentario[2] && c.noticiaId === mApagarComentario[1]);
      if (idx < 0) return send(req, res, 404, { erro: 'Comentário não encontrado.' });
      const hash = crypto.createHash('sha256').update(String(b.apagarToken || '')).digest('hex');
      if (!db.comentarios[idx].tokenHash || hash !== db.comentarios[idx].tokenHash) {
        return send(req, res, 403, { erro: 'Só quem comentou neste aparelho pode apagar.' });
      }
      db.comentarios.splice(idx, 1);
      save();
      return send(req, res, 200, { ok: true });
    }

    // Ingestão automática dos posts do Instagram (robô agendado).
    if (p === '/api/ingest/instagram' && req.method === 'POST') {
      if (!INGEST_TOKEN) return send(req, res, 503, { erro: 'Ingestão do Instagram desativada: defina a variável INGEST_TOKEN no servidor.' });
      if (!ingestTokenConfere(req)) {
        if (rateLimited(req)) return send(req, res, 429, { erro: 'Muitas tentativas. Espera um pouco.' });
        return send(req, res, 401, { erro: 'Token inválido.' });
      }
      const b = await readBody(req);
      const v = noticiaDoInstagram(b);
      if (v.erro) return send(req, res, 400, { erro: v.erro });
      const existente = db.noticias.find(n => n.postId && n.postId === v.dados.postId);
      if (existente) {
        // Legenda corrigida no Instagram acompanha na rádio: se título,
        // resumo ou texto mudaram, atualiza a notícia existente.
        const mudou = existente.titulo !== v.dados.titulo
          || existente.resumo !== v.dados.resumo
          || existente.texto !== v.dados.texto;
        if (!mudou) return send(req, res, 200, { duplicado: true, noticia: noticiaPublica(existente, false) });
        existente.titulo = v.dados.titulo;
        existente.resumo = v.dados.resumo;
        existente.texto = v.dados.texto;
        existente.atualizadoEm = now();
        save();
        return send(req, res, 200, { atualizado: true, noticia: noticiaPublica(existente, true) });
      }
      const n = { id: id(), ...v.dados, atualizadoEm: now() };
      db.noticias.push(n);
      save();
      return send(req, res, 201, { duplicado: false, noticia: noticiaPublica(n, true) });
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
          const apagadaId = db.noticias[idx].id;
          db.noticias.splice(idx, 1);
          delete db.curtidas[apagadaId];
          db.comentarios = db.comentarios.filter(c => c.noticiaId !== apagadaId);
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
      const mAdminComentario = p.match(/^\/api\/admin\/comentarios\/([\w-]+)$/);
      if (mAdminComentario && req.method === 'DELETE') {
        const idx = db.comentarios.findIndex(c => c.id === mAdminComentario[1]);
        if (idx < 0) return send(req, res, 404, { erro: 'Comentário não encontrado.' });
        db.comentarios.splice(idx, 1);
        save();
        return send(req, res, 200, { ok: true });
      }
      if (p === '/api/admin/canais' && req.method === 'GET') {
        return send(req, res, 200, { principal: CANAL_PRINCIPAL, parceiros: db.canaisParceiros });
      }
      if (p === '/api/admin/canais' && req.method === 'POST') {
        const b = await readBody(req);
        if (db.canaisParceiros.length >= MAX_CANAIS_PARCEIROS) {
          return send(req, res, 400, { erro: `Limite de ${MAX_CANAIS_PARCEIROS} canais parceiros atingido.` });
        }
        const r = await resolverCanal(b.entrada || b.link || b.handle || b.channelId, b.nome);
        if (r.erro) return send(req, res, 400, { erro: r.erro });
        if (r.canal.channelId === YOUTUBE_CHANNEL_ID) {
          return send(req, res, 409, { erro: 'Esse já é o canal principal da rádio.' });
        }
        if (db.canaisParceiros.some(c => c.channelId === r.canal.channelId)) {
          return send(req, res, 409, { erro: 'Esse canal já está nos parceiros.' });
        }
        const canal = { ...r.canal, adicionadoEm: now() };
        db.canaisParceiros.push(canal);
        save();
        buscarVideosCanal(canal).catch(() => {}); // já aquece os vídeos dele
        return send(req, res, 201, { canal, parceiros: db.canaisParceiros });
      }
      const mCanal = p.match(/^\/api\/admin\/canais\/(UC[A-Za-z0-9_-]{22})$/);
      if (mCanal && req.method === 'DELETE') {
        if (mCanal[1] === YOUTUBE_CHANNEL_ID) {
          return send(req, res, 403, { erro: 'O canal principal não pode ser removido.' });
        }
        const idx = db.canaisParceiros.findIndex(c => c.channelId === mCanal[1]);
        if (idx < 0) return send(req, res, 404, { erro: 'Canal parceiro não encontrado.' });
        db.canaisParceiros.splice(idx, 1);
        videosCachePorCanal.delete(mCanal[1]);
        save();
        return send(req, res, 200, { ok: true, parceiros: db.canaisParceiros });
      }
      if (p === '/api/admin/lives' && req.method === 'GET') {
        const lives = await buscarLivesAntigas();
        return send(req, res, 200, { lives, manuais: db.livesManuais, ocultas: db.livesOcultas });
      }
      if (p === '/api/admin/lives' && req.method === 'POST') {
        const b = await readBody(req);
        const videoId = youtubeId(b.entrada || b.link || b.videoId);
        if (!videoId) return send(req, res, 400, { erro: 'Cola o link da live do YouTube (ou o ID do vídeo).' });
        if (db.livesManuais.some(l => l.id === videoId)) {
          return send(req, res, 409, { erro: 'Essa live já está marcada manualmente.' });
        }
        if (db.livesManuais.length >= 100) {
          return send(req, res, 400, { erro: 'Limite de 100 lives manuais atingido.' });
        }
        const titulo = clean(b.titulo, 200) || await tituloVideoOEmbed(videoId) || 'Live anterior';
        const live = { id: videoId, titulo, adicionadoEm: now() };
        db.livesManuais.push(live);
        db.livesOcultas = db.livesOcultas.filter(x => x !== videoId);
        save();
        return send(req, res, 201, { live, manuais: db.livesManuais, ocultas: db.livesOcultas });
      }
      const mLiveManual = p.match(/^\/api\/admin\/lives\/([A-Za-z0-9_-]{11})$/);
      if (mLiveManual && req.method === 'DELETE') {
        const idx = db.livesManuais.findIndex(l => l.id === mLiveManual[1]);
        if (idx < 0) return send(req, res, 404, { erro: 'Live manual não encontrada.' });
        db.livesManuais.splice(idx, 1);
        save();
        return send(req, res, 200, { ok: true, manuais: db.livesManuais });
      }
      if (p === '/api/admin/lives/ocultar' && req.method === 'POST') {
        const b = await readBody(req);
        const videoId = youtubeId(b.entrada || b.link || b.videoId);
        if (!videoId) return send(req, res, 400, { erro: 'Vídeo não reconhecido.' });
        if (!db.livesOcultas.includes(videoId)) db.livesOcultas.push(videoId);
        save();
        return send(req, res, 200, { ok: true, ocultas: db.livesOcultas });
      }
      const mLiveOculta = p.match(/^\/api\/admin\/lives\/ocultas\/([A-Za-z0-9_-]{11})$/);
      if (mLiveOculta && req.method === 'DELETE') {
        db.livesOcultas = db.livesOcultas.filter(x => x !== mLiveOculta[1]);
        save();
        return send(req, res, 200, { ok: true, ocultas: db.livesOcultas });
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
  buscarLivesAutomaticas().catch(() => {}); // aquece o cache de lives antigas
});
