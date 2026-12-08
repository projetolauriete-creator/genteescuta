'use client'

// =============================================================
// Destaques do dia (aniversários e tempo de Soulan) para o Mural.
//
// Lê a projeção PÚBLICA `aniversarios` (só nome + dia/mês), compara com
// HOJE no fuso America/Sao_Paulo e monta as mensagens do dia.
// =============================================================
import { collection, getDocs } from 'firebase/firestore'
import { db } from '../firebase'

export interface DestaqueDia {
  tipo: 'aniversario' | 'tempo'
  nome: string
  anos?: number
  texto: string
}

/** Data de hoje no fuso de São Paulo (independe do fuso do navegador). */
function hojeSaoPaulo(): { dia: number; mes: number; ano: number } {
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date())
  const get = (t: string) => Number(partes.find((p) => p.type === t)?.value)
  return { dia: get('day'), mes: get('month'), ano: get('year') }
}

export interface PessoaDiretorio {
  uid: string
  nome: string
  setor: string
}

/**
 * Diretório PÚBLICO de pessoas (para seleção, ex.: reconhecimento).
 * Lê a projeção `aniversarios` (nome + área + ativo), mostra só ATIVOS e
 * ordena por nome. Não expõe e-mail/matrícula.
 */
export async function listarPessoasDiretorio(): Promise<PessoaDiretorio[]> {
  const snap = await getDocs(collection(db(), 'aniversarios')).catch(() => null)
  if (!snap) return []
  return snap.docs
    .map((d) => {
      const x = d.data() as Record<string, unknown>
      return { uid: d.id, nome: String(x.nome ?? '').trim(), setor: String(x.area ?? '').trim(), ativo: x.ativo }
    })
    .filter((p) => p.nome && p.ativo !== false)
    .map(({ uid, nome, setor }) => ({ uid, nome, setor }))
    .sort((a, b) => a.nome.localeCompare(b.nome))
}

export async function destaquesDoDia(): Promise<DestaqueDia[]> {
  const snap = await getDocs(collection(db(), 'aniversarios')).catch(() => null)
  if (!snap) return []
  const { dia, mes, ano } = hojeSaoPaulo()
  const out: DestaqueDia[] = []

  for (const d of snap.docs) {
    const x = d.data() as Record<string, unknown>
    const nome = String(x.nome ?? '').trim()
    if (!nome) continue

    if (x.aniv_dia === dia && x.aniv_mes === mes) {
      out.push({ tipo: 'aniversario', nome, texto: `Hoje ${nome} faz aniversário 🎉` })
    }
    if (x.adm_dia === dia && x.adm_mes === mes && x.adm_ano) {
      const anos = ano - Number(x.adm_ano)
      if (anos >= 1) {
        out.push({ tipo: 'tempo', nome, anos, texto: `Hoje ${nome} completa ${anos} ${anos === 1 ? 'ano' : 'anos'} de Soulan 🎉` })
      }
    }
  }
  // Aniversários primeiro, depois tempo de casa; ambos em ordem alfabética.
  return out.sort((a, b) => (a.tipo === b.tipo ? a.nome.localeCompare(b.nome) : a.tipo === 'aniversario' ? -1 : 1))
}

// -------------------------------------------------------------
// Painel do mês (página "Aniversariantes do mês")
// -------------------------------------------------------------
export const NOMES_MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']

/** Número do mês atual (1-12) no fuso de São Paulo. */
export function mesAtualSP(): number {
  return hojeSaoPaulo().mes
}

export interface PessoaMes {
  nome: string
  dia: number
  mes: number // mês (1-12) do aniversário/admissão (útil na visão "ano todo")
  hoje: boolean
  foto?: string | null
  anos?: number
  area?: string | null
}

export interface AniversariantesMes {
  mes: number
  mesNome: string
  mesAtual: number
  ehMesAtual: boolean
  temHoje: boolean
  aniversarios: PessoaMes[]
  tempos: PessoaMes[]
}

/** Aniversariantes de um mês (padrão: mês atual em São Paulo). Passe mesSel = 0
 *  para a visão "ano todo" (todos os meses de uma vez, útil ao filtrar por área). */
export async function aniversariantesDoMes(mesSel?: number): Promise<AniversariantesMes> {
  const snap = await getDocs(collection(db(), 'aniversarios')).catch(() => null)
  const { dia, mes: mesAtual, ano } = hojeSaoPaulo()
  const anoTodo = mesSel === 0
  const alvo = anoTodo ? 0 : (mesSel && mesSel >= 1 && mesSel <= 12 ? mesSel : mesAtual)
  const ehMesAtual = !anoTodo && alvo === mesAtual
  const aniversarios: PessoaMes[] = []
  const tempos: PessoaMes[] = []

  if (snap) for (const d of snap.docs) {
    const x = d.data() as Record<string, unknown>
    const nome = String(x.nome ?? '').trim()
    if (!nome) continue
    const foto = (x.foto as string) ?? null
    const area = (x.area as string) ?? null
    const am = Number(x.aniv_mes)
    const dm = Number(x.adm_mes)

    if (x.aniv_dia && am >= 1 && am <= 12 && (anoTodo || am === alvo)) {
      aniversarios.push({ nome, dia: Number(x.aniv_dia), mes: am, hoje: am === mesAtual && Number(x.aniv_dia) === dia, foto, area })
    }
    if (x.adm_dia && x.adm_ano && dm >= 1 && dm <= 12 && (anoTodo || dm === alvo)) {
      const anos = ano - Number(x.adm_ano)
      if (anos >= 1) tempos.push({ nome, dia: Number(x.adm_dia), mes: dm, hoje: dm === mesAtual && Number(x.adm_dia) === dia, anos, foto, area })
    }
  }

  // Na visão "ano todo", ordena por mês e depois por dia; num mês só, por dia.
  const ord = (a: PessoaMes, b: PessoaMes) => a.mes - b.mes || a.dia - b.dia || a.nome.localeCompare(b.nome)
  aniversarios.sort(ord)
  tempos.sort(ord)

  return {
    mes: alvo,
    mesNome: anoTodo ? 'ano' : NOMES_MESES[alvo - 1],
    mesAtual,
    ehMesAtual,
    temHoje: aniversarios.some((p) => p.hoje) || tempos.some((p) => p.hoje),
    aniversarios,
    tempos,
  }
}
