# Rádio Bastidor Na Hora — web rádio esportiva

Web rádio esportiva: notícias diárias com foto, texto e vídeo,
vídeos do canal do YouTube (@thaleschavess) com thumbnail e player dentro
do site, aba Ao vivo com a live do canal incorporada e página do programa
**Fala Meu Atleta**. Instalável no celular como aplicativo (PWA), sem loja
de aplicativos e sem custo.

**Rádio Bastidor Na Hora**, popularmente **RBH** (marca curta no
cabeçalho e no app instalável). A rádio se apresenta sem assinatura
pessoal: nada de "por <nome>" no cabeçalho, título ou rodapé; os nomes
dos apresentadores aparecem só na página do Fala Meu Atleta. Para trocar
o nome um dia: variável `RADIO_NOME` na hospedagem
(ou a constante no topo do `server.js`) e o `<title>` em `public/index.html`.

## Como funciona

- **Vídeos**: o servidor busca os vídeos recentes do canal pelo feed RSS
  público do YouTube, sem chave de API. Shorts e vídeos longos aparecem
  juntos, com thumbnail, título e data. Tocar abre o vídeo incorporado
  dentro da rádio, com botão para assistir no YouTube. Atualiza sozinho a
  cada 10 minutos.
- **Notícias**: aba Notícias com lista e página de leitura. A publicação
  é pelo **Painel do dono** (link no rodapé), protegido por senha:
  título, resumo, foto, texto completo e link de vídeo opcional. Dá para
  editar e apagar pelo celular.
- **Ao vivo**: a aba incorpora a live do canal do YouTube. Quando a live
  começa no YouTube, ela aparece na rádio ao mesmo tempo, automaticamente.
  No painel dá para colar o link de uma live específica para destacar.
- **Fala Meu Atleta**: página do programa de entrevistas com Lucas Lardy,
  Thales Chaves e Guilherme Alves, a partir de 2027.
- **Apoie a RBH**: bloco na página inicial e versão curta no rodapé
  convidando marcas e empresas a apoiar a rádio, vincular a marca à RBH
  e aparecer na programação. O contato é pelo direct do Instagram
  (botão "Falar no direct"). Sem preço e sem promessa de audiência.

## Live na rádio e no YouTube ao mesmo tempo

Não precisa de nada especial nem pago:

1. Abre a live normalmente no YouTube, pelo celular ou pelo OBS no
   computador, do jeito que já faz.
2. A mesma live aparece incorporada na aba **Ao vivo** da rádio, ao mesmo
   tempo, para quem estiver no site.
3. Quem preferir, clica em "Abrir a live no YouTube" e assiste lá. A
   audiência conta no canal do mesmo jeito.

Transmitir para outras plataformas ao mesmo tempo (Instagram, Facebook,
Twitch) é opcional e se faz pelo OBS com plugin ou por serviços como o
Restream. Para rádio + YouTube, não é necessário: a rádio mostra a live do
YouTube incorporada.

## Publicar de graça (GitHub + Render + Upstash)

Reaproveita as contas já existentes do AvaliaDate
(GitHub `thaleschavess`, Render e Upstash). Sem cartão, sem plano pago.

1. **GitHub**: criar um repositório novo (ex.: `radio-bastidor-na-hora`) e
   subir todos os arquivos desta pasta.
2. **Upstash**: no banco Redis que já existe (ou num novo, plano Free),
   abrir a seção **REST API** e copiar a **REST URL** e o **REST TOKEN**.
   A rádio usa a chave própria `rbh:db`, então não mistura com o
   AvaliaDate, mesmo no mesmo banco.
3. **Render**: New → Web Service → conectar o repositório. Plano **Free**,
   build `npm install`, start `node server.js`. Em **Environment**,
   definir as variáveis abaixo e salvar.
4. Abrir o endereço `https://<nome>.onrender.com` que o Render gerar,
   entrar no **Painel do dono** com a senha e publicar a primeira notícia.

### Variáveis de ambiente

| Variável | Para que serve |
|---|---|
| `ADMIN_PASSWORD` | Senha do painel do dono. Sem ela, o painel fica desativado. Nunca colocar a senha no código. |
| `UPSTASH_REDIS_REST_URL` | REST URL do banco Upstash. Sem ela e o token, as notícias somem a cada atualização no Render grátis (disco temporário). |
| `UPSTASH_REDIS_REST_TOKEN` | REST TOKEN do banco Upstash. |
| `RADIO_NOME` | Nome da rádio (opcional; padrão "Rádio Bastidor Na Hora"). |

Atenção ao copiar do Upstash: usar a **REST URL** (começa com `https://`)
e o **REST TOKEN** da seção REST API, não a string de conexão `redis://`.
Foi esse o erro que fez as contas do AvaliaDate sumirem no começo.

### Limites do plano grátis

- O Render grátis dorme depois de ~15 minutos sem visita; a primeira
  abertura pode demorar até um minuto. O site mostra "Acordando a rádio…"
  enquanto isso. Um vigia chamando `/api/stats` a cada 10 minutos mantém
  o serviço acordado, igual ao AvaliaDate.
- As notícias e a configuração da live ficam no Upstash e sobrevivem a
  atualizações e reinícios. Se o Upstash estiver inacessível na subida, o
  site sobe em modo degradado e não sobrescreve o banco remoto.
- Foto de notícia é reduzida no celular e guardada no banco (teto de
  ~600 KB por foto), então não some com o disco temporário.

## Rodar local (teste)

```bash
ADMIN_PASSWORD=uma-senha-de-teste node server.js
# abrir http://localhost:3000
```

Sem as variáveis do Upstash, usa `data/db.json` local. Node 18 ou mais
novo, zero dependências.

## Estrutura

- `server.js` — servidor, API, feed de vídeos, painel e persistência.
- `public/` — interface (abas Início, Notícias, Vídeos, Ao vivo,
  Fala Meu Atleta e Painel), PWA e ícones.
- `GET /api/stats` — só contagens (`noticias`, `videos`), sem dado
  pessoal, para alerta de uso.

Para atualizar a interface depois de mexer em `public/app.js` ou
`public/style.css`, subir a versão (`?v=3`, `?v=4`…) no `index.html`, no
`manifest.webmanifest` e no cache do `public/sw.js`, para o celular pegar
a versão nova.
