'use client'

// =============================================================
// Protocolo de Prevenção e Enfrentamento ao Assédio e às Condutas
// Inadequadas.
//
// Canal RESTRITO: o relato vai para a coleção `assedio_relatos`,
// separada das manifestações comuns. As Regras do Firestore travam a
// leitura só para Gente e Cultura (papel 'gente_cultura' ou a conta
// semente); nem gestor, nem colaborador, nem a Diretoria leem, nem por
// URL direta nem pela API. O envio é sempre IDENTIFICADO (nome + centro
// de custo), para que a equipe consiga atuar e acolher a pessoa. Os
// anexos ficam na coleção `assedio_anexos`, também restrita a G&C.
// =============================================================
import { addDoc, collection, doc, getDoc, getDocs, query, setDoc, updateDoc, where } from 'firebase/firestore'
import { db, auth } from '../firebase'
import { EMAIL_SEMENTE } from './usuarios'

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

// -------------------------------------------------------------
// Fluxo operacional em 5 passos (conteúdo informativo ao colaborador).
// -------------------------------------------------------------
export interface PassoProtocolo {
  titulo: string
  texto: string
}

export const PASSOS_PROTOCOLO: PassoProtocolo[] = [
  {
    titulo: 'Acolher',
    texto: 'Vamos ouvir você com respeito, atenção e sem julgamentos.',
  },
  {
    titulo: 'Entender o ocorrido',
    texto:
      'Analisaremos as informações compartilhadas com discrição e adotaremos as medidas necessárias para garantir a segurança.',
  },
  {
    titulo: 'Acompanhar e orientar',
    texto:
      'A equipe de Gente & Cultura avaliará o caso, orientará você sobre os próximos passos e acompanhará a situação até a conclusão das providências necessárias.',
  },
]

// -------------------------------------------------------------
// Mensagens padrão (editáveis depois no admin, em config/assedio).
// Valores iniciais usados enquanto a equipe não personaliza o texto.
// -------------------------------------------------------------
export const MENSAGENS_ASSEDIO_PADRAO = {
  acolhimento:
    'Olá! Agradecemos por compartilhar o ocorrido conosco e por confiar na Soulan. Queremos que você saiba que a sua manifestação será tratada com sigilo, respeito e cuidado. A equipe de Gente e Cultura vai acolher, apurar e dar os encaminhamentos necessários. Você não está sozinho. Conte com a Soulan. Respeito, acolhimento e segurança são prioridades para nós.',
  descontinuidade:
    'No Grupo Soulan prezamos rigorosamente pelo respeito, pela ética e pela segurança em todas as nossas relações. Diante do ocorrido, decidimos descontinuar o processo em andamento. Agradecemos a compreensão. Atenciosamente, Grupo Soulan.',
}

export type MensagensAssedio = typeof MENSAGENS_ASSEDIO_PADRAO

/** Lê as mensagens padrão (acolhimento e descontinuidade). Caem no texto
 *  inicial quando ainda não há uma versão personalizada em config/assedio. */
export async function getMensagensAssedio(): Promise<MensagensAssedio> {
  const snap = await getDoc(doc(db(), 'config', 'assedio')).catch(() => null)
  const d = (snap && snap.exists() ? snap.data() : {}) as Record<string, unknown>
  const texto = (v: unknown, padrao: string) =>
    typeof v === 'string' && v.trim() ? v : padrao
  return {
    acolhimento: texto(d.acolhimento, MENSAGENS_ASSEDIO_PADRAO.acolhimento),
    descontinuidade: texto(d.descontinuidade, MENSAGENS_ASSEDIO_PADRAO.descontinuidade),
  }
}

// -------------------------------------------------------------
// Mensagens-modelo para uso com candidatos (processos seletivos). Ficam na
// pagina do protocolo, ao lado do relato, com botao de copiar. Editaveis por
// Gente e Cultura (papel 'gente_cultura') ou Super, pela regra de config/assedio.
// -------------------------------------------------------------
export const MENSAGENS_MODELO_ASSEDIO_PADRAO = {
  aviso_inicial:
    'Este é um canal comercial oficial do Grupo Soulan, exclusivo para processos seletivos. Nossas conversas são monitoradas e pautadas pelo respeito profissional. Qualquer conduta imprópria, ofensa ou assédio resultará em bloqueio imediato e medidas na esfera judicial. A seguir, nossa equipe apresentará a vaga em aberto.',
  resposta_conduta:
    'No Grupo Soulan prezamos rigorosamente pelo respeito, pela ética e pelo profissionalismo em todas as interações. Nossos canais de comunicação destinam-se exclusivamente a fins profissionais e processos de recrutamento e seleção. A conduta apresentada em suas mensagens não condiz com as diretrizes e os valores da nossa organização, constituindo comportamento inadequado e inaceitável. Em virtude disso, informamos que a sua participação em nossos processos seletivos foi descontinuada e o seu registro removido permanentemente de nossa base de talentos. Este contato será bloqueado a partir deste momento. Atenciosamente, Grupo Soulan.',
}

export type MensagensModeloAssedio = typeof MENSAGENS_MODELO_ASSEDIO_PADRAO

/** Le as mensagens-modelo. Caem no texto inicial enquanto nao houver versao
 *  personalizada em config/assedio. */
export async function getMensagensModeloAssedio(): Promise<MensagensModeloAssedio> {
  const snap = await getDoc(doc(db(), 'config', 'assedio')).catch(() => null)
  const d = (snap && snap.exists() ? snap.data() : {}) as Record<string, unknown>
  const texto = (v: unknown, padrao: string) =>
    typeof v === 'string' && v.trim() ? v : padrao
  return {
    aviso_inicial: texto(d.aviso_inicial, MENSAGENS_MODELO_ASSEDIO_PADRAO.aviso_inicial),
    resposta_conduta: texto(d.resposta_conduta, MENSAGENS_MODELO_ASSEDIO_PADRAO.resposta_conduta),
  }
}

/** Salva as mensagens-modelo (merge em config/assedio). As Regras so deixam o
 *  Super ou o papel 'gente_cultura' escrever. */
export async function salvarMensagensModeloAssedio(m: { aviso_inicial: string; resposta_conduta: string }): Promise<void> {
  const aviso = String(m.aviso_inicial ?? '').trim()
  const resposta = String(m.resposta_conduta ?? '').trim()
  if (!aviso || !resposta) throw new Error('As duas mensagens precisam de texto.')
  await setDoc(
    doc(db(), 'config', 'assedio'),
    {
      aviso_inicial: aviso,
      resposta_conduta: resposta,
      mensagens_modelo_em: new Date().toISOString(),
      mensagens_modelo_por: auth().currentUser?.email ?? '',
    },
    { merge: true },
  )
}

/** Quem pode editar as mensagens-modelo (espelha a regra de config/assedio):
 *  Super (conta de administracao) ou funcionario com o papel 'gente_cultura'. */
export async function podeEditarAssedio(): Promise<boolean> {
  const u = auth().currentUser
  if (!u) return false
  const adm = await getDoc(doc(db(), 'admins', u.uid)).catch(() => null)
  if (adm && adm.exists()) {
    const d = adm.data() as Record<string, unknown>
    if (d.ativo !== false && d.nivel === 'super') return true
  }
  const func = await getDoc(doc(db(), 'funcionarios', u.uid)).catch(() => null)
  if (func && func.exists()) {
    const d = func.data() as Record<string, unknown>
    const papeis = Array.isArray(d.papeis) ? (d.papeis as string[]) : []
    if (d.ativo !== false && papeis.includes('gente_cultura')) return true
  }
  return false
}

// -------------------------------------------------------------
// Anexo de um relato (print, PDF, foto). Guardado como data URL, sem
// Firebase Storage, no mesmo teto do resto do projeto.
// -------------------------------------------------------------
export interface AnexoRelato {
  tipo: 'imagem' | 'documento'
  nome: string
  dados: string // data URL
}

/** Quantos anexos cabem num relato (cada um já limitado a ~700 KB). */
export const MAX_ANEXOS_RELATO = 5

// -------------------------------------------------------------
// Envio do relato (sempre IDENTIFICADO: nome + centro de custo).
// Guarda nome, e-mail, centro de custo e, quando a pessoa está logada, o
// autor (uid), para que a equipe possa atuar e dar um retorno. Os anexos
// vão para `assedio_anexos`, ligados ao relato pelo id.
// -------------------------------------------------------------
export async function enviarRelatoAssedio(p: {
  nome: string
  email: string
  centro_custo: string
  relato: string
  anexos?: AnexoRelato[]
}): Promise<{ ok: true }> {
  const relato = String(p.relato ?? '').trim()
  const nome = String(p.nome ?? '').trim()
  const email = String(p.email ?? '').trim().toLowerCase()
  const centro = String(p.centro_custo ?? '').trim()
  const anexos = Array.isArray(p.anexos) ? p.anexos.slice(0, MAX_ANEXOS_RELATO) : []

  if (nome.length < 3) throw new Error('Informe o seu nome completo.')
  if (!EMAIL_RE.test(email)) throw new Error('Informe um e-mail válido para a equipe falar com você.')
  if (!centro) throw new Error('Selecione o seu centro de custo (área).')
  if (relato.length < 10 || relato.length > 5000) {
    throw new Error('Descreva o ocorrido (de 10 a 5.000 caracteres).')
  }

  const agora = new Date().toISOString()
  const u = auth().currentUser

  const ref = await addDoc(collection(db(), 'assedio_relatos'), {
    relato,
    nome,
    email,
    centro_custo: centro,
    autor_uid: u?.uid ?? null,
    tem_anexo: anexos.length > 0,
    qtd_anexos: anexos.length,
    status: 'recebido',
    criado_em: agora,
    atualizado_em: agora,
  })

  // Anexos num doc por arquivo (não estoura o teto de ~1 MB do relato).
  for (const a of anexos) {
    await addDoc(collection(db(), 'assedio_anexos'), {
      relato_id: ref.id,
      tipo: a.tipo === 'imagem' ? 'imagem' : 'documento',
      nome: String(a.nome ?? '').slice(0, 200),
      dados: a.dados,
      criado_em: agora,
    })
  }

  return { ok: true }
}

// -------------------------------------------------------------
// Leitura e tratamento dos relatos (caixa de entrada de Gente e Cultura).
// As Regras do Firestore já travam estas coleções em ehGenteCultura():
// só a conta semente ou quem tem o papel 'gente_cultura' lê/trata.
// -------------------------------------------------------------
export type StatusRelato = 'recebido' | 'em_apuracao' | 'concluido' | 'arquivado'

export const STATUS_RELATO_LABEL: Record<StatusRelato, string> = {
  recebido: 'Recebido',
  em_apuracao: 'Em apuração',
  concluido: 'Concluído',
  arquivado: 'Arquivado',
}

export const STATUS_RELATO_ORDEM: StatusRelato[] = ['recebido', 'em_apuracao', 'concluido', 'arquivado']

export interface RespostaRelato {
  mensagem: string
  autor: string
  criado_em: string
}

export interface RelatoAssedio {
  id: string
  relato: string
  nome: string
  email: string
  centro_custo: string
  autor_uid: string | null
  tem_anexo: boolean
  qtd_anexos: number
  status: StatusRelato
  respostas: RespostaRelato[]
  avaliacao: number | null
  avaliacao_em: string | null
  criado_em: string
  atualizado_em: string
}

export interface AnexoRelatoDoc extends AnexoRelato {
  id: string
  origem: 'relato' | 'gc'
}

function parseRelato(id: string, x: Record<string, unknown>): RelatoAssedio {
  const nota = Number(x.avaliacao)
  return {
    id,
    relato: String(x.relato ?? ''),
    nome: String(x.nome ?? ''),
    email: String(x.email ?? ''),
    centro_custo: String(x.centro_custo ?? ''),
    autor_uid: (x.autor_uid as string) ?? null,
    tem_anexo: x.tem_anexo === true,
    qtd_anexos: Number(x.qtd_anexos ?? 0),
    status: (STATUS_RELATO_ORDEM.includes(x.status as StatusRelato) ? x.status : 'recebido') as StatusRelato,
    respostas: normalizarRespostas(x.respostas),
    avaliacao: nota >= 1 && nota <= 5 ? nota : null,
    avaliacao_em: x.avaliacao_em ? String(x.avaliacao_em) : null,
    criado_em: String(x.criado_em ?? ''),
    atualizado_em: String(x.atualizado_em ?? ''),
  }
}

/** Quem pode ler/tratar os relatos: espelha ehGenteCultura() das Regras
 *  (conta semente OU papel 'gente_cultura' em /admins ou /funcionarios). Um
 *  Master/Diretoria sem o papel NÃO entra — é por desenho do canal restrito. */
export async function podeVerRelatosAssedio(): Promise<boolean> {
  const u = auth().currentUser
  if (!u) return false
  if ((u.email ?? '').toLowerCase() === EMAIL_SEMENTE) return true
  const temGC = (d: Record<string, unknown> | undefined) => {
    if (!d || d.ativo === false) return false
    const papeis = Array.isArray(d.papeis) ? (d.papeis as string[]) : []
    return papeis.includes('gente_cultura')
  }
  const adm = await getDoc(doc(db(), 'admins', u.uid)).catch(() => null)
  if (adm && adm.exists() && temGC(adm.data() as Record<string, unknown>)) return true
  const func = await getDoc(doc(db(), 'funcionarios', u.uid)).catch(() => null)
  if (func && func.exists() && temGC(func.data() as Record<string, unknown>)) return true
  return false
}

/** Lista todos os relatos, mais recentes primeiro. */
export async function listarRelatosAssedio(): Promise<RelatoAssedio[]> {
  const snap = await getDocs(collection(db(), 'assedio_relatos'))
  return snap.docs
    .map((d) => parseRelato(d.id, d.data() as Record<string, unknown>))
    .sort((a, b) => b.criado_em.localeCompare(a.criado_em))
}

function normalizarRespostas(v: unknown): RespostaRelato[] {
  if (!Array.isArray(v)) return []
  return v
    .map((r) => {
      const o = (r ?? {}) as Record<string, unknown>
      return { mensagem: String(o.mensagem ?? ''), autor: String(o.autor ?? ''), criado_em: String(o.criado_em ?? '') }
    })
    .filter((r) => r.mensagem)
    .sort((a, b) => a.criado_em.localeCompare(b.criado_em))
}

/** Relatos do próprio autor (para ele acompanhar e ler as respostas de G&C).
 *  As Regras liberam a leitura quando autor_uid == o usuário logado. */
export async function meusRelatosAssedio(): Promise<RelatoAssedio[]> {
  const u = auth().currentUser
  if (!u) return []
  const snap = await getDocs(query(collection(db(), 'assedio_relatos'), where('autor_uid', '==', u.uid)))
  return snap.docs
    .map((d) => parseRelato(d.id, d.data() as Record<string, unknown>))
    .sort((a, b) => b.criado_em.localeCompare(a.criado_em))
}

/** Gente e Cultura responde ao autor do relato (acolhimento/suporte). A resposta
 *  entra no histórico do relato; o autor logado a vê em "Meus relatos". Ao
 *  responder, um relato ainda "Recebido" passa para "Em apuração". */
export async function responderRelatoAssedio(id: string, mensagem: string): Promise<RespostaRelato> {
  const texto = String(mensagem ?? '').trim()
  if (texto.length < 2) throw new Error('Escreva a resposta antes de enviar.')
  if (texto.length > 5000) throw new Error('A resposta é muito longa (máx. 5.000 caracteres).')
  const resposta: RespostaRelato = {
    mensagem: texto,
    autor: auth().currentUser?.email ?? 'Gente e Cultura',
    criado_em: new Date().toISOString(),
  }
  const ref = doc(db(), 'assedio_relatos', id)
  const snap = await getDoc(ref)
  const atual = (snap.exists() ? snap.data() : {}) as Record<string, unknown>
  const respostas = normalizarRespostas(atual.respostas)
  const statusAtual = atual.status as StatusRelato | undefined
  await updateDoc(ref, {
    respostas: [...respostas, resposta],
    atualizado_em: resposta.criado_em,
    status: !statusAtual || statusAtual === 'recebido' ? 'em_apuracao' : statusAtual,
  })
  return resposta
}

function parseAnexo(id: string, x: Record<string, unknown>): AnexoRelatoDoc {
  return {
    id,
    tipo: x.tipo === 'imagem' ? 'imagem' : 'documento',
    nome: String(x.nome ?? 'anexo'),
    dados: String(x.dados ?? ''),
    origem: x.origem === 'gc' ? 'gc' : 'relato',
  }
}

/** Anexos (prints, PDF, fotos) de um relato, como data URLs. G&C lê todos. */
export async function getAnexosRelato(relatoId: string): Promise<AnexoRelatoDoc[]> {
  const snap = await getDocs(query(collection(db(), 'assedio_anexos'), where('relato_id', '==', relatoId)))
  return snap.docs.map((d) => parseAnexo(d.id, d.data() as Record<string, unknown>))
}

/** Documentos anexados por Gente e Cultura (ex.: boletim de ocorrência), que o
 *  AUTOR do relato pode ver — prova de que há medidas em andamento. As Regras
 *  liberam a leitura do autor só para os anexos com origem 'gc' do seu relato. */
export async function getDocumentosGcRelato(relatoId: string): Promise<AnexoRelatoDoc[]> {
  const snap = await getDocs(
    query(collection(db(), 'assedio_anexos'), where('relato_id', '==', relatoId), where('origem', '==', 'gc')),
  )
  return snap.docs.map((d) => parseAnexo(d.id, d.data() as Record<string, unknown>))
}

/** Teto por arquivo (data URL). Firestore trava o doc em ~1 MB. */
export const MAX_BYTES_DOCUMENTO_GC = 900 * 1024

/** Gente e Cultura anexa um documento ao relato (visível ao autor). Carimba o
 *  autor_uid do relato para as Regras liberarem a leitura dele. */
export async function anexarDocumentoGc(
  relato: { id: string; autor_uid: string | null },
  arquivo: { tipo: 'imagem' | 'documento'; nome: string; dados: string },
): Promise<AnexoRelatoDoc> {
  const dados = String(arquivo.dados ?? '')
  if (!dados) throw new Error('Arquivo vazio.')
  if (dados.length > MAX_BYTES_DOCUMENTO_GC * 1.4) {
    throw new Error('Arquivo muito grande (máx. ~900 KB). Comprima ou envie um PDF menor.')
  }
  const ref = await addDoc(collection(db(), 'assedio_anexos'), {
    relato_id: relato.id,
    origem: 'gc',
    autor_uid: relato.autor_uid ?? null,
    tipo: arquivo.tipo === 'imagem' ? 'imagem' : 'documento',
    nome: String(arquivo.nome ?? 'documento').slice(0, 200),
    dados,
    criado_em: new Date().toISOString(),
  })
  return { id: ref.id, tipo: arquivo.tipo, nome: arquivo.nome, dados, origem: 'gc' }
}

/** O autor avalia o atendimento (1 a 5) quando o caso é concluído. As Regras
 *  deixam o próprio autor gravar só os campos de avaliação no seu relato. */
export async function avaliarRelatoAssedio(id: string, nota: number): Promise<string> {
  const n = Math.round(Number(nota))
  if (!(n >= 1 && n <= 5)) throw new Error('Escolha de 1 a 5 corações.')
  const quando = new Date().toISOString()
  await updateDoc(doc(db(), 'assedio_relatos', id), { avaliacao: n, avaliacao_em: quando })
  return quando
}

/** Muda o status de um relato (e carimba a data da última mudança). */
export async function atualizarStatusRelato(id: string, status: StatusRelato): Promise<void> {
  if (!STATUS_RELATO_ORDEM.includes(status)) throw new Error('Status inválido.')
  await updateDoc(doc(db(), 'assedio_relatos', id), {
    status,
    atualizado_em: new Date().toISOString(),
  })
}
