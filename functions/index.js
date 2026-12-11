// =============================================================
// Cloud Functions do Gente Cultura.
//
// SendGrid está em ./sendgrid.js (enviarEmail). O disparo por e-mail fica
// DESLIGADO até alguém ligar no painel: o doc config/email guarda o
// interruptor geral (ativo) e os interruptores por tipo de aviso (tipos).
// Enquanto ativo != true, nenhuma função manda e-mail.
//
// Fluxo: quando uma notificação é criada (coleção `notificacoes`, a mesma
// do sino), a função resolve o destinatário (campo `alvo`) em e-mails reais
// e envia. O recorte de quem recebe é o mesmo do sino.
//
// Função de teste (só admin logado): testeEmail({ para: '...' }).
//
// Canal separado: emailDoMural também usa o SendGrid (mesma chave), mas com a
// sua própria trava (config/mural_email) e seu próprio recorte: quando um aviso
// do "Gente Informa" é publicado, manda para todos os colaboradores ativos.
// Não depende do config/email acima.
// =============================================================
const { onCall, HttpsError } = require('firebase-functions/v2/https')
const { onDocumentCreated, onDocumentWritten } = require('firebase-functions/v2/firestore')
const { onSchedule } = require('firebase-functions/v2/scheduler')
const { setGlobalOptions } = require('firebase-functions/v2')
const { logger } = require('firebase-functions')
const admin = require('firebase-admin')
const { SENDGRID_API_KEY, enviarEmail } = require('./sendgrid')

admin.initializeApp()
const dbA = admin.firestore()

setGlobalOptions({ region: 'southamerica-east1' })

// Endereço público do portal (para os links dentro do e-mail).
const SITE = 'https://genteescuta.web.app'
// Mesmo valor de lib/reembolso.ts (gestor que abrange todos os centros).
const TODOS_CENTROS = 'Todos os centros de custo'

// -------------------------------------------------------------
// Configuração central das notificações (config/email). Sem o doc, o envio
// geral fica DESLIGADO (ativo=false) e cada item cai no seu padrão quando
// ligado. Reembolso (gestor/master/financeiro + colaborador), Mural e Clima
// saem todos daqui; o interruptor geral `ativo` desliga tudo.
// -------------------------------------------------------------
function horaOk(v, padrao) {
  const n = Math.floor(Number(v))
  return Number.isFinite(n) && n >= 0 && n <= 23 ? n : padrao
}
function horasOk(v, padrao) {
  if (!Array.isArray(v)) return padrao.slice()
  const limpas = Array.from(new Set(v.map((h) => Math.floor(Number(h))).filter((h) => Number.isFinite(h) && h >= 0 && h <= 23)))
  limpas.sort((a, b) => a - b)
  return limpas.length ? limpas.slice(0, 3) : padrao.slice()
}

async function lerConfigEmail() {
  const PAD = {
    ativo: false,
    reembolso: {
      gestor: { on: true, hora: 10 },
      master: { on: true, hora: 10 },
      financeiro: { on: true, horas: [10, 15] },
      colaborador: { recusado: true, pago: true },
    },
    mural: { on: true },
    clima: { on: true },
    manifestacoes: { on: true },
    assedio: { on: true },
  }
  try {
    const snap = await dbA.doc('config/email').get()
    const d = snap.exists ? (snap.data() || {}) : {}
    const r = (d.reembolso && typeof d.reembolso === 'object') ? d.reembolso : {}
    const g = r.gestor || {}, m = r.master || {}, f = r.financeiro || {}, c = r.colaborador || {}
    const muralOn = (d.mural && typeof d.mural === 'object') ? d.mural.on : d.mural
    const climaOn = (d.clima && typeof d.clima === 'object') ? d.clima.on : d.clima
    const manifOn = (d.manifestacoes && typeof d.manifestacoes === 'object') ? d.manifestacoes.on : d.manifestacoes
    const assedioOn = (d.assedio && typeof d.assedio === 'object') ? d.assedio.on : d.assedio
    return {
      ativo: d.ativo === true,
      reembolso: {
        gestor: { on: g.on !== false, hora: horaOk(g.hora, 10) },
        master: { on: m.on !== false, hora: horaOk(m.hora, 10) },
        financeiro: { on: f.on !== false, horas: horasOk(f.horas, [10, 15]) },
        colaborador: { recusado: c.recusado !== false, pago: c.pago !== false },
      },
      mural: { on: muralOn !== false },
      clima: { on: climaOn !== false },
      manifestacoes: { on: manifOn !== false },
      assedio: { on: assedioOn !== false },
    }
  } catch (e) {
    logger.error('config/email ilegível', e)
    return PAD
  }
}

// Hora atual (0 a 23) no fuso de São Paulo, para os resumos agendados.
function horaSP() {
  try {
    const s = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hour12: false }).format(new Date())
    const h = parseInt(s, 10)
    return Number.isFinite(h) ? (h % 24) : -1
  } catch (e) {
    logger.error('horaSP falhou', e)
    return -1
  }
}

// -------------------------------------------------------------
// Resolve o campo `alvo` da notificação em uma lista de e-mails.
//   u:<uid>     -> o colaborador dono do pedido
//   g:<centro>  -> gestores daquele centro (ou de "todos os centros")
//   f           -> financeiro
//   m           -> master (admins + funcionários com papel master)
// Só entram contas ativas e com e-mail.
// -------------------------------------------------------------
function emailDe(data) {
  const e = data && typeof data.email === 'string' ? data.email.trim() : ''
  const ativo = !data || data.ativo !== false
  return e && ativo ? e.toLowerCase() : null
}

async function porPapel(papel) {
  const snap = await dbA.collection('funcionarios').where('papeis', 'array-contains', papel).get()
  const out = []
  snap.forEach((doc) => { const e = emailDe(doc.data()); if (e) out.push({ email: e, data: doc.data() }) })
  return out
}

async function resolverEmails(alvo) {
  const alvoStr = String(alvo || '')
  const set = new Set()

  if (alvoStr.startsWith('u:')) {
    const uid = alvoStr.slice(2)
    const doc = await dbA.doc(`funcionarios/${uid}`).get()
    if (doc.exists) { const e = emailDe(doc.data()); if (e) set.add(e) }
  } else if (alvoStr === 'f') {
    for (const r of await porPapel('financeiro')) set.add(r.email)
  } else if (alvoStr === 'm') {
    for (const r of await porPapel('master')) set.add(r.email)
    // Admins (conta de administração) também recebem o que é do master.
    const adm = await dbA.collection('admins').get()
    adm.forEach((doc) => { const e = emailDe(doc.data()); if (e) set.add(e) })
  } else if (alvoStr.startsWith('g:')) {
    const centro = alvoStr.slice(2)
    for (const r of await porPapel('gestor')) {
      const c = (r.data.centro_custo || '').trim()
      if (c === centro || c === TODOS_CENTROS) set.add(r.email)
    }
  }
  return Array.from(set)
}

// -------------------------------------------------------------
// Monta o corpo do e-mail a partir da notificação.
// -------------------------------------------------------------
function escapar(s) {
  return String(s || '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ))
}

function montarHtml(n) {
  const titulo = escapar(n.titulo || 'Aviso do portal Gente Cultura')
  const texto = escapar(n.texto || '')
  const href = SITE + (String(n.link || '/').startsWith('/') ? n.link : '/' + (n.link || ''))
  return `<!doctype html><html lang="pt-BR"><body style="margin:0;background:#f4f5f7;padding:24px;font-family:Arial,Helvetica,sans-serif;color:#1a1714">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #e7e8ec">
      <tr><td style="background:#002443;padding:18px 24px;color:#ffffff;font-size:15px;font-weight:bold">Gente e Cultura</td></tr>
      <tr><td style="padding:24px">
        <h1 style="margin:0 0 10px;font-size:18px;color:#002443">${titulo}</h1>
        <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#44474d">${texto}</p>
        <a href="${href}" style="display:inline-block;background:#1a4895;color:#ffffff;text-decoration:none;font-size:14px;font-weight:bold;padding:11px 20px;border-radius:9px">Abrir no portal</a>
      </td></tr>
      <tr><td style="padding:16px 24px;border-top:1px solid #eef0f3;font-size:12px;color:#8a8d93">
        Você recebeu este aviso porque participa do portal Gente Cultura da Soulan. Para acompanhar, acesse ${SITE}.
      </td></tr>
    </table>
  </td></tr></table>
</body></html>`
}

// -------------------------------------------------------------
// Gatilho: nova notificação -> e-mail (quando ligado no painel).
// Best-effort: nunca derruba nada; marca o doc com o resultado.
// -------------------------------------------------------------
exports.emailDaNotificacao = onDocumentCreated(
  { document: 'notificacoes/{id}', secrets: [SENDGRID_API_KEY] },
  async (event) => {
    const snap = event.data
    if (!snap) return
    const n = snap.data() || {}
    const alvo = String(n.alvo || '')

    // Reembolso usa RESUMOS agendados para gestor, master e financeiro: o
    // e-mail por evento desses tres fica desligado (vira resumo diario).
    if (alvo.startsWith('g:') || alvo === 'm' || alvo === 'f') {
      logger.info(`alvo ${alvo}: e-mail por evento desligado (usa resumo agendado)`)
      return
    }
    // Colaborador recebe e-mail por evento final: recusa (que pede reajuste) e
    // pagamento (pago ou agendado). Cada um tem o seu liga/desliga na central.
    const cfg = await lerConfigEmail()
    if (!cfg.ativo) { logger.info('e-mail desligado; nada enviado'); return }
    const col = cfg.reembolso.colaborador
    const ehRecusa = n.tipo === 'reembolso_recusado'
    const ehPagamento = n.tipo === 'reembolso_pago' || n.tipo === 'reembolso_agendado'
    const liberado = (ehRecusa && col.recusado) || (ehPagamento && col.pago)
    if (!liberado) {
      logger.info(`colaborador: evento sem e-mail (tipo=${n.tipo})`)
      return
    }

    let destinatarios = []
    try {
      destinatarios = await resolverEmails(n.alvo)
    } catch (e) {
      logger.error('falha ao resolver destinatários', e)
    }
    if (destinatarios.length === 0) {
      await snap.ref.set({ email_status: 'sem_destinatario', email_em: new Date().toISOString() }, { merge: true }).catch(() => {})
      return
    }

    const html = montarHtml(n)
    const resultados = await Promise.allSettled(
      destinatarios.map((para) => enviarEmail({ para, assunto: n.titulo || 'Aviso do portal Gente Cultura', html })),
    )
    const enviados = resultados.filter((r) => r.status === 'fulfilled').length
    const falhas = resultados.length - enviados
    if (falhas) logger.warn(`e-mail: ${enviados} enviados, ${falhas} falharam (tipo=${n.tipo})`)

    await snap.ref.set({
      email_status: falhas ? 'parcial' : 'enviado',
      email_enviados: enviados,
      email_falhas: falhas,
      email_em: new Date().toISOString(),
    }, { merge: true }).catch(() => {})
  },
)

// =============================================================
// Mural (Gente Informa) -> e-mail para todos os colaboradores ativos.
//
// Envia pelo SendGrid (mesma chave do sino). Dispara UMA vez, quando um aviso
// do "Gente Informa" passa a PUBLICADO (nasce publicado ou um rascunho e
// publicado). Nunca reenvia: edicao, repost, reacao ou publicacao antiga nao
// geram novo e-mail. Reconhecimentos (elogios) NAO entram aqui. Cada pessoa
// recebe o seu proprio e-mail (ninguem ve o endereco do outro).
// =============================================================

// O aviso do mural agora sai da central config/email: precisa do interruptor
// geral ligado E do item Mural ligado.
async function muralEmailLigado() {
  const cfg = await lerConfigEmail()
  return cfg.ativo && cfg.mural.on
}

// E-mails de todos os colaboradores ATIVOS com e-mail (cadastro = funcionarios).
async function emailsColaboradoresAtivos() {
  const snap = await dbA.collection('funcionarios').get()
  const set = new Set()
  snap.forEach((doc) => { const e = emailDe(doc.data()); if (e) set.add(e) })
  return Array.from(set)
}

// Destinatarios de Gente e Cultura: a caixa oficial (conta semente) e todo
// funcionario/admin ativo com o papel 'gente_cultura'. Usado nos avisos de
// manifestacao e do Protocolo de Assedio.
const EMAIL_GENTE_CULTURA = 'gentecultura@soulan.com.br'
async function emailsGenteCultura() {
  const set = new Set([EMAIL_GENTE_CULTURA])
  try {
    for (const r of await porPapel('gente_cultura')) set.add(r.email)
  } catch (e) { logger.error('porPapel(gente_cultura) falhou', e) }
  try {
    const adm = await dbA.collection('admins').get()
    adm.forEach((doc) => {
      const data = doc.data() || {}
      const papeis = Array.isArray(data.papeis) ? data.papeis : []
      const e = emailDe(data)
      if (e && papeis.includes('gente_cultura')) set.add(e)
    })
  } catch (e) { logger.error('admins ilegível (gente_cultura)', e) }
  return Array.from(set)
}

// Cartao simples de aviso para a equipe (rotulo em destaque + titulo + texto).
function montarHtmlGC(rotulo, titulo, texto, href, cta) {
  const t = escapar(titulo)
  const x = escapar(texto)
  const r = escapar(rotulo)
  const c = escapar(cta || 'Abrir no portal')
  return `<!doctype html><html lang="pt-BR"><body style="margin:0;background:#f4f5f7;padding:24px;font-family:Arial,Helvetica,sans-serif;color:#1a1714">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #e7e8ec">
      <tr><td style="background:#002443;padding:18px 24px;color:#ffffff;font-size:15px;font-weight:bold">Gente e Cultura</td></tr>
      <tr><td style="padding:24px">
        <p style="margin:0 0 6px;font-size:12px;letter-spacing:.04em;text-transform:uppercase;color:#1a4895;font-weight:bold">${r}</p>
        <h1 style="margin:0 0 10px;font-size:18px;color:#002443">${t}</h1>
        <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#44474d">${x}</p>
        <a href="${href}" style="display:inline-block;background:#1a4895;color:#ffffff;text-decoration:none;font-size:14px;font-weight:bold;padding:11px 20px;border-radius:9px">${c}</a>
      </td></tr>
      <tr><td style="padding:16px 24px;border-top:1px solid #eef0f3;font-size:12px;color:#8a8d93">
        Aviso interno da equipe de Gente e Cultura. O conteúdo completo fica no portal, por segurança. Acesse ${SITE}.
      </td></tr>
    </table>
  </td></tr></table>
</body></html>`
}

// Envia um aviso para a equipe de Gente e Cultura (um e-mail por pessoa).
async function avisarGenteCultura({ rotulo, titulo, texto, href, cta, assunto }) {
  let destinatarios = []
  try { destinatarios = await emailsGenteCultura() } catch (e) { logger.error('emailsGenteCultura falhou', e) }
  if (destinatarios.length === 0) { logger.info('aviso G&C: sem destinatário'); return { enviados: 0, falhas: 0 } }
  const html = montarHtmlGC(rotulo, titulo, texto, href, cta)
  const resultados = await Promise.allSettled(
    destinatarios.map((para) => enviarEmail({ para, assunto: assunto || titulo, html, texto: `${titulo}\n\n${texto}\n\n${href}` })),
  )
  const enviados = resultados.filter((x) => x.status === 'fulfilled').length
  const falhas = resultados.length - enviados
  if (falhas) logger.warn(`aviso G&C "${titulo}": ${enviados} enviados, ${falhas} falharam`)
  return { enviados, falhas }
}

// Rotulo amigavel do tipo de manifestacao (para o aviso; sem expor conteudo).
const TIPO_MANIF_LABEL = {
  reclamacao: 'Reclamação',
  sugestao: 'Sugestão',
  ideia: 'Ideia',
  melhoria: 'Melhoria',
  duvida: 'Dúvida',
  denuncia: 'Denúncia',
  elogio: 'Elogio',
  reconhecimento: 'Reconhecimento',
  contribuicao: 'Contribuição',
}
function rotuloTipoManif(t) {
  return TIPO_MANIF_LABEL[String(t || '').toLowerCase()] || 'Manifestação'
}

// Resumo em texto puro do corpo (rico) do aviso, sem HTML e com teto de tamanho.
function resumoDoCorpo(html, max) {
  const teto = max || 240
  const txt = String(html || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
  if (txt.length <= teto) return txt
  return txt.slice(0, teto).replace(/\s+\S*$/, '') + '…'
}

function montarHtmlMural(titulo, resumo) {
  const t = escapar(titulo)
  const r = escapar(resumo)
  const href = SITE + '/mural'
  return `<!doctype html><html lang="pt-BR"><body style="margin:0;background:#f4f5f7;padding:24px;font-family:Arial,Helvetica,sans-serif;color:#1a1714">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #e7e8ec">
      <tr><td style="background:#002443;padding:18px 24px;color:#ffffff;font-size:15px;font-weight:bold">Gente e Cultura</td></tr>
      <tr><td style="padding:24px">
        <p style="margin:0 0 6px;font-size:12px;letter-spacing:.04em;text-transform:uppercase;color:#1a4895;font-weight:bold">Novo no mural</p>
        <h1 style="margin:0 0 10px;font-size:18px;color:#002443">${t}</h1>
        <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#44474d">${r}</p>
        <a href="${href}" style="display:inline-block;background:#1a4895;color:#ffffff;text-decoration:none;font-size:14px;font-weight:bold;padding:11px 20px;border-radius:9px">Ver no mural</a>
      </td></tr>
      <tr><td style="padding:16px 24px;border-top:1px solid #eef0f3;font-size:12px;color:#8a8d93">
        Você recebeu este aviso porque participa do portal Gente Cultura da Soulan. Acesse ${SITE} para ver o conteúdo completo.
      </td></tr>
    </table>
  </td></tr></table>
</body></html>`
}

// Gatilho: um aviso do mural passou a publicado -> e-mail para os ativos.
exports.emailDoMural = onDocumentWritten(
  { document: 'posts/{id}', secrets: [SENDGRID_API_KEY] },
  async (event) => {
    const change = event.data
    if (!change) return
    const after = change.after
    if (!after || !after.exists) return // exclusao: ignora
    const p = after.data() || {}

    // Só avisos do "Gente Informa", já publicados.
    if (p.categoria !== 'informa' || p.publicado !== true) return

    // Só a TRANSICAO para publicado dispara. Se já estava publicado antes desta
    // gravação, é edição / repost / reação: não reenvia.
    const before = change.before
    const jaEstavaPublicado = !!(before && before.exists && (before.data() || {}).publicado === true)
    if (jaEstavaPublicado) return

    // Já disparado alguma vez? Nunca reenvia.
    if (p.email_mural_em) return

    if (!(await muralEmailLigado())) {
      logger.info('mural_email desligado; nada enviado')
      return
    }

    // Trava de envio único (idempotência contra reentregas do gatilho): quem
    // gravar email_mural_em primeiro é quem envia.
    const ref = after.ref
    const reservou = await dbA.runTransaction(async (tx) => {
      const d = await tx.get(ref)
      const cur = d.data() || {}
      if (cur.categoria !== 'informa' || cur.publicado !== true) return false
      if (cur.email_mural_em) return false
      tx.update(ref, { email_mural_em: new Date().toISOString(), email_mural_status: 'enviando' })
      return true
    }).catch((e) => { logger.error('reserva do envio falhou', e); return false })
    if (!reservou) return

    let destinatarios = []
    try {
      destinatarios = await emailsColaboradoresAtivos()
    } catch (e) {
      logger.error('falha ao listar colaboradores ativos', e)
    }
    if (destinatarios.length === 0) {
      await ref.set({ email_mural_status: 'sem_destinatario', email_mural_em: new Date().toISOString() }, { merge: true }).catch(() => {})
      return
    }

    const titulo = p.titulo || 'Novo aviso no mural'
    const resumo = resumoDoCorpo(p.corpo)
    const html = montarHtmlMural(titulo, resumo)
    const texto = `${titulo}\n\n${resumo}\n\nAcesse o portal para ver: ${SITE}/mural`
    const assunto = `Novo no mural: ${titulo}`

    // Um e-mail por pessoa (ninguém vê o endereço do outro). Best-effort.
    const resultados = await Promise.allSettled(
      destinatarios.map((para) => enviarEmail({ para, assunto, html, texto })),
    )
    const enviados = resultados.filter((x) => x.status === 'fulfilled').length
    const r = { enviados, falhas: resultados.length - enviados }
    logger.info(`mural "${titulo}": ${r.enviados} enviados, ${r.falhas} falharam (de ${destinatarios.length})`)

    await ref.set({
      email_mural_status: r.falhas ? (r.enviados ? 'parcial' : 'falhou') : 'enviado',
      email_mural_enviados: r.enviados,
      email_mural_falhas: r.falhas,
      email_mural_total: destinatarios.length,
      email_mural_em: new Date().toISOString(),
    }, { merge: true }).catch(() => {})
  },
)

// =============================================================
// Avisos para Gente e Cultura: nova manifestacao e novo relato do Protocolo
// de Assedio, e quando cada um e concluido. Um e-mail por pessoa da equipe
// (caixa oficial + papel gente_cultura). Gatilho unico por colecao, com marca
// de idempotencia no doc para nao reenviar em reentregas.
// =============================================================
exports.emailManifestacaoGC = onDocumentWritten(
  { document: 'manifestacoes/{id}', secrets: [SENDGRID_API_KEY] },
  async (event) => {
    const change = event.data
    if (!change) return
    const after = change.after
    if (!after || !after.exists) return // exclusao: ignora
    const m = after.data() || {}
    const before = change.before
    const antes = before && before.exists ? (before.data() || {}) : null

    const cfg = await lerConfigEmail()
    if (!(cfg.ativo && cfg.manifestacoes.on)) return

    const tipo = String(m.tipo || '').toLowerCase()
    const ehElogio = tipo === 'reconhecimento' || tipo === 'elogio'

    // Nova manifestacao (menos elogios/reconhecimentos, tratados na Moderacao).
    if (!antes && !ehElogio && !m.email_gc_novo_em) {
      await after.ref.set({ email_gc_novo_em: new Date().toISOString() }, { merge: true }).catch(() => {})
      await avisarGenteCultura({
        rotulo: `Nova manifestação · ${rotuloTipoManif(tipo)}`,
        titulo: 'Nova manifestação recebida',
        texto: `Chegou uma nova manifestação (${rotuloTipoManif(tipo)}) no canal. Acesse o portal para tratar.`,
        href: `${SITE}/admin/canal`,
        cta: 'Ver manifestações',
        assunto: 'Nova manifestação no canal',
      })
      return
    }

    // Conclusao: transicao para 'concluida'.
    const virouConcluida = antes && antes.status !== 'concluida' && m.status === 'concluida'
    if (virouConcluida && !m.email_gc_concluido_em) {
      await after.ref.set({ email_gc_concluido_em: new Date().toISOString() }, { merge: true }).catch(() => {})
      await avisarGenteCultura({
        rotulo: 'Manifestação concluída',
        titulo: 'Uma manifestação foi concluída',
        texto: 'Uma manifestação foi marcada como concluída no canal.',
        href: `${SITE}/admin/canal`,
        cta: 'Ver no portal',
        assunto: 'Manifestação concluída',
      })
    }
  },
)

exports.emailAssedioGC = onDocumentWritten(
  { document: 'assedio_relatos/{id}', secrets: [SENDGRID_API_KEY] },
  async (event) => {
    const change = event.data
    if (!change) return
    const after = change.after
    if (!after || !after.exists) return // exclusao: ignora
    const r = after.data() || {}
    const before = change.before
    const antes = before && before.exists ? (before.data() || {}) : null

    const cfg = await lerConfigEmail()
    if (!(cfg.ativo && cfg.assedio.on)) return

    // Novo relato: aviso SEM conteudo (canal restrito); so pede para acessar.
    if (!antes && !r.email_gc_novo_em) {
      await after.ref.set({ email_gc_novo_em: new Date().toISOString() }, { merge: true }).catch(() => {})
      await avisarGenteCultura({
        rotulo: 'Protocolo de Assédio',
        titulo: 'Novo relato no Protocolo de Assédio',
        texto: 'Um novo relato foi recebido no canal restrito do Protocolo de Assédio. Acesse o portal para acolher e tratar com sigilo.',
        href: `${SITE}/admin/assedio`,
        cta: 'Abrir o Protocolo',
        assunto: 'Novo relato no Protocolo de Assédio',
      })
      return
    }

    // Conclusao: transicao para 'concluido'.
    const virouConcluido = antes && antes.status !== 'concluido' && r.status === 'concluido'
    if (virouConcluido && !r.email_gc_concluido_em) {
      await after.ref.set({ email_gc_concluido_em: new Date().toISOString() }, { merge: true }).catch(() => {})
      await avisarGenteCultura({
        rotulo: 'Protocolo de Assédio',
        titulo: 'Um relato do Protocolo de Assédio foi concluído',
        texto: 'Um relato do Protocolo de Assédio foi marcado como concluído.',
        href: `${SITE}/admin/assedio`,
        cta: 'Abrir o Protocolo',
        assunto: 'Relato de assédio concluído',
      })
    }
  },
)

// -------------------------------------------------------------
// Teste manual (só admin logado). Valida a chave depois do deploy.
// -------------------------------------------------------------
async function ehAdmin(uid, email) {
  try {
    const adm = await dbA.doc(`admins/${uid}`).get()
    if (adm.exists) return true
    const func = await dbA.doc(`funcionarios/${uid}`).get()
    const papeis = (func.exists && func.data().papeis) || []
    if (Array.isArray(papeis) && papeis.includes('master')) return true
    // Conta semente de Gente e Cultura também pode testar.
    if ((email || '').toLowerCase() === 'gentecultura@soulan.com.br') return true
  } catch (e) {
    logger.error('ehAdmin falhou', e)
  }
  return false
}

exports.testeEmail = onCall({ secrets: [SENDGRID_API_KEY] }, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Faça login.')
  if (!(await ehAdmin(req.auth.uid, req.auth.token && req.auth.token.email))) {
    throw new HttpsError('permission-denied', 'Apenas administradores podem enviar o teste.')
  }
  const para = req.data && req.data.para
  if (!para) throw new HttpsError('invalid-argument', 'Informe o campo "para".')
  const status = await enviarEmail({
    para,
    assunto: 'Teste de envio: Gente Cultura',
    html: '<p>Este é um e-mail de teste do portal Gente Cultura. Se chegou, o envio está funcionando.</p>',
  })
  return { ok: true, status }
})

// =============================================================
// Resumo diário de reembolsos para o Gestor Aprovador.
//
// Substitui o e-mail por solicitação ao gestor (desligado no emailDaNotificacao):
// uma vez por dia (08:00 America/Sao_Paulo), cada gestor com pedidos aguardando
// a aprovação DELE recebe UM e-mail com a lista (solicitante, data, categoria),
// só do(s) centro(s) de custo dele, sem valores. Quem não tem pendência não
// recebe. Envio pelo SendGrid. Resultado gravado em config/resumo_reembolso.
// =============================================================

// Compara centros ignorando acento, caixa e "&" vs "e" (mesmo critério da tela).
function chaveCentro(s) {
  return String(s || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' e ').replace(/[^a-zA-Z0-9]+/g, ' ')
    .trim().toLowerCase()
}
function mesmoCentro(a, b) { return !!chaveCentro(a) && chaveCentro(a) === chaveCentro(b) }

function fmtData(iso) {
  const d = new Date(iso)
  if (isNaN(d.getTime())) return String(iso || '')
  return d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })
}

// Config dos resumos (config/resumo_reembolso). Sem o doc, fica LIGADO e sem
// teste. `teste_para`: enquanto tiver um e-mail, TODO resumo vai so para esse
// endereco (com aviso de quem seria o destinatario real), para conferir
// horario, lista e link antes de ligar para todos.
async function lerConfigResumo() {
  try {
    const s = await dbA.doc('config/resumo_reembolso').get()
    const d = s.exists ? (s.data() || {}) : {}
    return {
      ativo: d.ativo !== false,
      teste_para: typeof d.teste_para === 'string' ? d.teste_para.trim() : '',
    }
  } catch (e) {
    logger.error('config/resumo_reembolso ilegível', e)
    return { ativo: true, teste_para: '' }
  }
}

function bannerTeste(destinoReal) {
  return `<div style="margin:0 0 16px;padding:10px 14px;background:#fff6e5;border:1px solid #ffd98a;border-radius:9px;font-size:13px;color:#8a5a00">
    E-mail de <strong>teste</strong>. Em produção, iria para: ${escapar(destinoReal)}.
  </div>`
}

// Envia o resumo; se houver e-mail de teste configurado, redireciona tudo para
// ele (assunto marcado e banner no corpo). O HTML tem o marcador <!--BANNER-->.
async function enviarResumo(cfg, { paraReal, assunto, html, texto }) {
  if (cfg.teste_para) {
    return enviarEmail({
      para: cfg.teste_para,
      assunto: `[TESTE] ${assunto}`,
      html: html.replace('<!--BANNER-->', bannerTeste(paraReal)),
      texto: `*** TESTE: em produção iria para ${paraReal} ***\n\n${texto}`,
    })
  }
  return enviarEmail({ para: paraReal, assunto, html: html.replace('<!--BANNER-->', ''), texto })
}

// Cartao padrao de um resumo: titulo, uma linha de introducao, tabela e botao.
// `intro` entra como HTML (so conteudo que esta funcao controla: contagens).
function cartaoResumo(titulo, intro, cabecalhos, linhas) {
  const ths = cabecalhos
    .map((h) => `<th align="left" style="padding:8px 12px;font-size:12px;color:#8a8d93;text-transform:uppercase">${escapar(h)}</th>`)
    .join('')
  const trs = linhas
    .map((cols) => `<tr>${cols.map((c) => `<td style="padding:8px 12px;border-bottom:1px solid #eef0f3;font-size:14px;color:#1a1714">${escapar(c)}</td>`).join('')}</tr>`)
    .join('')
  const href = SITE + '/reembolso'
  return `<!doctype html><html lang="pt-BR"><body style="margin:0;background:#f4f5f7;padding:24px;font-family:Arial,Helvetica,sans-serif;color:#1a1714">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #e7e8ec">
      <tr><td style="background:#002443;padding:18px 24px;color:#ffffff;font-size:15px;font-weight:bold">Gente e Cultura</td></tr>
      <tr><td style="padding:24px">
        <!--BANNER-->
        <h1 style="margin:0 0 6px;font-size:18px;color:#002443">${escapar(titulo)}</h1>
        <p style="margin:0 0 18px;font-size:14px;color:#44474d">${intro}</p>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #eef0f3;border-radius:10px;overflow:hidden">
          <tr style="background:#f7f8fa">${ths}</tr>
          ${trs}
        </table>
        <p style="margin:20px 0 0"><a href="${href}" style="display:inline-block;background:#1a4895;color:#ffffff;text-decoration:none;font-size:14px;font-weight:bold;padding:11px 20px;border-radius:9px">Abrir no portal</a></p>
      </td></tr>
      <tr><td style="padding:16px 24px;border-top:1px solid #eef0f3;font-size:12px;color:#8a8d93">
        Resumo automático. Os valores ficam no portal, por segurança. Acesse ${SITE}.
      </td></tr>
    </table>
  </td></tr></table>
</body></html>`
}

// Destinatarios do resumo do Master: papel master + contas da colecao admins.
async function emailsMaster() {
  const set = new Set()
  for (const r of await porPapel('master')) set.add(r.email)
  try {
    const adm = await dbA.collection('admins').get()
    adm.forEach((doc) => { const e = emailDe(doc.data()); if (e) set.add(e) })
  } catch (e) { logger.error('admins ilegível', e) }
  return Array.from(set)
}

// Rotulo curto da etapa, para a coluna "Situacao" do resumo do Master.
const STATUS_RESUMO_LABEL = {
  pendente_gestor: 'Aguardando gestor',
  pendente_master: 'Aguardando Master',
  pendente_financeiro: 'Aguardando pagamento',
}

// -------------------------------------------------------------
// GESTOR: resumo do(s) centro(s) de custo dele, dos pedidos aguardando a
// aprovacao dele. Sem pendencia, nao envia. Chamado pelo agendador de hora em
// hora, no horario configurado em config/email.
// -------------------------------------------------------------
async function resumoGestor(cfg) {
    const snap = await dbA.collection('reembolsos').where('status', '==', 'pendente_gestor').get()
    const pendentes = []
    snap.forEach((d) => {
      const r = d.data() || {}
      pendentes.push({
        centro: r.centro_custo || '',
        solicitante: r.solicitante_nome || r.solicitante_email || 'Colaborador',
        data: fmtData(r.data_despesa || r.criado_em || ''),
        categoria: r.categoria || '',
      })
    })

    const gestores = await porPapel('gestor') // [{ email, data }], so ativos com e-mail
    let comPendencia = 0
    let enviados = 0
    let falhas = 0
    for (const g of gestores) {
      const centro = (g.data.centro_custo || '').trim()
      const abrange = centro === TODOS_CENTROS
      const meus = pendentes.filter((p) => abrange || mesmoCentro(p.centro, centro))
      if (meus.length === 0) continue // sem pendencia: nao envia
      comPendencia++
      const intro = `Você tem <strong>${meus.length}</strong> ${meus.length === 1 ? 'pedido' : 'pedidos'} aguardando a sua aprovação.`
      const html = cartaoResumo('Reembolsos aguardando sua aprovação', intro,
        ['Solicitante', 'Data', 'Categoria'],
        meus.map((i) => [i.solicitante, i.data, i.categoria]))
      const texto = `Você tem ${meus.length} reembolso(s) aguardando aprovação.\n\n`
        + meus.map((i) => `- ${i.solicitante} · ${i.data} · ${i.categoria}`).join('\n')
        + `\n\nAprove no portal: ${SITE}/reembolso`
      try {
        await enviarResumo(cfg, { paraReal: g.email, assunto: `Reembolsos aguardando sua aprovação (${meus.length})`, html, texto })
        enviados++
      } catch (e) {
        falhas++
        logger.error(`resumo gestor falhou para ${g.email}`, e)
      }
    }

    logger.info(`resumo gestor: ${comPendencia} com pendência, ${enviados} enviados, ${falhas} falharam`)
    await dbA.doc('config/resumo_reembolso').set({ gestor: {
      ultima_execucao: new Date().toISOString(), pendentes_total: pendentes.length,
      com_pendencia: comPendencia, enviados, falhas, teste: !!cfg.teste_para,
    } }, { merge: true }).catch(() => {})
}

// -------------------------------------------------------------
// MASTER: resumo com TODOS os pendentes de todas as areas (aguardando aprovacao
// do gestor/master + aguardando pagamento). Visao geral. Nao inclui agendados
// (ja resolvidos pelo Financeiro). Sem pendencia, nao envia.
// -------------------------------------------------------------
async function resumoMaster(cfg) {
    const snap = await dbA.collection('reembolsos')
      .where('status', 'in', ['pendente_gestor', 'pendente_master', 'pendente_financeiro']).get()
    const itens = []
    snap.forEach((d) => {
      const r = d.data() || {}
      itens.push({
        solicitante: r.solicitante_nome || r.solicitante_email || 'Colaborador',
        data: fmtData(r.data_despesa || r.criado_em || ''),
        centro: r.centro_custo || '-',
        situacao: STATUS_RESUMO_LABEL[r.status] || r.status,
        ordem: r.criado_em || '',
      })
    })
    if (itens.length === 0) { logger.info('resumo master: sem pendências; nada enviado'); return }
    itens.sort((a, b) => String(a.ordem).localeCompare(String(b.ordem)))

    const destinatarios = await emailsMaster()
    if (destinatarios.length === 0) { logger.info('resumo master: sem destinatário'); return }

    const intro = `Há <strong>${itens.length}</strong> ${itens.length === 1 ? 'solicitação pendente' : 'solicitações pendentes'} no total (aguardando aprovação ou pagamento).`
    const html = cartaoResumo('Reembolsos pendentes (visão geral)', intro,
      ['Solicitante', 'Data', 'Centro de custo', 'Situação'],
      itens.map((i) => [i.solicitante, i.data, i.centro, i.situacao]))
    const texto = `${itens.length} solicitação(ões) pendente(s) no total.\n\n`
      + itens.map((i) => `- ${i.solicitante} · ${i.data} · ${i.centro} · ${i.situacao}`).join('\n')
      + `\n\nVer no portal: ${SITE}/reembolso`

    let enviados = 0
    let falhas = 0
    for (const para of destinatarios) {
      try { await enviarResumo(cfg, { paraReal: para, assunto: `Reembolsos pendentes: visão geral (${itens.length})`, html, texto }); enviados++ }
      catch (e) { falhas++; logger.error(`resumo master falhou para ${para}`, e) }
    }
    logger.info(`resumo master: ${itens.length} pendentes, ${enviados} enviados, ${falhas} falharam`)
    await dbA.doc('config/resumo_reembolso').set({ master: {
      ultima_execucao: new Date().toISOString(), pendentes_total: itens.length, enviados, falhas, teste: !!cfg.teste_para,
    } }, { merge: true }).catch(() => {})
}

// -------------------------------------------------------------
// FINANCEIRO: resumo dos reembolsos aprovados aguardando pagamento
// (pendente_financeiro). Sem nada a pagar, nao envia.
// -------------------------------------------------------------
async function resumoFinanceiro(cfg) {
    const snap = await dbA.collection('reembolsos').where('status', '==', 'pendente_financeiro').get()
    const itens = []
    snap.forEach((d) => {
      const r = d.data() || {}
      itens.push({
        solicitante: r.solicitante_nome || r.solicitante_email || 'Colaborador',
        data: fmtData(r.data_despesa || r.criado_em || ''),
        centro: r.centro_custo || '-',
        categoria: r.categoria || '',
        ordem: r.criado_em || '',
      })
    })
    if (itens.length === 0) { logger.info('resumo financeiro: nada a pagar; nada enviado'); return }
    itens.sort((a, b) => String(a.ordem).localeCompare(String(b.ordem)))

    const destinatarios = []
    for (const r of await porPapel('financeiro')) destinatarios.push(r.email)
    if (destinatarios.length === 0) { logger.info('resumo financeiro: sem destinatário'); return }

    const intro = `Há <strong>${itens.length}</strong> ${itens.length === 1 ? 'reembolso aprovado aguardando pagamento' : 'reembolsos aprovados aguardando pagamento'}.`
    const html = cartaoResumo('Reembolsos aguardando pagamento', intro,
      ['Solicitante', 'Data', 'Centro de custo', 'Categoria'],
      itens.map((i) => [i.solicitante, i.data, i.centro, i.categoria]))
    const texto = `${itens.length} reembolso(s) aguardando pagamento.\n\n`
      + itens.map((i) => `- ${i.solicitante} · ${i.data} · ${i.centro} · ${i.categoria}`).join('\n')
      + `\n\nRegistrar no portal: ${SITE}/reembolso`

    let enviados = 0
    let falhas = 0
    for (const para of destinatarios) {
      try { await enviarResumo(cfg, { paraReal: para, assunto: `Reembolsos aguardando pagamento (${itens.length})`, html, texto }); enviados++ }
      catch (e) { falhas++; logger.error(`resumo financeiro falhou para ${para}`, e) }
    }
    logger.info(`resumo financeiro: ${itens.length} a pagar, ${enviados} enviados, ${falhas} falharam`)
    await dbA.doc('config/resumo_reembolso').set({ financeiro: {
      ultima_execucao: new Date().toISOString(), pendentes_total: itens.length, enviados, falhas, teste: !!cfg.teste_para,
    } }, { merge: true }).catch(() => {})
}

// -------------------------------------------------------------
// Agendador dos resumos de Reembolso: roda de hora em hora (fuso de Sao Paulo)
// e dispara cada resumo quando a hora atual bate com o horario configurado em
// config/email. Assim os horarios sao configuraveis sem novo deploy. Precisa do
// interruptor geral ligado e de cada item ligado.
// -------------------------------------------------------------
exports.resumosReembolso = onSchedule(
  { schedule: '0 * * * *', timeZone: 'America/Sao_Paulo', secrets: [SENDGRID_API_KEY] },
  async () => {
    const cfg = await lerConfigEmail()
    if (!cfg.ativo) { logger.info('e-mail desligado; resumos nao enviados'); return }
    const hora = horaSP()
    if (hora < 0) { logger.error('hora de Sao Paulo indefinida; resumos nao enviados'); return }
    const cfgResumo = await lerConfigResumo() // teste_para (redireciona em modo teste)
    const re = cfg.reembolso

    if (re.gestor.on && re.gestor.hora === hora) {
      try { await resumoGestor(cfgResumo) } catch (e) { logger.error('resumo gestor falhou', e) }
    }
    if (re.master.on && re.master.hora === hora) {
      try { await resumoMaster(cfgResumo) } catch (e) { logger.error('resumo master falhou', e) }
    }
    if (re.financeiro.on && re.financeiro.horas.includes(hora)) {
      try { await resumoFinanceiro(cfgResumo) } catch (e) { logger.error('resumo financeiro falhou', e) }
    }
    if (!(re.gestor.on && re.gestor.hora === hora)
      && !(re.master.on && re.master.hora === hora)
      && !(re.financeiro.on && re.financeiro.horas.includes(hora))) {
      logger.info(`hora ${hora}h: nenhum resumo programado`)
    }
  },
)

// =============================================================
// Pesquisa de Clima -> e-mail para todos os colaboradores ativos.
//
// Dispara UMA vez, quando uma pesquisa do tipo 'clima' passa a ABERTA (nasce
// aberta, ou um rascunho e aberta). Nunca reenvia: reabrir, editar ou encerrar
// nao gera novo e-mail. Cada pessoa recebe o seu proprio e-mail. Controlado pela
// central config/email (interruptor geral + item Clima).
// =============================================================
function montarHtmlClima(titulo, descricao, href) {
  const t = escapar(titulo)
  const d = descricao ? `<p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#44474d">${escapar(descricao)}</p>` : ''
  return `<!doctype html><html lang="pt-BR"><body style="margin:0;background:#f4f5f7;padding:24px;font-family:Arial,Helvetica,sans-serif;color:#1a1714">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #e7e8ec">
      <tr><td style="background:#002443;padding:18px 24px;color:#ffffff;font-size:15px;font-weight:bold">Gente e Cultura</td></tr>
      <tr><td style="padding:24px">
        <p style="margin:0 0 6px;font-size:12px;letter-spacing:.04em;text-transform:uppercase;color:#1a4895;font-weight:bold">Nova pesquisa de clima</p>
        <h1 style="margin:0 0 10px;font-size:18px;color:#002443">${t}</h1>
        ${d}
        <a href="${href}" style="display:inline-block;background:#1a4895;color:#ffffff;text-decoration:none;font-size:14px;font-weight:bold;padding:11px 20px;border-radius:9px">Responder a pesquisa</a>
      </td></tr>
      <tr><td style="padding:16px 24px;border-top:1px solid #eef0f3;font-size:12px;color:#8a8d93">
        A sua resposta é importante e tratada conforme a confidencialidade da pesquisa. Acesse ${SITE} para participar.
      </td></tr>
    </table>
  </td></tr></table>
</body></html>`
}

exports.emailPesquisaClima = onDocumentWritten(
  { document: 'pesquisas/{id}', secrets: [SENDGRID_API_KEY] },
  async (event) => {
    const change = event.data
    if (!change) return
    const after = change.after
    if (!after || !after.exists) return // exclusao: ignora
    const p = after.data() || {}

    // Só pesquisas de clima, já abertas.
    if (p.tipo !== 'clima' || p.status !== 'aberta') return

    // Só a TRANSICAO para aberta dispara. Se já estava aberta antes, é edição.
    const before = change.before
    const jaAberta = !!(before && before.exists && (before.data() || {}).status === 'aberta')
    if (jaAberta) return

    // Já disparado alguma vez? Nunca reenvia.
    if (p.email_clima_em) return

    const cfg = await lerConfigEmail()
    if (!(cfg.ativo && cfg.clima.on)) {
      logger.info('clima email desligado; nada enviado')
      return
    }

    // Trava de envio único (idempotência contra reentregas do gatilho).
    const ref = after.ref
    const reservou = await dbA.runTransaction(async (tx) => {
      const d = await tx.get(ref)
      const cur = d.data() || {}
      if (cur.tipo !== 'clima' || cur.status !== 'aberta') return false
      if (cur.email_clima_em) return false
      tx.update(ref, { email_clima_em: new Date().toISOString(), email_clima_status: 'enviando' })
      return true
    }).catch((e) => { logger.error('reserva do envio de clima falhou', e); return false })
    if (!reservou) return

    let destinatarios = []
    try {
      destinatarios = await emailsColaboradoresAtivos()
    } catch (e) {
      logger.error('falha ao listar colaboradores ativos (clima)', e)
    }
    if (destinatarios.length === 0) {
      await ref.set({ email_clima_status: 'sem_destinatario', email_clima_em: new Date().toISOString() }, { merge: true }).catch(() => {})
      return
    }

    const titulo = p.titulo || 'Nova pesquisa de clima'
    const descricao = typeof p.descricao === 'string' ? p.descricao : ''
    const href = p.slug ? `${SITE}/p?slug=${encodeURIComponent(p.slug)}` : SITE
    const html = montarHtmlClima(titulo, descricao, href)
    const texto = `${titulo}\n\n${descricao}\n\nResponda no portal: ${href}`
    const assunto = `Nova pesquisa de clima: ${titulo}`

    // Um e-mail por pessoa (ninguém vê o endereço do outro). Best-effort.
    const resultados = await Promise.allSettled(
      destinatarios.map((para) => enviarEmail({ para, assunto, html, texto })),
    )
    const enviados = resultados.filter((x) => x.status === 'fulfilled').length
    const falhas = resultados.length - enviados
    logger.info(`clima "${titulo}": ${enviados} enviados, ${falhas} falharam (de ${destinatarios.length})`)

    await ref.set({
      email_clima_status: falhas ? (enviados ? 'parcial' : 'falhou') : 'enviado',
      email_clima_enviados: enviados,
      email_clima_falhas: falhas,
      email_clima_total: destinatarios.length,
      email_clima_em: new Date().toISOString(),
    }, { merge: true }).catch(() => {})
  },
)
