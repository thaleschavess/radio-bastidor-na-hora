'use strict';
const app = document.getElementById('app');
let config = null;
let videosCache = null; // { videos, canais }
let filtroCanal = 'todos';
let noticiasCache = null;
let livesCache = null;

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const tokenPainel = () => { try { return localStorage.getItem('radio-token') || ''; } catch { return ''; } };
function guardarToken(t) { try { t ? localStorage.setItem('radio-token', t) : localStorage.removeItem('radio-token'); } catch {} }

async function api(path, opts = {}) {
  let r;
  try {
    r = await fetch(path, {
      headers: { 'Content-Type': 'application/json', ...(tokenPainel() ? { Authorization: 'Bearer ' + tokenPainel() } : {}) },
      signal: AbortSignal.timeout(30000),
      ...opts,
    });
  } catch {
    const e = new Error('A rádio está acordando… confere tua internet e tenta de novo.');
    e.temporario = true;
    throw e;
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(data.erro || 'Algo deu errado.');
    e.status = r.status;
    e.temporario = r.status >= 500 || r.status === 408 || r.status === 429;
    throw e;
  }
  return data;
}
const post = (path, body) => api(path, { method: 'POST', body: JSON.stringify(body) });

function dataFmt(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d)) return '';
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' }) +
    ' · ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}
function carregando(texto) {
  app.innerHTML = `<div class="carregando"><div class="spinner"></div><p>${esc(texto || 'Sintonizando a rádio…')}</p></div>`;
}
function erroBox(err, tentarDeNovo) {
  app.innerHTML = `<div class="erro-box"><p>${esc(err.message)}</p>
    <button class="btn" id="tentar">Tentar de novo</button></div>`;
  document.getElementById('tentar').onclick = tentarDeNovo;
}

// ---------- Apoie a RBH (marcas) ----------
function apoieHtml() {
  return `<section class="apoie">
    <h2>Apoie a RBH</h2>
    <p>A Rádio Bastidor Na Hora é uma rádio web independente de esporte, com
    notícias diárias, vídeos e transmissões ao vivo. Marcas e empresas podem
    apoiar a rádio, vincular a marca à RBH e aparecer na programação.</p>
    <p>Quer colocar sua marca aqui? Chama a gente no direct do Instagram.</p>
    <p><a class="btn" href="https://instagram.com/thaleschaves_" target="_blank" rel="noopener">Falar no direct</a></p>
  </section>`;
}

// ---------- Vídeos ----------
function videoCard(v) {
  const rota = v.liveAntiga ? 'live' : 'video';
  const quando = dataFmt(v.publicado) || v.publicadoTexto || '';
  return `<button class="video-card" data-video="${esc(v.id)}" data-rota="${rota}">
    <span class="thumb"><img src="${esc(v.thumb)}" alt="" loading="lazy">
      ${v.liveAntiga ? '<span class="tag-live">LIVE</span>' : v.short ? '<span class="tag-short">SHORT</span>' : ''}
      ${v.duracao ? `<span class="tag-duracao">${esc(v.duracao)}</span>` : ''}
      ${v.canalNome ? `<span class="tag-canal">${esc(v.canalNome)}</span>` : ''}
      <span class="play"><span>▶</span></span></span>
    <span class="v-texto"><span class="v-titulo">${esc(v.titulo)}</span>
    <span class="v-data">${v.canalNome ? esc(v.canalNome) + ' · ' : ''}${esc(quando)}</span></span>
  </button>`;
}
function ligarCardsVideo(raiz) {
  raiz.querySelectorAll('[data-video]').forEach(el => {
    el.onclick = () => { location.hash = '#' + (el.dataset.rota || 'video') + '/' + el.dataset.video; };
  });
}
async function pegarVideos() {
  if (videosCache) return videosCache;
  const { videos, canais } = await api('/api/videos');
  videosCache = { videos, canais: canais || config.canais || [] };
  return videosCache;
}
function gradeVideos(videos) {
  if (!videos.length) {
    return `<div class="vazio"><strong>Nenhum vídeo por aqui ainda</strong>
      Os vídeos dos canais da rádio e dos parceiros aparecem aqui automaticamente.
      <p><a class="btn btn-claro" href="https://www.youtube.com/${esc(config.youtubeHandle)}" target="_blank" rel="noopener">Abrir o canal no YouTube</a></p></div>`;
  }
  return `<div class="grade">${videos.map(videoCard).join('')}</div>`;
}
async function pegarLives() {
  if (livesCache) return livesCache;
  const { lives } = await api('/api/lives-antigas');
  livesCache = lives || [];
  return livesCache;
}
function filtroCanaisHtml(canais) {
  if (!canais || canais.length < 2) return '';
  const chip = (valor, rotulo) =>
    `<button class="chip ${filtroCanal === valor ? 'ativa' : ''}" data-filtro-canal="${esc(valor)}">${esc(rotulo)}</button>`;
  return `<div class="filtro-canais">${chip('todos', 'Todos')}${canais.map(c => chip(c.channelId, c.nome)).join('')}</div>`;
}

// ---------- Notícias ----------
async function pegarNoticias() {
  const { noticias } = await api('/api/noticias');
  noticiasCache = noticias;
  return noticias;
}
const seloInstagram = n => n.origem === 'instagram' ? '<span class="tag-instagram">Instagram</span>' : '';
// Curtidas guardadas no aparelho: a pessoa não curte duas vezes a mesma notícia.
function curtidasDoAparelho() {
  try { return JSON.parse(localStorage.getItem('rbh-curtidas') || '[]'); } catch { return []; }
}
function guardarCurtida(noticiaId, curtiu) {
  try {
    const lista = curtidasDoAparelho().filter(x => x !== noticiaId);
    if (curtiu) lista.push(noticiaId);
    localStorage.setItem('rbh-curtidas', JSON.stringify(lista));
  } catch {}
}
function meusComentarios() {
  try { return JSON.parse(localStorage.getItem('rbh-meus-comentarios') || '{}'); } catch { return {}; }
}
function guardarMeuComentario(comentarioId, apagarToken) {
  try {
    const mapa = meusComentarios();
    if (apagarToken) mapa[comentarioId] = apagarToken; else delete mapa[comentarioId];
    localStorage.setItem('rbh-meus-comentarios', JSON.stringify(mapa));
  } catch {}
}
function noticiaCard(n) {
  return `<a class="noticia-card" href="#noticia/${esc(n.id)}">
    ${n.foto ? `<img src="${esc(n.foto)}" alt="">` : '<span class="sem-foto">📰</span>'}
    <span><h3>${esc(n.titulo)}</h3>
    ${n.resumo ? `<p>${esc(n.resumo)}</p>` : ''}
    <span class="v-data">${seloInstagram(n)}${dataFmt(n.publicadoEm)}</span>
    <span class="contadores"><span>❤ ${n.curtidas || 0}</span><span>💬 ${n.totalComentarios || 0}</span></span></span>
  </a>`;
}
function listaNoticias(noticias, limite) {
  const lista = limite ? noticias.slice(0, limite) : noticias;
  if (!lista.length) {
    return `<div class="vazio"><strong>As notícias do dia entram aqui</strong>
      Todo dia tem notícia de esporte nesta aba: futebol brasileiro e mundial e outros esportes. Volta daqui a pouco.</div>`;
  }
  return lista.map(noticiaCard).join('');
}

// ---------- Telas ----------
async function telaInicio() {
  carregando();
  try {
    const [{ videos }, noticias] = await Promise.all([pegarVideos(), pegarNoticias()]);
    const destaque = noticias[0];
    app.innerHTML = `
      <section class="hero">
        ${destaque && destaque.foto ? `<img src="${esc(destaque.foto)}" alt="">` : ''}
        <div class="hero-texto">
          <span class="selo">${destaque ? 'NOTÍCIA DO DIA' : 'WEB RÁDIO ESPORTIVA'}</span>
          <h1>${destaque ? esc(destaque.titulo) : 'Esporte todo dia, direto dos bastidores'}</h1>
          <p>${destaque && destaque.resumo ? esc(destaque.resumo)
            : 'Notícias diárias de esporte, vídeos, lives e entrevistas com quem fez e fará história. Futebol brasileiro e mundial e outros esportes, tudo num lugar só.'}</p>
          <div class="botoes">
            ${destaque ? `<a class="btn" href="#noticia/${esc(destaque.id)}">Ler a notícia</a>` : '<a class="btn" href="#noticias">Ver notícias</a>'}
            <a class="btn btn-claro" href="#aovivo">▶ Assistir ao vivo</a>
          </div>
        </div>
      </section>
      <h2>Últimas notícias</h2>
      ${listaNoticias(noticias, 3)}
      <h2>Vídeos recentes</h2>
      ${gradeVideos(videos.slice(0, 6))}
      <p style="margin-top:18px"><a class="btn btn-claro" href="#videos">Ver todos os vídeos</a></p>
      ${apoieHtml()}`;
    ligarCardsVideo(app);
  } catch (e) { erroBox(e, telaInicio); }
}

async function telaNoticias() {
  carregando('Buscando as notícias do dia…');
  try {
    const noticias = await pegarNoticias();
    app.innerHTML = `<h1>Notícias</h1>
      <p class="sub">Esporte todo dia: futebol brasileiro e mundial e muito mais.</p>
      ${listaNoticias(noticias)}`;
  } catch (e) { erroBox(e, telaNoticias); }
}

async function telaNoticia(id) {
  carregando();
  try {
    const { noticia: n } = await api('/api/noticias/' + encodeURIComponent(id));
    app.innerHTML = `<article class="leitura">
      <a class="voltar" href="#noticias">← Voltar pras notícias</a>
      <h1>${esc(n.titulo)}</h1>
      <p class="v-data">${seloInstagram(n)}${dataFmt(n.publicadoEm)}</p>
      ${n.foto ? `<img class="foto-capa" src="${esc(n.foto)}" alt="">` : ''}
      ${n.resumo && n.origem !== 'instagram' ? `<p class="resumo">${esc(n.resumo)}</p>` : ''}
      <div class="texto">${esc(n.texto)}</div>
      ${n.origem === 'instagram' && n.linkOrigem ? `<p style="margin-top:18px"><a class="btn btn-claro" href="${esc(n.linkOrigem)}" target="_blank" rel="noopener">Ver no Instagram</a></p>` : ''}
      <div class="acoes-noticia">
        <button class="acao-btn" id="btn-curtir" aria-pressed="false"><span class="coracao">🤍</span> <span id="curtidas-total">${n.curtidas || 0}</span></button>
        <a class="acao-btn" href="#noticia/${esc(n.id)}" id="btn-ir-comentarios">💬 <span id="comentarios-total">${(n.comentarios || []).length}</span></a>
        <button class="acao-btn" id="btn-whatsapp">WhatsApp</button>
        <button class="acao-btn" id="btn-instagram">Instagram</button>
        ${navigator.share ? '<button class="acao-btn" id="btn-compartilhar">Compartilhar</button>' : ''}
      </div>
      <p class="aviso-compartilhar" id="aviso-compartilhar" hidden></p>
      ${n.videoId ? `<h2>Vídeo</h2><div class="player"><div class="quadro">
        <iframe src="https://www.youtube.com/embed/${esc(n.videoId)}" title="Vídeo da notícia"
          allow="accelerometer; autoplay; encrypted-media; picture-in-picture" allowfullscreen></iframe>
        </div></div>
        <p style="margin-top:14px"><a class="btn btn-claro" href="https://www.youtube.com/watch?v=${esc(n.videoId)}" target="_blank" rel="noopener">Assistir no YouTube</a></p>` : ''}
      <section class="comentarios" id="comentarios">
        <h2>Comentários</h2>
        <div id="lista-comentarios"></div>
        <form id="form-comentario">
          <div class="campo">
            <label for="comentario-nome">Teu nome</label>
            <input id="comentario-nome" maxlength="40" required placeholder="Como tu quer aparecer" autocomplete="name">
          </div>
          <div class="campo">
            <label for="comentario-texto">Comentário</label>
            <textarea id="comentario-texto" maxlength="500" required placeholder="O que tu achou da notícia?" style="min-height:90px"></textarea>
          </div>
          <input id="comentario-site" type="text" tabindex="-1" autocomplete="off" aria-hidden="true"
            style="position:absolute;left:-9999px;width:1px;height:1px;opacity:0">
          <div id="comentario-msg"></div>
          <button class="btn" id="btn-comentar">Comentar</button>
        </form>
      </section>
    </article>`;
    ligarInteracoesNoticia(n);
  } catch (e) {
    if (e.status === 404) {
      app.innerHTML = `<div class="vazio"><strong>Notícia não encontrada</strong>
        Ela pode ter sido apagada. <p><a class="btn btn-claro" href="#noticias">Ver as notícias</a></p></div>`;
    } else erroBox(e, () => telaNoticia(id));
  }
}

function ligarInteracoesNoticia(n) {
  const linkNoticia = location.origin + location.pathname + '#noticia/' + n.id;
  const aviso = document.getElementById('aviso-compartilhar');
  const mostrarAviso = texto => { aviso.textContent = texto; aviso.hidden = false; };
  // Curtir / descurtir
  const btnCurtir = document.getElementById('btn-curtir');
  let curtiu = curtidasDoAparelho().includes(n.id);
  const desenharCurtida = total => {
    btnCurtir.classList.toggle('curtido', curtiu);
    btnCurtir.setAttribute('aria-pressed', curtiu ? 'true' : 'false');
    btnCurtir.querySelector('.coracao').textContent = curtiu ? '❤️' : '🤍';
    document.getElementById('curtidas-total').textContent = total;
  };
  desenharCurtida(n.curtidas || 0);
  btnCurtir.onclick = async () => {
    btnCurtir.disabled = true;
    try {
      const { curtidas } = await post('/api/noticias/' + encodeURIComponent(n.id) + '/curtir',
        { acao: curtiu ? 'descurtir' : 'curtir' });
      curtiu = !curtiu;
      guardarCurtida(n.id, curtiu);
      desenharCurtida(curtidas);
    } catch (e) { mostrarAviso(e.message); }
    btnCurtir.disabled = false;
  };
  // Compartilhar
  document.getElementById('btn-whatsapp').onclick = () => {
    const texto = n.titulo + '\n' + linkNoticia;
    window.open('https://wa.me/?text=' + encodeURIComponent(texto), '_blank', 'noopener');
  };
  document.getElementById('btn-instagram').onclick = async () => {
    let copiou = false;
    try { await navigator.clipboard.writeText(linkNoticia); copiou = true; } catch {}
    if (!copiou) {
      const campo = document.createElement('textarea');
      campo.value = linkNoticia;
      document.body.appendChild(campo);
      campo.select();
      try { copiou = document.execCommand('copy'); } catch {}
      campo.remove();
    }
    mostrarAviso(copiou
      ? 'Link copiado! Cola no teu story ou direct do Instagram.'
      : 'Copia o link da notícia: ' + linkNoticia);
  };
  const btnCompartilhar = document.getElementById('btn-compartilhar');
  if (btnCompartilhar) btnCompartilhar.onclick = async () => {
    try { await navigator.share({ title: n.titulo, text: n.titulo, url: linkNoticia }); } catch {}
  };
  document.getElementById('btn-ir-comentarios').onclick = ev => {
    ev.preventDefault();
    document.getElementById('comentarios').scrollIntoView({ behavior: 'smooth' });
  };
  // Comentários
  const lista = document.getElementById('lista-comentarios');
  let comentarios = n.comentarios || [];
  const desenharComentarios = () => {
    document.getElementById('comentarios-total').textContent = comentarios.length;
    if (!comentarios.length) {
      lista.innerHTML = '<p class="sub">Nenhum comentário ainda. Seja o primeiro a opinar.</p>';
      return;
    }
    const meus = meusComentarios();
    lista.innerHTML = comentarios.map(c => `
      <div class="comentario">
        <p class="comentario-cabeca"><strong>${esc(c.nome)}</strong>
          <span class="v-data">${dataFmt(c.criadoEm)}</span>
          ${meus[c.id] ? `<button class="apagar-comentario" data-apagar-comentario="${esc(c.id)}">Apagar</button>` : ''}
        </p>
        <p class="comentario-texto">${esc(c.texto)}</p>
      </div>`).join('');
    lista.querySelectorAll('[data-apagar-comentario]').forEach(btn => {
      btn.onclick = async () => {
        if (!confirm('Apagar teu comentário?')) return;
        btn.disabled = true;
        try {
          await api('/api/noticias/' + encodeURIComponent(n.id) + '/comentarios/' +
            encodeURIComponent(btn.dataset.apagarComentario),
            { method: 'DELETE', body: JSON.stringify({ apagarToken: meusComentarios()[btn.dataset.apagarComentario] }) });
          guardarMeuComentario(btn.dataset.apagarComentario, '');
          comentarios = comentarios.filter(c => c.id !== btn.dataset.apagarComentario);
          desenharComentarios();
        } catch (e) { alert(e.message); btn.disabled = false; }
      };
    });
  };
  desenharComentarios();
  const campoNome = document.getElementById('comentario-nome');
  try { campoNome.value = localStorage.getItem('rbh-nome-comentario') || ''; } catch {}
  document.getElementById('form-comentario').onsubmit = async ev => {
    ev.preventDefault();
    const btn = document.getElementById('btn-comentar');
    const msg = document.getElementById('comentario-msg');
    btn.disabled = true; btn.textContent = 'Enviando…';
    try {
      const { comentario, apagarToken } = await post(
        '/api/noticias/' + encodeURIComponent(n.id) + '/comentarios', {
          nome: campoNome.value.trim(),
          texto: document.getElementById('comentario-texto').value.trim(),
          site: document.getElementById('comentario-site').value,
        });
      guardarMeuComentario(comentario.id, apagarToken);
      try { localStorage.setItem('rbh-nome-comentario', campoNome.value.trim()); } catch {}
      comentarios.push(comentario);
      desenharComentarios();
      document.getElementById('comentario-texto').value = '';
      msg.innerHTML = '';
    } catch (e) {
      msg.innerHTML = `<div class="msg msg-erro">${esc(e.message)}</div>`;
    }
    btn.disabled = false; btn.textContent = 'Comentar';
  };
}

async function telaVideos() {
  carregando('Buscando os vídeos dos canais…');
  try {
    const { videos, canais } = await pegarVideos();
    if (filtroCanal !== 'todos' && !canais.some(c => c.channelId === filtroCanal)) filtroCanal = 'todos';
    const nomes = canais.map(c => c.nome).join(' e ');
    app.innerHTML = `<h1>Vídeos</h1>
      <p class="sub">Vídeos ${canais.length > 1 ? 'dos canais ' + esc(nomes) : 'do canal ' + esc(config.youtubeHandle)} no YouTube, do mais novo pro mais antigo. Toca num vídeo pra assistir aqui mesmo.</p>
      ${filtroCanaisHtml(canais)}
      <div id="grade-videos"></div>`;
    const desenhar = () => {
      const lista = filtroCanal === 'todos' ? videos : videos.filter(v => v.canalId === filtroCanal);
      document.getElementById('grade-videos').innerHTML = gradeVideos(lista);
      ligarCardsVideo(app);
      app.querySelectorAll('[data-filtro-canal]').forEach(chip => {
        chip.classList.toggle('ativa', chip.dataset.filtroCanal === filtroCanal);
      });
    };
    app.querySelectorAll('[data-filtro-canal]').forEach(chip => {
      chip.onclick = () => { filtroCanal = chip.dataset.filtroCanal; desenhar(); };
    });
    desenhar();
  } catch (e) { erroBox(e, telaVideos); }
}

async function telaVideo(id, origem) {
  carregando();
  let titulo = origem === 'aovivo' ? 'Live anterior' : 'Vídeo';
  let publicado = null;
  let publicadoTexto = '';
  let canalNome = '';
  try {
    const [{ videos }, lives] = await Promise.all([
      pegarVideos().catch(() => ({ videos: [] })),
      pegarLives().catch(() => []),
    ]);
    const v = [...lives, ...videos].find(x => x.id === id);
    if (v) {
      titulo = v.titulo; publicado = v.publicado;
      publicadoTexto = v.publicadoTexto || ''; canalNome = v.canalNome || '';
    }
  } catch {}
  app.innerHTML = `
    <a class="voltar" href="${origem === 'aovivo' ? '#aovivo' : '#videos'}">← ${origem === 'aovivo' ? 'Voltar pro Ao vivo' : 'Voltar pros vídeos'}</a>
    <div class="player">
      <div class="quadro">
        <iframe src="https://www.youtube.com/embed/${esc(id)}?autoplay=1&rel=0" title="${esc(titulo)}"
          allow="accelerometer; autoplay; encrypted-media; picture-in-picture" allowfullscreen></iframe>
      </div>
      <div class="player-info">
        <h1>${esc(titulo)}</h1>
        <p class="v-data">${canalNome ? esc(canalNome) + ' · ' : '' }${esc(dataFmt(publicado) || publicadoTexto)}</p>
        <a class="btn btn-claro" href="https://www.youtube.com/watch?v=${esc(id)}" target="_blank" rel="noopener">Assistir no YouTube</a>
      </div>
    </div>`;
}

function telaAoVivo() {
  const canal = config.youtubeChannelId;
  const embed = config.liveDestaqueId
    ? `https://www.youtube.com/embed/${config.liveDestaqueId}?autoplay=1&rel=0`
    : `https://www.youtube.com/embed/live_stream?channel=${canal}&autoplay=1`;
  app.innerHTML = `
    <h1>Ao vivo</h1>
    <p class="sub">A live do canal ${esc(config.youtubeHandle)} aparece aqui, ao mesmo tempo que no YouTube.</p>
    <div class="player">
      <div class="quadro">
        <iframe src="${esc(embed)}" title="Transmissão ao vivo"
          allow="accelerometer; autoplay; encrypted-media; picture-in-picture" allowfullscreen></iframe>
      </div>
      <div class="player-info">
        <h1>${esc(config.liveTitulo || 'Transmissão ao vivo')}</h1>
        <p class="v-data">Se o player mostrar que não há transmissão, é porque a live ainda não começou.</p>
        <div class="botoes">
          <a class="btn" href="https://www.youtube.com/${esc(config.youtubeHandle)}/live" target="_blank" rel="noopener">Abrir a live no YouTube</a>
          <a class="btn btn-claro" href="#videos">Ver vídeos recentes</a>
        </div>
      </div>
    </div>
    <h2>Programação</h2>
    <div class="vazio"><strong>Sem transmissão agora?</strong>
      As lives acontecem no canal ${esc(config.youtubeHandle)} e entram aqui automaticamente quando começam.
      Em 2027 estreia o <a href="#fala-meu-atleta"><strong>Fala Meu Atleta</strong></a>, entrevistas semanais ao vivo.</div>
    <h2>Lives anteriores</h2>
    <p class="sub">As transmissões que já rolaram no canal ${esc(config.youtubeHandle)}, pra rever quando quiser.</p>
    <div id="lives-anteriores"><div class="carregando"><div class="spinner"></div><p>Buscando as lives anteriores…</p></div></div>`;
  desenharLivesAnteriores();
}

async function desenharLivesAnteriores() {
  const caixa = document.getElementById('lives-anteriores');
  if (!caixa) return;
  try {
    const lives = await pegarLives();
    if (!document.getElementById('lives-anteriores')) return;
    caixa.innerHTML = lives.length
      ? `<div class="grade">${lives.map(videoCard).join('')}</div>`
      : `<div class="vazio"><strong>Nenhuma live anterior por aqui ainda</strong>
          Quando uma transmissão terminar no canal ${esc(config.youtubeHandle)}, ela fica guardada nesta seção pra rever depois.</div>`;
    ligarCardsVideo(caixa);
  } catch (e) {
    if (!document.getElementById('lives-anteriores')) return;
    caixa.innerHTML = `<div class="erro-box"><p>${esc(e.message)}</p>
      <button class="btn" id="tentar-lives">Tentar de novo</button></div>`;
    document.getElementById('tentar-lives').onclick = () => { livesCache = null; desenharLivesAnteriores(); };
  }
}

function telaFalaMeuAtleta() {
  app.innerHTML = `
    <h1>Fala Meu Atleta</h1>
    <p class="sub">Entrevistas semanais com quem fez e fará história. A partir de 2027, ao vivo aqui na rádio e no YouTube.</p>
    <img class="programa-arte" src="/fala-meu-atleta.jpg" alt="Fala Meu Atleta — entrevistas semanais com quem fez e fará história">
    <h2>Quem apresenta</h2>
    <div class="apresentadores">
      <div class="apresentador"><strong>Lucas Lardy</strong><span>Apresenta e entrevista</span></div>
      <div class="apresentador"><strong>Thales Chaves</strong><span>Apresenta e entrevista</span></div>
      <div class="apresentador"><strong>Guilherme Alves</strong><span>Apresenta e entrevista</span></div>
    </div>
    <h2>Sobre o programa</h2>
    <p>Toda semana, uma conversa com quem fez história no esporte e com quem ainda vai fazer.
    Não é só papo de bastidor: é a trajetória, os bastidores e o que vem pela frente, contados por quem viveu.</p>
    <p>Estreia em 2027. Acompanhe pelo
      <a href="https://www.instagram.com/thaleschaves_" target="_blank" rel="noopener"><strong>Instagram</strong></a>
      e pelo <a href="https://www.youtube.com/@thaleschavess" target="_blank" rel="noopener"><strong>YouTube</strong></a>.</p>
    <div class="botoes">
      <a class="btn" href="#aovivo">▶ Ver a aba Ao vivo</a>
      <a class="btn btn-claro" href="#videos">Vídeos do canal</a>
    </div>`;
}

// ---------- Painel do dono ----------
function fotoReduzida(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const max = 1200;
      const escala = Math.min(1, max / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * escala);
      canvas.height = Math.round(img.height * escala);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/jpeg', 0.82));
    };
    img.onerror = reject;
    img.src = url;
  });
}

function telaPainelLogin(erro) {
  app.innerHTML = `
    <h1>Painel do dono</h1>
    <p class="sub">Área restrita pra publicar notícias, destacar live e cuidar dos canais parceiros.</p>
    ${!config.painelAtivo ? `<div class="msg msg-erro">Painel desativado no servidor.
      Defina a variável <strong>ADMIN_PASSWORD</strong> nas configurações da hospedagem e reinicia o serviço.</div>` : ''}
    ${erro ? `<div class="msg msg-erro">${esc(erro)}</div>` : ''}
    <form id="form-login">
      <div class="campo">
        <label for="senha">Senha do painel</label>
        <div class="senha-wrap">
          <input id="senha" name="senha" type="password" required autocomplete="current-password"
            autocapitalize="none" autocorrect="off" spellcheck="false">
          <button type="button" id="ver-senha">Mostrar</button>
        </div>
      </div>
      <button class="btn" id="btn-entrar" ${!config.painelAtivo ? 'disabled' : ''}>Entrar</button>
    </form>`;
  const input = document.getElementById('senha');
  document.getElementById('ver-senha').onclick = ev => {
    const mostrar = input.type === 'password';
    input.type = mostrar ? 'text' : 'password';
    ev.target.textContent = mostrar ? 'Ocultar' : 'Mostrar';
  };
  document.getElementById('form-login').onsubmit = async ev => {
    ev.preventDefault();
    const btn = document.getElementById('btn-entrar');
    btn.disabled = true; btn.textContent = 'Entrando…';
    try {
      const { token } = await post('/api/admin/login', { senha: input.value });
      guardarToken(token);
      telaPainel();
    } catch (e) {
      telaPainelLogin(e.message);
    }
  };
}

async function telaPainel(mensagem) {
  if (!tokenPainel()) return telaPainelLogin();
  carregando('Abrindo o painel…');
  let noticias, canaisPainel, livesPainel;
  try {
    [noticias, canaisPainel, livesPainel] = await Promise.all([
      pegarNoticias(), api('/api/admin/canais'),
      api('/api/admin/lives').catch(() => ({ lives: [], manuais: [], ocultas: [] })),
    ]);
  } catch (e) {
    if (e.status === 401) { guardarToken(''); return telaPainelLogin('Sessão expirada. Entra de novo.'); }
    return erroBox(e, () => telaPainel());
  }
  app.innerHTML = `
    <h1>Painel do dono</h1>
    <p class="sub">Publica a notícia do dia, edita o que já saiu e destaca a live.</p>
    ${mensagem ? `<div class="msg msg-ok">${esc(mensagem)}</div>` : ''}
    <div class="botoes" style="margin-bottom:22px">
      <a class="btn" href="#painel/nova">+ Nova notícia</a>
      <button class="btn btn-claro" id="btn-sair">Sair do painel</button>
    </div>
    <h2>Live em destaque</h2>
    <form id="form-live">
      <div class="campo">
        <label for="live-url">Link ou ID da live (opcional)</label>
        <input id="live-url" placeholder="Cola o link da live do YouTube"
          value="${config.liveDestaqueId ? 'https://www.youtube.com/watch?v=' + esc(config.liveDestaqueId) : ''}"
          autocapitalize="none" autocorrect="off" spellcheck="false">
        <p class="dica">Sem link aqui, a aba Ao vivo mostra automaticamente a live do canal quando ela começa.
        Com link, ela destaca essa transmissão específica. Apaga o campo e salva pra voltar ao automático.</p>
      </div>
      <div class="campo">
        <label for="live-titulo">Título da transmissão (opcional)</label>
        <input id="live-titulo" value="${esc(config.liveTitulo || '')}" placeholder="Ex.: Pré-jogo ao vivo">
      </div>
      <button class="btn btn-claro" id="btn-live">Salvar live</button>
    </form>
    <h2>Canais parceiros</h2>
    <p class="sub">Os vídeos desses canais entram na aba Vídeos junto com os do canal principal, com o nome do canal em cada vídeo.</p>
    <div class="painel-item">
      <span><strong>${esc(canaisPainel.principal.nome)}</strong> <span class="tag-principal">CANAL PRINCIPAL</span><br>
      <span class="v-data">É o canal da live da aba Ao vivo. Não pode ser removido.</span></span>
    </div>
    ${canaisPainel.parceiros.map(c => `
      <div class="painel-item">
        <span><strong>${esc(c.nome)}</strong>${c.handle ? ' <span class="v-data">' + esc(c.handle) + '</span>' : ''}<br>
        <span class="v-data">Canal parceiro</span></span>
        <span class="botoes">
          <button class="btn btn-perigo" data-remover-canal="${esc(c.channelId)}">Remover</button>
        </span>
      </div>`).join('')}
    <form id="form-canal">
      <div class="campo">
        <label for="canal-entrada">Adicionar canal parceiro</label>
        <input id="canal-entrada" placeholder="Cola o link do canal, o @handle ou o ID (UC...)"
          autocapitalize="none" autocorrect="off" spellcheck="false">
        <p class="dica">Ex.: youtube.com/@canaldoalves, @canaldoalves ou o ID do canal. É assim que um parceiro entra na rádio, sem mexer em código.</p>
      </div>
      <div class="campo">
        <label for="canal-nome">Nome pra mostrar nos vídeos (opcional)</label>
        <input id="canal-nome" maxlength="80" placeholder="Ex.: Canal do Alves">
      </div>
      <button class="btn btn-claro" id="btn-canal">Adicionar canal</button>
    </form>
    <h2>Lives anteriores</h2>
    <p class="sub">As lives antigas do canal ${esc(config.youtubeHandle)} entram sozinhas na aba Ao vivo.
    Aqui dá pra marcar uma live pelo link, tirar uma marcada e esconder uma automática.</p>
    <form id="form-live-antiga">
      <div class="campo">
        <label for="live-antiga-entrada">Marcar live antiga pelo link</label>
        <input id="live-antiga-entrada" placeholder="Cola o link da live do YouTube"
          autocapitalize="none" autocorrect="off" spellcheck="false">
        <p class="dica">Use se alguma transmissão antiga não aparecer sozinha na aba Ao vivo.</p>
      </div>
      <button class="btn btn-claro" id="btn-live-antiga">Marcar live</button>
    </form>
    ${livesPainel.manuais.map(l => `
      <div class="painel-item">
        <span><strong>${esc(l.titulo)}</strong><br>
        <span class="v-data">Live marcada manualmente</span></span>
        <span class="botoes">
          <button class="btn btn-perigo" data-remover-live="${esc(l.id)}">Tirar</button>
        </span>
      </div>`).join('')}
    ${livesPainel.lives.filter(l => l.origem === 'automatica').map(l => `
      <div class="painel-item">
        <span><strong>${esc(l.titulo)}</strong><br>
        <span class="v-data">${esc(l.publicadoTexto || 'Live anterior')}${l.duracao ? ' · ' + esc(l.duracao) : ''}</span></span>
        <span class="botoes">
          <button class="btn btn-claro" data-ocultar-live="${esc(l.id)}">Esconder</button>
        </span>
      </div>`).join('')}
    ${livesPainel.ocultas.length ? `<p class="sub">Lives escondidas: ${livesPainel.ocultas.length}.
      <button class="btn btn-claro" id="btn-mostrar-lives">Mostrar todas de novo</button></p>` : ''}
    <h2>Instagram automático</h2>
    <p class="sub">${config.instagramAutomatico
      ? 'Ativado: os posts novos do Instagram sobem sozinhos pra aba Notícias, com selo Instagram. Dá pra editar ou apagar aqui, igual notícia manual.'
      : 'Desativado no servidor. Defina a variável INGEST_TOKEN na hospedagem pra os posts do Instagram subirem sozinhos pra aba Notícias.'}</p>
    <h2>Notícias publicadas (${noticias.length})</h2>
    ${noticias.length ? noticias.map(n => `
      <div class="painel-item">
        <span><strong>${esc(n.titulo)}</strong><br><span class="v-data">${seloInstagram(n)}${dataFmt(n.publicadoEm)}</span></span>
        <span class="botoes">
          <a class="btn btn-claro" href="#painel/editar/${esc(n.id)}">Editar</a>
          <button class="btn btn-perigo" data-apagar="${esc(n.id)}">Apagar</button>
        </span>
      </div>`).join('')
    : '<div class="vazio"><strong>Nenhuma notícia ainda</strong>Toca em “Nova notícia” pra publicar a primeira.</div>'}`;
  document.getElementById('btn-sair').onclick = async () => {
    try { await post('/api/admin/logout', {}); } catch {}
    guardarToken('');
    telaPainelLogin();
  };
  document.getElementById('form-live').onsubmit = async ev => {
    ev.preventDefault();
    const btn = document.getElementById('btn-live');
    btn.disabled = true; btn.textContent = 'Salvando…';
    try {
      const { config: nova } = await api('/api/admin/config', {
        method: 'PUT',
        body: JSON.stringify({
          liveUrl: document.getElementById('live-url').value.trim(),
          liveTitulo: document.getElementById('live-titulo').value.trim(),
        }),
      });
      config.liveDestaqueId = nova.liveDestaqueId;
      config.liveTitulo = nova.liveTitulo;
      telaPainel('Live salva. Já aparece na aba Ao vivo.');
    } catch (e) {
      if (e.status === 401) { guardarToken(''); return telaPainelLogin('Sessão expirada. Entra de novo.'); }
      btn.disabled = false; btn.textContent = 'Salvar live';
      alert(e.message);
    }
  };
  document.getElementById('form-canal').onsubmit = async ev => {
    ev.preventDefault();
    const btn = document.getElementById('btn-canal');
    btn.disabled = true; btn.textContent = 'Procurando o canal…';
    try {
      const { canal } = await post('/api/admin/canais', {
        entrada: document.getElementById('canal-entrada').value.trim(),
        nome: document.getElementById('canal-nome').value.trim(),
      });
      videosCache = null;
      telaPainel('Canal ' + canal.nome + ' adicionado. Os vídeos dele já entram na aba Vídeos.');
    } catch (e) {
      if (e.status === 401) { guardarToken(''); return telaPainelLogin('Sessão expirada. Entra de novo.'); }
      btn.disabled = false; btn.textContent = 'Adicionar canal';
      alert(e.message);
    }
  };
  app.querySelectorAll('[data-remover-canal]').forEach(btn => {
    btn.onclick = async () => {
      if (!confirm('Remover esse canal parceiro? Os vídeos dele saem da aba Vídeos.')) return;
      btn.disabled = true;
      try {
        await api('/api/admin/canais/' + encodeURIComponent(btn.dataset.removerCanal), { method: 'DELETE' });
        videosCache = null;
        telaPainel('Canal parceiro removido.');
      } catch (e) {
        if (e.status === 401) { guardarToken(''); return telaPainelLogin('Sessão expirada. Entra de novo.'); }
        btn.disabled = false;
        alert(e.message);
      }
    };
  });
  document.getElementById('form-live-antiga').onsubmit = async ev => {
    ev.preventDefault();
    const btn = document.getElementById('btn-live-antiga');
    btn.disabled = true; btn.textContent = 'Marcando…';
    try {
      const { live } = await post('/api/admin/lives', {
        entrada: document.getElementById('live-antiga-entrada').value.trim(),
      });
      livesCache = null;
      telaPainel('Live "' + live.titulo + '" marcada. Já aparece na aba Ao vivo.');
    } catch (e) {
      if (e.status === 401) { guardarToken(''); return telaPainelLogin('Sessão expirada. Entra de novo.'); }
      btn.disabled = false; btn.textContent = 'Marcar live';
      alert(e.message);
    }
  };
  app.querySelectorAll('[data-remover-live]').forEach(btn => {
    btn.onclick = async () => {
      btn.disabled = true;
      try {
        await api('/api/admin/lives/' + encodeURIComponent(btn.dataset.removerLive), { method: 'DELETE' });
        livesCache = null;
        telaPainel('Live manual tirada da aba Ao vivo.');
      } catch (e) {
        if (e.status === 401) { guardarToken(''); return telaPainelLogin('Sessão expirada. Entra de novo.'); }
        btn.disabled = false;
        alert(e.message);
      }
    };
  });
  app.querySelectorAll('[data-ocultar-live]').forEach(btn => {
    btn.onclick = async () => {
      btn.disabled = true;
      try {
        await post('/api/admin/lives/ocultar', { videoId: btn.dataset.ocultarLive });
        livesCache = null;
        telaPainel('Live escondida da aba Ao vivo.');
      } catch (e) {
        if (e.status === 401) { guardarToken(''); return telaPainelLogin('Sessão expirada. Entra de novo.'); }
        btn.disabled = false;
        alert(e.message);
      }
    };
  });
  const btnMostrarLives = document.getElementById('btn-mostrar-lives');
  if (btnMostrarLives) btnMostrarLives.onclick = async () => {
    btnMostrarLives.disabled = true;
    try {
      for (const videoId of livesPainel.ocultas) {
        await api('/api/admin/lives/ocultas/' + encodeURIComponent(videoId), { method: 'DELETE' });
      }
      livesCache = null;
      telaPainel('Lives escondidas voltaram pra aba Ao vivo.');
    } catch (e) {
      if (e.status === 401) { guardarToken(''); return telaPainelLogin('Sessão expirada. Entra de novo.'); }
      btnMostrarLives.disabled = false;
      alert(e.message);
    }
  };
  app.querySelectorAll('[data-apagar]').forEach(btn => {
    btn.onclick = async () => {
      if (!confirm('Apagar essa notícia de vez?')) return;
      btn.disabled = true;
      try {
        await api('/api/admin/noticias/' + encodeURIComponent(btn.dataset.apagar), { method: 'DELETE' });
        noticiasCache = null;
        telaPainel('Notícia apagada.');
      } catch (e) {
        if (e.status === 401) { guardarToken(''); return telaPainelLogin('Sessão expirada. Entra de novo.'); }
        btn.disabled = false;
        alert(e.message);
      }
    };
  });
}

async function telaPainelNoticia(idEditar) {
  if (!tokenPainel()) return telaPainelLogin();
  let noticia = null;
  if (idEditar) {
    carregando();
    try {
      noticia = (await api('/api/noticias/' + encodeURIComponent(idEditar))).noticia;
    } catch (e) { return erroBox(e, () => telaPainelNoticia(idEditar)); }
  }
  app.innerHTML = `
    <a class="voltar" href="#painel">← Voltar pro painel</a>
    <h1>${idEditar ? 'Editar notícia' : 'Nova notícia'}</h1>
    <div id="msg"></div>
    <form id="form-noticia">
      <div class="campo">
        <label for="titulo">Título</label>
        <input id="titulo" required maxlength="160" value="${noticia ? esc(noticia.titulo) : ''}"
          placeholder="Ex.: Clube anuncia reforço para 2027">
      </div>
      <div class="campo">
        <label for="resumo">Resumo (aparece na lista)</label>
        <textarea id="resumo" maxlength="400" style="min-height:80px"
          placeholder="Uma ou duas frases chamando pra leitura">${noticia ? esc(noticia.resumo) : ''}</textarea>
      </div>
      <div class="campo">
        <label for="foto">Foto da notícia ${idEditar ? '(só troca se escolher outra)' : '(opcional)'}</label>
        ${noticia && noticia.foto ? `<img src="${esc(noticia.foto)}" alt="" style="border-radius:12px;margin-bottom:10px;max-height:220px;object-fit:cover;width:100%">` : ''}
        <input id="foto" type="file" accept="image/*">
      </div>
      <div class="campo">
        <label for="texto">Texto completo</label>
        <textarea id="texto" required placeholder="Escreve a notícia aqui. Quebra de linha vira parágrafo.">${noticia ? esc(noticia.texto) : ''}</textarea>
      </div>
      <div class="campo">
        <label for="video">Vídeo do YouTube (opcional)</label>
        <input id="video" placeholder="Cola o link do vídeo"
          value="${noticia && noticia.videoId ? 'https://www.youtube.com/watch?v=' + esc(noticia.videoId) : ''}"
          autocapitalize="none" autocorrect="off" spellcheck="false">
      </div>
      <button class="btn" id="btn-publicar">${idEditar ? 'Salvar alterações' : 'Publicar notícia'}</button>
    </form>`;
  document.getElementById('form-noticia').onsubmit = async ev => {
    ev.preventDefault();
    const btn = document.getElementById('btn-publicar');
    btn.disabled = true; btn.textContent = 'Publicando…';
    try {
      const fotoFile = document.getElementById('foto').files[0];
      const corpo = {
        titulo: document.getElementById('titulo').value.trim(),
        resumo: document.getElementById('resumo').value.trim(),
        texto: document.getElementById('texto').value.trim(),
        videoUrl: document.getElementById('video').value.trim(),
      };
      if (fotoFile && fotoFile.size) corpo.fotoDataUrl = await fotoReduzida(fotoFile);
      else if (!idEditar) corpo.fotoDataUrl = null;
      if (idEditar) {
        await api('/api/admin/noticias/' + encodeURIComponent(idEditar), { method: 'PUT', body: JSON.stringify(corpo) });
      } else {
        await post('/api/admin/noticias', corpo);
      }
      noticiasCache = null;
      location.hash = '#painel';
      telaPainel(idEditar ? 'Notícia atualizada.' : 'Notícia publicada. Já está na aba Notícias.');
    } catch (e) {
      if (e.status === 401) { guardarToken(''); return telaPainelLogin('Sessão expirada. Entra de novo.'); }
      btn.disabled = false;
      btn.textContent = idEditar ? 'Salvar alterações' : 'Publicar notícia';
      document.getElementById('msg').innerHTML = `<div class="msg msg-erro">${esc(e.message)}</div>`;
      window.scrollTo(0, 0);
    }
  };
}

// ---------- Roteamento ----------
function marcarAba(aba) {
  document.querySelectorAll('#abas a').forEach(a => a.classList.toggle('ativa', a.dataset.aba === aba));
}
function rotear() {
  const hash = (location.hash || '#inicio').slice(1);
  const [rota, param] = hash.split('/');
  window.scrollTo(0, 0);
  if (rota === 'noticias') { marcarAba('noticias'); telaNoticias(); }
  else if (rota === 'noticia' && param) { marcarAba('noticias'); telaNoticia(param); }
  else if (rota === 'videos') { marcarAba('videos'); telaVideos(); }
  else if (rota === 'video' && param) { marcarAba('videos'); telaVideo(param); }
  else if (rota === 'aovivo') { marcarAba('aovivo'); telaAoVivo(); }
  else if (rota === 'live' && param) { marcarAba('aovivo'); telaVideo(param, 'aovivo'); }
  else if (rota === 'fala-meu-atleta') { marcarAba('fala-meu-atleta'); telaFalaMeuAtleta(); }
  else if (rota === 'painel' && param === 'nova') { marcarAba(''); telaPainelNoticia(null); }
  else if (rota === 'painel' && param === 'editar') { marcarAba(''); telaPainelNoticia(hash.split('/')[2]); }
  else if (rota === 'painel') { marcarAba(''); telaPainel(); }
  else { marcarAba('inicio'); telaInicio(); }
}

// ---------- Instalar (PWA) ----------
let promptInstalar = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); promptInstalar = e; mostrarInstalar(); });
function mostrarInstalar() {
  try { if (localStorage.getItem('radio-instalar-dispensado')) return; } catch {}
  if (window.matchMedia('(display-mode: standalone)').matches) return;
  const box = document.getElementById('instalar');
  const iphone = /iphone|ipad/i.test(navigator.userAgent);
  if (!promptInstalar && !iphone) return;
  box.hidden = false;
  box.innerHTML = `<p><strong>Instala a rádio no celular</strong><br>
    ${iphone ? 'Toca em Compartilhar e depois em “Adicionar à Tela de Início”.' : 'Acesso rápido, igual aplicativo.'}</p>
    <span class="botoes">
      ${promptInstalar ? '<button class="btn" id="btn-instalar">Instalar app</button>' : ''}
      <button class="btn btn-claro" id="btn-dispensar">Agora não</button>
    </span>`;
  const dispensar = () => { box.hidden = true; try { localStorage.setItem('radio-instalar-dispensado', '1'); } catch {} };
  document.getElementById('btn-dispensar').onclick = dispensar;
  const bi = document.getElementById('btn-instalar');
  if (bi) bi.onclick = async () => { promptInstalar.prompt(); await promptInstalar.userChoice; dispensar(); };
}

// ---------- Início ----------
async function iniciar() {
  for (let tentativa = 1; tentativa <= 5; tentativa++) {
    try {
      config = await api('/api/config');
      break;
    } catch (e) {
      if (tentativa === 5) {
        config = {
          radioNome: 'Rádio Bastidor Na Hora', youtubeChannelId: 'UChDWlBIHcpGrfrQOIevzC6g',
          youtubeHandle: '@thaleschavess', instagramHandle: '@thaleschaves_',
          liveDestaqueId: null, liveTitulo: '', painelAtivo: false,
        };
        break;
      }
      carregando('Acordando a rádio… pode demorar um pouquinho na primeira vez.');
      await new Promise(r => setTimeout(r, tentativa * 2500));
    }
  }
  document.getElementById('radio-nome').textContent = config.radioNome;
  document.getElementById('rodape-nome').textContent = config.radioNome;
  document.title = config.radioNome + ' — esporte todo dia';
  window.addEventListener('hashchange', rotear);
  rotear();
  mostrarInstalar();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
}
iniciar();
